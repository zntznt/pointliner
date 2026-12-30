
// queryRows(expr, rootNode, hostId, cap) — the shared query-to-rows core: run a search
// STRING over a tree and return the matching points as [{id, title}], capped, excluding
// the host point (a query never lists itself). Pure and Node-testable, reusing
// parseSearchQuery/queryMatchesNode verbatim, so the query pill and the future "bases as
// queries" view sit on ONE core (renderings of the live data, never a stored view). The
// caller passes the doc-wide context (seqs/vars/links) it already has; here they default
// to the explicit-root collectors so the core is a pure function of its tree argument.
// Returns { rows, total, truncated }: rows is the capped slice, total the full count.
const QUERY_ROW_CAP = 10;
// Resolve any embedded {…} in a search expr so a query ARGUMENT can be dynamic — {count: {status}},
// {roll: {tagvar}}, {query: is:{state}} — the same composability the rest of the engine has. The
// `, document`/`, folder` scope words sit OUTSIDE the braces and stay literal. Cheap guard: a literal
// expr (the overwhelming majority, and every search-box query) skips the expander entirely. Pure
// function of its root — collectRules/collectVars take the optional rootNode.
function resolveSearchExpr(expr, rootNode) {
  if (!expr || expr.indexOf('{') < 0) return expr;
  return expandTemplate(expr, { rules: collectRules(rootNode), vars: collectVars(rootNode), depth: 0, stack: [] });
}
function queryRows(expr, rootNode, hostId, cap = QUERY_ROW_CAP) {
  expr = resolveSearchExpr(expr, rootNode);   // a dynamic {…} argument resolves before the search
  const terms = parseSearchQuery(expr || '');
  if (!terms.length) return { rows: [], total: 0, truncated: false };
  const seqs = allSequences(rootNode);
  const needsCtx = terms.some(t => t.kind === 'is');
  const vars = needsCtx ? collectVars(rootNode) : undefined;
  const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
  const links = needsLinks ? collectLinks(rootNode) : undefined;
  const rows = [];
  let total = 0;
  // Tag inheritance: accumulate one level per descent (O(1) per node) rather than deriving the
  // chain per node (O(depth)) -- this walk is in the search hot path. States are stripped so an
  // ancestor's #WAITING never reaches its subtree.
  const tagStates = knownStates(rootNode);
  (function walk(n, anc) {
    for (const c of (n.children || [])) {
      if (c.id !== hostId && queryMatchesNode(terms, c, seqs, vars, links, anc)) {
        total++;
        if (rows.length < cap) rows.push({ id: c.id, title: stripMd(textForDisplay(c)) || '(untitled)' });
      }
      walk(c, extendAncTagText(anc, c.text, tagStates));
    }
  })(rootNode, '');
  return { rows, total, truncated: total > rows.length };
}

// {roll: <search-query>} — pick ONE random point matching the query, returned as its title
// text (the generative twin of the queryRows link list). Reuses the same pure walk + match, but
// collects ALL matches (uncapped, so the pick is fair, not biased to the first QUERY_ROW_CAP) and
// picks one via Math.random (the engine's RNG, seedable in tests). Scope is whatever rootNode it's
// handed — resolveBrace passes cookieNode (the current point's subtree) so `{roll: is:todo}` is
// local; a `#tag` in the query still reaches wherever that tag lives within scope. Pure + node-based
// (no DOM), so Node-testable like queryRows. Returns '' on no match (a visible empty, never a throw).
// queryCountIn(expr, scope) — count the points matching a search among `scope`'s
// DESCENDANTS (the scope point itself is excluded, matching the child-rollup family's
// "over this point and its children" reading; full depth because a search is naturally
// recursive). Unlike a queryRows walk rooted at the scope, sequences and variables are
// DOC-WIDE (optional params for tests): a custom #STATE or variable declared elsewhere
// in the document still drives the match. The F5-lite engine behind count("query") in
// checks and math pills (see expandAggExpr). Pure when seqs/vars are passed.
// queryReduce(fn, expr, prop, scope) — reduce a property over a LIVE query set (SR-8 / #877),
// the generalization of count("query"): sum/avg/min/max the `prop` of every point in `scope`'s
// subtree that matches the search `expr`. Reuses the shared collectScoped fold (whole subtree,
// the query itself is the filter), the queryMatchesNode predicate, childPropNumber's numeric
// coercion, and reduceAgg's identity semantics. count ignores `prop` (it is a cardinality of
// MATCHES, mirroring count("query")); the other reducers count only matches whose prop is a
// number. Empty query / empty scope → the reducer's identity (0, or ±∞ for min/max), silent
// like count("query") — an empty match is a valid dynamic answer here, not a typo signal. Pure
// when seqs/vars are passed.
// Explain passes a visitor on demand, never through the render memo. A query count
// contributes one per hit even when the point carries no numeric property.
function queryReduce(fn, expr, prop, scope, seqs = allSequences(), vars = collectVars(), visit) {
  const terms = parseSearchQuery(expr || '');
  if (!terms.length || !scope) return reduceAgg(fn, []);
  const matches = collectScoped(scope, Infinity).filter(c => queryMatchesNode(terms, c, seqs, vars));
  if (fn === 'count') {
    if (visit) for (const c of matches) visit(c, 1);
    return matches.length;
  }
  const vals = [];
  for (const c of matches) {
    const v = childPropNumber(c, prop);
    if (visit) visit(c, v);
    if (v !== null) vals.push(v);
  }
  return reduceAgg(fn, vals);
}
// The live-document door to queryReduce for expandAggExpr's pills. A doc-wide reducer walks every
// point (~20 ms at 5k), and each math pill re-expands on every render, so 50 such pills cost ~1 s a
// pass. Memoized per (scope point, fn, query, prop) on _varsVer, the signal queryRowsMemo and
// qbaseModel use: any edit bumps it, so a result never outlives the document state it was read from.
let _qrMemo = new Map(), _qrVer = -1; // doc-cache: qrMemo (see DOC_CACHES)
regDocCache('qrMemo', { reset: () => _qrMemo.clear() });
function queryReduceMemo(fn, expr, prop, scope) {
  // Inside a check the answer is contextual: a check that reaches a check already being evaluated
  // reads 'error' for it, so `count("is:failing", document)` differs per asking check. Never shared.
  if (!scope || _evalCheckActive.size) return queryReduce(fn, expr, prop, scope);
  if (_qrVer !== _varsVer) { _qrMemo.clear(); _qrVer = _varsVer; }
  let per = _qrMemo.get(scope);
  if (!per) _qrMemo.set(scope, per = new Map());
  const k = fn + '\x00' + (expr || '') + '\x00' + (prop || '');
  if (!per.has(k)) per.set(k, queryReduce(fn, expr, prop, scope));
  return per.get(k);
}
// count("query"): the cardinality form, a thin delegate to the general reducer.
function queryCountIn(expr, scope, seqs = allSequences(), vars = collectVars()) {
  return queryReduce('count', expr, null, scope, seqs, vars);
}

// 4c (cross-document-direction.md): the FOLDER-scoped reducer behind {= sum("query", prop,
// folder)} and {= count("query", folder)}. Walks every doc in the reading set (own doc LIVE,
// others as saved — wsAllDocRoots) with PER-DOC context, the searchWorkspace model: a doc's own
// sequences/vars drive its is:done / is:failing, its own link index drives is:broken. Memoized
// on (workspaceIndex.gen, _varsVer) — the folder walk is 1.5–31 ms measured, so it must never
// run per render pass: a foreign change bumps gen (rescan / refresh-on-save), an own-doc edit
// bumps _varsVer, everything else is a map hit. Cleared in resetDocCaches on doc swap.
let _qrfMemo = new Map(), _qrfGen = -1, _qrfVer = -1; // doc-cache: qrfMemo (see DOC_CACHES)
regDocCache('qrfMemo', { reset: () => _qrfMemo.clear() });
function queryReduceFolder(fn, expr, prop) {
  const gen = workspaceIndex?.gen || 0;
  if (gen !== _qrfGen || _varsVer !== _qrfVer) { _qrfMemo.clear(); _qrfGen = gen; _qrfVer = _varsVer; }
  const k = fn + '\x00' + (expr || '') + '\x00' + (prop || '');
  if (!_qrfMemo.has(k)) _qrfMemo.set(k, reduceFolderMatches(fn, expr, prop));
  return _qrfMemo.get(k);
}
// The uncached walk is shared with Explain so even a warm memo yields all rows.
function reduceFolderMatches(fn, expr, prop, visit) {
  const terms = parseSearchQuery(expr || '');
  let v;
  if (!terms.length) v = reduceAgg(fn, []);
  else {
    const needsCtx = terms.some(t => t.kind === 'is');
    const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
    const vals = []; let count = 0;
    for (const [docId, r] of wsAllDocRoots()) {
      if (!r) continue;
      const seqs = allSequences(r);
      const vars = needsCtx ? collectVars(r) : undefined;
      const links = needsLinks ? collectLinks(r) : undefined;
      const tagStates = knownStates(r);
      (function walk(n, anc) {
        for (const c of (n.children || [])) {
          if (queryMatchesNode(terms, c, seqs, vars, links, anc)) {
            const pv = fn === 'count' ? 1 : childPropNumber(c, prop);
            if (visit) visit(c, pv, docId);
            if (fn === 'count') count++;
            else if (pv !== null) vals.push(pv);
          }
          walk(c, extendAncTagText(anc, c.text, tagStates));
        }
      })(r, '');
    }
    v = fn === 'count' ? count : reduceAgg(fn, vals);
  }
  return v;
}

// 4c: folder-scoped query ROWS — queryRows run over every doc in the reading set (own live,
// others as saved), merged in folder order, each row carrying its docId so the pill can
// navigate cross-doc. Same cap/truncation contract as queryRows (per-doc context computed
// inside it). Memoized like queryReduceFolder, same invalidation pair.
let _qpfMemo = new Map(), _qpfGen = -1, _qpfVer = -1; // doc-cache: qpfMemo (see DOC_CACHES)
regDocCache('qpfMemo', { reset: () => _qpfMemo.clear() });
function queryRowsFolder(expr, hostId, cap = QUERY_ROW_CAP) {
  const gen = workspaceIndex?.gen || 0;
  if (gen !== _qpfGen || _varsVer !== _qpfVer) { _qpfMemo.clear(); _qpfGen = gen; _qpfVer = _varsVer; }
  const k = (expr || '') + '\x00' + (hostId || '') + '\x00' + cap;
  if (_qpfMemo.has(k)) return _qpfMemo.get(k);
  const rows = []; let total = 0;
  for (const [docId, r] of wsAllDocRoots()) {
    if (!r) continue;
    const res = queryRows(expr, r, hostId, cap);
    total += res.total;
    for (const row of res.rows) if (rows.length < cap) rows.push({ ...row, docId });
  }
  const out = { rows, total, truncated: total > rows.length };
  _qpfMemo.set(k, out);
  return out;
}

// #558: the {roll: query} payoff should read as fiction, not as its own database key.
// A `#npc` in the query is plumbing, so strip it from the drawn point's text — but ONLY
// the tags the query itself asked for; any OTHER hashtag on the point stays (it can carry
// signal). Mirrors termMatchesNode's tag rule (word-anchored, hierarchical: a `#thread`
// query strips `#thread` AND `#thread/torn-letter`), negated tags left alone (a `-#done`
// query never rolls a #done point anyway). Pure; collapses the whitespace a removed tag
// leaves. Non-tag queries (is:, key:value, words) pass through untouched.
function stripQueryTags(text, terms) {
  let out = text;
  for (const t of terms) {
    if (t.kind !== 'tag' || t.neg) continue;
    const esc = t.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // strip `#tag` and any nested `#tag/sub`, word-anchored on the left like the matcher
    out = out.replace(new RegExp('(?<![a-zA-Z0-9])#' + esc + '(?:\\/[\\w-]+)*(?![\\w-])', 'gi'), '');
  }
  return out.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
}

// pickFromQuery(expr, rootNode, hostId, ctxRoot) — pick one matching point title.
// `rootNode` is the SCOPE (the walk visits its descendants, never itself); `hostId` excludes a
// single node so a pill can't pick itself. `ctxRoot` is where the sequences/variables/links that
// resolve `is:` terms are read from, and it defaults to the scope so every existing caller is
// unchanged. A SCOPED caller passes the document root, matching queryCountIn's convention
// (`queryCountIn(expr, scope, seqs = allSequences(), vars = collectVars())`): scope the walk, keep
// the context document-wide. Without it a subtree-scoped {roll: is:todo} would stop matching the
// moment its custom sequence or variable was declared outside that subtree.
// The one-line label a roll shows for a picked point: its TITLE, not its source. stripMd already drops
// promoted [[…]] pill/prop tokens; also blank RAW {…} pill/prop source (innermost-out) so a result
// frozen at load time — before the picked point's {prop …}/{2d6} tokenised — reads as the clean title
// instead of leaking braces.
function rollLabel(node, terms) {
  let t = stripMd(textForDisplay(node));
  let prev; do { prev = t; t = t.replace(/\{[^{}]*\}/g, ''); } while (t !== prev);
  return stripQueryTags(t, terms).replace(/\s+/g, ' ').trim() || '(untitled)';
}
function pickFromQuery(expr, rootNode, hostId, ctxRoot = rootNode) {
  return pickOneHit(queryHits(expr, rootNode, hostId, ctxRoot));
}
// #899: the POOL behind a roll, split out of pickFromQuery so the draw is testable without
// sampling: the walk is deterministic, only the final index is random. It keeps the exact
// roll semantics (host exclusion, ancestor tag inheritance,
// stripQueryTags on the payoff). Returns [] on an unreadable/empty query. Pure.
function queryHits(expr, rootNode, hostId, ctxRoot = rootNode) {
  expr = resolveSearchExpr(expr, ctxRoot);   // {roll: {tagvar}} — resolve the dynamic argument first
  const terms = parseSearchQuery(expr || '');
  if (!terms.length || !rootNode) return [];
  const seqs = allSequences(ctxRoot);
  const needsCtx = terms.some(t => t.kind === 'is');
  const vars = needsCtx ? collectVars(ctxRoot) : undefined;
  const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
  const links = needsLinks ? collectLinks(ctxRoot) : undefined;
  const hits = [];
  const tagStates = knownStates(rootNode);
  // #1237: a roll picks tagged POINTS, not the detail lines nested under them. Tag inheritance (a
  // container's tag reaching its subtree) is right for search/count, but for a draw it would put a
  // character's "debt: ..." child in the {roll: #character} pool. So skip a match that is BOTH nested
  // under another match AND matched only by inheritance (it fails the same query with no ancestor
  // tags — a container's own tag echoing into its contents). A match on the point's OWN text is kept
  // (a nested todo under a todo), and a match whose container is NOT itself a hit is kept
  // ({roll: #project is:todo} — the heading is not is:todo), so inherited cross-tag rolls still work.
  (function walk(n, anc, underHit) {
    for (const c of (n.children || [])) {
      let hit = c.id !== hostId && queryMatchesNode(terms, c, seqs, vars, links, anc);
      if (hit && underHit && !queryMatchesNode(terms, c, seqs, vars, links, '')) hit = false;
      if (hit) hits.push(rollLabel(c, terms));
      walk(c, extendAncTagText(anc, c.text, tagStates), underHit || hit);
    }
  })(rootNode, '', false);
  return hits;
}
function pickOneHit(hits) {
  return hits.length ? hits[Math.floor(srand() * hits.length)] : '';   // #1243: a roll picks on-action -> session-seeded
}
// #1659: {roll N: …} deals N DISTINCT hits (no repeats), capped at the pool, joined the way a
// counted shuffle deal joins. N = 1 is exactly pickOneHit, so the plain roll's draw is unchanged.
function dealHits(hits, n = 1) {
  if (n <= 1) return pickOneHit(hits);
  return shuffledIndices(hits.length, srand).slice(0, n).map(i => hits[i]).join(' ');
}

// #899: the FOLDER-scoped pool behind {roll folder: <query>} — the generative member of the 4c
// family, joining queryReduceFolder (the reducers) and queryRowsFolder (the query pill). Same
// reading set and the same PER-DOC context rule: wsAllDocRoots substitutes the LIVE root for the
// own document and hands the retained as-saved tree for every other, and each doc's own
// sequences / variables / link index resolve ITS `is:` terms (queryHits computes them from the
// ctxRoot it is given). hostId still excludes the pill's own point, which lives in the own doc.
//
// DELIBERATELY NOT MEMOIZED, unlike its two siblings. They memoize because they are read on every
// render pass; the roll branch is not — resolveBrace's roll arm runs at PROMOTION and at re-roll
// only (see the withHostScope comment), never during a render. And a memo over a random draw would
// freeze the re-roll, which is the whole point of the pill. The folder walk costs 1.5–31 ms
// measured, which is a click, not a frame.
function queryHitsFolder(expr, hostId) {
  const hits = [];
  for (const [, r] of wsAllDocRoots()) {
    if (!r) continue;
    for (const h of queryHits(expr, r, hostId, r)) hits.push(h);
  }
  return hits;
}

// queryTableRows(expr, cols, rootNode, hostId, cap) — the query-base row engine
// (QP-2; see bases-direction §4). Same walk +
// match as queryRows, but each matched point is PROJECTED into cells, one per
// column. cols is [{name, field}] where field is:
//   'title'    -> a plain [[#id]] link token (live title + navigation; a text-
//                 reference token with NO sidecar, so it is safe inside a foreign
//                 cell — the base-views-vision §0.1 rule)
//   '<key>'    -> that property's raw value string
//   '= expr'   -> evalMath over the ROW's point (own numeric props overlay the doc
//                 vars, evalCheck-style; child rollups via expandAggExpr), resolved
//                 HERE to an inert formatted string so nothing downstream consults
//                 the host base's sidecars (§0.1). Errors surface as '#ERR' (P4).
// Returns { header, rows: [{id, cells}], total, truncated }. Pure.
// scope 'siblings' (table-view-proposal.md slice 1): the rows are the points beside the host in its own
// list, one level deep (the `children` depth of UXP-159, relative to the host so a duplicated section
// keeps reading its own list). There an empty search means every point of the list.
function queryTableRows(expr, cols, rootNode, hostId, cap = 100, scope) {
  const colList = qbaseColList(cols);
  const header = colList.map(c => (c.name || c.field).trim());
  const terms = parseSearchQuery(expr || '');
  const siblings = scope === 'siblings';
  if ((!terms.length && !siblings) || !colList.length) return { header, rows: [], total: 0, truncated: false };
  const seqs = allSequences(rootNode);
  const vars = collectVars(rootNode);   // '=' columns need it regardless of the query
  const needsLinks = terms.some(tm => (tm.kind === 'is' && (tm.value === 'broken' || tm.value === 'orphan')) || (tm.kind === 'has' && tm.value === 'backlink'));
  const links = needsLinks ? collectLinks(rootNode) : undefined;
  const project = (n, field, fmt) => {
    const f = field.trim();
    if (f === 'title') return `[[#${n.id}]]`;
    if (f[0] === '=') {
      const src = f.slice(1).trim();
      const scope = Object.assign(Object.create(null), vars, nodePropVars(n));   // dates join as epoch-days (#1657)
      const v = evalMath(expandAggExpr(src, n), scope);
      return v === null ? '#ERR' : formatMathDisplay(v, src, rollupFmt(n, src, fmt || null));   // #1707: the column's own format wins, as a pill's does
    }
    const key = f.toLowerCase();
    const p = (n.props || []).find(x => (x.key || '').trim().toLowerCase() === key);
    return p ? String(p.val ?? '') : '';
  };
  const rows = [];
  let total = 0;
  const tagStates = knownStates(rootNode);
  const visit = (c, anc) => {
    if (c.id !== hostId && (!terms.length || queryMatchesNode(terms, c, seqs, vars, links, anc))) {
      total++;
      if (rows.length < cap) rows.push({ id: c.id, cells: colList.map(col => project(c, col.field, col.fmt)) });
    }
  };
  if (siblings) (function find(node, anc) {
    const kids = node.children || [];
    if (kids.some(k => k.id === hostId)) { for (const c of kids) visit(c, anc); return true; }
    return kids.some(c => find(c, extendAncTagText(anc, c.text, tagStates)));
  })(rootNode, '');
  else (function walk(node, anc) {
    for (const c of (node.children || [])) {
      visit(c, anc);
      walk(c, extendAncTagText(anc, c.text, tagStates));
    }
  })(rootNode, '');
  return { header, rows, total, truncated: total > rows.length };
}

// The strings worth <mark>ing for a parsed query: positive text terms plus
// positive tags (as `#tag`, how they appear in the text). is: terms are
// structural — nothing to highlight. Pure.
function searchHighlightNeedles(terms) {
  const out = [];
  for (const t of terms || []) {
    if (t.neg) continue;
    // only literal text and tags highlight; structural filters (is:/has:/prop/due/
    // start/state) are field matches with nothing to <mark> in the rendered body.
    if (t.kind === 'text') out.push(t.value);
    else if (t.kind === 'tag') out.push('#' + t.value);
  }
  return out;
}

function nodeMatchesSearch(node, ancTagText) {
  if (!searchQueryLC || !searchTerms.length) return false;
  // ancTagText omitted (a one-off check on a live node) → termMatchesNode's ancestorsOf default.
  return queryMatchesNode(searchTerms, node, undefined, undefined, undefined, ancTagText);
}
