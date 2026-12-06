// Keyboard + viewport handling for iOS Safari and installed iOS PWAs.
//
// The problem: when the iOS keyboard opens, the *visual* viewport shrinks but the
// *layout* viewport doesn't, and Safari scrolls the layout viewport to keep the
// focused field visible. Fixed headers/bottom bars get pushed off-screen, the page
// jumps, and it can stay shifted after the keyboard closes.
//
// The fix is `viewport-lock` (https://github.com/jmmoser/viewport-lock), mounted
// once at the app root by <ViewportShell>. It sizes an app-shell container to the
// visual viewport, stops the browser scrolling the window to focused fields, and
// resets any window drift. This file holds the pieces around it:
//   • feature detection (only iOS/iPadOS WebKit needs it),
//   • the resize/scroll callbacks we hand to the library (zoom-aware sizing,
//     keyboard-open detection, revealing the focused field),
//   • a filtered event target that narrows the library's tap interception,
//   • a tiny store so components can ask "is the keyboard open?".
// There is deliberately no other visualViewport listener anywhere in the app.

/** Elements that raise the on-screen keyboard (mirrors viewport-lock's own list). */
const KEYBOARD_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);

export function isKeyboardField(el) {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
  if (el.tagName === 'INPUT') return KEYBOARD_INPUT_TYPES.has(el.type.toLowerCase()) && !el.readOnly && !el.disabled;
  return el.isContentEditable;
}

/**
 * Feature detection — no user-agent sniffing.
 * `-webkit-touch-callout` is implemented only by iOS/iPadOS WebKit (every iOS browser),
 * which is exactly where the keyboard overlays the page instead of resizing it.
 * Android Chrome resizes the layout itself (see `interactive-widget=resizes-content`
 * in index.html), and desktop browsers have no on-screen keyboard, so both keep the
 * normal document scrolling they had before.
 */
export const VIEWPORT_LOCK_ENABLED = typeof window !== 'undefined'
  && 'visualViewport' in window
  && (
    (navigator.maxTouchPoints > 0 && typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none'))
    // Dev-only switch for testing the shell in a desktop browser; stripped from production builds.
    || (import.meta.env.DEV && devForced())
  );

function devForced() {
  try { return localStorage.getItem('viewport-lock:force') === '1'; } catch { return false; }
}

// ── keyboard state store (read with useKeyboardOpen) ─────────────────────────
let keyboard = { open: false, height: 0 };
const listeners = new Set();
export function subscribeKeyboard(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function getKeyboardSnapshot() { return keyboard; }
const SERVER_SNAPSHOT = { open: false, height: 0 };
export function getKeyboardServerSnapshot() { return SERVER_SNAPSHOT; }

function setKeyboard(open, height) {
  if (keyboard.open === open && Math.abs(keyboard.height - height) < 2) return;
  keyboard = { open, height };
  document.documentElement.toggleAttribute('data-keyboard-open', open);
  listeners.forEach(fn => fn());
}

// ── callbacks handed to viewport-lock ───────────────────────────────────────
const MIN_KEYBOARD_PX = 150;      // smaller changes are Safari's toolbar or the iPad shortcut bar
const baselines = new Map();      // keyboard-closed height per viewport width (portrait / landscape / split view)

/** Unzoomed visible height. visualViewport.height shrinks when the user pinch-zooms;
 * multiplying by scale undoes that so zooming never squashes the layout. */
function visibleHeight(vv) { return Math.round(vv.height * vv.scale); }

/**
 * `onResize` for viewport-lock: runs on every visualViewport resize (keyboard opening,
 * closing, changing size, rotation, split view). Replaces the library's default
 * `container.style.height = visualViewport.height` with a zoom-aware version, and
 * tracks whether the keyboard is open.
 */
export function handleViewportResize(_height, container) {
  const vv = window.visualViewport;
  const h = visibleHeight(vv);
  container.style.height = `${h}px`;
  document.documentElement.style.setProperty('--vl-height', `${h}px`);

  const wasOpen = keyboard.open;
  const open = trackKeyboard();

  if (open) {
    // The library focuses fields with preventScroll, so nothing scrolls them into view.
    // Once the keyboard has taken its space, bring the field above it.
    requestAnimationFrame(() => revealField(document.activeElement));
  } else if (wasOpen && Math.abs(vv.scale - 1) < 0.01 && (window.scrollX || window.scrollY)) {
    // Keyboard just closed: iOS sometimes leaves the page shifted. Put it back.
    window.scrollTo(0, 0);
  }
}

/**
 * Updates the keyboard store from the current visual viewport and returns whether
 * the keyboard is open. The tallest height seen at a given width is the keyboard-
 * closed height; a new width (rotation, split view) starts its own baseline.
 * Used by handleViewportResize on iOS, and on its own (see ViewportShell) on other
 * touch devices so the bottom nav still steps aside while typing there.
 */
export function trackKeyboard() {
  const vv = window.visualViewport;
  const h = visibleHeight(vv);
  const w = Math.round(vv.width * vv.scale);
  const base = Math.max(baselines.get(w) || 0, h);
  baselines.set(w, base);
  const kbHeight = base - h;
  const open = kbHeight > MIN_KEYBOARD_PX && isKeyboardField(document.activeElement);
  setKeyboard(open, open ? kbHeight : 0);
  return open;
}

/**
 * `onScroll` for viewport-lock. Same as the library default (undo window drift),
 * except while the user is pinch-zoomed: then visual-viewport scrolling is the user
 * panning around, and resetting it would fight them.
 */
export function handleViewportScroll() {
  const vv = window.visualViewport;
  if (Math.abs(vv.scale - 1) > 0.01) return;
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
}

// ── revealing the focused field ─────────────────────────────────────────────
function scrollParent(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}

/** Scroll the field's own scroll container (never the window) so it sits above the keyboard. */
export function revealField(el) {
  if (!keyboard.open || !isKeyboardField(el)) return;
  const scroller = scrollParent(el);
  if (!scroller) return;
  const r = el.getBoundingClientRect();
  const s = scroller.getBoundingClientRect();
  const isRoot = scroller.hasAttribute('data-scroll-root');
  // Fixed top bar overlaps the root scroller; other scrollers (modals, lists) start where they are.
  const topInset = isRoot ? parseFloat(getComputedStyle(scroller).getPropertyValue('--vl-top-inset')) || 0 : 0;
  const visibleTop = s.top + topInset + 8;
  const visibleBottom = Math.min(s.bottom, visibleHeight(window.visualViewport)) - 16;
  if (r.bottom > visibleBottom) scroller.scrollTop += Math.min(r.bottom - visibleBottom, r.top - visibleTop);
  else if (r.top < visibleTop) scroller.scrollTop -= visibleTop - r.top;
}

// ── narrowing viewport-lock's tap interception ──────────────────────────────
/**
 * viewport-lock listens for `touchend` on the target we give it and, for text fields,
 * calls preventDefault() + focus({ preventScroll: true }). That is what stops the page
 * jump, but applied to *every* touchend it also:
 *   • focuses a field when the user was scrolling a form and lifted their finger on it,
 *   • eats the tap that places the caret inside a field that's already focused,
 *   • blocks pinch gestures and long-press text selection,
 *   • stops a tap on a <label> from toggling its checkbox/radio (it focuses it instead).
 * We hand the library this wrapper instead of the bare element; it forwards only the
 * plain taps the library should handle. (viewport-lock@0.0.1 only ever calls
 * add/removeEventListener('touchend') on its target — the version is pinned exactly.)
 */
export function createFilteredTarget(getElement) {
  const wrapped = new Map();
  let start = null;
  let bound = null;
  const onStart = (e) => {
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY, at: Date.now(), multi: e.touches.length > 1 };
  };
  const shouldPass = (e) => {
    const t = e.changedTouches[0];
    if (!start || !t || start.multi || e.touches.length > 0) return false;           // pinch / multi-finger
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) return false;      // it was a scroll or drag
    if (Date.now() - start.at > 500) return false;                                     // long press → native selection
    const el = e.target;
    if (!(el instanceof HTMLElement)) return false;
    if (el.tagName === 'LABEL') return isKeyboardField(el.control);                    // checkbox/radio/select labels behave natively
    const field = el.closest('input, textarea, [contenteditable]');
    if (field && field === document.activeElement) return false;                      // already focused: keep native caret taps
    return true;
  };
  return {
    addEventListener(type, fn, opts) {
      const el = getElement();
      if (!el) return;
      bound = el;
      const w = (e) => { if (shouldPass(e)) fn(e); };
      wrapped.set(fn, w);
      el.addEventListener('touchstart', onStart, { passive: true, capture: true });
      el.addEventListener(type, w, opts);
    },
    removeEventListener(type, fn) {
      const el = bound;                 // the element we attached to (the ref may already be cleared on unmount)
      const w = wrapped.get(fn);
      if (!el || !w) return;
      el.removeEventListener('touchstart', onStart, { capture: true });
      el.removeEventListener(type, w);
      wrapped.delete(fn);
    },
  };
}

/** Where portals (search, side panels, media viewers) should render, so they sit inside
 * the app shell — sized to the area above the keyboard — rather than on <body>. */
export function getOverlayRoot() {
  return document.getElementById('app-overlays') || document.body;
}

// ── page scrolling (works with or without the shell) ────────────────────────
// On iOS the page scrolls inside [data-scroll-root], not the window, so anything
// that reads or sets the page's scroll position goes through these helpers.
function scrollRoot() {
  return VIEWPORT_LOCK_ENABLED ? document.querySelector('[data-scroll-root]') : null;
}
export function getPageScroll() {
  const root = scrollRoot();
  return root ? root.scrollTop : window.scrollY;
}
export function scrollPageTo(top = 0, behavior = 'auto') {
  const root = scrollRoot();
  if (root) root.scrollTo({ top, behavior });
  else window.scrollTo({ top, behavior });
}
/** Listen for page scrolling; returns the unsubscribe function. */
export function onPageScroll(fn) {
  const target = scrollRoot() || window;
  target.addEventListener('scroll', fn, { passive: true });
  return () => target.removeEventListener('scroll', fn);
}
