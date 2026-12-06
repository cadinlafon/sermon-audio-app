import { useSyncExternalStore } from 'react';
import { getKeyboardServerSnapshot, getKeyboardSnapshot, subscribeKeyboard } from '../lib/viewport';

/**
 * { open, height } for the on-screen keyboard, fed by the single viewport-lock
 * instance in <ViewportShell>. Replaces the old per-component visualViewport
 * visualViewport listeners. Stays { open: false } on desktop.
 */
export function useKeyboardOpen() {
  return useSyncExternalStore(subscribeKeyboard, getKeyboardSnapshot, getKeyboardServerSnapshot);
}
