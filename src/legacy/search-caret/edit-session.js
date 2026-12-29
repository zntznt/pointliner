
function enterEdit(content, node) {
  chromeReturn = null; // editing a point supersedes any pending chrome-Escape return
  if (node.type === 'base') {
    if (content.dataset.editing) return;
    if (pointSelection.size > 0) dropSelection();
    pointSelection.cursorTo(node.id);
    content.dataset.editing = '1';
    content.dataset.prevText = node.text;
    // Hide the interactive widget; show raw markdown text so the user can edit it.
    const tbl = content.querySelector('.md-table-host');
    if (tbl) tbl.style.display = 'none';
    content.contentEditable = 'true';
    content.textContent = node.text;
    activeContentId = node.id;
    scheduleReconcile();
    return;
  }
  if (pointSelection.size > 0) dropSelection();
  pointSelection.cursorTo(node.id);
  content.dataset.editing = '1';
  content.dataset.prevText = node.text; // baseline for a lightweight text-undo entry
  if (node.type === 'code') content.dataset.fences = codeFenceLines(node); else delete content.dataset.fences;
  // Reopened, the point counts by its new text: move what is held against the old, once, here.
  for (const p of new Set([builderState, heldPlace])) if (p?.nodeId === node.id) {
    p.offset = reopenedOffset(node, p.offset); p.back = reopenedOffset(node, p.back);
  }
  unfoldArtifacts(node); // inline-able [[type:key]] tokens → editable {…} grammar text
  _typedWidths = null;
  content.innerHTML = editModeHTML(node);
  activeContentId = node.id;
  scheduleReconcile(); // raw markdown text may differ in height from rendered HTML
}

// When applyInlineReplace flushes the active edit mid-insert (its `ed.blur()`), the
// blur runs exitEdit, which serializes the edit BUFFER to node.text — and the buffer
// does not yet hold the token being inserted (it's spliced right after). Pruning there
// would drop the sidecar record the @-dialog onResult just pushed (its `[[type:key]]`
// isn't in node.text yet), leaving a broken "missing data" pill. So the prune is
// suppressed for that one transient flush; the next real exitEdit (when the user leaves
// the point — token now present) prunes correctly. See applyInlineReplace.
let _suppressPruneOnFlush = false;
// Set when a STRUCTURAL change happens mid-edit (e.g. link-and-create adds a new
// point). A full render() is forbidden mid-edit (it would destroy the active
// contenteditable/caret), but on edit EXIT it is safe — exitEdit honors this flag
// and does a whole-tree render so the new point actually appears, instead of the
// partial single-node re-render that would leave the sibling stub invisible.
let _pendingFullRender = false;
// #1596: the text a point's edit is judged against once the command browser has taken focus from it
// ({ id, text }, or null). See editStampVerdict. Set by the blur that opens the browser, read and
// cleared by that point's next commit.
let _editStampCarry = null;
// #1596: the point's text without the trigger run the open command browser holds, or null when the
// browser is not open on this point. builderState.offset is in edit coordinates and the node has
// refolded by the time exitEdit stamps, so the run is cut the way an apply cuts it (#1396). The front
// door (Ctrl+K, the toolbar, /builder) typed no trigger, so nothing is cut.
function builderOwnText(node) {
  const st = builderState;
  if (!st || st.nodeId !== node.id || !ioCard.classList.contains('builder-open')) return null;
  if (!st.trigger) return node.text;
  const text = builderSpliceText(node), off = builderSpliceOffset(node, st.offset);
  return stripTriggerRun(text, off, (st.query || '').length).text;
}
// #1795: everything a point holds except its children, as one comparable string. exitEdit bumps the
// generation only when this differs across the commit: typing already bumped it per keystroke, so a
// point left unchanged is not an edit, and bumping anyway made every caret move to another point
// rebuild every document cache (the unlinked-references walk among them). Pure.
function ownStateSig(node) {
  return JSON.stringify({ ...node, children: undefined });
}
function exitEdit(content, node) {
  // Record where the caret stood (unfolded coordinates) so a chrome excursion —
  // search / file menu / help — can restore it on Escape (armChromeReturn).
  {
    const sel = window.getSelection();
    lastEdit = {
      id: node.id,
      offset: sel?.anchorNode && content.contains(sel.anchorNode) ? getCaretOffset(content) : null,
      t: Date.now(),
    };
  }
  const prevText = content.dataset.prevText ?? '';
  const sigBefore = ownStateSig(node);   // #1795: before the commit touches anything
  node.text = editableText(content);
  node.text = collapseTaskKeywordCollision(node.text);   // a retyped keyword replaces a task-marker continuation too (run first, see comment)
  node.text = collapseDoubledKeyword(node.text);   // #947: a retyped state keyword replaces the continuation's prefix, never stacks

  if (node.type === 'base') {
    // Re-read with block awareness: a #+TBLFM: line typed on a fresh Enter lands in a
    // <div> block, which editableText would glue onto the grid (no newline) and drop.
    node.text = editableTextBlocks(content);
    delete content.dataset.editing;
    delete content.dataset.prevText;
    content.contentEditable = 'false';
    markDirty();
    if (activeContentId === node.id) activeContentId = null;
    // #519: if this edit ADDED a hashtag (the point now has one the prior text didn't),
    // the tag roster may have crossed the "worth rolling on" threshold — nudge once about
    // {roll: #tag}. Cheap: the tag-count scan only runs when a tag was newly typed, and the
    // Guided-only + once-ever guards inside short-circuit the rest.
    if (/(?<![a-zA-Z0-9])#[\d_-]*[a-zA-Z]/.test(node.text) && node.text !== prevText) maybeNudgeRoll();   // the #827 letter rule: a bare "#1" is not a tag, so it never nudges
    const tblfm = extractTblfm(node.text); // the user may have typed/edited a #+TBLFM: line
    // A #+TBLFM: fragment that didn't land on its own line can't be associated with the
    // grid; surface it instead of silently dropping the formula (P4 feedback).
    if (!tblfm && /#\+TBLFM:/i.test(node.text)) flashHint('Put #+TBLFM: on its own line under the table');
    const parsed = parseTable(node.text);
    if (parsed) {
      // B3: promote typed {…} shorthand PER CELL (the promoteLoadedShorthand base loop), so
      // the markdown-edit path produces the same pills as the cell focusout and load paths —
      // never the whole-text promoter (#788, the cross-cell shred).
      for (const row of parsed.rows) for (let c = 0; c < row.length; c++) {
        const r = promoteCellShorthand(node, row[c]);
        if (r.changed) row[c] = r.text;
      }
      // Normalize: re-serialize so every row has pipe formatting (guards against
      // rows typed without | in the markdown editor), keeping the formula recipe beside it.
      node.text = serializeTable(parsed) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
      mtCommitEpilogue(node); // B2 prune + the post-promotion generation re-bump + recipe recompute
    }
    recordTextEdit(node.id, prevText, node.text);
    if (parsed) {
      if (isVarBase(node)) {
        // B1: a projecting variable base's values may have changed — repaint every
        // referencing point, not just this widget (editing has ended, so a full render
        // is safe; the non-table else-branch below already renders the same way).
        _pendingVarBaseRender = false;
        render();
      } else if (_pendingVarBaseRender) {
        // A varbase cell edit elsewhere deferred its outline repaint to this exitEdit
        // (scheduleVarBaseRender found an editor live) — honor it now instead of the
        // cheap local rebuild, so the deferred reference repaint isn't dropped.
        _pendingVarBaseRender = false;
        render();
      } else {
        content.textContent = '';
        content.appendChild(buildTableWidget(node, isQueryBase(node))); sayLongDecimalShown();
      }
    } else {
      // User removed the table structure — re-derive type and full re-render.
      const et = deriveTypeFromText(node.text);
      node.type = et ?? 'ul';
      render();
    }
    scheduleReconcile();
    return;
  }

  const declsBefore = typedVarDeclSnapshot(node); // for the ripple warning (O1a)
  // #1357: did this edit change what names resolve, and how far does the change reach?
  const varsBefore = nameSetSignature(collectVars()), propsBefore = nameSetSignature(nodePropVars(node));
  const propsJsonBefore = JSON.stringify(node.props || []);   // #1369: the one sidecar with no inline token
  // #1375: did this point match the ACTIVE search before the commit? Only a true -> false move is
  // worth saying; a row that never matched is on screen as an ancestor for context, not as a hit.
  // Tested against prevText on a shallow probe, NOT against the live node: exitEdit has already
  // assigned `node.text = editableText(content)` by this line, so asking the node directly answers
  // for the post-edit text and the before/after comparison can never differ. (Props are safe to read
  // live here — promoteInlineShorthand has not run yet, so they are still the pre-commit ones.)
  const matchedSearchBefore = searchTerms.length ? nodeMatchesSearch({ ...node, text: prevText }) : false;
  refoldArtifacts(node); // restore untouched unfolded {…} to their original pills (keeps frozen state)
  promoteInlineShorthand(node); // promote any new/edited {…} shorthand to fresh pills
  maybeNudgeFirstPill(node); // #H: greet the user's first self-authored pill once (reads _promotedLit from the promote above)
  maybeNudgeField(node); // a bare "cost: 120" tail is a beginner reaching for a field; teach /prop once (never rewrites text)
  // A hand-typed `[[Name]]` (no #) is a beginner reaching for a link the picker would write as
  // `[[#id]]`. Resolve the unambiguous case to that exact token on commit; on zero/many matches
  // leave it literal and point once at the picker. Text is only rewritten for a single exact match.
  { const lr = resolveTypedLinks(node.text, root, node.id);
    node.text = lr.text;
    _typedWidths = { id: node.id, spans: rebaseSpans(_promotedEdits, lr.edits) };
    if (lr.unresolved.length) maybeNudgeTypedLink(lr.unresolved[0]); }
  warnVarDeclRipple(node, declsBefore, prevText); // announce value changes / confirm orphaning renames
  // A paragraph never re-derives: `# `/`> `/`- [ ]` on ANY line (the first included) is
  // markdown rendered inside the prose, not a change of what the point IS (see
  // checkMdBlockPrefix — the same guard, live). Only explicit doors leave para.
  const et = node.type === 'para' ? null : deriveTypeFromText(node.text);
  if (et) node.type = et;
  else if (node.type in BLOCK_PREFIX_MAP || node.type === 'todo' || node.type === 'divider' || node.type === 'ol') node.type = 'ul';
  if (node.type !== 'para') node.folded = false;   // the fold is para-only (matches rederiveFromText)
  if (node.type === 'base') node.cards = false;   // #955: a base is its own widget, never a corkboard
  // Derive checked from the text (keyword DONE / all task markers checked) so
  // strikethrough + hide-done stay in sync — text is the source of truth
  const wasDone = todoDoneFromText(prevText);
  // UXP-143: unify the "Done, now hidden" cue across ALL commit paths (typing #DONE, the
  // keyboard state-cycle chord, etc.) at the ONE chokepoint every edit passes through, rather
  // than bolting it onto the transient cycle keystroke (which would over-notify while still
  // editing). If this edit just turned the point done AND show-done is off, it will vanish on the
  // next render, so say so once (P4). node.type is a derived hint, so gate on todo-ness by text.
  // recurring task completed by typing #DONE / the state-cycle chord: roll forward + re-open (#462).
  // Do this BEFORE the hidden-cue (a rescheduled task isn't hidden) and re-derive checked.
  const state = () => node.text.match(LEAD_WORD_RE)?.[0].length ?? 0, typed = state();
  if (commitTodoDone(node, wasDone, flashHint))   // #1502: one writer, shared with every non-edit door
    _typedWidths.spans = rebaseSpans(_typedWidths.spans, [{ at: 0, len: state(), width: typed }]);   // reopened in a state of another length: what follows moved
  if (node.checked) flashHiddenIfDone(node, wasDone);
  if (!_suppressPruneOnFlush) pruneArtifacts(node); // (skipped on a mid-insert flush — see _suppressPruneOnFlush)
  if (fnNodeId === node.id) updateFnPanel(node); // keep open panel in sync after a prune
  delete content.dataset.editing;
  if (ownStateSig(node) !== sigBefore) markDirty();   // #1795: leaving an unchanged point is not an edit
  // #1357: this edit may have supplied a name that other points' braces were waiting on (a
  // property on this point, which its descendants inherit, or a doc variable). Gated on the NAMES
  // changing, so ordinary typing never pays for the sweep, and SCOPED to how far each kind of name
  // reaches: a doc variable document-wide, a property down its own subtree only. markDirty() above
  // already bumped _varsVer (or nothing changed), so collectVars() here is the post-edit map.
  const promotedPending =
      nameSetSignature(collectVars()) !== varsBefore ? retryPendingBraces(root)
    : nameSetSignature(nodePropVars(node)) !== propsBefore ? retryPendingBraces(node)
    : [];
  if (promotedPending.length) markDirty();   // the sweep wrote text + sidecars
  // The text is final from here. Both were read off it as typed, and are used on the reopened point.
  lastEdit.offset = reopenedOffset(node, lastEdit.offset);
  if (chromeReturn?.id === node.id) chromeReturn.offset = reopenedOffset(node, chromeReturn.offset);
  if (_pendingFullRender || _pendingVarBaseRender) {
    // A structural change during this edit (link-and-create added a point) needs
    // the WHOLE tree repainted, not just this node — safe now that edit is ending
    // (the base-table path likewise calls render() from exitEdit). This also
    // repaints live-title backlink sources for free, so the partial path below is skipped.
    // _pendingVarBaseRender rides the same door: a varbase cell edit deferred its
    // outline repaint because this editor was live (B1) — fire it now.
    _pendingFullRender = false;
    _pendingVarBaseRender = false;
    render();
  } else {
    content.innerHTML = renderContentHTML(node); applyPillTitlePolicy(content);
    // Live-title links and mirrors pointing here re-render NOW, not at the next
    // full render() — an edit must not leave stale captions/transclusions on
    // screen (UXP-4). Off-screen sources have no DOM and render fresh on scroll.
    if (node.text !== prevText) {
      // #917: with subtree transclusion, an edit anywhere UNDER a mirrored target changes that
      // mirror's rows — so repaint the backlink sources of this node AND every ancestor (a
      // mirror of any ancestor may transclude this point). Bounded by tree depth; the
      // backlinks map is the cached collectLinks. Deduped so a source repaints once.
      const backlinks = collectLinks().backlinks;
      const srcIds = new Set();
      for (let n = node; n; n = parentOf(n.id) || null) {
        const bl = backlinks[n.id];
        if (bl) for (const srcId of bl) srcIds.add(srcId);
      }
      for (const srcId of srcIds) {
        if (srcId === node.id) continue;
        const src = nodeById(srcId);
        if (src) repaintNodeContent(src);
      }
      // #801 (UXP-194): an edit commit can change document-wide computed
      // state — variables, words()/rollup inputs, check props — so repaint every OTHER
      // visible point that displays computed values. Without this, a {= 2*pi*r} pill keeps
      // its old number after r changes and a words(subtree) target never ticks (the values
      // recompute per render, so they need this repaint).
      repaintComputedDependents(node.id);
    }
    // #1357: a point promoted by the retry sweep is not a "computed" point yet as far as the
    // sweep above is concerned (its brace was raw text a moment ago), so repaint it explicitly.
    for (const p of promotedPending) { if (p.id === node.id) continue; const n = nodeById(p.id); if (n) repaintNodeContent(n); }
    // #1281/#1373: the property chips and the point-and-click doors live OUTSIDE `.node-content`,
    // which is the only thing the repaints above touch, so a commit that attached a property or made
    // a list totalable would show neither until the next full render.
    for (const id of affordanceDirtyIds(node, parentOf(node.id) || null)) refreshRowChrome(id);
    // #1240: the same commit can make the VIEW parent's list totalable, and its doors do
    // not live on a row, so refreshRowChrome above cannot reach them.
    refreshViewDoors();
  }
  if (activeContentId === node.id) activeContentId = null;
  // #467: stamp created/edited only when the point's own text actually changed (same signal
  // recordTextEdit uses for undo). Structural moves + child edits never reach here, so they
  // don't stamp — "edited" means "I changed what this point says".
  // #1596: the trigger that opened the command browser is not something the point says (editStampVerdict).
  const carried = _editStampCarry && _editStampCarry.id === node.id ? _editStampCarry.text : null;
  const sv = editStampVerdict({ text: node.text, prevText, carried, builderOwn: builderOwnText(node) });
  if (sv.carry != null) _editStampCarry = { id: node.id, text: sv.carry };
  else if (carried != null) _editStampCarry = null;
  if (sv.stamp) stampEdit(node);
  recordTextEdit(node.id, prevText, node.text, propsJsonBefore, JSON.stringify(node.props || [])); // O(1) undo entry, only if changed
  // #1357: the retry's rewrites are recorded AFTER the user's own edit, so the first undo takes
  // the promotions back off and the second takes the value away. The other order would leave one
  // undo showing live pills whose value had just been removed, which reads as breakage.
  // The committed point is skipped here: the recordTextEdit above already spans prevText → its
  // post-sweep text, so recording it twice would need two undos to take back one edit.
  for (const p of promotedPending) { if (p.id === node.id) continue; const n = nodeById(p.id); if (n) recordTextEdit(n.id, p.before, n.text); }
  { const msg = pendingBraceMessage(promotedPending.length); if (msg) flashHint(msg); }
  { const m = offSearchMessage(matchedSearchBefore, searchTerms.length ? nodeMatchesSearch(node) : true, searchQuery); if (m) flashHint(m); }
  delete content.dataset.prevText;
  hideSlashMenu(); hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview(); updateSelToolbar(); scheduleReconcile();
}
