
function attachContentEvents(content, node) {
  // #1116: a pill's own door to freezePillToText (UXP-137), which otherwise sits behind the ROW's
  // bullet menu, on a different element from the pill. Click re-rolls and the pencil edits.
  //
  // This is a door, not a capability. The click is deliberately untouched: "a generative pill
  // changes on click" is a recorded P1 sign-off made separately for dice, clocks and estimates, and
  // re-mapping it here would fix one case by breaking the family. No visible control is added
  // either: prose pills already read too noisy (#925).
  //
  // contextmenu covers BOTH pointers: Chromium fires it at its own long-press threshold on touch,
  // which is the same thing the base column menu relies on. Pills stay tabindex="-1" (a #701 pin
  // keeps them out of the Tab order on purpose), so the keyboard door remains the point's own
  // Shift+F10, which already lists these rows.
  content.addEventListener('contextmenu', e => {
    const el = e.target.closest?.('[data-key]');
    const token = el && pillTokenFor(el.className, el.dataset.key);
    if (!token || !node.text.includes(token)) return;      // not a pill, or its record is gone
    e.preventDefault(); e.stopPropagation();
    const bullet = content.closest('.node-row')?.querySelector('.bullet');
    if (bullet) showBulletPopup(node.id, bullet, { pillScope: token });
  });

  // Table nodes: clicking OUTSIDE the widget → raw-markdown text edit; clicking ON
  // the widget → cell editing handled internally by buildTableWidget.
  if (node.type === 'base') {
    content.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      if (content.dataset.editing) return;
      // node links inside rendered cells navigate (the query base's title column, or
      // any [[#id]] typed into a cell) — mirrors the outline handler's precedence:
      // the link branch runs before the pill checks, so a pill inside a mirror zooms.
      const lnk = e.target.closest?.('.node-link');
      if (lnk) {
        e.preventDefault(); e.stopPropagation();
        followNodeLink(lnk);
        return;
      }
      // artifact pills inside rendered cells stay live (reroll in place / open editor)
      const pill = e.target.closest?.('.dice-roll,.mk-roll,.gr-roll,.math-roll,.var-pill,.est-pill');
      if (pill && e.target.closest('.mt-cell, .bv-card, .gv-card, .cv-chip')) {
        e.preventDefault(); e.stopPropagation();
        mtPointerFocus = false; // focus was prevented — don't leave the flag armed
        handleCellPill(node, pill, e.target);
        return;
      }
      if (e.target.closest('.md-table-host')) return; // let the widget handle it
      // a query base has no markdown to edit (its grid is computed); route the
      // outside-the-widget click to the query editor instead of a blank raw edit
      if (node.qbase) { e.preventDefault(); editQBase(node); return; }
      e.preventDefault();
      enterEdit(content, node);
      content.focus();
    });
    content.addEventListener('blur', () => {
      if (_vlPreservingFocus) return;   // the virtual-list rebuild restores this focus itself
      if (content.dataset.editing) exitEdit(content, node);
    });
    content.addEventListener('keydown', e => {
      if (e.target.closest?.('.mt-cell')) return; // cell keys are the widget's (bubbled here)
      if (content.dataset.editing) {
        if (e.key === 'Escape') {
          e.preventDefault();
          content.textContent = content.dataset.prevText ?? node.text;
          content.blur();
        }
        // Base carve-out (UXP-67): in a base (role=grid), Ctrl/⌘+Enter COMMITS the
        // edit (blur), not zoom — the grid-cell convention (cf. Table Enter). A normal
        // point zooms; the divergence is sanctioned + documented in ux-discipline.md §3.
        if ((e.key === 'Enter') && (e.ctrlKey || e.metaKey)) {
          e.preventDefault(); content.blur();
        }
        return;
      }
      // display mode: ↓ enters first cell, ↑ exits to the point above
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const m = mtModel(node);
          mtFocusCell(node, m.rows.length > 1 ? 1 : 0, 0);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          navigateToPrev(node.id);
        }
      }
    });
    return;
  }

  content.addEventListener('mousedown', e => handlePointPress(e, content, node));

  // Keyboard checkbox commit: the task checkbox is a real <input> with no tabindex, so a
  // keyboard user can Tab to it and toggle with Space — which fires `change`, NOT the
  // `mousedown` the click path uses. Without this the native tick flips but node.text is
  // never written, so autosave persists the old state and a reload reverts it (data loss).
  // Mouse clicks preventDefault() the native toggle in mousedown, so they never reach here.
  content.addEventListener('change', e => {
    if (content.dataset.editing) return;
    if (e.target.classList && e.target.classList.contains('md-task-check')) {
      const ordinal = e.target.dataset.task;
      toggleTaskInNode(node, +ordinal);
      // #1470: the toggle repaints the row, destroying the box the user was standing on, so focus
      // would fall to <body> (the UXP-19 class, on the one member of the family that reaches this by
      // Space rather than by a pill handler). Put them back on the box they just ticked.
      refocusAfterRepaint(node.id, c => c.querySelector(`.md-task-check[data-task="${CSS.escape(String(ordinal))}"]`));
    }
  });

  content.addEventListener('focus', () => {
    if (!content.dataset.editing) enterEdit(content, node);
    clearTimeout(fnHideTimer);
    const refs = getFnRefs(node.text);
    if (refs.length && content.dataset.closedDock !== 'fn-panel') { fnLocked = true; showFnPanel(node.id); } else hideFnPanel();
    if (content.dataset.closedDock !== 'bl-panel') updateBlPanel(node.id);
  });
  content.addEventListener('blur', e => {
    if (_vlPreservingFocus) return;   // the virtual-list rebuild restores this focus itself
    // A caret-anchored picker interaction ({ / # / : menu tap) can pull focus off the
    // contenteditable for an instant — on touch, the blur precedes the SYNTHETIC mousedown
    // that carries the menu action. Committing here would tear down the picker's state
    // before its handler runs. The guard spans the whole
    // pointer sequence (see armPickerGuard); the menu's own handler acts and restores
    // the caret — don't exitEdit under it. This is the ONLY blur handler where a picker
    // can be open: the base branch never wires the input listener that opens them.
    if (_pickerMousedownActive) return;
    // A visit to this editor's toolbar is not a commit. The DOM stays live,
    // so retain the selection itself until focus returns or leaves both surfaces.
    const bar = e.relatedTarget?.closest?.('#edit-bar');
    if (bar && content.dataset.editing) {
      const sel = window.getSelection();
      const range = sel?.rangeCount && content.contains(sel.getRangeAt(0).commonAncestorContainer)
        ? sel.getRangeAt(0).cloneRange() : null;
      bar.addEventListener('focusout', function leaveBar(event) {
        if (bar.contains(event.relatedTarget)) return;
        bar.removeEventListener('focusout', leaveBar);
        if (!content.isConnected || !content.dataset.editing) return;
        if (event.relatedTarget !== content) return finishBlur();
        if (range) content.addEventListener('focus', () => {
          sel.removeAllRanges();
          sel.addRange(range);
        }, { once: true });
      });
      return;
    }
    finishBlur();
  });
  function finishBlur() {
    if (content.dataset.editing) exitEdit(content, node);
    delete content.dataset.closedDock;
    fnLocked = false;
    scheduleFnHide();
    scheduleBlHide();
    hideLinkMenu();
    if (isSizePickerOpen()) closeSizePicker(); // dismiss the grid sizer if focus left
    if (node.type === 'divider') {
      setTimeout(() => {
        const nodeEl = content.closest('.node');
        if (nodeEl && !nodeEl.matches(':hover')) nodeEl.classList.remove('div-reveal');
      }, 80);
    }
  }
  content.addEventListener('input', (e) => {
    if (!content.dataset.editing) return;
    // You can browse the outline freely now; working at the caret is what brings you back to it.
    // Any input counts (typing, paste, delete) because they are all "I am editing HERE" — one rule
    // rather than a special case for letters. Cheap: caretScrollDelta returns 0, and nothing moves,
    // whenever the caret is already on screen, which is nearly every keystroke.
    keepCaretInView(content);
    syncBuffer();
    scheduleReconcile(); // row may have grown/shrunk a line — keep offsets honest
    if (checkInlineHighlight(content, node)) { hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); return; } // typed {2d6} / {=x} / {a|b} → grammar-styled text (promotes to a pill on exit)
    // Re-bind any .gr-src span the browser merged typed text into (UXP-28) —
    // skipped mid-IME-composition (re-render would drop the composed text;
    // the compositionend listener below catches up on commit).
    if (!e.isComposing && normalizeGrSrcSpans(content, node)) { hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview(); return; }
    if (checkMdBlockPrefix(content, node)) return;
    // IME: composition updates carry isComposing=true. The pickers must not derive
    // against uncommitted composition text — the commit replaces it with a different-
    // length run, and a menu opened mid-composition would splice at stale offsets.
    // Hide, skip the triggers, and let compositionend re-derive on the committed text.
    if (e.isComposing) { hideInlineMenus(); return; }
    checkSlash(content, node.id, { inserted: e.data });
    checkLinkTrigger(content, node.id);
    checkBraceTrigger(content, node.id);
    checkTagTrigger(content, node.id);
    checkEmojiTrigger(content, node.id);
    updateSelToolbar();
    if (content.dataset.closedDock !== 'fn-panel' || fnNodeId === node.id) updateFnPanel(node);
  });
  // IME: composition updates arrive as input events with isComposing=true, which
  // skip the gr-src normalize above. Normalize once when the composition commits,
  // then re-run the trigger chain: the input events were composition-gated, and in
  // some browsers no post-compositionend input fires, so this is the one place the
  // pickers can re-derive against the committed text.
  content.addEventListener('compositionend', e => {
    if (!content.dataset.editing) return;
    syncBuffer();
    if (normalizeGrSrcSpans(content, node)) { hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview(); return; }
    checkSlash(content, node.id, { inserted: e.data });
    checkLinkTrigger(content, node.id);
    checkBraceTrigger(content, node.id);
    checkTagTrigger(content, node.id);
    checkEmojiTrigger(content, node.id);
  });
  content.addEventListener('keydown', e => {
    // Caret MOVEMENT returns you too: a caret you cannot see makes arrowing as blind as typing, so
    // both count as working here (P1 — one rule, not two). Deliberately not Escape, and not a
    // shortcut chord: those are commands, and must not yank the viewport.
    // After the key, so the caret has moved first.
    if (CARET_KEEP_KEYS.has(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && content.dataset.editing) {
      requestAnimationFrame(() => keepCaretInView(content));
    }
    onKeyDown(e, node.id, content, inspectEdit);
  });
  function syncBuffer() {
    node.text = editableText(content);
    markDirty();
  }

  // Only at a removal boundary. A pending property becomes metadata on blur, too late to rescue it.
  function inspectEdit() {
    if (!termMatchesNode({ kind: 'is', value: 'orphan', includeHidden: true }, node)) return 'link';
    const text = editableText(content);
    if (!/\{\s*(prop|date)\s/i.test(text)) return null;
    let pending = false;
    highlightGrammarText(text, null, brace => {
      if (/^\{\s*(prop|date)\s+[^:{}]+:\s*\S[\s\S]*\}$/i.test(brace)) pending = true;
    });
    return pending ? 'props' : null;
  }
  content.addEventListener('paste', e => handlePaste(e, node, content));
  content.addEventListener('mouseup', updateSelToolbar);
  content.addEventListener('keyup', updateSelToolbar);
  // highlight matching fn-panel item while hovering [^key] text in raw edit mode
  content.addEventListener('mousemove', e => {
    if (!content.dataset.editing || fnNodeId !== node.id) return;
    hiFnItem(getFnKeyAtPoint(e.clientX, e.clientY));
  });
  content.addEventListener('mouseleave', () => {
    if (content.dataset.editing) hiFnItem(null);
  });

  // Touch: swipe the row horizontally to indent (right) / outdent (left). This is the
  // reliable alternative to dragging the bullet, which is fiddly on a phone (the finger
  // occludes the drop target and one gesture has to disambiguate tap/hold/drag/scroll).
  // No swipe-indent on a base: its widget needs horizontal pans for itself (board lanes,
  // a wide grid) — a half-working indent gesture on top would fight the pan every time.
  if (IS_TOUCH && node.type !== 'divider' && node.type !== 'base') attachSwipeIndent(content, node);
}
