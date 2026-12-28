

// ══════════════════════ DOMAIN: Tree editing & history ══════════════════════
// ─── node type / checked ─────────────────────────────────────────────────────

// Flip the Nth task-list checkbox (- [ ] / - [x]) in a node's text, then refresh
// just that node's rendered content in place (no edit-mode, no full re-render).
// node.checked is re-derived from the text; a node-level done-state change needs
// a full render (strikethrough class on the row, hide-done filter).
function toggleTaskInNode(node, taskIndex) {
  if (!node) return;
  // Ticking a box is a document edit and belongs in history, or undo reverts whatever came before it.
  // Snapshot here rather than at the call sites, because there are two (the display-mode mousedown
  // branch and the `change` listener for Space on a focused box). Both are display-mode only, and
  // there is no load/migration caller, so this is
  // safe. It also still precedes propagateCheckboxToSelection, which runs after the toggle, so a
  // bulk tick stays a single undo unit exactly as that call site's comment promises.
  pushUndo();
  let n = 0;
  const lines = node.text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    // TASK_LINE_RE shares the checkbox token with TASK_RE/renderListItem, so the
    // data-task index here can't desync from the rendered checkboxes (the empty-todo
    // bug's twin). m → [, prefix, state, tail?].
    const m = lines[i].match(TASK_LINE_RE);
    if (!m) continue;
    if (n === taskIndex) {
      const checked = m[2].toLowerCase() === 'x';
      lines[i] = `${m[1]}[${checked ? ' ' : 'x'}]${m[3] || ''}`;
      break;
    }
    n++;
  }
  const wasDone = node.checked;
  node.text = lines.join('\n');
  const rescheduled = commitTodoDone(node, wasDone, flashHint);
  markDirty();
  if (rescheduled) { render(); return; }
  if (node.checked !== wasDone) {
    flashHiddenIfDone(node, wasDone); render(); return;
  }
  // done-ness unchanged → targeted repaint of this node (skips a full render)…
  const el = document.querySelector(`.node-content[data-id="${node.id}"]`);
  if (el && !el.dataset.editing) { el.innerHTML = renderContentHTML(node); applyPillTitlePolicy(el); }
  // …plus any ANCESTOR carrying a progress cookie that counts this child, so the tally stays live
  // when a multi-marker child only partly completes (P4). UXP-159: a bare [/] only counts direct
  // children (so just the parent matters), but a scoped [/subtree] / [/N] can count a deep
  // descendant, so walk up and refresh every cookie-bearing ancestor within reach.
  const COOKIE_ANY = /\[(?:\/|%)(?:self|children|subtree|\d+)?\]/;
  const COOKIE_DEEP = /\[(?:\/|%)(?:subtree|\d+)\]/;   // a scope that can reach past direct children
  let anc = parentOf(node.id), depthUp = 1;
  while (anc) {
    const text = anc.text || '';
    // the direct parent always matters for a bare cookie; deeper ancestors only if they carry a
    // deep-scoped cookie whose reach includes this node (bounded loosely by "has a deep cookie").
    if ((depthUp === 1 && COOKIE_ANY.test(text)) || (depthUp > 1 && COOKIE_DEEP.test(text))) {
      const ael = document.querySelector(`.node-content[data-id="${anc.id}"]`);
      if (ael && !ael.dataset.editing) { ael.innerHTML = renderContentHTML(anc); applyPillTitlePolicy(ael); }
    }
    anc = parentOf(anc.id); depthUp++;
    if (depthUp > 64) break;   // guard against a pathological cycle
  }
}

// Pure: is the point's FIRST task box checked? null if it doesn't open with a task box.
function firstTaskChecked(node) {
  const first = (node?.text || '').split('\n')[0];
  if (!isTaskFirst(node?.text)) return null;
  const m = first.match(TASK_LINE_RE);
  return m ? m[2].toLowerCase() === 'x' : null;
}
// Set the point's first task box to `checked` (idempotent — a no-op if already there).
// Returns true if it changed the text. DOM/render is the caller's job.
function setFirstTaskChecked(node, checked) {
  if (firstTaskChecked(node) === checked) return false;   // already in the wanted state, or not a task point
  const lines = node.text.split('\n');
  const m = lines[0].match(TASK_LINE_RE);
  if (!m) return false;
  lines[0] = `${m[1]}[${checked ? 'x' : ' '}]${m[3] || ''}`;
  node.text = lines.join('\n');
  node.checked = todoDoneFromText(node.text);
  return true;
}

// Bulk checkbox toggle across a selection: when the clicked checkbox belongs to a point
// that's part of a multi-point selection, propagate its RESULTING state to every other
// selected point that also OPENS with a task box. So checking one checks the rest; a mixed
// selection resolves to all-checked when you click an unchecked box (and all-unchecked when
// you click a checked one). `clickedId` has already been toggled by the caller.
function propagateCheckboxToSelection(clickedId) {
  if (pointSelection.size < 2 || !pointSelection.has(clickedId)) return false;
  const clicked = nodeById(clickedId);
  const target = firstTaskChecked(clicked);
  if (target == null) return false;   // clicked point isn't a task-first point
  let changed = false;
  for (const id of pointSelection.ids()) {
    if (id === clickedId) continue;
    const n = nodeById(id);
    if (n && isTaskFirst(n.text) && setFirstTaskChecked(n, target)) changed = true;
  }
  return changed;
}
