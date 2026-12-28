
// Bulk edit a multi-selection the same way the bullet popup edits one point: the
// per-point dialogs/pickers take an optional targets[] list and apply to all of them.
// Every selected point is its own target (these are per-point property/state writes),
// so use the flat selection, not just the top-level roots.
function selectedNodes() {
  return flatRows.filter(r => pointSelection.has(r.node.id)).map(r => r.node);
}

// LEAN FLOOR: apply a to-do text-mutator (cycleTodoState / cycleTodoPriority) to every node in a list,
// in place. Pure over the nodes + mutator, so it's Node-testable. Returns the count actually changed
// (a mutator is a no-op on a non-todo, or when it produces identical text), so the caller can flash /
// skip an empty apply. Each node's `checked` derived cache is refreshed. No DOM: a repeating
// point's roll speaks through `say`, which the door passes (#1584).
function applyTodoCycleToNodes(nodes, mutator, say) {
  let changed = 0;
  for (const n of nodes) {
    const next = mutator(n.text);
    if (next !== n.text) {
      const wasDone = todoDoneFromText(n.text);   // #1502: read BEFORE the text moves
      n.text = next; commitTodoDone(n, wasDone, say); changed++;
    }
  }
  return changed;
}

// The keyboard bulk verb: cycle every SELECTED point's to-do state (or priority) with no picker/modal —
// the floor path for the enumerable bulk verb (a free-value verb like a date can't go here, since there
// is no edit caret to type into once a selection is active). One undo for the whole batch; renders once.
function bulkCycleTodo(which, dir = 1, nodes = selectedNodes()) {
  if (!nodes.length) return;
  const mutator = which === 'priority' ? (t => cycleTodoPriority(t, dir)) : (t => cycleTodoState(t, dir));
  pushUndo();
  const n = applyTodoCycleToNodes(nodes, mutator, flashHint);
  if (!n) { flashHint(which === 'priority' ? `No to-do points to prioritize. Press ${MOD}+Shift+S to give one a state first.` : 'Cycled no points (no to-dos here).'); return; }
  markDirty(); render();
  announce(`${which === 'priority' ? 'Priority' : 'State'} cycled on ${n} point${n === 1 ? '' : 's'}`);
}
document.getElementById('nsb-state').addEventListener('click', () => {
  const t = selectedNodes(); if (!t.length) return;
  showTodoPicker(null, document.getElementById('nsb-state'), t);
});
document.getElementById('nsb-dates').addEventListener('click', () => {
  const t = selectedNodes().filter(n => n.type !== 'base'); if (!t.length) return;
  openDueDateDialog(null, t);
});
document.getElementById('nsb-check').addEventListener('click', () => {
  const t = selectedNodes().filter(n => n.type !== 'base'); if (!t.length) return;
  openCheckDialog(null, t);
});
document.getElementById('nsb-props').addEventListener('click', () => {
  const t = selectedNodes().filter(n => n.type !== 'base'); if (!t.length) return;
  openPropsDialog(null, t);
});
document.getElementById('nsb-type').addEventListener('click', () => {
  showSelTypeMenu(document.getElementById('nsb-type'));
});
document.getElementById('nsb-refile').addEventListener('click', () => {   // UXP-133: bulk refile
  openBulkRefileDialog();
});
document.getElementById('nsb-tag').addEventListener('click', () => {   // #1285: bulk-tag-by-search
  const t = selectedNodes().filter(n => n.type !== 'base'); if (!t.length) return;
  openBulkTagDialog(t);
});

// #1285: bulk-tag-by-search, the migration on-ramp. #1265 gets imported text IN; this makes it QUERYABLE without
// hand-tagging one bullet at a time: run a search (or select a range), Select all, then Tag. Adds a
// #tag to every selected point at once. addTagToText is the pure core (append, deduped, sanitized).
function addTagToText(text, tag) {
  const t = String(tag == null ? '' : tag).replace(/^#+/, '').replace(/[^\w/-]/g, '');
  if (!t) return String(text == null ? '' : text);
  const s = String(text == null ? '' : text);
  const re = new RegExp('(^|\\s)#' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[\\s/]|$)', 'i');
  if (re.test(s)) return s;                                  // already carries this tag (or a nested child of it)
  return (s.replace(/\s+$/, '') + ' #' + t).replace(/^\s+/, '');
}
function bulkAddTag(nodes, tag) {
  const t = String(tag == null ? '' : tag).replace(/^#+/, '').replace(/[^\w/-]/g, '');
  if (!t || !nodes.length) return;
  pushUndo();
  let n = 0;
  for (const node of nodes) { const next = addTagToText(node.text, t); if (next !== node.text) { node.text = next; n++; } }
  buildIndex(root, null); markDirty(); render();
  // #1309: close the loop the tagging user opened: teach that the tag is now COUNTABLE.
  flashHint(n ? `Tagged ${ptsLabel(n)} #${t}. Type {count: #${t}} anywhere for a live count.` : `Every selected point already had #${t}.`);
}
function openBulkTagDialog(nodes) {
  openInsertDialog({
    icon: { fa:'fa-solid fa-tag', fb:'🏷' },
    title: `Tag ${nodes.length} point${nodes.length === 1 ? '' : 's'}`,
    guideId: 'query',
    submitLabel: 'Add tag',
    fields: [{ key: 'tag', label: 'Tag to add to every selected point', required: true, placeholder: 'e.g. bit or venue/outdoor' }],
    onSubmit: vals => bulkAddTag(nodes, vals.tag),
  });
}

// A compact "turn into" menu for the selection — the same type-switcher row the
// bullet popup shows, but each pick loops applyBlockCmd over every selected point.
function showSelTypeMenu(anchorEl) {
  const targets = selectedNodes().filter(n => n.type !== 'base');
  if (!targets.length) return;
  clearTimeout(bpopTimer); clearTimeout(bpopShowTimer);
  bpop.innerHTML = ''; bpop.dataset.id = '';
  bpopReturnFocus = null;
  const typeRow = document.createElement('div');
  typeRow.className = 'bpop-types';
  BLOCK_CMDS.filter(c => c.turn).forEach(cmd => {
    const btn = document.createElement('div');
    btn.className = 'bpop-type';
    setIcon(btn, { fa: cmd.fa, fb: cmd.icon });
    btn.title = cmd.label;
    btn.setAttribute('role', 'menuitem');
    btn.setAttribute('tabindex', '-1');
    btn.setAttribute('aria-label', 'Turn selection into ' + cmd.label);
    btn.addEventListener('mousedown', e => {
      e.preventDefault();
      pushUndo();
      for (const n of targets) applyBlockCmd(cmd.id, n.id, n);
      markDirty(); render(); hideBpop();
      flashHint(`Turned ${ptsLabel(targets.length)} into ${cmd.label}`);
    });
    typeRow.appendChild(btn);
  });
  bpop.appendChild(typeRow);
  const rect = anchorEl.getBoundingClientRect();
  bpop.style.left = rect.left + 'px';
  bpop.style.top  = (rect.top - 8) + 'px';
  bpop.style.maxHeight = '';
  bpop.classList.add('on');
  requestAnimationFrame(() => {
    const pr = bpop.getBoundingClientRect();
    if (pr.right > window.innerWidth - 8) bpop.style.left = (window.innerWidth - pr.width - 8) + 'px';
    let top = rect.top - pr.height - 4;                     // prefer above the anchor
    if (top < 8) top = rect.bottom + 4;                     // no room above → go below
    // Clamp so the popup (capped at 85vh minus the stack + scroll in CSS) stays fully REACHABLE,
    // not merely on-screen: on touch the viewport bottom sits under the quick bar, which would cover
    // the last rows, and Delete (the last row) has no other touch route. usableBottom() is where that
    // sum is asked, as for toasts (#659).
    const maxTop = usableBottom() - pr.height;
    if (top > maxTop) top = Math.max(8, maxTop);
    bpop.style.top = top + 'px';
    bpop.querySelector('.bpop-type')?.focus();
  });
}

document.getElementById('node-sel-bar').addEventListener('mousedown', e => e.stopPropagation());
