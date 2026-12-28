
// #1536: BORROWED FOCUS IS RETURNED (P3). A textarea has to be focused to be selected, and removing
// the focused element drops focus to <body> -- which in a contenteditable outliner means the caret is
// gone, arrows do nothing and the next keystroke lands nowhere. This runs on exactly the paths where
// the clipboard API said no (an insecure context, a document that has lost focus, a denied
// permission), so the person least likely to have a working clipboard also lost their place. Measured
// in a real browser: with the write resolving, focus is back in the point 50ms after Copy link; with
// it rejecting, focus is on <body> and stays there. Restored on the failure path too, because that is
// the path this whole function IS.
//
// #1585: AND IT SAYS WHETHER IT WORKED. `execCommand('copy')` reports a refusal by RETURNING false
// (unsupported, disabled, no user activation) far more often than by throwing, so it returns the command's own answer (false on a throw) and announces
// nothing: the door reports, from this answer, through writeClipboard.
function fallbackCopy(text) {
  const prev = document.activeElement;
  // The caret is recorded as the app's own LOGICAL offset, not a DOM Range: borrowing focus blurs the
  // point, which refolds it and replaces the text node a Range would be anchored to (measured:
  // `isConnected` is false by the time the textarea is gone, and `addRange` then throws "the given
  // range isn't in document"). An offset survives the refold, which is why #814 uses one too.
  const isPoint = !!prev && prev.classList?.contains('node-content');
  let caret = isPoint ? getCaretOffset(prev) : null;
  const giveItBack = () => {
    if (!prev || prev === document.body || typeof prev.focus !== 'function' || !prev.isConnected) return;
    if (isPoint) caret = reopenedOffset(nodeById(prev.dataset.id), caret);   // the borrowed focus committed the point
    prev.focus();
    // and the caret WHERE it was: refocusing a contenteditable alone collapses to its start,
    // which moves the insertion point a copy was never supposed to touch.
    if (caret != null) { try { setCaretByOffset(prev, caret); } catch (_) {} }
  };
  let ok = false, ta = null;
  try {
    ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    ok = document.execCommand('copy') === true;
  } catch (_) { ok = false; }
  if (ta && ta.parentNode) ta.parentNode.removeChild(ta);   // removed even after a throw
  giveItBack();
  return ok;
}

// #1585: THE clipboard write, as a pure decision over injected parts so it runs in Node. Resolves
// true only when the text really reached the clipboard: the async API resolved, or it was missing or
// refused and the execCommand fallback answered exactly `true`. Every other outcome is false. It
// never rejects, so a door's `.then` is the whole story. With no API the fallback runs
// SYNCHRONOUSLY, still inside the user's gesture, which execCommand needs; a synchronous throw from
// the API falls back exactly like a rejection.
function clipboardWriteVia(text, api, execCopy) {
  const fallback = () => { try { return execCopy(text) === true; } catch (_) { return false; } };
  if (!api || typeof api.writeText !== 'function') return Promise.resolve(fallback());
  let pending;
  try { pending = api.writeText(text); } catch (_) { return Promise.resolve(fallback()); }
  return Promise.resolve(pending).then(() => true, () => fallback());
}
// The only place the app touches the system clipboard (a census in tests/test.mjs holds that).
function writeClipboard(text) { return clipboardWriteVia(String(text), navigator.clipboard, fallbackCopy); }

// #1585: what a refused clipboard write says, one sentence per door (#1500: one failure, one
// sentence), each naming a way forward that was driven before it was written down. `n` and `mod`
// are for the two point doors, whose points are still held for an in-app paste. Pure.
function clipboardFailMessage(door, n, mod) {
  const blocked = 'The browser blocked the clipboard';
  const them = n === 1 ? 'it' : 'them';
  switch (door) {
    case 'link':     return `${blocked}, so the link was not copied. To link to this point, type [[ in another point and pick it.`;
    case 'page':     return `${blocked}, so the page link was not copied. Copy it from the address bar instead.`;
    case 'footnote': return `${blocked}, so the footnote link was not copied. To cite it again, choose Cite footnote from the @ menu.`;
    case 'table':    return `${blocked}, so the table was not copied. To save it instead, select its point and choose Export .md.`;
    case 'cells':    return `${blocked}, so the cells were not copied. Click into a cell to select and copy its text by hand.`;
    case 'copy':     return `Copied ${ptsLabel(n)} for pasting inside Pointliner only. ${blocked}, so press Esc first, then paste ${them} here with ${mod}+V.`;
    case 'cut':      return `Cut ${ptsLabel(n)} for pasting inside Pointliner only. ${blocked}, so paste ${them} here with ${mod}+V, or press ${mod}+Z to undo.`;
  }
  return `${blocked}, so nothing was copied. Try again.`;
}
