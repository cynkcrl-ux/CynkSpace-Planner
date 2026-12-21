import { emptyState, normalizeState } from './model.js';

const KEY = 'cynkspace-planner-v2';
const LEGACY_KEY = 'planner';

export function loadLocal() {
  try {
    const current = localStorage.getItem(KEY);
    if (current) return normalizeState(JSON.parse(current));
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const migrated = normalizeState(JSON.parse(legacy));
      saveLocal(migrated);
      return migrated;
    }
  } catch (error) {
    console.error('Could not read the saved planner data.', error);
  }
  return emptyState();
}

export function saveLocal(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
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
  link.download = `planner-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export async function readBackup(file) {
  return normalizeState(JSON.parse(await file.text()));
}
