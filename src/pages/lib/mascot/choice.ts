import { useSyncExternalStore } from 'react';

const KEY = 'mascotHidden';

const listeners = new Set<() => void>();
/** The choice when it couldn't be saved: it then lasts until a reload. */
let unsaved: boolean | null = null;

/** Whether the customer turned Max off on this device. */
export function isMascotHidden(): boolean {
  if (unsaved != null) return unsaved;
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    // Storage is blocked (in-app browsers, strict privacy modes).
    return false;
  }
}

/** Turns Max off or on for this device, at once and in all its tabs. */
export function setMascotHidden(hidden: boolean) {
  try {
    if (hidden) localStorage.setItem(KEY, 'true');
    else localStorage.removeItem(KEY);
    unsaved = null;
  } catch {
    unsaved = hidden;
  }
  listeners.forEach((listener) => listener());
}

/** Calls back when the choice changes, here or in another tab. */
export function subscribeMascotHidden(listener: () => void) {
  const onStorage = ({ key }: StorageEvent) => {
    // No key: everything was cleared.
    if (key === KEY || key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The choice for a component. Hidden on the server, where nobody knows it. */
export const useMascotHidden = () =>
  useSyncExternalStore(subscribeMascotHidden, isMascotHidden, () => true);
