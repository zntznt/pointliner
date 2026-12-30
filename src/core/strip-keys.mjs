// #1519: which keys a transient strip's input lets THROUGH to the global handler. A plain key in
// the box is an EDIT, not a command, and stays; undo/redo and the strip's OWN toggle, which §3
// documents as "the same chord closes it", must pass.
//
// An ALLOW-LIST, not "forward every modified chord". The global handler claims Ctrl+V whenever
// `pointEdit.id == null` (always true inside a strip) and Ctrl+C / Ctrl+X whenever points are
// selected -- so a blanket forward would paste POINTS into the outline instead of text into the
// box, and copy the selected points instead of the selected text. Those chords belong to the
// textarea, and the list says which ones do not.
//
// `typed` = has this textarea been edited since it was BUILT. Undo/redo pass only when it has not.
// Mid-draft, Ctrl+Z is native text undo; forwarding it there would undo a POINT while the user meant
// "take back what I just typed". After a commit the strip rebuilds its textarea, so the native
// history is empty and the document stack is the only thing left to undo. Pure.
function stripChordPasses({ key, ctrl, shift, alt, typed }) {
  if (key === 'Tab') return true;                 // the focus trap owns Tab
  if (!ctrl || alt) return false;
  const k = String(key || '').toLowerCase();
  if (k === 'z' || k === 'y') return !typed;      // undo / redo, once the box has none of its own
  if (shift && (k === 'i' || k === 'j')) return true;   // the strips' own toggles (Inbox, Journal)
  return false;
}
export { stripChordPasses };
