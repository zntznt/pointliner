import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bulletMenuSections } from '../../src/core/bullet-menu.mjs';

const actions = Object.freeze([
  { sec: 'Danger', lean: true, prim: true },
  { sec: 'Navigate', lean: true, prim: true },
  { sec: 'Pills', prim: true },
  { sec: 'Base' },
  { sec: 'Navigate' },
  { sec: 'Pills' },
]);
const menu = opts => bulletMenuSections(actions, opts);

test('full bullet menu keeps row identity and order inside sections, base first and danger last', () => {
  const { sections, more } = menu({ full: true });
  assert.deepEqual(sections.map(([name]) => name), ['Base', 'Navigate', 'Pills', 'Danger']);
  assert.equal(sections[1][1][0], actions[1]);
  assert.equal(sections[1][1][1], actions[4]);
  assert.equal(more, false);
});

test('hover menus reveal only primary or lean rows and offer expansion only for hidden rows', () => {
  assert.deepEqual(menu({}).sections.flatMap(([, rows]) => rows), [actions[1], actions[2], actions[0]]);
  const lean = menu({ leanCollapsed: true });
  assert.deepEqual(lean.sections.flatMap(([, rows]) => rows), [actions[1], actions[0]]);
  assert.equal(lean.more, true);
  assert.equal(bulletMenuSections([actions[0]], {}).more, false);
});

test('pill scope takes precedence over both hover density and keyboard expansion', () => {
  for (const full of [true, false]) {
    assert.deepEqual(menu({ pillScope: 'token', full, leanCollapsed: !full }), {
      sections: [['Pills', [actions[2], actions[5]]]], more: false,
    });
  }
});
