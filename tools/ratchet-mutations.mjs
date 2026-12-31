// Static write sites, not a runtime effects model. Treat the assembled script as
// closed, with ordinary built-ins (no proxy, prototype or reflective overrides).
// Follow lexical aliases, not function bodies, arbitrary heap links or eval.
const methods = new Map([
  ['Array', ['copyWithin','fill','pop','push','reverse','shift','sort','splice','unshift']],
  ['Map', ['set','clear','delete']], ['Set', ['add','clear','delete']],
  ['WeakMap', ['set','delete']], ['WeakSet', ['add','delete']],
]);
const mutators = new Set([...methods.values()].flat());
const unchain = n => n?.type === 'ChainExpression' ? n.expression : n;

function key(node) {
  const k = node.property ?? node.key;
  if (!node.computed) return k.name ?? String(k.value);
  if (k.type === 'Literal') return String(k.value);
  if (k.type === 'TemplateLiteral' && !k.expressions.length) return k.quasis[0].value.cooked;
  return null;
}

function segment(k) {
  if (k === null) return '[?]';
  if (/^[$_a-zA-Z][$\w]*$/.test(k)) return '.' + k;
  return '[' + (/^(0|[1-9]\d*)$/.test(k) ? k : JSON.stringify(k)) + ']';
}

// A binding in a nested destructuring pattern aliases only its extracted
// property. Rest captures a new object, not the provider's original container.
function extraction(id) {
  const keys = [];
  let n = id;
  while (n.parent) {
    const p = n.parent;
    if (p.type === 'Property') keys.unshift(key(p));
    else if (p.type === 'ArrayPattern') keys.unshift(String(p.elements.indexOf(n)));
    else if (p.type === 'RestElement') return null;
    else if (!['ObjectPattern','AssignmentPattern'].includes(p.type)) break;
    n = p;
  }
  return keys;
}

function* destinations(n) {
  if (!n) return;
  switch (n.type) {
    case 'ArrayPattern': for (const e of n.elements) yield* destinations(e); break;
    case 'ObjectPattern': for (const p of n.properties) yield* destinations(p.value ?? p); break;
    case 'RestElement': yield* destinations(n.argument); break;
    case 'AssignmentPattern': yield* destinations(n.left); break;
    case 'MemberExpression': case 'Identifier': yield n;
  }
}

export function mutations(source, graph) {
  const writers = [], warnings = [], calls = [], changed = new Set();
  const scope = source.scopeManager.globalScope;
  const refs = new Map(), callers = new Map();
  const banners = source.getAllComments().filter(c => c.type === 'Line' && /^\s*═+ DOMAIN:/.test(c.value));
  for (const v of scope.variables) if (v.defs.length) {
    const node = v.defs[0].node;
    callers.set(node, callers.has(node) ? '@top' : v.name);
  }
  for (const s of source.scopeManager.scopes) for (const r of s.references)
    refs.set(r.identifier, r.resolved ?? scope.set.get(r.identifier.name));

  const global = v => v?.scope === scope && v.defs.length;
  const builtin = id => id.type === 'Identifier' && !refs.get(id)?.defs.length;
  const cache = new Map();
  function writes(v) {
    if (!cache.has(v)) cache.set(v, v.references.filter(r => r.isWrite()));
    return cache.get(v);
  }

  // A diamond of ambiguous aliases can expand exponentially on untrusted
  // input. Refuse to produce a partial inventory if the search explodes.
  let budget = 100000 + source.text.length;

  // A single plain assignment in the same statement list as the later
  // access dominates that access. Do not infer this across branches,
  // expression short-circuits, function boundaries or reassignment.
  function assignedBefore(ref, use) {
    const assignment = ref.identifier.parent;
    const stmt = assignment.parent;
    if (assignment.type !== 'AssignmentExpression' || assignment.operator !== '=' ||
        stmt.type !== 'ExpressionStatement' || stmt.parent.type !== 'BlockStatement') return false;
    let node = use;
    while (node.parent && node.parent !== stmt.parent) {
      if (/Function/.test(node.type)) return false;
      node = node.parent;
    }
    return node.parent === stmt.parent && stmt.range[1] <= node.range[0];
  }

  // Rebinding a local alias isn't a write through it. Follow aliases only for
  // receiver/property access. Multiple assignments are candidates, not proof.
  function* trace(expr, keys = [], uncertain = false, seen = new Set()) {
    if (--budget < 0) throw Error('Mutation alias search limit exceeded');
    const n = unchain(expr);
    if (!n) return;
    if (n.type === 'MemberExpression') {
      yield* trace(n.object, [key(n), ...keys], uncertain, seen);
    } else if (n.type === 'Identifier') {
      const v = refs.get(n);
      if (!v?.defs.length || seen.has(v)) return;
      if (global(v)) {
        yield { target: v.name, keys, uncertain: uncertain || keys.includes(null) };
        // A top-level alias is also a named binding in its own domain.
        // Follow its initializer, never arbitrary subsequent global writes.
        if (!v.defs[0].node.init) return;
      }
      seen.add(v);
      const origins = writes(v);
      for (const r of origins) {
        if (!r.writeExpr || (global(v) && !r.init)) continue;
        const path = extraction(r.identifier);
        if (!path) continue;
        const loop = r.writeExpr.parent.type === 'ForOfStatement';
        if (r.writeExpr.parent.type === 'ForInStatement') continue;
        const ambiguous = origins.length !== 1 || (!r.init && !assignedBefore(r, n)) || loop || v.defs[0].type === 'Parameter';
        yield* trace(r.writeExpr, [...(loop ? [null] : path), ...keys], uncertain || ambiguous, seen);
      }
      seen.delete(v);
    } else if (n.type === 'ConditionalExpression' || n.type === 'LogicalExpression') {
      yield* trace(n.consequent ?? n.left, keys, true, seen);
      yield* trace(n.alternate ?? n.right, keys, true, seen);
    } else if (n.type === 'SequenceExpression') {
      yield* trace(n.expressions.at(-1), keys, uncertain, seen);
    } else if (n.type === 'AssignmentExpression' && n.operator === '=') {
      yield* trace(n.right, keys, uncertain, seen);
    } else if (n.type === 'CallExpression' && unchain(n.callee).type === 'MemberExpression') {
      yield* trace(unchain(n.callee).object, [null, ...keys], true, seen);
    }
  }

  function report(node, origin, operation, possible = false) {
    const { target, keys, uncertain } = origin;
    const owner = graph.domains[graph.symbols[target].domain];
    const domain = graph.domains[banners.findLastIndex(b => b.range[0] < node.range[0])];
    if (owner === domain) return;
    let parent = node;
    while (parent && !callers.has(parent)) parent = parent.parent;
    const caller = callers.get(parent) ?? '@top';
    (uncertain || possible ? warnings : writers).push({
      source: domain, owner, caller, target, path: keys.map(segment).join('') || '.', operation,
    });
  }

  // Check all writes before trusting an initializer, including owner-local
  // replacements and overrides appearing textually after a call site.
  for (const step of source.traverse()) {
    if (step.phase !== 1) continue;
    const n = step.target;
    if (n.type === 'CallExpression' || n.type === 'NewExpression') calls.push(n);
    let lhs, op = n.operator;
    if (n.type === 'AssignmentExpression') lhs = n.left;
    else if (n.type === 'UpdateExpression' || (n.type === 'UnaryExpression' && op === 'delete'))
      lhs = unchain(n.argument);
    else if (n.type === 'ForInStatement' || n.type === 'ForOfStatement') {
      lhs = n.left;
      op = n.type === 'ForInStatement' ? 'for-in' : 'for-of';
    } else continue;
    for (const dest of destinations(lhs)) {
      if (dest.type === 'Identifier') {
        if (!global(refs.get(dest))) continue;
        changed.add(dest.name);
        report(dest, { target: dest.name, keys: [] }, op);
        continue;
      }
      for (const origin of trace(dest)) {
        changed.add(origin.target + origin.keys.map(segment).join(''));
        report(dest, origin, op);
      }
    }
  }

  function collection({ target, keys }, method) {
    const def = scope.set.get(target).defs[0].node;
    if (def.id?.type !== 'Identifier') return false;
    let value = def.init, path = target;
    if (changed.has(path)) return false;
    for (const k of keys) {
      if (changed.has(path + '[?]')) return false;
      path += segment(k);
      if (changed.has(path)) return false;
      if (value?.type === 'ArrayExpression') {
        if (value.elements.some(e => e?.type === 'SpreadElement')) return false;
        value = value.elements[k];
      }
      else if (value?.type === 'ObjectExpression') {
        const prop = value.properties.findLast(p => p.type === 'SpreadElement' || key(p) === null || key(p) === k);
        value = prop?.kind === 'init' && key(prop) === k ? prop.value : undefined;
      } else return false;
    }
    if (changed.has(path + segment(method)) || changed.has(path + '[?]')) return false;
    if (value?.type === 'ArrayExpression') return methods.get('Array').includes(method);
    if (value?.type === 'CallExpression' && builtin(value.callee) && value.callee.name === 'Array')
      return methods.get('Array').includes(method);
    if (value?.type !== 'NewExpression' || !builtin(value.callee)) return false;
    return methods.get(value.callee.name)?.includes(method) ?? false;
  }

  for (const call of calls) {
    const callee = unchain(call.callee);
    if (callee.type === 'MemberExpression') {
      const method = key(callee);
      if (method === null || mutators.has(method)) {
        for (const origin of trace(callee.object))
          report(call, origin, (method ?? '[?]') + '()', !method || !collection(origin, method));
      }
    }
    // Passing a reference can expose it to mutations. Never promote the
    // argument to a writer simply because a helper's name sounds imperative.
    for (const arg of call.arguments) {
      for (const origin of trace(arg)) report(call, origin, 'argument', true);
    }
  }
  return { writers, warnings };
}
