import { createEvent, createTask, dateInput, dateTime, localDate, moveTask, normalizeState, timeInput } from './model.js';
import { loadLocal, saveLocal, downloadBackup, readBackup } from './storage.js';
import { parseIcs, importLabel } from './ics.js';
import { renderBoard, renderDay, renderChrome, showNotice, selectors } from './ui.js';
import { startSync, queueSync, toggleGoogleSignIn } from './sync.js';

const $ = selectors();
let state = loadLocal();
let selectedDate = localDate();
let view = 'board';
let syncStatus = 'Saved on this device';
let editingTaskId = null;
let editingEventId = null;
let syncConflict = null;
let mutationTimer;
let serviceWorkerUpdatePending = false;
let themePreference = 'system';
try {
  const savedTheme = localStorage.getItem('cynkspace-theme');
  if (savedTheme === 'dark' || savedTheme === 'light') themePreference = savedTheme;
} catch {}

function applyTheme() {
  const dark = themePreference === 'dark' || (themePreference === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const button = $('#theme-toggle');
  button.textContent = dark ? '☀' : '☾';
  button.setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} mode`);
  button.title = `Switch to ${dark ? 'light' : 'dark'} mode`;
  button.setAttribute('aria-pressed', String(dark));
  document.querySelector('meta[name="theme-color"]').content = dark ? '#171d19' : '#f4f6f4';
}

function reloadForServiceWorkerUpdate() {
  if (!serviceWorkerUpdatePending || document.querySelector('dialog[open]') || $('#quick-title').value.trim()) return;
  window.location.reload();
}

function render() {
  renderChrome(selectedDate, view, syncStatus);
  renderBoard(state, selectedDate, { onAction: taskAction, onEdit: openTask, onMoveTask: moveTaskToLane });
  renderDay(state, selectedDate, {
    onHideEvent: hideEvent,
    onShowEvent: showEvent,
    onEventAction: eventAction,
    onEditTask: openTask,
    onMoveCommitment: moveCommitment
  });
}

function save() {
  state.t = Date.now();
  saveLocal(state);
  render();
  clearTimeout(mutationTimer);
  mutationTimer = setTimeout(() => queueSync(state), 30);
}

function taskAction(task, action) {
  if (action === 'doing' && state.tasks.some(item => item.status === 'doing' && item.id !== task.id)) {
    showNotice('Finish or pause your current task before starting another.');
    return;
  }
  moveTask(task, action, selectedDate);
  if (action === 'done') task.doneAt = Date.now();
  save();
}

function moveTaskToLane(taskId, status) {
  const task = state.tasks.find(item => item.id === taskId);
  if (task) taskAction(task, status);
}

function openTask(task) {
  editingTaskId = task.id;
  const form = $('#task-form');
  form.elements.title.value = task.title;
  form.elements.notes.value = task.notes || '';
  form.elements.planDate.value = task.planDate || (task.status === 'inbox' ? '' : selectedDate);
  form.elements.dueDate.value = task.dueDate || '';
  form.elements.plannedTime.value = timeInput(task.scheduledAt);
  form.elements.estimate.value = task.estimate || '';
  $('#task-dialog-title').textContent = 'Edit task';
  $('#delete-task').hidden = false;
  $('#task-dialog').showModal();
}

function closeDialog(id) {
  const dialog = document.getElementById(id);
  if (dialog?.open) dialog.close();
}

function editTaskSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const task = state.tasks.find(item => item.id === editingTaskId);
  if (!task) return closeDialog('task-dialog');
  task.title = form.elements.title.value.trim();
  task.notes = form.elements.notes.value.trim();
  task.planDate = form.elements.planDate.value;
  task.dueDate = form.elements.dueDate.value;
  task.estimate = Number(form.elements.estimate.value) || null;
  task.scheduledAt = dateTime(task.planDate, form.elements.plannedTime.value);
  if (task.planDate && task.status === 'inbox') task.status = 'today';
  if (!task.planDate && task.status !== 'inbox' && task.status !== 'done') task.status = 'inbox';
  save();
  closeDialog('task-dialog');
}

function newEvent() {
  editingEventId = null;
  const form = $('#event-form');
  form.reset();
  const start = new Date();
  start.setMinutes(Math.ceil(start.getMinutes() / 15) * 15, 0, 0);
  const end = new Date(start.getTime() + 3600000);
  form.elements.start.value = `${dateInput(start.getTime())}T${timeInput(start.getTime())}`;
  form.elements.end.value = `${dateInput(end.getTime())}T${timeInput(end.getTime())}`;
  $('#event-dialog-title').textContent = 'Add commitment';
  $('#delete-event').hidden = true;
  $('#event-dialog').showModal();
}

function openEvent(event) {
  editingEventId = event.id;
  const form = $('#event-form');
  form.elements.title.value = event.title;
  form.elements.start.value = `${dateInput(event.startAt)}T${timeInput(event.startAt)}`;
  form.elements.end.value = `${dateInput(event.endAt)}T${timeInput(event.endAt)}`;
  $('#event-dialog-title').textContent = 'Edit commitment';
  $('#delete-event').hidden = false;
  $('#event-dialog').showModal();
}

function saveEvent(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const title = form.elements.title.value.trim();
  const startAt = new Date(form.elements.start.value).getTime();
  const endAt = new Date(form.elements.end.value).getTime();
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt) {
    showNotice('Choose an end time later than the start time.');
    return;
  }
  if (editingEventId) {
    const existing = state.events.find(item => item.id === editingEventId);
    if (existing) Object.assign(existing, { title, startAt, endAt });
  } else state.events.push(createEvent(title, startAt, endAt));
  save();
  closeDialog('event-dialog');
}

function moveCommitment(dragged, target, targetKind, position) {
  if (dragged?.kind !== 'commitment') return;
  const moving = state.events.find(item => item.id === dragged.id && item.source === 'manual');
  if (!moving || (targetKind === 'commitment' && target.id === moving.id)) return;

  const duration = moving.endAt - moving.startAt;
  const startAt = position === 'before' ? target.startAt - duration : target.endAt;
  const endAt = startAt + duration;
  const dayStart = new Date(`${selectedDate}T00:00:00`).getTime();
  const dayEndDate = new Date(`${selectedDate}T00:00:00`);
  dayEndDate.setDate(dayEndDate.getDate() + 1);
  const dayEnd = dayEndDate.getTime();
  if (startAt < dayStart || endAt > dayEnd) {
    showNotice('There is not enough room for that commitment on this day.');
    return;
  }

  const overlapsEvent = state.events.some(item => item.id !== moving.id && startAt < item.endAt && endAt > item.startAt);
  const overlapsTask = state.tasks.some(task => task.status !== 'done' && task.status !== 'inbox' && task.scheduledAt && startAt < task.scheduledAt + (task.estimate || 30) * 60000 && endAt > task.scheduledAt);
  if (overlapsEvent || overlapsTask) {
    showNotice('That time overlaps another item; the commitment was not moved.');
    return;
  }

  moving.startAt = startAt;
  moving.endAt = endAt;
  save();
  showNotice('Commitment moved.');
}

function eventAction(event, action) {
  if (action === 'edit') openEvent(event);
  else if (action === 'delete' && confirm(`Delete “${event.title}”?`)) {
    state.events = state.events.filter(item => item.id !== event.id);
    state.hiddenEventIds = state.hiddenEventIds.filter(id => id !== event.id);
    save();
  }
}

function hideEvent(id) {
  if (!state.hiddenEventIds.includes(id)) state.hiddenEventIds.push(id);
  save();
}
function showEvent(id) {
  state.hiddenEventIds = state.hiddenEventIds.filter(eventId => eventId !== id);
  save();
}

function addTask(event) {
  event.preventDefault();
  const input = $('#quick-title');
  const title = input.value.trim();
  if (!title) return;
  state.tasks.push(createTask(title));
  input.value = '';
  save();
  input.focus();
  reloadForServiceWorkerUpdate();
}

function shiftDate(amount) {
  const date = new Date(`${selectedDate}T12:00:00`);
  date.setDate(date.getDate() + amount);
  selectedDate = localDate(date);
  render();
}

function showConflict(choices) {
  syncConflict = choices;
  $('#conflict-dialog').showModal();
}

function replaceState(next) {
  state = normalizeState(next);
  saveLocal(state);
  render();
}

$('#theme-toggle').addEventListener('click', () => {
  themePreference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('cynkspace-theme', themePreference); } catch {}
  applyTheme();
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (themePreference === 'system') applyTheme();
});

$('#quick-form').addEventListener('submit', addTask);
$('#quick-title').addEventListener('input', reloadForServiceWorkerUpdate);
$('#previous-day').addEventListener('click', () => shiftDate(-1));
$('#next-day').addEventListener('click', () => shiftDate(1));
$('#date-label').addEventListener('click', () => { selectedDate = localDate(); render(); });
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => { view = button.dataset.view; render(); }));
$('#task-form').addEventListener('submit', editTaskSubmit);
$('#event-form').addEventListener('submit', saveEvent);
$('#add-event').addEventListener('click', newEvent);
$('#day-add-event').addEventListener('click', newEvent);
$('#delete-task').addEventListener('click', () => {
  const task = state.tasks.find(item => item.id === editingTaskId);
  if (task && confirm(`Delete “${task.title}”?`)) {
    state.tasks = state.tasks.filter(item => item.id !== editingTaskId);
    save();
    closeDialog('task-dialog');
  }
});
$('#delete-event').addEventListener('click', () => {
  const event = state.events.find(item => item.id === editingEventId);
  if (event && confirm(`Delete “${event.title}”?`)) {
    state.events = state.events.filter(item => item.id !== editingEventId);
    save();
    closeDialog('event-dialog');
  }
});
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => closeDialog(button.dataset.close)));
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', reloadForServiceWorkerUpdate);
});
$('#clear-done').addEventListener('click', () => {
  const doneToday = state.tasks.filter(task => task.status === 'done' && (!task.doneAt || localDate(new Date(task.doneAt)) === selectedDate));
  if (doneToday.length && confirm(`Remove ${doneToday.length} completed task${doneToday.length === 1 ? '' : 's'} from this device and sync?`)) {
    const ids = new Set(doneToday.map(task => task.id));
    state.tasks = state.tasks.filter(task => !ids.has(task.id));
    save();
  }
});

$('#import-schedule').addEventListener('click', () => $('#ics-file').click());
$('#ics-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const imported = parseIcs(await file.text());
    if (!imported.length) {
      showNotice('The file was read, but it contains no events in the next two years.');
      return;
    }
    const keep = state.events.filter(item => item.source !== 'school');
    const oldHidden = new Set(state.hiddenEventIds);
    state.events = [...keep, ...imported];
    state.hiddenEventIds = state.hiddenEventIds.filter(id => keep.some(item => item.id === id));
    for (const item of imported) if (oldHidden.has(item.id)) state.hiddenEventIds.push(item.id);
    state.scheduleImportedAt = Date.now();
    save();
    showNotice(`${importLabel(imported)} from ${file.name}. Re-importing replaces the previous school schedule.`);
  } catch (error) {
    console.error('Could not import this calendar.', error);
    showNotice(error.message || 'Could not read that calendar file.');
  } finally {
    event.target.value = '';
  }
});

$('#export-backup').addEventListener('click', () => downloadBackup(state));
$('#import-backup').addEventListener('click', () => $('#backup-file').click());
$('#backup-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const next = await readBackup(file);
    if (confirm('Replace the planner on this device with this backup?')) {
      state = next;
      save();
      showNotice('Backup restored.');
    }
  } catch (error) {
    showNotice('That backup file could not be read.');
  } finally {
    event.target.value = '';
  }
});

$('#login').addEventListener('click', () => {
  toggleGoogleSignIn().catch(error => {
    if (error.code !== 'auth/popup-closed-by-user') showNotice(error.code === 'auth/popup-blocked' ? 'Allow popups for this site, then try again.' : error.message);
  });
});
$('#keep-device').addEventListener('click', () => {
  syncConflict?.keepLocal();
  syncConflict = null;
  closeDialog('conflict-dialog');
});
$('#use-cloud').addEventListener('click', () => {
  syncConflict?.useCloud();
  syncConflict = null;
  closeDialog('conflict-dialog');
});

startSync({
  getState: () => state,
  normalize: normalizeState,
  onRemote: replaceState,
  onStatus: status => { syncStatus = status; renderChrome(selectedDate, view, syncStatus); },
  onAuth: user => {
    $('#login').textContent = user ? 'Sign out' : 'Sign in to sync';
    syncStatus = user ? 'Connecting…' : 'Saved on this device';
    renderChrome(selectedDate, view, syncStatus);
  },
  onConflict: showConflict
});

applyTheme();
render();
if ('serviceWorker' in navigator) {
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    serviceWorkerUpdatePending = true;
    if (document.querySelector('dialog[open]') || $('#quick-title').value.trim()) {
      showNotice('An update is ready. It will load after you finish your current edits.');
    }
    reloadForServiceWorkerUpdate();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then(registration => registration.update())
    .catch(() => {});
}
