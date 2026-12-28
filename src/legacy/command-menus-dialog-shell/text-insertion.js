
// Logical character offset of a (container, off) DOM point within el's text.
// Token spans count as their raw token string length, mirroring getCaretOffset.
function rangeOffset(el, container, off) {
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
    if (node === container) {
      // Strip ZWSP caret anchors before the point (mirror getCaretOffset).
      if (node.nodeType === 3) count += node.nodeValue.slice(0, off).replace(/​/g, '').length;
      else if (node.dataset?.token) count += off > 0 ? node.dataset.token.length : 0; // atomic pill AS container: before (0) or after the whole token, never its inner glyphs (#765)
      else for (let i = 0; i < off; i++) countAll(node.childNodes[i]);
      found = true; return;
    }
    if (node.nodeType === 3) { count += node.nodeValue.replace(/​/g,'').length; return; }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      if (node.contains(container)) { found = true; count += node.dataset.token.length; }
      else count += node.dataset.token.length;
      return;
    }
    if (node.nodeName === 'BR') { count += 1; return; }
    for (const c of node.childNodes) { walk(c); if (found) return; }
  }
  for (const c of el.childNodes) { walk(c); if (found) break; }
  return count;
}

// Insert raw markdown at a caret offset.
function applyInlineInsertion(nodeId, offset, str, short) { applyInlineReplace(nodeId, offset, offset, str, short); }

// The same for a block (a table), which only renders on lines of its own.
function applyBlockInsertion(nodeId, offset, str) {
  document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`)?.blur();   // committed, so the neighbors read below are final
  const node = nodeById(nodeId); if (!node) return;
  const at = foldedOffsetFor(node, offset), before = node.text.slice(0, at), after = node.text.slice(at);
  applyInlineInsertion(nodeId, offset, (before && !/\n$/.test(before) ? '\n' : '') + str + (after && !/^\n/.test(after) ? '\n' : ''));
}

// Replace the text span [start,end) of a node with `str`, then drop back into
// edit mode with the caret parked right after it (`short` of its end) so typing can continue.
// `start`/`end` are UNFOLDED (edit-buffer) coordinates: every caller captures them
// while the node is in edit mode (the @ menu and selection toolbar exist only there).
function applyInlineReplace(nodeId, start, end, str, short = 0) {
  const node = nodeById(nodeId);
  if (!node) return;
  // If the node is still in edit mode, leave it first: the render() below would fire its blur
  // mid-rebuild and exitEdit would clobber node.text back to the pre-splice buffer.
  const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
  // Suppress pruning during this flush: the buffer doesn't yet hold the token we're
  // about to splice, so exitEdit's prune would drop a sidecar record the caller just
  // pushed (the @-dialog insert bug — a broken "missing data" pill). The next real
  // exitEdit prunes normally, with the token present.
  if (ed) { _suppressPruneOnFlush = true; ed.blur(); _suppressPruneOnFlush = false; }
  // By now the blur has refolded + promoted node.text back to token form, which is
  // LONGER than what the user saw — splicing at the raw captured offset could
  // land inside a token, corrupting it (UXP-30). Translate against the post-blur text.
  chromeReturn = null;   // the caret goes after what is inserted, not back to where the window opened
  start = foldedOffsetFor(node, start);
  end = foldedOffsetFor(node, end);
  const len = node.text.length;
  const a = Math.min(Math.max(Math.min(start, end), 0), len);
  const b = Math.min(Math.max(Math.max(start, end), 0), len);
  const prev = node.text;
  node.text = node.text.slice(0, a) + str + node.text.slice(b);
  recordTextEdit(nodeId, prev, node.text); // keep the change undoable
  // An inserted pill or link changes what the point says, so it stamps like typed text. The
  // splice writes node.text directly and the next commit starts from the spliced text, so exitEdit
  // never sees this change (#1596).
  if (node.text !== prev) stampEdit(node);
  markDirty();
  render();
  // enterEdit (below) unfolds inline-able tokens to shorter {…} text, shifting
  // offsets, so translate the post-insert caret into unfolded coordinates.
  const caret = unfoldedPrefixLen(node, node.text.slice(0, a + str.length)) - short;
  requestAnimationFrame(() => {
    ensureRowVisible(nodeId);
    const el = document.querySelector(`.node-content[data-id="${nodeId}"]`);
    if (!el) return;
    if (!el.dataset.editing) enterEdit(el, node);
    el.focus();
    try { setCaretByOffset(el, caret); } catch (_) {}
  });
}
