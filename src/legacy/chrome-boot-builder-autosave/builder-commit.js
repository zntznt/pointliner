// ─── builder nested dialog helpers ───────────────────────────────────────────

function builderRestoreTrigger() {
  const rs = dialogSession.form?.trigger;
  if (!rs) return;
  rs.node.text = rs.text;
  rs.content.innerHTML = editModeHTML(rs.node);
  markDirty();
  dialogSession.closeForm();
}

// The text a builder apply must splice, and the offset in ITS coordinate space. (#1396)
//
// The builder TAKES FOCUS, so the row it was opened from has already left edit mode and REFOLDED by
// the time a command applies. editableText(content) would return the pill's RENDERED glyphs
// (display-mode HTML carries no data-token for it to read), and st.offset was measured in the
// unfolded edit-mode space, so splicing the DOM text would write the glyphs back as the point's text
// and prune the pill's record.
//
// node.text is the truth on both sides of that boundary, and foldedOffsetFor the translator. It is the
// IDENTITY while the node is still unfolded, so this is ONE rule for both states.
function builderSpliceText(node) { return node.text; }
// Except inside a link's label, where the trigger to cut really stands: an insert goes after the link, a cut must not.
function builderSpliceOffset(node, offset) { const p = foldedPlace(node, offset); return p.label ? p.at - p.left : p.at; }

function showNestedDialog(cmd, pane) {
  if (!builderState) return;
  const st = builderState;
  const node = nodeById(st.nodeId);
  if (!node || !st.content) return;
  const currentText = builderSpliceText(node);                       // #1396
  const off = builderSpliceOffset(node, st.offset);
  const trigger = { text: currentText, node, content: st.content, offset: off, queryLen: st.query.length };
  const cancel = () => { builderRestoreTrigger(); renderBuilderPane(cmd); const searchEl = ioCard.querySelector('.builder-search'); if (searchEl && searchEl.isConnected) focusOnOpen(searchEl, ioCard); };
  dialogSession.openForm({ pane, cmd, trigger, cancel });
  node.text = stripTriggerRun(currentText, off, st.query.length).text;
  st.content.innerHTML = editModeHTML(node);   // no caret here: setting one would take focus from the window
  markDirty();
  insertInlineArtifact(cmd.id, st.nodeId, st.content, st);
}

function commitBuilderCommand(cmd) {
  // (#1267) A Patterns recipe drops a whole working line/block below (or into an empty current point),
  // never a pill spliced at the caret. Strip any typed trigger run first so an "@budget" search does
  // not survive in the point, then hand off to insertRecipe.
  if (cmd.type === 'pattern' && cmd._recipe) {
    const pst = builderState, pnode = nodeById(pst.nodeId);
    if (pnode && pst.content) {
      pnode.text = stripTriggerRun(builderSpliceText(pnode),        // #1396
        builderSpliceOffset(pnode, pst.offset), pst.query.length).text;
    }
    // insertRecipe focuses the dropped point and selects its first value, so disarm the chrome-return
    // BEFORE closing: closeBuilder schedules it a frame out, where it would put the caret back in the
    // point the builder was opened from and the selection would never land.
    // Same reason closeBuilder disarms it after builderRestoreTrigger.
    chromeReturn = null;
    closeBuilder();
    insertRecipe(cmd._recipe, pst.nodeId);
    return;
  }
  const st = builderState;
  const node = nodeById(st.nodeId);
  if (!node || !st.content) { closeBuilder(); return; }
  // /-commands are fully handled by slashApply, including every `:value` arm, so delegate
  // BEFORE the shared strip, since slashApply strips its own text. Not gated on `slashState`:
  // checkSlash's guided fork nulls it via hideSlashMenu before opening the builder, so the state is
  // synthesized here. That makes Guided and Standard share ONE apply path, which is the P1 point. (#1106)
  if (cmd.trigger === '/') {
    // stripLen is the NODE-text query length: 0 in Guided (only `/` reached the point, the rest
    // was typed into the search box), the real length when the text carries the verb, and a
    // no-op strip for the front door (launchBuilder parks offset at end of text). The parsed
    // value rides in query/rawArg, which is where slashApply's per-verb arms read it.
    const seed = { nodeId: st.nodeId, content: st.content, slashOffset: st.offset,
                   query: st.argQuery || st.query || '', rawArg: st.argRaw || st.rawArg || '',
                   stripLen: (st.query || '').length, tailInsert: st.argTail || '', trigger: '/' };
    closeBuilder();
    if (!slashState) slashState = seed;
    slashState.matches = [cmd]; slashState.activeIdx = 0;
    slashApply(); return;
  }
  // Strip the trigger text from the node (non-dialog commands) — shared strip math.
  // node.text at the folded offset (see builderSpliceText), or a pill on this point is
  // overwritten by its own rendered glyphs. (#1396)
  const currentText = builderSpliceText(node);
  const spliceOff = builderSpliceOffset(node, st.offset);
  node.text = stripTriggerRun(currentText, spliceOff, st.query.length).text;
  st.content.innerHTML = editModeHTML(node);
  try { setCaretByOffset(st.content, spliceOff); } catch (_) {}
  markDirty();
  closeBuilder();
  if (cmd.trigger === '@') {
    insertInlineArtifact(cmd.id, st.nodeId, st.content, st);
  } else if (cmd.trigger === '{' && cmd._brace) {
    // Insert the brace scaffold — fall through to blink in content
    const cur = nodeById(st.nodeId);
    if (cur) {
      cur.text = stripTriggerRun(currentText, spliceOff, st.query.length, cmd._brace.insert).text;
      st.content.innerHTML = editModeHTML(cur);
      try {
        const caret = spliceOff + cmd._brace.sel[0];
        setCaretByOffset(st.content, caret);
        // Select the scaffold's placeholder so the first keystroke replaces it, as the inline { menu
        // does (braceApply).
        if (cmd._brace.sel[1] > cmd._brace.sel[0])
          selectLogicalRange(st.content, spliceOff + cmd._brace.sel[0], spliceOff + cmd._brace.sel[1]);
      } catch (_) {}
      markDirty();
      scheduleReconcile();
    }
  }
}

// The one closeBuilder — shared by openBuilder (via the session + its handlers) and the top-level
// builderFormApply. Restores a stripped trigger if a nested dialog was mid-flight, then tears down. #1024
function closeBuilder(cancelled = false) {
  // builderRestoreTrigger sets its own caret (after the restored trigger run), so disarm the
  // chrome-return or the rAF below would overwrite it a frame later with the pre-open offset.
  if (dialogSession.form) { builderRestoreTrigger(); chromeReturn = null; }
  // A DISMISS hands back what was typed, from inside a form too. Only on cancel: an apply has already
  // spliced its own result in. The search box is the only place these characters ever existed. (#1108)
  if (cancelled) builderReturnTypedText();
  closeBuilderWindow(cancelled);
}

// Put the palette's search text back into the point it was typed from (#1108), and the caret after it.
function builderReturnTypedText() {
  const st = builderState, node = st && nodeById(st.nodeId);
  if (!node || !st.content) return;
  const typed = document.querySelector('.builder-search')?.value || '';
  // The apply path's text and coordinates: the refolded row's DOM would destroy a pill. (#1396)
  const from = builderSpliceOffset(node, st.offset), run = (st.trigger ? 1 : 0) + (typed || st.query).length;
  const before = node.text;
  let entry;
  if (typed) {
    node.text = restoreTypedRun(builderSpliceText(node), from, st.query.length, typed).text;
    entry = recordBuilderHandback(node, before, st.triggerEdit);
    markDirty();
    // The row already blurred. Only enterEdit should expose source if the caret returns.
    repaintNodeContent(node);
  }
  // Last, and as the reopened editor will count it: entering edit redraws the point and drops a caret
  // set here, and it may spell a pill longer than it was typed.
  const at = run ? from + run : st.back == null ? null : builderSpliceOffset(node, st.back);
  const offset = at == null ? null : unfoldedPrefixLen(node, node.text.slice(0, at));
  if (entry) entry.dismissedRun = typed && st.trigger
    ? { document: st.content.caretDocument, id: node.id, offset: offset - run, trigger: st.trigger }
    : null;
  chromeReturn = { id: node.id, offset };
}
