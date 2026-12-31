// Run after npm ci --prefix tools/ci. Check each module alone: no hidden inputs from the assembled page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { parseSource } from './architecture-map.mjs';

const allowed = new Set(['Math', 'Number', 'String', 'RegExp', 'parseInt', 'parseFloat', 'isFinite', 'Infinity', 'undefined']);

// Allow only the direct, one-argument forms used by parsers and recovery data.
function dataCall(identifier) {
  const member = identifier.parent, call = member.parent;
  if (member.type !== 'MemberExpression' || member.object !== identifier || member.computed || member.optional ||
      call.type !== 'CallExpression' || call.callee !== member || call.optional || call.arguments.length !== 1) return false;
  const [arg] = call.arguments;
  if (arg.type === 'SpreadElement') return false;
  const method = member.property.name;
  if (identifier.name === 'Array') return method === 'isArray';
  if (identifier.name === 'JSON') return method === 'parse' || method === 'stringify';
  return method === 'keys' || method === 'entries' ||
    (method === 'create' && arg.type === 'Literal' && arg.raw === 'null');
}

function check(code) {
  const source = parseSource(code, 'module', {
    ImportExpression() { assert.fail('dynamic import'); },
    MetaProperty(node) { assert.notEqual(node.meta.name, 'import', 'import.meta'); },
  });
  const body = source.ast.body;
  for (const node of body.slice(0, -1)) {
    if (node.type === 'FunctionDeclaration') continue;
    assert.ok(node.type === 'VariableDeclaration' && node.kind === 'const' &&
      node.declarations.every(d => d.id.type === 'Identifier' && d.init.type === 'Literal' && !d.init.regex),
      'only functions and literal constants at module scope');
  }
  const end = body.at(-1);
  assert.ok(end?.type === 'ExportNamedDeclaration' && !end.source && end.specifiers.length &&
    end.specifiers.every(s => s.local.name === s.exported.name), 'end with one named export list');
  const scope = source.scopeManager.scopes.find(s => s.type === 'module');
  assert.deepEqual(end.specifiers.map(s => s.local.name).sort(), scope.variables.map(v => v.name).sort(),
    'export every module binding');
  // Module through-references include even language globals and typeof probes.
  for (const { identifier } of scope.through) {
    const { name, parent } = identifier;
    // Exact operations the parsers use, not arbitrary static methods.
    if ((name === 'Set' || name === 'Map') && parent.type === 'NewExpression' && parent.callee === identifier) continue;
    if ((name === 'Object' || name === 'JSON' || name === 'Array') && dataCall(identifier)) continue;
    assert.ok(allowed.has(name), 'ambient dependency: ' + name);
  }
  return scope;
}

const root = new URL('../src/core/', import.meta.url);
const names = readdirSync(root).filter(n => n.endsWith('.mjs'));
assert.ok(names.length, 'no core modules found');
for (const name of names)
  test(name + ' is standalone', () => check(readFileSync(new URL(name, root), 'utf8')));

function checkDiceRoll(code) {
  for (const { identifier } of check(code).through) {
    if (identifier.name !== 'Math') continue;
    const member = identifier.parent;
    assert.ok(member.type === 'MemberExpression' && member.object === identifier &&
      !member.computed && member.property.name === 'floor', 'dice-roll may only use Math.floor');
  }
}

test('dice-roll takes randomness from its caller', () => {
  const sample = expr => `function roll(draw) { return ${expr}; } export { roll };`;
  checkDiceRoll(sample('Math.floor(draw() * 6)'));
  assert.throws(() => checkDiceRoll(sample('Math.floor(Math.random() * 6)')), /only use Math.floor/);
  checkDiceRoll(readFileSync(new URL('dice-roll.mjs', root), 'utf8'));
});

test('document factories use no ambient inputs outside uid', () => {
  const scope = check(readFileSync(new URL('document-factories.mjs', root), 'utf8'));
  assert.deepEqual(scope.through.map(ref => [ref.from.block.id?.name, ref.identifier.name]),
    [['uid', 'Math']]);
});

test('boundary distinguishes local names from hidden inputs and rejects module side effects', () => {
  const sample = expr => `function f(root) { return ${expr}; } export { f };`;
  check(sample('Math.abs(root.document)'));
  check(sample('new Set(Object.keys(root))'));
  check(sample('new Map()'));
  check(sample('root.distance ?? Infinity'));
  assert.throws(() => check(sample('window.Infinity')), /ambient dependency: window/);
  for (const expr of ['Map', 'Map(root)', 'Map.prototype', 'Map.groupBy(root)', 'new Map.constructor()'])
    assert.throws(() => check(sample(expr)), /ambient dependency: Map/, expr);
  check(sample('Object.create(null)'));
  check(sample('Array.isArray(root)'));
  for (const expr of ['Array', 'Array.isArray', 'Array.isArray()', 'Array.isArray(root, root)', 'Array.isArray(...root)',
    'Array.from(root)', 'Array.keys(root)', 'Array["isArray"](root)', 'Array?.isArray(root)', 'new Array.isArray(root)'])
    assert.throws(() => check(sample(expr)), /ambient dependency: Array/, expr);
  check(sample('JSON.stringify(Object.entries(JSON.parse(root)))'));
  for (const expr of ['JSON', 'JSON.parse', 'JSON.parse()', 'JSON.parse(root, root)', 'JSON.stringify(root, root)',
    'JSON["parse"](root)', 'JSON.parse?.(root)', 'JSON.stringify(...root)', 'new JSON.parse(root)', 'JSON.keys(root)',
    'Object.parse(root)', 'Object.entries(root, 1)', 'Object.entries(...root)'])
    assert.throws(() => check(sample(expr)), /ambient dependency/, expr);
  for (const expr of ['Object', 'new Object()', 'Object.create', 'Object.create()', 'Object.create(root)', 'Object.create(undefined)',
    'Object.create("null")', 'Object.create(null, root)', 'Object.create(...root)', 'Object["create"](null)', 'Object?.create(null)',
    'Object.create?.(null)', 'new Object.create(null)', 'root(Object.create)', 'Object.create.call(null, null)', 'Object.keys()',
    'Object.keys(root, 1)', 'Object.keys(...root)', 'Object?.keys(root)', 'Object.getPrototypeOf(root)', 'Object.prototype'])
    assert.throws(() => check(sample(expr)), /ambient dependency: Object/, expr);
  for (const expr of ['Set.prototype', 'Object.keys', 'Object.assign(root, {})', 'typeof window', 'process', 'markDirty()', 'globalThis'])
    assert.throws(() => check(sample(expr)), /ambient dependency/);
  assert.throws(() => check(sample('import("x")')), /dynamic import/);
  assert.throws(() => check(sample('import.meta.url')), /import.meta/);
  assert.throws(() => check('import "x"; ' + sample('1')), /only functions/);
  assert.throws(() => check('const x = Math.random(); export { x };'), /only functions/);
  assert.throws(() => check('export { f } from "x";'), /named export/);
  assert.throws(() => check('const x = 1; ' + sample('1')), /every module binding/);
});
