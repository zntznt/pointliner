
let _slashApplyContent = null;   // #1464 B3: see slashApply
function slashApply() {
  if (!isSlashMenuOpen()) return;
  if (slashState.cell) { cellSlashApply(); return; }
  const { nodeId, content, slashOffset, activeIdx, matches, trigger, query, rawArg, stripLen, tailInsert } = slashState;
  const cmd = matches[activeIdx];
  // Remember the point this command is acting on, because in a moment nothing else will
  // know it. applyBuilder calls closeBuilder() BEFORE delegating here, and hideSlashMenu below
  // nulls slashState on the way in -- so a verb that opens a dialog reaches its return-target
  // capture with the builder gone, slashState gone and focus on <body> (#1464 B3).
  // Deliberately not cleared: the next apply overwrites it, so it is stale for at most one command,
  // and dialogReturnTarget only reads it when it is still a connected point AND focus has nowhere
  // better to go -- where naming the last point acted on beats naming <body>.
  _slashApplyContent = content || null;
  hideSlashMenu();
  // strip the trigger char + exactly the query checkSlash settled on (its length
  // matches the source text regardless of case). For a date verb the query includes
  // the ":value" suffix (e.g. "due:tomorrow"); for other verbs a trailing ":x" was
  // already excluded from the query, so it stays in the node text.
  // `stripLen` decouples HOW MUCH TEXT to remove from WHAT THE QUERY SAYS. They are the same
  // on the inline path (the verb was typed into the point), but differ when the builder delegates
  // here: there the query was typed into the builder's search box, so the point holds only the
  // trigger char. Absent, it falls back to query.length (#1106).
  // node.text at the FOLDED offset, never editableText(content) (#1396). The builder delegates here
  // for every `/` block command, and by then it has taken focus, so the row refolded and rendered:
  // editableText would return the pill's glyphs, not the string slashOffset indexes. The
  // INLINE door (non-Guided, caret never leaves the point) reaches the same line, and there the node
  // is still unfolded, where foldedOffsetFor is the identity -- one rule, both doors.
  const node = nodeById(nodeId);
  const currentText = node ? builderSpliceText(node) : editableText(content);
  const spliceAt = node ? builderSpliceOffset(node, slashOffset) : slashOffset;
  const { text: newText } = stripTriggerRun(currentText, spliceAt, stripLen ?? query.length, tailInsert || '');
  if (node) {
    node.text = newText;
    content.innerHTML = editModeHTML(node);
  }
  // restore the caret where the trigger char was, as the open point counts it
  const stood = node ? unfoldedPrefixLen(node, node.text.slice(0, spliceAt)) : slashOffset;
  content.focus();   // before the caret: only Chromium focuses a point by selecting in it
  try { setCaretByOffset(content, stood); } catch(_) {}
  // /base and @table both open the SHARED grid size picker (swapped into this same
  // popup) before creating anything; the confirm callback does the actual work.
  if (trigger !== '@' && cmd.id === 'base') {
    // LEAN FLOOR: /base:3x4 creates that grid inline (no picker); a bare /base defaults to 3x3
    // directly. The size picker stays the higher-verbosity door (via @table, which keeps it).
    const bs = parseBaseSlash(query);
    createBaseAt(nodeId, bs ? bs.rows : 3, bs ? bs.cols : 3);
    return;
  }
  // /template opens the template picker (a dialog), which stamps the chosen subtree
  // as a new point here. Structural, like /base — the picker callback does the work.
  // /template:NAME stamps that named template directly, skipping the picker; an
  // unknown name flashes why (P4), never silently does nothing.
  if (trigger !== '@' && cmd.id === 'template') {
    const name = (rawArg || '').trim();
    if (name) {
      if (findTemplate(mergedTemplates(), name)) stampTemplate(nodeId, name);   // #583: resolves pack templates too
      else flashHint('No template named “' + name + '”. Save one from a point’s menu first.');
      return;
    }
    openTemplatePicker(nodeId);
    return;
  }
  // LEAN FLOOR: /savetemplate:NAME snapshots this point's subtree as a named template inline (no
  // dialog); a bare /savetemplate opens the name dialog (the higher-verbosity door). Mirrors the
  // openSaveTemplateDialog write (deep-clone with fresh ids + upsertTemplate).
  if (trigger !== '@' && cmd.id === 'savetemplate') {
    const name = (rawArg || '').trim();
    if (name) {
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo();
      root.templates = upsertTemplate(root.templates, name, deepCloneNodeNewIds(cur));
      markDirty();
      flashHint('Saved template “' + name + '”.');
      return;
    }
    openSaveTemplateDialog(nodeId);
    return;
  }
  // LEAN FLOOR: /refile:TITLE moves this point's subtree under the matching point inline (no picker);
  // /refile:top lifts it to the top level. An unmatched title flashes why (P4), never a silent no-op.
  // refileNodeTo carries the self/descendant guards, so a bad target can't corrupt the tree. Bare
  // /refile opens the tree picker (the higher-verbosity door). The flash names where it landed.
  if (trigger !== '@' && cmd.id === 'refile') {
    const title = (rawArg || '').trim();
    if (title) {
      const targetId = resolveRefileTarget(title, nodeId);
      if (!targetId) { flashHint('No point named “' + title + '” to refile under.'); return; }
      refileNodeTo(nodeId, targetId);
      return;
    }
    openRefileDialog(nodeId);
    return;
  }
  if (trigger === '@' && cmd.id === 'table') {
    openSizePicker(content, slashOffset, (rows, cols) => {
      const n = nodeById(nodeId); if (!n) return;
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      const off = Math.min(ed ? getCaretOffset(ed) : n.text.length, n.text.length);
      applyBlockInsertion(nodeId, off, starterTableText(rows, cols));
    });
    return;
  }
  if (trigger !== '@' && cmd.id === 'due') {
    // Keyboard bridge: "/due:tomorrow" or "/start:2026-07-01" sets the date inline,
    // skipping the dialog. A bare "/due" opens the Schedule dialog (guided/standard) or
    // writes the typed stub (lean) — see the bare-verb branch below.
    const ds = parseDateSlash(query);
    if (ds) {
      if (parseDueDate(ds.raw) === null) {                     // P4: invalid value isn't silently dropped
        flashHint('Not a valid date: ' + ds.raw + '. ' + dateFormsHint());
        return;
      }
      // LEAVE edit mode before mutating + rendering: a still-editing node's
      // blur-during-render would exitEdit-clobber node.text back to the pre-strip
      // buffer (the /due:val token would reappear). Mirrors the @table path above.
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      if (ed) ed.blur();
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo();
      setDateProp(cur, ds.key, ds.raw);
      markDirty(); render();
      if (agendaOpen) renderAgenda();
      flashHint('Set ' + ds.key + ' to ' + formatDueDate(parseDueDate(ds.raw)).label + '.');
      return;
    }
    // Bare /due (no value): open the Schedule dialog in GUIDED/STANDARD, matching bare
    // /check and /alias which open their dialogs — P1 sibling consistency (#442). In LEAN
    // mode keep the fill-in-the-blank stub {date due: ▮} (lean's typed-first, chrome-free
    // ethos): type the date, exit promotes it to the due chip via setDateProp.
    if (!isLean()) {
      // leave edit mode before the dialog opens (the trigger is already stripped above);
      // mirrors the bullet-menu door (hideBpop → openDueDateDialog) which runs from display.
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      if (ed) ed.blur();
      openDueDateDialog(nodeId);
      return;
    }
    applyInlineInsertion(nodeId, stood, '{date due: }', 1);   // caret on the value blank
    return;
  }
  if (trigger !== '@' && cmd.id === 'addrow') {
    // The caret may sit on the list itself or on one of its rows; addRowTarget resolves which.
    // P4: never a silent no-op -- say which of the two things is missing, shape or list.
    const here = nodeById(nodeId);
    const target = addRowTarget(here, parentOf(nodeId) || null);
    if (!target) { flashHint('Put the caret in a list of two or more similar points, then try again'); return; }
    openAddRowForm(target.id);   // infers the shape and flashes its own reason when there is none
    return;
  }
  if (trigger !== '@' && cmd.id === 'check') {
    // /check:EXPR sets the constraint inline (skips the dialog); bare /check opens it.
    const expr = (rawArg || '').trim();
    if (expr) {
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo(); setCheckProp(cur, expr); markDirty(); render();
      const verdict = evalCheck(cur, collectVars());   // #1581: the live map; the render may have painted no row
      flashHint(verdict === 'error'
        ? "Check set, but it can't evaluate yet: " + expr
        : 'Check set: ' + expr);
      return;
    }
    openCheckDialog(nodeId);
    return;
  }
  if (trigger !== '@' && cmd.id === 'alias') {
    // /alias:a, b sets the aliases inline (skips the dialog); bare /alias opens it.
    const csv = (rawArg || '').trim();
    if (csv) {
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo(); setAliasProp(cur, csv); markDirty(); render();
      flashHint('Aliases set: ' + aliasesOf(cur).join(', '));
      return;
    }
    openAliasDialog(nodeId);
    return;
  }
  if (trigger !== '@' && cmd.id === 'prop') {
    // LEAN FLOOR: /prop:key=value writes the property inline (no dialog); a BARE /prop writes the
    // fill-in-the-blank stub `{prop : }` with the caret parked on the KEY blank — type key, then the
    // value, and it promotes to a chip on exit (promoteBraceBody's propDecl branch). The full Property
    // editor stays as the higher-verbosity door (the bullet menu / a prop-chip click).
    // Read the payload from `rawArg`, NOT `query`: parseSlashQuery lowercases `query` because
    // it doubles as the strip-length token (pinned: query.length === raw.length) (#1119).
    const ps = parsePropArg(rawArg);
    if (ps) {
      const cur = nodeById(nodeId); if (!cur) return;
      // #1121: a reserved date key routes through its validated writer, exactly as the Properties
      // dialog does. The guard lives HERE and not inside parsePropArg because parsePropSlash is
      // pinned to agree with it, and because the message needs the parsed value to echo it back.
      const route = propWriteRoute(ps.key, ps.val);
      if (route === 'baddate') {
        // Same sentence the /due arm and the {date due:} promote use (#407 P4 parity), so the four
        // date doors cannot drift apart in copy. flashHint reaches #a11y-live on its own.
        flashHint('Not a valid date: ' + ps.val + '. ' + dateFormsHint());
        return;
      }
      pushUndo();
      if (route === 'date') setDateProp(cur, ps.key.trim().toLowerCase(), ps.val);
      else setProp(cur, ps.key, ps.val);
      markDirty(); render();
      // Echo what was STORED, not what was typed: setDateProp resolves a relative date, so
      // "tomorrow" reports back as the date it landed on.
      const stored = (nodeById(nodeId)?.props || []).find(p => p.key.trim().toLowerCase() === ps.key.trim().toLowerCase());
      flashHint(ps.val ? `Set ${ps.key} to ${stored ? stored.val : ps.val}.` : `Cleared ${ps.key}.`);
      if (route === 'prop') maybeNudgeSum(cur, ps.key);   // #519: once, if this numeric prop can now roll up
      return;
    }
    // bare /prop → the promoting inline stub, at the trigger, with the caret on the key blank.
    const stub = '{prop : }';
    applyInlineInsertion(nodeId, stood, stub, ': }'.length);
    return;
  }
  if (trigger !== '@' && cmd.id === 'journal') {
    const arg = (rawArg || '').trim();
    if (arg === 'yesterday') openJournalEntry(formatEpochDays(dueDateToday() - 1));
    else if (arg === 'tomorrow') openJournalEntry(formatEpochDays(dueDateToday() + 1));
    else if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) { const d = parseDueDate(arg); if (d !== null) openJournalEntry(formatEpochDays(d)); else openJournalEntry(); }
    else openJournalEntry();
    return;
  }
  // /variables opens the panel in place (the keyboard door beside the toolbar button
  // and the Ctrl/Cmd+Shift+V chord); the caret stays where it was.
  // G4: /reroll re-rolls every random pill in this point (one undo step, one roll-log group).
  if (trigger !== '@' && cmd.id === 'reroll') {
    const cur = nodeById(nodeId); if (cur) rerollPoint(cur);
    return;
  }
  if (trigger !== '@' && cmd.id === 'variables') {
    openVarPanel();
    return;
  }
  // /builder opens the command browser (the builder's typed door, esp. for Standard/Lean where
  // typing `/` shows the inline menu instead). launchBuilder re-targets the caret at end-of-point,
  // so it writes nothing here — return before the applyBlockCmd fallthrough.
  if (trigger !== '@' && cmd.id === 'builder') {
    launchBuilder();
    return;
  }
  // /units opens the custom-units dialog (also on the File menu as "Custom units"). An action verb —
  // returns before the applyBlockCmd fallthrough, writing nothing.
  if (trigger !== '@' && cmd.id === 'units') {
    openUnitsDialog();
    return;
  }
  // /secret writes a ">! " prefix at the start of the caret's line (a spoiler is a
  // markdown line prefix like ">", not a node type — so it is a text write, not a turn).
  // The caret lands after the prefix so you type the hidden text straight away. #645.
  if (cmd.id === 'secret') {
    const cur = nodeById(nodeId); if (!cur) return;
    const t = cur.text;
    const ls = t.lastIndexOf('\n', Math.max(0, spliceAt - 1)) + 1;  // start of the caret's line
    cur.text = t.slice(0, ls) + '>! ' + t.slice(ls);
    const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (activeEl) {
      activeEl.innerHTML = editModeHTML(cur);
      try { setCaretByOffset(activeEl, ls + 3); } catch(_) {}
    }
    markDirty();
    return;
  }
  // LEAN FLOOR: /note creates (if absent) and focuses the inline note editor below the point — the
  // keyboard door to the note. No dialog.
  if (trigger !== '@' && cmd.id === 'note') {
    // leave the point's text edit first so the note editor takes focus cleanly (openNoteEditor renders)
    const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (ed) ed.blur();
    openNoteEditor(nodeId);
    return;
  }
  if (trigger === '@') insertInlineArtifact(cmd.id, nodeId, content);
  else applyBlockCmd(cmd.id, nodeId, node, content);
  markDirty();
}
