import { hasPlannerContent, stateFingerprint } from './model.js';

const AUTH_HINT_KEY = 'cynkspace-auth-hint';
const FIREBASE_VERSION = '10.14.1';
const config = {
  apiKey: 'AIzaSyDhRplzF1AzR1F6FXW7j8OyE27InLhRNfs',
  authDomain: 'cynkspace-cefaf.firebaseapp.com',
  projectId: 'cynkspace-cefaf',
  appId: '1:512161164667:web:0ffd62be1cca68477c61de'
};

let auth = null;
let db = null;
let sdk = null;
let currentUser = null;
let unsubscribe = null;
let timer = null;
let queuedState = null;
let callbacks = null;
let pending = false;
let conflict = false;
let connectionPromise = null;
let lastSyncedFingerprint = null;

function hasAuthHint() {
  try { return localStorage.getItem(AUTH_HINT_KEY) === '1'; } catch { return false; }
}

function setAuthHint(signedIn) {
  try {
    if (signedIn) localStorage.setItem(AUTH_HINT_KEY, '1');
    else localStorage.removeItem(AUTH_HINT_KEY);
  } catch {}
}

function clearPendingWrite() {
  clearTimeout(timer);
  timer = null;
  queuedState = null;
}

function flushPendingWrite() {
  if (!timer || !queuedState || !currentUser || !sdk || conflict) return;
  const state = queuedState;
  clearPendingWrite();
  const reference = sdk.doc(db, 'users', currentUser.uid, 'data', 'planner');
  write(reference, state);
}

export function startSync(handlers) {
  callbacks = handlers;
  window.addEventListener('online', () => {
    if (hasAuthHint() || auth) connect();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingWrite();
  });
  window.addEventListener('pagehide', flushPendingWrite);

  if (!navigator.onLine) {
    callbacks.onStatus('Offline · saved on this device');
    return;
  }
  if (hasAuthHint()) connect();
}

function connect() {
  if (!callbacks || !navigator.onLine || auth) return Promise.resolve();
  if (connectionPromise) return connectionPromise;
  connectionPromise = (async () => {
    try {
      const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
      const [appSdk, authSdk, firestoreSdk] = await Promise.all([
        import(`${base}/firebase-app.js`),
        import(`${base}/firebase-auth.js`),
        import(`${base}/firebase-firestore.js`)
      ]);
      const app = appSdk.initializeApp(config);
      auth = authSdk.getAuth(app);
      db = firestoreSdk.getFirestore(app);
      sdk = { ...authSdk, ...firestoreSdk };
      authSdk.getRedirectResult(auth).catch(() => {});

      authSdk.onAuthStateChanged(auth, user => {
        currentUser = user;
        unsubscribe?.();
        unsubscribe = null;
        clearPendingWrite();
        pending = false;
        conflict = false;
        lastSyncedFingerprint = null;
        setAuthHint(Boolean(user));
        callbacks.onAuth(user);
        if (!user) return;

        const reference = sdk.doc(db, 'users', user.uid, 'data', 'planner');
        unsubscribe = sdk.onSnapshot(reference, snapshot => {
          if (pending || conflict) return;
          const cloud = snapshot.data();
          const local = callbacks.getState();
          if (!cloud) {
            if (local.t || hasPlannerContent(local)) write(reference, local);
            else {
              lastSyncedFingerprint = stateFingerprint(local);
              callbacks.onStatus('Synced');
            }
            return;
          }

          const cloudState = callbacks.normalize(cloud);
          const localHasHistory = Boolean(local.t || hasPlannerContent(local));
          const cloudHasHistory = Boolean(cloudState.t || hasPlannerContent(cloudState));
          const localFp = stateFingerprint(local);
          const cloudFp = stateFingerprint(cloudState);

          if (!localHasHistory) {
            clearPendingWrite();
            lastSyncedFingerprint = cloudFp;
            callbacks.onRemote(cloudState);
            callbacks.onStatus('Synced');
          } else if (!cloudHasHistory) {
            write(reference, local);
          } else if (localFp !== cloudFp) {
            clearPendingWrite();
            conflict = true;
            callbacks.onConflict({
              useCloud: () => {
                conflict = false;
                lastSyncedFingerprint = cloudFp;
                callbacks.onRemote(cloudState);
                callbacks.onStatus('Synced');
              },
              keepLocal: () => {
                conflict = false;
                write(reference, callbacks.getState());
              }
            });
          } else {
            lastSyncedFingerprint = cloudFp;
            callbacks.onStatus('Synced');
          }
        }, error => {
          console.error('Planner sync failed.', error);
          callbacks.onStatus('Sync unavailable · saved locally');
        });
      });
    } catch (error) {
      console.error('Firebase could not be loaded.', error);
      callbacks.onStatus('Saved on this device');
    } finally {
      connectionPromise = null;
    }
  })();
  return connectionPromise;
}

function write(reference, state) {
  if (!sdk || !currentUser || conflict) return;
  const fp = stateFingerprint(state);
  if (fp === lastSyncedFingerprint) {
    callbacks.onStatus('Synced');
    return;
  }
  const owner = currentUser;
  pending = true;
  callbacks.onStatus('Syncing…');
  sdk.setDoc(reference, state).then(() => {
    if (currentUser !== owner) return;
    pending = false;
    lastSyncedFingerprint = fp;
    if (queuedState) flushPendingWrite();
    else callbacks.onStatus('Synced');
  }).catch(error => {
    if (currentUser !== owner) return;
    pending = false;
    console.error('Planner sync failed.', error);
    callbacks.onStatus('Sync unavailable · saved locally');
  });
}

export function queueSync(state) {
  if (!currentUser || !sdk || conflict) return;
  clearTimeout(timer);
  queuedState = state;
  callbacks.onStatus('Sync pending');
  timer = setTimeout(flushPendingWrite, 500);
}

export async function toggleGoogleSignIn() {
  await connect();
  if (!auth || !sdk) throw new Error('Connect to the internet to enable sync. Your local planner still works.');
  if (currentUser) return sdk.signOut(auth);
  const provider = new sdk.GoogleAuthProvider();
  try {
    return await sdk.signInWithPopup(auth, provider);
  } catch (error) {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
    if (standalone && (error.code === 'auth/popup-blocked' || error.code === 'auth/operation-not-supported-in-this-environment')) {
      return sdk.signInWithRedirect(auth, provider);
    }
    throw error;
  }
}
