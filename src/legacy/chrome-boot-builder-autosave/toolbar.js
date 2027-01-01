
// ── Toolbar-feature chooser (modes batch, item 5) ────────────────────────────
// Let the user pick which OPTIONAL feature buttons appear in the top-right cluster. Core controls
// (search/levels/File) stay fixed and are not listed. A hidden set is persisted in localStorage
// and applied by toggling .tb-user-hidden (which wins over each button's own display logic); an
// un-hidden button falls back to its own gate (e.g. Chronicle stays governed by the calendar gate).
const TOOLBAR_FEATURES = [
  { id: 'btn-builder',    name: 'All commands', kind: 'write' },
  { id: 'btn-capture',    name: 'Capture', kind: 'write' },
  { id: 'btn-journal',    name: 'Journal', kind: 'write' },
  { id: 'btn-chronicle',  name: 'Chronicle', kind: 'write' },
  { id: 'btn-rolllog-tb', name: 'Log random results', kind: 'write' },
  { id: 'btn-agenda',     name: 'Agenda', kind: 'look' },
  { id: 'btn-graph',      name: 'Link graph', kind: 'look' },
  { id: 'btn-timeline',   name: 'Timeline', kind: 'look' },
  { id: 'btn-done',       name: 'Done points', kind: 'show' },
  { id: 'btn-notes',      name: 'Notes', kind: 'show' },
];
const TOOLBAR_PREF_KEY = 'pl-hidden-toolbar';
const TOOLBAR_ORDER_KEY = 'pl-toolbar-order';
const hiddenToolbar = new Set();
(function loadToolbarPrefs() {
  try {
    const raw = localStorage.getItem(TOOLBAR_PREF_KEY);
    if (raw) JSON.parse(raw).forEach(id => { if (TOOLBAR_FEATURES.some(f => f.id === id)) hiddenToolbar.add(id); });
  } catch (_) { /* private mode / malformed: fall back to all-shown */ }
  try {
    const order = localStorage.getItem(TOOLBAR_ORDER_KEY);
    if (order) {
      const ids = JSON.parse(order);
      if (Array.isArray(ids) && ids.length === TOOLBAR_FEATURES.length && TOOLBAR_FEATURES.every(f => ids.includes(f.id)))
        TOOLBAR_FEATURES.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    }
  } catch (_) { /* keep default order */ }
})();
function saveToolbarPrefs() {
  try { localStorage.setItem(TOOLBAR_PREF_KEY, JSON.stringify([...hiddenToolbar])); } catch (_) {}
}
function saveToolbarOrder() {
  try { localStorage.setItem(TOOLBAR_ORDER_KEY, JSON.stringify(TOOLBAR_FEATURES.map(f => f.id))); } catch (_) {}
}
function applyToolbarPrefs() {
  const cluster = document.getElementById('tbtn-cluster');
  let kind = null;   // the last visible button's: a change of kind gets the wider gap, in any order the user picked
  TOOLBAR_FEATURES.forEach(f => {
    const btn = document.getElementById(f.id);
    if (btn) {
      btn.classList.toggle('tb-user-hidden', hiddenToolbar.has(f.id));
      btn.classList.toggle('tb-group', !!kind && kind !== f.kind);
      if (!hiddenToolbar.has(f.id)) kind = f.kind;
      if (cluster) cluster.appendChild(btn);  // reorder buttons to match TOOLBAR_FEATURES order
    }
  });
  if (cluster) cluster.appendChild(document.getElementById('btn-more'));
  fitToolbar();
}
// Which buttons fold into "⋯" first: the user's own last ones. On touch Capture goes before them,
// because the quick bar already holds it. Pure.
function toolbarFoldOrder(ids, touch) {
  const back = [...ids].reverse();
  return touch && back.includes('btn-capture') ? ['btn-capture', ...back.filter(id => id !== 'btn-capture')] : back;
}
// Buttons that do not fit fold into "⋯" and keep all their state; a menu row only clicks its button.
function fitToolbar() {
  const strip = document.getElementById('tbtn-cluster'), more = document.getElementById('btn-more');
  // The centered field opens evenly both ways, so the nearer neighbor sets its width. 16 is the breadcrumb's gap.
  const wrap = document.getElementById('search-wrap'), crumbs = document.getElementById('breadcrumb-row');
  const row = document.getElementById('toolbar-row').getBoundingClientRect(), mid = row.left + row.width / 2;
  const before = (crumbs.classList.contains('inline') && crumbs.lastElementChild) || document.getElementById('save-status');
  const side = Math.min(mid - before.getBoundingClientRect().right, document.getElementById('level-ctl').getBoundingClientRect().left - mid);
  wrap.style.setProperty('--search-room', Math.floor(2 * (side - 16)) + 'px');
  if (wrap.matches(':focus-within')) return;   // the open field frees room it takes back
  const over = () => strip.scrollWidth - strip.clientWidth > 1;
  const btns = TOOLBAR_FEATURES.map(f => document.getElementById(f.id));
  btns.forEach(b => b.classList.remove('tb-folded'));
  more.hidden = true;
  if (over()) {
    more.hidden = false;
    for (const id of toolbarFoldOrder(btns.filter(b => b.offsetWidth).map(b => b.id), IS_TOUCH)) {
      document.getElementById(id).classList.add('tb-folded');
      if (!over()) break;
    }
  }
  syncMoreTint();
  syncScrollCue(strip);
}
// The tint still means open, recording or hiding something, for whatever is folded away.
function syncMoreTint() {
  const on = document.querySelector('#tbtn-cluster .tb-folded.active');
  document.getElementById('btn-more').classList.toggle('active', !!on);
}
// Where focus returns for a toolbar button: a folded one cannot take it.
function toolbarDoor(id) {
  const b = document.getElementById(id);
  return b?.classList.contains('tb-folded') ? document.getElementById('btn-more') : b;
}
function showFoldedTools() {
  const panel = document.getElementById('mt-colpanel');
  if (panel.classList.contains('on')) { hideColPanel(); return; }
  armChromeReturn();   // now, while the interrupted edit is still fresh: a row is picked seconds later
  mtGuardPanelDismiss();
  panel.innerHTML = '';
  const { addItem, addRule } = mtMenuBuilder(panel);
  let kind = null;
  for (const f of TOOLBAR_FEATURES) {
    const btn = document.getElementById(f.id);
    if (!btn.classList.contains('tb-folded')) continue;
    if (kind && kind !== f.kind) addRule();
    kind = f.kind;
    const on = btn.classList.contains('active');
    addItem(f.name, { icon: btn.querySelector('i').className, note: f.kind === 'show' ? (on ? 'hidden' : 'shown') : on ? 'on' : '',
      // A frame late, so the menu's own focus restore runs before the panel this opens takes focus.
      onApply: () => { if (f.id === 'btn-graph') graphAnchorId = _moreAnchor; requestAnimationFrame(() => btn.click()); } });
  }
  mtOpenMenu(panel, document.getElementById('btn-more'));
}
let _moreAnchor = null;   // the point the caret was in, read before the press ends the edit (as btn-graph does)
/* UXP-258/259: a .scroll-strip never wraps to a second line — a bar that changes height as buttons
   accumulate moves every surface around it. The toolbar folds; the others scroll, and since the
   scrollbar is hidden the edge fade, tracking the live scroll position, is the only sign of more.
   Pure. The 1px slack is not cosmetic: sub-pixel layout leaves scrollLeft a fraction short of its
   own maximum, and an exact test fades a strip that is already scrolled to the end. */
function scrollCueClasses(scrollLeft, scrollWidth, clientWidth) {
  const over = scrollWidth - clientWidth;
  if (!(over > 1)) return { left: false, right: false };   // fits: no fade, or it claims a lie
  return { left: scrollLeft > 1, right: scrollLeft < over - 1 };
}
function syncScrollCue(el) {
  if (!el) return;
  const cue = scrollCueClasses(el.scrollLeft, el.scrollWidth, el.clientWidth);
  el.classList.toggle('more-l', cue.left);
  el.classList.toggle('more-r', cue.right);
}
/* Wire one strip: re-sync on scroll and on resize, and reveal a focused control clear of the fade.
   That last one is load-bearing: Chromium's own focus scroll ignores `scroll-padding-inline`. */
function wireScrollStrip(el) {
  if (!el) return;
  el.addEventListener('scroll', () => syncScrollCue(el), { passive: true });
  el.addEventListener('focusin', e => {
    const btn = e.target.closest('button,[tabindex]');
    if (!btn || !el.contains(btn)) return;
    const m = 28, r = btn.getBoundingClientRect(), rc = el.getBoundingClientRect();
    if (r.right > rc.right - m) el.scrollLeft += r.right - (rc.right - m);
    else if (r.left < rc.left + m) el.scrollLeft -= (rc.left + m) - r.left;
    syncScrollCue(el);
  });
  try { new ResizeObserver(() => syncScrollCue(el)).observe(el); }
  catch (_) { window.addEventListener('resize', () => syncScrollCue(el)); }
  syncScrollCue(el);
}
function buildToolbarChooser() {
  const host = document.getElementById('fm-toolbar-opts');
  if (!host) return;
  host.innerHTML = '';
  let _dragEl = null, _dragY = 0;

  const commitOrder = () => {
    const rows = [...host.querySelectorAll('.cmd-item')];
    const newOrder = rows.map(r => r.dataset.fid);
    if (newOrder.length !== TOOLBAR_FEATURES.length) return;
    TOOLBAR_FEATURES.sort((a, b) => newOrder.indexOf(a.id) - newOrder.indexOf(b.id));
    saveToolbarOrder();
    applyToolbarPrefs();
    saveToolbarPrefs();
  };

  const renderRows = () => {
    host.innerHTML = '';
    TOOLBAR_FEATURES.forEach((f, i) => {
      const shown = !hiddenToolbar.has(f.id);
      const row = document.createElement('div');
      row.className = 'cmd-item fm-choice fm-toggle';
      row.setAttribute('role', 'checkbox');
      row.setAttribute('aria-checked', shown ? 'true' : 'false');
      row.tabIndex = -1;
      row.dataset.fid = f.id;

      const grip = document.createElement('span');
      grip.className = 'tfr-grip';
      grip.setAttribute('aria-label', 'Drag to reorder ' + f.name);
      grip.innerHTML = '<span></span><span></span><span></span><span></span>';
      grip.addEventListener('pointerdown', e => {
        e.preventDefault();
        e.stopPropagation();
        _dragY = e.clientY;
        _dragEl = row;
        row.classList.add('tfr-dragging');
        grip.setPointerCapture(e.pointerId);
      });
      grip.addEventListener('pointermove', e => {
        if (!_dragEl || !grip.hasPointerCapture(e.pointerId)) return;
        _dragY = e.clientY;
        e.preventDefault();
      });
      grip.addEventListener('pointerup', e => {
        if (!_dragEl || !grip.hasPointerCapture(e.pointerId)) return;
        e.preventDefault();
        e.stopPropagation();
        grip.releasePointerCapture(e.pointerId);
        const rows = [...host.querySelectorAll('.cmd-item')];
        rows.forEach(r => r.classList.remove('tfr-dragging'));
        let targetIdx = -1;
        for (const [idx, r] of rows.entries()) {
          if (r === _dragEl) continue;
          const box = r.getBoundingClientRect();
          if (_dragY >= box.top && _dragY <= box.bottom) { targetIdx = idx; break; }
        }
        if (targetIdx >= 0) {
          const srcIdx = rows.indexOf(_dragEl);
          if (srcIdx >= 0 && srcIdx !== targetIdx && targetIdx < rows.length) {
            const moved = rows.splice(srcIdx, 1)[0];
            // #1592: dropping on a row takes its slot (after it when below, before it when above)
            rows.splice(reorderIndex(srcIdx, targetIdx, targetIdx > srcIdx), 0, moved);
            rows.forEach(r => host.appendChild(r));
            commitOrder();
          }
        }
        _dragEl = null;
      });
      grip.addEventListener('pointercancel', () => {
        if (_dragEl) _dragEl.classList.remove('tfr-dragging');
        _dragEl = null;
      });

      row.appendChild(grip);
      const mark = document.createElement('span'); mark.className = 'fm-choice-mark'; mark.setAttribute('aria-hidden', 'true');
      const info = document.createElement('span'); info.className = 'fm-choice-info';
      const name = document.createElement('span'); name.className = 'fm-choice-name'; name.textContent = f.name;
      info.appendChild(name);
      row.appendChild(mark);
      row.appendChild(info);

      row.addEventListener('click', e => {
        if (grip.contains(e.target)) return;
        if (hiddenToolbar.has(f.id)) hiddenToolbar.delete(f.id); else hiddenToolbar.add(f.id);
        saveToolbarPrefs();
        applyToolbarPrefs();
        const on = !hiddenToolbar.has(f.id);
        row.setAttribute('aria-checked', on ? 'true' : 'false');
      });
      // keyboard reorder: Alt+ArrowUp/Down while any row has focus (the menu is arrow-roving)
      row.addEventListener('keydown', e => {
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault(); e.stopPropagation();
          const rows = [...host.querySelectorAll('.cmd-item')];
          const idx = rows.indexOf(row);
          if (idx < 0) return;
          const target = e.key === 'ArrowUp' ? idx - 1 : idx + 1;
          if (target < 0 || target >= rows.length) return;
          rows.splice(idx, 1);
          rows.splice(target, 0, row);
          rows.forEach(r => host.appendChild(r));
          commitOrder();
          row.focus();
        }
      });

      host.appendChild(row);
    });
  };
  renderRows();
}
applyToolbarPrefs();   // apply saved prefs on load
document.getElementById('search-wrap').addEventListener('focusin', fitToolbar);   // the path may have changed since the last fit
document.getElementById('btn-restore')?.addEventListener('click', async (e) => { if (e.currentTarget.classList.contains('is-disabled')) return; const ok = await restoreEarlierVersion(); if (ok) closeFileMenu(); });   // UXP-147 / #1268: no-op while the net is not yet available
// Inline rename: the menu-header filename edits IN PLACE (no dialog). Click or Enter
// turns it into an editable field; Enter or blur commits, Escape cancels. Single-file
// mode only (folder docs rename via the folder). Keydowns are stopped so they don't
// reach the file-menu's own Enter/Escape/Space handlers while editing.
(() => {
  const fn = document.getElementById('file-name');
  if (!fn) return;
  let editing = false, prevText = '';

  const selectAll = () => {
    const r = document.createRange(); r.selectNodeContents(fn);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  };
  const begin = () => {
    if (editing) return;                        // idea 6a: folder-mode is now renameable (commitFileName moves the file)
    editing = true;
    prevText = displayName(docLocation.name) === 'Untitled' ? '' : displayName(docLocation.name);
    fn.textContent = prevText;
    fn.classList.add('editing');
    fn.contentEditable = 'true';
    fn.focus();
    selectAll();
  };
  const end = (commit) => {
    if (!editing) return;
    editing = false;
    fn.contentEditable = 'false';
    fn.classList.remove('editing');
    const typed = fn.textContent;
    if (commit && typed !== prevText) commitFileName(typed);
    renderFileName();                          // repaint canonical display name either way
  };

  fn.addEventListener('click', () => { if (!editing) begin(); });
  fn.addEventListener('keydown', e => {
    if (!editing) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); begin(); }
      return;
    }
    // while editing, keep keys away from the file-menu handlers
    if (e.key === 'Enter')  { e.preventDefault(); e.stopPropagation(); fn.blur(); fn.focus(); }   // commit via blur, keep your place
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } // cancel
    else if (e.key !== 'Tab') { e.stopPropagation(); }   // Tab: the menu moves focus, and the blur commits
  });
  fn.addEventListener('blur', () => end(true));
})();
document.getElementById('btn-save').addEventListener('click', () => { saveFile(); closeFileMenu(); });
document.getElementById('btn-save-as').addEventListener('click', () => { saveAsFile(); closeFileMenu(); });
document.getElementById('btn-workspace').addEventListener('click', () => {
  const action = document.getElementById('btn-workspace').dataset.wsAction;
  if (action === 'reconnect') reconnectWorkspace();
  else if (action === 'save-to-workspace') saveToWorkspaceDoc();
  else connectWorkspace();
  closeFileMenu();
});
document.getElementById('btn-workspace-switch').addEventListener('click', () => { openWorkspaceSwitcher(); closeFileMenu(); });
document.getElementById('btn-workspace-disconnect').addEventListener('click', () => { disconnectWorkspace(); closeFileMenu(); });
// The whole invite row copies the page link (it's the only action it has), then closes
// the menu. Replaces the former inline "Copy link" button, which forced the row , and so
// the whole menu , wider.
document.getElementById('workspace-invite').addEventListener('click', () => {
  copyTextToClipboard(location.href,
    'Link copied. Save your document to a file first, then open it in Chrome or Edge and open the file there.',
    clipboardFailMessage('page'));   // #1585: the success only when the copy landed
  closeFileMenu();
});
document.getElementById('btn-export-md').addEventListener('click', () => { exportMarkdown(); closeFileMenuToCaret(); });
document.getElementById('btn-export-txt').addEventListener('click', () => { exportPlainText(); closeFileMenuToCaret(); });
document.getElementById('btn-export-share').addEventListener('click', () => { exportReadonlyHtml(); closeFileMenuToCaret(); });
document.getElementById('btn-export-html').addEventListener('click', () => { exportSelfContainedHtml(); closeFileMenuToCaret(); });
document.getElementById('btn-guide').addEventListener('click', () => { closeFileMenu(); openGuide('shortcuts'); });

// outline level control — collapse to first N levels / expand all
document.getElementById('level-ctl').addEventListener('click', e => {
  const btn = e.target.closest('.lvl-btn');
  if (!btn) return;
  if (btn.id === 'lvl-all') expandAll();
  else collapseToLevel(+btn.dataset.lvl);
});
// The file-menu mirror of the level control (phone, where the toolbar one is hidden).
// data-lvl="0" is All here; otherwise collapse to N. Closes the menu after, like every row.
document.getElementById('fm-levels').addEventListener('click', e => {
  const btn = e.target.closest('.lvl-btn');
  if (!btn) return;
  e.stopPropagation();   // the row's own click shouldn't also do anything
  if (+btn.dataset.lvl === 0) expandAll();
  else collapseToLevel(+btn.dataset.lvl);
  closeFileMenu();
});
