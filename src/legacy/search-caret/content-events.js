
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

  content.addEventListener('mousedown', e => {
    // A click while editing (re)places the caret without firing an input event, so any
    // open caret picker would survive at stale offsets and keep owning Enter/Tab — close
    // them here (the menus live outside the content, so their own mousedown never routes
    // through this handler). Cheap no-ops when nothing is open.
    if (content.dataset.editing) hideInlineMenus();
    // task-list checkbox: toggle the source line without entering raw-edit mode
    // (.md-task-pad is the checkbox's touch hit extender — same data-task, same toggle)
    if (!content.dataset.editing && e.target.classList &&
        (e.target.classList.contains('md-task-check') || e.target.classList.contains('md-task-pad'))) {
      e.preventDefault(); e.stopPropagation();
      // Bulk: if this OPENING checkbox is on a point that's in a multi-point selection,
      // the toggle propagates to every other task-first selected point (check one → check
      // the rest; a mixed selection resolves to all matching the clicked box). The undo
      // snapshot lives inside toggleTaskInNode (every tick is undoable, not just a bulk
      // one); it is taken before the toggle and so still precedes the propagation below,
      // keeping the whole bulk change one undo unit.
      const bulk = +e.target.dataset.task === 0 && pointSelection.size >= 2 && pointSelection.has(node.id) && isTaskFirst(node.text);
      toggleTaskInNode(node, +e.target.dataset.task);
      if (bulk && propagateCheckboxToSelection(node.id)) { markDirty(); render(); }
      return;
    }
    // todo state badge: click opens the state/priority picker (display mode only)
    const badge = e.target.closest?.('.todo-state, .todo-prio');
    if (!content.dataset.editing && badge) {
      e.preventDefault(); e.stopPropagation();
      showTodoPicker(node.id, badge);
      return;
    }
    // node link (including mirrors): click zooms to the target. Runs before the pill
    // checks so clicking a pill embedded in a mirror zooms rather than rolls it.
    // Display mode only; in edit mode links are plain editable text.
    const lnk = e.target.closest?.('.node-link');
    if (lnk && !content.dataset.editing) {
      e.preventDefault(); e.stopPropagation();
      followNodeLink(lnk);                                       // zoom / switch+zoom, or flash if broken (P4)
      return;
    }
    // autolinked bare URL (a plain <a>, not a .node-link pill): in display mode open it.
    // preventDefault is required — clicking would otherwise focus the contenteditable, and
    // the focus listener enters edit mode (swallowing the navigation). So we suppress that
    // and open the URL ourselves (same target=_blank/noopener the anchor carries).
    const aLink = e.target.closest?.('a[href]');
    if (aLink && !aLink.classList.contains('node-link') && !content.dataset.editing && e.button === 0) {
      e.preventDefault(); e.stopPropagation();
      window.open(aLink.href, '_blank', 'noopener');
      return;
    }
    // footnote ref (UXP-55): click/tap reveals + highlights its footnote (display mode only;
    // in edit mode the ref is plain [^key] text). The keyboard twin is in onKeyDown.
    const fnref = e.target.closest?.('.fn-ref');
    if (fnref && !content.dataset.editing) {
      e.preventDefault(); e.stopPropagation();
      activateFnRef(fnref.dataset.key, node.id);
      return;
    }
    // static table "Convert to base" (§6 promote). Display mode only; the node-link
    // check above already swallows clicks inside mirrors (whose tables belong to the
    // mirrored node, not this one).
    const promo = e.target.closest?.('.mt-promote');
    if (promo && !content.dataset.editing) {
      e.preventDefault(); e.stopPropagation();
      const st = promo.closest('.md-table-static');
      if (st) promoteStaticTable(node, +st.dataset.l0, +st.dataset.l1);
      return;
    }
    // Generative re-rollable pills (dice / estimate / markov / grammar): four structurally
    // identical branches (#450). Each = pencil opens the editor, body re-rolls in place; in edit
    // mode the re-roll goes through rerollInEdit (repaint + caret restore), in display mode it acts
    // live and stays rendered. Only the selector, bad-class, edit-sub-selector, and the two
    // fns vary — data-drive them. (var/seq pills differ in shape and stay their own branches below.)
    // #1397: NOTHING below this line may fire on a secondary button. A secondary-button mousedown is
    // delivered BEFORE contextmenu, so a right-click would re-roll the pill and the menu would then
    // "Freeze to text" a value the user had never seen.
    //
    // The pill's own tooltip advertises right-click as a deliberately NON-destructive door (#1116).
    //
    // ONE guard rather than four, deliberately: the census below found the re-roll on dice, grammar,
    // estimate (this loop) AND the var pill (its own branch, which announced "who re-rolled: b"), and
    // a per-branch fix would have to be remembered by the next generative pill too. Everything above
    // here already guards itself (the bare-URL branch carries `e.button === 0`), and the context menu
    // rides a separate `contextmenu` listener, so a non-primary mousedown has nothing to do here.
    if (e.button !== 0) return;
    for (const p of REROLL_PILLS) {
      const el = e.target.closest?.(p.sel);
      if (el && !el.classList.contains(p.bad)) {
        e.preventDefault(); e.stopPropagation();
        const key = el.dataset.key, onEdit = e.target.closest(p.editSel);
        if (content.dataset.editing) {
          if (onEdit) { exitEdit(content, node); p.edit(node, key); }
          else rerollInEdit(content, node, () => p.reroll(node, key));
        } else {
          if (onEdit) p.edit(node, key); else p.reroll(node, key);
        }
        return;
      }
    }
    // #1325: a blocked web-image placeholder opens the per-document consent prompt (display mode only —
    // in edit mode the raw ![](url) markdown shows instead, so there is no placeholder to click).
    const wib = e.target.closest?.('.web-img-blocked');
    if (wib) { e.preventDefault(); e.stopPropagation(); openWebImageConsent(wib.dataset.webimg); return; }
    // math pill: click anywhere opens the editor (no re-roll — result is deterministic)
    const mp = e.target.closest?.('.math-roll');
    if (mp && !mp.classList.contains('math-bad')) {
      e.preventDefault(); e.stopPropagation();
      // #1321: the magnifier opens the number's breakdown instead of the format editor (checked before
      // editMath because it also carries .math-edit for its styling/keyboard).
      if (e.target.closest('.math-explain')) { openPillAudit(node, mp.dataset.key); return; }
      // a generative math pill ({= 1d6+2}) re-rolls on a body click, edits on the pencil — the dice /
      // pick-var gesture. A plain formula pill keeps click-anywhere = edit.
      const mRec = node.math?.find(x => x.key === mp.dataset.key);
      if (mRec?.gen && !e.target.closest('.math-edit')) {
        if (content.dataset.editing) rerollInEdit(content, node, () => rerollMath(node, mp.dataset.key, { repaintAll: false }));
        else rerollMath(node, mp.dataset.key);
        return;
      }
      if (content.dataset.editing) exitEdit(content, node); // commit any in-progress edit first
      editMath(node, mp.dataset.key); // opens a dialog; stays in display mode
      return;
    }
    // var pill: a random-pick DECLARATION is a generative pill — body re-rolls,
    // pencil edits (the dice/grammar gesture). Formula vars and display-only
    // references keep click-anywhere = edit.
    const vp2 = e.target.closest?.('.var-pill');
    if (vp2 && !vp2.classList.contains('var-bad')) {
      e.preventDefault(); e.stopPropagation();
      const vRec = node.vars?.find(x => x.key === vp2.dataset.key);
      // #952: a distribution declaration is generative too — body re-seeds, pencil edits.
      const genReroll = vRec?.kind === 'pick' ? rerollPickVar : vRec?.kind === 'dist' ? rerollDistVar : null;
      if (genReroll && !e.target.closest('.var-edit')) {
        if (content.dataset.editing) {
          // mirror the dice edit-mode reroll: swap the buffer in place, keep the caret (#450)
          rerollInEdit(content, node, () => genReroll(node, vp2.dataset.key, { repaintAll: false }));
        } else {
          genReroll(node, vp2.dataset.key); // re-renders: every {name} reference updates
        }
        return;
      }
      if (content.dataset.editing) exitEdit(content, node); // commit any in-progress edit first
      editVar(node, vp2.dataset.key); // opens a dialog; stays in display mode
      return;
    }
    // sequence pill: click anywhere opens the editor (parallels the var pill)
    const sq2 = e.target.closest?.('.seq-pill');
    if (sq2 && !sq2.classList.contains('seq-bad')) {
      e.preventDefault(); e.stopPropagation();
      if (content.dataset.editing) exitEdit(content, node);
      editSeq(node, sq2.dataset.key);
      return;
    }
    // query pill: a result link already navigated above (.node-link handler); clicking
    // anywhere ELSE on the pill (the head, the pencil, the empty state) opens the editor.
    const qp2 = e.target.closest?.('.query-pill');
    if (qp2 && !qp2.classList.contains('query-bad')) {
      e.preventDefault(); e.stopPropagation();
      if (content.dataset.editing) exitEdit(content, node);
      editQuery(node, qp2.dataset.key);
      return;
    }
    // Cmd/Ctrl-click: toggle THIS point in/out of the selection (out-of-order, non-
    // contiguous) — the file-manager gesture, alongside Shift-click for a contiguous range.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !content.dataset.editing) {
      e.preventDefault();
      e.stopPropagation(); // prevent doc mousedown from clearing the selection
      if (activeContentId) {
        const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
        if (el) el.blur();
      }
      toggleSelect(node.id);
      return;
    }
    if (e.shiftKey && pointSelection.anchor && !content.dataset.editing) {
      e.preventDefault();
      e.stopPropagation(); // prevent doc mousedown from immediately clearing the selection
      if (activeContentId) {
        const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
        if (el) el.blur();
      }
      rangeSelectTo(node.id);
      return;
    }
    if (content.dataset.editing) { selectPressedWord(content, e); return; }
    // A click on ANY interactive pill / link / token is that element's to handle and must NEVER fall through
    // to entering edit. The
    // per-element branches above already return; this is the belt-and-braces backstop at the edit sink, so a
    // pill type whose branch does not catch an edge target still can't drop you into raw-text edit.
    if (e.target.closest?.('.dice-roll,.mk-roll,.gr-roll,.math-roll,.var-pill,.est-pill,.seq-pill,.query-pill,.act-pill,.node-link,.hashtag,.fn-ref,.web-img-blocked,.md-task-check,.todo-state,.note-ind,.md-spoiler,a')) return;
    e.preventDefault();
    openAtPress(content, e, () => enterEdit(content, node));
  });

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
    if (refs.length) { fnLocked = true; showFnPanel(node.id); } else hideFnPanel();
    updateBlPanel(node.id);
  });
  content.addEventListener('blur', () => {
    if (_vlPreservingFocus) return;   // the virtual-list rebuild restores this focus itself
    // A caret-anchored picker interaction ({ / # / : menu tap) can pull focus off the
    // contenteditable for an instant — on touch, the blur precedes the SYNTHETIC mousedown
    // that carries the menu action. Committing here would tear down the picker's state
    // before its handler runs. The guard spans the whole
    // pointer sequence (see armPickerGuard); the menu's own handler acts and restores
    // the caret — don't exitEdit under it. This is the ONLY blur handler where a picker
    // can be open: the base branch never wires the input listener that opens them.
    if (_pickerMousedownActive) return;
    if (content.dataset.editing) exitEdit(content, node);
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
  });
  content.addEventListener('input', (e) => {
    if (!content.dataset.editing) return;
    // You can browse the outline freely now; working at the caret is what brings you back to it.
    // Any input counts (typing, paste, delete) because they are all "I am editing HERE" — one rule
    // rather than a special case for letters. Cheap: caretScrollDelta returns 0, and nothing moves,
    // whenever the caret is already on screen, which is nearly every keystroke.
    keepCaretInView(content);
    node.text = editableText(content); markDirty();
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
    checkSlash(content, node.id);
    checkLinkTrigger(content, node.id);
    checkBraceTrigger(content, node.id);
    checkTagTrigger(content, node.id);
    checkEmojiTrigger(content, node.id);
    updateSelToolbar();
    updateFnPanel(node);
  });
  // IME: composition updates arrive as input events with isComposing=true, which
  // skip the gr-src normalize above. Normalize once when the composition commits,
  // then re-run the trigger chain: the input events were composition-gated, and in
  // some browsers no post-compositionend input fires, so this is the one place the
  // pickers can re-derive against the committed text.
  content.addEventListener('compositionend', () => {
    if (!content.dataset.editing) return;
    node.text = editableText(content); markDirty();
    if (normalizeGrSrcSpans(content, node)) { hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview(); return; }
    checkSlash(content, node.id);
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
    onKeyDown(e, node.id, content);
  });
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
