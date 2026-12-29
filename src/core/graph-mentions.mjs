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
export { mergeUnlinkedEdges };
