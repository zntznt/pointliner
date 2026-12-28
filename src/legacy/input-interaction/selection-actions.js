
// Export the selected points (top-level only, so a selected child isn't duplicated under
// its selected parent) to a .md file. Same freeze-pills snapshot as the full-document export.
function exportSelectionToMarkdown() {
  if (pointSelection.size === 0) return;
  const tops = getTopLevelSelected();
  if (!tops.length) return;
  exportNodesToMarkdown(tops);
  clearSelection();
}

function deleteSelected(verb = 'Deleted') {  // verb: 'Cut' on the Ctrl+X path (UXP-12)
  if (pointSelection.size === 0) return;
  pushUndo();
  const toDelete = [...flatRows]
    .filter(r => pointSelection.has(r.node.id))
    .map(r => r.node.id)
    .reverse();
  let removed = 0;
  for (const id of toDelete) {
    const parent = parentOf(id);
    if (!parent) continue;
    const idx = parent.children.findIndex(c => c.id === id);
    if (idx < 0) continue;
    const [removedNode] = parent.children.splice(idx, 1);
    deregisterSubtree(removedNode);
    removed += countPoints(removedNode);
  }
  clearSelection();
  markDirty();
  render();
  if (removed) flashHint(`${verb} ${ptsLabel(removed)}. ${undoHint(IS_TOUCH, MOD)}`);
}

function indentSelected() {
  if (pointSelection.size === 0) return;
  pushUndo();
  const toIndent = flatRows.filter(r => pointSelection.has(r.node.id)).map(r => r.node.id);
  let moved = 0;
  for (const id of toIndent) {
    const parent = parentOf(id);
    if (!parent) continue;
    const idx = parent.children.findIndex(c => c.id === id);
    if (idx <= 0) continue;
    const np = parent.children[idx - 1];
    if (pointSelection.has(np.id)) continue; // prev is also being indented — skip to avoid double-move
    const [node] = parent.children.splice(idx, 1);
    np.children.push(node);
    parentMap.set(node.id, np);
    if (np.collapsed) np.collapsed = false;
    moved++;
  }
  markDirty();
  render();
  updateSelVisuals();
  updateNodeSelBar();
  if (moved) flashHint(`Indented ${ptsLabel(moved)}`);
}

function outdentSelected() {
  if (pointSelection.size === 0) return;
  pushUndo();
  const toOutdent = flatRows.filter(r => pointSelection.has(r.node.id)).map(r => r.node.id).reverse();
  let moved = 0;
  for (const id of toOutdent) {
    const parent = parentOf(id);
    if (!parent || parent === root) continue;
    if (zoomRoot.id && parent.id === zoomRoot.id) continue;
    const gp = parentOf(parent.id);
    if (!gp) continue;
    const idx = parent.children.findIndex(c => c.id === id);
    const [node] = parent.children.splice(idx, 1);
    const pi = gp.children.findIndex(c => c.id === parent.id);
    gp.children.splice(pi + 1, 0, node);
    parentMap.set(node.id, gp);
    moved++;
  }
  markDirty();
  render();
  updateSelVisuals();
  updateNodeSelBar();
  if (moved) flashHint(`Outdented ${ptsLabel(moved)}`);
}
