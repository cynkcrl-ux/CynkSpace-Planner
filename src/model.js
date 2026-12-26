const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_STATUSES = new Set(['inbox', 'today', 'doing', 'done']);
const VALID_REPEATS = new Set(['', 'daily', 'weekdays', 'weekly']);
const CHECKLIST_LINE_RE = /^(\s*[-*]\s+)\[([ xX])\](\s+)(.*)$/;

export const MAX_TASKS = 1000;
export const MAX_EVENTS = 2500;
export const MAX_HIDDEN_IDS = 2500;
export const DEFAULT_ESTIMATE_MIN = 30;
export const DAY_START_HOUR = 7;
export const DAY_END_HOUR = 22;
export const REPEAT_LABELS = {
  daily: 'Daily',
  weekdays: 'Weekdays',
  weekly: 'Weekly'
};

export function localDate(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftLocalDate(dateStr, days) {
  const date = new Date(`${dateStr}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDate(date);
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

export function formatDuration(minutes) {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (!hours) return `${mins}m`;
  if (!mins) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function parseChecklistLine(line) {
  const match = line.match(CHECKLIST_LINE_RE);
  if (!match) return null;
  return { prefix: match[1], checked: match[2].toLowerCase() === 'x', spacer: match[3], text: match[4] };
}

export function checklistStats(notes) {
  if (!notes) return { done: 0, total: 0 };
  let done = 0;
  let total = 0;
  for (const line of notes.split('\n')) {
    const parsed = parseChecklistLine(line);
    if (!parsed) continue;
    total++;
    if (parsed.checked) done++;
  }
  return { done, total };
}

export function toggleChecklistLine(notes, lineIndex) {
  if (!notes) return notes;
  const lines = notes.split('\n');
  const parsed = parseChecklistLine(lines[lineIndex] || '');
  if (!parsed) return notes;
  lines[lineIndex] = `${parsed.prefix}[${parsed.checked ? ' ' : 'x'}]${parsed.spacer}${parsed.text}`;
  return lines.join('\n');
}

export function resetChecklist(notes) {
  if (!notes) return '';
  return notes
    .split('\n')
    .map(line => {
      const parsed = parseChecklistLine(line);
      return parsed ? `${parsed.prefix}[ ]${parsed.spacer}${parsed.text}` : line;
    })
    .join('\n');
}

export function nextRepeatDate(baseDate, repeat) {
  if (repeat === 'daily') return shiftLocalDate(baseDate, 1);
  if (repeat === 'weekly') return shiftLocalDate(baseDate, 7);
  if (repeat === 'weekdays') {
    let candidate = shiftLocalDate(baseDate, 1);
    let dow = new Date(`${candidate}T12:00:00`).getDay();
    if (dow === 6) candidate = shiftLocalDate(candidate, 2);
    else if (dow === 0) candidate = shiftLocalDate(candidate, 1);
    return candidate;
  }
  return '';
}

function dayDiff(fromDate, toDate) {
  const from = new Date(`${fromDate}T12:00:00`);
  const to = new Date(`${toDate}T12:00:00`);
  return Math.round((to.getTime() - from.getTime()) / 86400000);
}

export function spawnNextRepeat(task, fallbackDate = localDate()) {
  if (!task.repeat || !VALID_REPEATS.has(task.repeat)) return null;
  const today = localDate();
  const baseDate = task.planDate && task.planDate >= today ? task.planDate : (fallbackDate >= today ? fallbackDate : today);
  const nextPlan = nextRepeatDate(baseDate, task.repeat);
  if (!nextPlan) return null;
  const dueOffset = task.dueDate && task.planDate ? dayDiff(task.planDate, task.dueDate) : null;
  const nextDue = dueOffset !== null ? shiftLocalDate(nextPlan, dueOffset) : (task.dueDate ? nextRepeatDate(task.dueDate >= today ? task.dueDate : today, task.repeat) : '');
  const nextScheduled = task.scheduledAt ? dateTime(nextPlan, timeInput(task.scheduledAt)) : null;
  return {
    id: crypto.randomUUID(),
    title: task.title,
    notes: resetChecklist(task.notes),
    status: 'today',
    planDate: nextPlan,
    dueDate: nextDue,
    estimate: task.estimate,
    scheduledAt: nextScheduled,
    repeat: task.repeat,
    createdAt: Date.now(),
    doneAt: null
  };
}

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    const last = merged[merged.length - 1];
    if (s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

function planningWindow(selectedDate, now = new Date()) {
  const today = localDate(now);
  const isPast = selectedDate < today;
  const isToday = selectedDate === today;
  const winStart = dateTime(selectedDate, `${String(DAY_START_HOUR).padStart(2, '0')}:00`);
  const winEnd = dateTime(selectedDate, `${String(DAY_END_HOUR).padStart(2, '0')}:00`);
  const roundedNow = Math.ceil(now.getTime() / 900000) * 900000;
  const effectiveStart = isToday ? Math.max(winStart, roundedNow) : winStart;
  return { isPast, isToday, winStart, winEnd, effectiveStart };
}

export function dayCapacity(state, selectedDate, now = new Date()) {
  const { isPast, effectiveStart, winEnd } = planningWindow(selectedDate, now);
  const { start: dayStart, end: dayEnd } = dayBounds(selectedDate);
  const hiddenSet = new Set(state.hiddenEventIds);

  const commitmentIntervals = [];
  let commitmentCount = 0;
  for (const event of state.events) {
    if (hiddenSet.has(event.id) || event.startAt >= dayEnd || event.endAt <= dayStart) continue;
    commitmentCount++;
    if (event.allDay || isPast) continue;
    const s = Math.max(event.startAt, effectiveStart);
    const e = Math.min(event.endAt, winEnd);
    if (e > s) commitmentIntervals.push([s, e]);
  }

  const busyMinutes = mergeIntervals(commitmentIntervals).reduce((sum, [s, e]) => sum + (e - s) / 60000, 0);
  const windowMinutes = isPast || effectiveStart >= winEnd ? 0 : (winEnd - effectiveStart) / 60000;
  const freeMinutes = Math.max(0, Math.round(windowMinutes - busyMinutes));

  let plannedMinutes = 0;
  let plannedCount = 0;
  let unestimatedCount = 0;
  for (const task of state.tasks) {
    if (task.status === 'done' || task.status === 'inbox') continue;
    const scheduledToday = Boolean(task.scheduledAt && localDate(new Date(task.scheduledAt)) === selectedDate);
    const plannedToday = (task.status === 'today' || task.status === 'doing') && task.planDate === selectedDate;
    if (!scheduledToday && !plannedToday) continue;
    plannedCount++;
    if (!task.estimate) unestimatedCount++;
    plannedMinutes += task.estimate || DEFAULT_ESTIMATE_MIN;
  }

  const remainingMinutes = freeMinutes - plannedMinutes;
  return {
    isPast,
    commitmentCount,
    freeMinutes,
    plannedMinutes,
    plannedCount,
    unestimatedCount,
    remainingMinutes,
    overbookedBy: !isPast && remainingMinutes < 0 ? -remainingMinutes : 0
  };
}

export function findNextSlot(state, selectedDate, durationMin = DEFAULT_ESTIMATE_MIN, now = new Date()) {
  const { isPast, effectiveStart, winEnd } = planningWindow(selectedDate, now);
  if (isPast || effectiveStart >= winEnd) return null;
  const neededMs = durationMin * 60000;
  if (winEnd - effectiveStart < neededMs) return null;

  const { start: dayStart, end: dayEnd } = dayBounds(selectedDate);
  const hiddenSet = new Set(state.hiddenEventIds);
  const busy = [];
  for (const event of state.events) {
    if (event.allDay || hiddenSet.has(event.id) || event.startAt >= dayEnd || event.endAt <= dayStart) continue;
    const s = Math.max(event.startAt, effectiveStart);
    const e = Math.min(event.endAt, winEnd);
    if (e > s) busy.push([s, e]);
  }
  for (const task of state.tasks) {
    if (task.status === 'done' || task.status === 'inbox' || !task.scheduledAt) continue;
    if (localDate(new Date(task.scheduledAt)) !== selectedDate) continue;
    const s = Math.max(task.scheduledAt, effectiveStart);
    const e = Math.min(taskEndTime(task), winEnd);
    if (e > s) busy.push([s, e]);
  }

  const merged = mergeIntervals(busy);
  let cursor = effectiveStart;
  for (const [s, e] of merged) {
    if (s - cursor >= neededMs) return cursor;
    cursor = Math.max(cursor, e);
  }
  return winEnd - cursor >= neededMs ? cursor : null;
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
  const repeat = VALID_REPEATS.has(task.repeat) ? task.repeat : '';
  return {
    id: String(task.id || `task-${index}-${Date.now()}`).slice(0, 128),
    title,
    notes: String(task.notes ?? '').slice(0, 2000),
    status,
    planDate,
    dueDate: safeDate(task.dueDate),
    estimate: safeEstimate(task.estimate),
    scheduledAt: planDate ? scheduledAt : null,
    repeat,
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
    .map(task => [task.id, task.title, task.notes, task.status, task.planDate, task.dueDate, task.estimate, task.scheduledAt, task.repeat || '', task.createdAt, task.doneAt])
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
    repeat: '',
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
