
// A structural op on the point being edited preserves the caret (#814): focusNode alone
// collapses it to end-of-line, fighting the indent-mid-thought flow. The offset is captured against the edit
// buffer and restored into the identical re-rendered buffer (the text doesn't change, so
// unfolded coordinates round-trip).
function caretOffsetIfEditing(id) {
  const ed = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  return ed ? getCaretOffset(ed) : null;
}

// Can point `id` move sideways (#1589)? right = indent (needs a previous sibling), left = outdent
// (needs a parent that is neither the root, the zoom root nor detached). The ONE answer the swipe
// cue and indentNode/outdentNode share, so the chip never offers a move the action would refuse.
// Pure: tests pass pOf/rootNode/focusId; live callers take the defaults.
function canShiftPoint(id, right, pOf = parentOf, rootNode = root, focusId = zoomRoot.id) {
  const p = pOf(id);
  if (!p) return false;
  if (right) return p.children.findIndex(c => c.id === id) > 0;
  return p !== rootNode && !(focusId && p.id === focusId) && !!pOf(p.id);
}

// #1881: refocus=false is the display-mode swipe: focusing would enter edit and raise the soft keyboard.
function indentNode(id, refocus = true) {
  if (!canShiftPoint(id, true)) return;
  const parent = parentOf(id);
  const idx = parent.children.findIndex(c => c.id === id);
  const np = parent.children[idx-1];
  const off = caretOffsetIfEditing(id);   // #814
  closeThenPushUndo(id);
  const [node] = parent.children.splice(idx,1);
  np.children.push(node);
  parentMap.set(node.id, np);
  if (np.collapsed) np.collapsed = false;
  markDirty(); render();
  if (off !== null) resumeAtOffset(id, off); else if (refocus) focusNode(id);
}

function outdentNode(id, refocus = true) {
  if (!canShiftPoint(id, false)) return;
  const parent = parentOf(id), gp = parentOf(parent.id);
  const off = caretOffsetIfEditing(id);   // #814
  closeThenPushUndo(id);
  // An outdented point whose text is STILL the bare continuation prefix (an
  // untouched #TODO/- [ ]/>/1. scaffold, never typed into since the Enter that created it) drops
  // the marker: outdenting is a clear "this isn't the next item in that list, it's a new branch"
  // signal. Scoped tight: only the untouched scaffold, never a point the
  // user actually typed content into (text is truth, never rewritten once real content exists).
  // Blur first (mirrors insertSiblingAfter): the DOM buffer may still be live and would
  // otherwise recommit the unchanged text over this mutation on its own later blur.
  const srcNode = nodeById(id);
  const cont = srcNode ? continuationPrefix(srcNode.text) : '';
  if (srcNode && cont && srcNode.text === cont) {
    const ed = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
    if (ed) ed.blur();
    srcNode.text = '';
    rederiveFromText(srcNode);
  }
  const idx = parent.children.findIndex(c => c.id === id);
  const [node] = parent.children.splice(idx,1);
  const pi = gp.children.findIndex(c => c.id === parent.id);
  gp.children.splice(pi+1, 0, node);
  parentMap.set(node.id, gp);
  markDirty(); render();
  if (off !== null) resumeAtOffset(id, off); else if (refocus) focusNode(id);
}

function deleteNode(id, refocus = true, backspace = null) {   // refocus as moveNode: a list table puts focus back itself
  const parent = parentOf(id);
  if (!parent) return;
  const idx = parent.children.findIndex(c => c.id === id);
  const notify = flashHint;
  if (backspace) {
    const refuse = node => {
      const reason = backspaceRefusal(node, backspace.inspectEdit);
      if (!reason) return false;
      notify(reason);
      return true;
    };
    if (backspace.join) return mergeUpInto(id, refuse);
    if (refuse(parent.children[idx])) return true;
  }
  pushUndo();
  const [removedNode] = parent.children.splice(idx,1);
  deregisterSubtree(removedNode);
  markDirty();
  // Confirm destruction of real content (UXP-12). Backspace on an empty leaf is
  // an editing-flow delete — visible at the caret — and stays quiet.
  if (removedNode.children.length || removedNode.text.trim()) {
    notify(`Deleted ${ptsLabel(countPoints(removedNode))}. ${undoHint(IS_TOUCH, MOD)}`);
  }
  let ft = null;
  if (idx > 0) ft = lastVis(parent.children[idx-1]).id;
  else if (parent.id !== root.id && parent.id !== zoomRoot.id) ft = parent.id;
  render();
  if (ft && refocus) focusNode(ft);
  if (backspace) return true;
}
// The outline's delete and its confirm (a base asks first). True when deleted. Bullet and row menus share it.
async function deletePointConfirmed(id, refocus = true) {
  if (nodeById(id)?.type === 'base' && !await openConfirmDialog({
    title: 'Delete base?',
    message: 'This base and all its cell data will be removed. You can undo with ' + MOD + '+Z.',
    confirmLabel: 'Delete base',
  })) return false;
  if (!parentOf(id)) return false;
  deleteNode(id, refocus);
  return true;
}

// Duplicate a point and its whole subtree, inserting the copy as the next sibling. Fresh
// ids on every node (deepCloneNodeNewIds), same insert+reindex pattern as a template stamp.
function duplicateNode(id) {
  const parent = parentOf(id);
  const cur = nodeById(id);
  if (!parent || !cur) return;
  const idx = parent.children.findIndex(c => c.id === id);
  if (idx === -1) return;
  closeThenPushUndo(id);
  const clone = deepCloneNodeNewIds(cur);
  parent.children.splice(idx + 1, 0, clone);
  buildIndex(root, null);   // re-index the cloned subtree
  markDirty();
  render();
  focusNode(clone.id);
  flashHint(`Duplicated ${ptsLabel(countPoints(clone))}. ${undoHint(IS_TOUCH, MOD)}`);
}

function lastVis(node) {
  if (node.collapsed || !node.children.some(isVisible)) return node;
  const v = node.children.filter(isVisible);
  return lastVis(v[v.length-1]);
}

function moveNode(id, dir, refocus = true) {   // #1881: refocus as indentNode
  const parent = parentOf(id);
  if (!parent) return;
  const idx = parent.children.findIndex(c => c.id === id);
  const ni = idx + dir;
  if (ni < 0 || ni >= parent.children.length) {
    // A refused move must say why, not silently no-op (P4, #825).
    flashHint(dir < 0 ? 'Already first under its parent' : 'Already last under its parent');
    return;
  }
  const off = caretOffsetIfEditing(id);   // #814
  closeThenPushUndo(id);
  [parent.children[idx], parent.children[ni]] = [parent.children[ni], parent.children[idx]];
  markDirty();
  render();
  if (off !== null) resumeAtOffset(id, off); else if (refocus) focusNode(id);
}

function setCollapsed(id, val) {
  const node = nodeById(id);
  if (!node) return;
  node.collapsed = val; markDirty();
  const editing = pointEdit.id === id;
  render();
  if (editing) focusNode(id);
}
function toggleCollapse(id) { const n=nodeById(id); if(n) setCollapsed(id,!n.collapsed); }

// Paragraph first-line collapse ("fold"). A separate state from `collapsed` (which hides
// children) so folding a paragraph never disturbs an existing child-collapse and vice versa.
// Only meaningful on `para` nodes; the render, the bullet-click, and the menu all gate on type.
function setFolded(id, val) {
  const node = nodeById(id);
  if (!node || node.type !== 'para') return;
  node.folded = val; markDirty();
  const editing = pointEdit.id === id;
  render();
  if (editing) focusNode(id);
}
function toggleFold(id) { const n = nodeById(id); if (n && n.type === 'para') setFolded(id, !n.folded); }

// Collapse the whole (current viewport) outline so only its first `n` levels show.
// Depth is counted from the viewport root's direct children (depth 0). A node at
// depth d is collapsed once d >= n-1, so its children at depth n and deeper hide;
// shallower nodes are expanded. n=1 → only top level; n=2 → two levels; etc.
function collapseToLevel(n) {
  const vp = zoomRoot.id ? nodeById(zoomRoot.id) : root;
  if (!vp) return;
  (function walk(node, depth) {
    if (node.children.length) node.collapsed = depth >= (n - 1);
    for (const c of node.children) walk(c, depth + 1);
  })(vp, -1); // vp itself is the container (depth -1, never collapsed); children are depth 0
  markDirty();
  render();
}
// Expand every node in the current viewport (show all levels).
function expandAll() {
  const vp = zoomRoot.id ? nodeById(zoomRoot.id) : root;
  if (!vp) return;
  (function walk(node) { if (node.children.length) node.collapsed = false; node.children.forEach(walk); })(vp);
  markDirty();
  render();
}
