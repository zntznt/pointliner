import assert from 'node:assert/strict';
import { test } from 'node:test';
import { walkBraceKinds } from '../../src/core/brace-walk.mjs';
import { rankBuilderCommands } from '../../src/core/builder-ranking.mjs';

test('ranking keeps pool order for ties; names beat prefixes and ids beat names', () => {
  const pool = Object.freeze([
    { id: 'other', keys: ['variable'] },
    { id: 'variables' },
    { id: 'var', label: 'Variable' },
    { id: 'var2', label: 'Variable' },
  ]);
  assert.equal(rankBuilderCommands(pool, 'variable', '/'), 2);
  assert.equal(rankBuilderCommands(pool, 'vari', '/'), 1);
  assert.equal(rankBuilderCommands(pool, 'var', '/'), 2);
  assert.equal(rankBuilderCommands([...pool, { id: 'variable' }], 'variable', '/'), 4);
  assert.equal(rankBuilderCommands([], '', '/'), 0);
});

test('the owned word roll never displaces the brace form inside its own picker', () => {
  const pool = [{ id: 'roll' }, { id: 'dice', owns: 'roll' }];
  assert.equal(rankBuilderCommands(pool, 'roll', '@'), 1);
  assert.equal(rankBuilderCommands(pool, 'roll', '{'), 0);
});

test('a walk skips missing methods and declined claims; only undefined yields precedence', () => {
  const fail = () => assert.fail('this kind should not be inspected');
  for (const answer of [null, false, '', 0]) {
    const winner = { sniff: () => 'parts', resolve: () => answer };
    const kinds = [
      { sniff: fail },
      { sniff: () => null, resolve: fail },
      { sniff: () => true, resolve: () => undefined },
      winner, { sniff: fail, resolve: fail },
    ];
    const hit = walkBraceKinds(kinds, {}, 'resolve', 'text', {});
    assert.equal(hit.kind, winner);
    assert.equal(hit.p, 'parts');
    assert.equal(hit.answer, answer);
  }
});

test('attempt defaults and explicit promotions keep the original node, environment and feedback', () => {
  const env = {}, node = {}, say = () => {};
  const kind = { attempt: true, sniff: (body, scope) => scope === env && body };
  const attempt = { promote: () => null };
  const walk = () => walkBraceKinds([kind], attempt, 'promote', 'x', env, node, say);
  assert.equal(walk().answer, null);
  kind.promote = (p, target, text, scope, speak) => {
    assert.equal(target, node);
    assert.equal(scope, env);
    assert.equal(speak, say);
    return p + text;
  };
  assert.equal(walk().answer, 'xx');
  assert.equal(walkBraceKinds([kind], {}, 'resolve', 'x', env), null);
});
