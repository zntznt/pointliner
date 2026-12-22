

// ═════════════════════ DOMAIN: Refile, capture & strips ═════════════════════
// ─── refile ────────────────────────────────────────────────────────────────────
// Move a point's whole subtree to become the last child of another point chosen via
// a search picker (vs. drag / indent). Org-mode's refile.

// The one display label for a point inside any picker / navigator: a base shows a
// clean "Base" (not its raw table markdown — mirrors crumbLabel), a blank point a
// placeholder. Centralized so the flat and tree views never disagree.
function pickerTitle(n) {
  // #821: picker rows are user-facing labels: resolve artifact tokens and
  // links to their display text (displayText = flatten + linkText + strip), so the refile/
  // capture tree never prints a raw [[math:x827xhf4]] at the user. Base rows stay 'Base'.
  return n.type === 'base' ? 'Base' : (displayText(n) || '(untitled)');
}

// Pure model behind the point-tree navigator (the reusable tree powering the refile
// and inbox pickers, and any future structural sidebar). Flattens the outline into an
// ordered list of *visible* rows. Two modes, content-sniffed on `query`:
//   • browse (empty query): honor `expanded` (a Set of ids whose children are shown);
//     a row is a leaf when it has no non-excluded children.
//   • filter (non-empty): show every point whose title matches, PLUS the ancestors
//     that lead down to a match (structure/context preserved); all auto-expanded,
//     non-matching ancestors flagged `match:false` so the view can dim them.
// `excludeId` drops that point and its whole subtree (the refile self-guard; '' = none).
// Returns [{ id, title, depth, hasChildren, expanded, match }]. Pure over rootNode.
function treeRows(rootNode, opts) {
  opts = opts || {};
  const expanded  = opts.expanded || new Set();
  const excludeId = opts.excludeId || '';
  // UXP-133: excludeIds (a Set) drops several subtrees at once — the bulk-refile self-guard, so
  // the selected roots aren't offered as their own destination. `excludeId` (single) still works.
  const excludeIds = opts.excludeIds || null;
  const excluded = id => id === excludeId || (excludeIds && excludeIds.has(id));
  const q = (opts.query || '').trim().toLowerCase();
  const out = [];
  if (q) {
    // filter: a node is kept iff it matches or has a kept descendant.
    const collect = (n, depth) => {
      if (excluded(n.id)) return null;
      const title = pickerTitle(n);
      const selfMatch = title.toLowerCase().includes(q);
      const kids = [];
      for (const c of n.children) { const r = collect(c, depth + 1); if (r) kids.push(...r); }
      if (!selfMatch && !kids.length) return null;
      return [{ id: n.id, title, depth, hasChildren: kids.length > 0, expanded: true, match: selfMatch }, ...kids];
    };
    for (const c of (rootNode?.children || [])) { const r = collect(c, 0); if (r) out.push(...r); }
  } else {
    const walk = (n, depth) => {
      if (excluded(n.id)) return;
      const kids = n.children.filter(c => !excluded(c.id));
      const isExp = expanded.has(n.id);
      out.push({ id: n.id, title: pickerTitle(n), depth, hasChildren: kids.length > 0, expanded: isExp, match: false });
      if (kids.length && isExp) for (const c of kids) walk(c, depth + 1);
    };
    for (const c of (rootNode?.children || [])) walk(c, 0);
  }
  return out;
}

// Pure model behind the TAG BROWSER (the tag-tree front door). Turns collectTags' flat dotted
// list [{name:'thread/torn-letter', count}] into an indented, expand/collapsible tree of hashtag
// SEGMENTS, so the already-hierarchical tag namespace has a browsable door (P2). Emits the
// SAME row shape treeRows does, so renderTreeRows/buildTreePicker drive it with no fork — plus
// `count` (occurrences of this exact tag) and `structural` (a segment used only as a PREFIX of
// other tags, never bare: a grouping row, dimmed, no count — clicking it still filters
// hierarchically since `#thread` matches `#thread/*`). Two modes, content-sniffed on `query`,
// mirroring treeRows:
//   • browse (empty query): honor `expanded` (a Set of full tag paths).
//   • filter (non-empty): keep every tag path CONTAINING the query, plus the ancestors that lead
//     to a match (context), all auto-expanded; non-matching ancestors flagged match:false.
// Row: { id:fullPath, title:lastSegment, depth, hasChildren, expanded, match, count, structural }.
// Pure over `tags`.
function tagTreeRows(tags, opts = {}) {
  const expanded = opts.expanded || new Set();
  const q = (opts.query || '').trim().toLowerCase().replace(/^#/, '');
  const rootT = { kids: new Map() };
  for (const { name, count } of (tags || [])) {
    let cur = rootT, path = '';
    for (const seg of String(name).split('/')) {
      path = path ? path + '/' + seg : seg;
      if (!cur.kids.has(seg)) cur.kids.set(seg, { seg, path, count: 0, structural: true, kids: new Map() });
      cur = cur.kids.get(seg);
    }
    cur.count += count; cur.structural = false;   // a real (bare-used) tag at this exact path
  }
  const alpha = (a, b) => a.seg.localeCompare(b.seg);
  const row = (n, depth, extra) => ({ id: n.path, title: n.seg, depth, count: n.count,
    structural: n.structural,
    ariaLabel: n.structural ? ('#' + n.path + ', tag group') : ('#' + n.path + ', ' + n.count + ' point' + (n.count === 1 ? '' : 's')),
    ...extra });
  const out = [];
  if (q) {
    const collect = (n, depth) => {
      const kept = [];
      for (const k of [...n.kids.values()].sort(alpha)) { const r = collect(k, depth + 1); if (r) kept.push(...r); }
      const selfMatch = n.path.toLowerCase().includes(q);
      if (!selfMatch && !kept.length) return null;
      return [row(n, depth, { hasChildren: kept.length > 0, expanded: true, match: selfMatch }), ...kept];
    };
    for (const k of [...rootT.kids.values()].sort(alpha)) { const r = collect(k, 0); if (r) out.push(...r); }
  } else {
    const walk = (n, depth) => {
      const kids = [...n.kids.values()].sort(alpha);
      const isExp = expanded.has(n.path);
      out.push(row(n, depth, { hasChildren: kids.length > 0, expanded: isExp, match: false }));
      if (kids.length && isExp) for (const k of kids) walk(k, depth + 1);
    };
    for (const k of [...rootT.kids.values()].sort(alpha)) walk(k, 0);
  }
  return out;
}

// Move moveId's subtree under targetId (becomes targetId's last child). targetId ===
// root.id refiles to the top level. Guards self + own-descendant (would orphan the tree).
// LEAN FLOOR: resolve a /refile:TITLE query to a target point id, so a subtree can be refiled
// keyboard-only (no picker dialog). Pure, Node-testable. Rules, in order: the literal "top" / "top
// level" → root (lift out of all nesting); an EXACT title/alias match (case-insensitive) wins over a
// partial; else the FIRST contains-match in document order. Excludes the moved point (you can't refile
// into yourself; refileNodeTo's isDescOf guard also blocks a descendant target). Returns a target id,
// or null when nothing matches (the caller flashes why — never a silent no-op).
function resolveRefileTarget(title, moveId, rootNode = root) {
  const q = String(title || '').trim().toLowerCase();
  if (!q) return null;
  if (q === 'top' || q === 'top level') return rootNode.id;
  // skip the moved point AND its whole subtree (you can't refile into yourself) so a match is always a
  // REAL target — otherwise a name that only exists under the moved point would resolve, then no-op.
  const excluded = new Set([moveId]);
  (function walkFrom(n, drop) {
    for (const c of (n.children || [])) {
      const d = drop || c.id === moveId;   // once we're inside the moved subtree, drop everything under it
      if (d) excluded.add(c.id);
      walkFrom(c, d);
    }
  })(rootNode, false);
  let exact = null, partial = null;
  (function walk(n) {
    for (const c of (n.children || [])) {
      if (!excluded.has(c.id)) {
        const names = nodeNames(c).map(s => s.toLowerCase());
        if (exact == null && names.some(nm => nm === q)) exact = c.id;
        if (partial == null && names.some(nm => nm.includes(q))) partial = c.id;
      }
      walk(c);
    }
  })(rootNode);
  return exact || partial;
}

function refileNodeTo(moveId, targetId) {
  if (moveId === targetId || isDescOf(moveId, targetId)) return;
  const node = nodeById(moveId);
  const fromParent = parentOf(moveId);
  const target = nodeById(targetId);
  if (!node || !fromParent || !target) return;
  // leave edit mode on the moved node first (blur-during-render would clobber text)
  if (activeContentId === moveId) {
    const el = document.querySelector(`.node-content[data-id="${moveId}"][data-editing]`);
    if (el) el.blur();
  }
  if (!nodeById(moveId) || !nodeById(targetId)) return;
  pushUndo();
  const idx = fromParent.children.findIndex(c => c.id === moveId);
  if (idx === -1) return; // moved point not under its parent (shouldn't happen) — don't splice blind
  fromParent.children.splice(idx, 1);
  if (target.collapsed) target.collapsed = false;
  target.children.push(node);
  parentMap.set(node.id, target);
  markDirty();
  render();
  focusNode(moveId);
  const where = targetId === root.id ? 'Top level' : crumbLabel(target);
  flashHint(`Refiled ${ptsLabel(countPoints(node))} → ${where}`);
}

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
const notePointer = e => { const moved = pointerMoved(lastPointer, e.clientX, e.clientY); lastPointer = { x: e.clientX, y: e.clientY }; return moved; };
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
// The CALLER owns ioBack/ioReturnFocus — refile opens a fresh dialog, capture's "Change
// inbox" swaps this view into an already-open one. opts:
//   { icon, title, placeholder?, searchAria, listAria, emptyText?,
//     rootNode?, excludeId?, leading?:[{id,title}], onPick(item), footLabel, onFoot }
function buildTreePicker(opts) {
  ioCard.innerHTML = '';
  const head = document.createElement('div'); head.className = 'io-head';
  const ic = document.createElement('div'); ic.className = 'cmd-icon accent';
  setIcon(ic, opts.icon);
  const ttl = document.createElement('div'); ttl.className = 'io-title'; ttl.textContent = opts.title;
  head.append(ic, ttl); ioCard.appendChild(head);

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
  requestAnimationFrame(() => search.focus());
}

// UXP-133: the top-most selected subtrees — drop any selected node that has a selected ANCESTOR,
// so a bulk move relocates each subtree once (an ancestor already carries its selected descendants).
// refileNodeTo's isDescOf guard covers filing-into-a-member but NOT overlapping roots, so this is
// required, not cosmetic. Walks parentMap up from each selected id.
function selectionRoots(ids = selectedIds, pmap = parentMap) {
  const set = ids instanceof Set ? ids : new Set(ids);
  const roots = [];
  for (const id of set) {
    let anc = pmap.get(id), hasSelAnc = false;
    while (anc) { if (set.has(anc.id)) { hasSelAnc = true; break; } anc = pmap.get(anc.id); }
    if (!hasSelAnc) roots.push(id);
  }
  return roots;
}

// UXP-133: move several subtrees to one target in a single undo/render/toast. Skips a target that
// is a member (refileNodeTo's own guard) so the batch stays consistent. Returns how many moved.
function refileNodesTo(moveIds, targetId) {
  const target = nodeById(targetId);
  if (!target) return 0;
  // resolve nodes up front (ids are stable; nodes get spliced as we go)
  const movers = moveIds.map(id => ({ id, node: nodeById(id), from: parentOf(id) }))
    .filter(m => m.node && m.from && m.id !== targetId && !isDescOf(m.id, targetId));
  if (!movers.length) return 0;
  // leave edit mode on any moving node first (blur-during-render clobbers text)
  for (const m of movers) if (activeContentId === m.id) document.querySelector(`.node-content[data-id="${m.id}"][data-editing]`)?.blur();
  pushUndo();
  if (target.collapsed) target.collapsed = false;
  for (const m of movers) {
    const idx = m.from.children.findIndex(c => c.id === m.id);
    if (idx === -1) continue;
    m.from.children.splice(idx, 1);
    target.children.push(m.node);
    parentMap.set(m.node.id, target);
  }
  markDirty();
  render();
  const where = targetId === root.id ? 'Top level' : crumbLabel(target);
  flashHint(`Refiled ${movers.length} point${movers.length === 1 ? '' : 's'} → ${where}`);
  return movers.length;
}

// UXP-133: the bulk refile picker — the same tree navigator as single refile, excluding all
// selected roots, moving them together on pick.
function openBulkRefileDialog() {
  const roots = selectionRoots();
  if (!roots.length) return;
  const excludeIds = new Set(roots);
  ioReturnFocus = dialogReturnTarget();
  ioCancel = closeIo;
  buildTreePicker({
    icon: { fa: 'fa-solid fa-arrow-right-arrow-left', fb: '⇄' },
    title: `Refile ${roots.length} point${roots.length === 1 ? '' : 's'} to…`,
    searchAria: 'Search for a destination point',
    listAria: 'Destination points',
    excludeIds,
    leading: [{ id: root.id, title: 'Top level' }],
    onPick: it => { closeIo(); refileNodesTo(roots, it.id); clearSelection(); },
    footLabel: 'Cancel',
    onFoot: closeIo,
  });
  ioCard.setAttribute('aria-label', 'Refile points');
  ioBack.classList.add('on');
}

// The refile picker: a modal tree navigator. "Top level" is the leading option
// (refile out of nesting); the moved subtree is excluded; picking moves and closes.
function openRefileDialog(moveId) {
  const node = nodeById(moveId);
  if (!node) return;
  ioReturnFocus = dialogReturnTarget();
  ioCancel = closeIo;
  buildTreePicker({
    icon: { fa: 'fa-solid fa-arrow-right-arrow-left', fb: '⇄' },   // UXP-134: refile's own glyph (fa-left-right is the width glyph)
    title: 'Refile to…',
    searchAria: 'Search for a destination point',
    listAria: 'Destination points',
    excludeId: moveId,
    leading: [{ id: root.id, title: 'Top level' }],
    onPick: it => { closeIo(); refileNodeTo(moveId, it.id); },
    footLabel: 'Cancel',
    onFoot: closeIo,
  });
  ioCard.setAttribute('aria-label', 'Refile to');
  ioBack.classList.add('on');
}

// The TAG BROWSER (File menu → Browse tags): a front door onto the hashtag namespace, which is
// already hierarchical (#thread/torn-letter) and doc-wide indexed (collectTags).
// Reuses the shared tree navigator (buildTreePicker + tagTreeRows); the search
// box filters, ↑/↓ + →/← browse, Enter/click applies that tag as a document filter (the same
// `#tag` search a tag click in text runs — hierarchical, so #thread pulls in #thread/*). All
// parent paths open on entry (tag trees are shallow); a structural-only group is dimmed.
function openTagBrowser() {
  const tags = collectTags();
  ioReturnFocus = dialogReturnTarget();
  ioCancel = closeIo;
  const initialExpanded = [];
  const seen = new Set();
  for (const { name } of tags) {
    const parts = String(name).split('/'); let p = '';
    for (let i = 0; i < parts.length - 1; i++) { p = p ? p + '/' + parts[i] : parts[i]; if (!seen.has(p)) { seen.add(p); initialExpanded.push(p); } }
  }
  buildTreePicker({
    icon: { fa: 'fa-solid fa-tag', fb: '#' },
    title: 'Browse tags',
    placeholder: 'Filter tags…',
    searchAria: 'Filter tags',
    listAria: 'Tags',
    emptyText: tags.length ? 'No matching tags.' : 'No tags yet. Type # in a point to make one.',
    rowsFn: (q, expanded) => tagTreeRows(tags, { expanded, query: q }),   // expanded is buildTreePicker's own Set
    initialExpanded,
    onPick: it => {
      closeIo();
      const q = '#' + it.id;
      const sb = document.getElementById('search-box');
      sb.value = q; applySearch(q); sb.focus();
    },
    footLabel: 'Close',
    onFoot: closeIo,
  });
  ioCard.setAttribute('aria-label', 'Browse tags');
  ioBack.classList.add('on');
}

// ─── capture / quick inbox ─────────────────────────────────────────────────────
// Fast-add a point into a designated inbox from anywhere, without navigating there.
// Inboxes are a doc-level ORDERED LIST of up to 10 point ids (root.inboxes, persisted in
// the OPML head as <_inboxes>); slot N is inboxes[N-1]. The capture dialog overlays wherever
// you are, so capturing never moves you. A capture appends one point as the target inbox's
// last child (markdown-aware: a typed `- [ ]` becomes a to-do, `# x` a heading). The dialog
// stays open after each capture (the brain-dump flow) — clear, re-focus, ready for the next.
// captureSlot is the 1-based slot currently targeted (persists only for the dialog session).
const MAX_INBOXES = 10;
let captureDraft = '';
let captureCount = 0;
let captureSlot = 1;
let captureDue = null;  // pending due date (epoch-day) stamped onto the next capture, then cleared — the agenda "+" route (#463)
// Slot N's node (or null). Prunes a stale id (point deleted) lazily on read.
function inboxAt(slot) { const id = root.inboxes?.[slot - 1]; return id ? nodeById(id) : null; }
function resolveInbox() { return inboxAt(captureSlot) || root.inboxes?.map((_, i) => inboxAt(i + 1)).find(Boolean) || null; }
// The ONE answer to "where does a capture land right now", shared by the chip that NAMES the
// destination and the commit that USES it, so the two cannot disagree (#1517). No cross-slot
// redirect: nothing names one. #559's zero-setup promise is carried by `|| root` alone, plus
// normalizeCaptureSlot defaulting an unspecified slot to the first non-empty one.
//
// Pure: the id a capture targeting `slot` lands in, or null for the top level. A slot's own inbox
// or nothing.
function captureDestSlotId(inboxes, slot) {
  const list = Array.isArray(inboxes) ? inboxes : [];
  const i = Number(slot);
  if (!Number.isInteger(i) || i < 1 || i > list.length) return null;
  return list[i - 1] || null;
}
// The live reader both surfaces share. Returns `root` for the top level, never null.
function captureDest() { return nodeById(captureDestSlotId(root.inboxes, captureSlot)) || root; }
// P4/P3: changing the target changes WHERE YOUR NEXT CAPTURE GOES, so it is announced. Pure; `label` is the crumb, already resolved.
function captureDestSay(slot, label) {
  const n = slot === 10 ? '0' : String(slot);
  return label ? `Capturing to inbox ${n}: ${label}` : `Inbox ${n} is not set. Captures land at the top level.`;
}
function inboxSlotOf(nodeId) { const i = (root.inboxes || []).indexOf(nodeId); return i < 0 ? 0 : i + 1; }
// #1582: the ONE canonical form of the slot list, shared by every reader and writer. Slot N is
// list[N-1], so an empty slot is a POSITIONAL null, not garbage: [null, null, id] means "inbox 3 is
// id", and dropping it would renumber every inbox after it. Anything that is
// not a point id becomes an empty slot (the slots after it keep their numbers), the list stops at
// MAX_INBOXES, and trailing empties are trimmed so the persisted list stays tight. Pure.
function normalizeInboxSlots(list) {
  if (!Array.isArray(list)) return [];
  const out = list.slice(0, MAX_INBOXES).map(x => (typeof x === 'string' && x ? x : null));
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}
// The OPML head's slot list, as fromOpml reads it. A file from before multi-inbox carries a single
// <_inbox> pointer instead, which migrates into slot 1. Pure over a parsed document.
function inboxSlotsFromHead(doc) {
  const slots = normalizeInboxSlots(headJSONArray(doc, '_inboxes'));
  if (slots.length) return slots;
  const legacy = doc.querySelector('head > _inbox')?.textContent?.trim();
  return legacy ? [legacy] : [];
}
// Set slot N to a point id (extending the list with empty slots if needed, capped at 10).
function setInboxSlot(slot, nodeId) {
  if (slot < 1 || slot > MAX_INBOXES) return;
  const list = (root.inboxes || []).slice();
  while (list.length < slot) list.push(null);
  list[slot - 1] = nodeId;
  root.inboxes = normalizeInboxSlots(list);
  markDirty();
}
function removeInboxSlot(slot) {
  if (!root.inboxes || slot < 1 || slot > root.inboxes.length) return;
  pushUndo(); // doc-level config rides the root snapshot, same as template forget (UXP-82)
  root.inboxes.splice(slot - 1, 1);
  root.inboxes = normalizeInboxSlots(root.inboxes);   // #1582: removing the last slot behind an empty one must not leave a trailing null
  markDirty();
}
// Reorder the inbox list so a chip's SLOT NUMBER (which capture key it answers to) changes: pull the id
// out of `from` and reinsert at `to` (1-based slots). Pure over the list so it's Node-testable; the
// caller pushUndo()s + markDirty()s. Trailing nulls are trimmed to keep the persisted list tight, the
// same invariant setInboxSlot maintains.
function reorderInboxList(list, from, to) {
  const arr = (list || []).slice();
  if (from < 1 || from > arr.length || to < 1 || to > arr.length || from === to) return arr;
  const [id] = arr.splice(from - 1, 1);
  arr.splice(to - 1, 0, id);
  while (arr.length && !arr[arr.length - 1]) arr.pop();
  return arr;
}
function moveInboxSlot(from, to) {
  if (!root.inboxes) return;
  const next = reorderInboxList(root.inboxes, from, to);
  if (next.length === root.inboxes.length && next.every((x, i) => x === root.inboxes[i])) return; // no-op
  pushUndo();
  root.inboxes = next;
  markDirty();
}

// Capture lives in a TOOLBAR STRIP (like the agenda), not a modal — you can insert without
// interrupting the main view (it stays live and undimmed below). Toggled by btn-capture and
// the ⌘⇧I / ⌘⇧1-0 shortcuts. `captureOpen` mirrors the strip's .on class.
let captureOpen = false;
let captureManage = false;   // is the destination picker (second line) expanded?

// Open (or re-target) the strip for `slot` (default: first non-empty slot, else 1). If a slot
// is passed and it's empty but a point is selected/focused, that point BECOMES that slot's
// inbox (the "capture to a slot that isn't set yet → adopt the current point" rule). Focuses
// the input so you can type immediately; the outline stays live below.
function openCaptureDialog(slot) {   // name kept: still the single entry point for all callers
  const wasOpen = captureOpen;
  // #1515: remember the interrupted edit by POINT ID, not by element: a committed capture calls
  // render(), which detaches a stored element. `armChromeReturn` stores { id, offset } and
  // `restoreChromeReturn` re-queries by id: the mechanism Ctrl+F already uses and the one §3
  // documents. captureReturnId is the coarser fallback for when no edit was interrupted at all.
  if (!wasOpen) { captureCount = 0; armChromeReturn(); captureReturnId = captureCurrentPointId(); captureManage = false; } // captureDraft survives close/reopen; cleared only on successful capture (§6, UXP-84)
  captureSlot = normalizeCaptureSlot(slot);
  captureOpen = true;
  document.getElementById('capture-strip').classList.add('on');
  const btn = document.getElementById('btn-capture');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  document.getElementById('qb-capture')?.setAttribute('aria-pressed', 'true');   // #566: the quick-bar twin mirrors
  renderCaptureStrip();
  requestAnimationFrame(() => document.getElementById('cap-input')?.focus());
}
// #1519: which keys a transient strip's input lets THROUGH to the global handler. A plain key in
// the box is an EDIT, not a command, and stays; undo/redo and the strip's OWN toggle, which §3
// documents as "the same chord closes it", must pass.
//
// An ALLOW-LIST, not "forward every modified chord". The global handler claims Ctrl+V whenever
// `activeContentId == null` (always true inside a strip) and Ctrl+C / Ctrl+X whenever points are
// selected -- so a blanket forward would paste POINTS into the outline instead of text into the
// box, and copy the selected points instead of the selected text. Those chords belong to the
// textarea, and the list says which ones do not.
//
// `typed` = has this textarea been edited since it was BUILT. Undo/redo pass only when it has not.
// Mid-draft, Ctrl+Z is native text undo; forwarding it there would undo a POINT while the user meant
// "take back what I just typed". After a commit the strip rebuilds its textarea, so the native
// history is empty and the document stack is the only thing left to undo. Pure.
function stripChordPasses({ key, ctrl, shift, alt, typed }) {
  if (key === 'Tab') return true;                 // the focus trap owns Tab
  if (!ctrl || alt) return false;
  const k = String(key || '').toLowerCase();
  if (k === 'z' || k === 'y') return !typed;      // undo / redo, once the box has none of its own
  if (shift && (k === 'i' || k === 'j')) return true;   // the strips' own toggles (Inbox, Journal)
  return false;
}
// The live reader: `typed` is stamped on the element by each strip's `input` listener, so a
// rebuilt textarea (what a commit does) starts clean without anyone having to remember to reset it.
function stripKeyEscapes(e) {
  return stripChordPasses({
    key: e.key, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey,
    typed: (e.currentTarget || e.target)?.dataset?.typed === '1',
  });
}

// #1515: ONE way back out of a toolbar strip, shared by capture, journal and chronicle. Each
// commit path calls render(), which detaches a stored element, so all three return by id.
//
// Pure: which exit a strip takes. `restored` is the outcome of the shared chrome-return (the
// interrupted edit, caret and all -- the same mechanism Ctrl+F uses). Failing that, the Escape
// blur rung: <body> with a PAINTED, ANNOUNCED row cursor. The toolbar button is the last resort,
// for a document with no points to go back to, and it is the only case where it is not a dead end.
function stripExitPlan(restored, returnId, firstRowId) {
  if (restored) return { to: 'edit', id: null };
  const id = returnId ?? firstRowId ?? null;
  return id != null ? { to: 'cursor', id } : { to: 'button', id: null };
}
function stripReturnFocus(returnId, btnId) {
  // Only offer a point that is actually ON SCREEN: the remembered point can be stale (the row cursor still names a node a later render dropped), and
  // moveRowCursor would then set selFocusId to it, paint nothing, and announce a positionless
  // "(empty point)" -- a row cursor that does not exist, which is worse than the first row.
  const live = returnId != null && typeof flatIndex !== 'undefined' && flatIndex.get(returnId) != null ? returnId : null;
  const plan = stripExitPlan(restoreChromeReturn(), live, flatRows.find(r => !r.searchCtx)?.node.id ?? null);
  if (plan.to === 'edit') return;
  // Blur first: focus parked on a toolbar button means the outline's arrows do not reach the row
  // cursor at all (outlineOwnsKeys, #1512) and Enter re-opens the strip you were leaving.
  if (plan.to === 'cursor') { document.activeElement?.blur?.(); moveRowCursor(plan.id); return; }
  document.getElementById(btnId)?.focus();
}

let captureReturnId = null;
function closeCapture() {
  // #1515: IDEMPOTENT, so a second close door (with the return target already consumed) cannot
  // override the focus the first pass restored.
  if (!captureOpen) return;
  captureOpen = false; captureManage = false; captureDue = null; // drop any pending agenda-"+" date (#463)
  document.getElementById('capture-strip').classList.remove('on');
  const btn = document.getElementById('btn-capture');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  document.getElementById('qb-capture')?.setAttribute('aria-pressed', 'false');   // #566: the quick-bar twin mirrors
  const back = captureReturnId; captureReturnId = null;
  // The strip is a toolbar band, not a modal, so a capture must not move you off what you were
  // doing. One exit, shared with the journal and chronicle strips.
  stripReturnFocus(back, 'btn-capture');
}
function toggleCapture() { if (captureOpen) closeCapture(); else openCaptureDialog(); }
// Resolve which slot to target: an explicit slot if given; if that slot is empty, try to
// adopt the current point (edit target or row cursor) as that slot's inbox; else fall back
// to the first non-empty slot, else slot 1.
function normalizeCaptureSlot(slot) {
  if (slot && slot >= 1 && slot <= MAX_INBOXES) {
    if (!inboxAt(slot)) {
      const cur = captureCurrentPointId();
      if (cur) { setInboxSlot(slot, cur); flashHint(`Set as inbox ${slot}`); }
    }
    return slot;
  }
  const first = (root.inboxes || []).findIndex(Boolean);
  return first >= 0 ? first + 1 : 1;
}
// The point a slot-shortcut adopts when its slot is empty: the point being edited, else the
// row cursor. Null when neither (e.g. nothing focused) → the dialog just shows "choose".
function captureCurrentPointId() {
  const id = (typeof activeContentId !== 'undefined' && activeContentId) || selFocusId || selAnchorId || null;
  return id && nodeById(id) ? id : null;
}
// While the dialog is open, a slot shortcut MOVES the selector (no reopen): retarget the
// slot (adopting the current point if empty is not applicable here — the user is in the
// dialog, not on a point), and re-render the capture view.
function captureTargetSlot(slot) {
  if (slot < 1 || slot > MAX_INBOXES) return;
  captureSlot = slot;
  renderCaptureStrip({ keepFocus: true });
  const dest = captureDest();
  announce(captureDestSay(slot, dest === root ? null : crumbLabel(dest)));
}

// Build the strip: one compact row [▾ dest] [input] [Capture]. The destination ▾ toggles a
// second line (slot chips + add/remove) — the manager, in-strip, no modal. `keepFocus` avoids
// stealing focus back to the input on a re-render triggered from within the strip (e.g. a chip
// click), so keyboard flow isn't disrupted.
function renderCaptureStrip({ keepFocus = false } = {}) {
  const strip = document.getElementById('capture-strip');
  if (!strip) return;
  const hadFocus = keepFocus && strip.contains(document.activeElement) && document.activeElement.id !== 'cap-input';
  strip.innerHTML = '';
  // #1517: read through the SHARED destination, so the name on the chip is the place the commit
  // will use. `null` here means "the top level", which is what the copy below says.
  const landing = captureDest();
  const inbox = landing === root ? null : landing;

  // ── row 1: destination · input · capture ──
  const row = document.createElement('div'); row.className = 'cap-row';

  // Destination: a two-part control (#421). The NAME (with its slot
  // number) — the big, obvious zone — does the SAFE frequent thing: it opens/closes the manager
  // (second strip) to change, add, remove, or reorder inboxes. Navigation to the inbox point
  // moves to the small trailing ↗ jump segment, so "capturing never navigates you" holds for
  // every large click zone.
  const dest = document.createElement('div'); dest.className = 'cap-dest-btn' + (captureManage ? ' open' : '');
  const name = document.createElement('button'); name.type = 'button'; name.className = 'cap-dest-name-btn';
  // #559: no inbox is a WORKING state, not a gate — captures land at the top level, and the
  // chip names that destination honestly (no slot number: the slot is empty, top level is
  // the fallback, not the slot's value). Neutral ink: a working default is not a warning.
  name.innerHTML = inbox
    ? `<span class="cap-slot-n">${captureSlot === 10 ? '0' : captureSlot}</span> <span class="cap-dest-name">${escHtml(crumbLabel(inbox))}</span>`
    : `<span class="cap-dest-name">top level</span>`;
  name.setAttribute('aria-expanded', String(captureManage));
  name.title = inbox ? 'Choose or manage inboxes' : 'Captures land at the top level. Click to set an inbox.';
  name.setAttribute('aria-label', inbox
    ? `Capture destination: inbox ${captureSlot === 10 ? '0' : captureSlot}, ${crumbLabel(inbox)}. Click to choose or manage inboxes.`
    : 'Capture destination: top level (no inbox set). Click to choose or manage inboxes.');
  name.addEventListener('click', () => { captureManage = !captureManage; renderCaptureStrip(); });
  dest.appendChild(name);
  if (inbox) {
    const jump = document.createElement('button'); jump.type = 'button'; jump.className = 'cap-dest-jump';
    jump.title = 'Go to this inbox point';
    jump.setAttribute('aria-label', `Go to inbox ${captureSlot === 10 ? '0' : captureSlot}: ${crumbLabel(inbox)}`);
    jump.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>';   // the outward-jump cue, same metaphor as the cross-doc link arrow
    jump.addEventListener('click', () => { zoomInto(inbox.id); });   // navigate to where captures land
    dest.appendChild(jump);
  }

  const input = document.createElement('textarea');
  input.id = 'cap-input'; input.className = 'cap-input'; input.rows = 1; input.value = captureDraft;
  input.placeholder = 'Type a point to capture…';
  input.setAttribute('aria-label', 'Text to capture');
  input.spellcheck = true;
  input.addEventListener('input', () => { input.dataset.typed = '1'; captureDraft = input.value; capBtn.disabled = !input.value.trim(); autoGrowCapInput(input); });
  input.addEventListener('keydown', capInputKeydown);
  // pending agenda-"+" due date: a removable chip so the target date is visible and dismissable (#463, P2/P4)
  if (captureDue !== null) {
    const dueChip = document.createElement('button'); dueChip.type = 'button'; dueChip.className = 'cap-due-chip';
    const dueLbl = formatDateConcrete(captureDue);
    dueChip.innerHTML = `due ${escHtml(dueLbl)} <span class="cap-due-x" aria-hidden="true">×</span>`;
    dueChip.setAttribute('aria-label', `Capturing with due date ${dueLbl}. Activate to remove the date.`);
    dueChip.title = 'Remove the due date';
    dueChip.addEventListener('click', () => { captureDue = null; renderCaptureStrip({ keepFocus: true }); });
    row.appendChild(dueChip);
  }
  row.appendChild(input);
  row.appendChild(dest); // input leads on every width (content before chrome); destination, commit, dismiss follow

  const capBtn = document.createElement('button'); capBtn.type = 'button'; capBtn.className = 'cap-go'; capBtn.textContent = 'Capture';
  capBtn.disabled = !(captureDraft || '').trim(); capBtn.addEventListener('click', () => doCapture());
  row.appendChild(capBtn);

  // no in-strip close: the toolbar toggle is the open AND close door (aria-pressed), same as the agenda strip; Esc and the chord also close
  strip.appendChild(row);

  // ── row 2 (manager): slot chips + add/remove — shown only when the ▾ is open ──
  if (captureManage) strip.appendChild(buildCaptureManager());

  if (!hadFocus) requestAnimationFrame(() => { const i = document.getElementById('cap-input'); if (i) { i.focus(); autoGrowCapInput(i); } });
}

function autoGrowCapInput(el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 120) + 'px'; }

function capInputKeydown(e) {
  // ⌘/Ctrl+Shift+<N> switches the target slot in place (no reopen). e.code so macOS
  // Option-glyphs don't apply; stopPropagation so the global handler doesn't also fire.
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
    e.preventDefault(); e.stopPropagation();
    const d = +e.code.slice(5); captureTargetSlot(d === 0 ? 10 : d); return;
  }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doCapture(); }
  // #1515: stopPropagation is load-bearing, not tidiness. Without it this Escape closes the strip
  // and then BUBBLES to the #capture-strip listener, which closes it a second time -- the second
  // pass finds the return target consumed and parks focus on the toolbar button.
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (captureManage) { captureManage = false; renderCaptureStrip(); } else closeCapture(); } // one layer out (P1-3); draft survives (§6, UXP-84)
  else if (!stripKeyEscapes(e)) e.stopPropagation();   // #1519: edits stay, listed global chords pass
}

// The in-strip destination manager (second line): a chip per configured inbox to target it,
// each with a remove ✕, plus an "Add inbox" that opens the tree picker for the point.
function buildCaptureManager() {
  const mgr = document.createElement('div'); mgr.className = 'cap-mgr'; mgr.setAttribute('role', 'group'); mgr.setAttribute('aria-label', 'Inboxes');
  const slots = root.inboxes || [];
  slots.forEach((id, i) => {
    if (!id) return;
    const n = nodeById(id); if (!n) return;
    const slot = i + 1;
    const chip = document.createElement('div'); chip.className = 'cap-chip' + (slot === captureSlot ? ' cur' : '');
    // A chip is four parts (#421): the SLOT BADGE and the NAME, the whole visible identity of
    // the chip, both SELECT this inbox as the capture target (the frequent, safe action). The small ↗
    // JUMP segment zooms into that inbox's point, and the ✕ removes it. Every segment carries
    // a title so sighted mouse users can read the seams, not just assistive tech.
    const selectSlot = () => { captureSlot = slot; captureManage = false; renderCaptureStrip(); };
    const badge = document.createElement('button'); badge.type = 'button'; badge.className = 'cap-chip-badge' + (slot === captureSlot ? ' cur' : '');
    badge.innerHTML = `<span class="cap-slot-n">${slot === 10 ? '0' : slot}</span>`;
    badge.setAttribute('aria-pressed', String(slot === captureSlot));
    badge.setAttribute('aria-label', `Capture to inbox ${slot}: ${crumbLabel(n)}`);
    badge.title = 'Set as capture target';
    badge.addEventListener('click', selectSlot);
    const pick = document.createElement('button'); pick.type = 'button'; pick.className = 'cap-chip-pick';
    pick.innerHTML = escHtml(crumbLabel(n));
    pick.setAttribute('aria-pressed', String(slot === captureSlot));
    pick.setAttribute('aria-label', `Capture to inbox ${slot}: ${crumbLabel(n)}`);
    pick.title = 'Set as capture target';
    pick.addEventListener('click', selectSlot);   // the name selects too: the whole chip is the safe action
    const jump = document.createElement('button'); jump.type = 'button'; jump.className = 'cap-chip-jump';
    jump.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>';
    jump.setAttribute('aria-label', `Go to inbox ${slot}: ${crumbLabel(n)}`);
    jump.title = 'Go to this inbox point';
    jump.addEventListener('click', () => { zoomInto(n.id); });   // navigation lives on the small segment
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'cap-chip-rm'; rm.textContent = '✕';  // one glyph per concept: chip removes match .sh-chip-x
    rm.setAttribute('aria-label', `Remove inbox ${slot}: ${crumbLabel(n)}`);
    rm.title = 'Remove inbox';
    rm.addEventListener('click', () => {
      removeInboxSlot(slot);
      flashHint(`Removed inbox ${slot === 10 ? '0' : slot}`); // P4 confirm, matching the bullet-menu path (UXP-82)
      if (captureSlot > (root.inboxes || []).length) captureSlot = Math.max(1, (root.inboxes || []).findIndex(Boolean) + 1);
      renderCaptureStrip();
    });
    // Reorder to change which capture key (#) an inbox answers to: drag on desktop, Alt+Left/Right on a
    // focused chip everywhere (the app-wide Alt+Arrow=move grammar; the keyboard path is the touch + a11y
    // fallback, since HTML5 drag never fires on touch). A move re-renders + keeps focus/announces the slot.
    const nInboxes = slots.filter(Boolean).length;
    pick.setAttribute('aria-description', `Slot ${slot} of ${nInboxes}. Alt+Left or Alt+Right to reorder.`);
    if (!IS_TOUCH) {
      chip.draggable = true;
      chip.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', String(slot)); e.dataTransfer.effectAllowed = 'move'; chip.classList.add('cap-chip-drag'); });
      chip.addEventListener('dragend', () => chip.classList.remove('cap-chip-drag'));
      chip.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
      chip.addEventListener('drop', e => {
        e.preventDefault();
        const from = +e.dataTransfer.getData('text/plain');
        if (from && from !== slot) { moveInboxSlot(from, slot); captureSlot = slot; renderCaptureStrip(); }
      });
    }
    pick.addEventListener('keydown', e => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const to = e.key === 'ArrowLeft' ? slot - 1 : slot + 1;
        if (to >= 1 && to <= nInboxes) { moveInboxSlot(slot, to); captureSlot = to; renderCaptureStrip(); announce(`Inbox moved to slot ${to === 10 ? '0' : to}`); }
      }
    });
    chip.append(badge, pick, jump, rm); mgr.appendChild(chip);
  });
  if (slots.filter(Boolean).length < MAX_INBOXES) {
    const add = document.createElement('button'); add.type = 'button'; add.className = 'cap-add';
    add.innerHTML = '<span aria-hidden="true">+</span> Add inbox';
    add.setAttribute('aria-label', 'Add an inbox');
    add.addEventListener('click', () => captureAddInbox());
    mgr.appendChild(add);
  }
  return mgr;
}

// Add-an-inbox: the tree picker (a modal is fine for this rare, one-off pick of WHICH point
// becomes an inbox — the capture flow itself never leaves the strip). Lands in the next slot.
function captureAddInbox() {
  // buildTreePicker only fills ioCard — the caller must OPEN the modal overlay (ioBack.on)
  // and set the io plumbing, exactly like openRefileDialog.
  ioReturnFocus = dialogReturnTarget();
  ioCancel = closeIo;
  const back = () => { closeIo(); captureManage = true; requestAnimationFrame(() => { if (captureOpen) renderCaptureStrip(); }); };
  buildTreePicker({
    icon: { fa: 'fa-solid fa-inbox', fb: '⤓' },
    title: 'Add an inbox',
    searchAria: 'Search for an inbox point',
    listAria: 'Inbox candidates',
    onPick: it => {
      // If this point is ALREADY an inbox, re-selecting it must retarget capture to its
      // existing slot, not append a duplicate. The bullet-menu Set-as-inbox path guards via
      // inboxSlotOf too.
      const existing = inboxSlotOf(it.id);
      if (existing) { captureSlot = existing; back(); return; }
      const slot = (root.inboxes || []).length + 1;
      if (slot <= MAX_INBOXES) { setInboxSlot(slot, it.id); captureSlot = slot; }
      back();
    },
    footLabel: 'Cancel',
    onFoot: back,
  });
  ioCard.setAttribute('aria-label', 'Add an inbox');
  ioBack.classList.add('on');
}

function doCapture() {
  // #559: capture works with ZERO setup. No inbox configured → the top level is the
  // working default; setting an inbox is the refinement, never the gate. Config must not
  // precede value. That default is `captureDest()`'s own `|| root`, NOT a fallback into
  // whichever other slot happens to be set (#1517).
  const inbox = captureDest();   // #1517: the same reader the chip names, so they cannot disagree
  const text = (captureDraft || '').replace(/\s+$/, ''); // drop trailing blank lines/space
  if (!text.trim()) { flashHint('Type something to capture'); return; } // P4: never silent (UXP-83); the toast is the one feedback channel
  pushUndo();
  const n = mkNode(text);
  n.type = deriveTypeFromText(text) || 'ul';
  n.checked = todoDoneFromText(text);
  if (captureDue !== null) setDateProp(n, 'due', formatEpochDays(captureDue)); // agenda "+" route (#463)
  if (inbox.collapsed) inbox.collapsed = false;
  inbox.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, inbox);
  markDirty();
  render();
  captureCount++;
  captureDraft = '';
  const dueLabel = captureDue !== null ? ` · due ${formatDateConcrete(captureDue)}` : '';
  captureDue = null; // one capture consumes the pending date; the next is an ordinary capture
  // the running count rides the canonical toast (§6 one-pattern rule); no in-strip feedback line
  flashHint(`✓ Captured ${captureCount === 1 ? '1 point' : captureCount + ' points'} · ${inbox === root ? 'top level' : crumbLabel(inbox)}${dueLabel}`);
  renderCaptureStrip(); // clear + keep the strip open for the next capture (brain-dump flow)
}

// Append one markdown-aware point (like doCapture) to the resolved inbox, or to the top
// level when no inbox is set (#559: the same zero-setup default as the strip). Returns the
// node, or null if the text is blank. Shared by the URL-append route (#465); the text is
// PLAIN TEXT into node.text — never evaluated, no pill promotion from the source.
function appendTextToInbox(text) {
  const t = String(text || '').replace(/\s+$/, '');
  if (!t.trim()) return null;
  const inbox = resolveInbox() || root;
  pushUndo();
  const n = mkNode(t);
  n.type = deriveTypeFromText(t) || 'ul';
  n.checked = todoDoneFromText(t);
  if (inbox.collapsed) inbox.collapsed = false;
  inbox.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, inbox);
  markDirty();
  return n;
}

// Combine a shared body / title / url into one point's plain text (#465). The body leads; a
// title is prepended only when the body doesn't already start with it; a url is appended on its
// own line when present and not already in the text. All plain text — never a pill. Pure.
function buildSharePointText(body, title, url) {
  const b = (body || '').trim(), t = (title || '').trim(), u = (url || '').trim();
  let head = b;
  if (t && !b) head = t;                                   // title-only share
  else if (t && b && !b.startsWith(t)) head = `${t}: ${b}`;  // title + body (no em dash — this is text the user reads)
  const parts = [];
  if (head) parts.push(head);
  if (u && !head.includes(u)) parts.push(u);
  return parts.join('\n').trim();
}

// #465: URL-based capture. `?append=<text>` (and the PWA share_target, which routes shared
// title/text/url to the same param) drops ONE point into the inbox on load, then strips the
// param so a reload never re-appends. HOSTED-only + secure-context (PWA-exception rule): inert
// and silent from a file:// open. Plain text only — the param is NEVER evaluated. Runs after the
// OPFS boot reconcile (chained on it), because that reconcile can swap in the durable copy and
// erase an append made before it. Any link can trigger
// this, so the write is capped, one undo step, and the toast names it and the undo key.
const URL_APPEND_MAX = 10000;   // chars: far past any real share, short of a link-sized flood
// #1893: any website can link here with ?append=, so the captured text is shown and the user decides
// before it is written. Pure: the dialog's options for openConfirmDialog.
function urlAppendConfirm(text) {
  const t = String(text || ''), preview = t.length > 200 ? t.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '') + '...' : t;
  return {
    title: 'Add this point from a link?',
    message: `A link asked to add this to your document: "${preview}". Add it only if you opened the link or shared it yourself.`,
    confirmLabel: 'Add point',
    cancelLabel: 'Discard',
  };
}
async function handleUrlAppend() {
  if (location.protocol === 'file:' || !window.isSecureContext) return; // hosted enhancement only
  let params;
  try { params = new URL(location.href).searchParams; } catch { return; }
  // `append` is the direct form; the PWA share_target maps shared text→append but may also
  // send title/url separately (sharing a web page). Nothing to do if none are present.
  if (params.get('append') == null && params.get('title') == null && params.get('url') == null) return;
  // strip the params FIRST (before any early return), so a reload/back never re-appends
  try {
    const u = new URL(location.href);
    ['append', 'title', 'text', 'url'].forEach(k => u.searchParams.delete(k));
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch {}
  // combine into one point's text: the shared body, then a title/url if they add info
  const full = buildSharePointText(params.get('append'), params.get('title'), params.get('url'));
  if (!full) return;
  const text = full.slice(0, URL_APPEND_MAX).replace(/[\uD800-\uDBFF]$/, '');   // never split a surrogate pair
  // #1791: a capture is the user acting, so it ends the first-run Welcome chooser as any pick does. Left
  // open, its #1192 gate keeps the captured point out of autosave while the toast says Captured.
  if (_welcomeOpen) closeIo();
  if (!(await openConfirmDialog(urlAppendConfirm(text)))) { flashHint('Discarded. Nothing was added to your document.'); return; }
  const n = appendTextToInbox(text);   // never null for non-blank text (#559: top level is the zero-setup default)
  if (!n) return;
  render();
  const dest = resolveInbox();
  const cut = text.length < full.length ? ` (first ${URL_APPEND_MAX.toLocaleString('en-US')} characters)` : '';
  flashHint(`✓ Captured to ${dest ? crumbLabel(dest) : 'top level'}${cut}: ${textForDisplay(n).slice(0, 40)}. ${undoHint(IS_TOUCH, MOD)}`);
}

// ─── journal / daily-notes ────────────────────────────────────────────────────
// Open (or create) today's journal entry and zoom into it.
// Append mode: find or create a "Journal" top-level home point, then find or create
//   a dated child point for today. Zoom + focus the entry.
// File mode (workspace-gated): open/create YYYY-MM-DD.opml in the workspace folder;
//   if no workspace is connected, fall back to append mode with a hint.

// ── journal strip: capture's twin for today's entry (DL §4: docked strips share one
//    grammar). The date chip is segmented: year / month / day each navigate to that
//    level of the journal tree. `journalOpen` mirrors the strip's .on class.
let journalOpen = false, journalDraft = '', journalCount = 0, journalReturnId = null;
function toggleJournalStrip() { if (journalOpen) closeJournalStrip(); else openJournalStrip(); }
function openJournalStrip() {
  if (!journalOpen) { journalCount = 0; armChromeReturn(); journalReturnId = captureCurrentPointId(); } // #1515: by id, not by element (a commit re-renders); journalDraft survives close/reopen (§6)
  journalOpen = true;
  document.getElementById('journal-strip').classList.add('on');
  const btn = document.getElementById('btn-journal');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderJournalStrip();
  requestAnimationFrame(() => document.getElementById('jr-input')?.focus());
}
function closeJournalStrip() {
  if (!journalOpen) return;   // #1515: idempotent, so no second door can undo the first's restore
  journalOpen = false;
  document.getElementById('journal-strip').classList.remove('on');
  const btn = document.getElementById('btn-journal');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const back = journalReturnId; journalReturnId = null;
  stripReturnFocus(back, 'btn-journal');
}
function renderJournalStrip() {
  const strip = document.getElementById('journal-strip');
  strip.innerHTML = '';
  if (!journalOpen) return;
  const iso = todayISO(), [y, mo, d] = isoParts(iso);   // negative-year-safe (#527)
  const row = document.createElement('div'); row.className = 'cap-row';

  const input = document.createElement('textarea');
  input.id = 'jr-input'; input.className = 'cap-input'; input.rows = 1; input.value = journalDraft;
  input.placeholder = "Type a point for today's journal…";
  input.setAttribute('aria-label', "Text for today's journal");
  input.spellcheck = true;
  input.addEventListener('input', () => { input.dataset.typed = '1'; journalDraft = input.value; goBtn.disabled = !input.value.trim(); autoGrowCapInput(input); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doJournalAdd(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeJournalStrip(); } // #1515: a handled key stops here; draft survives (§6)
    else if (!stripKeyEscapes(e)) e.stopPropagation();   // #1519: edits stay, listed global chords pass
  });
  row.appendChild(input);

  // the date it saves to, segmented: each part opens that level of the journal
  const chip = document.createElement('div'); chip.className = 'cap-chip';
  chip.setAttribute('role', 'group'); chip.setAttribute('aria-label', "Today's journal date");
  [[y, 'year', 1], [mo, 'month', 2], [d, 'day', 3]].forEach(([label, level, depth]) => {
    const seg = document.createElement('button'); seg.type = 'button'; seg.className = 'cap-chip-pick';
    seg.textContent = label;
    seg.title = 'Open journal ' + level;
    seg.setAttribute('aria-label', 'Open journal ' + level + ' ' + label);
    seg.addEventListener('click', () => openJournalLevel(depth));
    chip.appendChild(seg);
  });
  row.appendChild(chip);

  const goBtn = document.createElement('button'); goBtn.type = 'button'; goBtn.className = 'cap-go'; goBtn.textContent = 'Journal';
  goBtn.disabled = !journalDraft.trim();
  goBtn.addEventListener('click', () => doJournalAdd());
  row.appendChild(goBtn);
  strip.appendChild(row);
}
// Zoom to the year (depth 1), month (2) or day (3) node of today's journal path,
// creating the path as needed (the same find-or-create walk the entry uses). In
// file mode the day file IS the journal, so every segment opens today's file.
function openJournalLevel(depth) {
  // the strip stays open across the jump, same as the agenda when zooming from a chip
  const mode = root.journal?.mode || 'append';
  if (mode === 'file' && workspaceDir) { openJournalEntry(); return; }
  const iso = todayISO(), segs = isoParts(iso);   // negative-year-safe (#527)
  pushUndo();
  const home = findOrCreateJournalHome();
  let parent = home, entry = home;
  for (let i = 0; i < depth; i++) {
    const r = findOrCreateChild(parent, segs[i], (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; }, i === 2);
    entry = r.entry; parent = r.entry;
  }
  markDirty(); render();
  zoomInto(entry.id); focusNode(entry.id);
}
function doJournalAdd() {
  const text = (journalDraft || '').replace(/\s+$/, '');
  if (!text.trim()) { flashHint('Type something to journal'); return; } // P4: never silent; the toast is the one feedback channel
  const mode = root.journal?.mode || 'append';
  if (mode === 'file' && workspaceDir) {
    // file mode: the day file is the context; open/create it (navigates by nature) and append there.
    // DON'T clear the draft or close the strip until the append actually lands — the open is async
    // and can fail (folder access lost, file write, doc switch), and losing the user's typed text on
    // a silent failure is the worst outcome. journalDraft survives close/reopen (§6), so on any
    // failure we restore the strip with the text intact and say why (P4 — never silent, never drop).
    openJournalEntry().then(() => {
      const entry = root.children[0];
      if (!entry) { flashError('Could not open today’s journal file. Your note is still here.'); openJournalStrip(); return; }
      pushUndo(); appendJournalPoint(entry, text);
      journalDraft = '';
      closeJournalStrip();
      flashHint('✓ Journaled to ' + todayISO());
    }).catch(e => {
      flashError('Could not journal to file: ' + (e?.message || e) + '. Your note is still here.');
      openJournalStrip();   // draft intact — user can retry or switch modes
    });
    return;
  }
  pushUndo();
  const home = findOrCreateJournalHome();
  const { entry } = findOrCreateDatedEntry(home, todayISO(), (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; });
  appendJournalPoint(entry, text);
  journalCount++; journalDraft = '';
  // feedback rides the one toast channel (§6), same as capture
  flashHint('✓ Journaled ' + (journalCount === 1 ? '1 point' : journalCount + ' points') + ' · ' + todayISO());
  renderJournalStrip();
  document.getElementById('jr-input')?.focus();
}
function appendJournalPoint(entry, text) {
  const n = mkNode(text);
  n.type = deriveTypeFromText(text) || 'ul';
  n.checked = todoDoneFromText(text);
  if (entry.collapsed) entry.collapsed = false;
  entry.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, entry);
  markDirty(); render();
}

// Shared "dated log" home resolver (product-identity §8a substrate): a user-designated target
// point, else a top-level point whose first line is exactly `title`, else a freshly created one.
// Returns { home, staleTarget } — staleTarget true when a targetId was set but resolves nowhere,
// so the caller clears its OWN config pointer (journal / rollLog keep their own shape). Journal
// and the roll log both resolve here; the chronicle's in-world binding stays separate (it is bound
// by id only, never auto-created by title).
function findOrCreateNamedHome(targetId, title) {
  let stale = false;
  if (targetId) {
    const n = nodeById(targetId);
    if (n) return { home: n, staleTarget: false };
    stale = true;   // pointer set but dangling — caller clears its config
  }
  for (const ch of root.children) {
    if ((ch.text || '').split('\n', 1)[0].trim() === title) return { home: ch, staleTarget: stale };
  }
  pushUndo();
  const home = mkNode(title);
  home.type = 'ul';
  root.children.push(home);
  nodeMap.set(home.id, home);
  parentMap.set(home.id, root);
  markDirty();
  return { home, staleTarget: stale };
}
function findOrCreateJournalHome() {
  const { home, staleTarget } = findOrCreateNamedHome(root.journal?.targetId, 'Journal');
  if (staleTarget) root.journal = { mode: root.journal?.mode || 'append', targetId: null };
  return home;
}
// The roll-log home (#918). Same substrate as the journal: an explicit target or a top-level
// "Rolls" point. Roll entries nest under today's date (findOrCreateDatedEntry) exactly like the
// journal, so a session reads as a dated log.
function resolveRollLogHome() {
  // Adopt an EXISTING home's own title rather than the new one, or a document that already logged
  // under the legacy "Rolls" title would get a second, empty "Random results" home beside it. Only a
  // document with no home at all gets the new name. rollLogHome() knows both titles.
  const found = rollLogHome();
  const title = found ? ((found.text || '').split('\n', 1)[0].trim() || ROLL_LOG_HOME) : ROLL_LOG_HOME;
  const { home, staleTarget } = findOrCreateNamedHome(root.rollLog?.targetId, title);
  if (staleTarget) root.rollLog = { on: !!root.rollLog?.on, targetId: null };
  return home;
}
// The point that holds logged results. ROLL_LOG_HOME is what new homes are named; _LEGACY is the
// pre-rename title, still matched so existing documents keep their log (see rollLogHome).
const ROLL_LOG_HOME = 'Random results';
const ROLL_LOG_HOME_LEGACY = 'Rolls';
// UXP-245: the roll-log home IF one exists; this never creates it. resolveRollLogHome does the
// creating, so asking it "is there a log yet?" (to paint a menu row, say) would conjure the point as
// a side effect of a render. Mirrors chronicleHome(). Takes an explicit root so it tests DOM-free.
function rollLogHome(rootNode = root) {
  const id = rootNode?.rollLog?.targetId;
  if (id) {
    const byId = (function find(n) {
      if (!n) return null;
      if (n.id === id) return n;
      for (const c of (n.children || [])) { const hit = find(c); if (hit) return hit; }
      return null;
    })(rootNode);
    if (byId) return byId;   // a dangling targetId falls through to the by-title lookup
  }
  // The home is matched by TITLE, so the 2026-07 rename ("Roll log" -> "Random results") has to keep
  // recognising the old one or every existing user's log is orphaned: the "Rolls" subtree stops being
  // found and a second home appears beside it. New homes are created as ROLL_LOG_HOME; "Rolls" stays
  // matchable forever as the legacy title. Order matters only cosmetically (a document cannot hold both
  // as a top-level child without the user having made one by hand).
  const titles = [ROLL_LOG_HOME, ROLL_LOG_HOME_LEGACY];
  return (rootNode?.children || []).find(c => titles.includes((c.text || '').split('\n', 1)[0].trim())) || null;
}

// UXP-245: what toggling roll logging says. Before the first roll the log does not exist, and
// after it the log sits at the END of the document. Name the real home when there is one, and say
// plainly that the first roll starts it when there is not. Pure.
function rollLogToggleMessage(on, homeLabel) {
  if (!on) return 'Roll logging off';
  return homeLabel ? `Logging random results to “${homeLabel}”` : 'Logging random results. Your first one starts the log.';
}
// UXP-245: the ONE confirmation a session gives that a roll was recorded, fired on the first logged
// roll after logging is switched on. Every roll would be noise; none at all would leave the roll
// that grew the document silent. It names the destination and the door that reaches it. Pure.
function rollLogFirstEntryMessage(homeLabel) {
  return `Recorded in “${homeLabel}”. Open it from the File menu, Go to your random results.`;
}

// Pure: one log line, `HH:MM · <source> → <result>`. The source (the pill's expr / def / name) is
// context and is omitted when empty. Node-testable.
// When srcId is given the source becomes a LINK back to the point that produced the
// result, so a log line is traceable to its origin. A link token rather than a sidecar field is
// deliberate: it inherits click, keyboard and AT from the existing .node-link renderer, the
// "target point no longer exists" message from followLinkTarget, and .node-link-broken styling
// for an absent source, and it needs no OPML change because it is just text.
// Caveat: deleting the source point
// does NOT turn the link broken in the SAME session, because buildIndex leaves the removed node in
// nodeMap and renderLinkPill asks nodeById. On reload the styling and the "(broken link)" aria-label
// are correct. That staleness affects every link in the app, not just these.
// linkTokenRe's label is [^\]\n]*, so a ']' or a newline in the source would truncate the token and
// leak raw syntax into the line; both are stripped from the LABEL only. A '|' is safe (the regex
// takes everything to the closing ']]'), and the id is always uid(), so it never needs escaping.
// No srcId degrades to the pre-2026-07 line, byte-identical — that is what the no-id pin locks.
function rollLogEntry(source, result, hhmm, srcId) {
  const s = String(source ?? '').trim();
  const r = String(result ?? '').trim();
  const label = s.replace(/[\]\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const shown = (srcId && label) ? `[[#${srcId}|${label}]]` : s;
  return `${hhmm} · ${shown ? shown + ' → ' : ''}${r}`;
}
// #918: append ONE roll's result to the roll-log home when logging is on. This is the single
// contract EVERY generative/randomizing pill must honor: its reroll function calls logRoll with
// the value it just produced (dice, grammar + deck/sequence, markov, estimate, and pick vars all
// do — enforced by the `roll-log coverage` drift test, and required of any NEW such pill by
// guidance/adding-an-artifact.md). Opt-in: a no-op unless root.rollLog.on. The record is the
// point itself (searchable, exportable, annotatable) nested under today's date like the journal;
// it appears in the home on the next render, the same as a capture. Returns true when it logged.
function logRoll(node, source, result) {
  if (!root.rollLog?.on) return false;
  const r = String(result ?? '').trim();
  if (!r) return false;                          // a spent deck / null roll → nothing to record
  const home = resolveRollLogHome();
  if (!home) return false;
  const mk = (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; };
  const { entry: day } = findOrCreateDatedEntry(home, todayISO(), mk);
  const d = new Date(), pad = x => String(x).padStart(2, '0');
  // `node` is the point whose pill produced this result; passing its id makes each entry link
  // back to its origin.
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  // G4: a whole-point re-roll files its lines under one heading entry, created on its first line.
  let parent = day;
  if (_rollLogGroup) {
    if (!_rollLogGroup.pt) { _rollLogGroup.pt = mk(rollLogEntry(_rollLogGroup.label, 're-rolled together', hhmm, node?.id), day); day.children.push(_rollLogGroup.pt); }
    parent = _rollLogGroup.pt;
  }
  const pt = mk(rollLogEntry(source, r, hhmm, node?.id), parent);
  parent.children.push(pt);
  // The entry lands on the log-HOME subtree, elsewhere in the tree, so the
  // rolled pill's partial repaint would never show it. Flag it so repaintAfterRoll full-renders
  // (a roll is a user click, not a hot path), keeping the roll log visibly live as you roll.
  _rollLogged = true;
  // UXP-245: say it landed, once per switch-on. The roll grew the document by a point the user
  // cannot see (the home is appended last and is off-screen in any real document), so without a
  // message a recorded roll is indistinguishable from an unrecorded one.
  if (!_rollLogAnnounced) {
    _rollLogAnnounced = true;
    flashHint(rollLogFirstEntryMessage(crumbLabel(home)));
  }
  markDirty();
  return true;
}
let _rollLogged = false;
let _rollLogGroup = null;   // G4: { label, pt } while rerollPoint runs; logRoll nests under pt
let _rollLogAnnounced = false;   // UXP-245: reset by toggleRollLog, so each switch-on confirms once
// The roll-log source label for a grammar pill: a NAMED grammar/table logs its callable name; an
// ANONYMOUS one (an inline {a|b}, oracle, glue template, {ref}) logs its template (the def's RHS),
// which is the most useful "what was rolled" context. Pure.
function grammarLogSource(g) {
  if (!g) return '';
  if (g.anon) { const m = (g.def || '').match(/^[a-z_][\w]*\s*:\s*([\s\S]+)$/i); return (m ? m[1] : (g.def || '')).trim(); }
  return g.origin || g.name || 'grammar';
}

// ── chronicle strip (#652): the journal's in-world twin. The journal logs the REAL day
//    (todayISO, observed); the chronicle logs the day the GM SETS — a movable in-world cursor,
//    "time-travel mode". It reuses the in-world-log binding (#653): root.gamelog.targetId is the
//    home subtree, root.gamelog.calendarId its calendar, root.gamelog.cursor the current in-world
//    day (an epoch-day integer). Beats file under the cursor's date via findOrCreateDatedEntry, so
//    they nest year→month→day in the GAME calendar and feed the timeline as the in-world source.
let chronicleOpen = false, chronicleDraft = '', chronicleCount = 0, chronicleReturnId = null;
// The bound in-world-log home node, or null when nothing is bound (the strip has no target then).
function chronicleHome() { const id = root.gamelog?.targetId; return id ? nodeById(id) : null; }
// The chronicle's calendar object (from the named store), or null (Gregorian) as a safe fallback.
function chronicleCal() { const cid = root.gamelog?.calendarId; return (cid && namedCalendars()[cid]) || null; }
// The current in-world cursor (epoch-day integer). Seeds from the calendar's `current` (its "today
// in this world"), else 0, the first time it's read; persisted on root.gamelog thereafter.
function chronicleCursor() {
  const gl = root.gamelog; if (!gl) return 0;
  if (Number.isSafeInteger(gl.cursor)) return gl.cursor;
  const cal = chronicleCal();
  gl.cursor = (cal && Number.isSafeInteger(cal.current)) ? cal.current : 0;
  return gl.cursor;
}
// Show/hide the toolbar Chronicle button: it only exists when an in-world log is bound (nothing to
// chronicle otherwise). Called from render() and after any bind/unbind. Closes the strip if the
// binding vanished while it was open.
function syncChronicleButton() {
  const btn = document.getElementById('btn-chronicle'); if (!btn) return;
  const bound = !!chronicleHome();
  btn.style.display = bound ? '' : 'none';
  syncScrollCues();  // an 11th visible icon can push the strip into overflow
  if (!bound && chronicleOpen) closeChronicleStrip();
}
function toggleChronicleStrip() { if (chronicleOpen) closeChronicleStrip(); else openChronicleStrip(); }
function openChronicleStrip() {
  if (!chronicleHome()) { flashHint('Set a point as the chronicle first (its bullet menu), then log to it.'); return; }
  if (!chronicleOpen) { chronicleCount = 0; armChromeReturn(); chronicleReturnId = captureCurrentPointId(); }  // #1515: by id, not by element; draft survives close/reopen
  chronicleOpen = true;
  document.getElementById('chronicle-strip').classList.add('on');
  const btn = document.getElementById('btn-chronicle');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderChronicleStrip();
  requestAnimationFrame(() => document.getElementById('chr-input')?.focus());
}
function closeChronicleStrip() {
  if (!chronicleOpen) return;   // #1515: idempotent, so no second door can undo the first's restore
  chronicleOpen = false;
  document.getElementById('chronicle-strip').classList.remove('on');
  const btn = document.getElementById('btn-chronicle');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const back = chronicleReturnId; chronicleReturnId = null;
  stripReturnFocus(back, 'btn-chronicle');
}
function renderChronicleStrip() {
  const strip = document.getElementById('chronicle-strip');
  strip.innerHTML = '';
  if (!chronicleOpen) return;
  const cal = chronicleCal();
  const cursor = chronicleCursor();
  const row = document.createElement('div'); row.className = 'cap-row';

  const input = document.createElement('textarea');
  input.id = 'chr-input'; input.className = 'cap-input'; input.rows = 1; input.value = chronicleDraft;
  input.placeholder = 'Log an entry in the chronicle…';
  input.setAttribute('aria-label', 'Text for the chronicle');
  input.spellcheck = true;
  input.addEventListener('input', () => { input.dataset.typed = '1'; chronicleDraft = input.value; goBtn.disabled = !input.value.trim(); autoGrowCapInput(input); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doChronicleAdd(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeChronicleStrip(); }   // #1515: a handled key stops here
    else if (!stripKeyEscapes(e)) e.stopPropagation();   // #1519: edits stay, listed global chords pass
  });
  row.appendChild(input);

  // the movable cursor: ◂ / ▸ nudge one day; the middle segment jumps to a date + zooms in.
  const cur = document.createElement('div'); cur.className = 'cap-cursor';
  cur.setAttribute('role', 'group'); cur.setAttribute('aria-label', 'Chronicle date');
  const prev = document.createElement('button'); prev.type = 'button'; prev.className = 'cap-cursor-nudge';
  prev.textContent = '◂'; prev.title = 'Previous day'; prev.setAttribute('aria-label', 'Previous day');
  prev.addEventListener('click', () => nudgeChronicleCursor(-1));
  const dateBtn = document.createElement('button'); dateBtn.type = 'button'; dateBtn.className = 'cap-cursor-date';
  dateBtn.textContent = calDayLabel(cursor, cal);
  dateBtn.title = 'Jump to a date in the chronicle'; dateBtn.setAttribute('aria-label', 'Chronicle date ' + calDayLabel(cursor, cal) + '. Jump to a date');
  dateBtn.addEventListener('click', () => openChronicleDate());
  const next = document.createElement('button'); next.type = 'button'; next.className = 'cap-cursor-nudge';
  next.textContent = '▸'; next.title = 'Next day'; next.setAttribute('aria-label', 'Next day');
  next.addEventListener('click', () => nudgeChronicleCursor(1));
  cur.append(prev, dateBtn, next);
  row.appendChild(cur);

  const goBtn = document.createElement('button'); goBtn.type = 'button'; goBtn.className = 'cap-go'; goBtn.textContent = 'Log';
  goBtn.disabled = !chronicleDraft.trim();
  goBtn.addEventListener('click', () => doChronicleAdd());
  row.appendChild(goBtn);
  strip.appendChild(row);
}
// Move the in-world cursor by whole game-days. The cursor is an epoch-day integer, so ±1 is
// calendar-agnostic; the calendar only affects how the date READS. Persisted so it survives reload.
function nudgeChronicleCursor(delta) {
  const gl = root.gamelog; if (!gl) return;
  gl.cursor = chronicleCursor() + delta;
  markDirty();
  renderChronicleStrip();
  document.getElementById('chr-input')?.focus();
}
// Jump the cursor: zoom into the cursor date's entry (creating the path), so the GM can read/write
// there directly. Reuses the dated-entry walk; the strip stays open (the button stays a toggle).
function openChronicleDate() {
  const home = chronicleHome(); if (!home) return;
  const cal = chronicleCal();
  const iso = formatEpochDays(chronicleCursor(), cal);
  pushUndo();
  const { entry } = findOrCreateDatedEntry(home, iso, (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; });
  markDirty(); render();
  zoomInto(entry.id); focusNode(entry.id);
}
function doChronicleAdd() {
  const text = (chronicleDraft || '').replace(/\s+$/, '');
  if (!text.trim()) { flashHint('Type an entry to log'); return; }
  const home = chronicleHome();
  if (!home) { flashError('The chronicle is no longer set. Set a point first.'); closeChronicleStrip(); return; }
  const cal = chronicleCal();
  const iso = formatEpochDays(chronicleCursor(), cal);
  pushUndo();
  const { entry } = findOrCreateDatedEntry(home, iso, (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; });
  appendJournalPoint(entry, text);   // shares the journal's markdown-aware append
  chronicleCount++; chronicleDraft = '';
  flashHint('✓ Logged ' + (chronicleCount === 1 ? '1 entry' : chronicleCount + ' entries') + ' · ' + calDayLabel(chronicleCursor(), cal));
  renderChronicleStrip();
  document.getElementById('chr-input')?.focus();
}

async function openJournalEntry(dateIso = todayISO()) {
  const mode = root.journal?.mode || 'append';
  const iso = dateIso;

  if (mode === 'file') {
    if (!workspaceDir) {
      flashHint('Connect a folder to use file-per-day journal mode. Using in-doc mode.');
      // fall through to append mode
    } else {
      const name = journalFileName(iso);
      const names = await listWorkspaceNames(workspaceDir);
      if (!names.includes(name)) {
        // Create the new day file.
        try {
          const doc = mkRoot(); ensureDocId(doc);
          const entry = mkNode(iso);
          entry.type = 'ul';
          doc.children.push(entry);
          await safeWriteOpml(workspaceDir, name, toOpml(doc));   // sync-safety: atomic create
          refreshWorkspaceIndex();
        } catch (e) { flashError('Could not create journal file: ' + (e.message || e)); return; }
      }
      const ok = await switchWorkspaceDoc(name);
      if (!ok) return;
      // After switching, zoom to the first child (the dated entry).
      const first = root.children[0];
      if (first) { zoomInto(first.id); focusNode(first.id); }
      flashHint('Opened journal for ' + iso);
      return;
    }
  }

  // Append mode: find/create home then dated entry.
  const home = findOrCreateJournalHome();
  const { entry, created } = findOrCreateDatedEntry(home, iso, (t, parent) => {
    const n = mkNode(t);
    n.type = 'ul';
    nodeMap.set(n.id, n);
    parentMap.set(n.id, parent);
    return n;
  });
  if (created) {
    // Un-collapse the whole path (Journal > year > month) so the new day is visible.
    for (let p = parentMap.get(entry.id); p; p = parentMap.get(p.id)) {
      if (p.collapsed) p.collapsed = false;
      if (p === home) break;
    }
    markDirty();
    render();
  }
  zoomInto(entry.id);
  focusNode(entry.id);
  flashHint(created ? 'Created a journal entry for ' + iso : 'Opened journal for ' + iso);
}

// Toggle where journal entries go: 'append' (a Journal home point in this document)
// ↔ 'file' (one .opml per day in the connected workspace folder). This is the ONLY
// front door for journal mode — it is doc-level config that fits neither / nor @ nor
// {…} (the toolbar's journal button already OPENS today's entry), so it rides the
// global Ctrl/Cmd+Shift+J shortcut and is listed in the ? panel. P4: always flashes
// the new mode; file mode without a workspace flashes that openJournalEntry will fall
// back to in-doc until a folder is connected (it does — see the `!workspaceDir` guard).
function cycleJournalMode() {
  const cur = root.journal?.mode || 'append';
  const next = cur === 'append' ? 'file' : 'append';
  root.journal = { mode: next, targetId: root.journal?.targetId ?? null };
  markDirty();
  if (next === 'file') {
    flashHint(workspaceDir
      ? 'Journal mode: a file per day (in the connected folder).'
      : 'Journal mode: a file per day. Connect a folder to use it (in-doc until then).');
  } else {
    flashHint('Journal mode: in this document (a Journal point).');
  }
}
