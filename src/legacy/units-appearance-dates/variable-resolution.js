
// Pull a node's variable DECLARATIONS (name → expr, with frozen pick value) into the
// accumulator via `add(name, expr, pickVal|undefined)`, in the token order they appear in
// the text. Mirrors collectVars' gather for one node. Display-only refs (empty expr) skipped.
// `anc` (nearest-first) gives each declaration the props of its point (#1657), passed as add's 5th arg.
function collectNodeDecls(node, add, anc = []) {
  const re = /\[\[var:([a-z0-9]+)\]\]/gi;
  let m, ps;
  while ((m = re.exec(node.text || '')) !== null) {
    const v = node.vars?.find(v => v.key === m[1]);
    if (v?.name && v.expr) add(v.name.toLowerCase(), v.expr, v.kind === 'pick' ? String(v.rolled ?? '') : undefined,
                               varLaneRec(v), ps ??= resolveNodeScope(node, anc));
  }
  // A variable base is a declaration site like any other: its projected rows enter the
  // positional walk here (covers varMapAt AND renderPosVarMaps), after the node's own
  // token decls. Guarded so a plain or query base contributes nothing.
  if (isVarBase(node)) {
    for (const d of varBaseDefsMemo(node)) add(d.name, d.expr, d.pick);
  }
}

// #767: per-pill POSITIONAL variable maps for a point that declares a variable in its OWN text.
// varMapAt gives one map per point (this point's own declarations collapsed last-wins), but the
// model is nearest-declaration-ABOVE-the-reference — which, within a single point, means a {name}
// reads only the declarations that appear before ITS token, and a reference before its declaration
// sees nothing. So resolve, per inline-able token, the vars visible AT that token: every declaration
// in points above (all precede every token here), plus this point's own declarations appearing
// before the token. resolveVarDefs eagerly snapshots, so `defs` can grow in place between tokens.
// Returns Map(key -> resolved map), or null for the common point that declares nothing inline —
// every pill then shares varMapAt(node), an identical result at zero extra cost. Cached on _varsVer.
let _posVarMapCacheVer = -1, _posVarMapCache = new Map(); // doc-cache: renderPosVarMaps (per-node; see DOC_CACHES)
regDocCache('renderPosVarMaps', {});
function renderPosVarMaps(node) {
  if (!node || !(node.vars || []).some(v => v.name && v.expr && node.text.includes('[[var:' + v.key + ']]'))) return null;
  if (_posVarMapCacheVer !== _varsVer) { _posVarMapCache = new Map(); _posVarMapCacheVer = _varsVer; }
  if (node.id != null && _posVarMapCache.has(node.id)) return _posVarMapCache.get(node.id);
  // every declaration from the points ABOVE this one (document order), from the shared index
  const idx = varDeclIndex(node), k = idx.at.get(node)?.[0] ?? idx.steps.length;
  const byKey = new Map(), ownProps = resolveNodeScope(node, ancestorsOf(node));
  const RE = /\[\[(dice|math|var|grammar|est|markov|seq|query):([a-z0-9]+)\]\]/gi;
  // Each token builds on the map before it; a token with no declaration since then shares that map
  // (maps are read-only), and the first one is varMapAt's map for the points above.
  let m, st = null, cur = varDeclResolved(idx, k), pending = [];
  while ((m = RE.exec(node.text || '')) !== null) {
    if (pending.length) {
      st ??= varDeclState(idx, k);
      const changed = pending.map(a => st.add(...a)); pending = [];
      cur = resolveVarDefs(st.defs, st.pickVals, st.order, st.propScopes, cur, changed);
      // the dists lane is a snapshot too — copy it, or every token would share the final map (#952)
      attachVarDists(cur.resolved, Object.assign(Object.create(null), st.dists));
    }
    byKey.set(m[2], cur.resolved);
    if (m[1] === 'var') {                                              // a declaration adds itself, so a
      const v = node.vars?.find(x => x.key === m[2]);                  // LATER ref sees it, an earlier one not
      if (v?.name && v.expr) pending.push([v.name.toLowerCase(), v.expr, v.kind === 'pick' ? String(v.rolled ?? '') : undefined,
                                           varLaneRec(v), ownProps]);
    }
  }
  if (node.id != null) _posVarMapCache.set(node.id, byKey);
  return byKey;
}

// #952: THE DISTRIBUTION LANE. A variable may hold an uncertain quantity ({cost := 100 to 200}),
// and that value is not a number or a string — it is a distribution. resolveVarDefs' contract is
// `number | string` and every consumer assumes it (evalMath, mathErrorReason, formatVarValue,
// vpRow, parseDice, computeTable, aggregateVarBaseColumn, the OPML round-trip), so a distribution
// must NOT enter `resolved`. It rides a SIBLING channel instead, the way frozen picks already do.
//
// The channel is a non-enumerable property on the resolved map rather than a fourth return value,
// so every existing call site that passes `resolved` around as `vars` carries the lane for free
// and no signature changes. The key holds a '#' — illegal in a variable name (VAR_NAME_RE), so it
// can never collide with a declared variable, and non-enumerable keeps it out of Object.keys /
// JSON.stringify (the var panel's change signature, the base preview).
const VAR_DISTS_KEY = '#dists';
function varDistsOf(vars) {
  return (vars && typeof vars === 'object' && vars[VAR_DISTS_KEY]) || null;
}
// #1870: is THIS declaration in a loop? Only when its own expression reads a looping name: an earlier,
// valid `{hp := 10}` of a name that `{hp := hp - 1}` later loops is not, and keeps its value. Pure.
function declInCycle(name, expr, cycles) {
  return !!cycles?.has(String(name || '').toLowerCase()) && [...cycles].some(c => exprNamesVar(expr, c));
}
function attachVarDists(resolved, dists) {
  if (dists && Object.keys(dists).length) {
    Object.defineProperty(resolved, VAR_DISTS_KEY, { value: dists, enumerable: false, configurable: true });
  }
  return resolved;
}
// A distribution record for a name visible in `vars`, or null. Positional by construction: the
// lane is built by the same walk that builds `resolved`, so a name resolves to the NEAREST
// declaration above the reader. That is what makes correlation scope to the declaration rather
// than to the name — a later redeclaration is a different record with its own seed.
function varDistRec(vars, name) {
  const d = varDistsOf(vars);
  const rec = d && d[String(name || '').toLowerCase()];
  return rec && rec.kind === 'dist' ? rec : null;
}
// G5: the lane also carries a CAPTURED ROLL ({c := 2d10}): its total is the number in `resolved`,
// and its faces ride here, so face(c, n) can read one die. The record a declaration puts in the
// lane, or undefined for a kind that rides `resolved` alone.
function varLaneRec(v) {
  return v && (v.kind === 'dist' || (v.kind === 'pick' && Array.isArray(v.faces))) ? v : undefined;
}
// G5: the faces of the captured roll `name` visible in `vars`, or null when it is not one.
function varRollFaces(vars, name) {
  const d = varDistsOf(vars);
  const rec = d && d[String(name || '').toLowerCase()];
  return rec && rec.kind === 'pick' && Array.isArray(rec.faces) ? rec.faces : null;
}

import { resolveVariableDefinitions } from '../../core/variable-resolution.mjs';

function variableResolutionScope(has, get) {
  return new Proxy({}, { has: (_, k) => has(k), get: (_, k) => get(k) });
}

function resolveVarDefs(defs, pickVals, order, propScopes, prev, changed) {
  return resolveVariableDefinitions(defs, pickVals, order, propScopes, prev, changed, evalMath, variableResolutionScope);
}
