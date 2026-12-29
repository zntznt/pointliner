
// Returns the logical character offset of the caret within el.
// Token spans (data-token) count as their raw token string length; <br> counts as 1.
function getCaretOffset(el, range = null) {
  if (!range) {
    const sel = window.getSelection();
    if (!sel?.rangeCount) return 0;
    range = sel.getRangeAt(0);
  }
  let count = 0, found = false;
  function countAll(node) {
    if (node.nodeType === 3) count += node.nodeValue.replace(/​/g,'').length;
    else if (node.nodeType === 1) {
      if (node.dataset?.token) count += node.dataset.token.length;
      else if (node.nodeName === 'BR') count += 1;
      else for (const c of node.childNodes) countAll(c);
    }
  }
  function walk(node) {
    if (found) return;
    if (node === range.startContainer) {
      // Strip ZWSP caret anchors *before* the caret so the offset stays logical
      // (an anchor the caret sits behind must not inflate the count).
      if (node.nodeType === 3) count += node.nodeValue.slice(0, range.startOffset).replace(/​/g, '').length;
      else if (node.dataset?.token) count += range.startOffset > 0 ? node.dataset.token.length : 0; // atomic pill AS startContainer: before (0) or after the whole token, never its inner glyphs (#765)
      else for (let i = 0; i < range.startOffset; i++) countAll(node.childNodes[i]);
      found = true; return;
    }
    if (node.nodeType === 3) { count += node.nodeValue.replace(/​/g,'').length; return; }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      if (node.contains(range.startContainer)) { found = true; count += node.dataset.token.length; }
      else count += node.dataset.token.length;
      return;
    }
    if (node.nodeName === 'BR') { count += 1; return; }
    for (const c of node.childNodes) { walk(c); if (found) return; }
  }
  for (const c of el.childNodes) { walk(c); if (found) break; }
  return count;
}

// Set the caret to a logical character offset within el (inverse of getCaretOffset).
function setCaretByOffset(el, target) {
  let rem = target, done = false;
  function place(node, rawOff) {
    const r = document.createRange();
    r.setStart(node, rawOff); r.collapse(true);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    done = true;
  }
  function walk(node) {
    if (done) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue;
      let logical = 0, i = 0;
      for (; i < raw.length; i++) {
        if (raw[i] !== '​') {
          if (logical === rem) { place(node, i); return; }
          logical++;
        }
      }
      if (logical >= rem) { place(node, i); return; }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      const len = node.dataset.token.length;
      if (rem <= 0) { const r = document.createRange(); r.setStartBefore(node); r.collapse(true); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); done = true; }
      else if (rem <= len) {
        // Land *inside* the following text node so the caret renders — a collapsed
        // range at the bare element boundary after an atomic pill is invisible until
        // the user types. The pill is contenteditable=false (typed text can't merge
        // into it), so offset 0 is safe and keeps ArrowLeft a single hop over the
        // pill (no dead stop on the ZWSP anchor).
        const nxt = node.nextSibling;
        if (nxt && nxt.nodeType === 3) place(nxt, 0);
        else { const r = document.createRange(); r.setStartAfter(node); r.collapse(true); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); done = true; }
      }
      else rem -= len;
      return;
    }
    if (node.nodeName === 'BR') {
      if (rem === 0) { const r = document.createRange(); r.setStartBefore(node); r.collapse(true); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); done = true; }
      else rem -= 1;
      return;
    }
    for (const c of node.childNodes) { walk(c); if (done) return; }
  }
  for (const c of el.childNodes) { walk(c); if (done) break; }
  if (!done) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); }
}

// Find the DOM {node, off} for a logical character offset, counting atomic pill
// spans as data-token.length and <br> as 1 — the same discipline as
// getCaretOffset/setCaretByOffset. Used to build a non-collapsed selection
// (selectLogicalRange). Returns null if the offset runs past the content.
function domPointForLogical(el, target) {
  let rem = target, res = null, fallback = null;
  function walk(node) {
    if (res) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue; let logical = 0, i = 0;
      for (; i < raw.length; i++) {
        if (raw[i] !== '​') { if (logical === rem) { res = { node, off: i }; return; } logical++; }
      }
      if (logical === rem) {
        // The point sits exactly ON this node's END boundary. Geometrically that can be
        // a dead spot — a collapsed range at the end of a "\n" text node has no box, so
        // a menu anchored there would fall back to the 0,0 corner (#736). Keep it only as a
        // FALLBACK and keep walking: the same logical position at the START of the next
        // non-empty text node (or before the next pill/BR) is where the caret renders.
        if (!fallback) fallback = { node, off: i };
      }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      // Mirror setCaretByOffset's pill discipline (#736): an offset AT the pill start resolves before it; an offset
      // strictly inside/at its width resolves to the following text node's start
      // (the caret-visible position after an atomic pill), falling back to the
      // element boundary after it. rem must never go negative past a pill.
      const len = node.dataset.token.length;
      if (rem <= 0) { res = { node: node.parentNode, off: [...node.parentNode.childNodes].indexOf(node) }; return; }
      if (rem <= len) {
        const nxt = node.nextSibling;
        if (nxt && nxt.nodeType === 3) res = { node: nxt, off: 0 };
        else res = { node: node.parentNode, off: [...node.parentNode.childNodes].indexOf(node) + 1 };
        return;
      }
      rem -= len; return;
    }
    if (node.nodeName === 'BR') {
      // An offset landing exactly ON a line break resolves BEFORE it (setCaretByOffset's
      // rule), not to the end of the NEXT line's text (#736).
      if (rem === 0) { res = { node: node.parentNode, off: [...node.parentNode.childNodes].indexOf(node) }; return; }
      rem -= 1; return;
    }
    for (const c of node.childNodes) { walk(c); if (res) return; }
  }
  for (const c of el.childNodes) { walk(c); if (res) break; }
  return res || fallback;
}

// Select the logical [start,end) span in a contenteditable (type-to-replace). Used
// by the { form picker to highlight a scaffold's placeholder. Falls back to a
// collapsed caret at `end` if either endpoint can't be resolved.
function selectLogicalRange(el, start, end) {
  const p1 = domPointForLogical(el, start), p2 = domPointForLogical(el, end);
  if (!p1 || !p2) { setCaretByOffset(el, end); return; }
  const r = document.createRange();
  r.setStart(p1.node, p1.off); r.setEnd(p2.node, p2.off);
  const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
}
