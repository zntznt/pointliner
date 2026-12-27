

// ═══════════════════ DOMAIN: Input & interaction surfaces ═══════════════════
// ─── paste ───────────────────────────────────────────────────────────────────

function handlePaste(e, node, content) {
  e.preventDefault();
  const text = e.clipboardData.getData('text/plain');
  // Pasting INTO A BASE CELL (the grid bubbles paste up to this same listener): the text
  // goes into the cell only — never split into points or grouped into a table block. The
  // cell's own input handler commits it via mtCommit. This keeps outline-only behavior here.
  if (e.target.closest && e.target.closest('.mt-cell')) {
    document.execCommand('insertText', false, text);
    return;
  }
  // #1617: the points Ctrl+C or Ctrl+X put on the clipboard paste as those points, as Ctrl+V from the
  // row does, not as their text (see isHeldClipboardText). Before every text branch below, so a prose
  // point is no exception. A cell above keeps the text: a cell holds one value, never points.
  if (isHeldClipboardText(text, nodeClipboard)) {
    pasteFromNodeClipboard(node.id, 'edit');
    return;
  }
  // #1327: a "copy image" from a web page arrives as text/html leading with an <img>; turn it into an
  // image reference (![](src)) instead of pasting nothing useful. Remote src offers the opt-in after.
  const imgHtml = imgSrcFromHtml(e.clipboardData.getData('text/html'));
  if (imgHtml && safeUrl(imgHtml.src, true)) {
    document.execCommand('insertText', false, `![${imgHtml.alt || 'image'}](${imgHtml.src})`);
    node.text = editableText(content); markDirty();
    maybeOfferWebImageConsent(imgHtml.src);
    return;
  }
  const lines = text.split('\n').map(l => l.replace(/\r$/,''));
  while (lines.length > 1 && !lines[lines.length-1].trim()) lines.pop();
  if (lines.length === 1) {
    // #1327: a single pasted image URL becomes a rendered image reference, not a bare link. isImageUrl is
    // strict (scheme or slash + image extension), so an ordinary word or link is left to the paths below.
    const oneUrl = text.trim();
    if (isImageUrl(oneUrl)) {
      document.execCommand('insertText', false, `![image](${oneUrl})`);
      node.text = editableText(content); markDirty();
      maybeOfferWebImageConsent(oneUrl);
      return;
    }
    // A lone same-document token with a pipe pastes its label slot ready for typing: drop the caret
    // right after the | so the user can type a label immediately. An empty label is a mirror until
    // the user types; a bare token has no caption slot and displays the target's live title.
    // #1584: asked of parseLinkToken, the one-token reader. Same-doc and piped only.
    const tok = parseLinkToken(text);
    const linkOnly = tok && !tok.docId && tok.label !== undefined ? tok : null;
    document.execCommand('insertText', false, text);
    node.text = editableText(content); markDirty();
    if (linkOnly) {
      // caret was left at the end of the inserted token; step back over the label + "]]"
      const afterPipe = getCaretOffset(content) - linkOnly.label.length - 2;
      setCaretByOffset(content, afterPipe);
    }
    return;
  }
  // Para (prose) block: keep all pasted lines inside the same point as line breaks,
  // since Enter = line break (not new point) is the prose-mode contract.
  // execCommand('insertText', '\n') lets Chrome insert <div> blocks rather than
  // text-node \n characters, which editableText can't serialize. Splice into
  // node.text directly and rebuild the edit DOM so the DOM stays clean.
  if (node.type === 'para') {
    const off = getCaretOffset(content);
    const pasted = lines.join('\n');
    node.text = node.text.slice(0, off) + pasted + node.text.slice(off);
    content.innerHTML = editModeHTML(node);
    setCaretByOffset(content, off + pasted.length);
    markDirty();
    return;
  }
  // #1324: a pasted spreadsheet (CSV/TSV) becomes a table of points with property columns — the SAME
  // conversion the Import dialog runs, surfaced at the moment of paste so the feature is discoverable
  // instead of buried in a dialog. The sniff is strict (2+ rows, 2+ rectangular columns, tab beats comma),
  // so prose-with-commas is left to the ordinary point-splitting below; a loud hint + one Undo backs it out.
  const delim = sniffDelimited(text);
  if (delim) {
    const built = tableToPoints(text, delim).points;
    const parent0 = parentOf(node.id) || root;
    if (built.length && parent0) {
      // #1595: leave text-edit first, as insertRecipe does (#1594). The paste arrives while this point
      // is being edited, and render() below commits that live edit before it redraws: exitEdit would read
      // the editor's empty buffer back over the filled point and lose the table's title.
      commitActiveEdit();
      pushUndo();
      const idx0 = parent0.children.findIndex(c => c.id === node.id);
      // an empty point fills IN PLACE (no orphan blank line above), mirroring insertRecipe/#1267
      const curEmpty = node !== root && isEmptyPoint(node, { ignoreStamps: true });   // #1580: the shared predicate (insertRecipe's twin); #1596: a fill looks past the stamps
      let focusId;
      if (curEmpty) {
        const src = built[0];
        node.text = src.text; node.props = src.props || []; node.children = src.children || [];
        if (built.length > 1) parent0.children.splice(idx0 + 1, 0, ...built.slice(1));
        [node, ...built.slice(1)].forEach(promoteLoadedShorthand);
        stampNewPoints([node, ...built.slice(1)]);   // #1614: the table is the reader's, as typed text is
        focusId = node.id;
      } else {
        parent0.children.splice(idx0 < 0 ? parent0.children.length : idx0 + 1, 0, ...built);
        built.forEach(promoteLoadedShorthand);
        stampNewPoints(built);   // #1614
        focusId = built[0].id;
      }
      buildIndex(root, null);
      markDirty(); render();
      const rows = (built[0].children || []).length;
      focusNode(focusId);
      flashHint(`Pasted ${rows} row${rows === 1 ? '' : 's'} as a table with columns. Undo to remove.`);
      return;
    }
  }
  const parsed = parseMLlines(lines);
  const parent = parentOf(node.id);
  if (!parent) { document.execCommand('insertText', false, text); return; }
  // #1614: the text this edit began from. pushUndo() moves the edit's baseline up to the typing so
  // far, and the line below moves it past the pasted first line, both so that one undo takes the
  // whole paste back. By the time the reader leaves the point, its commit sees no change and stamps
  // nothing, so the paste judges the point here against where the edit began, as that commit would.
  const began = content.dataset.prevText ?? '';
  pushUndo(); // flush the in-progress text edit + snapshot the pre-paste tree (undoable as a unit)
  node.text += parsed[0].text; content.textContent = node.text;
  // baseline stays in FOLDED coordinates (UXP-31) — the buffer may hold unfolded {…}
  content.dataset.prevText = foldedTextForSave(node);
  if (editStampVerdict({ text: content.dataset.prevText, prevText: began }).stamp) stampEdit(node);
  const idx = parent.children.findIndex(c => c.id === node.id);
  const newNodes = [];
  function insDeep(item, par) {
    const nn = mkNode(item.text); par.children.push(nn); newNodes.push(nn);
    item.children.forEach(ch => insDeep(ch, nn));
    return nn;
  }
  function ins(items, tp, ai) {
    return items.map((it, i) => {
      const nn = mkNode(it.text); tp.children.splice(ai+1+i, 0, nn); newNodes.push(nn);
      it.children.forEach(ch => insDeep(ch, nn));
      return nn;
    });
  }
  // Only the TOPS: promoteLoadedShorthand walks the whole subtree, so promoting every entry of
  // newNodes would re-walk each nested point once per ancestor.
  const pastedTops = parsed[0].children.map(ch => insDeep(ch, node));
  pastedTops.push(...ins(parsed.slice(1), parent, idx));
  // #1571: a pasted point gets the SAME {…} -> pill promotion that the CSV branch above
  // (built.forEach) and the Patterns door (insertRecipe) already run on the points THEY build.
  // Without it only the last pasted line would go live (focusNode puts that one in edit mode and
  // exitEdit converts on the way out), and guide/cookbook.md's onboarding is "paste the block in".
  // The paste TARGET is not
  // promoted here: it is mid-edit with a live buffer, and exitEdit already converts it.
  pastedTops.forEach(promoteLoadedShorthand);
  stampNewPoints(pastedTops);   // #1614: every pasted line is a point the reader wrote, nested ones too
  buildIndex(root, null);
  markDirty(); render();
  if (newNodes.length) {
    focusNode(newNodes[newNodes.length-1].id);
    flashHint(`Pasted as ${ptsLabel(newNodes.length + 1)}`); // +1: the first line merged into this point
  }
}

// Shared GFM table-block detector (the ONE detector, reused by findFirstTableRange
// and parseMLlines; mirrors mdToHtml's inline detection). Given the
// line index `i`, returns the EXCLUSIVE end line of a table block that begins exactly at
// `i` (header + delimiter + body rows + an optional trailing #+TBLFM: line), or -1 when
// no table starts there. GFM-strict via tableDelimCells, so prose-with-pipes is ignored.
function tableBlockEnd(lines, i) {
  const line = lines[i];
  if (line == null || line.trim() === '' || UL_RE.test(line) || OL_RE.test(line)) return -1;
  if (mtSplitRow(line).length !== tableDelimCells(lines[i + 1])) return -1;
  let j = i + 2;                                                    // header + delimiter
  while (j < lines.length && lines[j].trim() !== '' && lines[j].includes('|')) j++;
  if (j < lines.length && /^[ \t]*#\+TBLFM:/i.test(lines[j])) j++;  // optional recipe
  return j;
}

// The multi-line paste: pasted lines -> a tree of { text, children } points. A GFM table
// block groups into ONE point (tableBlockEnd); list markers and indentation nest; blank
// lines are not points. Pure. handlePaste calls it, so its tests pin the paste that ships (#1584).
function parseMLlines(lines) {
  const result = [];
  const stack = [{ indent:-1, item:{ text:'', children:result } }];
  for (let li = 0; li < lines.length; li++) {
    // A GFM table block groups into ONE atomic point (renders as a static table)
    // instead of one point per row. Same shared detector as everywhere else.
    const tend = tableBlockEnd(lines, li);
    if (tend !== -1) {
      const item = { text: lines.slice(li, tend).join('\n'), children:[] };
      result.push(item);
      stack.length = 1;
      stack.push({ indent:0, item });
      li = tend - 1;
      continue;
    }
    const line = lines[li];
    const listM = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)/);
    if (listM) {
      const indent = listM[1].length, text = listM[3], item = { text, children:[] };
      while (stack.length > 1 && stack[stack.length-1].indent >= indent) stack.pop();
      stack[stack.length-1].item.children.push(item);
      stack.push({ indent, item });
    } else {
      const indentM = line.match(/^(\s*)(.*)/);
      const indent = indentM[1].length, text = indentM[2].trim();
      if (!text) continue;
      const item = { text, children:[] };
      if (indent > 0) {
        while (stack.length > 1 && stack[stack.length-1].indent >= indent) stack.pop();
        stack[stack.length-1].item.children.push(item);
        stack.push({ indent, item });
      } else {
        result.push(item);
        stack.length = 1;
        stack.push({ indent:0, item });
      }
    }
  }
  return result;
}

// ─── keydown ─────────────────────────────────────────────────────────────────

// Close every caret-anchored picker + the brace preview in one call. The menus re-derive
// only on input events and hold offsets into a specific content element, so ANY path that
// moves the caret without an input event (caret keys, same-content clicks) or replaces the
// content DOM out from under them (undo/redo's render()) must tear them down — an open menu
// would keep owning Enter/Tab against stale coordinates or a detached element.
function hideInlineMenus() {
  hideLinkMenu(); hideSlashMenu(); hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview();
}

// The single-column inline picker menus, data-driving their identical ↓/↑/Enter/Tab/Escape
// nav (#450). `open` is a thunk so it reads the live *State let at keydown time. Only one is
// ever open. (The 2D sizePicker is NOT here — it has its own ←/→ + key-swallow block.)
const INLINE_MENU_NAV = [
  { open: () => lpState && isLpMenuOpen(),       move: lpMove,    apply: lpApply,    hide: hideLinkMenu },
  { open: () => slashState && isSlashMenuOpen(), move: slashMove, apply: slashApply, hide: hideSlashMenu },
  { open: () => braceState && (isBraceMenuOpen() || isLean()), move: braceMove, apply: braceApply, hide: hideBraceMenu,   // lean shows a one-line tip, not the DOM menu, so route on state (like the slash menu)
    // F1 = help for the highlighted suggestion — the platform help key, collision-free
    // with typing by construction (every printable char, `?` included, must keep going
    // into the text). The keyboard twin of the mouse-only .bm-help mark (P3, #736).
    help: () => { const it = braceState?.matches[braceState.activeIdx]; openBraceHelp(it?.guide || 'brace-picker'); } },
  { open: () => tagPicker.state && tagPicker.isOpen(), move: d => tagPicker.move(d), apply: () => tagPicker.apply(), hide: () => tagPicker.hide(),   // arrows: the pickers are declared later (TDZ)
    // #913: a tag you type IS the final content (unlike an emoji shortcode you want replaced), so
    // Enter must not silently swap it for the highlighted longer tag and keep the caret on the line
    // (which would merge the next typed line). Enter applies only when you deliberately arrowed (engaged);
    // Tab still completes to the top candidate (the autocomplete convention). Unengaged Enter falls
    // through to "new point" (P1). Same shape as the emoji canApply, but keyed.
    canApply: (key) => key === 'Tab' || !!tagPicker.state?.engaged },
  { open: () => emojiPicker.state && emojiPicker.isOpen(), move: d => emojiPicker.move(d), apply: () => emojiPicker.apply(), hide: () => emojiPicker.hide(),
    // #804 (UXP-196): an UNENGAGED emoji menu (opened by a bare `:` with no
    // filter chars typed and no arrowing) must never steal Enter/Tab — the menu closes and
    // the key falls through to its normal meaning (new point / indent). P1: Enter = new point.
    canApply: () => !!emojiPicker.state?.engaged },
];

function onKeyDown(e, id, content) {
  // IME guard: while composing (CJK/IME), Enter/Tab/Backspace belong to the
  // candidate selection, not the structural editor — let the IME own every key.
  if (e.isComposing || e.keyCode === 229) return;
  const ctrl = e.ctrlKey || e.metaKey;
  // Static-table "Convert to base": keyboard activation of the focused ▦ button, the
  // P3-2 keydown path beside its mousedown handler. (Tab-focus itself rides UXP-14.)
  if ((e.key === 'Enter' || e.key === ' ') && !content.dataset.editing) {
    const promo = e.target.closest?.('.mt-promote');
    if (promo) {
      e.preventDefault(); e.stopPropagation();
      const st = promo.closest('.md-table-static');
      if (st) { const node = nodeById(id); if (node) promoteStaticTable(node, +st.dataset.l0, +st.dataset.l1); }
      return;
    }
  }
  // Pill-pencil keyboard activation (UXP-13/14): Enter/Space on a focused pencil icon
  // dispatches a mousedown that the content's existing pill-handler block already handles —
  // same action as a click, no duplicate logic.
  if (e.key === 'Enter' || e.key === ' ') {
    const pencil = e.target.closest?.('.dice-edit,.mk-edit,.math-edit,.gr-edit,.var-edit,.est-edit,.seq-edit,.query-edit');
    if (pencil) {
      e.preventDefault();
      pencil.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      return;
    }
    // hidden-note indicator: Enter/Space reveals the note (the keyboard twin of its click)
    const nind = e.target.closest?.('.note-ind');
    if (nind) { e.preventDefault(); openNoteEditor(nind.dataset.noteId); return; }
    // #1325: blocked web-image placeholder — Enter/Space opens the consent prompt (keyboard twin of click)
    const wibk = e.target.closest?.('.web-img-blocked');
    if (wibk) { e.preventDefault(); openWebImageConsent(wibk.dataset.webimg); return; }
    // spoiler block: Enter/Space reveals/re-conceals it (the keyboard twin of its click)
    const spoil = e.target.closest?.('.md-spoiler');
    if (spoil && e.target === spoil) { e.preventDefault(); toggleSpoiler(spoil); return; }
    // progress clock: Enter/Space advances it, Shift+Enter steps back (the keyboard twin of its
    // click). Only a MANUAL clock is focusable/actionable; a computed [o /M] is a display value.
    const clk = e.target.closest?.('.clock:not(.clock-computed)');
    if (clk && e.target === clk) {
      e.preventDefault();
      // #1391: a clock has no data-key — advanceClockAt targets it by its ORDINAL among the manual
      // clocks in this point, so that same ordinal is its identity across the repaint. Captured
      // BEFORE the advance, while the old pill is still in the document.
      const ordinal = [...content.querySelectorAll('.clock:not(.clock-computed)')].indexOf(clk);
      advanceClockAt(clk, e.shiftKey ? -1 : 1);
      // Restore focus like the sibling pill branch below (UXP-19): the advance repaints the point
      // and would otherwise drop focus.
      if (ordinal >= 0) refocusAfterRepaint(id, c => c.querySelectorAll('.clock:not(.clock-computed)')[ordinal]);
      return;
    }
    // action pill: Enter/Space applies the mutation (the keyboard twin of its click)
    const apk = e.target.closest?.('.act-pill');
    if (apk && e.target === apk) {
      e.preventDefault();
      // #1391: like the clock, an action pill carries no data-key (its identity is data-act-body,
      // which is arbitrary author text), so it is re-found by ORDINAL among this point's action
      // pills. Captured before the apply, while the old pill is still in the document.
      // Applying replaces the pill, which would drop focus to <body>.
      const ordinal = [...content.querySelectorAll('.act-pill')].indexOf(apk);
      runActionPill(apk);
      if (ordinal >= 0) refocusAfterRepaint(id, c => c.querySelectorAll('.act-pill')[ordinal]);
      return;
    }
    const pchip = e.target.closest?.('.prop-chip');
    if (pchip) { e.preventDefault(); openPropChip(pchip); return; }
    // hashtag chip: Enter/Space applies its filter (the keyboard twin of its click)
    const htag = e.target.closest?.('.hashtag');
    if (htag) { e.preventDefault(); searchHashtag(htag); return; }
    // node link (UXP-53): Enter/Space follows the link — dispatch the mousedown its display-mode
    // handler already processes (zoom same-doc / switch+zoom cross-doc). Beside mousedown.
    const lnk = e.target.closest?.('.node-link');
    if (lnk) { e.preventDefault(); lnk.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return; }
    // footnote ref (UXP-55): Enter/Space reveals + highlights its footnote (hover's keyboard twin)
    const fnref = e.target.closest?.('.fn-ref');
    if (fnref) { e.preventDefault(); activateFnRef(fnref.dataset.key, id); return; }
    // #1470: task checkbox. Space already toggles it natively and the `change` listener writes the
    // model; Enter has no native action on a checkbox, so it would escape to the outline handler and
    // SPLIT THE POINT. Every other inline control here treats Enter and Space alike (P1), so route
    // Enter through the element's own click, which fires the same `change` the Space path uses --
    // one toggle, one write, no second copy of the logic. Space is deliberately NOT handled here:
    // it would toggle twice.
    const tchk = e.target.closest?.('.md-task-check');
    if (tchk && e.key === 'Enter') {
      e.preventDefault();
      const ordinal = tchk.dataset.task;
      tchk.click();
      refocusAfterRepaint(id, c => c.querySelector(`.md-task-check[data-task="${CSS.escape(String(ordinal))}"]`));
      return;
    }
    // #1470: a meter is a focusable DIAGNOSTIC, not a control -- .meter-bad carries tabindex so
    // assistive tech can reach the explanation of why the meter has no value. It has no action, and
    // an unhandled key here would split the point. Swallow it and say the reason, rather than nothing (P4).
    const mtr = e.target.closest?.('.meter');
    if (mtr && e.target === mtr) {
      e.preventDefault();
      announce(mtr.getAttribute('aria-label') || mtr.getAttribute('title') || 'Meter');
      return;
    }
    // UXP-177: TODO state / priority badge — Enter/Space opens the state/priority picker, the
    // keyboard twin of its mousedown (→ showTodoPicker). Guard to the focused badge itself.
    const tbadge = e.target.closest?.('.todo-state,.todo-prio');
    if (tbadge && e.target === tbadge) { e.preventDefault(); tbadge.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return; }
    // Pill-body activation (UXP-19, same dispatch pattern): Enter/Space on a focused
    // pill (tabindex="-1" — programmatic/AT focus, not in the Tab order) re-rolls or
    // opens its editor exactly as a click would, via the content's pill-handler block.
    const pillBody = e.target.closest?.('.dice-roll,.mk-roll,.gr-roll,.math-roll,.var-pill,.seq-pill,.est-pill,.query-pill');
    if (pillBody && e.target === pillBody) {
      e.preventDefault();
      const k = pillBody.dataset.key;
      pillBody.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      // a re-roll repaints the content (innerHTML), destroying the focused pill —
      // restore focus to its re-rendered self so keyboard re-rolls can chain. Only
      // when focus actually fell to body: an opened edit dialog keeps its own focus.
      refocusAfterRepaint(id, c => c.querySelector(`[data-key="${CSS.escape(k)}"]`));
      return;
    }
  }
  // Point-actions menu: the OS-standard "context menu of the focused element" gesture
  // (Shift+F10 or the Menu/ContextMenu key) opens this point's bullet popup with the
  // keyboard and moves focus into it — the keyboard door for every per-point action
  // (zoom, move, copy link, delete, convert…). Escape in the menu returns focus here.
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    const bullet = content.closest('.node-row')?.querySelector('.bullet');
    if (bullet) { e.preventDefault(); showBulletPopup(id, bullet, { keyboard: true }); }
    return;
  }
  // Copy a ready-to-paste link token for this node to the clipboard.
  if ((e.key === 'l' || e.key === 'L') && ctrl && e.shiftKey) { e.preventDefault(); copyNodeLink(id); return; }
  // A caret-move key closes the caret-anchored pickers instead of leaving them open on
  // stale offsets: the menus re-derive only on input events, and Left/Right/Home/End fire
  // none — an open menu would keep owning Enter/Tab at coordinates the caret has left,
  // eating the newline and teleporting the caret back on apply. Hide (cheap no-ops when
  // closed) and let the key fall through to its normal caret movement.
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
    hideInlineMenus();
  }
  // #945: Shift+Enter in the [[ link picker inserts the MIRROR/embed form ([[#id|]]) instead of a
  // title reference — the discoverable keyboard door to transclusion. Handled before the generic
  // sweep because that sweep calls apply() with no key info; a plain Enter still title-references.
  if (lpState && isLpMenuOpen() && e.key === 'Enter' && e.shiftKey) { e.preventDefault(); lpApply(true); return; }
  // The single-column inline picker menus (link / slash / brace / tag / emoji) all navigate
  // identically: ↓/↑ move, Enter/Tab apply, Escape hide (#450). Only one is ever open, so a
  // table-driven sweep serves all five. The sizePicker below is NOT in the set
  // — it's a 2D grid (←/→ too) that also swallows every other key while it owns the popup.
  for (const m of INLINE_MENU_NAV) {
    if (!m.open()) continue;
    if (e.key==='ArrowDown')            { e.preventDefault(); m.move(1);  return; }
    if (e.key==='ArrowUp')              { e.preventDefault(); m.move(-1); return; }
    if (e.key==='Enter'||e.key==='Tab') {
      // #804/#913: a menu may decline the apply for THIS key — it closes and the key falls
      // through to its structural meaning (Enter = new point, Tab = indent) instead of being
      // swallowed. canApply receives the key so a menu can accept Tab (autocomplete "complete")
      // while declining an unengaged Enter (the tag picker: don't swap the typed tag on Enter).
      if (m.canApply && !m.canApply(e.key)) { m.hide(); break; }
      e.preventDefault(); m.apply();  return;
    }
    if (e.key==='Escape')               { e.preventDefault(); m.hide();   return; }
    if (e.key==='F1' && m.help)         { e.preventDefault(); m.help();   return; }   // help for the highlighted row (preventDefault beats the browser's own F1)
    break;   // this menu owns the popup; unhandled keys fall through
  }
  if (isSizePickerOpen()) {
    if (e.key==='ArrowRight') { e.preventDefault(); sizePickerMove(0, 1); return; }
    if (e.key==='ArrowLeft')  { e.preventDefault(); sizePickerMove(0,-1); return; }
    if (e.key==='ArrowDown')  { e.preventDefault(); sizePickerMove(1, 0); return; }
    if (e.key==='ArrowUp')    { e.preventDefault(); sizePickerMove(-1,0); return; }
    if (e.key==='Enter'||e.key==='Tab') { e.preventDefault(); sizePickerConfirm(); return; }
    if (e.key==='Escape')     { e.preventDefault(); closeSizePicker(); return; }
    e.preventDefault(); return; // swallow other keys while the picker owns the popup
  }
  // Inline keyboard chords (keyboard-a11y, P3): edit-mode shortcuts for link navigation,
  // task toggling, and to-do state/priority cycling — added alongside mousedown handlers,
  // never replacing them (caret invariant). All guarded by Ctrl/⌘+Shift to avoid colliding
  // with plain-text editing; no Alt+letter (Mac-unsafe).
  if (ctrl && e.shiftKey) {
    const node = nodeById(id);
    if (node) {
      // Follow link under caret (Ctrl/⌘ + Shift + Enter)
      if (e.key === 'Enter') {
        const text = editableText(content);
        const off  = getCaretOffset(content);
        const tk   = tokenUnderCaret(text, off);
        if (tk) {
          e.preventDefault();
          followLinkTarget(tk.docId, tk.nodeId);                // zoom / switch+zoom, or flash if broken (P4)
        }
        return; // Ctrl+Shift+Enter is consumed here; no fallthrough to zoom
      }
      // Add or tick a to-do on the current line (Ctrl/⌘ + Shift + X). taskShortcutAt owns the
      // decision, the same core the cursor-state path uses, so the two agree (#1471).
      if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        const text  = editableText(content);
        const off   = getCaretOffset(content);
        const r = taskShortcutAt(text, off);
        if (r && r.text !== text) {
          node.text = r.text;
          // #1471: markDirty, but deliberately NOT pushUndo. The mutation bypasses the `input`
          // listener, so nothing bumps _varsVer and any cross-point cache consulted before blur
          // serves stale data. Undo, on the other hand, is already covered by the edit SESSION
          // snapshot: measured, one Ctrl+Z reverts this without help, and adding a snapshot here
          // buys a second Ctrl+Z that visibly does nothing.
          markDirty();
          content.innerHTML = editModeHTML(node);
          setCaretByOffset(content, Math.min(off + r.delta, r.text.length));
        }
        if (r) announce(taskShortcutSay(r.action, MOD));   // P4: every outcome speaks, including the refusals
        return;
      }
      // Cycle to-do state forward (Ctrl/⌘ + Shift + S)
      if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        const text    = editableText(content);
        const off     = getCaretOffset(content);
        const newText = cycleTodoState(text, 1);
        if (newText !== text) {
          node.text = newText;
          markDirty();                   // #1471: see the task shortcut above (invalidate, don't snapshot)
          content.innerHTML = editModeHTML(node);
          setCaretByOffset(content, Math.min(off, newText.length));
          announce(parseTodo(newText).keyword || 'state cleared');
        }
        return;
      }
      // Cycle to-do priority forward (Ctrl/⌘ + Shift + P)
      if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        const text    = editableText(content);
        const off     = getCaretOffset(content);
        const newText = cycleTodoPriority(text, 1);
        if (newText !== text) {
          node.text = newText;
          markDirty();                   // #1471: see the task shortcut above
          content.innerHTML = editModeHTML(node);
          setCaretByOffset(content, Math.min(off, newText.length));
          const prio = parseTodo(newText).priority;
          announce(prio ? `Priority ${prio}` : 'priority cleared');
        } else {
          // #1471: a priority hangs off a keyword, so a plain point has nothing to carry one. That
          // is a fine answer; being silent about it is not (P4). Name the key that fixes it.
          announce(`A priority needs a state. Press ${MOD}+Shift+S first.`);
        }
        return;
      }
    }
  }
  // Paragraph is the sanctioned prose-mode exception (P1-1): Enter = line break, Shift+Enter = new point.
  const isPara = nodeById(id)?.type === 'para';
  let chip;
  if (e.key==='Enter' && e.shiftKey && !ctrl) { e.preventDefault(); isPara ? insertSiblingAfter(id) : insertLineBreak(content); }
  else if (e.key==='Enter' && !ctrl) { e.preventDefault(); isPara ? insertLineBreak(content) : insertSiblingAfter(id); }
  else if (e.key==='Enter' && ctrl) { e.preventDefault(); if (isPara) { content.blur(); toggleFold(id); } else zoomInto(id); }
  else if (e.key==='Tab' && !e.shiftKey) { e.preventDefault(); indentNode(id); }
  else if (e.key==='Tab' && e.shiftKey)  { e.preventDefault(); outdentNode(id); }
  // #1935: Backspace/Delete against an atomic pill selects it first; the next press deletes the selection.
  else if ((e.key==='Backspace' || e.key==='Delete') && content.dataset.editing && (chip = pillChipBeside(content, e.key==='Backspace'))) {
    e.preventDefault();
    const r = document.createRange(); r.selectNode(chip);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    announce(`Pill selected. Press ${e.key} again to delete it.`);
  }
  else if (e.key==='Backspace') {
    const node = nodeById(id);
    if (node && content.textContent==='' && node.children.length===0) { e.preventDefault(); deleteNode(id); }
    else if (node && node.type !== 'base') {
      // UXP-68: Backspace at the very start of a non-empty point merges it up into the
      // previous visible point (peer-standard; the inverse of the UXP-60 Enter-split).
      const sel = window.getSelection();
      if (content.dataset.editing && sel && sel.isCollapsed && getCaretOffset(content) === 0 && mergeUpInto(id)) e.preventDefault();
    }
  }
  else if (e.key==='ArrowUp'   && e.altKey)  { e.preventDefault(); moveNode(id,-1); }
  else if (e.key==='ArrowDown' && e.altKey)  { e.preventDefault(); moveNode(id, 1); }
  // Collapse/expand on Ctrl/⌘+. / , (UXP-5) — frees Ctrl+Arrow for the native
  // caret-to-document-edge.
  else if (e.key==='.' && ctrl && !e.shiftKey) { e.preventDefault(); setCollapsed(id,true); }   // +Shift is the verbosity dial (forward)
  else if (e.key===',' && ctrl && !e.shiftKey) { e.preventDefault(); setCollapsed(id,false); }   // +Shift is the verbosity dial (reverse)
  // ⌘/Ctrl+B / I / U → wrap the selection (the standard editor chords). preventDefault always
  // (so the browser's native ⌘B never inserts a rogue <b> into the contenteditable); applyInlineFormat
  // is a safe no-op on a collapsed selection, so a bare ⌘B just does nothing rather than misbehaving.
  else if (ctrl && !e.shiftKey && !e.altKey && FORMAT_SHORTCUTS[e.key?.toLowerCase()]) {
    e.preventDefault(); applyInlineFormat(FORMAT_SHORTCUTS[e.key.toLowerCase()]);
  }
  else if (e.key==='ArrowUp'   && !e.altKey && !ctrl && !e.shiftKey) {
    if (isAtFirstLine(content)) { e.preventDefault(); navigateToPrev(id); }
  }
  else if (e.key==='ArrowDown' && !e.altKey && !ctrl && !e.shiftKey) {
    if (isAtLastLine(content)) { e.preventDefault(); navigateToNext(id); }
  }
  else if (e.key==='Escape') {
    e.preventDefault();
    if (focusedId) {
      // One Esc = one rung (§3, #406): zoomOut's re-render would kill the active
      // edit too, so a single press would consume both the zoom rung AND the blur rung. Carry
      // the edit across the re-render (same offset space: the restore re-enters edit, so
      // both sides are unfolded); the NEXT Esc blurs.
      const off = getCaretOffset(content);
      zoomOut();
      resumeAtOffset(id, off);
    } else {
      content.blur();
      // #1490: blur is the rung, but alone it leaves nothing behind (no painted cursor, nothing
      // announced), so the state reads as "focus fell off the document" to sighted and AT users
      // alike. The model never lost the point (selFocusId is still this one); this makes that
      // visible and audible. After the frame, because the blur handler's exitEdit re-renders.
      requestAnimationFrame(() => { if (activeContentId == null && selectedIds.size === 0) moveRowCursor(id); });
    }
  }
}

// ─── multi-select ─────────────────────────────────────────────────────────────

function clearSelection() {
  // #1465: focus in the bar we are about to hide goes back to the outline, or Escape strands it on <body>.
  const bar = document.getElementById('node-sel-bar');
  const wasInBar = bar && bar.contains(document.activeElement);
  const back = selFocusId || selAnchorId || activeContentId;
  dropSelection();
  if (wasInBar && back && nodeById(back)) focusNode(back);
}
// For a press in the outline: the hand-back redraws the rows and drops it.
function dropSelection(at = null) {   // at: the row the cursor stays on, when nothing is being opened
  selectedIds.clear();
  selAnchorId = at;
  selFocusId  = at;
  updateSelVisuals();
  updateNodeSelBar();
}

// ── #1490: the row cursor, said out loud and reachable ───────────────────────
// Escape out of an edit lands on <body> by design — the ladder's last rung IS "blur", and focus
// cannot go to the point instead, because `.node-content`'s focus listener enters edit, so landing
// there would undo the Escape. The row cursor is the state you are actually left in (the arrows move
// it; activeElement never changes), so it is announced and painted at once, and Enter leads back IN.
//
// Pure: what the cursor says. Position matters here more than anywhere else in the app, because
// there is no focused element for a screen reader to fall back on.
function rowCursorSay(title, i, total) {
  const name = String(title == null ? '' : title).trim() || '(empty point)';
  return Number.isFinite(i) && Number.isFinite(total) && total > 0 ? `${name}, ${i + 1} of ${total}` : name;
}

// A pill token, the only text that reads variables when flattened (flattenArtifacts).
const PILL_TOKEN_SNIFF = /\[\[(?:dice|markov|math|var|grammar|seq|est|query):/i;
// #1818/#1822: the words a row is known by, to the row cursor AND to the tree. A base's text is its
// Markdown table source, so it reads as a summary built from the model instead of pipe soup; a
// divider's text is a rule, so it says what it is before its label. Every other point is its
// display text. Pure.
function rowSpokenName(node) {
  if (!node) return '';
  if (node.type === 'base') {
    if (node.qbase) return node.qbase.scope === 'siblings' ? 'Table view' : 'Query base';
    const t = parseTable(node.text);
    if (!t) return 'Base';
    const cols = t.rows[0].length, rows = t.rows.length - 1 - (mtHasFooter(extractTblfm(node.text)) ? 1 : 0);
    return `Base, ${cols} column${cols === 1 ? '' : 's'}, ${rows} row${rows === 1 ? '' : 's'}`;
  }
  // Only a pill token reads variables; a link or a brace does not, and this runs for every built row, so a
  // plain outline must not pay for the document's variable map (the lazy render context).
  const shown = displayText(node, PILL_TOKEN_SNIFF.test(node.text || '') ? {} : { varMap: EMPTY_VARMAP });
  if (node.type === 'divider') return shown ? `Divider, ${shown}` : 'Divider';   // a section label is kept
  return shown;
}

// #1824: the row cursor's home. Focus parks on the tree (#vlist, which carries the cursor row as its
// aria-activedescendant) so screen readers switch to focus mode and pass the arrows through; <body>
// stays home too, because any re-render replaces #vlist and drops its focus there. Pure.
function isRowCursorHome(a, body) {
  return !a || a === body || a.id === 'vlist';
}

// #1823: a pill is an activatable atom (Enter/Space, plus its mousedown door), so it is a button to
// assistive tech; ARIA prohibits naming a generic, which is all a bare <span aria-label> maps to. A
// pill with no tabindex (the missing-data state) does nothing, so it is a labelled image. Pure.
function pillWithRole(html) {
  const s = String(html == null ? '' : html);
  if (!/^<\w+/.test(s) || /^<\w+[^>]*\srole="/.test(s)) return s;
  const role = /^<\w+[^>]*\stabindex="-1"/.test(s) ? 'button' : 'img';
  return s.replace(/^<(\w+)/, `<$1 role="${role}"`);
}

// Put the row cursor on a point and say so. One writer, so the arrows, the Escape rung and any
// later caller cannot drift on what the cursor does or how it reads.
function moveRowCursor(id, opts) {
  if (id == null) return false;
  selectedIds.clear();
  selAnchorId = id;
  selFocusId  = id;
  ensureRowVisible(id);
  updateSelVisuals();
  updateNodeSelBar();
  // #1824: park focus on the tree, never over a field or dialog that holds it.
  if (vlist && isRowCursorHome(document.activeElement, document.body)) vlist.focus({ preventScroll: true });
  if (opts && opts.silent) return true;
  const i = typeof flatIndex !== 'undefined' ? flatIndex.get(id) : null;
  announce(rowCursorSay(rowSpokenName(nodeById(id)), i, flatRows.length));
  return true;
}

document.addEventListener('pointerdown', () => document.body.classList.add('pointer-nav'), true);   // the row cursor is a keyboard cursor
document.addEventListener('keydown', () => document.body.classList.remove('pointer-nav'), true);
function updateSelVisuals() {
  if (!vlist) return;
  const showCursor = selectedIds.size === 0 && activeContentId == null;
  let active = null;
  vlist.querySelectorAll('.node[data-id]').forEach(el => {
    const sel = selectedIds.has(el.dataset.id);
    el.classList.toggle('node-selected', sel);
    el.setAttribute('aria-selected', sel ? 'true' : 'false'); // treeitem state (UXP-19)
    const cur = showCursor && el.dataset.id === selFocusId;
    el.classList.toggle('node-cursor', cur);
    if (cur) active = el.id;
  });
  // #1824: the painted cursor row is the tree's active descendant, what AT reads when #vlist has focus.
  if (active) vlist.setAttribute('aria-activedescendant', active); else vlist.removeAttribute('aria-activedescendant');
}

let _nsbSaid = 0;   // #1465: last announced selection size, so re-renders do not re-announce
function updateNodeSelBar() {
  const bar = document.getElementById('node-sel-bar');
  if (selectedIds.size === 0) { bar.classList.remove('on'); _nsbSaid = 0; return; }
  const wasOff = !bar.classList.contains('on');
  bar.classList.add('on');
  document.getElementById('nsb-count').textContent = `${selectedIds.size} selected`;
  // #1465: say the selection out loud, or a screen-reader user gets a toolbar and no word it exists.
  // Announce the count, and only when it CHANGES: updateNodeSelBar also runs on plain re-renders.
  if (selectedIds.size !== _nsbSaid) {
    _nsbSaid = selectedIds.size;
    announce(`${selectedIds.size} points selected`);
  }
  // #1465: the bar's keyboard door. Tab cannot be it -- Tab is depth in this
  // app's grammar ("plain = text, Tab = depth"), and it correctly indents the selection instead. The
  // app's own answer for a surface that appears is the one the graph, the timeline and (since #1464)
  // the agenda use: move focus into it. Measured: focus is on <body> when the bar
  // appears, so nothing is taken from anywhere real; Shift+arrows still extend the selection from
  // inside the bar; and Escape still clears it. Claim focus ONLY when it is homeless, so a mouse
  // drag or a caret still in the outline is never yanked mid-gesture.
  if (wasOff && isRowCursorHome(document.activeElement, document.body)) {
    requestAnimationFrame(() => {
      if (!bar.classList.contains('on')) return;
      if (!isRowCursorHome(document.activeElement, document.body)) return;
      bar.querySelector('button')?.focus();
    });
  }
}

// #1465: ←/→ rove the bar's buttons, the "one stop for the group, arrows inside it" convention this
// app already applies to the graph, the timeline, the calendar grid and the table grid (UXP-240).
// Plain arrows have no other meaning here. Shift+arrows are
// deliberately NOT touched: they still extend the selection, which is what Shift means everywhere.
document.getElementById('node-sel-bar').addEventListener('keydown', e => {
  if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
  const btns = [...document.querySelectorAll('#node-sel-bar button')].filter(x => x.offsetParent !== null);
  if (!btns.length) return;
  const at = btns.indexOf(document.activeElement);
  if (at < 0) return;
  const to = roveIndex(e.key, at, btns.length);   // shared core: takes the key, clamps at the ends
  if (to === null) return;
  e.preventDefault(); e.stopPropagation();
  btns[to].focus();
});

// Cmd/Ctrl-click: add or remove ONE point, the file-manager toggle. Sets the new anchor, so a
// following Shift-click ranges from here. Removing the last point clears the selection.
function toggleSelect(id) {
  if (selectedIds.has(id)) {
    selectedIds.delete(id);
    if (selAnchorId === id) selAnchorId = selectedIds.size ? [...selectedIds][selectedIds.size - 1] : null;
    if (selectedIds.size === 0) { clearSelection(); return; }
  } else {
    selectedIds.add(id);
    selAnchorId = id;
  }
  updateSelVisuals();
  updateNodeSelBar();
}

function rangeSelectTo(id) {
  if (!selAnchorId) { selectedIds.add(id); selAnchorId = id; updateSelVisuals(); updateNodeSelBar(); return; }
  const ai = flatIndex.get(selAnchorId) ?? -1;
  const bi = flatIndex.get(id) ?? -1;
  if (ai === -1 || bi === -1) { selectedIds.add(id); selAnchorId = id; updateSelVisuals(); updateNodeSelBar(); return; }
  selectedIds.clear();
  const lo = Math.min(ai, bi), hi = Math.max(ai, bi);
  for (let i = lo; i <= hi; i++) selectedIds.add(flatRows[i].node.id);
  updateSelVisuals();
  updateNodeSelBar();
}

// #1522: which remembered id the arrows act from, or null when neither is still on screen. A STALE
// id is not a nullish one: after `adoptDoc`, `selFocusId`/`selAnchorId` can point into the DISCARDED
// document, so a bare `??` chain never reaches its fallback and the arrows do nothing while the page
// scrolls. `live` is the membership test. Pure.
function rowCursorAnchorId(focusId, anchorId, live) {
  const ok = id => id != null && !!live(id);
  return ok(focusId) ? focusId : ok(anchorId) ? anchorId : null;
}
// Pure: where the cursor LANDS when the arrows fire with no live cursor in this document -- the near
// end for the direction, rather than a step away from a row it was never on.
function rowCursorEntryIndex(dir, count) {
  if (!Number.isInteger(count) || count <= 0) return null;
  return dir > 0 ? 0 : count - 1;
}

function flatRowStep(id, dir, rows, idx) {
  rows = rows != null ? rows : flatRows;
  idx  = idx  != null ? idx  : flatIndex;
  const i = idx.get(id);
  if (i == null) return null;
  const ni = i + dir;
  if (ni < 0 || ni >= rows.length) return null;
  return rows[ni].node.id;
}

function getTopLevelSelected() {
  return flatRows
    .filter(r => selectedIds.has(r.node.id))
    .filter(r => {
      let p = parentOf(r.node.id);
      while (p && p !== root) {
        if (selectedIds.has(p.id)) return false;
        p = parentOf(p.id);
      }
      return true;
    })
    .map(r => r.node);
}

// An internal [[#id|...]] link (a mirror/embed, or a same-doc jump) points at a node id, which the clone
// regenerates. Without remapping, a STAMPED subtree (a starter, a captured template, a pasted copy) has
// its internal embeds dangle to plain text, because they still name the SOURCE's ids. So the public clone
// records an old->new id map and rewrites same-doc links whose target was INSIDE the cloned subtree; a
// cross-doc link ([[doc#id]]) or a link OUT of the subtree is left untouched (it still points where it
// did). WLINK_RE is the same matcher render/index use, so the rewrite and the resolver agree.
function deepCloneNodeNewIds(node) {
  const idMap = new Map();
  const clone = _cloneNodeNewIds(node, idMap);
  remapClonedLinks(clone, idMap);
  return clone;
}
function remapClonedLinks(node, idMap) {
  const remap = s => s.replace(WLINK_RE, (m, docId, id, label) =>
    (!docId && idMap.has(id)) ? `[[#${idMap.get(id)}${label !== undefined ? '|' + label : ''}]]` : m);
  if (node.text) node.text = remap(node.text);
  if (node.note) node.note = remap(node.note);   // #1846: a link in the note or a property value is the same link
  for (const p of (node.props || [])) if (typeof p.val === 'string') p.val = remap(p.val);
  for (const c of (node.children || [])) remapClonedLinks(c, idMap);
}
function _cloneNodeNewIds(node, idMap) {
  const newId = uid();
  idMap.set(node.id, newId);
  // #1580: `_provisional` marks the one point render minted for an empty view, which is what lets
  // dropProvisionalChild remove it with no undo step. A copy is a point the reader made, so it
  // never inherits the mark.
  const { _provisional, ...own } = node;
  const clone = {
    ...own,
    id: newId,
    // deep-copy per-node data so the clone doesn't share mutable arrays. Footnotes are doc-level,
    // but a clone still carries any LEGACY per-node footnotes so the import path
    // (appendOpmlSubtrees -> migrateFootnotesToStore) can lift them into the live store; a live
    // store-based node has an empty array here, so this is a harmless copy for stamping.
    footnotes: (node.footnotes || []).map(f => ({ ...f })),
    dice: (node.dice || []).map(d => ({ ...d, parts: (d.parts || []).map(p => ({ ...p, rolls: p.rolls ? [...p.rolls] : undefined })) })),
    markov: (node.markov || []).map(m => ({ ...m, path: [...(m.path || [])] })),
    math:      (node.math      || []).map(m => ({ ...m })),
    vars:      (node.vars      || []).map(v => ({ ...v })),
    grammar:   (node.grammar   || []).map(g => ({ ...g,
      // #518: {...g} is shallow, so a deck's `items`/`bag` (and a named grammar's rules/steps/parts)
      // would alias the source by reference, and drawing from a STAMPED deck would splice the source's bag,
      // corrupting a template's / pack's stored deck. Deep-copy the record's nested arrays too.
      ...(g.items ? { items: [...g.items] } : {}),
      ...(g.bag   ? { bag:   [...g.bag] }   : {}),
      ...(g.rules ? { rules: g.rules.map(r => Array.isArray(r) ? [...r] : r) } : {}),
      ...(g.steps ? { steps: g.steps.map(s => ({ ...s })) } : {}),
      ...(g.parts ? { parts: [...g.parts] } : {}),
    })),
    seq:       (node.seq       || []).map(s => ({ ...s, states: [...(s.states || [])] })),
    props:     (node.props     || []).map(p => ({ ...p })),
    est:       (node.est       || []).map(e => ({ ...e })),   // #583: copied, or a
    query:     (node.query     || []).map(q => ({ ...q })),   // stamped estimate/query would share the source's sidecar
    // #518: the interactive-base config (colW/colRole/view/qbase) would otherwise ride the
    // {...node} spread by REFERENCE, so a stamped base would alias the source's columns/view, and
    // editing one copy would mutate the template's / pack's stored base. Deep-copy
    // them when present. qbase.cols is a nested array, so it needs its own copy.
    ...(node.colW    ? { colW:    [...node.colW] }    : {}),
    ...(node.colRole ? { colRole: [...node.colRole] } : {}),
    ...(node.colFmt  ? { colFmt:  node.colFmt.map(f => f ? { ...f } : f) } : {}), // ε: deep-copy per-column format records too
    ...(node.view    ? { view:    { ...node.view } }  : {}),
    ...(node.qbase   ? { qbase:   { ...node.qbase, ...(node.qbase.cols ? { cols: node.qbase.cols.map(c => ({ ...c })) } : {}) } } : {}),
    children: (node.children   || []).map(c => _cloneNodeNewIds(c, idMap)),
  };
  rekeyPills(clone);
  return clone;
}

// Plain-text clipboard form: preserve editable source where a pill can round-trip, but never leak an
// opaque sidecar key for an atomic pill. Those pills have no lossless source shorthand, so expose
// the value they currently show instead. This text is also held in nodeClipboard for #1617 matching.
function clipboardTextForNode(node) {
  const source = unfoldTokensIn(node.text, node);
  return source.replace(artifactTokenRe(), (full, type, key) => {
    const shown = frozenTokenText(type, key, node, varMapAt(node), root, node.type === 'para');
    return shown === '' ? full : shown;
  });
}

function serializeNodesToText(nodes) {
  function lines(n, depth) {
    const r = ['  '.repeat(depth) + '- ' + clipboardTextForNode(n)];
    for (const c of n.children) r.push(...lines(c, depth + 1));
    return r;
  }
  return nodes.flatMap(n => lines(n, 0)).join('\n');
}

// #1617: Ctrl+C or Ctrl+X on a selection holds the points AND writes their text to the system
// clipboard, and Ctrl+C hands the caret back to a point. So the very next Ctrl+V is usually a paste
// INTO a point, which arrives as that text, and handlePaste would split it into new points and lose
// every pill, note and property. A paste that carries exactly the text the copy wrote is those
// points, so it pastes them, as Ctrl+V from the row does (P1). Anything else is text: the reader
// copied something in between, in another app or from a point, and that is what they paste.

// #1617: the one form two copies of the clipboard text are compared in. Pure. An OS clipboard may
// hand it back with \r\n line ends or a trailing newline added or dropped, and nothing else.
function clipboardTextKey(s) {
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
}
// #1617: is this pasted text the points the in-app clipboard holds? `held` is nodeClipboard. Pure.
function isHeldClipboardText(text, held) {
  if (!held || !Array.isArray(held.nodes) || !held.nodes.length || typeof held.text !== 'string') return false;
  const want = clipboardTextKey(held.text);
  return want !== '' && clipboardTextKey(text) === want;
}
// #1617: where a paste of the held points goes, as a splice on the list `kids`, asked from the point
// at index `at` in it. Pure. `from` is the door:
//   'row'   - Ctrl+V from the row cursor or a selection: the copies follow the point.
//   'edit'  - Ctrl+V in a point being edited. A point that holds something keeps it, and the copies
//             follow it, as from the row. An empty one is filled in place, by the rule every fill
//             door uses (isEmptyPoint with ignoreStamps, #1580/#1596), so a point with only a note
//             is never replaced.
//   'title' - Ctrl+V in the zoom title. The zoomed point is the page, so the copies open its list,
//             right under the title, and fill the one empty point a fresh page holds.
function heldPastePlan(kids, at, from) {
  if (!Array.isArray(kids)) return null;
  if (from === 'title') return { index: 0, remove: kids.length === 1 && isEmptyPoint(kids[0], { ignoreStamps: true }) ? 1 : 0 };
  if (!Number.isInteger(at) || at < 0 || at >= kids.length) return null;
  if (from === 'edit' && isEmptyPoint(kids[at], { ignoreStamps: true })) return { index: at, remove: 1 };
  return { index: at + 1, remove: 0 };
}
// #1617: the <input> types a reader types text into (takesTypedText).
const TYPED_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);
// #1617: does the focused element take typed text? Pure over the element's shape. Ctrl+C, Ctrl+X and
// Ctrl+V on the document act on POINTS, and without this would claim the keys in every field that
// does not stop them itself (the search boxes, a dialog's key field, a base cell, the zoom title).
// A field that takes text owns those keys for its text.
function takesTypedText(el) {
  if (!el) return false;
  if (el.isContentEditable === true) return true;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  return tag === 'INPUT' && TYPED_INPUT_TYPES.has(String(el.type || 'text').toLowerCase());
}

function copySelection() {
  if (selectedIds.size === 0) return;
  const tops = getTopLevelSelected();
  if (!tops.length) return;
  const text = serializeNodesToText(tops);
  nodeClipboard = { nodes: tops.map(n => structuredClone(n)), text, footnotes: root.footnotes };   // #1617: the text, so a paste can tell it is these points; #1787: the store the markers point at
  const count = tops.reduce((n, t) => n + countPoints(t), 0);
  // #1585: "Copied N points" only once the system clipboard has them. On a refused write the
  // points are still held for an in-app paste, and the failure says so.
  copyTextToClipboard(text, `Copied ${ptsLabel(count)}`, clipboardFailMessage('copy', count, MOD));
  clearSelection();
}

// #1585: Ctrl+X is copy, then remove (P1: the guide and the shortcut list pair "copy / cut"), so it
// writes the system clipboard exactly as copy does. The
// points can never be lost to a refused write: they are held for an in-app paste BEFORE anything is
// removed, the removal is one undo step, and a refused write says both of those out loud.
function cutSelection() {
  if (selectedIds.size === 0) return;
  const tops = getTopLevelSelected();
  if (!tops.length) return;
  const text = serializeNodesToText(tops);
  nodeClipboard = { nodes: tops.map(n => structuredClone(n)), text, footnotes: root.footnotes };   // #1617, #1787: as copySelection
  const count = tops.reduce((n, t) => n + countPoints(t), 0);
  const wrote = writeClipboard(text);                         // started inside the gesture
  deleteSelected('Cut');                                      // says "Cut N points. ⌘+Z to undo"
  wrote.then(ok => { if (!ok) flashError(clipboardFailMessage('cut', count, MOD)); });
}

// Export the selected points (top-level only, so a selected child isn't duplicated under
// its selected parent) to a .md file. Same freeze-pills snapshot as the full-document export.
function exportSelectionToMarkdown() {
  if (selectedIds.size === 0) return;
  const tops = getTopLevelSelected();
  if (!tops.length) return;
  exportNodesToMarkdown(tops);
  clearSelection();
}

function deleteSelected(verb = 'Deleted') {  // verb: 'Cut' on the Ctrl+X path (UXP-12)
  if (selectedIds.size === 0) return;
  pushUndo();
  const toDelete = [...flatRows]
    .filter(r => selectedIds.has(r.node.id))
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
  if (selectedIds.size === 0) return;
  pushUndo();
  const toIndent = flatRows.filter(r => selectedIds.has(r.node.id)).map(r => r.node.id);
  let moved = 0;
  for (const id of toIndent) {
    const parent = parentOf(id);
    if (!parent) continue;
    const idx = parent.children.findIndex(c => c.id === id);
    if (idx <= 0) continue;
    const np = parent.children[idx - 1];
    if (selectedIds.has(np.id)) continue; // prev is also being indented — skip to avoid double-move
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
  if (selectedIds.size === 0) return;
  pushUndo();
  const toOutdent = flatRows.filter(r => selectedIds.has(r.node.id)).map(r => r.node.id).reverse();
  let moved = 0;
  for (const id of toOutdent) {
    const parent = parentOf(id);
    if (!parent || parent === root) continue;
    if (focusedId && parent.id === focusedId) continue;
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

// ─── selection toolbar ───────────────────────────────────────────────────────

const selTb = document.getElementById('sel-tb');
selTb.addEventListener('mousedown', e => e.preventDefault());

function buildSelTb() {
  selTb.innerHTML = '';
  FORMAT_CMDS.forEach((cmd, i) => {
    if (i === 4) { const sep = document.createElement('div'); sep.className = 'cmd-sep'; selTb.appendChild(sep); }
    const ic = document.createElement('div');
    ic.className = 'cmd-icon';
    ic.setAttribute('role', 'button');
    ic.setAttribute('tabindex', '-1');
    ic.setAttribute('aria-label', cmd.label);
    setIcon(ic, { fa:cmd.fa, fb:cmd.icon });
    ic.title = cmd.label;
    ic.addEventListener('mousedown', e => { e.preventDefault(); applyInlineFormat(cmd.id); });
    selTb.appendChild(ic);
  });
  const sep2 = document.createElement('div'); sep2.className = 'cmd-sep'; selTb.appendChild(sep2);
  // link wraps the selection; footnote converts the selection into a note
  const linkIc = document.createElement('div');
  linkIc.className = 'cmd-icon';
  linkIc.setAttribute('role', 'button');
  linkIc.setAttribute('tabindex', '-1');
  linkIc.setAttribute('aria-label', 'Link');
  setIcon(linkIc, { fa:'fa-solid fa-link', fb:'⌘' });
  linkIc.title = 'Link';
  linkIc.addEventListener('mousedown', e => { e.preventDefault(); applyInlineFormat('link'); });
  selTb.appendChild(linkIc);
  const fnIc = document.createElement('div');
  fnIc.className = 'cmd-icon seltb-fn'; // hidden for cell selections (footnotes are node-level)
  fnIc.setAttribute('role', 'button');
  fnIc.setAttribute('tabindex', '-1');
  fnIc.setAttribute('aria-label', 'Convert to footnote');
  setIcon(fnIc, { fa:'fa-solid fa-superscript', fb:'†' });
  fnIc.title = 'Convert to footnote';
  fnIc.addEventListener('mousedown', e => { e.preventDefault(); convertToFootnote(); });
  selTb.appendChild(fnIc);
  selTb.querySelectorAll('.cmd-icon').forEach((el, i) => { el.id = 'seltb-opt-' + i; });
}
buildSelTb();

// #1542: the toolbar's keyboard door. Alt+F10 from the caret roves the icons the way the { picker
// roves its rows: focus and the selection stay in the point (aria-activedescendant), so every
// action still reads the live selection, and Enter/Space dispatch the icon's own mousedown, as
// #bpop does. Any other key leaves the toolbar and does its usual job.
let selTbKbd = null;   // { host, idx } while the toolbar owns the arrows
// Pure: what one key does to the toolbar. null = not ours; {to} = rove; {run} = activate the
// icon at that index; {exit} = leave the toolbar (pass: and let the key act as it normally would).
function selTbKey(e, active, count) {
  if (!count) return null;
  const mod = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;
  if (active == null) return e.key === 'F10' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey ? { to: 0 } : null;
  if (mod) return { exit: true, pass: true };
  if (e.key === 'Escape') return { exit: true };
  if (e.key === 'Enter' || e.key === ' ') return { run: active };
  if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key)) return { exit: true, pass: true };
  return { to: roveIndex(e.key, active, count) ?? active };   // null at an end: hold, never let it collapse the selection
}
const selTbItems = () => [...selTb.querySelectorAll('.cmd-icon')].filter(el => el.offsetParent);   // the footnote icon hides in cells
function setSelTbActive(items, i) {
  const host = selTbKbd?.host || document.activeElement;
  selTbKbd = { host, idx: i };
  items.forEach((el, j) => el.classList.toggle('kb-active', j === i));
  host?.setAttribute('aria-activedescendant', items[i].id);
}
function endSelTbKbd() {
  if (!selTbKbd) return;
  selTb.querySelectorAll('.kb-active').forEach(el => el.classList.remove('kb-active'));
  if (selTbKbd.host?.getAttribute('aria-activedescendant')?.startsWith('seltb-opt-')) selTbKbd.host.removeAttribute('aria-activedescendant');
  selTbKbd = null;
}
// capture phase: ahead of the point's own Enter (new point) and Escape (leave the point)
document.addEventListener('keydown', e => {
  const items = selTb.classList.contains('on') ? selTbItems() : [];
  const step = selTbKey(e, selTbKbd ? selTbKbd.idx : null, items.length);
  if (!step) return;
  if (step.pass) { endSelTbKbd(); return; }
  e.preventDefault(); e.stopPropagation();
  if (step.exit) endSelTbKbd();
  else if (step.run != null) { endSelTbKbd(); items[step.run].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); }
  else setSelTbActive(items, step.to);
}, true);

document.getElementById('nsb-copy').addEventListener('click', copySelection);
document.getElementById('nsb-export-md').addEventListener('click', exportSelectionToMarkdown);
document.getElementById('nsb-indent').addEventListener('click', indentSelected);
document.getElementById('nsb-outdent').addEventListener('click', outdentSelected);
document.getElementById('nsb-delete').addEventListener('click', deleteSelected);
document.getElementById('nsb-clear').addEventListener('click', clearSelection);

// ── touch edit bar ────────────────────────────────────────────────────────────
// While a single point is being edited on a touch device, show a strip of structural
// controls (outdent / indent / move up / move down) pinned above the on-screen keyboard.
// This is the reliable, discoverable way to reorder and nest on touch, where dragging the
// bullet is fiddly (the finger occludes the target; one gesture must disambiguate
// tap/hold/drag/scroll). Each arrow reuses the same single-point core the Tab/Alt keys
// use, so the structural result and undo are identical; render()'s self-protect commits
// the in-progress text edit and re-enters the point, so tapping an arrow keeps you editing.
const editBar = document.getElementById('edit-bar');
// The point the bar currently acts on. `activeContentId` is the live edit target; we cache
// it because a tap on a bar button (mousedown/pointer) fires before any blur re-check.
function editBarTargetId() { return activeContentId; }

function updateEditBar() {
  // Show only on touch, only while a normal point (not a base/table) is being edited.
  const id = editBarTargetId();
  const node = id != null ? nodeById(id) : null;
  const show = IS_TOUCH && node && node.type !== 'base';
  editBar.classList.toggle('on', !!show);
  editBar.setAttribute('aria-hidden', show ? 'false' : 'true');
  document.body.classList.toggle('eb-on', !!show);   // #1884: lets a short landscape screen drop the toolbar mid-edit
  updateQuickBar();   // #566: the quick bar and the edit bar swap — one bottom bar at a time
  if (!show) return;
  positionEditBar();
  // UXP-259: the bar is display:none until .on, so a strip measured while hidden reports
  // clientWidth 0 and the cue would be wrong on first show. Re-sync now that it is visible.
  syncScrollCue(document.getElementById('eb-tools'));
  // Disable dead-end directions (P4: a control that would do nothing is disabled, not silently inert).
  const parent = parentOf(id), idx = parent ? parent.children.findIndex(c => c.id === id) : -1;
  const canIndent  = !!parent && idx > 0;
  const canOutdent = !!parent && parent !== root && !(focusedId && parent.id === focusedId) && !!parentOf(parent.id);
  const canUp   = !!parent && idx > 0;
  const canDown = !!parent && idx >= 0 && idx < parent.children.length - 1;
  document.getElementById('eb-indent').disabled  = !canIndent;
  document.getElementById('eb-outdent').disabled = !canOutdent;
  document.getElementById('eb-up').disabled   = !canUp;
  document.getElementById('eb-down').disabled = !canDown;
}
// Lift the bar to sit just above the on-screen keyboard. visualViewport shrinks when the
// keyboard is up; its offsetTop+height is the visible bottom. Fall back to bottom:0.
function positionEditBar() {
  editBar.style.bottom = keyboardInset() + 'px';
  reseatToast();
}
// A structural button: run the move, keep the point focused, refresh the bar's state.
function editBarMove(fn) {
  const id = editBarTargetId();
  if (id == null) return;
  fn(id);
  // render()+focusNode re-enter the point; refresh disabled states next frame.
  requestAnimationFrame(updateEditBar);
}
// mousedown/pointerdown + preventDefault: act WITHOUT blurring the contenteditable (the caret
// invariant — a click would blur first, exit edit, and hide the bar before the move ran).
// The ACTION runs on pointerup gated on movement slop: a scroll that starts on a bar button never
// fires it, and lifting off cancels. The tap's click comes later and lands on whatever the action
// uncovered (Done swaps the bars), so touchend drops it.
function ebBtn(elId, fn) {
  const el = document.getElementById(elId);
  let px = 0, py = 0, armed = false;
  el.addEventListener('mousedown', e => { e.preventDefault(); });
  el.addEventListener('pointerdown', e => { e.preventDefault(); px = e.clientX; py = e.clientY; armed = true; });
  el.addEventListener('pointerup', e => {
    if (!armed) return;
    armed = false;
    if (Math.hypot(e.clientX - px, e.clientY - py) > 12) return;   // a scroll/drag, not a tap
    fn();
  });
  el.addEventListener('pointercancel', () => { armed = false; });
  el.addEventListener('touchend', e => { if (e.cancelable) e.preventDefault(); });
}
// UXP-105: the touch insert door. Inline pills (dice/grammar/var/math/link) are otherwise reachable on
// touch only by typing '@' on the soft keyboard. This button types a real '@' at the caret via
// execCommand('insertText'), which fires the normal input handler → checkSlash → the '@' insert
// menu, positioned at the caret. It IS the typed path, so slashApply strips the '@' on pick.
//
// #1516: two separate barriers sit between a mid-text '@' and the menu, and the button clears both:
//   1. the trigger regex needs start-of-text, whitespace or '}' before the sigil, so at `Buy milk|`
//      the typed '@' would produce `Buy milk@` and match NOTHING -- silently, and permanently, since
//      the glued sigil stays in the text and every later keystroke re-fails the same match.
//   2. #1108's bare-trigger carve-out then suppresses even a correctly-spaced mid-text '@', so
//      `Buy milk |` would open nothing at tap time.
// The space is inserted as part of the same execCommand, so it is one undo step and one input
// event; `force` says this menu was ASKED for rather than typed as punctuation.
ebBtn('eb-insert', () => {
  const id = editBarTargetId();
  if (id == null) return;
  const content = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  if (!content) return;
  content.focus();                              // pointerdown+preventDefault kept the caret; ensure focus for execCommand
  const sigil = insertSigilNeedsSpace(editableText(content), getCaretOffset(content)) ? ' @' : '@';
  document.execCommand('insertText', false, sigil);
  // The input handler already ran checkSlash and (correctly, for a typed bare sigil) hid the menu.
  // This is the button saying it meant it.
  checkSlash(content, id, { force: true });
});
// #437: the touch front door for "make this line a to-do". Toggles the `- [ ]` marker on the caret's
// line (the touch twin of typing `- [ ]` or the long-press type-switcher). Mirrors the Ctrl+Shift+X
// keydown path: rewrite node.text, re-render edit HTML, restore the caret shifted by the marker length.
ebBtn('eb-todo', () => {
  const id = editBarTargetId();
  if (id == null) return;
  const content = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  const node = nodeById(id);
  if (!content || !node) return;
  const text = editableText(content);
  const off = getCaretOffset(content);
  const next = toggleTaskLine(text, off);
  if (next === text) return;
  node.text = next;
  content.innerHTML = editModeHTML(node);
  setCaretByOffset(content, Math.max(0, Math.min(off + (next.length - text.length), next.length)));
  markDirty();
  updateEditBar();
  // This button REMOVES the marker as well as adding it, which is the one thing Ctrl/⌘+Shift+X
  // never does — so it says which of the two happened rather than leaving them to guess (P4).
  announce(next.length > text.length ? 'Turned into a to-do' : 'No longer a to-do');
});
ebBtn('eb-outdent', () => editBarMove(outdentNode));
ebBtn('eb-indent',  () => editBarMove(indentNode));
ebBtn('eb-up',   () => editBarMove(id => moveNode(id, -1)));
ebBtn('eb-down', () => editBarMove(id => moveNode(id,  1)));
// ζ: mid-edit undo for touch. Through ebBtn (mousedown+preventDefault) so the tap does not
// blur-then-exit before undo() runs; undo() flushes the active text edit and applyEntry does a
// full render/refocus (the same teardown the Ctrl/Cmd+Z path triggers), so this is caret-safe.
ebBtn('eb-undo', () => undo());
ebBtn('eb-done', () => {
  const id = editBarTargetId();
  document.querySelector(`.node-content[data-id="${id}"][data-editing]`)?.blur();
  updateEditBar();
});
// Track edit focus at the document level so every enter/exit path drives the bar from one
// place. focusin when a point's contenteditable gains focus; focusout when it leaves.
document.addEventListener('focusin', e => {
  if (e.target?.classList?.contains('node-content')) requestAnimationFrame(updateEditBar);
});
document.addEventListener('focusout', e => {
  if (e.target?.classList?.contains('node-content')) {
    // Defer: focus may be moving to a bar button (which we preventDefault, so focus stays)
    // or to another point. Re-check after the dust settles.
    setTimeout(updateEditBar, 60);
  }
});
// Both events matter: 'resize' fires when the keyboard opens/closes, but scrolling with
// the keyboard up changes visualViewport.offsetTop via 'scroll' only — without it the bar
// drifts away from the keyboard mid-scroll.
if (window.visualViewport) {
  const track = () => { if (editBar.classList.contains('on')) positionEditBar(); };
  window.visualViewport.addEventListener('resize', track);
  window.visualViewport.addEventListener('scroll', track);
  // The keyboard arriving: the browser scrolls the line above it, but knows nothing of the bar on top.
  let inset = 0;
  window.visualViewport.addEventListener('resize', () => {
    const was = inset; inset = window.visualViewport.scale > 1 ? was : keyboardInset();   // a pinch is not a keyboard
    if (inset > was) keepCaretInView(document.activeElement);
  });
}

// ── touch quick bar (#566): the one-handed play loop ──────────────────────────
// A bottom-anchored bar of display-mode actions on touch: capture, new point, new
// point + the @ insert menu, help. The edit bar and this bar SWAP with edit state
// (updateEditBar calls updateQuickBar), so the bottom edge holds one bar at a time;
// the corner ? FAB is hidden on touch (the bar's ? replaces it). The bar's height is
// published as --qbar-h so the bottom-docked panels (footnotes/variables in CSS,
// backlinks + the toast in their JS stack sums) sit ON the bar instead of under it.
const quickBar = document.getElementById('quick-bar');
// element lookup, not the const: flashBottom/syncBlPanelBottom may run during boot,
// before this block's const initializes (hoisted fn + TDZ would throw there)
function quickBarHeight() { const qb = document.getElementById('quick-bar'); return qb?.classList.contains('on') ? qb.offsetHeight : 0; }
function updateQuickBar() {
  const show = IS_TOUCH && !editBar.classList.contains('on');
  quickBar.classList.toggle('on', show);
  quickBar.setAttribute('aria-hidden', show ? 'false' : 'true');
  document.documentElement.style.setProperty('--qbar-h', quickBarHeight() + 'px');
  if (show) syncScrollCue(document.getElementById('qb-tools'));   // UXP-259: see updateEditBar
  syncFnPanelBottom();
  syncBlPanelBottom();
  syncVarPanelBottom();
  syncBodyPadBottom();
}
// The bar's + is the ghost row's twin ("New point" means the same thing everywhere, P1):
// append a continuation-aware sibling after the view's last point via insertSiblingAfter
// (an empty view gets its first child) — the same call the ghost row makes, which renders
// and focusNode's the fresh point itself. withAt then types '@' at the new caret — the
// eb-insert path (UXP-105), so one tap goes from nothing to the pill palette mid-scene.
// insertText (optional): a string typed into the fresh point once its caret exists — '@' opens
// the insert menu (#566), a '{…}' template comes from the roll menu (#520). Both ride the same
// execCommand path so the text is a normal edit (undoable, promotes on exit like hand-typed).
function quickNewPoint(insertText) {
  let container = (focusedId && nodeById(focusedId)) || root;
  if (container.type === 'base') container = root;   // a base's children are its rows, never a free point
  const kids = container.children;
  if (kids.length) insertSiblingAfter(kids[kids.length - 1].id);
  else { pushUndo(); const n = createChildModel(container); render(); focusNode(n.id); }
  if (insertText) requestAnimationFrame(() => requestAnimationFrame(() => {   // after focusNode's frame: the caret exists by now
    if (document.querySelector('.node-content[data-editing]')) document.execCommand('insertText', false, insertText);
  }));
}
// Plain click wiring (no ebBtn caret guard: the bar acts from display mode, there is no
// caret to protect, and focusable buttons keep the keyboard path (P3) for free).
document.getElementById('qb-capture').addEventListener('click', () => toggleCapture());
document.getElementById('qb-new').addEventListener('click', () => quickNewPoint());
document.getElementById('qb-insert').addEventListener('click', () => quickNewPoint('@'));
document.getElementById('qb-undo').addEventListener('click', () => undo());   // ζ: the bar acts from display mode, no caret to protect (like qb-capture/qb-new)
document.getElementById('qb-help').addEventListener('click', e => { e.stopPropagation(); toggleGuide('shortcuts'); });

// #520: the roll-template palette. A tap on a chip creates a new point, types the {…} template
// into it (execCommand, so it is a normal undoable edit that promotes on exit), then walks the
// caret back `caret` chars so it lands on the part worth editing. No new syntax: the chips are
// the grammar the app already has, so this only removes the soft-keyboard brace hunt.
const rollPalette = document.getElementById('roll-palette');
const qbRoll = document.getElementById('qb-roll');
function buildRollPalette() {
  rollPalette.innerHTML = '';
  for (const t of ROLL_TEMPLATES) {
    const chip = document.createElement('button');
    chip.className = 'rp-chip'; chip.type = 'button'; chip.setAttribute('role', 'menuitem');
    chip.dataset.ins = t.ins; chip.dataset.caret = String(t.caret);
    chip.setAttribute('aria-label', `Insert ${t.label} roll ${t.ins}`);
    const syn = document.createElement('span'); syn.className = 'rp-syn'; syn.textContent = t.ins;
    const lbl = document.createElement('span'); lbl.className = 'rp-lbl'; lbl.textContent = t.label;
    chip.append(syn, lbl); rollPalette.appendChild(chip);
  }
}
function openRollPalette() {
  buildRollPalette();
  rollPalette.hidden = false;
  qbRoll.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => rollPalette.querySelector('.rp-chip')?.focus());
}
function closeRollPalette() {
  rollPalette.hidden = true;
  qbRoll.setAttribute('aria-expanded', 'false');
}
function rollPaletteOpen() { return !rollPalette.hidden; }
function pickRollTemplate(ins, caret) {
  closeRollPalette();
  quickNewPoint(ins);
  if (caret > 0) requestAnimationFrame(() => requestAnimationFrame(() => {
    // quickNewPoint typed the template on the same double-rAF; walk the caret back into it.
    const sel = window.getSelection();
    for (let i = 0; i < caret; i++) sel.modify('move', 'backward', 'character');
  }));
}
// #1267: turn a PATTERN_RECIPES entry into model node(s). A line recipe is one point; a block recipe
// is a parent point over its nested example rows (props carried explicitly, so a sum/check reads them).
function recipeToNodes(recipe) {
  if (recipe.block) {
    const p = mkNode(recipe.block.parent);
    if (recipe.block.check) p.props = [...(p.props || []), { key: CHECK_KEY, val: recipe.block.check }];
    p.children = (recipe.block.rows || []).map(r => {
      const n = mkNode(r.text);
      if (r.props) n.props = r.props.map(x => ({ key: x.key, val: x.val }));
      return n;
    });
    return [p];
  }
  return [mkNode(recipe.line)];
}
// #1267: where a recipe's `sel` sits in its point's text, as [start, end), or null. The value to
// overtype always lives INSIDE the pill, so only an occurrence within a {…} run counts: "Party gold
// {= sum(gold)}" selects the `gold` in the sum, not the one in the label.
// Pure; null when there is no such occurrence (the caller then leaves the caret where it is).
function recipeSelRange(text, sel) {
  if (typeof text !== 'string' || typeof sel !== 'string' || !sel) return null;
  const inside = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') depth++;
    inside[i] = depth > 0 && text[i] !== '{' && text[i] !== '}';
    if (text[i] === '}' && depth > 0) depth--;
  }
  for (let at = text.indexOf(sel); at >= 0; at = text.indexOf(sel, at + 1)) {
    let ok = true;
    for (let k = at; k < at + sel.length; k++) if (!inside[k]) { ok = false; break; }
    if (ok) return [at, at + sel.length];
  }
  return null;
}
// #1267: drop a recipe as a working line/block. If the current point is empty it fills IN PLACE (no
// orphan blank line above); otherwise the recipe lands as the next sibling below. The subtree is
// promoted so its {…} render as live pills, then the caret selects the first value to overtype. One
// pushUndo, so a single Undo removes the whole drop.
// #1594: leave text-edit FIRST, the discipline stampTemplate, createBaseAt and qbaseCreateAt keep.
// closeBuilder hands focus back to the point the browser was opened from, which re-enters edit with
// the point's pre-recipe buffer. render() below commits a live edit before it redraws, so on an
// in-place fill exitEdit would read that empty buffer back over the recipe. Committing here, before the
// point is judged or written, means the commit sees only what the reader typed.
function insertRecipe(recipe, curId) {
  commitActiveEdit();
  const cur = (curId && nodeById(curId)) || (focusedId && nodeById(focusedId)) || null;
  const nodes = recipeToNodes(recipe);
  pushUndo();
  let focusId;
  const curEmpty = cur && cur !== root && isEmptyPoint(cur, { ignoreStamps: true });   // #1580: the shared predicate, so a note-only point is not overwritten; #1596: a fill looks past the stamps
  if (cur && curEmpty) {
    const src = nodes[0];
    cur.text = src.text; cur.props = src.props || []; cur.children = src.children || [];
    promoteLoadedShorthand(cur);
    focusId = cur.id;
  } else if (cur) {
    const parent = parentOf(cur.id) || root;
    const idx = parent.children.findIndex(c => c.id === cur.id);
    parent.children.splice(idx < 0 ? parent.children.length : idx + 1, 0, ...nodes);
    nodes.forEach(promoteLoadedShorthand);
    focusId = nodes[0].id;
  } else {
    root.children.push(...nodes);
    nodes.forEach(promoteLoadedShorthand);
    focusId = nodes[0].id;
  }
  // #1614: a recipe changes what the point says, as a pill inserted through the same browser does
  // (applyInlineReplace, #1596), and no commit ever sees it: focusNode below starts the edit from it.
  stampNewPoints(cur && curEmpty ? [cur] : nodes);
  buildIndex(root);   // register the spliced/filled node(s) in nodeMap/parentMap, or they render but never respond to edit/click
  markDirty();
  render();
  focusNode(focusId);
  // Only on the point focusNode put into edit mode: display mode shows each pill's RESULT, so a match
  // there is a coincidence ("Party gold sum(gold)=16") and there is nothing editable to select.
  // selectLogicalRange counts characters exactly as editableText does (pill = token, <br> = 1).
  if (recipe.sel) requestAnimationFrame(() => {
    try {
      const el = document.querySelector(`.node-content[data-id="${focusId}"][data-editing]`);
      if (!el) return;
      const r = recipeSelRange(editableText(el), recipe.sel);
      if (r) selectLogicalRange(el, r[0], r[1]);
    } catch (_) {}
  });
}
qbRoll.addEventListener('click', e => {
  e.stopPropagation();
  rollPaletteOpen() ? closeRollPalette() : openRollPalette();
});
rollPalette.addEventListener('click', e => {
  const chip = e.target.closest('.rp-chip');
  if (!chip) return;
  pickRollTemplate(chip.dataset.ins, Number(chip.dataset.caret) || 0);
});
rollPalette.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeRollPalette(); qbRoll.focus(); return; }
  const chips = [...rollPalette.querySelectorAll('.rp-chip')];
  const i = chips.indexOf(document.activeElement);
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); chips[(i + 1) % chips.length]?.focus(); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); chips[(i - 1 + chips.length) % chips.length]?.focus(); }
});
// tap-away / Escape-anywhere closes the palette (it is a transient popup, like the bullet menu)
document.addEventListener('click', e => {
  if (rollPaletteOpen() && !rollPalette.contains(e.target) && e.target !== qbRoll) closeRollPalette();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && rollPaletteOpen()) closeRollPalette(); });

updateQuickBar();

// Bulk edit a multi-selection the same way the bullet popup edits one point: the
// per-point dialogs/pickers take an optional targets[] list and apply to all of them.
// Every selected point is its own target (these are per-point property/state writes),
// so use the flat selection, not just the top-level roots.
function selectedNodes() {
  return flatRows.filter(r => selectedIds.has(r.node.id)).map(r => r.node);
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

function updateSelToolbar() {
  requestAnimationFrame(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelTb(); return; }
    const range = sel.getRangeAt(0);
    const anchor = range.commonAncestorContainer;
    const anchorEl = anchor.nodeType===1 ? anchor : anchor.parentElement;
    const cnt = anchorEl?.closest?.('.node-content');
    // base cell: show for intentional selections in the focused (raw text) cell,
    // but not for the full-cell selection placed by Tab/Enter/arrow navigation
    const cell = anchorEl?.closest?.('.mt-cell');
    const cellOk = cell && document.activeElement === cell && mtNavSel !== cell;
    if (!cellOk && (!cnt || !cnt.dataset.editing)) { hideSelTb(); return; }
    const rect = range.getBoundingClientRect();
    if (!rect.width) { hideSelTb(); return; }
    selTb.classList.toggle('cell-sel', !!cellOk);
    selTb.classList.add('on');
    // #657: #sel-tb is transform:translateX(-50%) so `left` is its CENTER. Anchored on the
    // selection center with no clamp, a selection near the right (or left) edge would push half the
    // toolbar off-screen. Clamp the center so the whole toolbar stays within an 8px viewport margin
    // (its width is known now that .on is set). If it is wider than the viewport, center it.
    const half = selTb.offsetWidth / 2, m = 8;
    const wantX = rect.left + rect.width / 2;
    const minX = half + m, maxX = window.innerWidth - half - m;
    selTb.style.left = (minX > maxX ? window.innerWidth / 2 : Math.min(maxX, Math.max(minX, wantX))) + 'px';
    // #sel-tb is position:fixed, so use viewport-relative coords (no scrollY).
    // Flip below the selection when it would collide with the fixed top bar.
    const tbH = document.getElementById('toolbar').offsetHeight;
    const above = rect.top - 46;
    selTb.style.top = (above < tbH + 4 ? Math.min(rect.bottom + 8, usableBottom() - tbH) : above) + 'px';
  });
}
function hideSelTb() { endSelTbKbd(); selTb.classList.remove('on'); }
document.addEventListener('selectionchange', updateSelToolbar);
document.addEventListener('mousedown', e => {
  if (!e.target.closest('#sel-tb')) hideSelTb();
  if (selectedIds.size > 0 && !e.target.closest('.sel-check') && !e.target.closest('#node-sel-bar') && !e.target.closest('#bpop') && !e.target.closest('.bullet'))
    e.target.closest('#outline') ? dropSelection(selFocusId || selAnchorId) : clearSelection();   // in the outline, the press says where focus goes
});
// #1210: route an empty-canvas click into a point. The document area below the last point (and the
// wide side margins of a short doc) is bare <body>; a click there focuses <body>, which holds no
// edit caret, so the next keystroke is silently dropped. Focus the nearest point instead (below all
// → the last, the classic outliner behavior). Guarded so it ONLY fires on genuine empty space and
// never fights the working paths: primary button only; nothing already handling the click (a point,
// any pill/chip, the bullet, the toolbar/menus/dialogs, a scrim); not while an overlay is open, not
// in search results (rows there are read-only), not inside a zoomed base. preventDefault keeps focus
// off <body>, which is never made contenteditable. Bubble phase: a point's own mousedown has run by now.
document.addEventListener('mousedown', e => {
  if (e.button !== 0) return;                                            // primary click only
  if (searchQuery) return;                                              // search rows are read-only; a click there is navigation, not edit
  if (document.body.classList.contains('base-zoom')) return;            // a zoomed base owns its own cell focus
  if (['io-back', 'graph-back', 'timeline-back'].some(id => document.getElementById(id)?.classList.contains('on'))) return;  // a menu/dialog/overlay is up
  // Anything that already means something on click is left alone: a point, any pill/chip/control,
  // the bullet + its popover, and the whole top chrome. If the click hit any of these, bail.
  //
  // #1383: the ARIA roles cover any open menu, listbox or dialog by construction (an id list misses
  // the next popover, e.g. `#mt-colpanel`): those clicks already mean something.
  // #1398: `[contenteditable]:not([contenteditable="false"])` covers editable surfaces with no role
  // (the footnote body is a plain editable `div`).
  //
  // An editable surface is the strongest possible "this click already means something": the user is
  // aiming a caret. Matching on the PROPERTY rather than on a role or an id covers the note editor and
  // the table markdown editor too, and covers the next panel that ships a bare editable div.
  // The `:not(false)` arm matters -- pills and links carry contenteditable="false" precisely so the
  // caret skips them, and they must keep falling through to the branches that handle them.
  // The path, not the target: opening a point replaces the words that were clicked, and a detached one is in nothing.
  if (e.composedPath().some(el => el.matches?.('.node-content, .prop-chip, .bullet, #bpop, #toolbar, .io-card, #io-card, [role="button"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="dialog"], [contenteditable]:not([contenteditable="false"]), button, input, textarea, select, a, .zoom-title'))) return;
  const rows = [...document.querySelectorAll('.node-content')].map(el => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.id, top: r.top, bottom: r.bottom };
  });
  const id = nearestPointToClick(e.clientY, rows);
  if (!id) return;
  e.preventDefault();                                                   // keep focus off <body>
  focusNode(id);                                                        // enters edit + plants the caret (caret at end for a below-all click)
});

function applyInlineFormat(fmt) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const selected = range.toString();
  if (!selected) return;
  const anchorEl = range.commonAncestorContainer.nodeType === 1
    ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
  // Data-loss guard: a selection that CROSSES an atomic pill (a contenteditable=false
  // [data-token] span — named grammar/markov/seq/query/declaring-var) would be deleted whole by
  // execCommand/applyInlineReplace, dropping the token from node.text; the orphaned sidecar is then
  // pruned on blur, cascade-breaking every OTHER point that referenced that doc-wide artifact.
  // Silent (the user meant to format text). No-op with a hint instead. Inline-able pills (dice/math/
  // anon grammar) unfold to editable {…} and are safe. The host is the content or the base cell.
  const host = anchorEl?.closest?.('.node-content, .mt-cell');
  if (host) {
    for (const tok of host.querySelectorAll('[data-token]')) {
      if (range.intersectsNode(tok)) { flashHint('Select text on one side of a pill to format it'); hideSelTb(); return; }
    }
  }
  const cell = anchorEl?.closest?.('.mt-cell');
  const cnt = anchorEl?.closest?.('.node-content');
  // Link needs a URL — collect it in the dialog rather than wrapping inline.
  if (fmt === 'link') {
    if (cell) {
      // cell selection: splice into the cell's raw text via the base model
      const nodeId = cell.closest('.md-table-host')?.dataset.id; if (!nodeId) return;
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const start = rangeOffset(cell, range.startContainer, range.startOffset);
      const end   = rangeOffset(cell, range.endContainer, range.endOffset);
      hideSelTb();
      openInsertDialog({
        icon: { fa:'fa-solid fa-link', fb:'⌘' },
        title: 'Insert link',
        submitLabel: 'Insert link',
        fields: [
          { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
          { key:'text', label:'Text to show', placeholder:'Link text', value:selected },
        ],
        onSubmit: v => mtSpliceCell(nodeId, r, c, start, end, `[${v.text || v.url}](${v.url})`),
      });
      return;
    }
    if (!cnt) return;
    const nodeId = cnt.dataset.id;
    const start = rangeOffset(cnt, range.startContainer, range.startOffset);
    const end   = rangeOffset(cnt, range.endContainer, range.endOffset);
    hideSelTb();
    openInsertDialog({
      icon: { fa:'fa-solid fa-link', fb:'⌘' },
      title: 'Insert link',
      submitLabel: 'Insert link',
      fields: [
        { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
        { key:'text', label:'Text to show', placeholder:'Link text', value:selected },
      ],
      onSubmit: v => applyInlineReplace(nodeId, start, end, `[${v.text || v.url}](${v.url})`),
    });
    return;
  }
  const map = { bold:`**${selected}**`, italic:`*${selected}*`, uline:`++${selected}++`, inlcode:`\`${selected}\``, strike:`~~${selected}~~`, mark:`==${selected}==` };
  const wrapped = map[fmt];
  if (!wrapped) return;
  document.execCommand('insertText', false, wrapped);
  // Cell selections need no manual sync — the insertText fires 'input' on the cell
  // and the base host's input handler commits the model.
  if (!cell && cnt) { const nd = nodeById(cnt.dataset.id); if (nd) { nd.text = editableText(cnt); markDirty(); } }
  hideSelTb();
}

// ─── bullet popup ─────────────────────────────────────────────────────────────

const bpop = document.getElementById('bpop');
let bpopTimer = null;
let bpopShowTimer = null;   // dwell-before-show timer for the bullet hover
// A hover-opened menu shows only the primary actions until the user clicks "More
// actions" once; then it stays fully expanded for the rest of the session (power users
// shouldn't re-expand every open). Keyboard/touch/Shift+F10 opens ignore this and are
// always full.
let bpopExpanded = false;
bpop.addEventListener('mouseenter', () => clearTimeout(bpopTimer));
bpop.addEventListener('mouseleave', scheduleBpopHide);
// The menu's items act on mousedown and hide it, so the trailing click would land on whatever is
// underneath. A real press arms a one-shot guard that the capture-phase click handler below
// consumes. Keyboard Enter/Space dispatch an untrusted mousedown with no click to follow, so it
// must not arm. preventDefault keeps the editor's caret.
bpop.addEventListener('mousedown', e => { e.preventDefault(); if (e.isTrusted) _bpopSwallowClick = true; });
// Keyboard nav (UXP-14): same §7 menu pattern as the Column panel. Items are the
// type-switcher buttons + the action rows; Enter/Space fire their mousedown handler.
bpop.addEventListener('keydown', e => {
  const items = [...bpop.querySelectorAll('.bpop-type, .cmd-item, .tp-chip')];   // UXP-56: include the todo-picker chips
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(idx + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  // #1464: Tab stays IN the menu, wrapping like the arrows; leaking it would reach the help button
  // BEHIND the still-open popup -- two surfaces up at once, neither owning focus. The File menu keeps all thirty of its
  // stops inside itself, so a menu that leaks Tab makes one key mean two things in one app (P1).
  // Escape is still the way out, which is where a menu is supposed to send you.
  else if (e.key === 'Tab') { e.preventDefault(); items[((e.shiftKey ? idx - 1 : idx + 1) + items.length) % items.length]?.focus(); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.activeElement?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hideBpop(); bpopRestoreFocus(); }
});
// The node id to restore focus to when the popup gives focus back.
let bpopReturnFocus = null;
// #1411: ONE restore, and it is deliberately NOT inside hideBpop -- an outside-click dismissal must
// leave the caret wherever the user just clicked. Escape, the to-do picker's APPLY branch and every
// acting row (#1464) use it, so no menu path drops focus on <body>. Refocus by id, because an apply
// re-renders the row it is about.
//
// Two things keep this from firing where it should not. It only acts when the action left focus on
// <body>, so the many rows that open a dialog and put focus in its first field are untouched. And it
// only runs for a KEYBOARD-opened menu, because .node-content's focus handler enters edit mode --
// restoring after a mouse click would drop a caret into a point the user only opened a menu on.
function bpopRestoreAfterAction(nodeId, fallbackIdx) {
  if (nodeId == null) return;
  requestAnimationFrame(() => {
    // "Somewhere usable" excludes the menu we just dismissed: the activated row keeps focus for a
    // frame after hideBpop (which only drops a class), so a plain !== body test reads as "the action
    // placed focus" and bails, and focus falls to <body> a moment later anyway. Measured.
    const ae = document.activeElement;
    if (ae && ae !== document.body && (!bpop.contains(ae) || bpop.classList.contains('on'))) return;   // the action placed focus deliberately, in a picker it opened here too
    bpopReturnFocus = nodeId;
    bpopRestoreFocus(fallbackIdx);
  });
}

function bpopRestoreFocus(fallbackIdx = null) {
  const id = bpopReturnFocus; bpopReturnFocus = null;
  if (!id) return;
  const live = document.querySelector(`.node-content[data-id="${CSS.escape(String(id))}"]`);
  if (live) { focusReturnTarget(live); keepCaretInView(live); return; }   // at the end of the text: at its start, a letter typed next broke the `#TODO`
  // #1411: the row can be GONE, and by the user's own doing -- choosing DONE with "Show done" off
  // hides it. Landing on <body> there would be the #1400 dead end, so take the point that now
  // occupies its place, the same "surviving neighbour" rule the delete ops use. The flash still
  // explains where the row went; this just stops the next Tab restarting from the top of the page.
  if (fallbackIdx == null) return;
  const rows = [...document.querySelectorAll('.node-content[data-id]')];
  if (rows.length) focusReturnTarget(rows[Math.min(fallbackIdx, rows.length - 1)]);
}

// ── column panel one-time init ────────────────────────────────────────────
const _mtColPanel = document.getElementById('mt-colpanel');
_mtColPanel.addEventListener('mousedown', e => e.preventDefault());
_mtColPanel.addEventListener('keydown', e => {
  const items = [..._mtColPanel.querySelectorAll('.mt-col-item:not(.mt-col-disabled)')];
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(idx + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.activeElement?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  else if (e.key === 'Escape') { e.preventDefault(); hideColPanel(); }
});
document.addEventListener('click', e => {
  // The header-cell opener stops propagation when it opens the panel, so a click that
  // reaches here is always "outside" — close unless it landed inside the panel. A
  // mousedown-activated opener's own click tail is swallowed once by the guard (#811).
  if (Date.now() < _mtPanelOpenGuard) { _mtPanelOpenGuard = 0; return; }
  if (!e.target.closest('#mt-colpanel')) hideColPanel();
});

// Build the inline-artifact (pill) action rows for a point's Shift+F10 menu (C4) — the
// keyboard front door to the pill wall. For each artifact record in the node's sidecars,
// emit a primary-action row (re-roll/advance/re-sample, or edit for non-generators) and,
// UXP-137: freeze ONE pill to its current shown value as plain text — a committed journal record
// that can't re-roll on a stray click. Replaces just this `[[type:key]]` occurrence in node.text
// with frozenTokenText() (the same value flattenArtifacts writes, so the two stay in lockstep),
// then pruneArtifacts drops the now-orphaned sidecar. Undoable + announced (P4). Display-mode only
// (the pill actions open from display mode), so it operates on node.text directly, not the unfold
// buffer. A no-op if the token is missing.
function freezePillToText(node, type, key) {
  if (!node) return;
  const token = `[[${type}:${key}]]`;
  if (!node.text.includes(token)) return;
  // #1116: the freeze must write exactly what the pill shows, in two respects:
  //
  // 1. varMapAt(node), not collectVars(). The pills RENDER from the positional map (#767,
  //    renderPosVarMaps), so collectVars() would resolve a name declared twice one way on screen
  //    and another way in the freeze (the one-value-two-displays class, #1115).
  // 2. The prose flag, so the freeze and the prose export agree: on a `para` point both write `3`,
  //    not `2d6 = 3` (a pick in a sentence is asking for words, not a recipe).
  const frozen = frozenTokenText(type, key, node, varMapAt(node), root, node.type === 'para');
  // #1146: read the name BEFORE the prune drops the record. Only a var DECLARATION (a non-empty
  // expr) can orphan anything; a reference, a dice pill or a grammar pill has no dependents.
  const declName = type === 'var' ? (node.vars?.find(v => v.key === key && v.expr)?.name || '') : '';
  pushUndo();
  node.text = node.text.replace(token, frozen);   // just this occurrence (a pill is a unique key)
  pruneArtifacts(node);                            // the record's token is gone → the prune drops it
  markDirty();
  // counted AFTER the prune, so it reflects the document the user now has, and so a second
  // declaration of the same name elsewhere correctly reports nothing broken.
  const orphaned = declName ? orphanedVarRefCount(root, declName) : 0;
  if (orphaned) render();                          // the orphans are elsewhere in the tree, not in this row
  else rerenderNode(node.id);
  const note = freezeOrphanNote(declName, orphaned);
  announce(`Frozen to text: ${frozen}.${note}`);
  flashHint('Pill frozen to text.' + note);
}

// where the pill has a separate editor, an edit row. A short suffix (expr/name/result)
// disambiguates when a point has several pills. Skips records whose token is gone (a
// dead sidecar pruned on exitEdit). Returns [] when the node has no live pills.
function collectPillActions(node, scopeText = null) {
  if (!node) return [];
  const rows = [];
  // scopeText narrows the haystack to ONE base cell's raw string (the cell context
  // menu), so only that cell's pills surface; default = the whole point.
  const hay = scopeText != null ? scopeText : node.text;
  const has = (type, key) => hay.includes(`[[${type}:${key}]]`);
  const tag = s => { s = String(s ?? '').trim(); return s ? ` (${s.length > 24 ? s.slice(0, 23) + '…' : s})` : ''; };
  const PEN = { fa:'fa-solid fa-pen', fb:'✎' };
  const FRZ = { fa:'fa-solid fa-snowflake', fb:'❄' };   // UXP-137: freeze-to-text (degrades to ❄)
  const DIST = { fa:'fa-solid fa-wave-square', fb:'📊' };   // "Show distribution" (reuses the estimate glyph)
  const freeze = (type, key) => ({ icon:FRZ, label:'Freeze to text', fn:() => freezePillToText(node, type, key) });
  // G4: with two or more random pills, one row rolls them all (a single pill already has its own row).
  if (scopeText == null && pointRerollPlan(node).length > 1) rows.push({ icon:{ fa:'fa-solid fa-dice-d20', fb:'🎲' }, label:'Re-roll this point', fn:() => rerollPoint(node) });
  for (const d of node.dice || []) if (has('dice', d.key)) {
    rows.push({ icon:{ fa:'fa-solid fa-dice-d20', fb:'🎲' }, label:'Re-roll dice' + tag(d.expr), fn:() => rerollDice(node, d.key) });
    rows.push({ icon:DIST, label:'Show distribution' + tag(d.expr), fn:() => openDistributionPanel(node, 'dice', d.key) });
    rows.push({ icon:PEN, label:'Edit dice' + tag(d.expr), fn:() => editDice(node, d.key) });
    rows.push(freeze('dice', d.key));
  }
  for (const g of node.grammar || []) if (has('grammar', g.key)) {
    const verb = g.mode ? (g.mode === 'shuffle' ? 'Draw next' : 'Advance deck') : 'Re-generate';
    // Match the pill's icon: a deck/sequence record renders as fa-clone (its @-door and pill
    // both use it), a plain grammar as fa-shuffle. The keyboard pill-action row must agree.
    const genIcon = g.mode ? { fa:'fa-solid fa-clone', fb:'🃏' } : { fa:'fa-solid fa-shuffle', fb:'❖' };
    rows.push({ icon:genIcon, label:verb + tag(g.mode ? g.mode : (g.origin || g.result)), fn:() => rerollGrammar(node, g.key) });
    rows.push({ icon:DIST, label:'Show distribution' + tag(g.mode ? g.mode : (g.origin || g.result)), fn:() => openDistributionPanel(node, g.mode ? 'deck' : 'grammar', g.key) });
    rows.push({ icon:PEN, label:(g.mode ? 'Edit deck' : oracleEditBody(g) != null ? 'Edit oracle' : 'Edit grammar') + tag(g.mode ? g.mode : g.origin), fn:() => editGrammar(node, g.key) });
    rows.push(freeze('grammar', g.key));
  }
  for (const m of node.math || []) if (has('math', m.key)) {
    // #1284: a child-rollup pill (sum/avg/count/min/max of a property) can explain itself — the rows it
    // added and the ones it silently left out. Only offered when auditAgg has a breakdown to show.
    if (auditAgg(node, m.expr)) rows.push({ icon:{ fa:'fa-solid fa-magnifying-glass', fb:'🔎' }, label:'Explain this number' + tag(m.expr), fn:() => openPillAudit(node, m.key) });
    rows.push({ icon:PEN, label:'Edit expression' + tag(m.expr), fn:() => editMath(node, m.key) });
    rows.push(freeze('math', m.key));
  }
  for (const e of node.est || []) if (has('est', e.key)) {
    rows.push({ icon:{ fa:'fa-solid fa-wave-square', fb:'≈' }, label:'Re-sample estimate' + tag(e.expr), fn:() => rerollEst(node, e.key) });
    rows.push({ icon:PEN, label:'Edit estimate' + tag(e.expr), fn:() => editEst(node, e.key) });
    rows.push(freeze('est', e.key));
  }
  for (const mk of node.markov || []) if (has('markov', mk.key)) {
    rows.push({ icon:{ fa:'fa-solid fa-route', fb:'⤳' }, label:'Re-walk chain' + tag(mk.name), fn:() => rerollMarkov(node, mk.key) });
    rows.push({ icon:PEN, label:'Edit chain' + tag(mk.name), fn:() => editMarkov(node, mk.key) });
    rows.push(freeze('markov', mk.key));
  }
  // Every pill's pencil is tabindex="-1", so each Edit row below IS its keyboard door (UXP-13/14).
  for (const v of node.vars || []) if (has('var', v.key)) {
    const VAR = { fa:'fa-solid fa-dollar-sign', fb:'$' };
    if (v.kind === 'pick') rows.push({ icon:VAR, label:'Re-roll pick' + tag(v.name), fn:() => rerollPickVar(node, v.key) });
    if (v.kind === 'dist') rows.push({ icon:VAR, label:'Re-sample value' + tag(v.name), fn:() => rerollDistVar(node, v.key) });
    rows.push({ icon:PEN, label:varEditLabel(v.kind) + tag(v.name), fn:() => editVar(node, v.key) });
    rows.push(freeze('var', v.key));
  }
  for (const sq of node.seq || []) if (has('seq', sq.key)) {
    rows.push({ icon:PEN, label:'Edit sequence' + tag(sq.name), fn:() => editSeq(node, sq.key) });
    rows.push(freeze('seq', sq.key));
  }
  for (const q of node.query || []) if (has('query', q.key)) {
    rows.push({ icon:PEN, label:'Edit query' + tag(q.expr), fn:() => editQuery(node, q.key) });
    rows.push(freeze('query', q.key));
  }
  // Manual clocks and spoilers are plain-text tokens (no sidecar), so surface them by their
  // ORDINAL in node.text — the same position-based targeting advanceClockAt uses. This is the
  // keyboard door for pills that carry tabindex="-1" (never in the Tab order): a sighted
  // keyboard-only user reaches them here, in the Shift+F10 hub, not by tabbing.
  if (scopeText != null) return rows;   // clocks/spoilers target node-text ordinals, not one cell
  manualClocksOf(node.text).forEach((c, i) => {
    const suffix = tag(`${c.done}/${c.total}`);
    rows.push({ icon:{ fa:'fa-solid fa-clock', fb:'◔' }, label:'Advance clock' + suffix, fn:() => advanceClockOrdinal(node, i, 1) });
    rows.push({ icon:{ fa:'fa-solid fa-clock', fb:'◔' }, label:'Step clock back' + suffix, fn:() => advanceClockOrdinal(node, i, -1) });
  });
  if (SPOILER_RE.test(node.text)) rows.push({ icon:{ fa:'fa-solid fa-eye-slash', fb:'🙈' }, label:'Reveal or hide spoiler', fn:() => toggleSpoilersOf(node.id) });
  return rows;
}
// The {done,total} of every MANUAL clock in text, in document order (computed [o /M] skipped
// so the index matches the .clock:not(.clock-computed) DOM order). Pure.
function manualClocksOf(text) {
  const out = [];
  String(text || '').replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (pc && !pc.computed) out.push({ done: pc.done, total: pc.total });
    return m;
  });
  return out;
}
// ─── distribution peek (the 2026-08 panel: "show me the odds of this pill") ───────────────────────
// A read-only panel that runs a generator pill N=1000 times and shows the distribution: a histogram for
// dice (numeric), a frequency table for a deck/grammar (categorical). Nothing persists unless the user
// hits "Insert as points" (static text). Reuses the estimate lane's sampler viz + the pure distReadout
// core. Sampling runs under withHostScope so a nested {roll:}/var resolves against the pill's own point,
// exactly as a live re-roll does.
const DIST_PANEL_ICON = { fa:'fa-solid fa-wave-square', fb:'📊' };
function distPillDef(node, kind, key) {
  if (kind === 'dice')    { const d = (node.dice || []).find(x => x.key === key);    return d && { def:{ expr:d.expr }, label:d.expr }; }
  if (kind === 'grammar') { const g = (node.grammar || []).find(x => x.key === key); return g && { def:{ def:g.def, origin:g.origin }, label:g.origin || 'this generator' }; }
  if (kind === 'deck')    { const g = (node.grammar || []).find(x => x.key === key); return g && { def:{ mode:g.mode, items:g.items, count:g.count }, label:(g.items || []).join(' | ') }; }
  return null;
}
// #1297: generate a run of dated to-do points at a fixed interval; the batch series the recurring-task
// roll-forward (#462) can't make (that advances ONE task on completion): "plant lettuce every 14 days,
// Apr–Sep" becomes a real set of dated to-dos that show in the Agenda.
// Generation feeding dated structure (engine-1): it inserts points, nothing more, no reminders, no
// backend (the planner half stays out, per product-identity). dateSeries is the pure, capped core.
function dateSeries(startEp, stepDays, endEp, cap = 366) {
  const s = Math.round(Number(startEp)), e = Math.round(Number(endEp)), step = Math.round(Number(stepDays));
  if (![s, e, step].every(Number.isFinite) || step < 1 || e < s) return [];
  const out = [];
  for (let d = s; d <= e && out.length < cap; d += step) out.push(d);
  return out;
}
// Insert the schedule: a parent point over one dated to-do per date. Mirrors insertDistAsPoints'
// insert mechanics (undo / splice after the node / reindex / render); each child's due is a real
// date prop via setDateProp, so it lands in the Agenda exactly like a hand-set deadline.
function insertDateSeriesPoints(node, label, stepDays, epochs) {
  if (!epochs.length) return;
  pushUndo();
  const parent = mkNode(`${label} (every ${stepDays} day${stepDays === 1 ? '' : 's'}, ${epochs.length} dates)`); parent.type = 'ul';
  for (const ep of epochs) {
    const cn = mkNode('- [ ] ' + label); cn.type = deriveTypeFromText(cn.text) || 'todo';
    setDateProp(cn, 'due', formatEpochDays(ep));
    parent.children.push(cn);
  }
  const par = parentMap.get(node.id) || root;
  const idx = (par.children || []).indexOf(node);
  par.children.splice(idx < 0 ? par.children.length : idx + 1, 0, parent);
  buildIndex(root, null); markDirty(); render();
  focusNode(parent.id);
  flashHint(`Added a schedule of ${ptsLabel(countPoints(parent) - 1)}.`);
}
// The dialog: what repeats, from when, how often, until when. Dates parse through parseDueDate (so
// "today", "today+90", a weekday name and ISO all work); the count is capped in dateSeries. Rejects
// bad input visibly (P4), never a silent empty insert.
function openDateSeriesDialog(nodeId) {
  const node = nodeById(nodeId); if (!node) return;
  openInsertDialog({
    icon: { fa:'fa-solid fa-calendar-days', fb:'🗓' },
    title: 'Repeating dates',
    guideId: 'dates',
    draftKey: 'series:' + nodeId,
    submitLabel: 'Generate',
    fields: [
      { key: 'label', label: 'What repeats', required: true, placeholder: 'e.g. Plant lettuce' },
      { key: 'start', label: 'Start date', required: true, value: formatEpochDays(dueDateToday()), placeholder: 'today or 2026-04-01' },
      { key: 'every', label: 'Every (days)', required: true, value: '14' },
      { key: 'until', label: 'Until (last date on or before)', required: true, placeholder: '2026-09-01' },
    ],
    onSubmit: vals => {
      const start = parseDueDate((vals.start || '').trim());
      const end = parseDueDate((vals.until || '').trim());
      const step = Math.round(Number(vals.every));
      if (start === null) { flashError('Start date not understood: ' + (vals.start || '')); return; }
      if (end === null) { flashError('End date not understood: ' + (vals.until || '')); return; }
      if (!Number.isFinite(step) || step < 1) { flashError('“Every” must be a whole number of days (1 or more).'); return; }
      const eps = dateSeries(start, step, end);
      if (!eps.length) { flashError('That makes no dates. Is the end date before the start?'); return; }
      insertDateSeriesPoints(node, (vals.label || 'Task').trim() || 'Task', step, eps);
    },
  });
}
function insertDistAsPoints(node, label, outcomes) {
  const r = distReadout(outcomes);
  const lines = [];
  if (r.kind === 'numeric') {
    lines.push(`mean ${estNumFmt(r.mean)}, range ${estNumFmt(r.min)} to ${estNumFmt(r.max)}`);
    if (r.discrete && r.bars) for (const b of r.bars) lines.push(`${b.value}: ${b.pct.toFixed(1)}%`);
  } else if (r.kind === 'categorical') {
    for (const row of r.rows) lines.push(`${row.outcome || '(empty)'}: ${row.pct.toFixed(1)}% (${row.count})`);
    if (r.moreKinds > 0) lines.push(`and ${r.moreKinds} more`);
  } else return;
  pushUndo();
  const parent = mkNode(`Odds of ${label} (${outcomes.length} trials)`); parent.type = 'ul';
  for (const l of lines) { const cn = mkNode(l); cn.type = 'ul'; parent.children.push(cn); }
  const par = parentMap.get(node.id) || root;
  const idx = (par.children || []).indexOf(node);
  par.children.splice(idx < 0 ? par.children.length : idx + 1, 0, parent);
  buildIndex(root, null); markDirty(); render();
  focusNode(parent.id);
  flashHint(`Inserted the odds as ${ptsLabel(countPoints(parent))}.`);
}
function openDistributionPanel(node, kind, key) {
  const info = distPillDef(node, kind, key);
  if (!info) return;
  const N = EST_N;
  let outcomes = [];
  const resample = () => { outcomes = withHostScope(node, () => sampleGenerator(kind, info.def, N, { vars: collectVars() })) || []; };
  resample();
  const shell = openDialogShell({ icon: DIST_PANEL_ICON, title: 'Distribution', ariaLabel: 'Distribution of ' + info.label });
  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = `${info.label} · ${N.toLocaleString()} trials`;
  ioCard.appendChild(sub);
  const area = document.createElement('div'); area.setAttribute('aria-live', 'off'); ioCard.appendChild(area);
  const barRow = (label, fillPct, extra) => {
    const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;gap:8px;margin:3px 0;font-size:var(--fs-md)';
    const lb = document.createElement('span'); lb.textContent = label;
    lb.style.cssText = 'flex:0 0 auto;min-width:52px;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums';
    const track = document.createElement('div'); track.style.cssText = 'flex:1 1 auto;height:14px;background:color-mix(in srgb,var(--fg) 8%,transparent);border-radius:var(--r-xs);overflow:hidden';
    const fill = document.createElement('div'); fill.style.cssText = `height:100%;width:${Math.max(1, fillPct).toFixed(1)}%;background:var(--acc)`;
    track.appendChild(fill);
    const pc = document.createElement('span'); pc.textContent = extra;
    pc.style.cssText = 'flex:0 0 auto;min-width:78px;text-align:right;color:var(--muted);font-variant-numeric:tabular-nums';
    row.append(lb, track, pc); return row;
  };
  const paint = () => {
    area.innerHTML = '';
    const r = distReadout(outcomes);
    if (r.kind === 'empty') { const p = document.createElement('p'); p.style.cssText = 'color:var(--muted)'; p.textContent = 'Nothing to sample here yet.'; area.appendChild(p); return; }
    if (r.kind === 'numeric') {
      const head = document.createElement('div'); head.style.cssText = 'font-weight:600;margin-bottom:8px;font-variant-numeric:tabular-nums';
      head.textContent = `mean ${estNumFmt(r.mean)} · range ${estNumFmt(r.min)}–${estNumFmt(r.max)} · p5–p95 ${estNumFmt(r.p5)}–${estNumFmt(r.p95)}`;
      area.appendChild(head);
      if (r.discrete && r.bars) {
        const maxPct = Math.max(...r.bars.map(b => b.pct), 1);
        for (const b of r.bars) area.appendChild(barRow(String(b.value), b.pct / maxPct * 100, `${b.pct.toFixed(1)}%`));
      } else {
        const sp = document.createElement('div'); sp.className = 'dist-curve'; sp.innerHTML = distCurveSvg(outcomes); area.appendChild(sp);
      }
      const cf = document.createElement('div'); cf.style.cssText = 'margin-top:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:var(--fs-md)';
      const lbl = document.createElement('label'); lbl.textContent = 'Chance vs threshold'; lbl.setAttribute('for', 'dist-chance');
      const inp = document.createElement('input'); inp.type = 'number'; inp.id = 'dist-chance'; inp.className = 'props-input'; inp.value = String(Math.round(r.p50));
      inp.style.width = '80px'; inp.spellcheck = false;
      const outEl = document.createElement('span'); outEl.style.cssText = 'font-weight:600;color:var(--acc);font-variant-numeric:tabular-nums';
      const upd = () => { const t = Number(inp.value); const ge = distChanceAtLeast(outcomes, t), le = distChanceAtMost(outcomes, t);
        outEl.textContent = (ge == null) ? '' : `at least ${inp.value}: ${ge.toFixed(1)}%   ·   at most ${inp.value}: ${le.toFixed(1)}%`; };
      inp.addEventListener('input', upd);
      cf.append(lbl, inp, outEl); area.appendChild(cf); upd();
    } else {
      const maxPct = Math.max(...r.rows.map(x => x.pct), 1);
      for (const row of r.rows) area.appendChild(barRow(row.outcome || '(empty)', row.pct / maxPct * 100, `${row.pct.toFixed(1)}% (${row.count})`));
      if (r.moreKinds > 0) { const mo = document.createElement('p'); mo.style.cssText = 'color:var(--muted);font-size:var(--fs-sm);margin-top:8px'; mo.textContent = `and ${r.moreKinds} more outcome${r.moreKinds === 1 ? '' : 's'} below the top ${DIST_BAR_MAX}`; area.appendChild(mo); }
    }
  };
  paint();
  shell.mountFooter([
    { key:'close', role:'dismiss', label:'Close' },
    { key:'resample', role:'neutral', label:'Re-sample', onClick: () => { resample(); paint(); } },
    { key:'insert', role:'commit', label:'Insert as points', onClick: () => { const o = outcomes; closeIo(); insertDistAsPoints(node, info.label, o); } },
  ]);
}

const AUDIT_ICON = { fa:'fa-solid fa-magnifying-glass', fb:'🔎' };
// #1284 "explain this number": the read-only audit for a child-rollup math pill. Shows the formula and result, every row that contributed with its value, and LOUDLY every
// row in scope silently left out because it has no numeric value for the property — the silent-wrong-
// total. No state; reuses the shared dialog shell like the distribution panel. Offered only when
// auditAgg returns a breakdown (a bare sum|avg|count|min|max rollup), so a plain math pill never shows it.
function openPillAudit(node, key) {
  const m = (node.math || []).find(x => x.key === key);
  if (!m) return;
  const a = auditAgg(node, m.expr);
  if (!a) return;
  const shell = openDialogShell({ icon: AUDIT_ICON, title: 'Explain this number', ariaLabel: `What ${a.fn}(${a.prop}) is counting` });
  const shown = rollupFmt(node, m.expr, m.fmt);   // #1666: an h:mm column explains in h:mm, row by row
  const fmtN = v => shown?.time ? formatDuration(Number(v)) : Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

  const head = document.createElement('div');
  head.style.cssText = 'font-weight:600;margin:-2px 0 8px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere';
  head.textContent = `${a.fn}(${a.prop}) = ${formatMathDisplay(a.result, m.expr, shown)}`;
  ioCard.appendChild(head);

  const scopeWord = a.depth === Infinity ? 'the whole subtree' : a.depth === 1 ? 'the rows directly below' : `${a.depth} levels down`;
  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = a.fn === 'count'
    ? `Counting the points in ${scopeWord} that carry a numeric ${a.prop}.`
    : `${a.fn} over the ${a.prop} of ${scopeWord}.`;
  ioCard.appendChild(sub);

  const list = document.createElement('div');
  list.style.cssText = 'display:flex;flex-direction:column;max-height:44vh;overflow:auto';
  const line = (title, val, cls) => {
    const r = document.createElement('div');
    r.style.cssText = 'display:flex;gap:10px;justify-content:space-between;font-size:var(--fs-md);padding:3px 0;border-bottom:1px solid color-mix(in srgb,var(--fg) 6%,transparent)';
    const t = document.createElement('span'); t.textContent = title;
    t.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' + (cls === 'muted' ? ';color:var(--muted)' : '');
    const v = document.createElement('span'); v.textContent = val;
    v.style.cssText = 'flex:0 0 auto;font-variant-numeric:tabular-nums' + (cls === 'bad' ? ';color:var(--bad)' : '');
    r.append(t, v); return r;
  };
  for (const c of a.contributors) list.appendChild(line(c.title, a.fn === 'count' ? '✓' : fmtN(c.value)));
  if (!a.contributors.length) { const p = document.createElement('p'); p.style.cssText = 'color:var(--muted);font-size:var(--fs-md)'; p.textContent = `No point below carries a numeric ${a.prop} yet.`; list.appendChild(p); }
  ioCard.appendChild(list);

  if (a.fn !== 'count' && a.contributors.length) {
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;justify-content:space-between;font-weight:600;margin-top:8px;font-variant-numeric:tabular-nums';
    const lbl = document.createElement('span'); lbl.textContent = a.fn === 'avg' ? 'Average' : a.fn === 'min' ? 'Lowest' : a.fn === 'max' ? 'Highest' : 'Total';
    const val = document.createElement('span'); val.textContent = formatMathDisplay(a.result, m.expr, shown);
    foot.append(lbl, val); ioCard.appendChild(foot);
  }

  if (a.missing.length) {
    const warn = document.createElement('div');
    warn.style.cssText = 'margin-top:14px;padding:9px 12px;border-radius:var(--r-sm);background:color-mix(in srgb,var(--bad) 12%,transparent);font-size:var(--fs-md)';
    const h = document.createElement('div'); h.style.cssText = 'font-weight:600;margin-bottom:3px;color:var(--bad)';
    h.textContent = `${a.missing.length} point${a.missing.length === 1 ? '' : 's'} here ${a.missing.length === 1 ? 'is' : 'are'} not counted`;
    warn.appendChild(h);
    for (const mr of a.missing) {
      const l = document.createElement('div'); l.style.cssText = 'display:flex;justify-content:space-between;gap:10px;color:var(--muted);padding:1px 0';
      const t = document.createElement('span'); t.textContent = mr.title; t.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      // #1284: name the AMOUNT a scope-excluded point is hiding, not just that it has none itself.
      const note = auditHiddenNote(mr.hidden);
      const w = document.createElement('span'); w.textContent = note ? mr.reason + ', ' + note : mr.reason;
      w.style.cssText = 'flex:0 0 auto';
      if (note) w.style.color = 'var(--bad)';   // the misleading half is the one worth the loud colour
      l.append(t, w); warn.appendChild(l);
    }
    // #1284: and name the fix, in the same words the empty-rollup tip uses (P1: one widener, one
    // phrasing). Only when something is actually hidden — a genuinely unpriced row needs a value,
    // not a wider scope.
    if (a.hiddenTotal) {
      const fix = document.createElement('div');
      fix.style.cssText = 'margin-top:6px;color:var(--muted)';
      fix.textContent = `Add ", subtree" to include every level below (like ${a.fn}(${a.prop}, subtree)).`;
      warn.appendChild(fix);
    }
    ioCard.appendChild(warn);
  }
  shell.mountFooter([{ key:'close', role:'dismiss', label:'Close' }]);
}

// Toggle every spoiler block rendered under a node — the keyboard twin of clicking one. A
// node's `>!` groups may render as more than one block; the menu reveals/hides them together
// (a single "read the hidden text on this point" action). Display-state only, like a click.
function toggleSpoilersOf(nodeId) {
  const content = document.querySelector(`.node-content[data-id="${nodeId}"]`);
  content?.querySelectorAll('.md-spoiler').forEach(toggleSpoiler);
}

function showBulletPopup(nodeId, bulletEl, opts = {}) {
  clearTimeout(bpopTimer);
  clearTimeout(bpopShowTimer);   // any pending hover-show is now moot
  const node = nodeById(nodeId);
  if (!node) return;
  // The Pills section is collected from node.text, and reaching a point with the KEYBOARD means
  // focusing it, which unfolds its pills (`[[dice:key]]` becomes `{2d6}`), so collectPillActions
  // would find no tokens and the keyboard door to the pill wall would be empty. Commit first, then
  // collect, so the rows are read from folded text.
  // Scoped to THIS point (activeContentId === nodeId): a hover over some OTHER point's bullet must
  // never commit an edit in progress somewhere else.
  if (activeContentId === nodeId) {
    commitActiveEdit();
    // exitEdit may rebuild the row, so re-resolve the anchor rather than positioning against a
    // detached element.
    bulletEl = document.querySelector(`.node-content[data-id="${nodeId}"]`)?.closest('.node-row')?.querySelector('.bullet') || bulletEl;
  }
  bpop.innerHTML = ''; bpop.dataset.id = nodeId; bpop.dataset.pill = opts.pillScope ? '1' : '';
  if (opts.keyboard || opts.pillScope) bpop.dataset.asked = nodeId;
  else if (bpop.dataset.asked !== nodeId) bpop.dataset.asked = '';   // it was asked for on another point
  // Which point to send focus back to when the menu is closed by keyboard (Escape).
  // Only set when opened from the keyboard — mouse hover must not steal focus.
  bpopReturnFocus = opts.keyboard ? nodeId : null;

  // A base is a special structured object: no type switcher (it can't be turned into
  // another block type), and its menu leads with the base ops before the shared
  // node actions.
  const isBase = node.type === 'base';

  // Full menu vs lean-hover: a keyboard / touch / Shift+F10 open, where this
  // menu is the user's whole toolbar — always shows everything. A GUIDED/STANDARD hover shows the
  // primary rows and remembers a "More actions" expand for the session (bpopExpanded). A LEAN hover
  // is severely reduced to the four lean-tier ops (Zoom/Collapse, Note, Dates, Delete); "More
  // actions" reveals the rest for THIS open only (opts.expand), never sticky, so lean stays lean.
  const full = opts.keyboard || IS_TOUCH || opts.expand || (bpopExpanded && !isLean());
  const leanCollapsed = isLean() && !full;

  // #1116: a menu opened FROM a pill is about that pill. The heading type-switcher and the
  // "More actions" expander are point-level chrome and would bury the three rows the user came for.
  if (!isBase && !leanCollapsed && !opts.pillScope) {
    // type switcher row
    const typeRow = document.createElement('div');
    typeRow.className = 'bpop-types';
    BLOCK_CMDS.filter(c => c.turn).forEach(cmd => {
      const btn = document.createElement('div');
      btn.className = 'bpop-type' + (node.type === cmd.id ? ' cur' : '');
      setIcon(btn, { fa:cmd.fa, fb:cmd.icon });
      btn.title = cmd.label;
      btn.setAttribute('role', 'menuitem');
      btn.setAttribute('tabindex', '-1');
      btn.setAttribute('aria-label', 'Turn into ' + cmd.label);
      // A type-switch from a MOUSE-opened menu is a display-mode gesture: it should show
      // the RESULT, not re-enter edit mode on the raw `- [ ]` / `#KW` source. Pass
      // display:true so applyBlockCmd renders without re-focusing. A KEYBOARD open keeps
      // the caret in the point (that flow navigates by keeping focus), so it re-enters.
      btn.addEventListener('mousedown', e => { e.preventDefault(); applyBlockCmd(cmd.id, nodeId, null, null, { display: !opts.keyboard }); hideBpop(); });
      typeRow.appendChild(btn);
    });
    bpop.appendChild(typeRow);
  }

  // Actions, grouped into labelled sections. Each row carries a `sec` (the section it
  // belongs to); rows are bucketed and rendered under a sticky, clickable heading
  // (grouping keeps the long list scannable — the felt density was structure, not
  // length). Section order is fixed so the menu reads the same on every point.
  //
  // `prim` marks the everyday actions. A HOVER open shows only the primary rows plus a
  // "More actions" expander (the desktop density fix); a keyboard / touch / Shift+F10
  // open — where this menu is the user's whole toolbar — always shows everything. The
  // pill rows are also always shown on a full open, since they're the only keyboard/AT
  // path to re-roll a pill.
  const actions = [
    node.type === 'para'
      ? { sec:'Navigate', prim:true, lean:true, icon:{ fa:'fa-solid fa-magnifying-glass-plus', fb:'⊙' }, label: node.folded ? 'Show the full paragraph' : 'Collapse to first line', fn: () => { toggleFold(nodeId); hideBpop(); } }
      : { sec:'Navigate', prim:true, lean:true, icon:{ fa:'fa-solid fa-magnifying-glass-plus', fb:'⊙' }, label:'Zoom into',  fn: () => { zoomInto(nodeId); hideBpop(); } },
    { sec:'Navigate', prim:true, icon:{ fa:'fa-solid fa-link', fb:'🔗' }, label:'Copy link', fn: () => { copyNodeLink(nodeId); hideBpop(); } },
    { sec:'Navigate', prim:true, icon:{ fa:'fa-solid fa-table-cells-large', fb:'▤' },
      label: node.cards ? 'Show children as an outline' : 'Show children as cards',
      // The board lives in the zoom view, so this zooms in as well: from the outline the useful
      // action is "put me on that board", not "set a flag I cannot see the effect of".
      fn: () => { hideBpop(); const n = nodeById(nodeId); if (!n) return;
                  pushUndo(); n.cards = !n.cards || undefined; markDirty();
                  if (focusedId !== nodeId) zoomInto(nodeId); else render(); } },
    { sec:'Annotate', prim:true, lean:true, icon:{ fa:'fa-solid fa-pen', fb:'≡' }, label: node.note ? 'Edit note' : 'Add note',
      fn: () => { hideBpop(); openNoteEditor(nodeId); } },
    { sec:'Annotate', prim:true, lean:true, icon: DUE_ICON, label: (node.props || []).some(p => { const k = p.key.toLowerCase(); return k === 'due' || k === 'start'; }) ? 'Edit dates' : 'Set dates',
      fn: () => { hideBpop(); openDueDateDialog(nodeId); } },
    { sec:'Annotate', icon:{ fa:'fa-solid fa-calendar-days', fb:'🗓' }, label:'Repeating dates…',   // #1297: generate a dated series (succession planting, recurring deadlines)
      fn: () => { hideBpop(); openDateSeriesDialog(nodeId); } },
    { sec:'Annotate', icon: CHECK_ICON, label: (node.props || []).some(p => p.key.trim().toLowerCase() === CHECK_KEY) ? 'Edit check' : 'Add check',
      fn: () => { hideBpop(); openCheckDialog(nodeId); } },
    { sec:'Annotate', icon: ALIAS_ICON, label: aliasesOf(node).length ? 'Edit aliases' : 'Add alias',
      fn: () => { hideBpop(); openAliasDialog(nodeId); } },
    { sec:'Annotate', prim:true, lean:true, icon: PROPS_ICON, label: node.props?.length ? 'Edit properties' : 'Add property',   // #1281: above the fold — the no-syntax "put a number on this bullet" door
      fn: () => { hideBpop(); openPropsDialog(nodeId); } },
    { sec:'Organize', icon:{ fa:'fa-solid fa-arrow-right-arrow-left', fb:'⇄' }, label:'Refile…',
      fn: () => { hideBpop(); openRefileDialog(nodeId); } },
    { sec:'Organize', prim:true, icon:{ fa:'fa-solid fa-arrow-up',   fb:'↑' }, label:'Move up',   fn: () => { moveNode(nodeId,-1, !IS_TOUCH); hideBpop(); } },   // #1881: a long-press move stays out of edit
    { sec:'Organize', prim:true, icon:{ fa:'fa-solid fa-arrow-down', fb:'↓' }, label:'Move down', fn: () => { moveNode(nodeId, 1, !IS_TOUCH); hideBpop(); } },
    { sec:'More', icon: TEMPLATE_ICON, label:'Save as template',
      fn: () => { hideBpop(); openSaveTemplateDialog(nodeId); } },
    { sec:'More', icon: PACK_ICON, label:'Add to a pack…',
      fn: () => { hideBpop(); openAddToPackDialog(nodeId); } },
    { sec:'More', icon:{ fa:'fa-solid fa-file-export', fb:'M' }, label:'Export to Markdown',
      fn: () => { hideBpop(); const n = nodeById(nodeId); if (n) exportNodesToMarkdown([n]); } },
    // #1310: on a section whose rows carry properties, offer a .csv export (the grid an accountant opens).
    // table-view-proposal.md slice 1: the keyboard door onto + Table view (that door is tabindex -1,
    // like + Add, whose keyboard route is /addrow). Same gate, same creator.
    ...((tv => tv ? [{ sec:'More', icon:{ fa:'fa-solid fa-table-cells', fb:'▦' }, label:'Show list as table view',
      fn: () => { hideBpop(); createListTableView(tv.list, tv.cols); } }] : [])(tableViewListFor(node, parentOf(nodeId), knownStates(root)))),
    ...(sectionToCsvRows(node, knownStates(root)) ? [{ sec:'More', icon:{ fa:'fa-solid fa-table-cells', fb:'⇥' }, label:'Export table to CSV',
      fn: () => { hideBpop(); exportSectionCsv(nodeId); } }] : []),
    // #954: keep scaffolding (variable declarations, planning notes) out of a SHARED copy. The flag
    // skips this point AND its subtree in all three lossy exports — Markdown and text skip inside
    // their own emit walks, the self-contained HTML export prunes the tree before toOpml sees it.
    // Only the OPML save (the canonical backup) and the in-app view keep everything, which is what
    // makes the flat label "Exclude from export" true as written.
    { sec:'More', icon:{ fa:'fa-solid fa-file-export', fb:'M' },
      label: node.noexport ? 'Include in export' : 'Exclude from export',
      fn: () => {
        hideBpop(); const n = nodeById(nodeId); if (!n) return;
        if (n.noexport) delete n.noexport; else n.noexport = true;
        markDirty(); render();
        flashHint(n.noexport ? 'Excluded from every export. Your OPML save still keeps it.' : 'Included in export');
      } },
    { sec:'More', icon:{ fa:'fa-solid fa-inbox', fb:'⤓' },
      label: (() => { const s = inboxSlotOf(nodeId); const next = (root.inboxes || []).length + 1;
        return s ? `Remove from inbox ${s === 10 ? '0' : s}` : (next <= MAX_INBOXES ? `Set as inbox ${next === 10 ? '0' : next}` : 'Inboxes full (10)'); })(),
      fn: () => {
        hideBpop();
        const s = inboxSlotOf(nodeId);
        if (s) { removeInboxSlot(s); flashHint(`Removed from inbox ${s === 10 ? '0' : s}`); }
        else { const next = (root.inboxes || []).length + 1; if (next <= MAX_INBOXES) { setInboxSlot(next, nodeId); flashHint(`Inbox ${next === 10 ? '0' : next} set to ` + crumbLabel(node)); } }
      } },
    { sec:'More', icon:{ fa:'fa-solid fa-book', fb:'📓' },
      label: root.journal?.targetId === nodeId ? 'Unset as journal home' : 'Set as journal home',
      fn: () => {
        hideBpop();
        if (root.journal?.targetId === nodeId) {
          root.journal = { mode: root.journal?.mode || 'append', targetId: null };
          markDirty(); flashHint('Journal home cleared');
        } else {
          root.journal = { mode: root.journal?.mode || 'append', targetId: nodeId };
          markDirty(); flashHint('Journal home set to ' + crumbLabel(node));
        }
      } },
    // #918: make THIS point the roll-log home, and turn logging on so rolls start landing here.
    { sec:'More', icon:{ fa:'', fb:'⚄' },
      label: root.rollLog?.targetId === nodeId ? 'Unset as roll-log home' : 'Log random results here',
      fn: () => {
        hideBpop();
        if (root.rollLog?.targetId === nodeId) {
          root.rollLog = { on: !!root.rollLog?.on, targetId: null };
          markDirty(); flashHint('Roll-log home cleared (logging stays ' + (root.rollLog.on ? 'on' : 'off') + ')');
        } else {
          root.rollLog = { on: true, targetId: nodeId };
          markDirty(); flashHint('Logging rolls to ' + crumbLabel(node));
        }
      } },
    // #653: bind this subtree as the IN-WORLD LOG — every date inside it reads the campaign's own
    // calendar, while the journal + rest of the doc stay Gregorian. Needs a custom calendar defined
    // first (File then Custom calendar); the row explains that when none exists. #652 builds the
    // dated game-log strip on top of this binding.
    { sec:'More', icon:{ fa:'fa-solid fa-hourglass-half', fb:'⧗' },
      label: root.gamelog?.targetId === nodeId ? 'Unset chronicle' : (activeCalendar() ? 'Set as chronicle' : 'Chronicle (needs a custom calendar)'),
      fn: () => {
        hideBpop();
        if (root.gamelog?.targetId === nodeId) {
          root.gamelog = null;
          markDirty(); render(); flashHint('Chronicle unset. Its dates read the regular calendar again.');
          return;
        }
        const cal = activeCalendar();
        if (!cal) { flashHint('Define a custom calendar first: File then Custom calendar.'); return; }
        pushUndo();
        const cid = cal.id || 'custom';
        root.calendars = { ...(root.calendars || {}), [cid]: cal };   // register the doc's calendar as a named one to bind against
        root.gamelog = { targetId: nodeId, calendarId: cid };
        markDirty(); render();
        flashHint('Chronicle set to ' + (cal.name || 'the custom calendar') + '. Its dates now read in that calendar.');
      } },
    { sec:'Danger', prim:true, lean:true, icon:{ fa:'fa-solid fa-trash-can',  fb:'✕' }, label:'Delete',
      fn: isBase ? () => { hideBpop(); deletePointConfirmed(nodeId); } : () => { deleteNode(nodeId); hideBpop(); },
      danger:true },
  ];
  if (isBase && node.qbase) {
    // Query base: the query is the source of truth, so 'Edit query' replaces the
    // markdown/TBLFM ops; Copy as Markdown freezes the computed grid (titles baked in).
    actions.unshift(
      { sec:'Base', icon:{ fa:'fa-solid fa-magnifying-glass', fb:'\u{1F50D}' }, label:'Edit query',
        fn: () => { hideBpop(); editQBase(node); } },
      { sec:'Base', icon:{ fa:'fa-solid fa-file-export', fb:'↧' }, label:'Copy as Markdown',
        fn: () => {
          const m = mtModel(node);
          const md = serializeTable({ aligns: m.aligns, rows: m.rows })
            .replace(/\[\[#([a-z0-9]+)\]\]/gi, (_, tid) => {
              const tn = nodeById(tid);
              return (tn && stripMd(textForDisplay(tn))) || '(untitled)';
            });
          copyTextToClipboard(md, 'Copied as Markdown', clipboardFailMessage('table')); hideBpop();
        } },
    );
  } else if (isBase) {
    // Base copy ops lead the menu, before the shared actions.
    actions.unshift(
      { sec:'Base', icon:{ fa:'fa-solid fa-pen', fb:'✎' }, label:'Edit as Markdown',
        fn: () => {
          hideBpop();
          const content = document.querySelector(`.node-content[data-id="${nodeId}"]`);
          if (content) { enterEdit(content, node); content.focus(); }
        } },
      { sec:'Base', icon:{ fa:'fa-solid fa-file-export', fb:'↧' }, label:'Copy as Markdown',
        fn: () => { copyTextToClipboard(baseFrozenMarkdown(node.text), 'Copied as Markdown', clipboardFailMessage('table')); hideBpop(); } },
      { sec:'Base', icon:{ fa:'fa-solid fa-calculator', fb:'∑' }, label:'Copy with formulas',
        fn: () => { copyTextToClipboard(baseRecipeMarkdown(node.text), 'Copied with formulas', clipboardFailMessage('table')); hideBpop(); } },
      // Variable base (bases-direction §7b): the front door for projecting rows as
      // document variables. Authored bases only (this arm never runs for a query base).
      { sec:'Base', icon:{ fa:'fa-solid fa-dollar-sign', fb:'$' },
        label: node.varbase ? 'Variable names' : 'Use rows as variables',
        fn: () => { hideBpop(); openVarBaseDialog(node); } },
      ...(node.varbase ? [{ sec:'Base', icon:{ fa:'fa-solid fa-xmark', fb:'✕' }, label:'Stop using rows as variables',
        fn: () => { hideBpop(); pushUndo(); delete node.varbase; markDirty(); refreshTable(node); flashHint('Rows no longer declare variables.'); } }] : []),
    );
  }
  // A non-base point that contains a static markdown table gets the §6 promote door
  // here too (the menu path, beside the table's hover "▦ base" button) so the action
  // is discoverable and rides the bullet popup's keyboard plan (UXP-14).
  if (!isBase) {
    const tr = findFirstTableRange(node.text);
    if (tr) actions.push({
      sec:'Organize', icon: { fa:'fa-solid fa-table-cells', fb:'▦' }, label: 'Convert table to base',
      fn: () => { hideBpop(); promoteStaticTable(node, tr.l0, tr.l1); },
    });
  } else {
    // The one settings surface: view + rows shown are chrome buttons on the widget, and
    // the menu hub lists them too, so every whole-base setting
    // is reachable from the base menu (prim so a hover open shows the door as well).
    actions.push({
      sec:'Base', prim:true, icon: { fa:'fa-solid fa-table-list', fb:'▤' },
      label: 'View & rows shown',
      fn: () => { hideBpop(); showBaseSettingsMenu(node, bulletEl); },
    });
    // IA-1 (identity §3b): the exit verb. A base can always become plain text again —
    // the reversible-structure guarantee. Primary + a clear icon so leaving is as
    // discoverable as entering (the way IN, "Convert table to base", is prominent).
    actions.push({
      sec:'Base', prim:true, icon: { fa:'fa-solid fa-file-lines', fb:'≡' },
      label: 'Convert to text',
      fn: () => { hideBpop(); convertBaseToText(nodeId); },
    });
    // #811: per-column ops from the bullet menu too. The header's own doors need a
    // pointer on the header; this one rides the menu every input method can open
    // (touch long-press on the bullet included). #1707: a query base too (showQColPanel).
    actions.push({
      sec:'Base', prim:true, icon: { fa:'fa-solid fa-table-cells', fb:'▥' },
      label: 'Column options',
      fn: () => { hideBpop(); showBaseColumnsMenu(node, bulletEl); },
    });
  }
  // Todo nodes: a "Set state…" action opens the same picker (so a plain/no-keyword
  // todo can become NEXT etc. — the badge target only exists once a keyword is set).
  if (node.type === 'todo') {
    actions.push({
      sec:'Annotate', icon: { fa:'fa-solid fa-square-check', fb:'◔' },
      label: 'Set state / priority…',
      fn: () => { showTodoPicker(nodeId, bulletEl); },
    });
  }
  if (node.children.length >= 2) {
    actions.push({
      sec:'Organize', icon: { fa:'fa-solid fa-arrow-down-wide-short', fb:'⇅' },
      label: 'Sort children by state / priority',
      fn: () => { pushUndo(); node.children.sort((a,b) => compareTodo(a.text, b.text)); markDirty(); render(); hideBpop(); },
    });
    // Sort children by date properties (only when ≥1 child carries the prop)
    for (const [key, icon] of [['due', '📅'], ['start', '📅']]) {
      if (node.children.some(c => (c.props || []).some(p => p.key.toLowerCase() === key))) {
        const label = key === 'due' ? 'Sort children by due date' : 'Sort children by start date';
        actions.push({
          sec:'Organize', icon: { fb:icon },
          label,
          fn: () => { pushUndo(); sortChildrenByProp(node, key); markDirty(); render(); hideBpop(); },
        });
      }
    }
    // Sort alphabetically
    actions.push({
      sec:'Organize', icon: { fa:'fa-solid fa-arrow-up-a-z', fb:'⇵' },
      label: 'Sort children A–Z',
      fn: () => { pushUndo(); node.children.sort((a,b) => (textForDisplay(a)||'').localeCompare(textForDisplay(b)||'')); markDirty(); render(); hideBpop(); },
    });
  }
  // Inline-artifact (pill) actions (C4): the pill wall is keyboard-reachable only by
  // landing focus on a tabindex=-1 pill, which a sighted keyboard-only user can't do. So
  // surface each pill's action (re-roll/advance/re-sample + edit) here, in the keyboard
  // hub that opens on Shift+F10. Generators get a primary re-roll row; everything gets an
  // edit row. A short label suffix (the expr/result) disambiguates multiple pills. Pill
  // fns don't self-dismiss, so wrap them to close the menu (every other action's fn
  // already calls hideBpop itself — and "Set state…" deliberately re-opens #bpop as a
  // picker, so it must NOT be auto-hidden).
  // #1116: opened FROM a pill, the menu shows only THAT pill's rows. collectPillActions already
  // takes a scope string (the base cell passes one), so a point holding three pills opens the menu
  // for the one under the pointer instead of a wall of nine rows.
  for (const r of collectPillActions(node, opts.pillScope || null)) actions.push({ sec:'Pills', prim:true, ...r, fn: () => { r.fn(); hideBpop(); } });

  // full / leanCollapsed were computed up top (they also gate the type-switcher row). A guided/
  // standard hover shows the primary rows; a lean hover shows only the four lean-tier rows.
  // #1116: a menu opened from a pill is ABOUT that pill, so its rows survive the lean filter -
  // otherwise right-clicking a pill in Lean would open a menu with the pill section missing.
  const shown = opts.pillScope ? actions.filter(a => a.sec === 'Pills')
    : full ? actions : (leanCollapsed ? actions.filter(a => a.lean) : actions.filter(a => a.prim));

  // Render section by section, each under a static uppercase heading. Fixed section
  // order; a section with no rows is skipped. Base ops lead ('Base' — the canonical
  // vocabulary term for the interactive grid object, ux-discipline §1; 'table' is the
  // static markdown form); 'Danger' (Delete) sits last, alone, so it's not adjacent
  // to Move down.
  const SECTION_ORDER = ['Base','Navigate','Annotate','Pills','Organize','More','Danger'];
  const bySec = new Map();
  for (const a of shown) { if (!bySec.has(a.sec)) bySec.set(a.sec, []); bySec.get(a.sec).push(a); }
  for (const sec of SECTION_ORDER) {
    const rows = bySec.get(sec);
    if (!rows || !rows.length) continue;
    const head = document.createElement('div');
    head.className = 'bpop-head';
    head.textContent = sec;
    head.setAttribute('aria-hidden', 'true');   // decorative label; rows carry the semantics
    bpop.appendChild(head);
    for (const { icon, label, fn, danger } of rows) {
      // #1464: each fn owns its own dismissal, but not where focus lands.
      // The row index is read BEFORE the action, because Delete removes the row this is about and
      // bpopRestoreFocus needs it to land on the surviving neighbour instead of <body>.
      const item = mkCmdItem(icon, label, '', () => {
        const back = bpopReturnFocus;
        const rowIdx = [...document.querySelectorAll('.node-content[data-id]')]
          .findIndex(el => el.dataset.id === String(nodeId));
        fn();
        bpopRestoreAfterAction(back, rowIdx < 0 ? null : rowIdx);
      });
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '-1');
      if (danger) item.classList.add('danger');
      bpop.appendChild(item);
    }
  }
  // On a reduced hover, a trailing "More actions" row reveals the rest in place. In guided/standard
  // that reveal is remembered for the session (bpopExpanded), so power users don't re-expand each
  // open; in LEAN it is deliberately transient so the menu returns to its four ops next time.
  if (!full && shown.length < actions.length && !opts.pillScope) {   // #1116: not on a pill-scoped menu
    // '⋯' isn't in the FA subset; use the unicode glyph directly (the conventional
    // "more" mark) rather than rebuild the font for one decorative icon.
    const more = mkCmdItem({ fa:'', fb:'⋯' }, 'More actions', '', () => {
      if (!isLean()) bpopExpanded = true;   // guided/standard: remember for the session; lean: this-open only
      showBulletPopup(nodeId, bulletEl, { ...opts, expand: true });   // re-render the same menu, now full
    });
    more.className += ' bpop-more';
    more.setAttribute('role', 'menuitem');
    more.setAttribute('tabindex', '-1');
    // No aria-expanded: this isn't a disclosure toggle for a child region — activating it
    // re-renders the whole menu full and the row itself is gone, so it's a plain action
    // that reveals more items, like any other menuitem.
    bpop.appendChild(more);
  }

  const rect = bulletEl.getBoundingClientRect();
  bpop.style.left = (rect.right + 4) + 'px';
  bpop.style.top  = rect.top + 'px';
  bpop.style.maxHeight = '';
  bpop.scrollTop = 0;   // reused element: start each open at the top
  bpop.classList.add('on');
  requestAnimationFrame(() => {
    bpop.style.left = '0px';   // its natural width, not one the edge squeezed
    const w = bpop.offsetWidth, right = rect.right + 4, left = rect.left - w - 4;
    // Beside the bullet. A phone may have room on neither side: then under or over it, never on it, or
    // the finger that opened the menu presses a row of it on the way up.
    if (right + w > window.innerWidth - 8 && left < 8) settlePopup(bpop, rect, 4);
    else {
      bpop.style.left = (right + w > window.innerWidth - 8 ? left : right) + 'px';
      // On touch the quick bar (or, mid-edit, the edit bar) owns the last ~53px, and Delete is the last
      // row and the only touch route to deleting a point.
      bpop.style.top = Math.max(8, Math.min(rect.top, usableBottom() - bpop.offsetHeight)) + 'px';
    }
    // Keyboard open: move focus into the menu (first item). Hover open never steals focus.
    if (opts.keyboard) bpop.querySelector('.bpop-type, .cmd-item')?.focus();
  });
}
function scheduleBpopHide() { bpopTimer = setTimeout(hideBpop, 300); }
function hideBpop() { bpop.classList.remove('on'); bpop.dataset.asked = ''; }
// The point whose menu someone is IN or asked for, for a shortcut pressed there. Not one that a resting mouse opened.
function menuPointId() {
  const id = bpop.classList.contains('on') && bpop.dataset.id;
  return id && (bpop.contains(document.activeElement) || bpop.dataset.asked === id) ? id : null;
}
// #1211: set by a mousedown inside #bpop (whose items act + hideBpop on the down-press). The trailing
// click then has no menu under it and would fall through to the toolbar/canvas; swallow exactly that
// one click in the capture phase, before any target handler (roll-log toggle, a point) can run. A
// one-shot flag, cleared on the click it consumes and by a timeout backstop for a mousedown that
// never produces a click (a drag off the menu).
let _bpopSwallowClick = false;
let _bpopSwallowTimer = 0;
document.addEventListener('mousedown', () => { clearTimeout(_bpopSwallowTimer); _bpopSwallowTimer = setTimeout(() => { _bpopSwallowClick = false; }, 800); }, true);
document.addEventListener('click', e => {
  if (_bpopSwallowClick && !e.target.closest('#bpop')) {   // the fall-through click from a just-acted menu item
    _bpopSwallowClick = false;
    e.preventDefault(); e.stopPropagation();
    return;
  }
  _bpopSwallowClick = false;   // a legitimate click inside #bpop (or any other) ends the one-shot
}, true);
document.addEventListener('click', e => {
  // .todo-state/.todo-prio open the picker on mousedown; ignore the trailing click
  // so it doesn't immediately dismiss the popover it just opened.
  // #node-sel-bar: the State / Turn-into buttons open the popover; ignore that click too.
  if (!e.target.closest('#bpop') && !e.target.closest('.bullet') && !e.target.closest('.todo-state,.todo-prio') && !e.target.closest('#node-sel-bar')) hideBpop();
});

// Compact state + priority picker for a todo node. Reuses the #bpop element (so
// touch + positioning + outside-click dismiss all come for free). One click sets
// the value directly via the setTodoState/setTodoPriority cores — no cycling.
function showTodoPicker(nodeId, anchorEl, targets = null) {
  clearTimeout(bpopTimer);
  const node = targets ? targets[0] : nodeById(nodeId);
  if (!node || node.type === 'base') return; // any text point can take a state keyword
  const applyList = (targets || [node]).filter(n => n.type !== 'base');
  const { keyword, priority } = parseTodo(node.text);
  bpop.innerHTML = ''; bpop.dataset.id = nodeId ?? '';

  // The chips mutate the anchor's text; for a bulk selection mirror the same write
  // onto every selected point so they all take the chosen state/priority.
  // Snapshot BEFORE the writes, and inside writeAll so both chip groups (state and priority) are
  // covered by the one line: a chip click mutates every point in applyList, so a single whole-tree
  // snapshot taken here keeps a bulk state change one undo unit. Unconditional, like every other
  // display-mode mutation: pushUndo's own flushActiveTextEdit() no-ops when nothing is being edited,
  // and commits the in-flight typing as its own entry when another point IS being edited.
  const writeAll = mutate => { pushUndo(); for (const t of applyList) t.text = mutate(t.text); };

  const apply = () => {
    // type + checked are derived hints — re-derive from the text the picker wrote
    let hiddenCount = 0;
    for (const t of applyList) {
      const wasDone = t.checked;
      t.type = deriveTypeFromText(t.text) || (t.type === 'todo' ? 'ul' : t.type);
      commitTodoDone(t, wasDone, flashHint);   // #1502: a repeating point rolls forward here too
      if (!wasDone && t.checked && !isVisible(t)) hiddenCount++;   // a rescheduled one is open, so never counted
    }
    // #1411: where the row SITS, read before the render that may remove it (see bpopRestoreFocus).
    const rowIdx = [...document.querySelectorAll('.node-content[data-id]')]
      .findIndex(el => el.dataset.id === (targets ? node.id : nodeId));
    markDirty(); render(); hideBpop();
    // #1411: give focus back to the point, exactly as Escape does. The picker TOOK focus onto a
    // chip when it opened (both doors), so returning it is not a steal -- and landing in the point
    // is also what reports the change to a screen reader, since the row now reads "#TODO Buy the
    // tickets". Ordered after render(), which rebuilt the row this is looking for.
    bpopRestoreFocus(rowIdx < 0 ? null : rowIdx);
    // P4: a state that just hid one or more rows must say so, never vanish silently.
    if (hiddenCount === 1) flashHint('Done, now hidden. Turn on Show done to view it.');
    else if (hiddenCount > 1) flashHint(hiddenCount + ' done, now hidden. Turn on Show done to view them.');
  };

  // States — sequence-aware: offer the states of the node's keyword's sequence
  // (a Flow node gets BACKLOG/DOING/…); no keyword → the default to-do set.
  const seq = sequenceForKeyword(keyword) || DEFAULT_SEQUENCE;
  const stGroup = document.createElement('div');
  stGroup.className = 'tp-group';
  stGroup.innerHTML = `<div class="tp-label">${escHtml(seq === DEFAULT_SEQUENCE ? 'State' : seq.name + ' state')}</div>`;
  const stChips = document.createElement('div');
  stChips.className = 'tp-chips';
  [['', '—'], ...seq.states.map(s => [s, s])].forEach(([val, label]) => {
    const chip = document.createElement('div');
    chip.className = 'tp-chip' + (val === '' ? ' tp-none' : '') + (keyword === val ? ' cur' : '');
    chip.textContent = label;
    chip.setAttribute('role', 'menuitemradio');          // UXP-56: keyboard-operable picker chips
    chip.setAttribute('tabindex', '-1');
    chip.setAttribute('aria-checked', String(keyword === val));
    chip.setAttribute('aria-label', val === '' ? 'No state' : ('State ' + val));
    chip.addEventListener('mousedown', e => { e.preventDefault(); writeAll(t => setTodoState(t, val)); apply(); });
    stChips.appendChild(chip);
  });
  stGroup.appendChild(stChips);
  bpop.appendChild(stGroup);

  // Priorities: — / A / B / C (only meaningful with a keyword; disabled-looking otherwise)
  const prGroup = document.createElement('div');
  prGroup.className = 'tp-group';
  prGroup.innerHTML = '<div class="tp-label">Priority</div>';
  const prChips = document.createElement('div');
  prChips.className = 'tp-chips';
  [[null, '—'], ...TODO_PRIOS.map(p => [p, p])].forEach(([val, label]) => {
    const chip = document.createElement('div');
    chip.className = 'tp-chip' + (val === null ? ' tp-none' : '') + (priority === val ? ' cur' : '');
    chip.textContent = label;
    chip.style.opacity = keyword ? '' : '.4';
    chip.setAttribute('role', 'menuitemradio');          // UXP-56
    chip.setAttribute('tabindex', '-1');
    chip.setAttribute('aria-checked', String(priority === val));
    chip.setAttribute('aria-label', val === null ? 'No priority' : ('Priority ' + val));
    if (!keyword) chip.setAttribute('aria-disabled', 'true');   // priority needs a state first
    chip.addEventListener('mousedown', e => {
      e.preventDefault();
      if (!keyword) return; // no priority without a state
      writeAll(t => setTodoPriority(t, val)); apply();
    });
    prChips.appendChild(chip);
  });
  prGroup.appendChild(prChips);
  bpop.appendChild(prGroup);

  const rect = anchorEl.getBoundingClientRect();
  bpop.classList.add('on');
  placePopup(bpop, rect);
  // UXP-56: make the picker a real keyboard menu — move focus to the current (or first) chip and
  // arm Esc-restore (the shared #bpop keydown handler also navigates .tp-chip).
  bpopReturnFocus = nodeId;
  requestAnimationFrame(() => { (bpop.querySelector('.tp-chip.cur') || bpop.querySelector('.tp-chip'))?.focus(); });
}
