
// ─── bullet popup ─────────────────────────────────────────────────────────────

const bpop = document.getElementById('bpop');
let bpopTimer = null;
let bpopShowTimer = null;   // dwell-before-show timer for the bullet hover
// A hover-opened menu shows only the primary actions until the user clicks "More
// actions" once; then it stays fully expanded for the rest of the session (power users
// shouldn't re-expand every open). Keyboard/touch/Shift+F10 opens ignore this and are
// always full.
let bpopExpanded = false;
bpop.addEventListener('mouseenter', () => clearTimeout(bpopTimer));
bpop.addEventListener('mouseleave', scheduleBpopHide);
// The menu's items act on mousedown and hide it, so the trailing click would land on whatever is
// underneath. A real press arms a one-shot guard that the capture-phase click handler below
// consumes. Keyboard Enter/Space dispatch an untrusted mousedown with no click to follow, so it
// must not arm. preventDefault keeps the editor's caret.
bpop.addEventListener('mousedown', e => { e.preventDefault(); if (e.isTrusted) _bpopSwallowClick = true; });
// Keyboard nav (UXP-14): same §7 menu pattern as the Column panel. Items are the
// type-switcher buttons + the action rows; Enter/Space fire their mousedown handler.
bpop.addEventListener('keydown', e => {
  if (e.defaultPrevented || isImeKey(e)) return;
  const items = [...bpop.querySelectorAll('.bpop-type, .cmd-item, .tp-chip')];   // UXP-56: include the todo-picker chips
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(idx + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  // #1464: Tab stays IN the menu, wrapping like the arrows; leaking it would reach the help button
  // BEHIND the still-open popup -- two surfaces up at once, neither owning focus. The File menu keeps all thirty of its
  // stops inside itself, so a menu that leaks Tab makes one key mean two things in one app (P1).
  // Escape is still the way out, which is where a menu is supposed to send you.
  else if (e.key === 'Tab') { e.preventDefault(); items[((e.shiftKey ? idx - 1 : idx + 1) + items.length) % items.length]?.focus(); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.activeElement?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hideBpop(); bpopRestoreFocus(); }
});
// The node id to restore focus to when the popup gives focus back.
let bpopReturnFocus = null;
document.addEventListener('focusin', e => {
  if (bpopReturnFocus == null || !bpop.classList.contains('on') || bpop.contains(e.target)) return;
  bpopReturnFocus = null;
  hideBpop();
}, true);
// #1411: ONE restore, and it is deliberately NOT inside hideBpop -- an outside-click dismissal must
// leave the caret wherever the user just clicked. Escape, the to-do picker's APPLY branch and every
// acting row (#1464) use it, so no menu path drops focus on <body>. Refocus by id, because an apply
// re-renders the row it is about.
//
// Two things keep this from firing where it should not. It only acts when the action left focus on
// <body>, so the many rows that open a dialog and put focus in its first field are untouched. And it
// only runs for a KEYBOARD-opened menu, because .node-content's focus handler enters edit mode --
// restoring after a mouse click would drop a caret into a point the user only opened a menu on.
function bpopRestoreAfterAction(nodeId, fallbackIdx) {
  if (nodeId == null) return;
  requestAnimationFrame(() => {
    // "Somewhere usable" excludes the menu we just dismissed: the activated row keeps focus for a
    // frame after hideBpop (which only drops a class), so a plain !== body test reads as "the action
    // placed focus" and bails, and focus falls to <body> a moment later anyway. Measured.
    const ae = document.activeElement;
    if (ae && ae !== document.body && (!bpop.contains(ae) || bpop.classList.contains('on'))) return;   // the action placed focus deliberately, in a picker it opened here too
    bpopReturnFocus = nodeId;
    bpopRestoreFocus(fallbackIdx);
  });
}

function bpopRestoreFocus(fallbackIdx = null) {
  const id = bpopReturnFocus; bpopReturnFocus = null;
  if (!id) return;
  const live = document.querySelector(`.node-content[data-id="${CSS.escape(String(id))}"]`);
  if (live) { focusReturnTarget(live); keepCaretInView(live); return; }   // at the end of the text: at its start, a letter typed next broke the `#TODO`
  // #1411: the row can be GONE, and by the user's own doing -- choosing DONE with "Show done" off
  // hides it. Landing on <body> there would be the #1400 dead end, so take the point that now
  // occupies its place, the same "surviving neighbour" rule the delete ops use. The flash still
  // explains where the row went; this just stops the next Tab restarting from the top of the page.
  if (fallbackIdx == null) return;
  const rows = [...document.querySelectorAll('.node-content[data-id]')];
  if (rows.length) focusReturnTarget(rows[Math.min(fallbackIdx, rows.length - 1)]);
}
