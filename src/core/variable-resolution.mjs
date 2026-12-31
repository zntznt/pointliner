// Replay unchanged declarations by resolving their reads in order, preserving key order and cycles.
function resolveVariableDefinitions(defs, pickVals, order, propScopes, prev, changed, evaluate, makeScope) {
  const resolved = Object.create(null);
  const memo = Object.create(null); // Includes failures as own keys with value undefined.
  const stack = [];
  const cycles = new Set();
  // deps: per name, what its expression looked up (seen) and, in order, what it resolved (gets)
  const deps = Object.create(null);
  const note = (l, get) => {
    const d = deps[stack[stack.length - 1]] ??= { gets: [], seen: [] };
    d.seen.push(l); if (get) d.gets.push(l);
    return l;
  };
  // rev: name -> the names whose expression looked it up, shared down a chain of results. It only
  // grows (a redeclared name keeps its old edges), which can over-mark a name dirty, never under-mark.
  const rev = prev?.rev ?? Object.create(null);
  let dirty = null;
  if (prev) {   // the changed names and everything that looked one up, transitively
    dirty = new Set(changed);
    for (const nm of dirty) for (const r of rev[nm] || []) dirty.add(r);
  }
  const has = k => typeof k === 'string' && note(k.toLowerCase()) in defs;
  const get = k => resolve(note(String(k).toLowerCase(), true));
  const scope = makeScope(has, get);
  const scopeOf = name => {
    const ps = propScopes?.[name];
    if (!ps || !Object.keys(ps).length) return scope;
    // A property shadows a variable without recording a dependency on it.
    return makeScope(
      k => typeof k === 'string' && (k.toLowerCase() in ps || note(k.toLowerCase()) in defs),
      k => { const l = String(k).toLowerCase(); return l in ps ? ps[l] : resolve(note(l, true)); },
    );
  };
  function resolve(name) {
    if (name in memo) return memo[name];
    // Never reroll a frozen pick. Only nonblank finite numeric strings become numbers.
    if (name in pickVals) {
      const s = pickVals[name];
      const n = (typeof s === 'string' && s.trim() !== '' && Number.isFinite(Number(s))) ? Number(s) : s;
      memo[name] = n; resolved[name] = n; return n;
    }
    if (!(name in defs)) return undefined;
    const idx = stack.indexOf(name);
    if (idx !== -1) {                       // cycle: flag the whole loop, bail
      for (let i = idx; i < stack.length; i++) cycles.add(stack[i]);
      cycles.add(name);
      return undefined;
    }
    stack.push(name);
    let val, ok;
    if (dirty && !dirty.has(name) && name in prev.memo) {
      const d = prev.deps[name];
      if (d) for (const g of (deps[name] = d).gets) resolve(g);
      val = prev.memo[name]; ok = val !== undefined;   // prev.memo holds only finite numbers or undefined
    } else {
      val = evaluate(defs[name], scopeOf(name)); ok = val !== null && isFinite(val);
      for (const l of deps[name]?.seen || []) (rev[l] ??= new Set()).add(name);
    }
    stack.pop();
    ok = ok && !cycles.has(name);
    memo[name] = ok ? val : undefined;
    if (ok) resolved[name] = val;
    return memo[name];
  }
  for (const nm of order) resolve(nm);
  return { resolved, cycles, memo, deps, rev };
}
export { resolveVariableDefinitions };
