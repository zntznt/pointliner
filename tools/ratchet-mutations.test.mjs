import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze, parseSource } from './architecture-map.mjs';
import { mutations } from './ratchet-mutations.mjs';

function inspect(body, model = 'let root = {}, count = 0;', top = false) {
  const code = `// ═ DOMAIN: Model ═
${model}
// ═ DOMAIN: View ═
${top ? body : 'function edit(key) {' + body + '}'}
`;
  return mutations(parseSource(code), analyze(code));
}

const compact = rows => rows.map(({target, path, operation}) => [target, path, operation]);

test('root and nested write sites use lexical callers, not line numbers', () => {
  const result = inspect('count++; const paint = () => { function update(){ root.n += 1; } };',
    'var count = 0; const root = {};', true);
  assert.deepEqual(result, { writers: [
    {source:'View', owner:'Model', caller:'@top', target:'count', path:'.', operation:'++'},
    {source:'View', owner:'Model', caller:'paint', target:'root', path:'.n', operation:'+='},
  ], warnings: [] });
});

test('destructuring assignment, rest, loop and optional delete targets', () => {
  const result = inspect(`
    ({a: [root.x, , count = 1], ...root.y} = key);
    for (root["item"] of key) --count;
    for (count in key) delete root?.["a.b"][0];
  `);
  assert.deepEqual(compact(result.writers), [
    ['root','.x','='], ['count','.','='], ['root','.y','='],
    ['root','.item','for-of'], ['count','.','--'], ['count','.','for-in'],
    ['root','["a.b"][0]','delete'],
  ]);
});

test('nested destructuring and closures preserve alias paths, not shadowed names or copies', () => {
  const result = inspect(`
    const {a: [{child: alias}], ...copy} = root;
    const ref = alias;
    const nested = () => ref.value ??= 1;
    copy.x = 2;
    { let root = {}; root.x = 3; }
    let other = root; other = {};
  `, 'const root = {}; function local(){ root.value = 3; }');
  assert.deepEqual(compact(result.writers), [['root','.a[0].child.value','??=']]);
  assert.deepEqual(result.warnings, []);
});

test('unshadowed built-in collections and static method lookups', () => {
  const result = inspect(`
    const alias = root.rows;
    alias["push"](1); map.set(key, 1); set?.delete(key); weak.add(key); dict.clear();
  `, 'const root = {rows: []}, map = new Map(), set = new Set(), weak = new WeakSet(), dict = new WeakMap();');
  assert.deepEqual(compact(result.writers), [
    ['root','.rows','push()'], ['map','.','set()'], ['set','.','delete()'], ['weak','.','add()'],
  ]);
  assert.deepEqual(compact(result.warnings), [['dict','.','clear()']]);
});

test('unresolved effects warn rather than claiming writes', () => {
  const result = inspect(`
    let ref = root; if (key) ref = {};
    ref.value = 2;
    const fallback = key ? root : {};
    fallback.x++;
    root[key].x = 1; root[key](); root.items.push(1); helper(root);
  `);
  assert.deepEqual(result.writers, []);
  assert.deepEqual(compact(result.warnings), [
    ['root','.value','='], ['root','.x','++'], ['root','[?].x','='],
    ['root','.','[?]()'], ['root','.items','push()'], ['root','.','argument'],
  ]);
});

test('method names alone do not prove mutation after replacement or constructor shadowing', () => {
  const result = inspect('rows.sort(); set.add(1); map.clear();', `
    function Map() {}
    const map = new Map(), rows = [];
    let set = new Set();
    function reset(){ set = {}; rows.sort = () => {}; }
  `);
  assert.deepEqual(result.writers, []);
  assert.deepEqual(compact(result.warnings), [
    ['rows','.','sort()'], ['set','.','add()'], ['map','.','clear()'],
  ]);
});

test('top-level aliases expose the original owner; shadowed Array is not proof', () => {
  const result = inspect('const view = rows; function edit(){ view.pop(); other.push(1); }',
    'const rows = Array(3), other = new Array();', true);
  assert.deepEqual(compact(result.writers), [['rows','.','pop()'], ['other','.','push()']]);
  const shadow = inspect('rows.pop();', 'function Array() {} const rows = Array(3);');
  assert.deepEqual(shadow.writers, []);
  assert.deepEqual(compact(shadow.warnings), [['rows','.','pop()']]);
});
