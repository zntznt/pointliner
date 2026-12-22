// Run after npm ci --prefix tools/ci. Read-only; see guidance/source-architecture.md.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { inlineScripts } from './check-undefined-names.mjs';

const { Linter } = createRequire(new URL('./ci/package.json', import.meta.url))('eslint');

export function parseSource(code, sourceType = 'script', visitors = {}) {
  let source;
  const capture = { create(context) { source = context.sourceCode; return visitors; } };
  const errors = new Linter().verify(code, [{
    languageOptions: { ecmaVersion: 'latest', sourceType },
    plugins: { audit: { rules: { capture } } }, rules: { 'audit/capture': 'error' },
  }], { allowInlineConfig: false });
  if (errors.length || !source) throw Error(JSON.stringify(errors));
  return source;
}

export function analyze(code) {
  const source = parseSource(code);
  const banners = source.getAllComments().filter(c => c.type === 'Line' && /^\s*═+ DOMAIN:/.test(c.value));
  if (!banners.length) throw Error('Missing DOMAIN banners');
  const domains = banners.map(c => c.value.split('DOMAIN:')[1].replace(/═+$/, '').trim());
  const region = node => banners.findLastIndex(b => b.range[0] < node.range[0]);
  const scope = source.scopeManager.globalScope;
  const vars = scope.variables.filter(v => v.defs.length);
  const symbols = new Map(), owners = new Map();
  for (const v of vars) {
    const def = v.defs[0], id = def.name, domain = region(id);
    if (domain < 0 || v.defs.length !== 1) throw Error('Unclassified or redeclared: ' + v.name);
    symbols.set(v.name, { domain, kind: def.parent?.kind ?? def.node.type });
    owners.set(def.node, owners.has(def.node) ? null : v.name);
  }
  const edges = [], external = new Map(), startup = [];
  for (const stmt of source.ast.body) {
    if (!stmt.directive && !['FunctionDeclaration','ClassDeclaration','VariableDeclaration'].includes(stmt.type))
      startup.push({ domain: region(stmt), statement: source.getText(stmt).split('\n')[0].slice(0,100) });
  }
  // Unresolved browser globals are kept separate from dependencies on application bindings.
  for (const s of source.scopeManager.scopes) for (const ref of s.references) {
    const id = ref.identifier, name = id.name;
    if (ref.init || (ref.resolved && ref.resolved.scope !== scope)) continue;
    let node = id.parent;
    while (node && !owners.has(node)) node = node.parent;
    const domain = region(id), from = owners.get(node) ?? '@top:' + domain;
    if (domain < 0) throw Error('Reference outside any domain: ' + name);
    if (!symbols.has(name)) {
      if (!external.has(from)) external.set(from, new Set());
      external.get(from).add(name);
      continue;
    }
    edges.push({ from, domain, to: name, write: ref.isWrite() });
  }
  const matrix = domains.map(() => domains.map(() => 0));
  for (const e of edges) matrix[e.domain][symbols.get(e.to).domain]++;
  const groups = cycles(symbols, edges);
  return { domains, symbols: Object.fromEntries(symbols), matrix, groups, startup, edges,
    external: Object.fromEntries([...external].map(([k,v]) => [k,[...v].sort()])) };
}

// Tarjan strongly connected components; omit singletons (including direct recursion).
function cycles(symbols, edges) {
  const links = new Map([...symbols.keys()].map(k => [k, new Set()]));
  for (const {from,to} of edges) links.get(from)?.add(to);
  const index = new Map(), low = new Map(), active = new Set(), stack = [], groups = [];
  function visit(v) {
    index.set(v,index.size); low.set(v,index.get(v)); active.add(v); stack.push(v);
    for (const w of links.get(v)) {
      if (!index.has(w)) { visit(w); low.set(v,Math.min(low.get(v),low.get(w))); }
      else if (active.has(w)) low.set(v,Math.min(low.get(v),index.get(w)));
    }
    if (index.get(v) !== low.get(v)) return;
    const group = [];
    do { const w = stack.pop(); active.delete(w); group.push(w); } while (group.at(-1) !== v);
    if (group.length > 1) groups.push(group.sort());
  }
  for (const v of links.keys()) if (!index.has(v)) visit(v);
  return groups.sort((a,b) => b.length - a.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scripts = inlineScripts(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
  if (scripts.length !== 1 || scripts[0].module) throw Error('Expected one classic application script');
  const graph = analyze(scripts[0].code);
  const { domains, symbols, matrix, groups, startup, edges, external } = graph;
  const arg = process.argv[2];
  const unique = xs => [...new Set(xs)].sort();
  if (arg === '--json') console.log(JSON.stringify(graph));
  else if (arg) {
    if (!Object.hasOwn(symbols,arg)) throw Error('Unknown symbol: ' + arg);
    const uses = edges.filter(e => e.to === arg);
    console.log(JSON.stringify({ name: arg, domain: domains[symbols[arg].domain],
      dependencies: unique(edges.filter(e => e.from === arg).map(e => e.to)),
      external: external[arg] ?? [], referencedBy: unique(uses.map(e => e.from)),
      assignedBy: unique(uses.filter(e => e.write).map(e => e.from)),
      cycleSize: groups.find(g => g.includes(arg))?.length ?? 0 }, null, 2));
  } else {
    console.log(Object.keys(symbols).length,'bindings;', edges.length,'references;',startup.length,'top-level statements');
    console.log(groups.length,'multi-binding cycles; largest sizes:', groups.slice(0,5).map(g => g.length));
    console.log('ID   Own   Out    In  Domain (references)');
    const sum = xs => xs.reduce((a,b) => a+b,0);
    matrix.forEach((row,i) => console.log([i,row[i],sum(row)-row[i],sum(matrix.map(r => r[i]))-row[i]]
      .map(n => String(n).padStart(5)).join(''), domains[i]));
  }
}
