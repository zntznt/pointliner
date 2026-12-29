// Minimal transient confirmation toast (no persistent chrome). Self-styled so it
// needs no CSS rule; respects the theme via custom properties.
//
// Pure: the one-element toast channel's priority rule (#391). An error OWNS the element until its
// dwell ends (now+4000), so a hint landing mid-dwell cannot silently replace it (P4-1); a new error
// always may. Clock passed in so the rule is pin-testable.
function toastGate(kind, now, holdUntil) {
  if (kind === 'error') return { paint: true, holdUntil: now + 4000 };
  return { paint: now >= holdUntil, holdUntil };
}
let _hintTimer = null;
let _errorHoldUntil = 0;  // epoch ms until which the shared toast element belongs to an error
let _pendingHint = null;  // the LAST hint deferred during an error dwell; replays after it
// UXP-116: the toast sits above any open bottom-docked panel, bottom-center rather than at the top,
// so it is always looked for in one place (P1). flashBottom returns the CSS length for `bottom`.
// How many pixels at the bottom of the viewport are already spoken for: the docked panels plus
// whichever touch bar is up. 0 on desktop with nothing open, so a caller that subtracts it is
// unchanged there. Extracted from flashBottom so the bullet popup can ask the SAME question — the
// two must not drift, since they are solving one collision at two surfaces.
// On touch mid-edit the edit bar is up (the quick bar is not), so quickBarHeight() is 0: both bars
// are in the sum, or a toast sits UNDER the edit bar (#659).
function bottomStackHeight() {
  const on = id => { const el = document.getElementById(id); return el?.classList.contains('on') ? el.offsetHeight : 0; };
  const docked = on('fn-panel') + on('bl-panel') + on('var-panel') + panelFloorPx(keyboardInset(), quickBarHeight()) + on('edit-bar');   // 0 when none open (#566: the bar is part of the stack)
  const sel = document.getElementById('node-sel-bar');   // floats above the dock, so it counts from its own top
  return sel?.classList.contains('on') ? Math.max(docked, innerHeight - sel.getBoundingClientRect().top) : docked;
}
// The y a popup must not cross: the viewport bottom, less the 8px margin, less whatever the docked
// panels, touch bars and on-screen keyboard already own. Every popup asks this ONE question (UXP-236).
function usableBottom() { return window.innerHeight - 8 - bottomStackHeight(); }
// How much of the layout viewport's bottom the on-screen keyboard covers. innerHeight does not shrink for it.
function keyboardInset() {
  const vv = window.visualViewport;
  return vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
}
// Pure: where a w by h popup goes for an anchor box, inside a usable area. Under the anchor when it
// fits; else on the roomier side, cut to that room so it scrolls (#415). Never over the anchor.
function popupPlace(anchor, w, h, area, gap) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const top = clamp(anchor.top, area.top, area.bottom), bottom = clamp(anchor.bottom, area.top, area.bottom);
  const above = top - gap - area.top, below = area.bottom - bottom - gap;
  const up = h > below && above > below, room = Math.max(0, up ? above : below), fit = Math.min(h, room);
  return { left: clamp(anchor.left, area.left, Math.max(area.left, area.right - w)), top: up ? top - gap - fit : bottom + gap, cap: h > room ? room : null };
}
// Puts an already open popup under (or over) its anchor. The menus that open sideways or park at the
// bottom place themselves; everything that drops from a caret, a cell or a button comes through here.
function placePopup(el, anchor, gap = 4) {
  el.style.left = anchor.left + 'px'; el.style.top = (anchor.bottom + gap) + 'px';
  requestAnimationFrame(() => settlePopup(el, anchor, gap));
}
function settlePopup(el, anchor, gap) {
  el.style.left = '0px'; el.style.maxHeight = '';   // measure its natural size, not one the edge squeezed
  const p = popupPlace(anchor, el.offsetWidth, el.offsetHeight,
    { left: 8, right: window.innerWidth - 8, top: 8 + (window.visualViewport?.offsetTop || 0), bottom: usableBottom() }, gap);
  el.style.left = p.left + 'px'; el.style.top = p.top + 'px'; el.style.maxHeight = p.cap == null ? '' : p.cap + 'px';
}
function flashBottom() {
  const stack = bottomStackHeight();
  const safe = 'env(safe-area-inset-bottom)';
  return stack ? `calc(${stack + 20}px + ${safe})` : `calc(20px + ${safe})`;
}
// Pure: how far a message must rise to clear the line being typed on, stopping at the ceiling. 0 when clear.
function toastLift(toast, line, ceiling) {
  if (!line || toast.top >= line.bottom || toast.bottom <= line.top) return 0;
  return Math.max(0, Math.min(toast.bottom + 8 - line.top, toast.top - ceiling));
}
// Seats the message above the bottom bars and off the caret's line. Runs again while it shows, because
// the caret, the keyboard and the edit bar all move under it.
function placeToast() {
  const el = document.getElementById('flash-hint'), at = document.activeElement;
  if (!el) return;
  el.style.bottom = flashBottom(); el.style.marginBottom = '0px';
  const ceiling = Math.max(window.visualViewport?.offsetTop || 0, document.getElementById('toolbar').getBoundingClientRect().bottom);
  const footer = document.querySelector('#io-back.on #io-card > .io-foot, #io-back.on .builder-pane > .io-foot');
  const avoid = footer ? footer.getBoundingClientRect() : at?.isContentEditable ? caretRectIn(at) : null;
  el.style.marginBottom = toastLift(el.getBoundingClientRect(), avoid, ceiling) + 'px';
}
function reseatToast() { if (document.getElementById('flash-hint')?.style.opacity === '1') placeToast(); }
document.addEventListener('selectionchange', reseatToast);
for (const type of ['resize', 'scroll']) window.visualViewport?.addEventListener(type, reseatToast);
var _pendingTip = '';   // var: a boot-time hint can run before this line
function replayTip() { const t = _pendingTip; _pendingTip = ''; if (t) flashHint(t); }
function flashHint(msg, _replay) {
  const tip = String(msg).startsWith('Tip: ');
  if (tip && document.querySelector('#io-back.on,#graph-back.on,#timeline-back.on')) { _pendingTip = msg; return; }   // advice waits for the dialog to close
  if (!toastGate('hint', Date.now(), _errorHoldUntil).paint) {
    // An error owns the element (#391): don't repaint it mid-dwell. The hint reaches
    // assistive tech now; the LAST deferred hint replays visually after the dwell.
    _pendingHint = msg;
    announce(msg);
    return;
  }
  let el = document.getElementById('flash-hint');
  if (!el) {
    el = document.createElement('div');
    el.id = 'flash-hint';
    document.body.appendChild(el);
  }
  // Re-apply neutral styling every call so a prior flashError (which reddened the shared
  // element) doesn't leave later hints red.
  el.style.cssText = `position:fixed;bottom:${flashBottom()};left:50%;transform:translateX(-50%);z-index:${tip ? 789 : 800};`
    // #654: without width:max-content a centered fixed toast sized to ~50vw and wrapped a long hint
    // into a skinny column; size to content, clamped to the viewport so it never runs off-screen.
    + 'width:max-content;max-width:calc(100vw - 32px);'
    + 'background:var(--fg);color:var(--bg);font-size:var(--fs-md);padding:7px 14px;border-radius:var(--r-md);'
    + 'box-shadow:var(--sh-1);opacity:0;transition:opacity .15s;pointer-events:none';
  el.textContent = msg;
  placeToast();
  if (!_replay) announce(msg); // every toast also reaches assistive tech via the #a11y-live region (a replayed hint was already announced when it was deferred)
  requestAnimationFrame(() => { el.style.opacity = '1'; });
  clearTimeout(_hintTimer);
  // #655: a flat 1400ms fades an instructional hint before it can be read. Scale the dwell with the
  // message length (a floor of 1400ms for a short confirmation, ~3.4s for an 80-char hint), capped.
  _hintTimer = setTimeout(() => { el.style.opacity = '0'; }, hintDwell(msg));
}
// #655: how long a hint stays up, by message length. Floor 1400ms (a short "Saved" confirmation),
// ~35ms/char above ~23 chars, capped at 6s so a very long hint doesn't linger indefinitely. Pure.
function hintDwell(msg) {
  return Math.min(6000, Math.max(1400, 600 + String(msg || '').length * 35));
}

// Error toast: same #flash-hint element as flashHint, but red-tinted and longer-lived so a
// failure (couldn't open a doc, invalid file, save failed) is actually noticed. Restores neutral styling next time
// flashHint fires (both write the same element's cssText).
function flashError(msg) {
  let el = document.getElementById('flash-hint');
  if (!el) { flashHint(''); el = document.getElementById('flash-hint'); }
  el.style.cssText = `position:fixed;bottom:${flashBottom()};left:50%;transform:translateX(-50%);z-index:800;`
    + 'background:var(--bad);color:var(--bad-fg);font-size:var(--fs-md);padding:7px 14px;border-radius:var(--r-md);'
    + 'box-shadow:var(--sh-1);opacity:0;transition:opacity .15s;pointer-events:none;width:max-content;max-width:calc(100vw - 32px)';   // #654: size to content, not ~50vw
  el.textContent = msg;
  placeToast();
  announce(msg);
  requestAnimationFrame(() => { el.style.opacity = '1'; });
  _errorHoldUntil = toastGate('error', Date.now(), 0).holdUntil; // the dwell length lives in toastGate only
  clearTimeout(_hintTimer);
  _hintTimer = setTimeout(() => {
    el.style.opacity = '0';
    _errorHoldUntil = 0;
    // replay the last hint the error displaced (#391) — announced already, so paint-only
    if (_pendingHint) { const m = _pendingHint; _pendingHint = null; flashHint(m, true); }
  }, _errorHoldUntil - Date.now());
}

// One-time touch onboarding (D4): on touch there's no hover, so the bullet's press-hold
// menu and drag-to-nest gestures are invisible. Teach them once with a longer-lived toast
// the first time the app runs on a touch device. Persisted so it never nags again; a
// failed localStorage read just skips it (never blocks boot).
const TOUCH_HINT_KEY = 'pointliner_touchhint';
// #1880: due only on touch, only once, and only with no dialog over the outline. Under the first-run
// Welcome chooser the tip used to paint, time out before a pick, and still burn its key. Pure.
function touchHintDue(isTouch, seen, dialogOpen) { return !!isTouch && !seen && !dialogOpen; }
function maybeShowTouchHint() {
  let seen;
  try { seen = localStorage.getItem(TOUCH_HINT_KEY); } catch (_) { return; }
  if (!touchHintDue(IS_TOUCH, seen, dialogSession.isOpen())) return;   // closeIo retries it
  try { localStorage.setItem(TOUCH_HINT_KEY, '1'); } catch (_) {}
  // Route through flashHint, never hand-write the shared element (#660): flashHint consults
  // toastGate (an active error toast keeps its dwell), resets neutral styling, and scales the dwell with the message length (hintDwell caps at 6s, ample for
  // this instructional tip).
  flashHint('Tip: swipe a point right to indent, left to outdent. Press and hold a bullet for its menu, or drag it to move the point.');
}
// Confirmation-toast helpers (P4-3, UXP-12): every structural/destructive action
// announces what it touched via flashHint — counts include descendants, since a
// subtree op moves/destroys them too. Destructive toasts teach the undo route.
function ptsLabel(n) { return n === 1 ? '1 point' : `${n} points`; }
function countPoints(node) { let c = 1; for (const ch of node.children || []) c += countPoints(ch); return c; }
