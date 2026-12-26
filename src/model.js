const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_STATUSES = new Set(['inbox', 'today', 'doing', 'done']);

export const MAX_TASKS = 1000;
export const MAX_EVENTS = 2500;
export const MAX_HIDDEN_IDS = 2500;
export const DEFAULT_ESTIMATE_MIN = 30;

export function localDate(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayBounds(dateStr) {
  const start = new Date(`${dateStr}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.getTime(), end: end.getTime() };
}

export function dateTime(date, time) {
  if (!DATE_RE.test(date) || !time) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const result = new Date(year, month - 1, day, hour, minute, 0, 0);
  return Number.isNaN(result.getTime()) ? null : result.getTime();
}

export function timeInput(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function dateInput(timestamp) {
  return timestamp ? localDate(new Date(timestamp)) : '';
}

export function taskEndTime(task) {
  return task.scheduledAt + (task.estimate || DEFAULT_ESTIMATE_MIN) * 60000;
}

export function emptyState() {
  return { version: 2, t: 0, tasks: [], events: [], hiddenEventIds: [], scheduleImportedAt: null };
}

function safeDate(value) {
  return typeof value === 'string' && DATE_RE.test(value) ? value : '';
}

function safeTimestamp(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function safeEstimate(value) {
  const num = Math.round(Number(value));
  return Number.isFinite(num) && num >= 5 && num <= 480 ? num : null;
}

function safeTask(task, index) {
  if (!task || typeof task !== 'object') return null;
  const scheduledAt = safeTimestamp(task.scheduledAt);
  const status = VALID_STATUSES.has(task.status) ? task.status : 'inbox';
  const planDate = safeDate(task.planDate) || (scheduledAt ? localDate(new Date(scheduledAt)) : '');
  const title = String(task.title ?? '').trim().slice(0, 180) || 'Untitled task';
  return {
    id: String(task.id || `task-${index}-${Date.now()}`).slice(0, 128),
    title,
    notes: String(task.notes ?? '').slice(0, 2000),
    status,
    planDate,
    dueDate: safeDate(task.dueDate),
    estimate: safeEstimate(task.estimate),
    scheduledAt: planDate ? scheduledAt : null,
    createdAt: safeTimestamp(task.createdAt) || 0,
    doneAt: safeTimestamp(task.doneAt)
  };
}

function safeEvent(event, index) {
  if (!event || typeof event !== 'object') return null;
  const startAt = safeTimestamp(event.startAt);
  const endAt = safeTimestamp(event.endAt);
  if (!startAt || !endAt || endAt <= startAt) return null;
  const id = String(event.id || event.uid || `event-${index}-${startAt}`).slice(0, 200);
  const uid = String(event.uid || id).slice(0, 200);
  return {
    id,
    uid,
    title: String(event.title ?? '').trim().slice(0, 180) || 'Untitled commitment',
    startAt,
    endAt,
    allDay: Boolean(event.allDay),
    source: event.source === 'school' ? 'school' : 'manual'
  };
}

function dedupeById(items, max) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return state;
  const rawTasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const rawEvents = Array.isArray(raw.events) ? raw.events : [];
  state.tasks = dedupeById(rawTasks.slice(0, MAX_TASKS).map(safeTask), MAX_TASKS);
  state.events = dedupeById(rawEvents.slice(0, MAX_EVENTS).map(safeEvent), MAX_EVENTS);
  if (Array.isArray(raw.hiddenEventIds)) {
    const unique = new Set();
    for (const id of raw.hiddenEventIds) {
      if (unique.size >= MAX_HIDDEN_IDS) break;
      const text = String(id).slice(0, 200);
      if (text) unique.add(text);
    }
    state.hiddenEventIds = [...unique];
  }
  state.scheduleImportedAt = safeTimestamp(raw.scheduleImportedAt);
  state.t = safeTimestamp(raw.t) || 0;
  return state;
}

export function hasPlannerContent(state) {
  return Boolean(state.tasks.length || state.events.length || state.hiddenEventIds.length);
}

// Canonical serialization ignores `t` and object key ordering (which Firestore does not preserve).
export function stateFingerprint(state) {
  const tasks = state.tasks
    .map(task => [task.id, task.title, task.notes, task.status, task.planDate, task.dueDate, task.estimate, task.scheduledAt, task.createdAt, task.doneAt])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const events = state.events
    .map(event => [event.id, event.uid, event.title, event.startAt, event.endAt, event.allDay, event.source])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const hidden = [...state.hiddenEventIds].sort();
  return JSON.stringify([state.version, tasks, events, hidden, state.scheduleImportedAt || null]);
}

export function createTask(title, date = '') {
  return {
    id: crypto.randomUUID(),
    title: title.trim().slice(0, 180),
    notes: '',
    status: 'inbox',
    planDate: safeDate(date),
    dueDate: '',
    estimate: null,
    scheduledAt: null,
    createdAt: Date.now(),
    doneAt: null
  };
}

export function createEvent(title, startAt, endAt) {
  const uid = crypto.randomUUID();
  return { id: uid, uid, title: title.trim().slice(0, 180), startAt, endAt, allDay: false, source: 'manual' };
}

export function moveTask(task, status, date = localDate()) {
  task.status = status;
  if (status === 'today' || status === 'doing') {
    if (task.planDate !== date) task.scheduledAt = null;
    task.planDate = date;
  }
  if (status === 'inbox') {
    task.planDate = '';
    task.scheduledAt = null;
  }
  task.doneAt = status === 'done' ? Date.now() : null;
}
