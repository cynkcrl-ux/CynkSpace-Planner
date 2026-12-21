const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function localDate(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dateTime(date, time) {
  if (!DATE_RE.test(date) || !time) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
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

export function emptyState() {
  return { version: 2, t: 0, tasks: [], events: [], hiddenEventIds: [], scheduleImportedAt: null };
}

function safeTask(task, index) {
  const start = Number(task.scheduledAt || task.start) || null;
  const status = task.status === 'done' ? 'done' : task.status === 'doing' ? 'doing' : task.status === 'today' ? 'today' : (task.status === 'todo' && start ? 'today' : 'inbox');
  return {
    id: String(task.id || `task-${index}-${Date.now()}`),
    title: String(task.title || 'Untitled task').slice(0, 180),
    notes: String(task.notes || '').slice(0, 2000),
    status,
    planDate: task.planDate || (start ? localDate(new Date(start)) : ''),
    dueDate: task.dueDate || task.due || '',
    estimate: Number(task.estimate || task.estimateMinutes) || (task.end && start ? Math.round((Number(task.end) - start) / 60000) : null),
    scheduledAt: start,
    createdAt: Number(task.createdAt) || 0,
    doneAt: Number(task.doneAt) || null
  };
}

function safeEvent(event, index) {
  const startAt = Number(event.startAt || event.start) || null;
  const endAt = Number(event.endAt || event.end) || null;
  if (!startAt || !endAt || endAt <= startAt) return null;
  return {
    id: String(event.id || event.uid || `event-${index}-${startAt}`),
    uid: String(event.uid || event.id || `event-${index}-${startAt}`),
    title: String(event.title || 'Untitled commitment').slice(0, 180),
    startAt,
    endAt,
    allDay: Boolean(event.allDay),
    source: event.source === 'school' ? 'school' : 'manual'
  };
}

export function normalizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  const tasks = Array.isArray(raw.tasks) ? raw.tasks : Array.isArray(raw.items) ? raw.items : [];
  state.tasks = tasks.map(safeTask);
  state.events = (Array.isArray(raw.events) ? raw.events : []).map(safeEvent).filter(Boolean);
  state.hiddenEventIds = Array.isArray(raw.hiddenEventIds) ? raw.hiddenEventIds.map(String) : [];
  state.scheduleImportedAt = Number(raw.scheduleImportedAt) || null;
  state.t = Number(raw.t) || 0;
  return state;
}

export function createTask(title, date = '') {
  return { id: crypto.randomUUID(), title: title.trim(), notes: '', status: 'inbox', planDate: date, dueDate: '', estimate: null, scheduledAt: null, createdAt: Date.now(), doneAt: null };
}

export function createEvent(title, startAt, endAt) {
  return { id: crypto.randomUUID(), uid: crypto.randomUUID(), title: title.trim(), startAt, endAt, allDay: false, source: 'manual' };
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
  if (status === 'done') task.doneAt = Date.now();
  else task.doneAt = null;
}
