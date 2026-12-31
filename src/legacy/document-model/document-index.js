const nodeMap   = new Map(); // id → node
const parentMap = new Map(); // id → parent node (null for root)

// #1639: a full REBUILD, not an add. Every caller passes the whole root, and a root swap (snapshot
// undo, adoptDoc, the autosave reconcile) or a splice that skipped deregisterSubtree would otherwise
// leave points that are no longer in the tree answering nodeById. Clearing first is the one place
// all of them route through.
function indexTree(rootNode, nmap, pmap) {
  nmap.clear(); pmap.clear();
  const walk = (n, parent) => {
    nmap.set(n.id, n);
    pmap.set(n.id, parent);
    for (const c of n.children) walk(c, n);
  };
  walk(rootNode, null);
}
function buildIndex(rootNode) { indexTree(rootNode, nodeMap, parentMap); }
function deregisterSubtree(n) {
  nodeMap.delete(n.id);
  parentMap.delete(n.id);
  heightCache.delete(n.id);
  for (const c of n.children) deregisterSubtree(c);
}
function nodeById(id) { return nodeMap.get(id) ?? null; }
function parentOf(id) { return parentMap.has(id) ? parentMap.get(id) : undefined; }
// The chain of ancestor NODES above `node`, nearest-first (parent, grandparent, …),
// stopping at the root (the root's config-only node is excluded — it holds no user props).
// The bridge that feeds resolveNodeScope its `ancestors` at each of the four scope sites (#461).
function ancestorsOf(node) {
  const chain = [];
  let p = node ? parentOf(node.id) : undefined;
  while (p && p !== root) { chain.push(p); p = parentOf(p.id); }
  return chain;
}
function pathTo(id) {
  if (!nodeMap.has(id)) return null;
  const path = [];
  let cur = nodeMap.get(id);
  while (cur) { path.push(cur); cur = parentMap.get(cur.id) ?? null; }
  path.reverse();
  return path;
}
