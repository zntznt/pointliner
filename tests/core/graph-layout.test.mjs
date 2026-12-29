import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  graphLayout, graphComponents, clampPositions, nearestDistances,
  relaxSeparation, GRAPH_TAP_MIN, tapRadius, placeGraphLabels,
} from '../../src/core/graph-layout.mjs';

test('layout is repeatable across disconnected groups without editing the model', () => {
  const model = {
    nodes: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id })),
    edges: [{ a: 'a', b: 'b' }, { a: 'b', b: 'c' }, { a: 'd', b: 'missing' }],
  };
  const before = structuredClone(model);
  const opts = { width: 480, height: 240, margin: 20, iterations: 40 };
  assert.deepEqual(graphComponents(model).map(g => g.nodes.length), [3, 1, 1]);
  const positions = graphLayout(model, opts);
  assert.deepEqual(positions, graphLayout(model, opts));
  assert.deepEqual([...positions.keys()].sort(), ['a', 'b', 'c', 'd', 'e']);
  for (const { x, y } of positions.values()) {
    assert.ok(x >= 20 && x <= 460);
    assert.ok(y >= 20 && y <= 220);
  }
  assert.deepEqual(model, before);
});

test('empty and single-node layouts need no neighbour to set a hit radius', () => {
  assert.equal(graphLayout({ nodes: [], edges: [] }).size, 0);
  const solo = graphLayout({ nodes: [{ id: 'a' }], edges: [] });
  assert.deepEqual(solo.get('a'), { x: 400, y: 300 });
  assert.equal(nearestDistances(solo).get('a'), Infinity);
  assert.equal(tapRadius(4, Infinity), GRAPH_TAP_MIN / 2);
});

test('isolated components are centred in their own cells before separation', () => {
  const pair = { nodes: [{ id: 'a' }, { id: 'b' }], edges: [] };
  for (const [width, height, bx, by] of [[440, 240, 320, 120], [240, 440, 120, 320]]) {
    const pos = graphLayout(pair, { width, height, margin: 20 });
    assert.deepEqual(pos.get('a'), { x: 120, y: 120 });
    assert.deepEqual(pos.get('b'), { x: bx, y: by });
  }
});

test('fitting uses one scale and centres the shorter axis', () => {
  const pos = new Map([['a', { x: 1, y: 1 }], ['b', { x: 3, y: 2 }]]);
  assert.equal(clampPositions(pos, 120, 120, 10), pos);
  assert.deepEqual([...pos.values()], [{ x: 10, y: 35 }, { x: 110, y: 85 }]);
});

test('a zero span does not offset a horizontal or vertical line from the centre', () => {
  for (const [x, y] of [[2, 0], [0, 2], [0, 0]]) {
    const pos = new Map([['a', { x: 0, y: 0 }], ['b', { x, y }]]);
    clampPositions(pos, 201, 101, 10);
    for (const p of pos.values()) {
      if (!x) assert.equal(p.x, 100.5);
      if (!y) assert.equal(p.y, 50.5);
    }
  }
});

test('crowded targets use the real gap after separation and keep the visible dot', () => {
  const pos = new Map(['a', 'b'].map(id => [id, { x: 10, y: 10 }]));
  relaxSeparation(pos, GRAPH_TAP_MIN + 2, 20, 20, 2);
  const gap = nearestDistances(pos).get('a');
  assert.equal(gap, 16);
  assert.equal(tapRadius(4, gap), 7);
  assert.equal(tapRadius(9, gap), 9);
});

test('labels that cannot fit wait for hover rather than overflowing the canvas', () => {
  const dot = { id: 'a', x: 50, y: 50, r: 4, w: 100 };
  assert.equal(placeGraphLabels([dot], [], 100, 100).get('a'), null);
  assert.equal(placeGraphLabels([{ ...dot, w: 20 }], [], 100, 100).get('a').anchor, 'start');
});
