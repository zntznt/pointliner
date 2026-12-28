
// UXP-133: the top-most selected subtrees — drop any selected node that has a selected ANCESTOR,
// so a bulk move relocates each subtree once (an ancestor already carries its selected descendants).
// refileNodeTo's isDescOf guard covers filing-into-a-member but NOT overlapping roots, so this is
// required, not cosmetic. Walks parentMap up from each selected id.
function selectionRoots(ids = pointSelection.ids(), pmap = parentMap) {
  const set = ids instanceof Set ? ids : new Set(ids);
  const roots = [];
  for (const id of set) {
    let anc = pmap.get(id), hasSelAnc = false;
    while (anc) { if (set.has(anc.id)) { hasSelAnc = true; break; } anc = pmap.get(anc.id); }
    if (!hasSelAnc) roots.push(id);
  }
  return roots;
}

// UXP-133: move several subtrees to one target in a single undo/render/toast. Skips a target that
// is a member (refileNodeTo's own guard) so the batch stays consistent. Returns how many moved.
function refileNodesTo(moveIds, targetId) {
  const target = nodeById(targetId);
  if (!target) return 0;
  // resolve nodes up front (ids are stable; nodes get spliced as we go)
  const movers = moveIds.map(id => ({ id, node: nodeById(id), from: parentOf(id) }))
    .filter(m => m.node && m.from && m.id !== targetId && !isDescOf(m.id, targetId));
  if (!movers.length) return 0;
  // leave edit mode on any moving node first (blur-during-render clobbers text)
  for (const m of movers) if (activeContentId === m.id) document.querySelector(`.node-content[data-id="${m.id}"][data-editing]`)?.blur();
  pushUndo();
  if (target.collapsed) target.collapsed = false;
  for (const m of movers) {
    const idx = m.from.children.findIndex(c => c.id === m.id);
    if (idx === -1) continue;
    m.from.children.splice(idx, 1);
    target.children.push(m.node);
    parentMap.set(m.node.id, target);
  }
  markDirty();
  render();
  const where = targetId === root.id ? 'Top level' : crumbLabel(target);
  flashHint(`Refiled ${movers.length} point${movers.length === 1 ? '' : 's'} → ${where}`);
  return movers.length;
}

// UXP-133: the bulk refile picker — the same tree navigator as single refile, excluding all
// selected roots, moving them together on pick.
function openBulkRefileDialog() {
  const roots = selectionRoots();
  if (!roots.length) return;
  const excludeIds = new Set(roots);
  dialogSession.open(closeIo);
  buildTreePicker({
    icon: { fa: 'fa-solid fa-arrow-right-arrow-left', fb: '⇄' },
    title: `Refile ${roots.length} point${roots.length === 1 ? '' : 's'} to…`,
    searchAria: 'Search for a destination point',
    listAria: 'Destination points',
    excludeIds,
    leading: [{ id: root.id, title: 'Top level' }],
    onPick: it => { closeIo(); refileNodesTo(roots, it.id); clearSelection(); },
    footLabel: 'Cancel',
    onFoot: closeIo,
  });
  ioCard.setAttribute('aria-label', 'Refile points');
}

// The refile picker: a modal tree navigator. "Top level" is the leading option
// (refile out of nesting); the moved subtree is excluded; picking moves and closes.
function openRefileDialog(moveId) {
  const node = nodeById(moveId);
  if (!node) return;
  dialogSession.open(closeIo);
  buildTreePicker({
    icon: { fa: 'fa-solid fa-arrow-right-arrow-left', fb: '⇄' },   // UXP-134: refile's own glyph (fa-left-right is the width glyph)
    title: 'Refile to…',
    searchAria: 'Search for a destination point',
    listAria: 'Destination points',
    excludeId: moveId,
    leading: [{ id: root.id, title: 'Top level' }],
    onPick: it => { closeIo(); refileNodeTo(moveId, it.id); },
    footLabel: 'Cancel',
    onFoot: closeIo,
  });
  ioCard.setAttribute('aria-label', 'Refile to');
}

// The TAG BROWSER (File menu → Browse tags): a front door onto the hashtag namespace, which is
// already hierarchical (#thread/torn-letter) and doc-wide indexed (collectTags).
// Reuses the shared tree navigator (buildTreePicker + tagTreeRows); the search
// box filters, ↑/↓ + →/← browse, Enter/click applies that tag as a document filter (the same
// `#tag` search a tag click in text runs — hierarchical, so #thread pulls in #thread/*). All
// parent paths open on entry (tag trees are shallow); a structural-only group is dimmed.
function openTagBrowser() {
  const tags = collectTags();
  dialogSession.open(closeIo);
  const initialExpanded = [];
  const seen = new Set();
  for (const { name } of tags) {
    const parts = String(name).split('/'); let p = '';
    for (let i = 0; i < parts.length - 1; i++) { p = p ? p + '/' + parts[i] : parts[i]; if (!seen.has(p)) { seen.add(p); initialExpanded.push(p); } }
  }
  buildTreePicker({
    icon: { fa: 'fa-solid fa-tag', fb: '#' },
    title: 'Browse tags',
    placeholder: 'Filter tags…',
    searchAria: 'Filter tags',
    listAria: 'Tags',
    emptyText: tags.length ? 'No matching tags.' : 'No tags yet. Type # in a point to make one.',
    rowsFn: (q, expanded) => tagTreeRows(tags, { expanded, query: q }),   // expanded is buildTreePicker's own Set
    initialExpanded,
    onPick: it => {
      closeIo();
      const q = '#' + it.id;
      const sb = document.getElementById('search-box');
      sb.value = q; applySearch(q); sb.focus();
    },
    footLabel: 'Close',
    onFoot: closeIo,
  });
  ioCard.setAttribute('aria-label', 'Browse tags');
}
