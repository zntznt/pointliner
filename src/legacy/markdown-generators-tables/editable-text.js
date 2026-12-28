

// ══════════════════ DOMAIN: Markdown, generators & tables ══════════════════
// ─── markdown ─────────────────────────────────────────────────────────────────

// Zero-width space used by insertLineBreak to anchor the caret on blank lines.
const ZWSP = '​';
// Read a live contenteditable's text: token spans contribute their raw [[TYPE:KEY]]
// token, <br> contributes \n, text nodes are taken verbatim minus ZWSP anchors.
// Every <br> but one that ENDS the editable with nothing after it. That one is the browser's
// placeholder: when the last line of a contenteditable empties, Chromium leaves a <br> to hold the
// line open, and a <br> at the end of a block draws no line of its own (#1612). A line break the reader TYPES is a "\n" text node (insertLineBreak), never a
// <br>, so every typed newline reads as before; anything after the <br>, a ZWSP anchor included,
// keeps its line and its "\n".
function editableText(el) {
  let out = '', tailBr = false;
  function walk(node) {
    if (node.nodeType === 3) { if (node.nodeValue) tailBr = false; out += node.nodeValue.replace(/​/g, ''); return; }
    if (node.nodeType !== 1) return;
    if (node.dataset && node.dataset.token) { out += node.dataset.token; tailBr = false; return; }
    if (node.nodeName === 'BR') { out += '\n'; tailBr = true; return; }
    for (const c of node.childNodes) walk(c);
  }
  for (const c of el.childNodes) walk(c);
  return tailBr ? out.slice(0, -1) : out;
}

// Pure caret math for a trigger-menu apply: remove the trigger run (the trigger char
// plus the `queryLen` characters the picker matched) from `text` starting at `offset`,
// optionally splicing `insert` in its place. Returns the new text and the caret offset
// that lands just after whatever was inserted (or at `offset` when `insert` is empty).
// The slash blind-apply and every builder apply path share this so the strip math lives
// in ONE testable place. DOM-free by design.
// The inverse of stripTriggerRun. Splice a run the user typed into the palette's search box
// back into the point, just after the trigger run it was typed "into", so text typed after a wrong
// trigger is never destroyed with the palette. Any trigger will sometimes be wrong, so the recovery
// cannot depend on the trigger being right (#1108). DOM-free by design, like stripTriggerRun.
// The search box is SEEDED with the matched query (#1396), so those characters are in the point AND
// at the front of the box. The box therefore REPLACES the query rather than following it: that
// removes trigger+query, this puts the trigger's run back as whatever the box now holds, which also
// stays right once the box is EDITED (#1466).
// Nothing is lost by replacing: those characters are by construction the box's own opening value,
// and an empty box never reaches here (builderReturnTypedText returns early on no text).
function restoreTypedRun(text, offset, queryLen, typed) {
  const from = Math.min(offset + 1, text.length);            // just past the trigger char
  const to = Math.min(from + queryLen, text.length);         // ...to the end of the matched query
  const seed = text.slice(from, to);
  let t = String(typed || '');
  if (t.toLowerCase().startsWith(seed.toLowerCase())) t = seed + t.slice(seed.length);   // the box is seeded in lowercase
  return { text: text.slice(0, from) + t + text.slice(to), caret: from + t.length };
}

function stripTriggerRun(text, offset, queryLen, insert = '') {
  const rawLen = 1 + queryLen;                       // trigger char + matched query
  const before = text.slice(0, offset);
  const after = text.slice(offset + rawLen);
  return { text: before + insert + after, caret: offset + insert.length };
}

// Block-aware serialization for the table "✏ markdown" editor. That editor is a plain
// multi-line contenteditable (no pills/tokens), and pressing Enter makes the browser wrap
// the new line in a <div>/<p> block. editableText (tuned for the pill/caret editor, which
// never emits block wrappers) would glue a block onto the preceding text with no newline —
// silently dropping an appended #+TBLFM: line. Here a block boundary counts as a line break
// so appended/edited lines survive the commit. Kept separate so the caret-math suite that
// pairs with editableText is untouched. #1612: the same placeholder rule as editableText, so a
// cleared markdown editor reads as "", not "\n".
function editableTextBlocks(el) {
  let out = '', tailBr = false;
  function walk(node) {
    if (node.nodeType === 3) { if (node.nodeValue) tailBr = false; out += node.nodeValue.replace(/​/g, ''); return; }
    if (node.nodeType !== 1) return;
    if (node.nodeName === 'BR') { out += '\n'; tailBr = true; return; }
    const isBlock = node.nodeName === 'DIV' || node.nodeName === 'P';
    if (isBlock && out && !out.endsWith('\n')) out += '\n'; // block starts a new line
    for (const c of node.childNodes) walk(c);
  }
  for (const c of el.childNodes) walk(c);
  return tailBr ? out.slice(0, -1) : out;
}
