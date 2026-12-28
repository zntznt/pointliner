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

// Keep the toolbar Command-browser button's pressed state in sync with the modal.
function syncBuilderBtn() {
  const btn = document.getElementById('btn-builder');
  if (!btn) return;
  const on = ioCard.classList.contains('builder-open');
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('active', on);
}

// The builder's visible front door (UXP-178): open it WITHOUT a typed /@{ trigger, from the
// toolbar button, the /builder verb, or Ctrl/Cmd+K — in any verbosity tier (explicit intent is
// honored regardless of the Guided-only typed-trigger gate). It resolves the point the user means,
// enters edit with the caret at END of text, and sets builderState.offset there with query:'', so the
// shared strip removes nothing (it slices past the end) — see openBuilder/applyBuilder.
function launchBuilder() {
  if (ioCard.classList.contains('builder-open')) {   // toggle off: a cancel, but its own search is dropped, not handed back
    if (!builderState?.trigger) document.querySelector('.builder-search').value = '';
    closeBuilder(true); return;
  }
  let id = captureCurrentPointId();                              // active edit → row cursor → anchor
  if (!id) id = root.children[0] && root.children[0].id;         // fallback: the first point
  const node = id && nodeById(id);
  if (!node) { flashHint('Add a point first, then open the command browser'); return; }
  if (node.type === 'base') { flashHint('Open All commands from a text point'); return; }
  const el = document.querySelector(`.node-content[data-id="${id}"]`);
  if (!el) return;
  armChromeReturn();
  const back = chromeReturn?.id === id ? chromeReturn.offset : null;   // where a cancel puts the caret
  if (!el.dataset.editing) enterEdit(el, node);
  el.focus();
  const end = editableText(el).length;
  try { setCaretByOffset(el, end); } catch (_) {}
  builderState = { nodeId: id, content: el, trigger: null, offset: end, query: '', rawArg: '', back };
  openBuilder(null);
}

function openBuilder(trigger) {
  if (!builderState) return;
  // Re-entrancy guard: if the builder is already open (e.g., IME composition fires
  // input event while builder is active), don't rebuild and destroy user state.
  if (ioCard.classList.contains('builder-open')) return;
  // Hide inline menus — the builder replaces them
  hideSlashMenu(); hideBraceMenu();
  armChromeReturn();
  ioCard.classList.add('builder-open');
  ioCard.setAttribute('aria-label', 'All commands');
  ioCard.setAttribute('aria-labelledby', 'builder-title');   // UXP-181
  syncBuilderBtn();
  const cmds = builderCmdPool(trigger);
  // Seed the filter with the query the trigger already consumed (checkSlash passes it in
  // builderState.query). MID-LINE the #1108 guard suppresses the bare trigger, so the FIRST word
  // character is what opens the builder; it lands in node.text and, with an empty filter, `/note`
  // would filter on "ote" and Enter would pick Quote. (#1396)
  //
  // rawArg is deliberately NOT folded in here: it is carried separately on builderState and re-joined
  // by the apply path, and doubling it would re-introduce the ":value" twice.
  let filterQ = (builderState && builderState.query) || '';
  // trigger === null is the front-door launch (toolbar / verb / Ctrl+K): show every command.
  const title = trigger === '/' ? 'Point commands' : trigger === '@' ? 'Insert commands'
              : trigger === '{' ? 'Pill picker' : 'All commands';

  ioCard.innerHTML =
    '<div class="builder-wrap">' +
      '<div class="builder-header" role="search">' +
        '<span class="builder-title" id="builder-title" role="heading" aria-level="2">' + escHtml(title) + '</span>' +
        '<button type="button" class="guide-close close-btn" title="Close (Esc)" aria-label="Close commands"></button>' +
        '<span class="builder-search-wrap">' +
          '<input class="guide-search builder-search" type="search" placeholder="' + (IS_TOUCH ? 'Search commands…' : 'Search commands. Enter to insert') + '" aria-label="Search commands" data-first>' +
          '<span class="builder-search-ghost" aria-hidden="true"></span>' +
        '</span>' +
        '<button class="builder-insert-btn" type="button" aria-label="Insert selected command">Insert</button>' +
      '</div>' +
      '<div class="builder-body">' +
        '<div class="builder-nav" role="listbox" aria-label="Commands"></div>' +
        '<div class="builder-pane guide-pane" tabindex="-1" role="document" aria-label="Command detail"></div>' +
      '</div>' +
    '</div>';
  // the backdrop is a CANCEL: hand typed text back (#1108); #1024
  dialogSession.open(() => closeBuilder(true), { to: builderState.content });

  const searchEl = ioCard.querySelector('.builder-search');
  const nav = ioCard.querySelector('.builder-nav');
  const pane = ioCard.querySelector('.builder-pane');
  const insertBtn = ioCard.querySelector('.builder-insert-btn');
  const closeBtn = ioCard.querySelector('.guide-close');
  setIcon(closeBtn, { fa: 'fa-solid fa-xmark', fb: '✕' });
  closeBtn.addEventListener('click', () => dialogSession.cancel());
  // Show the seeded query, so the box reads what the user typed. Otherwise the filter and the
  // visible field disagree and the user cannot tell why the wrong command is highlighted. (#1396)
  if (filterQ) searchEl.value = filterQ;

  let activeIdx = 0;
  let liveSuppress = true;   // UXP-173: suppress aria-live announcement on initial render
  // Has the list ALREADY been empty? (#1474) The empty state is announced on the way in, not on
  // every keystroke that leaves it empty. Scoped to this builder session, so re-opening speaks.
  let _builderWasEmpty = false;
  // The command sentence last spoken. Only a different selection, or recovery from empty, is worth
  // saying; re-reading the description under every typed letter is noise. (#1660)
  let _builderLastSaid = null;

  // In Guided (the DEFAULT tier) this search box IS the command line: `/` matches every
  // command, so the builder opens on the trigger char alone and every keystroke after it lands
  // here, not in the point. It therefore has to speak the same `verb:value` grammar the inline
  // menu does (see builderFilterPool). (#1106)
  function visibleCmds() { return builderFilterCmds(cmds, filterQ, (builderState && builderState.trigger) || '/'); }

  function renderNav() {
    const vis = visibleCmds();
    let html = '';
    let lastSection = null;
    vis.forEach((cmd, i) => {
      if (cmd._section !== lastSection) {
        html += '<div class="builder-section-hdr">' + escHtml(cmd._section) + '</div>';
        lastSection = cmd._section;
      }
      // tabindex="-1" makes the option programmatically focusable — without it every
      // item.focus() in the nav/search handlers is a no-op, so arrow-nav never enters the
      // list and the Arrow/Home/End/PageUp/PageDown handler below is unreachable.
      // The row carries its description and typed form, not just its label: Guided is the
      // DEFAULT tier and the one aimed at beginners, and `/` routes it here instead of to
      // #slash-menu, so it must teach at least as much as Standard. Same `.cmd-info` shape the
      // slash menu uses. (UXP-250)
      const typed = cmd.ex ? cmd.ex : (cmd.trigger || '') + cmd.id;
      html += '<div class="builder-item' + (i === activeIdx ? ' active' : '') + '" tabindex="-1" data-i="' + i + '" role="option" aria-selected="' + (i === activeIdx ? 'true' : 'false') + '">' +
        '<span class="cmd-icon"></span>' +
        '<span class="cmd-info">' +
          '<span class="cmd-label">' + escHtml(cmd.label) + '</span>' +
          '<span class="cmd-desc">' + escHtml(cmd.desc || '') + '</span>' +
        '</span>' +
        '<span class="builder-typed">' + escHtml(typed) + '</span>' +
      '</div>';
    });
    if (!html) html = '<div class="builder-no-results">No commands match your search.</div>';
    nav.innerHTML = html;
    nav.querySelectorAll('.cmd-icon').forEach((el, i) => setIcon(el, { fa: vis[i].fa || '', fb: vis[i].icon || vis[i].trigger || '{' }));
  }

  // The empty-state words, read back off the RENDERED node rather than re-spelled, so the
  // announcement cannot drift from what is on screen (the announceOverlayCount precedent). (#1474)
  function builderEmptyMessage() {
    return (nav.querySelector('.builder-no-results')?.textContent || 'No commands match your search.').trim();
  }

  function syncActive() {
    const vis = visibleCmds();
    insertBtn.disabled = !vis.length;
    if (activeIdx >= vis.length) activeIdx = Math.max(0, vis.length - 1);
    const items = nav.querySelectorAll('.builder-item');
    items.forEach((it, i) => { it.classList.toggle('active', i === activeIdx); it.setAttribute('aria-selected', String(i === activeIdx)); });
    const active = items[activeIdx];
    if (active) active.scrollIntoView({ block: 'nearest' });
    if (activeIdx < vis.length) {
      // Keep active dialog/form in the pane while browsing — only update
      // when no form is showing (user is viewing GUIDE entries).
      if (!dialogSession.form && !pane.querySelector('.builder-form, .io-foot')) {
        renderBuilderPane(vis[activeIdx]);
      }
    }
    // UXP-173: announce selected command via aria-live (suppressed on initial render)
    if (!liveSuppress) {
      const cmd = vis[activeIdx];
      if (cmd) {
        const msg = builderCmdSay(cmd);
        if (msg !== _builderLastSaid) announce(msg);
        _builderLastSaid = msg;
        _builderWasEmpty = false;
      } else if (!_builderWasEmpty) {
        // The list emptying is a state change: the live region must not keep naming a command
        // that is no longer in the list, over an empty list where Enter does nothing (P4). Only on
        // the TRANSITION into empty: announce() clears and re-sets to force a re-read, so repeating
        // it on every further keystroke would be a stutter. (#1474)
        announce(builderEmptyMessage());
        _builderWasEmpty = true;
        _builderLastSaid = null;   // #1660: recovery names the command again, even the same one
      }
    }
    liveSuppress = false;
  }

  function applyBuilder() {
    const vis = visibleCmds();
    if (!vis.length) return;
    const cmd = vis[activeIdx];
    if (!cmd) return;
    // Another command's form is up and has cut the trigger: put it back, or this one cuts the text after it.
    if (dialogSession.form && dialogSession.form.cmd !== cmd) builderRestoreTrigger();
    // Commands with embedded forms: show the form in the right pane instead
    // of applying immediately. The form's submit handler does the insert + close.
    const formCfg = BUILDER_FORMS[cmd.id] || BUILDER_FORMS['@' + cmd.id];
    if (formCfg) {
      if (formIsUp()) enterPane(); else showBuilderForm(cmd, pane, formCfg);
      return;
    }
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
    // Commands that open the standard dialog harness: render the dialog form
    // in the right pane via openForm so it stays embedded in the builder. A direct insert
    // (UXP-336) is not one: it falls through to the shared strip + closeBuilder + insert below, so
    // it lands once, the builder closes, and the caret is in the point rather than behind the modal.
    if (builderPaneKind(cmd) === 'dialog') {
      // If form is already showing from browse, just submit it
      if (dialogSession.form?.ok?.disabled === false) { dialogSession.form.ok.click(); return; }
      if (dialogSession.form) { pane.querySelector('input, textarea, .tpl-pick')?.focus(); return; }   // up, but not ready
      // Otherwise strip trigger text and open the form
      const currentText = builderSpliceText(node);                   // #1396
      const dOff = builderSpliceOffset(node, st.offset);
      const trigger = { text: currentText, node, content: st.content, offset: dOff, queryLen: st.query.length };
      const cancel = () => { builderRestoreTrigger(); renderBuilderPane(cmd); if (searchEl && searchEl.isConnected) focusOnOpen(searchEl, ioCard); };   // #1464: focus returns with the pane
      dialogSession.openForm({ pane, cmd, trigger, cancel });
      node.text = stripTriggerRun(currentText, dOff, st.query.length).text;
      st.content.innerHTML = editModeHTML(node);
      markDirty();
      insertInlineArtifact(cmd.id, st.nodeId, st.content, st);
      return;
    }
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
    // Commands that fall through to the / block-command path (non-@{</>) or
    // brace-forms also close the builder before applying.
    closeBuilder();
    // Apply the selected command
    if (cmd.trigger === '/' || cmd.trigger === '@') {
      if (cmd.trigger === '/') {
        applyBlockCmd(cmd.id, st.nodeId, node, st.content);
      } else {
        insertInlineArtifact(cmd.id, st.nodeId, st.content, st);
      }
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

  renderNav();
  renderBuilderPane(cmds[0] || null);
  syncActive();

  // Click: select a command
  nav.addEventListener('click', e => {
    const item = e.target.closest('.builder-item');
    if (!item) return;
    activeIdx = parseInt(item.dataset.i, 10);
    syncActive();
    const vis = visibleCmds();
    if (vis.length && vis[activeIdx]) loadPaneForCmd(vis[activeIdx]);
    item.focus();
  });
  // Double-click or Ctrl+click: apply immediately
  nav.addEventListener('dblclick', e => {
    const item = e.target.closest('.builder-item');
    if (item) applyBuilder();
  });
  // Keyboard nav
  nav.addEventListener('keydown', e => {
    const vis = visibleCmds();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (vis.length) { activeIdx = Math.min(activeIdx + 1, vis.length - 1); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (vis.length && activeIdx > 0) { activeIdx = Math.max(activeIdx - 1, 0); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
      else { activeIdx = 0; searchEl.focus(); }
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (vis.length) { activeIdx = 0; syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'End') {
      e.preventDefault();
      if (vis.length) { activeIdx = vis.length - 1; syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      if (vis.length) { activeIdx = Math.max(0, activeIdx - 8); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      if (vis.length) { activeIdx = Math.min(vis.length - 1, activeIdx + 8); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      enterPane();
    } else if (e.key === 'Enter') {
      if (e.target.closest && e.target.closest('button')) return;   // #1464: see the pane handler
      e.preventDefault();
      applyBuilder();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      enterPane();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      builderStepBack();
    }
  });
  // Pane: Shift+Tab back to nav, Escape closes
  pane.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      const active = nav.querySelector('.builder-item.active');
      if (active) active.focus();
    } else if (e.key === 'Tab' && !e.shiftKey && e.target === pane) {
      e.preventDefault();
      searchEl.focus();
    } else if (e.key === 'Enter') {
      // A focused BUTTON already does the right thing with Enter (the browser fires its click).
      // Hijacking Enter here would make Tab-to-Cancel-then-Enter submit the form. Let any button
      // keep its native activation. (#1464)
      if (e.target.closest && e.target.closest('button, .guide-entry-title')) return;   // a topic title: nothing to insert
      e.preventDefault();
      if (dialogSession.form?.ok?.disabled === false) { dialogSession.form.ok.click(); }
      else if (pane.querySelector('.builder-form-submit')) { builderFormApply(visibleCmds()[activeIdx], pane); }
      else applyBuilder();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      builderStepBack();
    }
  });
  // Load dialog form or GUIDE entry when pane receives focus (Tab/Right from search or nav)
  function loadPaneForCmd(cmd) {
    if (formIsUp()) return;   // loading it again would drop what was typed in it
    // UXP-180: save active form drafts before switching to a new command
    if (_builderFormCmd && pane.querySelector('.builder-form')) {
      const cfg = BUILDER_FORMS[_builderFormCmd.id] || BUILDER_FORMS['@' + _builderFormCmd.id];
      if (cfg) {
        const vals = {};
        let hasAny = false;
        for (const f of cfg.fields) {
          const el = pane.querySelector('[data-bf="' + f.name + '"]');
          if (el && el.value.trim()) { vals[f.name] = el.value.trim(); hasAny = true; }
        }
        if (hasAny) _builderFormDrafts[_builderFormCmd.id] = vals;
        else delete _builderFormDrafts[_builderFormCmd.id];
      }
      _builderFormCmd = null;
    }
    if (!cmd) return;
    builderRestoreTrigger();
    const kind = builderPaneKind(cmd);   // UXP-336: a click previews; it never runs a direct insert
    if (kind === 'form') showBuilderForm(cmd, pane);
    else if (kind === 'dialog') showNestedDialog(cmd, pane);
    else renderBuilderPane(cmd);
    if (!ioCard.contains(document.activeElement)) pane.focus();   // closing a form put the caret behind
  }
  function formIsUp() {
    const up = pane.querySelector('.builder-form') ? _builderFormCmd : dialogSession.form?.cmd;
    return !!up && up === visibleCmds()[activeIdx];
  }
  function enterPane() {
    (formIsUp() && pane.querySelector('input:not(:disabled), select, textarea') || pane).focus();
  }
  pane.addEventListener('focus', e => {
    if (pane.contains(e.relatedTarget)) return;   // a click between its own controls, not an arrival
    const vis = visibleCmds();
    if (vis.length) loadPaneForCmd(vis[activeIdx]);
  });
  // Search
  searchEl.addEventListener('input', () => {
    filterQ = searchEl.value;
    // Carry the typed `verb:value` so applyBuilder can hand it to slashApply (#1106). These land in
    // their OWN fields, never on builderState.query — that one is the NODE-text query and drives
    // the strip math in applyBuilder, and in Guided it is correctly empty (only the trigger char
    // reached the point). Overwriting it would strip the arg's length out of the user's sentence.
    if (builderState && builderState.trigger === '/') {
      const psq = parseSlashQuery(filterQ.trim(), '/');
      builderState.argQuery = psq.query;
      builderState.argRaw   = psq.rawArg;
      builderState.hasArg   = psq.hasArg;
      // A colon after a NON-opted-in verb is plain text, per the §3 inventory rule (/quote:x →
      // quote, and `:x` stays). In Standard that falls out for free because the tail sits in the
      // node; here it was typed into the search box, so carry it back and re-insert it on apply,
    // or the same keystrokes would mean different things in different tiers (P1).
      const colon = filterQ.indexOf(':');
      builderState.argTail = (!psq.hasArg && colon >= 0) ? filterQ.slice(colon) : '';
    }
    activeIdx = builderBestIdx(visibleCmds(), filterQ, (builderState && builderState.trigger) || '/');
    renderNav();
    syncActive();
    // Ghost text: show the SELECTED command's label as a suggestion suffix. It follows activeIdx,
    // not the first row, so the suggestion always names the command Enter will actually fire.
    const vis = visibleCmds();
    const ghost = ioCard.querySelector('.builder-search-ghost');
    if (ghost && vis.length && filterQ) {
      const top = (vis[activeIdx] || vis[0]).label;
      const prefix = filterQ.toLowerCase();
      if (top.toLowerCase() !== prefix) {
        ghost.textContent = filterQ + top.slice(filterQ.length);
      } else {
        ghost.textContent = '';
      }
    } else if (ghost) {
      ghost.textContent = '';
    }
  });
  searchEl.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const first = nav.querySelector('.builder-item');
      if (first) { activeIdx = 0; syncActive(); first.focus(); }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      enterPane();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const ghost = ioCard.querySelector('.builder-search-ghost');
      if (ghost && ghost.textContent && !formIsUp()) {
        searchEl.value = ghost.textContent;
        searchEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      enterPane();
    } else if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      const active = nav.querySelector('.builder-item.active');
      if (active) active.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (visibleCmds().length) applyBuilder();
      else announce(builderEmptyMessage());   // #1474: one state, one sentence
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      closeBuilder(true);
    }
  });
  // Insert button
  insertBtn.addEventListener('click', () => applyBuilder());
  // Backdrop-dismiss is handled globally (ioBack mousedown → the session's cancel, closeBuilder above), so
  // no separate click listener here. (#1023)
  if (trigger) searchEl.focus(); else focusOnOpen(searchEl, ioCard);   // a typed / @ { is mid-word: keep typing
}

// Escape in All commands: out of the form that is open, else out of the window.
function builderStepBack() {
  const formCancel = ioCard.querySelector('.builder-form-cancel');
  // The form's cancel returns to the BUILDER, so focus must go with it, or it falls onto the point
  // BEHIND the overlay and typing lands invisibly under a full-screen modal. (#1464)
  if (dialogSession.form) { dialogSession.form.cancel(); ioCard.querySelector('.builder-search')?.focus(); }
  else if (formCancel) formCancel.click();
  else closeBuilder(true);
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
  closeBuilderWindow();
}

// Put the palette's search text back into the point it was typed from (#1108), and the caret after it.
function builderReturnTypedText() {
  const st = builderState, node = st && nodeById(st.nodeId);
  if (!node || !st.content) return;
  const typed = document.querySelector('.builder-search')?.value || '';
  // The apply path's text and coordinates: the refolded row's DOM would destroy a pill. (#1396)
  const from = builderSpliceOffset(node, st.offset), run = (st.trigger ? 1 : 0) + (typed || st.query).length;
  if (typed) {
    node.text = restoreTypedRun(builderSpliceText(node), from, st.query.length, typed).text;
    st.content.innerHTML = editModeHTML(node);
    markDirty();
  }
  // Last, and as the reopened editor will count it: entering edit redraws the point and drops a caret
  // set here, and it may spell a pill longer than it was typed.
  const at = run ? from + run : st.back == null ? null : builderSpliceOffset(node, st.back);
  const offset = at == null ? null : unfoldedPrefixLen(node, node.text.slice(0, at));
  if (typed && st.trigger) _dismissedRun = { id: node.id, offset: offset - run };
  chromeReturn = { id: node.id, offset };
}
