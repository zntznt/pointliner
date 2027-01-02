
import { commandKey, popupKey } from '../../core/keyboard-precedence.mjs';
import { outlineEscape } from '../../core/outline-escape.mjs';
import { nativeFieldOwnsHistory } from '../../core/history-keys.mjs';
// Local handlers can stop propagation. Lend the point to this event, not the next key.
const popupTargets = new WeakMap();
document.addEventListener('keydown', e => {
  popupTargets.delete(e);
  const menu = bpop;
  const action = popupKey(e, {
    windowOwns: keyIsForWindow(e),
    asked: !!menu.dataset.asked, keyboard: menu.classList.contains('on') && bpopReturnFocus != null,
    inside: menu.contains(document.activeElement), pill: menu.dataset.pill === '1'
  });
  if (action === 'ignore') return;
  clearTimeout(bpopShowTimer); bpopDue = 0;
  if (action === 'lend') {
    popupTargets.set(e, menuPointId());
    hideBpop();
  } else if (action === 'dismiss') {
    e.preventDefault(); e.stopPropagation();
    hideBpop();
  } else if (action === 'hover') hideBpop();
}, true);

document.addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey;
  const menuTarget = () => popupTargets.get(e) ?? menuPointId();
  try {
    if (!commandKey(e)) return;
    appAndWindowKeys();
  } finally {
    if (e.sizeGridFallback) e.preventDefault(); // unmatched chords must not edit behind the grid
    popupTargets.delete(e);
  }

  function appAndWindowKeys() {
    if (e.key==='Escape' && fileMenu.classList.contains('on')) { e.preventDefault(); closeFileMenuToCaret(); return; }
    // Help chords all open the ONE help surface, the Concept guide, on its Shortcuts home entry; again closes it.
    // ⌘/Ctrl+/ and ⌘/Ctrl+Shift+/ work mid-edit; a bare ? only when NOT typing into a point/field, so
    // it never eats a literal "?". Shift+/ is ? on most layouts, so accept either char.
    if (ctrl && e.shiftKey && (e.key==='/' || e.key==='?')) { e.preventDefault(); toggleGuide('shortcuts'); return; }
    if (ctrl && e.key==='/') { e.preventDefault(); toggleGuide('shortcuts'); return; }
    if (e.key==='?' && !ctrl && !e.altKey) {
      const t = e.target;
      const typing = pointEdit.id != null || (t && (t.isContentEditable || t.tagName==='INPUT' || t.tagName==='TEXTAREA'));
      if (!typing) { e.preventDefault(); toggleGuide('shortcuts'); return; }
    }
    if (ctrl && e.key==='s') { e.preventDefault(); saveFile(); }
    if (ctrl && e.key==='o') { e.preventDefault(); openFile(); }
    if (ctrl && (e.key==='k' || e.key==='K') && !e.shiftKey && !e.altKey) { e.preventDefault(); launchBuilder(); return; }   // command browser (UXP-178 front door)
    if (ctrl && e.shiftKey && (e.key==='.' || e.key==='>')) { e.preventDefault(); toggleVerbosity(1); return; }    // DIAL: forward, guided → standard → lean
    if (ctrl && e.shiftKey && (e.key===',' || e.key==='<')) { e.preventDefault(); toggleVerbosity(-1); return; }   // DIAL: reverse, toward MORE guidance (no one-way ratchet)
    // Everything above is the app's in any state. Everything below acts on the outline, its strips or its tabs,
    // so with a window up none of it runs: the key belongs to the window, or to the browser (a field's own undo).
    if (keyIsForWindow(e)) {
      const own = ctrl && e.key==='f' && (fileMenu.classList.contains('on') ? fileMenu : ioCard).querySelector('.guide-search');
      if (own) { e.preventDefault(); own.focus(); own.select(); }
      else if (ctrl && !e.shiftKey && (e.key==='d' || e.key==='D')) { e.preventDefault(); }   // not the browser's bookmark box
      return;
    }
    if (e.defaultPrevented) return;
    // #1465 C2: F6 is the door into the docked panels, never a way out of a dialog.
    if (e.key==='F6' && !ctrl && !e.altKey && !document.activeElement?.closest?.('[aria-modal="true"],[role="dialog"]')) {
      if (stepDockedPanels(e.shiftKey)) { e.preventDefault(); return; }
    }
    // Esc from inside a docked panel is the other way home, restoring the caret exactly where it
    // stood (P1-3 back-out order). The footnote text editor handles its own Esc and stops the
    // event, so this covers the rows and controls that do not.
    if (e.key==='Escape' && focusedDockedPanel()) {
      if (leaveDockedPanel(focusedDockedPanel())) { e.preventDefault(); return; }
    }
    if (!e.defaultPrevented) documentKeys();
  }

  function documentKeys() {
    const range = mtSel;
    const atHome = isRowCursorHome(document.activeElement, document.body);
    if (e.key==='Escape') {
      const action = outlineEscape({
        prevented: e.defaultPrevented, targetId: e.target?.id,
        palette: rollPaletteOpen(),
        cells: !!range && !document.activeElement?.classList?.contains('mt-cell'),
        selected: pointSelection.size > 0 && pointEdit.id == null
      });
      if (action === 'closePalette') { e.preventDefault(); closeRollPalette(); }
      else if (action === 'clearCells') { e.preventDefault(); mtClearSelection(); }
      else if (action === 'clear') clearSelection();
      else if (action === 'tryZoom' && zoomRoot.id && pointEdit.id == null && atHome) { e.preventDefault(); zoomOut(); }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace' || (ctrl && (e.key === 'c' || e.key === 'C'))) {
      if (range) {
        range.handleKey(e, !atHome);
        return;
      }
    }
    if (ctrl && e.shiftKey && e.key==='V') { e.preventDefault(); toggleVarPanel(); return; }
    if (ctrl && e.shiftKey && (e.key==='I' || e.key==='i')) { e.preventDefault(); toggleCapture(); return; }   // I = Inbox: toggle the capture strip (default slot)
    // ⌘/Ctrl+Shift+1..0 → capture to inbox N (0 = inbox 10). Opens the dialog targeting that
    // slot; if the slot is empty and a point is current (editing or row-cursor), that point
    // becomes inbox N. e.code (Digit) is layout-safe. An open capture dialog's own textarea handler
    // intercepts this first (moving the selector without reopening).
    if (ctrl && e.shiftKey && !e.altKey && /^Digit[0-9]$/.test(e.code)) {
      e.preventDefault();
      const d = +e.code.slice(5);
      openCaptureDialog(d === 0 ? 10 : d);
      return;
    }
    // ⌘/Ctrl+Alt+1..0 → SET the current point as inbox N explicitly (reassigns even if N is
    // already set). Needs a current point (editing or row cursor); flashes when there's none.
    if (ctrl && e.altKey && !e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
      e.preventDefault();
      const d = +e.code.slice(5); const slot = d === 0 ? 10 : d;
      const id = menuTarget() ?? captureCurrentPointId();
      if (id) { setInboxSlot(slot, id); flashHint(`Inbox ${slot === 10 ? '0' : slot} set to ` + crumbLabel(nodeById(id))); }
      else flashHint('Select a point first, then set it as an inbox');
      return;
    }
    if (ctrl && e.shiftKey && (e.key==='J' || e.key==='j')) { e.preventDefault(); cycleJournalMode(); return; }
    // With Shift held the browser delivers `}` and `{`, never `]` and `[`. Accept either character,
    // exactly as the help chord above does for Shift+/ -> ?. (#1572)
    if (ctrl && e.shiftKey && (e.key===']' || e.key==='}')) { e.preventDefault(); cycleDocTab(1); return; }
    if (ctrl && e.shiftKey && (e.key==='[' || e.key==='{')) { e.preventDefault(); cycleDocTab(-1); return; }
    // Alt/Option+1..9 jumps to the Nth open document tab. Use e.code (layout-independent): on macOS
    // Option+digit yields a special glyph in e.key (Option+1 → "¡"). Gated to when a workspace folder is
    // connected and has tabs.
    if (e.altKey && !ctrl && !e.shiftKey && /^Digit[1-9]$/.test(e.code) && docLocation.directory && openTabs.length) {
      e.preventDefault(); gotoDocTab(+e.code.slice(5)); return;
    }
    if (ctrl && e.key==='f') { e.preventDefault(); document.getElementById('search-box').dispatchEvent(new Event('searchrequest')); }
    if (e.defaultPrevented) return;
    pointAndClipboardKeys();
    if (!e.defaultPrevented) outlineKeys(range);
  }

  function pointAndClipboardKeys() {
    // A field keeps its own keys even if the outline still has a cursor.
    const active = document.activeElement;
    const inTextInput = active?.tagName === 'INPUT' || active?.tagName === 'TEXTAREA';
    const kbdTargetId = () => menuTarget() ?? pointEdit.id ?? pointSelection.cursor ?? pointSelection.anchor;
    if (!inTextInput) {
      // ⌘/Ctrl+. collapse · ⌘/Ctrl+, expand — from the cursor state (the edit-context handler
      // covers the while-editing case).
      if (ctrl && (e.key==='.' || e.key===',') && pointEdit.id == null) {
        const id = kbdTargetId();
        if (id) { e.preventDefault(); setCollapsed(id, e.key==='.'); return; }
      }
      // ⌘/Ctrl+⇧+X add or tick a to-do on the point's first line, from the cursor state. The
      // same core the editing path uses, at offset 0, so standing on a point and editing it answer
      // the key identically (P1). (#1471)
      if (ctrl && e.shiftKey && (e.key==='X'||e.key==='x') && pointEdit.id == null) {
        const n = nodeById(kbdTargetId());
        if (n) {
          e.preventDefault();
          const r = taskShortcutAt(n.text, 0);
          // node.type and node.checked are DERIVED hints and the row's shape depends on both, so
          // keep re-deriving them.
          if (r && r.text !== n.text) {
            pushUndo();
            n.text = r.text;
            n.type = deriveTypeFromText(n.text) || n.type;
            n.checked = todoDoneFromText(n.text);
            markDirty(); render();
          }
          if (r) announce(taskShortcutSay(r.action, MOD));
          return;
        }
      }
      // #1851: the rest of the point chords the Shortcuts sheet promises for "this point" answer from
      // the cursor too, as they do while editing (P1). A selection keeps its own bulk S/P branch below.
      if (pointEdit.id == null && pointSelection.size === 0) {
        const n = nodeById(kbdTargetId());
        const k = e.key.toLowerCase();
        if (n && ctrl && e.shiftKey && (k === 's' || k === 'p')) { e.preventDefault(); bulkCycleTodo(k === 'p' ? 'priority' : 'state', 1, [n]); return; }
        if (n && ctrl && e.shiftKey && k === 'l') { e.preventDefault(); copyNodeLink(n.id); return; }
        if (n && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
          const bullet = document.querySelector(`.node[data-id="${CSS.escape(n.id)}"] .bullet`);
          if (bullet) { e.preventDefault(); showBulletPopup(n.id, bullet, { keyboard: true }); return; }
        }
      }
      // ⌘/Ctrl+D duplicate the current point (subtree). Works editing or from the cursor.
      if (ctrl && !e.shiftKey && (e.key==='d'||e.key==='D')) {
        const id = kbdTargetId();
        if (id) { e.preventDefault(); duplicateNode(id); return; }
      }
      // ⌘/Ctrl+⇧+Backspace delete the current point (subtree). The plain Backspace edit-flow
      // (merge-up / delete-empty) is untouched; this is the explicit "remove this whole point".
      if (ctrl && e.shiftKey && e.key==='Backspace') {
        const id = kbdTargetId();
        if (id) { e.preventDefault(); const el = document.querySelector(`.node-content[data-id="${id}"][data-editing]`); if (el) el.blur(); deleteNode(id); return; }
      }
    }

    // collapse outline to first N levels (Ctrl/Cmd+1..6). e.code (Digit1..6) is layout-safe.
    // Some browsers reserve these for tab switching and won't deliver the event — the toolbar
    // control (and the menu) is the reliable path; this is a best-effort accelerator.
    if (ctrl && !e.shiftKey && !e.altKey && /^Digit[1-6]$/.test(e.code)) { e.preventDefault(); collapseToLevel(+e.code.slice(5)); return; }
    const fieldOwnsClipboard = takesTypedText(document.activeElement);
    const fieldOwnsHistory = nativeFieldOwnsHistory({
      tag: active?.tagName, takesText: fieldOwnsClipboard,
      strip: active?.tagName === 'TEXTAREA' && active.classList.contains('cap-input'),
      typed: active?.dataset?.typed === '1',
    });
    if (!fieldOwnsHistory) {
      if (ctrl && !e.shiftKey && e.key==='z') { e.preventDefault(); undo(); }
      if (ctrl && (e.key==='y' || (e.shiftKey && (e.key==='z' || e.key==='Z')))) { e.preventDefault(); redo(); }
    }
    if (ctrl && e.key==='c' && !e.shiftKey && pointSelection.size > 0 && !fieldOwnsClipboard) { e.preventDefault(); copySelection(); }
    if (ctrl && e.key==='x' && pointSelection.size > 0 && !fieldOwnsClipboard) { e.preventDefault(); cutSelection(); }
    if (ctrl && e.key==='v' && nodeClipboard && pointEdit.id == null && !fieldOwnsClipboard) {
      e.preventDefault();
      const el = document.activeElement?.closest?.('.node[data-id]');
      // In row-cursor mode focus sits on <body>, so an activeElement→last-row fallback would paste
      // at the DOCUMENT END. Target the row cursor (then the selection anchor) before falling back to
      // the last row. (#817, UXP-209)
      const id = el?.dataset?.id ?? pointSelection.cursor ?? pointSelection.anchor ?? (flatRows.length ? flatRows[flatRows.length - 1].node.id : null);
      if (id) pasteFromNodeClipboard(id);
    }
  }

  function outlineKeys(range) {
    // Body and the selection bar both own outline actions; other surfaces do not.
    const outlineOwnsKeys = () => {
      // A MODAL LAYER owns its own keys while it is up, wherever focus happens to sit: the bullet popup
      // can be open with focus still on <body>, which the containment test below cannot tell apart from
      // the row-cursor state. Layer ROOTS, not one entry per dialog: #io-back is the shared scrim.
      if (popupTargets.has(e)) return false;
      if (document.getElementById('bpop')?.classList.contains('on')) return false;
      if (document.getElementById('io-back')?.classList.contains('on')) return false;
      if (typeof graphOpen !== 'undefined' && graphOpen) return false;
      // Otherwise: WHOSE SURFACE is the focused element in? Not what kind of element it is. A docked
      // strip (the agenda) is not modal and the outline stays usable behind it, so containment -- not
      // an open-flag -- is the right test there.
      const a = document.activeElement;
      if (isRowCursorHome(a, document.body)) return true;      // the row-cursor state (#1824: #vlist or <body>)
      // An interactive grid (a base, a Table view, a calendar) is an island INSIDE #outline: its cells
      // own their arrows and Backspace, so the row cursor must not move or select behind them. (#1793)
      if (a.closest('[role=grid]')) return false;
      return !!a.closest('#outline, #node-sel-bar');           // the outline and its own selection chrome
    };
    // Backspace deletes the selection too — on Mac the only "delete" key IS Backspace
    // (no forward-Delete). Safe here: this block only runs when not editing text
    // (pointEdit.id == null), so in-text Backspace is never intercepted.
    if ((e.key==='Delete' || e.key==='Backspace') && pointSelection.size > 0 && pointEdit.id == null && !ctrl && outlineOwnsKeys()) { e.preventDefault(); deleteSelected(); }
    // #1836: Ctrl+F can leave a range selected. Tab belongs to search then, not the range.
    if (e.key==='Tab' && pointSelection.size > 0 && pointEdit.id == null && outlineOwnsKeys()) {
      e.preventDefault();
      if (e.shiftKey) outdentSelected(); else indentSelected();
    }
    // LEAN FLOOR: bulk cycle to-do state / priority across the SELECTION, no picker. Same chords as the
    // single-node cycle (Ctrl/⌘+Shift+S / +P), extended to a selection when not editing — the enumerable
    // bulk verb reaches the floor here. (Free-value bulk verbs — date, arbitrary prop — keep the
    // action-bar modal, since a value needs a type target and entering edit clears the selection.)
    if (ctrl && e.shiftKey && (e.key==='s' || e.key==='S') && pointSelection.size > 0 && pointEdit.id == null) { e.preventDefault(); bulkCycleTodo('state', 1); return; }
    if (ctrl && e.shiftKey && (e.key==='p' || e.key==='P') && pointSelection.size > 0 && pointEdit.id == null) { e.preventDefault(); bulkCycleTodo('priority', 1); return; }
    // Arrow row-nav and Shift+Arrow range selection in non-editing state (UXP-57)
    if ((e.key==='ArrowDown' || e.key==='ArrowUp') && pointEdit.id == null && !ctrl && !e.altKey) {
      // The containment test, not an element-type check: an input outside the outline is simply
      // one of the many things that is not ours. (#1512)
      if (!outlineOwnsKeys()) return;
      if (!flatRows.length) return;
      if (range) range.dismiss();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      // Ask flatIndex (#1522), not the variable. `??` cannot see a stale id, and the defence belongs
      // here as well as in adoptDoc: any future path that leaves a cursor behind gets a working arrow
      // instead of a page scroll.
      const fromId = rowCursorAnchorId(pointSelection.cursor, pointSelection.anchor, id => flatIndex.has(id));
      if (fromId == null) {
        e.preventDefault();
        moveRowCursor(flatRows[rowCursorEntryIndex(dir, flatRows.length)].node.id);
        return;
      }
      const nextId = flatRowStep(fromId, dir);
      if (!nextId) return;
      e.preventDefault();
      if (e.shiftKey) {
        pointSelection.extendTo(nextId, fromId);
        rangeSelectTo(nextId);
      } else {
        moveRowCursor(nextId);   // announced (P3-5) (#1490)
      }
    }
    // #1490: Enter is the way back IN. Without it the row cursor was a read-only state: you could
    // move it and never act on it, and the only key that got you back into the document was Tab,
    // which lands on a DIFFERENT point than the one under the cursor.
    //
    // #1496: `<body>` holds focus is NOT "exactly the stranded state and nothing else" — this comment
    // used to claim that and it was wrong. Focus also lands on `<body>` TRANSIENTLY, mid-dispatch,
    // whenever an in-content control repaints the point on activate: the pill/clock/checkbox twins
    // above destroy the focused element with a synchronous repaint and restore it in a later frame.
    // So a single Enter on a focused pill was handled twice — the pill re-rolled, then this branch
    // saw `<body>` and opened the point behind it, and the NEXT Enter split that point.
    //
    // `defaultPrevented` is the guard because it states the real rule: an Enter that another handler
    // has already acted on is not an Enter into a stranded outline. Every in-content twin calls
    // preventDefault before acting, so this covers the whole family — present and future — rather
    // than the one control that happened to be reported.
    if (e.key === 'Enter' && !e.defaultPrevented && pointEdit.id == null && !ctrl && !e.altKey && !e.shiftKey
        && pointSelection.size === 0 && pointSelection.cursor != null && isRowCursorHome(document.activeElement, document.body)) {
      const el = document.querySelector(`.node-content[data-id="${CSS.escape(String(pointSelection.cursor))}"]`);
      const node = nodeById(pointSelection.cursor);
      if (el && node) {
        e.preventDefault();
        ensureRowVisible(pointSelection.cursor);
        el.focus();   // the focus listener enters edit; a base focuses without one
        if (node.type !== 'base') { try { setCaretByOffset(el, editableText(el).length); } catch (_) {} }
      }
    }
  }
});
// Try the synchronous copy while we can still warn if it hits quota. Pagehide
// is too late to ask the user to wait for the asynchronous fallback.
window.addEventListener('beforeunload', e => {
  if (!documentEdits.dirty) return;
  if (!unsavedToDisk()) flushPendingAutosave();
  if (unsavedToDisk() || ((USE_DOCUMENT_REVISIONS || autosaveDisabled) && _savePending)) { e.preventDefault(); e.returnValue=''; }
});
// An open point shows its {…} source, so commit it before printing; paper gets the values. (#1661)
window.addEventListener('beforeprint', () => { if (document.activeElement?.dataset?.editing) document.activeElement.blur(); });
function setPrinting(on) {
  printing = on;
  applyTheme(on ? 'light' : forcedTheme);   // the argument, not the setting: autosave keeps the chosen theme
  if (vlist) renderWindow(true);
}
window.addEventListener('beforeprint', () => setPrinting(true));
window.addEventListener('afterprint', () => setPrinting(false));

// keep body padding in sync with the fixed top chrome: the toolbar (breadcrumb changes its height)
// PLUS the #storage-warn banner while it shows. Banners push the outline down, never overlap it
// (#401; same §4 rule the docked
// strips follow). Observing the banner too catches its show/hide (a display flip resizes it to/from
// 0) and its narrow-width wrapping. getElementById here, not the storageWarn const: that const is
// declared further down and observe() runs at module init (TDZ).
{
  const _tb = document.getElementById('toolbar');
  const _warn = document.getElementById('storage-warn');
  const syncBodyPad = () => {
    const warnH = _warn.offsetHeight ? _warn.offsetHeight + 16 : 0;  // 8px gap above the banner + 8 below
    document.body.style.paddingTop = (_tb.offsetHeight + warnH) + 'px';
    // Publish the live toolbar height so a top banner tracks it as the toolbar grows (agenda bars
    // open, breadcrumb wraps); the observer already fires on toolbar resize. (#658)
    document.documentElement.style.setProperty('--toolbar-h', _tb.offsetHeight + 'px');
  };
  const _ro = new ResizeObserver(syncBodyPad);
  _ro.observe(_tb);
  _ro.observe(_warn);
  const _fit = new ResizeObserver(() => requestAnimationFrame(() => { fitBreadcrumb(); fitToolbar(); }));
  for (const id of ['toolbar-row', 'save-status', 'search-wrap', 'tbtn-cluster']) _fit.observe(document.getElementById(id));
}

// Publish the classic-scrollbar width (#992). `100vw` INCLUDES the scrollbar, so a full-bleed
// image sized at 100vw is wider than the page can show and pushes it into horizontal scroll on
// every platform that does not use overlay scrollbars (html sets scrollbar-width:thin, so this
// app has a real one on Linux/Windows). The CSS subtracts --sbw from the full-bleed width.
// body's width IS the client width, so its resize observer fires exactly when a scrollbar
// appears or disappears; writing only on a real change keeps that from feeding back into itself.
{
  let _sbw = -1;
  const syncScrollbarW = () => {
    const w = Math.max(0, Math.round(window.innerWidth - document.documentElement.clientWidth));
    if (w === _sbw) return;
    _sbw = w;
    document.documentElement.style.setProperty('--sbw', w + 'px');
  };
  syncScrollbarW();
  new ResizeObserver(syncScrollbarW).observe(document.body);
  window.addEventListener('resize', syncScrollbarW);
}

// Keep every bottom-docked panel above the software keyboard; each sync function no-ops its
// offset while hidden so an empty panel can't appear above the keyboard.
function syncBottomDockedPanels() {
  syncFnPanelBottom();
  syncBlPanelBottom();
  syncVarPanelBottom();
}

window.addEventListener('resize', syncBottomDockedPanels);
if (window.visualViewport) {
  const syncBottomPanels = () => syncBottomDockedPanels();
  window.visualViewport.addEventListener('resize', syncBottomPanels);
  window.visualViewport.addEventListener('scroll', syncBottomPanels);
}
