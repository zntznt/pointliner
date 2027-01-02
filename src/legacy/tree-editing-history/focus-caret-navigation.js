
// Focus a point's row; focus lands SYNCHRONOUSLY when the row already exists in the DOM
// (#803): a rAF deferral leaves a ~1-frame gap after Enter/Tab during which keystrokes land
// on a stale element or nowhere (silent text corruption at fast typing speeds). Structural ops render()
// before focusing, so the row is present and the caret is live before the next keystroke
// can arrive. The rAF fallback remains for callers whose row isn't rendered yet
// (virtual-window scroll-ins).
function focusNode(id, options) { _focusNodeGo(id, null, options); }
function _focusNodeGo(id, offset, options) {
  const go = () => {
    ensureRowVisible(id); // bring the row into the rendered window if it was offscreen
    const el = document.querySelector(`.node-content[data-id="${id}"]`);
    if (!el) return;
    const node = nodeById(id);
    // Table nodes manage their own cell focus; don't force text-edit mode on navigation.
    if (node?.type === 'base') return;
    if (!el.dataset.editing && node) enterEdit(el, node);
    el.focus();
    if (offset === null) {
      const r = document.createRange();
      r.selectNodeContents(el); r.collapse(false);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    } else {
      try { setCaretByOffset(el, offset); }
      catch (_) {
        const r = document.createRange();
        r.selectNodeContents(el); r.collapse(false);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      }
    }
    if (keyboardInset()) keepCaretInView(el);   // focus() scrolls for the page, not for the keyboard and its bar
  };
  if (options?.mountNow || document.querySelector(`.node-content[data-id="${id}"]`)) { cancelCaretFrame(); go(); }
  else deferCaretFrame(id, go);
}

// Like focusNode but lands the caret at a logical character `offset` (unfolded
// coordinates — enterEdit unfolds first) instead of at the end. Used by the
// caret-split (UXP-60) to park the caret at the start of the new half's body.
// Same sync-when-possible policy as focusNode, one shared body (_focusNodeGo, #803).
function focusNodeAtOffset(id, offset) { _focusNodeGo(id, offset); }
// For an offset read off the live edit BEFORE a re-render that committed it (a move, a zoom, a repaint).
function resumeAtOffset(id, offset) { _focusNodeGo(id, reopenedOffset(nodeById(id), offset)); }

// ─── arrow-key cross-node navigation ─────────────────────────────────────────

function lineH(el) { return parseFloat(getComputedStyle(el).lineHeight) || 28; }
// Shift+Enter: add a newline inside the same point (multi-line content).
// We insert a literal '\n' text node (not a <br>) so it survives the
// content.textContent round-trip used to store node.text; white-space:pre-wrap
// renders it as a line break. A trailing '\n' at the very end of the block is
// followed by a zero-width space so Chrome shows the caret on the new line.
function insertLineBreak(content) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  r.deleteContents();
  // A trailing '\n' in white-space:pre-wrap renders no line and can't hold a caret,
  // so Chrome collapses the caret back before it. We follow the '\n' with a
  // zero-width space to give the new line real content (and a stable caret spot);
  // editableText() strips these ZWSPs so they never reach node.text.
  const nl = document.createTextNode('\n');
  const zw = document.createTextNode(ZWSP);
  r.insertNode(zw);
  r.insertNode(nl);
  r.setStart(zw, 1); r.collapse(true);
  sel.removeAllRanges(); sel.addRange(r);
}

// How far to scroll so the caret is visible, in pixels to ADD to the scroll position; 0 when it is
// already comfortably inside. Pure, so the rule lives somewhere testable rather than inside an event
// handler. Everything is in viewport coordinates.
//
// "Only when needed" is the whole point: with the viewport no longer pinned to the caret, typing at
// a caret you can already see must not move the page at all, or we would have replaced an arrest
// with a twitch. `margin` keeps the caret off the exact edge so the line stays readable.
//
// A caret taller than the usable box (a huge line height, or a zoomed page) aligns to its TOP:
// showing the start of the line you are typing on beats showing its end.
function caretScrollDelta(caretTop, caretBottom, viewTop, viewBottom, margin = 0) {
  const t = Number(caretTop), bm = Number(caretBottom);
  const vt = Number(viewTop), vb = Number(viewBottom), m = Math.max(0, Number(margin) || 0);
  if (![t, bm, vt, vb].every(Number.isFinite) || vb <= vt) return 0;
  const top = vt + m, bot = vb - m;
  if (bot <= top) return t - vt;                 // margins swallow the box: just align the top
  if (bm - t > bot - top) return t - top;        // taller than the usable box: align its top
  if (t < top) return t - top;                   // above the fold: negative (scroll up)
  if (bm > bot) return bm - bot;                 // below it: positive (scroll down)
  return 0;                                      // already visible: do not move
}

// A click on the empty canvas (below the last point, or in the wide margins of a short
// document) lands on bare <body>, which cannot hold an edit caret, so the browser focuses <body>
// and the user's typing is silently dropped (#1210).

// Every outliner routes such a click to a point: below all points → the last; above → the first;
// between two rows → the vertically nearer. Given the click Y and each visible row's {id, top,
// bottom}, this returns the point id to focus, or null when there are no rows. Pure + Node-testable;
// the DOM handler (a document mousedown, guarded to only fire on genuine empty space) reads the row
// rects and calls focusNode on the result. Rows need not be pre-sorted.
function nearestPointToClick(clickY, rows) {
  const y = Number(clickY);
  const list = (rows || []).filter(r => r && r.id != null && Number.isFinite(Number(r.top)) && Number.isFinite(Number(r.bottom)));
  if (!Number.isFinite(y) || !list.length) return null;
  const sorted = list.slice().sort((a, b) => Number(a.top) - Number(b.top));
  if (y <= Number(sorted[0].top)) return sorted[0].id;                              // above everything → first
  const last = sorted[sorted.length - 1];
  if (y >= Number(last.bottom)) return last.id;                                     // below everything → last
  // inside the stack: the row whose band contains y, else the vertically nearest edge
  let best = sorted[0], bestD = Infinity;
  for (const r of sorted) {
    const t = Number(r.top), b = Number(r.bottom);
    if (y >= t && y <= b) return r.id;                                              // directly on a row's band
    const d = y < t ? t - y : y - b;
    if (d < bestD) { bestD = d; best = r; }
  }
  return best.id;
}

// The caret's rect, or the element's as a fallback — a collapsed range yields no rects on an empty
// line, which is exactly where a naive reader would return nothing and scroll to the wrong place.
// Same idiom isAtFirstLine/isAtLastLine already use.
function caretRectIn(el) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const rects = sel.getRangeAt(0).getClientRects();
    if (rects.length) return rects[0];
    const r = sel.getRangeAt(0).getBoundingClientRect();
    if (r && (r.top || r.bottom)) return r;
  }
  return el ? el.getBoundingClientRect() : null;
}

// Bring the caret back into view, but only if it has left it. Called when the user WORKS (types or
// moves the caret), never on render or scroll — that distinction is the feature: browse freely, and
// the moment you do something at the caret, the view returns to it.
// On touch the usable box is the visual viewport, which the on-screen keyboard shrinks; using
// innerHeight there would scroll the caret to a spot the keyboard is covering.
function keepCaretInView(el) {
  if (!el || !el.dataset.editing) return;
  const r = caretRectIn(el);
  if (!r) return;
  const bar = editBar.classList.contains('on') ? editBar.offsetHeight : 0;
  const vv = window.visualViewport;
  const rootTop = vv?.offsetTop && Number.isFinite(vv.pageTop) ? document.documentElement.getBoundingClientRect().top : undefined;
  const [viewTop, viewBottom] = caretViewBand(vv, window.innerHeight, bar, rootTop);
  // In a one-line landscape viewport, leave a few pixels on either side of the caret.
  const margin = bar && editBar.classList.contains('eb-tight') ? 4 : CARET_KEEP_MARGIN;
  const d = caretScrollDelta(r.top, r.bottom, viewTop, viewBottom, margin);
  if (d) window.scrollBy(0, d);
}
// #1883: Safari can report a keyboard pan in offsetTop even when client rects
// already reflect it. Translate the visible page origin into the caret's client
// coordinates using the document root, falling back to the layout offset.
function caretViewBand(vv, innerH, barH = 0, rootTop) {
  const top = vv ? Number(vv.offsetTop) || 0 : 0;
  const start = Number.isFinite(rootTop) && Number.isFinite(vv?.pageTop) ? vv.pageTop + rootTop : top;
  return [start, start + (vv ? vv.height : innerH) - (Number(barH) || 0)];
}
const CARET_KEEP_MARGIN = 48;   // keep the caret off the exact edge, about two lines of breathing room
// The keys that mean "I am working at the caret" without producing input. Escape and chords are
// excluded on purpose: a command must not move the page.
const CARET_KEEP_KEYS = new Set(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown']);

function isAtFirstLine(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const rects = sel.getRangeAt(0).getClientRects();
  if (!rects.length) return true;
  const pt = parseFloat(getComputedStyle(el).paddingTop) || 0;
  return rects[0].bottom <= el.getBoundingClientRect().top + pt + lineH(el);
}
function isAtLastLine(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const rects = sel.getRangeAt(0).getClientRects();
  if (!rects.length) return true;
  const pb = parseFloat(getComputedStyle(el).paddingBottom) || 0;
  return rects[0].top >= el.getBoundingClientRect().bottom - pb - lineH(el);
}
function navigateToPrev(id) {
  const fi = flatIndex.get(id);
  if (fi == null || fi === 0) return;
  const prevNode = flatRows[fi - 1].node;
  ensureRowVisible(prevNode.id);
  if (prevNode.type === 'base') {
    // arrow into a base from below: land in its last cell
    requestAnimationFrame(() => {
      const m = mtModel(prevNode);
      if (!mtFocusCell(prevNode, m.rows.length - 1, m.aligns.length - 1)) {
        document.querySelector(`.node-content[data-id="${prevNode.id}"]`)?.focus();
      }
    });
    return;
  }
  requestAnimationFrame(() => {
    const el = document.querySelector(`.node-content[data-id="${prevNode.id}"]`);
    if (!el) return;
    el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  });
}
function navigateToNext(id) {
  const fi = flatIndex.get(id);
  if (fi == null || fi >= flatRows.length - 1) return;
  const nextNode = flatRows[fi + 1].node;
  ensureRowVisible(nextNode.id);
  if (nextNode.type === 'base') {
    // arrow into a base from above: land in its first data cell (header if no rows)
    requestAnimationFrame(() => {
      const m = mtModel(nextNode);
      if (!mtFocusCell(nextNode, m.rows.length > 1 ? 1 : 0, 0)) {
        document.querySelector(`.node-content[data-id="${nextNode.id}"]`)?.focus();
      }
    });
    return;
  }
  requestAnimationFrame(() => {
    const el = document.querySelector(`.node-content[data-id="${nextNode.id}"]`);
    if (!el) return;
    el.focus();
    // DOWNWARD entry lands on the FIRST line (collapse to start, #815): landing at the end
    // would make a multi-line point's interior lines unreachable by
    // vertical navigation (Down entered at line N, one more Down exited). Upward entry
    // (navigateToPrev) keeps its end-landing: that IS the last line, the symmetric twin.
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(true);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  });
}
