function commitBaseEdit(content, node, prevText) {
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
  if (parsed) {
    recordTextEdit(node.id, prevText, node.text);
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
    recordTextEdit(node.id, prevText, node.text, undefined, undefined, { prev: 'base', next: node.type });
    render();
  }
  scheduleReconcile();
}
