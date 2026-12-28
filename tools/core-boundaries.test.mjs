// Run after npm ci --prefix tools/ci. Check each module alone: no hidden inputs from the assembled page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { parseSource } from './architecture-map.mjs';

const allowed = new Set(['Math', 'Number', 'String', 'RegExp', 'parseInt', 'parseFloat', 'isFinite', 'undefined']);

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
    // Collection operations used by the import parsers, not arbitrary static methods.
    if (name === 'Set' && parent.type === 'NewExpression' && parent.callee === identifier) continue;
    if (name === 'Object' && parent.type === 'MemberExpression' && parent.object === identifier &&
        !parent.computed && parent.property.name === 'keys' &&
        parent.parent.type === 'CallExpression' && parent.parent.callee === parent) continue;
    assert.ok(allowed.has(name), 'ambient dependency: ' + name);
  }
}

const root = new URL('../src/core/', import.meta.url);
const names = readdirSync(root).filter(n => n.endsWith('.mjs'));
assert.ok(names.length, 'no core modules found');
for (const name of names)
  test(name + ' is standalone', () => check(readFileSync(new URL(name, root), 'utf8')));

test('boundary distinguishes local names from hidden inputs and rejects module side effects', () => {
  const sample = expr => `function f(root) { return ${expr}; } export { f };`;
  check(sample('Math.abs(root.document)'));
  check(sample('new Set(Object.keys(root))'));
  for (const expr of ['Set.prototype', 'Object.keys', 'Object.assign(root, {})', 'typeof window', 'process', 'markDirty()', 'globalThis'])
    assert.throws(() => check(sample(expr)), /ambient dependency/);
  assert.throws(() => check(sample('import("x")')), /dynamic import/);
  assert.throws(() => check(sample('import.meta.url')), /import.meta/);
  assert.throws(() => check('import "x"; ' + sample('1')), /only functions/);
  assert.throws(() => check('const x = Math.random(); export { x };'), /only functions/);
  assert.throws(() => check('export { f } from "x";'), /named export/);
  assert.throws(() => check('const x = 1; ' + sample('1')), /every module binding/);
});
