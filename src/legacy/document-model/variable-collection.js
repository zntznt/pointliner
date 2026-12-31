import { makeVarDeclState } from '../../core/variable-declarations.mjs';

let _varsCacheVer = -1, _varsCached = {}; // doc-cache: collectVars — bespoke (Proxy/cycle side effects), registered read only
let _varCycles        = new Set(); // names that participate in a reference cycle
let _varShadowedKeys  = new Set(); // sidecar keys whose name is overridden by a later declaration
let _varActiveExprs   = {};        // name -> expr for the last/active declaration of each var

function collectVars(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache) rootNode = root;
  if (useCache && _varsCacheVer === _varsVer) return _varsCached;
  const { defs, pickVals, dists, order, propScopes, add } = makeVarDeclState(packVarDefs(rootNode?.plugins));
  const lastKeyForName = Object.create(null); // name -> key of last declaration seen
  const allKeysForName = Object.create(null); // name -> [all keys seen]
  // Ordered event stream for positional shadowing: each declaration and each reference,
  // in document order, as { name, key, isDecl }. A declaration is "shadowed" (dead) only if
  // NO reference falls in its range — between it and the next same-name declaration (Stage B).
  const events = [];
  const ancStack = [];   // #1657: props at each name's declaring point
  // #1870: per name, the last declaration whose expression does not read the name itself. A later
  // `{hp := hp - 1}` loops, and that must not erase a valid `{hp := 10}` for every doc-wide reader.
  const stable = Object.create(null);
  function gather(node) {
    const re = /\[\[var:([a-z0-9]+)\]\]/gi;
    let m, ps;
    while ((m = re.exec(node.text)) !== null) {
      const v = node.vars?.find(v => v.key === m[1]);
      if (!v?.name) continue;
      const nm = v.name.toLowerCase();
      if (v.expr) {              // declaration
        const pick = v.kind === 'pick' ? String(v.rolled ?? '') : undefined;
        const lane = varLaneRec(v);
        ps ??= resolveNodeScope(node, ancStack.slice().reverse());
        add(nm, v.expr, pick, lane, ps);
        if (v.kind === 'pick' || !exprNamesVar(v.expr, nm)) stable[nm] = { expr: v.expr, pick, lane, ps };
        lastKeyForName[nm] = v.key;
        (allKeysForName[nm] ||= []).push(v.key);
        events.push({ name: nm, key: v.key, isDecl: true });
      } else {                  // display-only reference
        events.push({ name: nm, key: v.key, isDecl: false });
      }
    }
    // A variable base projects its rows as dotted defs at ITS document position (the same
    // last-wins ordering as any declaration). Not pushed into `events`: there is no
    // per-name [[var:]] pill to shadow-mark (cosmetic gap, documented in bases-direction).
    if (isVarBase(node)) {
      for (const d of varBaseDefsMemo(node)) add(d.name, d.expr, d.pick);
    }
    ancStack.push(node);
    for (const c of node.children) gather(c);
    ancStack.pop();
  }
  if (rootNode?.children) for (const c of rootNode.children) gather(c);
  let { resolved, cycles } = resolveVarDefs(defs, pickVals, order, propScopes);
  // #1870: a name whose last declaration loops reads its last declaration that does not, document-wide.
  // The loop stays in `cycles`, so the looping pill and the panel still say so.
  const back = [...cycles].filter(nm => stable[nm] && stable[nm].expr !== defs[nm]);
  if (back.length) {
    const d2 = Object.assign(Object.create(null), defs);   // defs stays the active exprs the panel shows
    for (const nm of back) {
      const st = stable[nm];
      d2[nm] = st.expr;
      if (st.pick !== undefined) pickVals[nm] = st.pick; else delete pickVals[nm];
      if (st.lane) dists[nm] = st.lane; else delete dists[nm];
      if (st.ps) propScopes[nm] = st.ps; else delete propScopes[nm];
    }
    resolved = resolveVarDefs(d2, pickVals, order, propScopes).resolved;
  }
  attachVarDists(resolved, dists);
  // Only the live-document pass owns the display globals. An explicit-root call
  // (e.g. workspace search resolving a FOREIGN doc's vars) must not clobber them:
  // the next live collectVars() returns early on the still-valid cache and never
  // refreshes these, so a foreign write would persist into the current doc's var
  // panel / pill markers until the next markDirty().
  if (useCache) {
    _varShadowedKeys = shadowedDeclKeys(events);
    _varActiveExprs  = defs;
    _varCycles       = cycles;
    _varsCacheVer = _varsVer; _varsCached = resolved;
  }
  return resolved;
}

// Positional variable resolution (Stage B): the map of variables visible AT a given node,
// i.e. resolved from only the declarations that PRECEDE targetNode in document (depth-first)
// order, nearest-preceding winning. A {name} reference reads the last declaration of `name`
// above it, not one global value — so the same name can hold different values at different
// points in the document (the deliberate model change recorded in
// guidance/typed-var-declaration-proposal.md §9 / generation-direction.md §2).
//
// The map at a node depends only on HOW MANY declaring points precede it (its own included), so
// varDeclIndex walks the document once per _varsVer generation and the resolved maps are cached by
// that count: every row between two declarations shares one map, and a document that declares
// nothing resolves once. (A walk per node is O(position), and one edit reads hundreds of nodes, the
// window's rows plus the backlinks scan's pill-bearing points: guidance/performance.md, "varMapAt".)
// Shared across rows, so a returned map is read-only (resolveNodeScope copies; nothing writes one).
// Pack vars (plugin formula vars) are global and always precede document declarations, as before.
let _varDeclIdxVer = -1, _varDeclIdx = null; // doc-cache: varMapAt (one walk per generation; see DOC_CACHES)
function varMapAt(targetNode) {
  if (!targetNode) return collectVars();                 // no anchor → global map (back-compat)
  const idx = varDeclIndex(targetNode);
  // own declarations count ({a:=5}{a} in one point resolves); a point outside the tree sees them all
  return varDeclResolved(idx, idx.at.get(targetNode)?.[1] ?? idx.steps.length).resolved;
}
// The resolveVarDefs result after the first k declaring points, cached per k. Each builds on the
// nearest cached count below it, so only the names declared in between (and their readers) evaluate.
function varDeclResolved(idx, k) {
  let rec = idx.maps.get(k);
  if (rec) return rec;
  let j = -1;
  for (const c of idx.maps.keys()) if (c < k && c > j) j = c;
  const prev = idx.maps.get(j), s = varDeclState(idx, k);
  rec = resolveVarDefs(s.defs, s.pickVals, s.order, s.propScopes, prev, prev && idx.steps.slice(j, k).flatMap(st => st.map(a => a[0])));
  attachVarDists(rec.resolved, s.dists);
  idx.maps.set(k, rec);
  return rec;
}
// One depth-first walk: steps[i] = the add() calls of the i-th declaring point, in token order;
// at(node) = [declaring points strictly before node, ... at or before it]. Rebuilt on a new
// generation, a new root, or a target the walk never met (a point added before the bump).
function varDeclIndex(target) {
  if (_varDeclIdxVer !== _varsVer || _varDeclIdx.root !== root || (target && !_varDeclIdx.at.has(target))) {
    const steps = [], at = new Map(), anc = [];   // anc: #1657, nearest-first
    (function walk(node) {
      if (!node) return;
      const mine = [], before = steps.length;
      collectNodeDecls(node, (...a) => mine.push(a), anc);
      if (mine.length) steps.push(mine);
      at.set(node, [before, steps.length]);
      if (node !== root) anc.unshift(node);
      for (const c of node.children || []) walk(c);
      if (node !== root) anc.shift();
    })(root);
    _varDeclIdx = { root, steps, at, maps: new Map() }; _varDeclIdxVer = _varsVer;
  }
  return _varDeclIdx;
}
// The accumulator after pack vars and the first k declaring points: what both positional readers
// resolve from (renderPosVarMaps keeps adding the point's own declarations token by token).
function varDeclState(idx, k) {
  const state = makeVarDeclState(packVarDefs(root?.plugins));
  for (let i = 0; i < k; i++) for (const a of idx.steps[i]) state.add(...a);
  return state;
}
