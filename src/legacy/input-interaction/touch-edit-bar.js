
// ── touch edit bar ────────────────────────────────────────────────────────────
// While a single point is being edited on a touch device, show a strip of structural
// controls (outdent / indent / move up / move down) pinned above the on-screen keyboard.
// This is the reliable, discoverable way to reorder and nest on touch, where dragging the
// bullet is fiddly (the finger occludes the target; one gesture must disambiguate
// tap/hold/drag/scroll). Each arrow reuses the same single-point core the Tab/Alt keys
// use, so the structural result and undo are identical; render()'s self-protect commits
// the in-progress text edit and re-enters the point, so tapping an arrow keeps you editing.
const editBar = document.getElementById('edit-bar');
// The point the bar currently acts on. `pointEdit.id` is the live edit target; we cache
// it because a tap on a bar button (mousedown/pointer) fires before any blur re-check.
function editBarTargetId() { return pointEdit.id; }

function updateEditBar() {
  // Show only on touch, only while a normal point (not a base/table) is being edited.
  const id = editBarTargetId();
  const node = id != null ? nodeById(id) : null;
  const show = IS_TOUCH && node && node.type !== 'base';
  editBar.classList.toggle('on', !!show);
  editBar.setAttribute('aria-hidden', show ? 'false' : 'true');
  document.body.classList.toggle('eb-on', !!show);   // #1884: lets a short landscape screen drop the toolbar mid-edit
  updateQuickBar();   // #566: the quick bar and the edit bar swap — one bottom bar at a time
  if (!show) return;
  positionEditBar();
  // UXP-259: the bar is display:none until .on, so a strip measured while hidden reports
  // clientWidth 0 and the cue would be wrong on first show. Re-sync now that it is visible.
  syncScrollCue(document.getElementById('eb-tools'));
  // Disable dead-end directions (P4: a control that would do nothing is disabled, not silently inert).
  const parent = parentOf(id), idx = parent ? parent.children.findIndex(c => c.id === id) : -1;
  const canIndent  = !!parent && idx > 0;
  const canOutdent = !!parent && parent !== root && !(zoomRoot.id && parent.id === zoomRoot.id) && !!parentOf(parent.id);
  const canUp   = !!parent && idx > 0;
  const canDown = !!parent && idx >= 0 && idx < parent.children.length - 1;
  document.getElementById('eb-indent').disabled  = !canIndent;
  document.getElementById('eb-outdent').disabled = !canOutdent;
  document.getElementById('eb-up').disabled   = !canUp;
  document.getElementById('eb-down').disabled = !canDown;
}
// Lift the bar to sit just above the on-screen keyboard. visualViewport shrinks when the
// keyboard is up; its offsetTop+height is the visible bottom. Fall back to bottom:0.
function positionEditBar() {
  const vv = window.visualViewport;
  editBar.classList.toggle('eb-tight', IS_TOUCH && vv?.scale === 1 &&
    window.innerWidth > window.innerHeight && vv.height < 130);
  editBar.style.bottom = keyboardInset() + 'px';
  reseatToast();
}
// A structural button: run the move, keep the point focused, refresh the bar's state.
function editBarMove(fn) {
  const id = editBarTargetId();
  if (id == null) return;
  fn(id);
  // render()+focusNode re-enter the point; refresh disabled states next frame.
  requestAnimationFrame(updateEditBar);
}
// Keyboard focus may visit several buttons before activation. Leaving both surfaces commits normally.
let barEdit = null;
function holdEditForBar(content, target, finishBlur) {
  if (!editBar.contains(target)) return false;
  barEdit = { content, offset: getCaretOffset(content), finishBlur };
  return true;
}
editBar.addEventListener('focusout', e => {
  if (!barEdit || editBar.contains(e.relatedTarget)) return;
  const { content, finishBlur } = barEdit;
  barEdit = null;
  if (content !== e.relatedTarget && content.isConnected && content.dataset.editing) {
    finishBlur();
    requestAnimationFrame(updateEditBar);
  }
});
editBar.addEventListener('mousedown', e => e.preventDefault()); // gaps and disabled directions too
editBar.addEventListener('pointerdown', e => e.preventDefault());
editBar.addEventListener('touchend', e => { if (e.cancelable) e.preventDefault(); });
function ebBtn(elId, fn) {
  const el = document.getElementById(elId);
  const activate = () => {
    if (el.disabled) return;
    if (barEdit) {
      const { content, offset } = barEdit;
      if (!content.isConnected || !content.dataset.editing) return;
      content.focus();
      setCaretByOffset(content, offset);
    }
    const before = document.activeElement;
    const offset = elId === 'eb-undo' && before.matches('.node-content[data-editing]') ? getCaretOffset(before) : null;
    fn();
    const after = document.activeElement;
    if (offset != null && after !== before && after.matches('.node-content[data-editing]') &&
        after.dataset.id === before.dataset.id) setCaretByOffset(after, offset);
  };
  let press = null;
  el.addEventListener('pointerdown', e => { press = e; });
  el.addEventListener('pointerup', e => {
    if (press?.pointerId !== e.pointerId) return;
    const start = press;
    press = null;
    if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 12) return;
    // Touch implicitly captures the pointer, even when the finger lifts outside the button.
    if (e.pointerType && !el.contains(document.elementFromPoint(e.clientX, e.clientY))) return;
    activate();
  });
  el.addEventListener('pointercancel', e => { if (press?.pointerId === e.pointerId) press = null; });
  el.addEventListener('click', e => { if (e.detail === 0) activate(); }); // native keyboard and assistive activation only
}
// UXP-105: the touch insert door. Inline pills (dice/grammar/var/math/link) are otherwise reachable on
// touch only by typing '@' on the soft keyboard. This button types a real '@' at the caret via
// execCommand('insertText'), which fires the normal input handler → checkSlash → the '@' insert
// menu, positioned at the caret. It IS the typed path, so slashApply strips the '@' on pick.
//
// #1516: two separate barriers sit between a mid-text '@' and the menu, and the button clears both:
//   1. the trigger regex needs start-of-text, whitespace or '}' before the sigil, so at `Buy milk|`
//      the typed '@' would produce `Buy milk@` and match NOTHING -- silently, and permanently, since
//      the glued sigil stays in the text and every later keystroke re-fails the same match.
//   2. #1108's bare-trigger carve-out then suppresses even a correctly-spaced mid-text '@', so
//      `Buy milk |` would open nothing at tap time.
// The space is inserted as part of the same execCommand, so it is one undo step and one input
// event; `force` says this menu was ASKED for rather than typed as punctuation.
ebBtn('eb-insert', () => {
  const id = editBarTargetId();
  if (id == null) return;
  const content = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  if (!content) return;
  content.focus();                              // pointerdown+preventDefault kept the caret; ensure focus for execCommand
  const sigil = insertSigilNeedsSpace(editableText(content), getCaretOffset(content)) ? ' @' : '@';
  document.execCommand('insertText', false, sigil);
  // The input handler already ran checkSlash and (correctly, for a typed bare sigil) hid the menu.
  // This is the button saying it meant it.
  checkSlash(content, id, { force: true });
});
// #437: the touch front door for "make this line a to-do". Toggles the `- [ ]` marker on the caret's
// line (the touch twin of typing `- [ ]` or the long-press type-switcher). Mirrors the Ctrl+Shift+X
// keydown path: rewrite node.text, re-render edit HTML, restore the caret shifted by the marker length.
ebBtn('eb-todo', () => {
  const id = editBarTargetId();
  if (id == null) return;
  const content = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  const node = nodeById(id);
  if (!content || !node) return;
  const text = editableText(content);
  const off = getCaretOffset(content);
  const next = toggleTaskLine(text, off);
  if (next === text) return;
  node.text = next;
  content.innerHTML = editModeHTML(node);
  setCaretByOffset(content, Math.max(0, Math.min(off + (next.length - text.length), next.length)));
  markDirty();
  updateEditBar();
  // This button REMOVES the marker as well as adding it, which is the one thing Ctrl/⌘+Shift+X
  // never does — so it says which of the two happened rather than leaving them to guess (P4).
  announce(next.length > text.length ? 'Turned into a to-do' : 'No longer a to-do');
});
ebBtn('eb-outdent', () => editBarMove(outdentNode));
ebBtn('eb-indent',  () => editBarMove(indentNode));
ebBtn('eb-up',   () => editBarMove(id => moveNode(id, -1)));
ebBtn('eb-down', () => editBarMove(id => moveNode(id,  1)));
// ζ: mid-edit undo for touch. Through ebBtn (mousedown+preventDefault) so the tap does not
// blur-then-exit before undo() runs; undo() flushes the active text edit and applyEntry does a
// full render/refocus (the same teardown the Ctrl/Cmd+Z path triggers), so this is caret-safe.
ebBtn('eb-undo', () => undo());
ebBtn('eb-done', () => {
  const id = editBarTargetId();
  document.querySelector(`.node-content[data-id="${id}"][data-editing]`)?.blur();
  updateEditBar();
});
// Track edit focus at the document level so every enter/exit path drives the bar from one
// place. focusin when a point's contenteditable gains focus; focusout when it leaves.
document.addEventListener('focusin', e => {
  if (e.target?.classList?.contains('node-content')) requestAnimationFrame(updateEditBar);
});
document.addEventListener('focusout', e => {
  if (e.target?.classList?.contains('node-content')) {
    // Defer: focus may be moving to a bar button (which we preventDefault, so focus stays)
    // or to another point. Re-check after the dust settles.
    setTimeout(updateEditBar, 60);
  }
});
// Safari can finish panning after input. Recheck once, never chase a reader's swipe.
if (IS_TOUCH && window.visualViewport) {
  const vv = window.visualViewport;
  let pending, width = vv.width, rotating = false;
  const cancel = () => { clearTimeout(pending); rotating = false; };
  document.addEventListener('pointerdown', cancel, true);
  const recheck = (el, rotation = false) => {
    if (!el?.matches?.('.node-content[data-editing]')) return;
    cancel();
    rotating = rotation;
    pending = setTimeout(() => {
      rotating = false;
      if (el !== document.activeElement || !editBar.classList.contains('on') || window.visualViewport.scale > 1) return;
      positionEditBar();
      keepCaretInView(el);
    }, 120);
  };
  document.addEventListener('input', e => recheck(e.target), true);
  // Rotation can shrink the keyboard inset. Wait out the trailing height resizes,
  // but never start a correction for a pan, a keyboard-only resize or a pinch.
  vv.addEventListener('resize', () => {
    if (vv.scale !== 1) return cancel();
    const changed = vv.width !== width;
    width = vv.width;
    if (changed || rotating) recheck(document.activeElement, true);
  });
}
// Both events matter: 'resize' fires when the keyboard opens/closes, but scrolling with
// the keyboard up changes visualViewport.offsetTop via 'scroll' only — without it the bar
// drifts away from the keyboard mid-scroll.
if (window.visualViewport) {
  const track = () => { if (editBar.classList.contains('on')) positionEditBar(); };
  window.visualViewport.addEventListener('resize', track);
  window.visualViewport.addEventListener('scroll', track);
  // The keyboard arriving: the browser scrolls the line above it, but knows nothing of the bar on top.
  let inset = 0;
  window.visualViewport.addEventListener('resize', () => {
    const was = inset; inset = window.visualViewport.scale > 1 ? was : keyboardInset();   // a pinch is not a keyboard
    if (inset > was) keepCaretInView(document.activeElement);
  });
}
