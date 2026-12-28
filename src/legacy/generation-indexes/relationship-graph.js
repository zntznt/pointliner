
// ── relationship graph (#516: the browsable recognition surface) ──────────────
// The outline is recallable by QUERYING (search/tag/link); the graph is the
// RECOGNITION half — look at the web of links and find "that NPC we met" without
// naming it. Pure + Node-testable: consumes the collectLinks() index and a titleOf
// callback (the brokenLinksReport pattern), never touches the DOM.

// A clean label for a graph node: the point's identity, in the words it READS as.
//
// A caption-less link token is RESOLVED, not deleted (#1110): a point whose text is mostly links is
// exactly a point the graph exists to show, and deleting the tokens leaves the connective tissue
// of a sentence with every proper noun removed:
//
//     `[[#maren|]] and [[#josse|]]: not speaking since March`  ->  `and : not speaking since Ma…`
//
// The outline shows the resolved text, so the graph must too.
// The truncation to 28 chars, not deletion, is what keeps a label short.
//
// `resolveLink(id, docId)` -> the target's plain title, or null/'' when it cannot be resolved
// (a broken target already gets its own red node, so a bare hex id there would be noise). The
// resolver is INJECTED, the same seam `graphModel` uses for `titleOf`, because resolution needs
// `nodeById`/`workspaceIndex` and this stays a pure string->string function callable from Node.
// Recursion is impossible by construction rather than by a depth counter: a resolver resolves by
// calling graphNodeLabel WITHOUT a resolver, so a nested link inside a resolved title cannot
// re-enter. That is linkText's `depth > 0` rule, enforced structurally.
function graphNodeLabel(firstLine, resolveLink, resolveArtifact) {
  let t = String(firstLine || '');
  // #1140: artifact pills first, so a token becomes the value the point actually reads as (the
  // link rule below needs a `#`, so it never matches `[[est:key]]`).
  // Injected, like resolveLink, because flattenArtifacts needs a varMap and this stays a pure
  // string->string function callable from Node.
  if (resolveArtifact) t = resolveArtifact(t);
  // drop block prefixes the same way textForDisplay does (heading #, quote >, task/ol markers)
  t = t.replace(/^\s*(#{1,6}\s+|>\s+|-\s+\[[ xX]\]\s+|\d+\.\s+|[-*+]\s+)/, '');
  // a caption wins; otherwise the target's live title; otherwise (unresolvable) nothing
  t = t.replace(linkTokenRe(),
    (_, docId, id, cap) => cap || (resolveLink ? (resolveLink(id, docId || '') || '') : ''));
  // strip inline emphasis markers so a bolded title reads plain. Chained longest-first (triple
  // then double then single, like stripInlineMd) so the app's own combined ***bold-italic*** /
  // ___both___ syntax strips CLEANLY (a single outer-pair pass would leave `***x***` as `*x*`).
  t = t
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1').replace(/___([^_]+)___/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1').replace(/_([^_]+)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1').replace(/~~([^~]+)~~/g, '$1').replace(/\+\+([^+]+)\+\+/g, '$1')
    // #1140: image, link and highlight, so their markers never reach the canvas. Deliberately NOT delegated
    // to stripInlineMd: the two chains are COMPLEMENTARY, not nested - measured, stripInlineMd
    // leaves `___Ancient One___` as `_Ancient One_` (it has no single-underscore rule), and adding
    // one there would eat `snake_case` in backlink rows and the plain-text export.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')        // image -> alt
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')         // link -> its text (no URL on a 28-char label)
    .replace(/==([^=]+)==/g, '$1');
  // #1140: a footnote marker is an annotation on a word, not part of the name (the UXP-237 rule),
  // and hashtags are stripped as at every other caption sink (#943).
  t = stripCaptionTags(t.replace(/\s*\[\^[^\]]+\]/g, ''));
  return t.replace(/\s+/g, ' ').trim();
}

// Build the undirected graph from the link index: one node per point that
// PARTICIPATES in at least one internal link (isolated points are excluded so the
// view is a web, not a starfield), one edge per linked pair (A→B and B→A and a
// repeated A→B all collapse to a single undirected edge). Broken targets (a link to
// a deleted point) become their own nodes flagged `broken`, so a dangling reference
// is visible, not silently dropped. `deg` is the connection count, used to size a
// node (a hub reads bigger). Returns { nodes:[{id,title,deg,broken}], edges:[{a,b}] }.
function graphModel(links, titleOf, brokenSet) {
  const broken = brokenSet || new Set(links?.broken || []);
  const deg = new Map();               // id -> connection count
  const edgeSet = new Set();           // "a\x00b" (a<b) to dedup undirected pairs
  const edges = [];
  const bump = id => deg.set(id, (deg.get(id) || 0) + 1);
  for (const src of Object.keys(links?.outgoing || {})) {
    for (const { target } of links.outgoing[src]) {
      if (target === src) continue;                          // no self-loops in the view
      const [a, b] = src < target ? [src, target] : [target, src];
      const key = a + '\x00' + b;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ a, b });
      bump(src); bump(target);
    }
  }
  const nodes = [...deg.keys()].map(id => ({
    id,
    title: (broken.has(id) ? null : (titleOf(id) ?? null)) || '(untitled)',
    deg: deg.get(id),
    broken: broken.has(id),
  }));
  return { nodes, edges };
}

// Cap on unlinked edges the graph draws per open (graphUnlinkedEdges). Measured (synthetic docs,
// ~20% short "title" points, the rest longer prose with a ~1-in-3 chance of mentioning an earlier
// title, uncapped totals: 172/1099/5654/20070 matches at 500/2000/5000/10000 points): the DOMINANT
// cost is NOT the regex pass — it's graphLayout's existing O(N²)·iterations force simulation (the
// same cost docGraphModel's comment measured at 21s/2000 nodes for the folder graph), and unlike
// deliberate real links, unlinked matches can inflate the same-doc graph's node count far past what
// curation ever produced. Uncapped, layout alone hit ~4.9s at 2000 merged nodes and would keep
// growing quadratically; capped at 150 edges (worst case ~300 new nodes), layout stays under ~220ms
// at every measured size and the regex pass (which still scans every node once regardless of the
// cap, so it isn't shrunk by lowering this number) becomes the bottleneck: ~80ms/400ms/1.4s/3.1s
// total graph-open time at 500/2000/5000/10000 points. 3s at the doc's own stated ~10k comfort
// ceiling is an honest, bounded, one-time "open the graph" cost, not a hang — noted plainly rather
// than chasing an unrealistic sub-second target the layout step alone can't hit at that scale.
const GRAPH_UNLINKED_CAP = 150;

// The graph's UNLINKED half (product-identity.md §2c, "the scratchpad test"): a graph that only
// draws edges for deliberate [[#id]] links rewards curation effort, which is closer to the "second
// brain" pattern the doc steers away from. This surfaces the SAME textual-overlap signal
// collectUnlinkedRefs already shows per-point in the backlinks panel — points that mention each
// other's title/alias in plain prose with no explicit link — aggregated for the whole document in
// ONE pass, so the graph shows discovered overlap the user never had to build.
// Deliberately NOT collectUnlinkedRefs called once per node (that would be its own O(n) tree walk
// PER target, i.e. O(n²) overall): one tree walk collects every node's candidate names via
// matchableNodeNames, then ONE combined regex (built from every collected name, longest-first so a
// longer/more specific title wins over a shorter overlapping one at the same match position) is
// tested against each node's displayText in a second, walk-free pass. Excludes: a node's own name
// mentioning itself, and any pair already linked in EITHER direction (`links`, from collectLinks())
// — the graph never shows a dashed duplicate of a real edge. Two points that mention each other
// mutually dedup to ONE edge (canonical a<b pair, mirroring graphModel's own edgeSet).
// Cap, honestly (the mirrorSubtreeRows convention): `total` counts every match past the cap too, so
// `capped = total > edges.length` — never a silently-incomplete count. Overlap note: a node's OWN
// name is always one of the alternatives, and for a single-line point it spans the node's ENTIRE
// text — a plain non-overlapping scan would let that self-match swallow the whole string and hide
// a shorter OTHER name embedded inside it, so the match loop re-tries one character forward instead
// of past the full match whenever a match resolved to nothing but self (see the loop below). Pure
// over rootNode.
function graphUnlinkedEdges(rootNode, links, cap) {
  const scanned = [];   // { id, text, names }
  (function walk(n) {
    const text = displayText(n, { forMatch: true });
    const names = matchableNodeNames(n, text);
    if (names.length) scanned.push({ id: n.id, text, names });
    for (const c of n.children || []) walk(c);
  })(rootNode);
  if (scanned.length < 2) return { edges: [], total: 0, capped: false };

  const byName = new Map();   // lowercased name -> [nodeId, ...]
  for (const nd of scanned) for (const nm of nd.names) {
    const key = nm.toLowerCase();
    let ids = byName.get(key);
    if (!ids) byName.set(key, ids = []);
    ids.push(nd.id);
  }
  const allNames = [...byName.keys()].sort((a, b) => b.length - a.length);
  const alt = allNames.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(`(?<![a-zA-Z0-9])(?:${alt})(?![a-zA-Z0-9])`, 'gi');

  const already = new Set();  // canonical "a\x00b" pairs already real-linked, either direction
  for (const src of Object.keys(links?.outgoing || {})) {
    for (const { target } of links.outgoing[src]) {
      if (target === src) continue;
      const [a, b] = src < target ? [src, target] : [target, src];
      already.add(a + '\x00' + b);
    }
  }

  const edgeSet = new Set();
  const edges = [];
  let total = 0;
  for (const nd of scanned) {
    const matchedIds = new Set();
    // A node's OWN name is always one of the alternatives (matchableNodeNames includes the
    // node's own title), and for a single-line point the own-name match spans the ENTIRE text —
    // a plain non-overlapping .match(re) would let that self-match consume the whole string and
    // never reach a shorter OTHER name embedded inside it ("the dragon lord awakens" self-matches
    // whole, hiding the embedded "dragon lord"). So: advance past a match normally (by its length)
    // when it resolved to a name that ISN'T just this node's own, but advance by only 1 char when
    // it resolved to nothing but self — re-trying every position so an embedded other-name is
    // still found, without giving up the cheap normal-case advance.
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(nd.text)) !== null) {
      let addedNew = false;
      for (const id of byName.get(m[0].toLowerCase()) || []) if (id !== nd.id) { matchedIds.add(id); addedNew = true; }
      re.lastIndex = addedNew ? m.index + m[0].length : m.index + 1;
    }
    for (const otherId of matchedIds) {
      const [a, b] = nd.id < otherId ? [nd.id, otherId] : [otherId, nd.id];
      const key = a + '\x00' + b;
      if (already.has(key) || edgeSet.has(key)) continue;
      edgeSet.add(key);
      total++;
      if (edges.length < cap) edges.push({ a, b });
    }
  }
  return { edges, total, capped: total > edges.length };
}

// Merge graphUnlinkedEdges' output into a same-doc graphModel result. A node that has ONLY
// unlinked edges — never a real link — must still appear (graphModel excludes isolates, so it
// needs a fresh entry here, built via the same titleOf closure the caller already has). Node
// RADIUS stays driven by real `deg` only (see graphModel) — unlinked mentions never inflate size,
// a deliberate choice: size means "how much you deliberately connected," dashed edges show what
// you didn't. `unlinkedDeg` rides each node for the aria-label. Returns a NEW model object; never
// mutates the input (graphModel's return value is otherwise reused as-is by the caller).
function mergeUnlinkedEdges(model, edges, titleOf) {
  const unlinkedDeg = new Map();
  for (const { a, b } of edges) {
    unlinkedDeg.set(a, (unlinkedDeg.get(a) || 0) + 1);
    unlinkedDeg.set(b, (unlinkedDeg.get(b) || 0) + 1);
  }
  const byId = new Map();
  const nodes = model.nodes.map(n => {
    const c = { ...n, unlinkedDeg: unlinkedDeg.get(n.id) || 0 };
    byId.set(n.id, c);
    return c;
  });
  for (const { a, b } of edges) {
    for (const id of [a, b]) {
      if (!byId.has(id)) {
        const n = { id, title: titleOf(id) || '(untitled)', deg: 0, broken: false, unlinkedDeg: unlinkedDeg.get(id) || 0 };
        byId.set(id, n); nodes.push(n);
      }
    }
  }
  const outEdges = model.edges.concat(edges.map(e => ({ a: e.a, b: e.b, kind: 'unlinked' })));
  return { nodes, edges: outEdges };
}

// #898 (cross-document-direction.md §4b / §6 step 5): the NEIGHBORHOOD graph — the point you are on
// plus everything within N hops, across documents. Bounded by construction, which is the whole
// argument for it: the force layout is O(N^2)*iterations (21 s at 2,000 linked points), so an
// all-points folder graph is out, but a capped local walk never approaches that wall.
//
// Every id here is QUALIFIED — `docId + '#' + nodeId`, the key shape workspaceIndex.backlinks
// already uses. That is what makes the cross-doc version safe: the same-doc index speaks bare ids
// and the workspace index speaks doc-plus-node, and rather than carry both id spaces through a
// graph walk, everything is normalised at the door. There is only ever one kind of id in here.
const qid = (docId, nodeId) => (docId || '') + '#' + nodeId;
const unqid = q => { const i = String(q).indexOf('#'); return [String(q).slice(0, i), String(q).slice(i + 1)]; };

// The cap. 150 matches GRAPH_UNLINKED_CAP, and the reasoning is the same one: it is the LAYOUT that
// has to be kept bounded, not the walk. The walk is trivially cheap; graphLayout is the O(N^2) step.
const GRAPH_NEARBY_CAP = 150;
const GRAPH_NEARBY_HOPS = 2;

// Undirected adjacency over the whole link web. Undirected on purpose: "near this idea" includes
// what points AT you, not only what you point at, so each link contributes both directions.
//
// The current document's edges come from `links` (a LIVE collectLinks result) and never from
// wsOutgoing, whose copy of the open document is stale from the last disk write — §5.3 own-doc
// liveness, the rule every cross-doc read path has to honour. Entries in wsOutgoing whose source
// IS the current document are therefore skipped, not merged. Pure.
function nearbyAdjacency({ links, wsOutgoing, ownDocId }) {
  const own = ownDocId || '';
  const adj = new Map();
  const join = (a, b) => {
    if (a === b) return;                                   // a self-link is not a neighbour
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b); adj.get(b).add(a);
  };
  for (const src of Object.keys(links?.outgoing || {}))
    for (const { target } of links.outgoing[src] || []) join(qid(own, src), qid(own, target));
  for (const l of wsOutgoing || []) {
    if (!l || !l.srcNodeId || !l.dstNodeId) continue;
    if ((l.srcDocId || '') === own) continue;              // the live index above already has these
    join(qid(l.srcDocId, l.srcNodeId), qid(l.dstDocId, l.dstNodeId));
  }
  return adj;
}

// Breadth-first from the start point out to `hops`, capped at `cap` nodes. BFS order is the point
// of the cap: when a hub blows the budget, what gets dropped is the FURTHEST away, which is the
// only defensible thing to drop from a "what is near this" view.
//
// Returns graphModel's envelope so graphLayout and the SVG render are untouched (they read only
// id/a/b), plus `current` on the start node — which the folder scope's "you are here" ring already
// renders — and the counts the panel needs to report a cap honestly (P4). Pure.
function nearbyGraphModel(startQid, adj, meta, hops = GRAPH_NEARBY_HOPS, cap = GRAPH_NEARBY_CAP) {
  const titleOf = (meta && meta.titleOf) || (() => null);
  const seen = new Map();                                  // qid -> hop distance
  const order = [];                                        // BFS order, so truncation drops the far ones
  seen.set(startQid, 0); order.push(startQid);
  let total = 1;                                           // reachable within `hops`, BEFORE the cap
  let frontier = [startQid];
  for (let d = 1; d <= hops && frontier.length; d++) {
    const next = [];
    for (const q of frontier)
      for (const n of (adj.get(q) || [])) {
        if (seen.has(n)) continue;
        seen.set(n, d);
        total++;
        if (order.length < cap) order.push(n);
        next.push(n);                                      // keep walking past the cap so `total` is true
      }
    frontier = next;
  }
  const inView = new Set(order);
  const deg = new Map(order.map(q => [q, 0]));
  const edgeSet = new Set();
  const edges = [];
  for (const q of order)
    for (const n of (adj.get(q) || [])) {
      if (!inView.has(n)) continue;                        // an edge to a node the cap dropped is not drawn
      const [a, b] = q < n ? [q, n] : [n, q];
      const key = a + '\x00' + b;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ a, b });
      deg.set(a, deg.get(a) + 1); deg.set(b, deg.get(b) + 1);
    }
  const nodes = order.map(id => {
    const t = titleOf(id);
    return {
      id,
      title: t || '(untitled)',
      deg: deg.get(id) || 0,
      broken: t == null,                                   // no title anywhere → the point is gone (red dot)
      current: id === startQid,
      hop: seen.get(id),
    };
  });
  return { nodes, edges, total, capped: total > order.length, hops };
}

// 4b (cross-document-direction.md): the DOC-LEVEL folder graph — documents as nodes, one
// undirected edge per linked doc pair, weighted by how many cross-doc links join them.
// Deliberately doc-level: an all-points folder graph is rejected on measurement (the force
// layout is O(N²)·iterations — 21 s at 2,000 linked points), while 10–200 doc nodes are
// trivial. Only docs PARTICIPATING in at least one cross-doc link appear (graphModel's
// web-not-a-scatter rule); a link to a doc absent from the folder still shows, flagged
// broken (P4 — a dangling document is visible, not silently dropped). Same node/edge shape
// as graphModel so graphLayout runs unchanged; `weight` rides each edge for stroke width.
// nameGetter: docId -> file name (or undefined when missing) — Map.get-shaped. Pure.
function docGraphModel(outgoing, nameOf, currentDocId) {
  const weights = new Map();            // "a\x00b" (a<b) -> cross-doc link count
  const deg = new Map();                // docId -> total cross-doc links touching it
  for (const l of outgoing || []) {
    if (!l || !l.srcDocId || !l.dstDocId || l.srcDocId === l.dstDocId) continue;
    const [a, b] = l.srcDocId < l.dstDocId ? [l.srcDocId, l.dstDocId] : [l.dstDocId, l.srcDocId];
    const key = a + '\x00' + b;
    weights.set(key, (weights.get(key) || 0) + 1);
    deg.set(l.srcDocId, (deg.get(l.srcDocId) || 0) + 1);
    deg.set(l.dstDocId, (deg.get(l.dstDocId) || 0) + 1);
  }
  const edges = [...weights.entries()].map(([key, weight]) => {
    const [a, b] = key.split('\x00');
    return { a, b, weight };
  });
  const nodes = [...deg.keys()].map(id => {
    const name = nameOf(id);
    return {
      id,
      title: (name ? displayName(name) : '') || '(missing document)',
      deg: deg.get(id),
      current: id === currentDocId,
      broken: !name,                    // linked-to doc not in the folder → dangling
    };
  });
  return { nodes, edges };
}
