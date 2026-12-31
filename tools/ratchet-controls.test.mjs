import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareScripts } from './dependency-ratchet.mjs';

const app = (ui, model = 'let x = 0, y = 0;') => `
// ═ DOMAIN: Model ═
${model}
// ═ DOMAIN: UI ═
${ui}
`;
const body = code => app(`function paint() { ${code} }`);
const clean = (base, head) => assert.deepEqual(compareScripts(base, head).findings, []);
const select = (report, kind) => report.findings.filter(f => f.kind === kind);

test('a reduction immediately tightens the reference limit on the same edge', () => {
  const one = body('return x;'), two = body('return x + x;');
  clean(two, two);
  clean(two, one);
  const { findings } = compareScripts(one, two);
  assert.deepEqual(findings.map(f => [f.kind, f.source, f.owner, f.before, f.after]),
    [['references', 'UI', 'Model', 1, 2]]);
});

test('surface grows even at constant reference and edge counts', () => {
  const pair = (a, b) => app(`function left(){return ${a}} function right(){return ${b}}`);
  const report = compareScripts(pair('x', 'x'), pair('x', 'y'));
  assert.deepEqual(select(report, 'surface').map(f => [f.source, f.owner, f.before, f.after]),
    [['UI', 'Model', 1, 2]]);
  const base = pair('x', 'y'), head = pair('y', 'x');
  const swap = compareScripts(base, head);
  assert.deepEqual(swap.findings.map(f => [f.kind, f.caller, f.target]).sort(),
    [['edge', 'left', 'y'], ['edge', 'right', 'x']]);
  assert.equal(JSON.stringify(compareScripts(base, head)), JSON.stringify(swap));
});

test('removing a dependency cannot pay for the reverse direction', () => {
  const base = app('function paint(){return read()}', 'function read(){return 1}');
  const head = app('function paint(){return 1}', 'function read(){return paint()}');
  const report = compareScripts(base, head);
  for (const kind of ['references', 'surface']) {
    assert.deepEqual(select(report, kind).map(f => [f.source, f.owner, f.before, f.after]),
      [['Model', 'UI', 0, 1]]);
  }
});

test('only a proven caller rename preserves identity', () => {
  const base = body('return x;');
  clean(base, app('function draw() { return x; }'));
  const report = compareScripts(base, app('function draw() { return x + 1; }'));
  assert.deepEqual(select(report, 'edge').map(f => [f.caller, f.target]), [['draw', 'x']]);
});

test('internal edits and shadowed local writes do not grow external dependencies', () => {
  const report = compareScripts(body('return x;'), app(`
    function paint(){ return x + local(); }
    function local(x = []){ const alias = x; alias.push(1); return x.length; }
  `));
  assert.deepEqual(report.findings, []);
  assert.ok(report.metrics.delta.internal > 0);
});

test('cycles are reported apart from edge growth', () => {
  const ui = 'function paint(){ return read(); }';
  const report = compareScripts(app(ui, 'function read(){return 1}'),
    app(ui, 'function read(){return paint()}'));
  assert.ok(report.metrics.delta.cycles > 0);
});

const writes = code => app(`function edit(key) { ${code} }`,
  'let state = {}, list = [], map = new Map(), set = new Set();');
for (const [target, before, after] of [
  ['state', 'return state;', 'state = {};'],
  ['state', 'return state.n;', 'state.n++;'],
  ['state', 'return state.n;', 'delete state.n;'],
  ['state', 'state.n = 1;', 'state.m = 1;'],
  ['state', 'state.n = 1;', 'state.n += 1;'],
  ['state', 'const a = state; return a.n;', 'const a = state; a.n = 1;'],
  ['list', 'return list.length;', 'list.push(1);'],
  ['map', 'map.get(key);', 'map.set(key, 1);'],
  ['set', 'set.has(key);', 'set.add(key);'],
]) {
  test(`writer change with identical reference graph: ${after}`, () => {
    const base = writes(before), head = writes(after);
    const { findings } = compareScripts(base, head);
    assert.deepEqual(findings.map(f => [f.kind, f.source, f.owner, f.caller, f.target]),
      [['writer', 'UI', 'Model', 'edit', target]]);
    assert.ok(findings[0].operation);
    assert.ok(findings[0].path);
    clean(head, head);
  });
}

test('moving a write between existing readers is a new writer', () => {
  const pair = (a, b) => app(`function left(){${a}} function right(){${b}}`);
  const read = 'return x;', write = 'x = 1;';
  const report = compareScripts(pair(write, read), pair(read, write));
  assert.deepEqual(select(report, 'writer').map(f => [f.caller, f.target]), [['right', 'x']]);
});

test('unknown property paths are visible, not reported as proven paths', () => {
  const report = compareScripts(writes('return state[key];'), writes('state[key] = 1;'));
  assert.ok(report.warnings.some(w => w.target === 'state'));
  assert.deepEqual(select(report, 'writer'), []);
});

test('invalid input on either side cannot yield a clean comparison', () => {
  const valid = body('return x;');
  for (const invalid of ['', 'let x;', valid + 'function (', valid + '// ═ DOMAIN: UI ═\nlet z;',
    valid.replace('DOMAIN: UI', 'DOMAIN: View'), 'let z;\n' + valid]) {
    assert.throws(() => compareScripts(invalid, valid));
    assert.throws(() => compareScripts(valid, invalid));
  }
});

test('a unique unchanged renamed function retains its consumers, not arbitrary substitutes', () => {
  const code = (name, value) => app('function read(){return ' + name + '()}', 'function ' + name + '(){return ' + value + '}');
  const base = code('cost', 3);
  clean(base, code('price', 3));
  assert.ok(select(compareScripts(base, code('price', 4)), 'edge').length);
});

test('report only newly uncertain sites in the short summary', () => {
  const old = writes('state[key] = 1;'), extra = writes('state[key] = 1; delete state[key];');
  const report = compareScripts(old, extra);
  assert.equal(report.warnings.length, 2);
  assert.deepEqual(report.newWarnings.map(w => w.operation), ['delete']);
});

test('a single dominating assignment is a traceable alias; conditional writes remain uncertain', () => {
  const assigned = tail => writes('let a; a = state; ' + tail);
  for (const statement of ['a.x = 2;', 'a.x++;']) {
    const report = compareScripts(assigned('return a.x;'), assigned(statement));
    assert.deepEqual(select(report, 'writer').map(w => [w.target, w.path]), [['state', '.x']]);
  }
  for (const prefix of ['if (key) a = state;', 'key && (a = state);', 'a = state; a = {};']) {
    const before = 'let a; ' + prefix;
    const report = compareScripts(writes(before + ' return a.x;'), writes(before + ' a.x++;'));
    assert.equal(select(report, 'writer').length, 0);
    assert.ok(report.warnings.some(w => w.target === 'state'));
  }
});
