let auth = null;
let db = null;
let sdk = null;
let currentUser = null;
let unsubscribe = null;
let timer = null;
let callbacks = null;
let pending = false;
let conflict = false;
let connectionPromise = null;

const config = {
  apiKey: 'AIzaSyDhRplzF1AzR1F6FXW7j8OyE27InLhRNfs',
  authDomain: 'cynkspace-cefaf.firebaseapp.com',
  projectId: 'cynkspace-cefaf',
  storageBucket: 'cynkspace-cefaf.firebasestorage.app',
  messagingSenderId: '512161164667',
  appId: '1:512161164667:web:0ffd62be1cca68477c61de'
};

export function startSync(handlers) {
  callbacks = handlers;
  window.addEventListener('online', connect);
  if (navigator.onLine) connect();
  else callbacks.onStatus('Offline · saved on this device');
}

function connect() {
  if (!callbacks || !navigator.onLine || auth) return Promise.resolve();
  if (connectionPromise) return connectionPromise;
  connectionPromise = (async () => {
    try {
      const [appSdk, authSdk, firestoreSdk] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'),
        import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js')
      ]);
      const app = appSdk.initializeApp(config);
      auth = authSdk.getAuth(app);
      db = firestoreSdk.getFirestore(app);
      sdk = { ...authSdk, ...firestoreSdk };
      authSdk.onAuthStateChanged(auth, user => {
        currentUser = user;
        unsubscribe?.();
        unsubscribe = null;
        pending = false;
        conflict = false;
        callbacks.onAuth(user);
        if (!user) return;

        const reference = sdk.doc(db, 'users', user.uid, 'data', 'planner');
        unsubscribe = sdk.onSnapshot(reference, snapshot => {
          if (pending || conflict) return;
          const cloud = snapshot.data();
          const local = callbacks.getState();
          if (!cloud) {
            if (local.t || local.tasks.length || local.events.length || local.hiddenEventIds.length) write(reference, local);
            else callbacks.onStatus('Synced');
            return;
          }

          const cloudState = callbacks.normalize(cloud);
          const localHasData = local.tasks.length || local.events.length || local.hiddenEventIds.length;
          const cloudHasData = cloudState.tasks.length || cloudState.events.length || cloudState.hiddenEventIds.length;
          const localHasHistory = local.t || localHasData;
          const cloudHasHistory = cloudState.t || cloudHasData;
          const localContent = JSON.stringify({ ...local, t: 0 });
          const cloudContent = JSON.stringify({ ...cloudState, t: 0 });
          if (!localHasHistory) {
            callbacks.onRemote(cloudState);
          } else if (!cloudHasHistory) {
            write(reference, local);
          } else if (localContent !== cloudContent) {
            conflict = true;
            callbacks.onConflict({
              useCloud: () => {
                conflict = false;
                callbacks.onRemote(cloudState);
              },
              keepLocal: () => {
                conflict = false;
                write(reference, callbacks.getState());
              }
            });
          } else callbacks.onStatus('Synced');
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
  if (!sdk || !currentUser) return;
  pending = true;
  callbacks.onStatus('Syncing…');
  sdk.setDoc(reference, state).then(() => {
    pending = false;
    callbacks.onStatus('Synced');
  }).catch(error => {
    pending = false;
    console.error('Planner sync failed.', error);
    callbacks.onStatus('Sync unavailable · saved locally');
  });
}

export function queueSync(state) {
  if (!currentUser || !sdk) return;
  clearTimeout(timer);
  callbacks.onStatus('Sync pending');
  timer = setTimeout(() => {
    if (!currentUser) return;
    const reference = sdk.doc(db, 'users', currentUser.uid, 'data', 'planner');
    write(reference, state);
  }, 500);
}

export async function toggleGoogleSignIn() {
  await connect();
  if (!auth || !sdk) throw new Error('Connect to the internet to enable sync. Your local planner still works.');
  if (currentUser) return sdk.signOut(auth);
  return sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider());
}
