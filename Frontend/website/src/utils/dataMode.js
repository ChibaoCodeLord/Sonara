import { useEffect, useState } from 'react';

export const DATA_MODE_KEY = 'sonara-data-mode-v1';
export const VALID_DATA_MODES = ['half-mock', 'full-api'];

const listeners = new Set();

function readEnvDefault() {
  try {
    const raw = String(import.meta.env?.VITE_DATA_MODE || '').trim().toLowerCase();
    if (VALID_DATA_MODES.includes(raw)) return raw;
  } catch {}
  return 'half-mock';
}

export function getDataMode() {
  try {
    const stored = localStorage.getItem(DATA_MODE_KEY);
    if (VALID_DATA_MODES.includes(stored)) return stored;
  } catch {}
  return readEnvDefault();
}

export function isFullApiMode() {
  return getDataMode() === 'full-api';
}

export function setDataMode(mode) {
  const next = VALID_DATA_MODES.includes(mode) ? mode : 'half-mock';
  try {
    localStorage.setItem(DATA_MODE_KEY, next);
  } catch {}
  for (const fn of listeners) {
    try { fn(next); } catch {}
  }
  return next;
}

export function subscribeDataMode(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDataMode() {
  const [mode, setMode] = useState(getDataMode);
  useEffect(() => subscribeDataMode(setMode), []);
  return {
    mode,
    isFullApi: mode === 'full-api',
    setMode: setDataMode,
  };
}
