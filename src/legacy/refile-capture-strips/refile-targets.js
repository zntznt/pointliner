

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
