
// Remember removals even if the tab was opened and closed during the same scan.
let tabRestore = null;
async function persistOpenTabs() {
  if (tabRestore && tabRestore.revision === docLocation.folderRevision) {
    for (const name of tabRestore.last) if (!openTabs.includes(name)) tabRestore.removed.add(name);
    tabRestore.last = openTabs;
  }
  try { await idbSet(OPEN_TABS_KEY, openTabs.slice()); } catch (_) {}
}

// A workspace transition can add the current document. Opening File or repainting cannot.
function registerWorkspaceTab() {
  const name = docLocation.name;
  if (docLocation.directory && name && name !== 'unsaved' && !openTabs.includes(name)) {
    openTabs = tabAdd(openTabs, name);
    persistOpenTabs();
  }
  renderWorkspaceAffordance();
}

// Merge tabs opened during a slow scan without reviving closed or renamed ones.
async function restoreOpenTabs(dir) {
  if (!dir || dir !== docLocation.directory) return;
  const before = openTabs, revision = docLocation.folderRevision;
  const scan = { revision, last: before, removed: new Set() };
  tabRestore = scan;
  const current = () => tabRestore === scan && dir === docLocation.directory && revision === docLocation.folderRevision;
  try {
    const saved = await idbGet(OPEN_TABS_KEY);
    if (!current()) return;
    const present = new Set(await listWorkspaceNames(dir));
    if (!current()) return;
    const base = Array.isArray(saved) ? saved.filter(n => present.has(n) && !scan.removed.has(n)) : [];
    if (openTabs !== before) {
      for (const name of openTabs) if (!base.includes(name)) base.push(name);
    }
    const name = docLocation.name;
    const restored = name && name !== 'unsaved' ? tabAdd(base, name) : base;
    if (openTabs !== before && restored.length === openTabs.length && restored.every((n, i) => n === openTabs[i])) return;
    openTabs = restored;
    persistOpenTabs();
  } catch (_) { /* keep whatever we have */ }
  finally { if (tabRestore === scan) tabRestore = null; }
  if (dir === docLocation.directory && revision === docLocation.folderRevision) renderDocTabs();
}

// Render the document-tabs strip. Shown ONLY with a connected workspace (gated on
// workspaceDir, like the switcher); hidden otherwise. Editor-style: tabs are the files
// you've opened (openTabs), not the whole folder — a trailing `+` reaches the rest via
// the existing switcher. The active tab is the live `fileName`. ARIA tablist; each tab,
// its close `×`, and the `+` are keyboard-operable (added alongside pointer handlers,
// never converting to click — the caret invariant; these live outside any contenteditable).
function renderDocTabs() {
  const strip = document.getElementById('doc-tabs');
  if (!strip) return;
  if (!docLocation.directory || !openTabs.length) { strip.style.display = 'none'; strip.innerHTML = ''; return; }
  strip.style.display = 'flex';   // explicit — the CSS default is display:none, so '' would re-hide it
  strip.innerHTML = '';
  openTabs.forEach(name => {
    const isCur = name === docLocation.name;
    const tab = document.createElement('div');
    tab.className = 'doc-tab' + (isCur ? ' active' : '');
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', isCur ? 'true' : 'false');
    tab.tabIndex = isCur ? 0 : -1;                       // roving tabindex (tablist pattern)
    tab.dataset.name = name;                             // #1514: so focus can find a tab by name
    tab.setAttribute('aria-label', 'Document ' + displayName(name) + (isCur ? ' (current)' : ''));
    // dot is always present; CSS shows it only on the active tab when #toolbar-row.dirty
    const dot = document.createElement('span'); dot.className = 'doc-tab-dot';
    dot.setAttribute('aria-hidden', 'true'); dot.title = 'Unsaved changes';
    tab.appendChild(dot);
    const nm = document.createElement('span'); nm.className = 'doc-tab-name'; nm.textContent = displayName(name);
    tab.appendChild(nm);
    const close = document.createElement('button');
    close.className = 'doc-tab-close close-btn'; close.type = 'button';
    setIcon(close, { fa: 'fa-solid fa-xmark', fb: '✕' });
    close.setAttribute('aria-label', 'Close ' + displayName(name));
    // NOT a Tab stop (#1514): a native <button> defaults to tabIndex 0, which would add a stop per
    // document that the roving pattern forbids. The
    // corkboard's card bullet is the precedent (`tabindex="-1"`, reached from the card, not by
    // Tab). The keyboard door for closing is Delete/Backspace on the tab itself, which announces
    // and puts focus somewhere real.
    close.setAttribute('tabindex', '-1');
    close.title = 'Close (or press Delete on the tab)';
    tab.appendChild(close);
    // activation (mousedown, so toolbar focus doesn't fight a contenteditable; keyboard alongside)
    tab.addEventListener('mousedown', e => { if (e.target === close) return; e.preventDefault(); openDocTab(name); });
    tab.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDocTab(name); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
        // The shared roving core (#1514), like the graph, the timeline, the calendar grid, the table
        // grid, the selection bar and the search legend. Ends CLAMP, as §3 says the tablist does. The WRAPPING sibling is
        // Ctrl/Cmd+Shift+] / [, which §3 calls a cycle and `tabCycle` still implements.
        e.preventDefault();
        const tabs = [...strip.querySelectorAll('.doc-tab')];
        const i = tabs.indexOf(tab);
        const to = roveIndex(e.key, i, tabs.length);
        if (to != null) roveTo(tab, tabs[to]);
      } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); closeDocTab(name, { refocus: true }); }
    });
    close.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    close.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); closeDocTab(name); });
    strip.appendChild(tab);
  });
  // trailing "+" — open another document via the existing switcher (lists the folder + New)
  const add = document.createElement('button');
  add.className = 'doc-tab-add'; add.type = 'button'; add.textContent = '+';
  add.setAttribute('aria-label', 'Open another document'); add.title = 'Open another document';
  add.addEventListener('mousedown', e => { e.preventDefault(); openWorkspaceSwitcher(); });
  add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openWorkspaceSwitcher(); } });
  strip.appendChild(add);
}

// Open a document into a tab. switchWorkspaceDoc does the swap AND registers the tab +
// re-renders the strip on success; a cancelled dirty-guard leaves tabs untouched.
async function openDocTab(name) {
  if (name === docLocation.name) return;
  await switchWorkspaceDoc(name);
}

// Close a tab from the strip. If it's the active doc, switch to the neighbor first
// (dirty-guarded by switchWorkspaceDoc); a declined guard aborts the close (P4 — no
// silent drop). Closing a background tab just removes it. Closing the last tab empties
// the strip (the doc stays on disk; nothing is deleted).
async function closeDocTab(name, opts = {}) {
  const before = openTabs.slice();
  const { tabs, nextActive } = tabClose(openTabs, name, docLocation.name);
  if (nextActive) {
    const ok = await switchWorkspaceDoc(nextActive);
    if (!ok) return;                     // user kept the dirty doc → don't close it
  }
  openTabs = tabs;
  persistOpenTabs();
  renderDocTabs();
  // #1514 (P4): the strip just loses a chip, which a keyboard user never sees. Say it on BOTH
  // doors -- the ✕ and Delete -- because a live region costs a pointer user nothing.
  announce(tabCloseSay(displayName(name), tabs.length));
  // Focus only follows the KEYBOARD door. The ✕ handler preventDefaults its mousedown precisely so
  // the caret stays in the point you were writing in; pulling focus into the strip on a click would
  // steal it (the caret invariant).
  if (opts.refocus) focusDocTab(tabFocusAfterClose(before, name));
}

// Put focus somewhere real after a keyboard close (#1514): left on <body>, the next arrow key has
// no group to move in and the row cursor silently takes over.
// `name` null (the strip is now empty) hands the caret back to the document rather than leaving it
// on a strip that no longer exists.
function focusDocTab(name) {
  const strip = document.getElementById('doc-tabs');
  const tabs = strip ? [...strip.querySelectorAll('.doc-tab')] : [];
  const el = name ? tabs.find(t => t.dataset.name === name) : null;
  if (el) {
    tabs.forEach(t => t.setAttribute('tabindex', t === el ? '0' : '-1'));
    el.focus();
    return;
  }
  const add = strip?.querySelector('.doc-tab-add');
  if (add && strip.style.display !== 'none') { add.focus(); return; }
  if (restoreChromeReturn()) return;
  const row = flatRows.find(r => !r.searchCtx);
  if (row) focusNode(row.node.id);
}

// Cycle to the next/prev open tab (Ctrl/Cmd+Shift+] / [). No-op with <2 tabs.
async function cycleDocTab(dir) {
  const target = tabCycle(openTabs, docLocation.name, dir);
  if (target) await openDocTab(target);
}

// Jump straight to the Nth open tab, 1-based (Alt/Option+1..9). No-op if there is no such
// tab or it's already active (openDocTab guards the latter). Dirty-guarded via switchWorkspaceDoc.
async function gotoDocTab(n) {
  const name = openTabs[n - 1];
  if (name) await openDocTab(name);
}
