
// Wire the shared base chrome (query strip + view switcher + the query base's
// keyboard-reachable links). Runs for read-only widgets too, so it must precede
// buildTableWidget's readOnly early return.
function mtWireBaseChrome(host, node) {
  if (node.qbase) {
    // P3: a query base's links join the Tab order (renderLinkPill emits
    // tabindex="-1" for the outline, where rows carry focus; here the links are
    // the rows' only interactive element). Enter/Space follows, the UXP-53 pattern.
    host.querySelectorAll('td .node-link, .bv-card .node-link, .gv-card .node-link, .cv-chip .node-link').forEach(l => {
      l.tabIndex = 0;
      l.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          l.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        }
      });
    });
  }
  const qcap = host.querySelector('.mt-qbase-cap');
  if (qcap) {
    const toggle = () => { node.qbase.showAll = !node.qbase.showAll; if (!node.qbase.showAll) delete node.qbase.showAll; markDirty(); refreshTable(node); };
    qcap.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggle(); });
    qcap.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle(); }
    });
  }
  const qh = host.querySelector('.mt-qbase-head');
  if (qh) {
    qh.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); editQBase(node); });
    qh.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); editQBase(node); }
    });
  }
  wireViewButtons(host, node);
  // variable-base badge: opens the naming dialog (mousedown + preventDefault per the caret
  // invariant, Enter/Space for keyboard — the view-button pattern).
  const vbb = host.querySelector('.mt-varbase-badge');
  if (vbb) {
    vbb.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); openVarBaseDialog(node); });
    vbb.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openVarBaseDialog(node); }
    });
  }
  // collapse chevron: toggle node.collapsed (reuses the outline collapse field), refresh.
  const cb = host.querySelector('.mt-base-collapse');
  if (cb) {
    const toggle = () => { node.collapsed = !node.collapsed; markDirty(); refreshTable(node); mtHost(node.id)?.querySelector('.mt-base-collapse')?.focus(); };
    cb.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggle(); });
    cb.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle(); } });
  }
  // rows control: open the small cap menu (All / 5 / 10 / 20).
  const rb = host.querySelector('.mt-base-rows');
  if (rb) {
    const open = () => showBaseRowsMenu(node, rb);
    rb.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); open(); });
    rb.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(); } });
  }
  // "zoom in to see the rest" footer (collapsed or capped): zoom into the base.
  const more = host.querySelector('.mt-base-more');
  if (more) {
    const zoom = () => zoomInto(node.id);
    more.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); zoom(); });
    more.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); zoom(); } });
  }
}

// The rows-cap section: All / 5 / 10 / 20, applied to node.baseRows (null = all).
// Shared by the chrome rows button's menu and the unified base settings menu.
function mtAddRowsCapSection(node, addSection, addItem, divider = false) {
  const cur = (Number.isFinite(node.baseRows) && node.baseRows > 0) ? node.baseRows : null;
  const apply = v => { node.baseRows = v; markDirty(); refreshTable(node); };
  addSection('Rows in the document', divider);
  addItem('All', { active: cur == null, onApply: () => apply(null) });
  [5, 10, 20].forEach(n => addItem(String(n), { active: cur === n, onApply: () => apply(n) }));
}
// The rows-cap menu (the chrome button's pointer path). Reuses the shared
// mt-colpanel menu chrome so it matches the Column/Row/card menus.
function showBaseRowsMenu(node, anchorEl) {
  mtGuardPanelDismiss();   // opened on mousedown: its own click tail must not dismiss it
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  mtAddRowsCapSection(node, addSection, addItem);
  mtOpenMenu(panel, anchorEl);
}
// The unified whole-base settings menu: view + outline rows cap in
// ONE surface, opened from the base bullet menu — so the menu hub lists every
// whole-base setting instead of leaving view/rows as chrome-only buttons. The
// chrome (the view switcher strip, the rows button) stays the on-widget path.
function showBaseSettingsMenu(node, anchorEl) {
  mtGuardPanelDismiss();   // opened from a bullet-menu row (mousedown): guard the click tail
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const kind = node.view?.kind || 'table';
  addSection('View');
  [['table','Table'],['board','Board'],['cards','Cards'],['calendar','Calendar']]
    .forEach(([k, label]) => addItem(label, { active: kind === k, onApply: () => mtSetView(node, k) }));
  mtAddRowsCapSection(node, addSection, addItem, true);
  mtOpenMenu(panel, anchorEl);
}
// Pure: the user-facing label for a base column — the header cell's text with
// markdown stripped, or "Column N" when blank. (Node-testable; the columns door.)
function mtColumnLabel(model, c) {
  const nm = stripMd(String(model.rows?.[0]?.[c] ?? '')).trim();
  return nm || 'Column ' + (c + 1);
}
// #1707: a query base's Column menu. Its header click is the sort door, so this opens on right-click,
// Shift+F10 or the bullet menu's Column options. A formula column gets the pill's number format; every
// column gets the door that changes which columns show (and so their roles: a due column is a date).
function showQColPanel(node, c, anchorEl) {
  const cd = qbaseColList(node.qbase.cols)[c]; if (!cd) return;
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  addSection((cd.name || cd.field).trim());
  if (cd.field.trim()[0] === '=')
    addItem('Number format…', { active: cd.fmt != null, onApply: () => requestAnimationFrame(() => openColFmtDialog(node, c)) });
  addItem('Edit columns…', { onApply: () => requestAnimationFrame(() => editQBase(node)) });
  mtOpenMenu(panel, anchorEl);
}
// The bullet-menu door to per-column ops (#811): list the base's columns; picking
// one opens its Column menu (Calculate, Formula, Show as, Sort, Alignment, Width,
// Insert/Move/Delete). The on-widget doors (click around the name pill, the ▾,
// the touch press-and-hold) stay the direct paths; this one rides the bullet menu,
// which every input method can open. The pick defers a frame, like the Column
// panel's Formula item, so hideColPanel's focus-restore runs before the Column
// menu claims focus.
function showBaseColumnsMenu(node, anchorEl) {
  mtGuardPanelDismiss();   // opened from a bullet-menu row (mousedown): guard the click tail
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const model = mtModelRead(node);
  addSection('Column options');
  model.aligns.forEach((_, c) => {
    addItem(mtColumnLabel(model, c), { onApply: () => requestAnimationFrame(() => {
      // The re-open replaces the columns list with the picked column's menu; the pick's
      // own click tail lands outside the re-anchored panel, so guard this hop too.
      mtGuardPanelDismiss();
      const th = mtHost(node.id)?.querySelector(`th[data-c="${c}"]`);
      node.qbase ? showQColPanel(node, c, th || anchorEl) : showColPanel(node, c, th || anchorEl);
    }) });
  });
  mtOpenMenu(panel, anchorEl);
}

// Move one card (data row) to another lane: write the keyword into the groupBy
// cell and recommit — the board is a view; the text stays the truth (§3a).
// If a base is collapsed in the outline view, every view renders just the chrome + a
// collapsed footer (no grid/lanes/cards/month). Returns the host, or null to proceed.
function mtCollapsedHost(node, model, readOnly, className) {
  if (zoomRoot.id === node.id || !node.collapsed) return null;
  const total = model.rows ? (model.rows.length - 1) : 0;
  const host = document.createElement('div');
  host.className = 'md-table-host mt-collapsed-host ' + className;
  host.dataset.id = node.id;
  host.innerHTML = mtBaseChromeHtml(node, model, readOnly)
    + `<div class="mt-base-more" role="button" tabindex="0" aria-label="This base is collapsed. Press Enter to zoom in and see it.">`
    + `<i class="fa-solid fa-table-cells" aria-hidden="true"></i> ${total} row${total === 1 ? '' : 's'} (collapsed)</div>`;
  mtWireBaseChrome(host, node);
  return host;
}
