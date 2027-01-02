
// ─── content events ───────────────────────────────────────────────────────────

// A new editor can claim the row before the old editor blurs. Only history
// abandons the current buffer without committing it through the blur path.
const pointEdit = (() => {
  let current = null;
  return Object.freeze({
    get id() { return current; },
    claim(id) { current = id; },
    release(id) { if (current === id) current = null; },
    abandon() { current = null; },
  });
})();

// ── chrome excursions: caret restore ─────────────────────────────────────────
// Going to the search bar, the file menu, or the help panel mid-edit must be
// reversible: Escape puts the caret back exactly where it stood (same point,
// same offset). Focusing another point meanwhile disarms it (enterEdit).
let lastEdit = null;     // { id, offset|null, t } — written by every exitEdit
let chromeReturn = null; // { id, offset|null } — armed when chrome takes focus

let caretFrame = null;

function cancelCaretFrame() {
  if (caretFrame == null) return;
  cancelAnimationFrame(caretFrame);
  caretFrame = null;
  document.removeEventListener('pointerdown', cancelCaretFrame, true);
  document.removeEventListener('focusin', cancelCaretFrame, true);
}

// Snapshot undo rebuilds points, but only adoption starts a new caret session.
let caretDocument = Symbol();
function forgetDocumentCaret() {
  caretDocument = Symbol();
  cancelCaretFrame();
  lastEdit = chromeReturn = null;
}

function armChromeReturn() {
  cancelCaretFrame();
  // Keyboard path (e.g. ⌘F): the editor may still be focused — capture live.
  if (pointEdit.id) {
    const el = document.querySelector(`.node-content[data-id="${pointEdit.id}"][data-editing]`);
    if (el) {
      const sel = window.getSelection();
      const offset = sel?.anchorNode && el.contains(sel.anchorNode) ? getCaretOffset(el) : null;
      chromeReturn = { id: pointEdit.id, offset };
      return;
    }
  }
  // Mouse path: the editor blurred just before chrome took focus, so exitEdit
  // already recorded the position. A stale lastEdit (no edit was interrupted)
  // keeps any previously armed target, so chrome→chrome hops stay reversible.
  if (lastEdit && Date.now() - lastEdit.t < 400) chromeReturn = { id: lastEdit.id, offset: lastEdit.offset };
}

// Chrome return and virtual-row navigation compete for one caret. A later
// request supersedes the old one; a new document can reuse the same point ID.
function deferCaretFrame(id, land) {
  cancelCaretFrame();
  const target = nodeById(id);
  if (!target) return false;
  document.addEventListener('pointerdown', cancelCaretFrame, true);
  document.addEventListener('focusin', cancelCaretFrame, true);
  caretFrame = requestAnimationFrame(() => {
    cancelCaretFrame();
    if (nodeById(id) !== target) return;
    land();
  });
  return true;
}

function restoreChromeReturn(closedDock, options) {
  if (!chromeReturn) return false;
  const { id, offset } = chromeReturn;
  chromeReturn = null;
  const land = () => {
    ensureRowVisible(id);
    const el = document.querySelector(`.node-content[data-id="${id}"]`);
    const node = nodeById(id);
    if (!el || !node) return false;
    if (node.type === 'base') { el.focus(); return true; }
    if (!el.dataset.editing) enterEdit(el, node);
    // A keyboard Close returns to the edit, not to the panel that edit normally opens.
    if (closedDock) el.dataset.closedDock = closedDock;
    el.focus();
    // offset is in unfolded (edit-mode) coordinates; clamp in case exitEdit's
    // refold/promote changed the text length. null → end of text.
    try { setCaretByOffset(el, caretRestoreOffset(offset, editableText(el).length)); } catch (_) {}
    return true;
  };
  if (!options?.mountNow) return deferCaretFrame(id, land);
  cancelCaretFrame();
  return land();
}
// Where a returning caret lands: the saved offset clamped to the text, or its end when none was saved.
function caretRestoreOffset(offset, max) { return Math.min(offset ?? max, max); }
const LINE_MARKER = /^[ \t]*(?:[-*+] (?:\[.\] )?|\d+[.)] |#{1,6} |> )/gm;   // `- [ ] `, `1. `, `# `, `> `: reading view does not spell them
// Where a click on shown words falls in the raw text: `run` is the text clicked, starting at `from` in all that is
// `shown`, `at` the place in it. What is not shown is blanked first. Of several places that spell `run`, the one with
// the same words around it; null when none does, or two do equally well.
function clickedOffset(raw, shown, from, run, at) {
  if (!run.trim()) return null;
  const blank = c => m => c.repeat(m.length);
  const said = raw.replace(LINE_MARKER, blank('\x01')).replace(/\{[^{}]*\}|\[\[(?:#|[a-z]+:)[^\]\n]*|\[\^[^\]\n]+/g, blank('\x01'))
    .replace(/\]\([^)\s]+(?:\s+"[^"]*")?\)/g, blank('\0'));   // a link as mdInline reads one
  const words = t => t.replace(/[\s*_~=^`\\[\]\0\x01]/g, ''), near = 400;
  const same = (a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n++; return n; };
  const back = t => [...words(t.slice(-near))].reverse(), on = t => words(t.slice(0, near));
  const before = back(shown.slice(0, from)), after = on(shown.slice(from + run.length));
  let best = -1, most = -1, tied = false;
  for (let i = said.indexOf(run); i >= 0; i = said.indexOf(run, i + 1)) {
    const n = same(before, back(said.slice(0, i))) + same(after, on(said.slice(i + run.length)));
    if (n > most) { best = i; most = n; tied = false; } else if (n === most) tied = true;
  }
  if (best < 0 || tied) return null;
  // Past the last word of a line is past its closing marks too.
  return best + at + (at === run.length ? /^[*_~=^`\0]*(?=\n|$)/.exec(said.slice(best + at))?.[0].length ?? 0 : 0);
}
// Out of a line's own marker: a letter typed inside it breaks the to-do.
function pastLineMarker(raw, at) {
  const from = raw.lastIndexOf('\n', at - 1) + 1, mark = raw.slice(from).match(LINE_MARKER);
  return mark && raw.startsWith(mark[0], from) ? Math.max(at, from + mark[0].length) : at;
}

// Open a point's raw text on the letter pressed. The words are read BEFORE the swap, the place in them too: a live
// range forgets it. Failing that, the press RELATIVE to the element, which a reflow on opening may have moved (#820).
let pressed = null;   // the press that opened it, for the second one of a double-click
function openAtPress(el, e, open) {
  const box = el.getBoundingClientRect(), hit = caretFromPoint(e.clientX, e.clientY), words = hit?.startContainer;
  let p = null;
  if (words?.nodeType === 3 && el.contains(words) && !words.parentElement.closest('[contenteditable="false"]')) {
    const place = hit.startOffset, run = words.data, b = document.createRange();
    const letter = i => { if (i < 0 || i >= run.length) return null; b.setStart(words, i); b.setEnd(words, i + 1); return b.getBoundingClientRect(); };
    const on = [place, place - 1].find(i => { const at = letter(i); return at && e.clientX >= at.left && e.clientX <= at.right; }) ?? -1;
    const beyond = place === run.length && e.clientX > (letter(place - 1)?.right ?? 0) + 8;
    // All that is shown but a pill's result, which the raw text does not spell. It does spell a hashtag.
    let shown = '', from = 0;
    for (let w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n; (n = w.nextNode());) {
      if (n === words) from = shown.length;
      if (!n.parentElement.closest('[contenteditable="false"]:not(.hashtag)')) shown += n.data;
    }
    p = { el, shown, from, run, place, on, beyond };
  }
  open(); el.focus();
  const raw = editableText(el), now = el.getBoundingClientRect(), s = window.getSelection();
  pressed = p && { ...p, raw };
  const at = p && clickedOffset(raw, p.shown, p.from, p.run, p.place);
  if (at != null && (!p.beyond || /^(?:\n|$)/.test(raw.slice(at)))) { setCaretByOffset(el, at); return; }
  const r = caretFromPoint(now.left + e.clientX - box.left, now.top + e.clientY - box.top);
  if (!r || !el.contains(r.startContainer)) { setCaretByOffset(el, raw.length); return; }   // a neighbour's, or nowhere
  s.removeAllRanges(); s.addRange(r);
  const o = getCaretOffset(el), past = pastLineMarker(raw, o);
  if (past > o) setCaretByOffset(el, past);
}
// The second press of a double-click falls on whatever the raw text slid under the pointer. The browser selects that,
// and drags and scrolls from it; when it is not the word that was pressed, that word takes its place a moment later.
let rightWord = null;
function takeRightWord() { const take = rightWord; rightWord = null; take?.(); }
document.addEventListener('keydown', takeRightWord, true);   // a key typed at once must not replace the wrong word
function trackWordDrag(el, raw, from, word, words) {
  const to = from + word.length;
  const drag = new AbortController();
  let frame = 0, span;
  const stop = () => {
    cancelAnimationFrame(frame);
    drag.abort();
    delete el.dataset.wordDrag;
    updateSelToolbar();
  };
  const listen = { capture: true, signal: drag.signal };
  window.addEventListener('blur', stop, { signal: drag.signal });
  el.addEventListener('blur', stop, listen);
  document.addEventListener('mousedown', () => stop(), listen);
  const clamp = () => {
    if (span && el.dataset.editing && editableText(el) === raw) selectLogicalRange(el, ...span);
  };
  // Crossing the editable stalls native selection. After correcting it Chromium
  // drags by character, so snap the returning pointer to whole words as well.
  if (el.classList.contains('node-content')) {
    el.dataset.wordDrag = '1';
    document.addEventListener('mousemove', move => {
      if (!(move.buttons & 1)) return stop();
      const box = el.getBoundingClientRect();
      if (move.clientY < box.top) span = [0, to];
      else if (move.clientY > box.bottom) span = [from, raw.length];
      else if (span) {
        const hit = caretFromPoint(move.clientX, move.clientY);
        if (!hit || !el.contains(hit.startContainer)) return;
        const at = getCaretOffset(el, hit);
        const part = words.segment(raw).containing(at >= to ? at - 1 : at);
        if (!part) return;
        span = [Math.min(from, part.index), Math.max(to, part.index + part.segment.length)];
      } else return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(clamp);
    }, listen);
  }
  // Windows may select a separator. Trimming before release would break native word dragging.
  document.addEventListener('mouseup', () => {
    clamp();
    stop();
    if (el.dataset.editing && editableText(el) === raw && getCaretOffset(el) === from &&
        window.getSelection().toString() === word + ' ') selectLogicalRange(el, from, to);
  }, listen);
}

function selectPressedWord(el, e) {
  const p = pressed; pressed = rightWord = null;   // a third press means the line
  if (e.detail !== 2 || e.button || e.shiftKey || p?.el !== el || p.on < 0 || p.raw !== editableText(el) || !Intl.Segmenter) return;
  const words = new Intl.Segmenter(undefined, { granularity: 'word' });
  const w = words.segment(p.run).containing(p.on);
  const from = clickedOffset(p.raw, p.shown, p.from, p.run, w.index);
  if (from == null) return;
  const to = from + w.segment.length;
  trackWordDrag(el, p.raw, from, w.segment, words);
  rightWord = () => {
    if (!el.dataset.editing || editableText(el) !== p.raw) return;
    const start = getCaretOffset(el), end = start + window.getSelection().toString().length;
    if (start === from ? end >= to : start < from && end === to) return;   // the right word, or a quick drag from it
    selectLogicalRange(el, from, to);
  };
  setTimeout(takeRightWord);
}
