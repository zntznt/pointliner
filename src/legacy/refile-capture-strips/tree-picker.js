
// Render a treeRows() result into `listEl` (role="tree"). The reusable DOM half of the
// point-tree navigator — a modal picker and a future structural sidebar both call it.
// Keeps the search-combobox focus model: mousedown preventDefault leaves focus in the
// search box, click picks, the twist (chevron) toggles expand. `h` = handlers:
//   { activeIdx, filtering, emptyText?, onHover(i), onToggle(i), onPick(i) }
const TP_INDENT = 15; // px per depth level (modal-narrow; the main outline uses IND)
// #1912: a menu re-rendered by the arrow keys rebuilds its rows under a resting pointer, and
// Chromium replays a mousemove at that same point, so the new row under it gets mouseenter and
// steals the keyboard highlight. A hover counts only when the pointer is somewhere new.
function pointerMoved(prev, x, y) { return !prev || prev.x !== x || prev.y !== y; }
let lastPointer = null;   // the pointer's last known place; mouseenter fires before the mousemove
let pointerReal = true;   // the last move went somewhere new, so it was not the browser's replay
const notePointer = e => { const moved = pointerMoved(lastPointer, e.clientX, e.clientY); lastPointer = { x: e.clientX, y: e.clientY }; return pointerReal = moved; };
document.addEventListener('mousemove', notePointer, true);
// The hover also notes the place: its handler re-renders, which detaches the row the following
// mousemove targets, so that move never reaches the document listener.
const realHover = notePointer;
function renderTreeRows(listEl, rows, h) {
  listEl.innerHTML = '';
  if (!rows.length) {
    const empty = document.createElement('div'); empty.className = 'rf-empty';
    empty.textContent = h.emptyText || 'No matching points.';
    listEl.appendChild(empty); return;
  }
  rows.forEach((r, i) => {
    const active = i === h.activeIdx;
    const row = document.createElement('div');
    row.className = 'tp-row' + (active ? ' hi' : '') + (r.top ? ' tp-top' : '');
    row.id = 'tp-opt-' + i;
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-level', String((r.depth || 0) + 1));
    row.setAttribute('aria-selected', String(active));
    row.setAttribute('aria-label', r.ariaLabel || r.title);
    if (r.hasChildren) row.setAttribute('aria-expanded', String(!!r.expanded));
    row.style.paddingLeft = (8 + (r.depth || 0) * TP_INDENT) + 'px';

    const twist = document.createElement('span');
    twist.className = 'tp-twist' + (r.expanded ? ' open' : '');
    if (r.hasChildren) {
      twist.textContent = '▶';
      // In filter mode the tree is force-expanded; the twist is a static structure
      // hint, not a control (toggling it would be a no-op the model overrides).
      if (!h.filtering) {
        twist.setAttribute('role', 'button'); twist.setAttribute('tabindex', '-1');
        twist.setAttribute('aria-label', r.expanded ? 'Collapse' : 'Expand');
        twist.addEventListener('mousedown', e => e.preventDefault());
        twist.addEventListener('click', e => { e.stopPropagation(); h.onToggle(i); });
      }
    }
    row.appendChild(twist);

    const title = document.createElement('span');
    // `r.structural` (a tag-browser grouping row) dims like a filter ancestor.
    title.className = 'tp-title' + ((h.filtering && !r.match) || r.structural ? ' tp-anc' : '');
    title.textContent = r.title;
    row.appendChild(title);

    // Optional trailing count badge (the tag browser; outline pickers never set `count`).
    if (typeof r.count === 'number' && !r.structural) {
      const badge = document.createElement('span');
      badge.className = 'tp-count'; badge.textContent = String(r.count);
      badge.setAttribute('aria-hidden', 'true');   // the count is decorative; aria-label already reads the tag
      row.appendChild(badge);
    }

    row.addEventListener('mouseenter', e => { if (realHover(e)) h.onHover(i); });
    row.addEventListener('mousedown', e => { e.preventDefault(); h.onHover(i); });
    row.addEventListener('click', () => h.onPick(i));
    listEl.appendChild(row);
  });
  listEl.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
}

// Modal point-TREE picker: a search box over the
// outline shown as an indented, expand/collapsible tree, rendered into ioCard. Browse
// with ↑/↓ (move), →/← (expand/collapse or dive/parent, when the box is empty), Enter
// picks, Esc runs onFoot; typing filters to matches + their ancestors (auto-expanded).
// The CALLER opens the session — refile opens a fresh dialog, capture's "Change
// inbox" swaps this view into an already-open one. opts:
//   { icon, title, placeholder?, searchAria, listAria, emptyText?,
//     rootNode?, excludeId?, leading?:[{id,title}], onPick(item), footLabel, onFoot }
function buildTreePicker(opts) {
  ioCard.innerHTML = '';
  ioCard.appendChild(dialogHead({ icon: opts.icon, title: opts.title }));

  const search = document.createElement('input');
  search.className = 'rf-search'; search.type = 'text'; search.placeholder = opts.placeholder || 'Search points…';
  search.setAttribute('aria-label', opts.searchAria || 'Search points');
  search.setAttribute('role', 'combobox'); search.setAttribute('aria-expanded', 'true');
  search.autocomplete = 'off'; search.spellcheck = false;
  ioCard.appendChild(search);

  const listEl = document.createElement('div'); listEl.className = 'rf-list'; listEl.id = 'tp-list';
  listEl.setAttribute('role', 'tree'); listEl.setAttribute('aria-label', opts.listAria || 'Points');
  search.setAttribute('aria-controls', 'tp-list');
  ioCard.appendChild(listEl);

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const footBtn = document.createElement('button'); footBtn.className = 'io-btn'; footBtn.type = 'button';
  footBtn.textContent = opts.footLabel; footBtn.addEventListener('click', () => opts.onFoot());
  foot.append(footBtn); ioCard.appendChild(foot);

  const rootNode  = opts.rootNode || root;
  const excludeId = opts.excludeId || '';
  const excludeIds = opts.excludeIds || null;   // UXP-133: bulk-refile self-guard (a Set of roots)
  const leading   = opts.leading || [];
  const expanded  = new Set();
  let activeIdx = 0, rows = [];

  // rowsFn: a caller can drive ANY tree (the tag browser passes tagTreeRows) instead of the
  // outline, so buildTreePicker is the shared tree navigator.
  // With rowsFn set, initial expansion comes from opts.initialExpanded (the caller knows its own
  // structure); the outline-seed below is skipped.
  const rowsFn = opts.rowsFn || ((q, exp) => treeRows(rootNode, { expanded: exp, excludeId, excludeIds, query: q }));
  // Initial expansion: small trees open fully (immediate overview); big ones start
  // collapsed to top-level points only (drill via twist / →, or just search). The
  // excluded subtree is ignored when counting. The 40-node threshold is a heuristic.
  if (opts.rowsFn) {
    (opts.initialExpanded || []).forEach(id => expanded.add(id));
  } else {
    const parents = []; let count = 0;
    const seed = n => {
      if (n.id === excludeId) return;
      const kids = n.children.filter(c => c.id !== excludeId);
      count++;
      if (kids.length) parents.push(n.id);
      kids.forEach(seed);
    };
    (rootNode.children || []).forEach(seed);
    if (count <= 40) parents.forEach(id => expanded.add(id));
  }

  function pick() { const it = rows[activeIdx]; if (it) opts.onPick(it); }
  function paintActive() {
    const els = listEl.querySelectorAll('.tp-row');
    els.forEach((el, i) => { el.classList.toggle('hi', i === activeIdx); el.setAttribute('aria-selected', String(i === activeIdx)); });
    if (rows.length) search.setAttribute('aria-activedescendant', 'tp-opt-' + activeIdx);
    else search.removeAttribute('aria-activedescendant');
    els[activeIdx]?.scrollIntoView({ block: 'nearest' });
  }
  function rebuild() {
    const q = search.value.trim();
    const ql = q.toLowerCase();
    const lead = leading
      .filter(l => q === '' || l.title.toLowerCase().includes(ql))
      .map(l => ({ id: l.id, title: l.title, depth: 0, hasChildren: false, expanded: false, match: true, top: true }));
    rows = [...lead, ...rowsFn(q, expanded)];
    // While filtering, default-highlight the first row that actually MATCHES the query:
    // ancestors are shown for context but must not steal Enter. Browsing (no query) keeps
    // the positional highlight (#822).
    if (q !== '' && rows.length) { const fm = rows.findIndex(r => r.match); if (fm >= 0) activeIdx = fm; }
    if (activeIdx >= rows.length) activeIdx = Math.max(0, rows.length - 1);
    renderTreeRows(listEl, rows, {
      activeIdx, filtering: q !== '', emptyText: opts.emptyText,
      onHover: i => { if (i !== activeIdx) { activeIdx = i; paintActive(); } },
      onToggle: i => toggleRow(i),
      onPick: i => { activeIdx = i; pick(); },
    });
    if (rows.length) search.setAttribute('aria-activedescendant', 'tp-opt-' + activeIdx);
    else search.removeAttribute('aria-activedescendant');
  }
  function toggleRow(i) {
    const r = rows[i]; if (!r || !r.hasChildren) return;
    if (expanded.has(r.id)) expanded.delete(r.id); else expanded.add(r.id);
    activeIdx = i; rebuild();
  }

  search.addEventListener('input', () => { activeIdx = 0; rebuild(); });
  search.addEventListener('keydown', e => {
    const browsing = search.value.trim() === '';
    if (e.key === 'ArrowDown') { e.preventDefault(); if (rows.length) { activeIdx = (activeIdx + 1) % rows.length; paintActive(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) { activeIdx = (activeIdx - 1 + rows.length) % rows.length; paintActive(); } }
    else if (e.key === 'Enter')  { e.preventDefault(); pick(); }
    else if (e.key === 'Escape') { e.preventDefault(); opts.onFoot(); }
    // →/← drive the tree only while the box is empty (otherwise they move the text
    // caret as usual — when filtering, the tree is auto-expanded so they're moot).
    else if (browsing && e.key === 'ArrowRight') {
      const r = rows[activeIdx]; if (!r || !r.hasChildren) return;
      e.preventDefault();
      if (!r.expanded) { expanded.add(r.id); rebuild(); }
      else if (activeIdx + 1 < rows.length) { activeIdx++; paintActive(); }
    }
    else if (browsing && e.key === 'ArrowLeft') {
      const r = rows[activeIdx]; if (!r) return;
      if (r.hasChildren && r.expanded) { e.preventDefault(); expanded.delete(r.id); rebuild(); }
      else { // jump to the parent row (nearest earlier row one level shallower)
        for (let j = activeIdx - 1; j >= 0; j--) { if (rows[j].depth === r.depth - 1) { e.preventDefault(); activeIdx = j; paintActive(); break; } }
      }
    }
  });
  rebuild();
  requestAnimationFrame(() => focusOnOpen(search, ioCard));
}
