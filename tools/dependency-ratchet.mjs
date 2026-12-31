// Both snapshots use this same analyzer. Only plain data survives parsing.
import { createHash } from 'node:crypto';
import { analyze, parseSource } from './architecture-map.mjs';
import { mutations } from './ratchet-mutations.mjs';

const key = JSON.stringify;
const pairKey = ({ source, owner }) => key([source, owner]);
const edgeKey = ({ source, owner, caller, target }) => key([source, owner, caller, target]);
const writerKey = row => key([edgeKey(row), row.path, row.operation]);
const index = (rows, id) => new Map(rows.map(row => [id(row), row]));
const sorted = rows => [...rows].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);

function checkDomains(source, domains) {
  if (new Set(domains).size !== domains.length) throw Error('Duplicate DOMAIN banner');
  const banners = source.getAllComments().filter(c => /^\s*═+\s*DOMAIN:/.test(c.value));
  if (banners.length !== domains.length) throw Error('Invalid DOMAIN banners');
  for (const [i, banner] of banners.entries()) {
    const match = /^\s*═+ DOMAIN: ([^═]+?) ═+\s*$/.exec(banner.value);
    const name = domains[i];
    if (!name || match?.[1] !== name || name.includes('DOMAIN:') || /\p{C}/u.test(name)
        || source.ast.body.some(stmt => stmt.range[0] < banner.range[0] && banner.range[0] < stmt.range[1])) {
      throw Error('Invalid or ambiguous DOMAIN banner: ' + banner.value);
    }
  }
  if (source.ast.body.some(stmt => !stmt.directive && stmt.range[0] < banners[0].range[0]))
    throw Error('Statement outside any DOMAIN');
}

// Prove only simple same-domain caller renames. Include parameters, declaration
// kind and the whole initializer/body; omit only the binding identifier itself.
function fingerprints(source, graph) {
  const names = new Map();
  for (const variable of source.scopeManager.globalScope.variables) {
    const def = variable.defs[0];
    if (!def) continue;
    const { node, name } = def;
    if (node.type !== 'FunctionDeclaration' && !(node.type === 'VariableDeclarator'
        && node.id === name && ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.init?.type))) continue;
    const symbol = graph.symbols[variable.name];
    const digest = createHash('sha256').update(key([graph.domains[symbol.domain], symbol.kind,
      source.text.slice(node.range[0], name.range[0]), source.text.slice(name.range[1], node.range[1])
    ])).digest('hex');
    names.set(digest, names.has(digest) ? null : variable.name);
  }
  return names;
}

export function snapshot(code) {
  const source = parseSource(code);
  const graph = analyze(code, source);
  checkDomains(source, graph.domains);
  const domains = [...graph.domains].sort();
  const pairs = index(domains.flatMap(source => domains.filter(owner => source !== owner)
    .map(owner => ({ source, owner, references: 0, edges: 0, surface: 0, writers: 0 }))), pairKey);
  const edges = new Map(), exposed = new Set();
  let internal = 0;
  for (const { from, domain, to } of graph.edges) {
    const source = graph.domains[domain], owner = graph.domains[graph.symbols[to].domain];
    if (source === owner) { internal++; continue; }
    const row = { source, owner, caller: from.startsWith('@top:') ? '@top' : from, target: to };
    const pair = pairs.get(pairKey(row));
    pair.references++;
    const id = edgeKey(row);
    if (!edges.has(id)) {
      edges.set(id, { ...row, references: 0 });
      pair.edges++;
    }
    edges.get(id).references++;
    const binding = key([source, owner, to]);
    if (!exposed.has(binding)) { pair.surface++; exposed.add(binding); }
  }
  const effects = mutations(source, graph);
  const writers = index(effects.writers.filter(w => w.source !== w.owner), writerKey);
  for (const row of writers.values()) pairs.get(pairKey(row)).writers++;
  const metrics = {
    references: graph.edges.length - internal, edges: edges.size, surface: exposed.size,
    writers: writers.size, cycles: graph.groups.length, internal,
    domainPairs: [...pairs.values()].filter(pair => pair.references).length,
    pairs: [...pairs.values()],
  };
  return { domains, metrics, edges, writers, warnings: effects.warnings,
    names: new Set(Object.keys(graph.symbols)), fingerprints: fingerprints(source, graph) };
}

function callerRenames(before, after) {
  const renamed = new Map();
  for (const [digest, oldName] of before.fingerprints) {
    const newName = after.fingerprints.get(digest);
    if (oldName && newName && !after.names.has(oldName) && !before.names.has(newName))
      renamed.set(oldName, newName);
  }
  return renamed;
}

export function compareSnapshots(before, after) {
  if (key(before.domains) !== key(after.domains)) throw Error('DOMAIN set changed: '
    + key(before.domains) + ' -> ' + key(after.domains));
  const renames = callerRenames(before, after);
  const remap = row => ({ ...row, caller: renames.get(row.caller) ?? row.caller,
    target: renames.get(row.target) ?? row.target });
  const priorEdges = index([...before.edges.values()].map(remap), edgeKey);
  const priorWriters = index([...before.writers.values()].map(remap), writerKey);
  const findings = [], increases = new Map();
  for (const [id, row] of after.edges) {
    const { references, ...edge } = row;
    const previous = priorEdges.get(id)?.references ?? 0;
    if (!previous) findings.push({ kind: 'edge', ...edge, before: 0, after: 1 });
    if (references > previous) {
      const pair = pairKey(row);
      if (!increases.has(pair)) increases.set(pair, []);
      increases.get(pair).push({ caller: row.caller, target: row.target, before: previous, after: references });
    }
  }
  const priorPairs = index(before.metrics.pairs, pairKey);
  for (const pair of after.metrics.pairs) {
    const id = pairKey(pair), prior = priorPairs.get(id);
    for (const kind of ['references', 'surface']) {
      if (pair[kind] > prior[kind]) findings.push({ kind, source: pair.source, owner: pair.owner,
        before: prior[kind], after: pair[kind], details: sorted(increases.get(id)) });
    }
  }
  for (const [id, writer] of after.writers) {
    if (!priorWriters.has(id)) findings.push({ ...writer, kind: 'writer', before: 0, after: 1 });
  }
  const delta = {};
  for (const [name, count] of Object.entries(after.metrics)) {
    if (typeof count === 'number') delta[name] = count - before.metrics[name];
  }
  // Surface newly uncertain sites separately; legacy argument passing is noisy.
  const priorWarnings = new Set(before.warnings.map(row => writerKey(remap(row))));
  const warnings = sorted(after.warnings);
  return { findings: sorted(findings), warnings,
    newWarnings: warnings.filter(row => !priorWarnings.has(writerKey(row))),
    metrics: { before: before.metrics, after: after.metrics, delta } };
}

export function compareScripts(baseCode, headCode) {
  return compareSnapshots(snapshot(baseCode), snapshot(headCode));
}
