import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inSeededBraceWalk } from '../../src/core/brace-walk.mjs';

test('only outer feedback rewinds the current stream, not individual template parts', () => {
  let rng = null;
  const walk = inSeededBraceWalk(() => rng);
  const siblings = () => [walk('classify', rng), walk('classify', rng)];
  assert.equal(walk('classify', () => 'unseeded'), 'unseeded');

  let cursor = 42;
  rng = () => cursor++;
  rng.preview = claim => {
    const saved = cursor;
    try { return claim(); }
    finally { cursor = saved; }
  };

  assert.deepEqual(walk('classify', siblings), [42, 43]);
  assert.deepEqual(walk('promote', siblings), [42, 43]);
  assert.deepEqual(walk('resolve', siblings), [44, 45]);
  assert.throws(() => walk('classify', () => { rng(); throw Error('bad part'); }), /bad part/);
  assert.equal(walk('classify', rng), 46);
  assert.equal(rng(), 46);
});
