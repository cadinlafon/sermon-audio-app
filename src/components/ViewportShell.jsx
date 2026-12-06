import { useEffect, useRef, useState } from 'react';
import { useViewportLock } from 'viewport-lock/react';
import {
  VIEWPORT_LOCK_ENABLED, createFilteredTarget, handleViewportResize, handleViewportScroll, isKeyboardField, revealField, trackKeyboard,
} from '../lib/viewport';

/**
 * The app shell. Mount once, at the root.
 *
 * On iOS/iPadOS (see VIEWPORT_LOCK_ENABLED) it becomes a fixed container sized to
 * the visible area above the keyboard, with one scroll area inside it, and runs
 * viewport-lock over the whole app. Because the shell is also the containing block
 * for position: fixed (see GlobalStyles), the top bar, bottom nav, composers, modals
 * and floating buttons all sit inside the visible area instead of behind the keyboard.
 *
 * Everywhere else it's two plain <div>s and the page scrolls exactly as before.
 */
export default function ViewportShell({ children }) {
  const shellRef = useRef(null);
  const scrollerRef = useRef(null);
  // Stable ref object, as useViewportLock expects for eventTargetRef.
  // It looks the shell up by id when viewport-lock attaches (after mount).
  const [eventTargetRef] = useState(() => ({ current: createFilteredTarget(() => document.getElementById('app-shell')) }));

  useViewportLock(shellRef, {
    enabled: VIEWPORT_LOCK_ENABLED,
    onResize: handleViewportResize,
    onScroll: handleViewportScroll,
    eventTargetRef,
  });

  // Turns on the shell CSS (GlobalStyles). Done here, not in index.html, so a
  // non-iOS device never sees the locked layout even for a frame.
  useEffect(() => {
    if (!VIEWPORT_LOCK_ENABLED) return undefined;
    document.documentElement.classList.add('vl-on');
    return () => document.documentElement.classList.remove('vl-on');
  }, []);

  // Other touch devices (Android) don't get the lock — their browser already resizes the
  // page for the keyboard — but layouts still want to know when it's open. This is the
  // only visualViewport listener there, and it never runs alongside the lock.
  useEffect(() => {
    const vv = window.visualViewport;
    if (VIEWPORT_LOCK_ENABLED || !vv || navigator.maxTouchPoints === 0) return undefined;
    const onResize = () => trackKeyboard();
    vv.addEventListener('resize', onResize, { passive: true });
    // Focus leaving a field can close the keyboard without a resize we can rely on.
    document.addEventListener('focusout', onResize);
    return () => { vv.removeEventListener('resize', onResize); document.removeEventListener('focusout', onResize); };
  }, []);

  // Moving between fields with the keyboard already up (iOS ‹ › arrows, Return to
  // next field) doesn't resize the viewport, so reveal the newly focused field here.
  useEffect(() => {
    const shell = shellRef.current;
    if (!VIEWPORT_LOCK_ENABLED || !shell) return undefined;
    const onFocusIn = (e) => { if (isKeyboardField(e.target)) requestAnimationFrame(() => revealField(e.target)); };
    shell.addEventListener('focusin', onFocusIn);
    return () => shell.removeEventListener('focusin', onFocusIn);
  }, []);

  // (Per-page scroll reset / restore on navigation lives in App.jsx, which uses the
  // scroll helpers in lib/viewport.js so it works with this shell's scroll area.)

  return (
    <div id="app-shell" ref={shellRef}>
      <div data-scroll-root ref={scrollerRef}>{children}</div>
      <div id="app-overlays" />
    </div>
  );
}
