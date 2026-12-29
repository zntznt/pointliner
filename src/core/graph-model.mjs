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
export { graphModel };
