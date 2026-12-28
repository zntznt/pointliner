
// The held points, pasted as fresh copies (new ids every time; a copy keeps its source's stamps, the
// clone rule, #1614). `from` is the door, and heldPastePlan says where they go (#1617).
function pasteFromNodeClipboard(atId, from = 'row') {
  if (!nodeClipboard || !nodeClipboard.nodes.length) return;
  // #1617: a paste from inside a point leaves the edit first, as every fill door does (#1594/#1595):
  // render() below commits a live edit, and exitEdit would read the editor's stale buffer back.
  commitActiveEdit();
  const at = nodeById(atId);
  const parent = from === 'title' ? at : parentOf(atId);
  if (!parent) return;
  const plan = heldPastePlan(parent.children, parent.children.findIndex(c => c.id === atId), from);
  if (!plan) return;
  pushUndo();
  const newNodes = nodeClipboard.nodes.map(n => deepCloneNodeNewIds(n));
  // #1787: copied in another document, so its notes come along (same store = same document, a no-op).
  if (nodeClipboard.footnotes !== root.footnotes) {
    if (!Array.isArray(root.footnotes)) root.footnotes = [];
    carryFootnotes(newNodes, nodeClipboard.footnotes, root.footnotes, fnId);
  }
  parent.children.splice(plan.index, plan.remove, ...newNodes).forEach(deregisterSubtree);
  buildIndex(root, null);
  markDirty();
  render();
  if (newNodes.length) {
    focusNode(newNodes[newNodes.length - 1].id);
    flashHint(`Pasted ${ptsLabel(newNodes.reduce((n, t) => n + countPoints(t), 0))}`);
  }
}
