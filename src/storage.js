import { emptyState, localDate, normalizeState } from './model.js';

export const STORAGE_KEY = 'cynkspace-planner-v2';
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

export function loadLocal() {
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current) return normalizeState(JSON.parse(current));
  } catch (error) {
    console.error('Could not read the saved planner data.', error);
  }
  return emptyState();
}

export function saveLocal(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error('Could not save the planner on this device.', error);
    return false;
  }
}

export function downloadBackup(state) {
  const file = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `planner-backup-${localDate()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readBackup(file) {
  if (file.size > MAX_BACKUP_BYTES) throw new Error('That backup file is too large (max 5 MB).');
  const parsed = JSON.parse(await file.text());
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('That backup file does not contain valid planner data.');
  }
  return normalizeState(parsed);
}
