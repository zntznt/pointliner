// Names such as constructor and __proto__ are legal. First sight fixes order;
// each later declaration replaces the expression and all optional records.
function makeVarDeclState(packDefs = []) {
  const defs = Object.create(null), pickVals = Object.create(null), dists = Object.create(null), order = [];
  const propScopes = Object.create(null);
  const add = (nm, expr, pick, dist, ps) => {
    if (!(nm in defs)) order.push(nm);
    defs[nm] = expr;
    if (pick !== undefined) pickVals[nm] = pick; else delete pickVals[nm];
    if (dist !== undefined) dists[nm] = dist; else delete dists[nm];
    if (ps) propScopes[nm] = ps; else delete propScopes[nm];
    return nm;
  };
  for (const pv of packDefs) {
    add(pv.name.toLowerCase(), pv.expr, pv.kind === 'pick' ? String(pv.rolled ?? '') : undefined);
  }
  return { defs, pickVals, dists, order, propScopes, add };
}
export { makeVarDeclState };
