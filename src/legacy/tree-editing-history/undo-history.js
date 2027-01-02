
// ─── undo / redo ─────────────────────────────────────────────────────────────

// Snapshots are JSON strings, not live object graphs, which cost several times as much heap. The stack is
// bounded by both an entry count and a total-bytes budget.
const UNDO_MAX_ENTRIES = 100;
const UNDO_MAX_BYTES    = 24 * 1024 * 1024; // ~24MB of undo history

// #1796: one whole-tree string per structural op let a single snapshot of a 50k-point doc fill the
// budget, so history collapsed to one step. A snapshot is now one JSON piece per point, in pre-order,
// with `children` as a count. A piece equal to the last snapshot's piece for that id reuses that very
// string, so consecutive snapshots share every unchanged point: an entry costs what changed plus a
// pointer per point. Pure: `prev` is the byId of the previous pack (or null).
function packTree(tree, prev) {
  const pieces = [], byId = new Map(), todo = [tree];
  let fresh = 0;
  while (todo.length) {
    const n = todo.pop();
    const kids = n.children;   // a leaf's `children: []` round-trips as is, so only parents pay for a copy
    let s = JSON.stringify(kids && kids.length ? { ...n, children: kids.length } : n);
    const old = prev ? prev.get(n.id) : undefined;
    if (old === s) s = old; else fresh += s.length;
    byId.set(n.id, s);
    pieces.push(s);
    if (kids) for (let j = kids.length; j--;) todo.push(kids[j]);
  }
  return { pieces, byId, size: fresh + pieces.length * 8 };
}
function unpackTree(pieces) {
  let top = null;
  const open = [];   // [node, children still to read]
  for (const p of pieces) {
    const n = JSON.parse(p), k = n.children;
    if (open.length) {
      const f = open[open.length - 1];
      f[0].children.push(n);
      if (--f[1] === 0) open.pop();
    } else top = n;
    if (typeof k === 'number') { n.children = []; open.push([n, k]); }   // packTree writes a count only when k > 0
  }
  return top;
}
// The last snapshot's pieces by id, so the next one can share them. Content-compared, never stale.
// Sizes count only fresh pieces, so a string still shared with an entry trimStack dropped is held
// uncounted: at most one tree's worth over the budget.
let _undoPieces = null;
function snapshot(openId = pointEdit.id) {
  const p = withFoldedActive(() => packTree(root, _undoPieces));
  _undoPieces = p.byId;
  return { kind: 'snapshot', pieces: p.pieces, focusedId: zoomRoot.id, at: openId ?? pointSelection.cursor ?? null, open: openId != null, size: p.size };   // `at`: the point you were on, `open` for typing or not
}
function trimStack(stack) {
  while (stack.length > UNDO_MAX_ENTRIES) stack.shift();
  let bytes = 0;
  for (const e of stack) bytes += e.size;
  // keep at least one entry even if a single snapshot exceeds the budget
  while (stack.length > 1 && bytes > UNDO_MAX_BYTES) bytes -= stack.shift().size;
}
// #1420: the fields an undo must NOT move. A snapshot is the whole root, so every document-level
// field rides in it -- MEASURED, all eight of them revert when an undo reaches back past the change.
// The boundary is therefore not "which ones move" but "which ones should", and these three should
// not:
//   docId           IDENTITY. autosave and the earlier-version lookup are keyed by it. No user door
//                   reaches it today (adoptDoc clears the undo stack, so a snapshot never crosses
//                   documents), so this is safety rather than a live bug -- and it costs one word.
//   allowWebImages  a SECURITY opt-in (#1325/#1328). Ctrl+Z silently re-granting a permission the
//                   reader revoked is the worst outcome of the eight, and the least expected.
//   rollLog         a PREFERENCE whose own toggle deliberately does not pushUndo, so it never asked
//                   to be in a snapshot at all (#1405).
// Everything else -- appearance, calendar, units, seed, and a base's colW -- is authored CONTENT and
// belongs in the snapshot. The other half of the rule: a mutation that reshapes the document has to
// RECORD an undo of its own (as mtSetColWidth does).
const SNAPSHOT_PRESERVE = ['docId', 'allowWebImages', 'rollLog'];
function restoreSnapshot(snap) {
  const keep = {};
  for (const k of SNAPSHOT_PRESERVE) if (k in root) keep[k] = root[k];
  root = unpackTree(snap.pieces);
  Object.assign(root, keep);
  zoomRoot.to(snap.focusedId);
  buildIndex(root, null); resetDocCaches();
  // The toolbar toggle follows whatever root now holds (#1405). rollLog is preserved above, but the
  // sync keeps any other path that replaces root honest.
  syncRollLogLabel();
}

// Text edits are recorded as tiny {prev,next} entries instead of full-tree
// snapshots, so editing a node is O(1) no matter how large the outline is.
// A text entry may also carry the point's PROPERTY list (#1369), because a `{prop k: v}` / `{date k: v}`
// brace is CONSUMED into node.props and leaves no inline token behind. Restoring the text alone
// would un-type the brace while the property stayed, a visible chip with nothing in the text to explain it.
//
// Prune only ever DELETES, so by the time undo restores a TOKEN, the record it names is already gone
// and the pill shows "(missing data)" (#1507).
// So removedPills keeps the records an edit ORPHANED, and applyEntry offers them back before letting
// the text decide which survive. Props remain the only sidecar restored WHOLESALE, because they have
// no token to reconcile against; the token-keyed ones are reconciled by the token.
function recordTextEdit(nodeId, prev, next, propsPrev, propsNext, types) {
  const propsMoved = propsPrev !== undefined && propsPrev !== propsNext;
  if (prev === next && !propsMoved && !types) return; // no-op edit (focus + blur, or unchanged)
  const e = { kind: 'text', nodeId, prev, next, focusedId: zoomRoot.id, size: prev.length + next.length + 64 };
  if (types) e.types = types;
  if (propsMoved) { e.props = { prev: propsPrev, next: propsNext }; e.size += propsPrev.length + propsNext.length; }
  undoStack.push(e);
  trimStack(undoStack);
  redoStack.length = 0;
  return e;
}

// A dismissed search is undoable immediately, even if focus never returns. When blur
// promotes exactly that text, replace its provisional entry with the committed result.
// Later typing or a different operation on top must retain its own undo step.
function recordCommittedEdit(node, prev, propsBefore, foldedInput) {
  const propsAfter = JSON.stringify(node.props || []);
  const last = undoStack.at(-1);
  if (last?.handback && last.nodeId === node.id && last.next === prev) {
    delete last.handback;
    if (foldedInput === prev && (node.text !== prev || propsAfter !== propsBefore)) {
      undoStack.pop();
      prev = last.prev;
      propsBefore = last.props?.prev ?? propsBefore;
    }
  }
  return recordTextEdit(node.id, prev, node.text, propsBefore, propsAfter);
}
// Commit an in-progress text edit before a structural op snapshots the tree,
// so the typing and the structural change become separate undo steps.
function flushActiveTextEdit() {
  if (pointEdit.id == null) return;
  const el = document.querySelector(`.node-content[data-id="${pointEdit.id}"][data-editing]`);
  if (!el) return;
  const node = nodeById(pointEdit.id);
  if (!node) return;
  const prev = el.dataset.prevText ?? '';
  const propsJsonBefore = JSON.stringify(node.props || []);
  node.text = editableText(el);
  // Undo entries live in FOLDED coordinates (UXP-31): the live buffer transiently
  // holds {…} for unfolded artifacts, and recording it would let a later undo
  // restore raw shorthand into node.text outside edit mode — the refold pairs no
  // longer apply there, so the artifact's frozen roll + key would be lost and the
  // next edit/exit would re-promote it as a fresh pill. prevText is folded too
  // (enterEdit sets it before unfoldArtifacts), so entries stay folded↔folded.
  const next = foldedTextForSave(node);
  // A structural edit advances this baseline before exitEdit can see the typing. Stamp the
  // content here, and carry the prop snapshots in the same undo entry so undo removes the stamp.
  if (editStampVerdict({ text: next, prevText: prev }).stamp) stampEdit(node);
  const edit = recordTextEdit(pointEdit.id, prev, next, propsJsonBefore, JSON.stringify(node.props || []));
  if (edit && el.dismissedRun) edit.dismissedRun = el.dismissedRun;
  el.dataset.prevText = next; // folded baseline so exitEdit won't double-record
}

let _undoHeld = false;   // G4: rerollPoint already pushed its one step, so its pills add none
// structural ops: flush any in-progress text edit, then snapshot the whole tree
function pushUndo(openId, edit) {
  flushActiveTextEdit();
  if (_undoHeld) return;
  const history = undoStack, future = redoStack;
  if (edit?.kind === 'zoom-title' && edit.previous && edit.previous === history.at(-1) && !future.length) return edit.previous;
  const entry = edit?.kind === 'saved-search' ? edit : snapshot(openId);
  history.push(entry);
  trimStack(history);
  future.length = 0;
  if (edit?.kind === 'zoom-title') return entry;
}
function closeThenPushUndo(id) {
  const ed = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  if (ed) ed.blur();   // first: a pill it makes, or the next date of a repeat, belongs to the typing and not on top of the move
  pushUndo(ed ? id : undefined);
}

// apply one history entry; `dir` is 'prev' for undo, 'next' for redo
// The point an undo step is about, from the pieces it leaves (`now`) and restores (`then`), in reading order: the one
// that comes back, changes back or moves back, or the one before those that go. `at`, where you were for the change,
// is taken only when it is part of it: the row cursor can be anywhere when the mouse does the work. Pure.
function undoLanding(now, then, at, parentOf) {
  const bare = p => p.replace(/"children":(?:\d+|\[\])/, ''), same = (a, b) => a === b || (a != null && b != null && bare(a) === bare(b));
  const id = p => p == null ? null : JSON.parse(p).id, isAt = p => at != null && p.includes('"id":' + JSON.stringify(at));
  let i = 1; while (i < now.length && i < then.length && same(now[i], then[i])) i++;   // 0 is the document itself
  let n = now.length, t = then.length; while (n > i && t > i && same(now[n - 1], then[t - 1])) { n--; t--; }
  if (i < t) return then.slice(i, t).some(isAt) ? at : id(n > i && t - i > 1 && same(now[i + 1], then[i]) ? now[i] : then[i]);
  const before = i > 1 ? id(then[i - 1]) : null, after = id(then[i]);
  if (i < n) {
    if (at != null && at === after) return at;
    for (let a = before; a != null; a = parentOf(a)) if (a === at) return at;   // a copy goes after the whole of what it copies
    return before ?? after;
  }
  const nested = then.filter((p, j) => p !== now[j]).map(id);   // the order is the same: only parents changed
  return at != null && nested.includes(parentOf(at)) ? at : nested.find(x => x !== id(then[0])) ?? null;
}
// Leave the open point without closing it: render() fires its blur, and exitEdit would write over what undo restores, or
// promote a `{…}` as a NEW edit, which ends the redo branch. Its model text may still be the unfolded buffer, so refold
// here or raw shorthand leaks into node.text and loses the frozen roll and key (UXP-31).
function abandonActiveEdit() {
  if (pointEdit.id == null) return;
  const el = document.querySelector(`.node-content[data-id="${pointEdit.id}"][data-editing]`), node = nodeById(pointEdit.id);
  if (el) { delete el.dataset.editing; delete el.dataset.prevText; }
  if (node) refoldArtifacts(node);
  pointEdit.abandon();
  return node;
}
function applyEntry(entry, intoStack, dir) {
  // Text and snapshot history detach every content element. An inline picker left open
  // would survive pointing at the DETACHED pre-undo element while focusNode re-arms keydown
  // on the new one: the next Enter would braceApply against the detached DOM, silently
  // reverting the undo in node.text and autosaving text the user cannot see. Undo/redo is
  // not a caret move or an input event, so no other teardown path covers it.
  hideInlineMenus();
  if (entry.kind === 'saved-search') {
    intoStack.push(entry);
    entry.apply(entry[dir]);
  } else if (entry.kind === 'text') {
    const node = nodeById(entry.nodeId);
    intoStack.push(entry); // same entry reverses symmetrically
    abandonActiveEdit();
    if (node) {
      node.text = entry[dir];
      if (entry.types) node.type = entry.types[dir];
      // #1369: a consumed `{prop k: v}` leaves no token in the text, so the text alone cannot carry
      // it back. Restored BEFORE rederiveFromText, which reads the point's state to re-derive.
      if (entry.props) { try { node.props = JSON.parse(entry.props[dir]); } catch (_) {} }
      // #1507: offer the removed pills back, then let prune keep only the ones the restored TEXT names. That is one path for
      // both directions: undoing brings the token back so the pill does, redoing takes it away so it is removed again.
      restoreArtifacts(node, lastRecordsFor(node));
      pruneArtifacts(node);
      rederiveFromText(node);   // type AND checked (type alone lets an undone to-do vanish with Show-Done off)
    }
    markDirty(); render();
    if (node) { ensureRowVisible(entry.nodeId); focusNode(entry.nodeId); }
    if (node?.type === 'base' && flatIndex.get(node.id) != null && !pointSelection.size && !mtSel && isRowCursorHome(document.activeElement, document.body)) moveRowCursor(node.id);   // focusNode never opens a table: show its row
  } else {
    // Hardware history from a toolbar button belongs to the editor it left.
    if (pointEdit.id != null && document.activeElement?.closest?.('#edit-bar')) {
      document.querySelector(`.node-content[data-id="${pointEdit.id}"][data-editing]`)?.focus();
    }
    const editing = pointEdit.id != null, now = snapshot();
    const here = editing ? pointEdit.id : document.querySelector('.node-cursor')?.dataset.id;   // a place you can see
    // Reuse the offset only for the same point with identical text.
    const offset = editing && here === entry.at ? caretOffsetIfEditing(here) : null;
    intoStack.push(now);
    const priorText = abandonActiveEdit()?.text;
    restoreSnapshot(entry);
    markDirty(); render();
    // Back to what changed. Into its text only if it was open for the change and one is now, or a letter typed next lands
    // in a point nobody opened. A selection, a table cell or a strip's field keeps its own place.
    const parentOf = id => parentMap.get(id)?.id;
    const restoredHere = nodeById(here);
    let to = undoLanding(now.pieces, entry.pieces, entry.at, parentOf) ?? (restoredHere ? here : null);
    const type = editing && entry.open && to != null && to === entry.at && flatIndex.get(to) != null;
    while (to != null && flatIndex.get(to) == null) to = parentOf(to);   // folded away or hidden: the row it is under
    if (to == null) { if (zoomRoot.id) focusNode(zoomRoot.id); }
    else if (!pointSelection.size && !mtSel && isRowCursorHome(document.activeElement, document.body)) {
      if (type) {
        ensureRowVisible(to);
        if (offset != null && to === here && restoredHere?.text === priorText) resumeAtOffset(to, offset);
        else focusNode(to);
      } else moveRowCursor(to);
    }
  }
  trimStack(intoStack);
}

function leaveTableCell() { const cell = document.activeElement?.closest?.('.mt-cell'); cell?.blur(); return cell; }   // records what was typed there; still focused, the redraw would make it write its old value back
function undo() {
  flushActiveTextEdit();
  const cell = leaveTableCell();
  if (!undoStack.length) { flashHint('Nothing more to undo'); cell?.focus(); return; }   // #1796: P4, never a silent no-op
  applyEntry(undoStack.pop(), redoStack, 'prev');
}

function redo() {
  flushActiveTextEdit();   // #1702: record fresh typing first, which ends the redo branch
  if (redoStack.length) leaveTableCell();   // nothing to redo: stay in the cell
  if (!redoStack.length) { flashHint('Nothing more to redo'); return; }
  applyEntry(redoStack.pop(), undoStack, 'next');
}
