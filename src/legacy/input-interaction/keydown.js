
import { gridDelegates } from '../../core/size-grid-keys.mjs';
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

// Returning from the editor still lets the key bubble to document shortcuts.
// Both handlers must yield to the IME without cancelling candidate selection.
function isImeKey(e) {
  return e.isComposing || e.keyCode === 229;
}

function onKeyDown(e, id, content) {
  if (e.defaultPrevented || isImeKey(e)) return;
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
  if (pickerHandledKey()) return;
  function pickerHandledKey() {
    // #945: Shift+Enter in the [[ link picker inserts the MIRROR/embed form ([[#id|]]) instead of a
    // title reference. Handle before the generic
    // sweep because that sweep calls apply() with no key info; a plain Enter still title-references.
    if (lpState && isLpMenuOpen() && e.key === 'Enter' && e.shiftKey) { e.preventDefault(); lpApply(true); return true; }
    // The single-column inline picker menus (link / slash / brace / tag / emoji) all navigate
    // identically: ↓/↑ move, Enter/Tab apply, Escape hide (#450). Only one is ever open, so a
    // table-driven sweep serves all five. The sizePicker below is NOT in the set
    // — it's a 2D grid (←/→ too) that keeps typing out of the point.
    for (const m of INLINE_MENU_NAV) {
      if (!m.open()) continue;
      if (e.key==='ArrowDown')            { e.preventDefault(); m.move(1);  return true; }
      if (e.key==='ArrowUp')              { e.preventDefault(); m.move(-1); return true; }
      if (e.key==='Enter'||e.key==='Tab') {
        // #804/#913: a menu may decline the apply for THIS key — it closes and the key falls
        // through to its structural meaning (Enter = new point, Tab = indent) instead of being
        // swallowed. canApply receives the key so a menu can accept Tab (autocomplete "complete")
        // while declining an unengaged Enter (the tag picker: don't swap the typed tag on Enter).
        if (m.canApply && !m.canApply(e.key)) { m.hide(); break; }
        e.preventDefault(); m.apply();  return true;
      }
      if (e.key==='Escape')               { e.preventDefault(); m.hide();   return true; }
      if (e.key==='F1' && m.help)         { e.preventDefault(); m.help();   return true; }   // help for the highlighted row (preventDefault beats the browser's own F1)
      break;   // this menu owns the popup; unhandled keys fall through
    }
    if (isSizePickerOpen()) {
      if (gridDelegates(e)) {
        e.sizeGridFallback = e.key !== 'F6';
        return true;
      }
      if (e.key==='ArrowRight') { e.preventDefault(); sizePickerMove(0, 1); return true; }
      if (e.key==='ArrowLeft')  { e.preventDefault(); sizePickerMove(0,-1); return true; }
      if (e.key==='ArrowDown')  { e.preventDefault(); sizePickerMove(1, 0); return true; }
      if (e.key==='ArrowUp')    { e.preventDefault(); sizePickerMove(-1,0); return true; }
      if (e.key==='Enter'||e.key==='Tab') { e.preventDefault(); sizePickerConfirm(); return true; }
      if (e.key==='Escape')     { e.preventDefault(); closeSizePicker(); return true; }
      e.preventDefault(); return true; // swallow other keys while the picker owns the popup
    }
    return false;
  }
  // Inline keyboard chords (keyboard-a11y, P3): edit-mode shortcuts for link navigation,
  // task toggling, and to-do state/priority cycling — added alongside mousedown handlers,
  // never replacing them (caret invariant). All guarded by Ctrl/⌘+Shift to avoid colliding
  // with plain-text editing; no Alt+letter (Mac-unsafe).
  if (ctrl && e.shiftKey) {
    if (e.key === 'Backspace') return; // document deletes the point, even at offset zero or beside a pill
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
    if (zoomRoot.id) {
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
      // alike. The model never lost the point (the cursor is still this one); this makes that
      // visible and audible. After the frame, because the blur handler's exitEdit re-renders.
      requestAnimationFrame(() => { if (pointEdit.id == null && pointSelection.size === 0) moveRowCursor(id); });
    }
  }
}
