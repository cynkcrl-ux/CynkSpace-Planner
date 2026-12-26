import { dayBounds, localDate, taskEndTime, timeInput } from './model.js';

export const $ = selector => document.querySelector(selector);

const SHORT_DAY_FMT = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const FULL_DAY_FMT = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const MONTH_DAY_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const CLOCK_FMT = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

let activeCommitmentDrag = null;
let noticeTimer = null;
let noticeActionHandler = null;

function bindBoardDragging(board, onMoveTask) {
  if (board.dataset.dragBound) return;
  board.dataset.dragBound = 'true';
  let drag = null;

  function clearDrag() {
    if (!drag) return;
    clearTimeout(drag.timer);
    drag.card.classList.remove('is-pointer-pending', 'is-dragging');
    drag.ghost?.remove();
    board.querySelectorAll('.lane.is-drop-target').forEach(lane => lane.classList.remove('is-drop-target'));
    drag = null;
  }

  function laneAt(x, y) {
    const target = document.elementFromPoint(x, y)?.closest('.lane[data-status]');
    return target && board.contains(target) ? target : null;
  }

  function updateDrag(x, y) {
    if (!drag?.started) return;
    drag.ghost.style.left = `${x + 14}px`;
    drag.ghost.style.top = `${y + 14}px`;
    board.querySelectorAll('.lane.is-drop-target').forEach(lane => lane.classList.remove('is-drop-target'));
    const lane = laneAt(x, y);
    if (lane) lane.classList.add('is-drop-target');
  }

  function startDrag() {
    if (!drag || drag.started) return;
    drag.started = true;
    try { board.setPointerCapture(drag.pointerId); } catch {}
    const rect = drag.card.getBoundingClientRect();
    drag.ghost = drag.card.cloneNode(true);
    drag.ghost.classList.remove('is-pointer-pending', 'is-dragging');
    drag.ghost.classList.add('task-drag-preview');
    drag.ghost.setAttribute('aria-hidden', 'true');
    drag.ghost.style.width = `${rect.width}px`;
    document.body.append(drag.ghost);
    drag.card.classList.add('is-dragging');
    updateDrag(drag.x, drag.y);
  }

  board.addEventListener('pointerdown', event => {
    const card = event.target.closest?.('.task-card[data-task-id]');
    if (!card || !board.contains(card) || event.button !== 0 || event.target.closest('button')) return;
    const touch = event.pointerType !== 'mouse';
    if (touch && !event.target.closest('.drag-handle')) return;
    drag = {
      card,
      pointerId: event.pointerId,
      taskId: card.dataset.taskId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      started: false,
      timer: null,
      ghost: null
    };
    card.classList.add('is-pointer-pending');
    if (touch) drag.timer = setTimeout(startDrag, 220);
  }, { passive: true });

  board.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.started) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
      startDrag();
    }
    event.preventDefault();
    updateDrag(drag.x, drag.y);
  });

  board.addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const targetLane = drag.started ? laneAt(event.clientX, event.clientY) : null;
    const { taskId, startX, startY, started } = drag;
    const status = targetLane?.dataset.status;
    const moved = started && Math.hypot(event.clientX - startX, event.clientY - startY) >= 6 && status;
    clearDrag();
    if (moved) onMoveTask(taskId, status);
  });

  board.addEventListener('pointercancel', event => {
    if (drag?.pointerId === event.pointerId) clearDrag();
  });
}

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function dateLabel(value, today = localDate()) {
  if (value === today) return 'Today';
  return SHORT_DAY_FMT.format(new Date(`${value}T12:00:00`));
}

function card(task, actions, onAction, onEdit, selectedDate, today) {
  const isOverdue = Boolean(task.dueDate && task.dueDate < today && task.status !== 'done');
  const root = element('article', `task-card${task.status === 'done' ? ' is-done' : ''}${isOverdue ? ' is-overdue' : ''}`);
  root.dataset.taskId = task.id;
  const heading = element('div', 'task-card-heading');
  const handle = element('span', 'drag-handle', '⠿');
  handle.setAttribute('aria-hidden', 'true');
  handle.title = 'Hold and drag to move';
  heading.append(handle, element('h3', 'task-title', task.title));
  root.append(heading);
  if (task.notes) root.append(element('p', 'task-notes', task.notes));
  const meta = element('div', 'task-meta');
  if (task.planDate && task.planDate !== selectedDate && task.status !== 'inbox') {
    meta.append(element('span', 'meta-chip', dateLabel(task.planDate, today)));
  }
  if (task.scheduledAt) meta.append(element('span', 'meta-chip', `at ${timeInput(task.scheduledAt)}`));
  if (task.estimate) meta.append(element('span', 'meta-chip', `${task.estimate} min`));
  if (task.dueDate) {
    meta.append(element('span', `meta-chip${isOverdue ? ' overdue' : ''}`, `Due ${MONTH_DAY_FMT.format(new Date(`${task.dueDate}T12:00:00`))}`));
  }
  if (meta.childElementCount) root.append(meta);
  const bar = element('div', 'task-actions');
  for (const action of actions) {
    const button = element('button', `task-action${action.subtle ? ' subtle' : ''}`, action.label);
    button.type = 'button';
    button.addEventListener('click', () => onAction(task, action.id));
    bar.append(button);
  }
  const edit = element('button', 'task-action subtle', 'Edit');
  edit.type = 'button';
  edit.addEventListener('click', () => onEdit(task));
  bar.append(edit);
  root.append(bar);
  return root;
}

function lane(title, count, items, emptyText, status) {
  const section = element('section', 'lane');
  section.dataset.status = status;
  const heading = element('div', 'lane-header');
  heading.append(element('h2', 'lane-title', title), element('span', 'lane-count', String(count)));
  section.append(heading);
  const list = element('div', 'lane-cards');
  if (items.length) list.append(...items);
  else list.append(element('p', 'lane-empty', emptyText));
  section.append(list);
  return section;
}

export function renderBoard(state, selectedDate, handlers) {
  const board = $('#board');
  const today = localDate();
  const inboxItems = [];
  const staleItems = [];
  const todayItems = [];
  const doingItems = [];
  const doneItems = [];
  let activeCount = 0;

  for (const task of state.tasks) {
    if (task.status !== 'done') activeCount++;
    if (task.status === 'inbox') inboxItems.push(task);
    else if (task.status === 'doing') doingItems.push(task);
    else if (task.status === 'done') {
      if (!task.doneAt || localDate(new Date(task.doneAt)) === selectedDate) doneItems.push(task);
    } else if (task.status === 'today') {
      if (task.planDate === selectedDate) todayItems.push(task);
      else if (task.planDate && task.planDate < selectedDate) staleItems.push(task);
    }
  }

  const renderCards = (items, actions) => items.map(task => card(task, actions, handlers.onAction, handlers.onEdit, selectedDate, today));
  const inbox = lane('Inbox', inboxItems.length + staleItems.length, [], 'Capture a task here. Decide later.', 'inbox');
  const inboxList = inbox.querySelector('.lane-cards');
  if (inboxItems.length) inboxList.replaceChildren(...renderCards(inboxItems, [{ id: 'today', label: 'Plan today' }]));
  if (staleItems.length) {
    if (!inboxItems.length) inboxList.replaceChildren();
    inboxList.append(element('p', 'lane-subheading', 'Needs a new plan'));
    inboxList.append(...renderCards(staleItems, [{ id: 'today', label: 'Plan today' }, { id: 'inbox', label: 'Back to inbox', subtle: true }]));
  }

  board.replaceChildren(
    inbox,
    lane(dateLabel(selectedDate, today), todayItems.length, renderCards(todayItems, [{ id: 'doing', label: 'Start' }, { id: 'inbox', label: 'Not today', subtle: true }]), 'Choose a few tasks that fit around your commitments.', 'today'),
    lane('Doing', doingItems.length, renderCards(doingItems, [{ id: 'done', label: 'Done' }, { id: 'today', label: 'Pause', subtle: true }]), 'Move one task here when you start.', 'doing'),
    lane('Done', doneItems.length, renderCards(doneItems, [{ id: 'today', label: 'Undo', subtle: true }]), 'Finished tasks show up here.', 'done')
  );
  $('#task-count').textContent = `${activeCount} active task${activeCount === 1 ? '' : 's'}`;
  $('#clear-done').hidden = !doneItems.length;
  bindBoardDragging(board, handlers.onMoveTask);
}

function clock(timestamp) {
  return CLOCK_FMT.format(new Date(timestamp));
}

function eventRow(item, kind, handlers) {
  const row = element('article', `agenda-row ${kind}`);
  row.dataset.id = item.id;
  row.dataset.kind = kind;
  if (kind === 'commitment' && item.source === 'manual') {
    row.draggable = true;
    row.classList.add('is-draggable');
    row.title = 'Drag above or below another item to move this commitment';
    row.addEventListener('dragstart', event => {
      if (event.target.closest?.('button')) {
        event.preventDefault();
        return;
      }
      activeCommitmentDrag = { id: item.id, kind };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', JSON.stringify(activeCommitmentDrag));
      row.classList.add('is-dragging');
    });
    row.addEventListener('dragend', () => {
      activeCommitmentDrag = null;
      row.classList.remove('is-dragging');
      row.parentElement?.querySelectorAll('.drop-before, .drop-after').forEach(target => target.classList.remove('drop-before', 'drop-after'));
    });
  }
  row.addEventListener('dragover', event => {
    if (!activeCommitmentDrag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    row.parentElement.querySelectorAll('.drop-before, .drop-after').forEach(target => target.classList.remove('drop-before', 'drop-after'));
    const rect = row.getBoundingClientRect();
    row.classList.add(event.clientY < rect.top + rect.height / 2 ? 'drop-before' : 'drop-after');
  });
  row.addEventListener('dragleave', event => {
    if (!row.contains(event.relatedTarget)) row.classList.remove('drop-before', 'drop-after');
  });
  row.addEventListener('drop', event => {
    if (!activeCommitmentDrag) return;
    event.preventDefault();
    const position = row.classList.contains('drop-before') ? 'before' : 'after';
    row.classList.remove('drop-before', 'drop-after');
    const dragged = activeCommitmentDrag;
    activeCommitmentDrag = null;
    handlers.onMoveCommitment(dragged, item, kind, position);
  });

  row.append(element('div', 'agenda-time', item.allDay ? 'All day' : `${clock(item.startAt)}–${clock(item.endAt)}`));
  const body = element('div');
  body.append(element('div', 'agenda-title', item.title));
  body.append(element('span', 'agenda-detail', kind === 'commitment' ? (item.source === 'school' ? 'School schedule' : 'Personal commitment') : 'Planned task'));
  row.append(body);
  const actions = element('div', 'agenda-actions');
  if (item.source === 'school') {
    const hide = element('button', '', 'Hide');
    hide.type = 'button';
    hide.setAttribute('aria-label', `Hide ${item.title}`);
    hide.addEventListener('click', () => handlers.onHideEvent(item.id));
    actions.append(hide);
  } else if (item.source === 'manual') {
    const edit = element('button', '', 'Edit');
    edit.type = 'button';
    edit.addEventListener('click', () => handlers.onEventAction(item, 'edit'));
    const remove = element('button', '', 'Delete');
    remove.type = 'button';
    remove.addEventListener('click', () => handlers.onEventAction(item, 'delete'));
    actions.append(edit, remove);
  }
  row.append(actions);
  return row;
}

export function renderDay(state, selectedDate, handlers) {
  const agenda = $('#agenda');
  const { start: dayStart, end: dayEnd } = dayBounds(selectedDate);
  const hiddenSet = new Set(state.hiddenEventIds);
  const events = [];
  const hiddenEvents = [];
  for (const event of state.events) {
    if (event.startAt >= dayEnd || event.endAt <= dayStart) continue;
    if (hiddenSet.has(event.id)) hiddenEvents.push(event);
    else events.push(event);
  }
  const scheduledTasks = [];
  const dayTasks = [];
  for (const task of state.tasks) {
    if (task.status !== 'done' && task.status !== 'inbox' && task.scheduledAt && localDate(new Date(task.scheduledAt)) === selectedDate) {
      scheduledTasks.push({ ...task, startAt: task.scheduledAt, endAt: taskEndTime(task), source: 'task' });
    } else if (task.status === 'today' && task.planDate === selectedDate && !task.scheduledAt) {
      dayTasks.push(task);
    }
  }
  const rows = [
    ...events.map(event => ({ item: event, kind: 'commitment' })),
    ...scheduledTasks.map(task => ({ item: task, kind: 'work-block' }))
  ].sort((a, b) => a.item.startAt - b.item.startAt);
  agenda.replaceChildren();
  if (!rows.length) agenda.append(element('div', 'agenda-empty', 'No commitments yet. Import your school schedule or add one when something comes up.'));
  else agenda.append(...rows.map(({ item, kind }) => eventRow(item, kind, handlers)));

  const unplanned = $('#unplanned-tasks');
  if (dayTasks.length) {
    unplanned.replaceChildren(...dayTasks.map(task => {
      const row = element('div', 'unplanned-item');
      row.append(element('span', '', task.title));
      const button = element('button', 'text-button', 'Set a time');
      button.type = 'button';
      button.addEventListener('click', () => handlers.onEditTask(task));
      row.append(button);
      return row;
    }));
  } else {
    unplanned.replaceChildren(element('p', 'lane-empty', 'Nothing else is planned without a time. Keep this list short and realistic.'));
  }

  const panel = $('#hidden-events-panel');
  panel.hidden = !hiddenEvents.length;
  $('#hidden-events-label').textContent = `Hidden schedule events (${hiddenEvents.length})`;
  $('#hidden-events-list').replaceChildren(...hiddenEvents.map(event => {
    const row = element('div', 'hidden-event-row');
    row.append(element('span', '', event.title));
    const button = element('button', 'text-button', 'Show');
    button.type = 'button';
    button.addEventListener('click', () => handlers.onShowEvent(event.id));
    row.append(button);
    return row;
  }));
  const count = events.length;
  $('#day-summary').textContent = `${count} commitment${count === 1 ? '' : 's'} · ${scheduledTasks.length} task${scheduledTasks.length === 1 ? '' : 's'} planned at a time · Drag personal commitments above or below another item to move them`;
}

export function renderChrome(selectedDate, view, status) {
  $('#date-label').textContent = dateLabel(selectedDate);
  $('#day-title').textContent = FULL_DAY_FMT.format(new Date(`${selectedDate}T12:00:00`));
  $('#board-view').hidden = view !== 'board';
  $('#day-view').hidden = view !== 'day';
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('is-active', button.dataset.view === view));
  $('#sync-status').textContent = status;
}

export function showNotice(message, { actionLabel = '', onAction = null, duration = 5000 } = {}) {
  const notice = $('#notice');
  const action = $('#notice-action');
  $('#notice-text').textContent = message;
  noticeActionHandler = onAction;
  if (actionLabel && onAction) {
    action.textContent = actionLabel;
    action.hidden = false;
  } else {
    action.hidden = true;
  }
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.hidden = true;
    action.hidden = true;
    noticeActionHandler = null;
  }, duration);
}

$('#notice-action')?.addEventListener('click', () => {
  const handler = noticeActionHandler;
  noticeActionHandler = null;
  clearTimeout(noticeTimer);
  $('#notice').hidden = true;
  $('#notice-action').hidden = true;
  handler?.();
});
