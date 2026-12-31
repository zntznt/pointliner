import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeVarDeclState } from '../../src/core/variable-declarations.mjs';

test('pack picks seed first-seen order, but later packs and document declarations win', () => {
  const state = makeVarDeclState([
    { name: 'Mood', kind: 'pick', expr: 'sun|rain', rolled: 'rain' },
    { name: 'Tax', kind: 'pick', expr: '1|2', rolled: '2' },
    { name: 'TAX', expr: '4' },
  ]);
  assert.deepEqual({ ...state.pickVals }, { mood: 'rain' });
  assert.deepEqual({ ...state.defs }, { mood: 'sun|rain', tax: '4' });
  assert.equal(state.add('mood', 'tax + 1'), 'mood');
  assert.deepEqual(state.order, ['mood', 'tax']);
  assert.equal(state.defs.mood, 'tax + 1');
  assert.deepEqual(Object.keys(state.pickVals), []);
});

test('column replacement drops captured faces and scope; an empty frozen pick is still present', () => {
  const { add, defs, order, pickVals, dists, propScopes } = makeVarDeclState();
  const lane = { kind: 'pick', faces: [3, 2] }, props = { cost: 7 };
  add('items.price', '2d6', '5', lane, props);
  assert.equal(dists['items.price'], lane);
  assert.equal(propScopes['items.price'], props);
  assert.equal(pickVals['items.price'], '5');
  add('items.price', 'blank', '');
  assert.deepEqual({ ...pickVals }, { 'items.price': '' });
  assert.deepEqual(Object.keys(dists), []);
  assert.deepEqual(Object.keys(propScopes), []);
  add('items.price', '100 to 200', undefined, { kind: 'dist' }, props);
  assert.deepEqual(Object.keys(pickVals), []);
  assert.equal(dists['items.price'].kind, 'dist');
  add('items.price', '8');
  assert.deepEqual(order, ['items.price']);
  assert.equal(defs['items.price'], '8');
  assert.deepEqual(Object.keys(dists), []);
  assert.deepEqual(Object.keys(propScopes), []);
});

test('prototype names are ordinary declarations and state never leaks across readers', () => {
  const s = makeVarDeclState(), other = makeVarDeclState();
  s.add('constructor', '1');
  s.add('__proto__', '2');
  s.add('constructor', '3');
  assert.deepEqual(s.order, ['constructor', '__proto__']);
  assert.deepEqual(Object.values(s.defs), ['3', '2']);
  assert.deepEqual(other.order, []);
  for (const key of ['defs', 'pickVals', 'dists', 'propScopes']) {
    assert.equal(Object.getPrototypeOf(s[key]), null);
    assert.notEqual(s[key], other[key]);
  }
});
