import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  graphLayout, graphComponents, clampPositions, nearestDistances,
  relaxSeparation, GRAPH_TAP_MIN, tapRadius, placeGraphLabels, graphLabelTexts, openGraphLabel,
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

test('a label shortens only when its full wording has no slot', () => {
  const dot = { id: 'a', x: 50, y: 50, r: 4 };
  const used = widths => placeGraphLabels([{ ...dot, widths }], [], 100, 100).get('a');
  assert.equal(used([30, 20]).text, 0);
  assert.equal(used([100, 90, 20]).text, 2);
  assert.equal(used([100, 90]), null);
});

test('a busy dot gives up its full label when that is what lets its neighbour have one', () => {
  // 30 tall, so only the slots level with the dots exist.
  const hub = { id: 'hub', x: 30, y: 15, r: 8, widths: [90, 40] }, leaf = { id: 'leaf', x: 150, y: 15, r: 4, widths: [60, 35] };
  assert.equal(placeGraphLabels([hub], [], 200, 30).get('hub').text, 0, 'control: alone it keeps the full label');
  const out = placeGraphLabels([hub, leaf], [], 200, 30);
  assert.deepEqual(out.get('hub'), { anchor: 'start', x: 14, y: 0, text: 1 });
  assert.deepEqual(out.get('leaf'), { anchor: 'end', x: -10, y: 0, text: 1 });
});

test('shorter wordings still say which point they name', () => {
  const texts = graphLabelTexts(['The lighthouse', 'The drowned bell', 'Session one', 'Session two', 'x'.repeat(40)].map((title, id) => ({ id, title })));
  assert.deepEqual(texts.get(0), ['The lighthouse', 'The lig…']);
  assert.deepEqual(texts.get(1), ['The drowned bell', 'The drowned b…', 'The dro…']);
  assert.deepEqual(texts.get(2), ['Session one'], 'a cut both sessions share is not offered');
  assert.deepEqual(texts.get(4).map(t => t.length), [28, 20, 14, 8]);
});

test('an opened label shows the whole title inside the canvas', () => {
  const measure = s => s.length * 5, at = { anchor: 'start', x: 10, y: 0 };
  assert.deepEqual(openGraphLabel({ x: 20, y: 20, r: 4 }, at, 'alpha', measure, 100, 200), { ...at, lines: ['alpha'] });
  for (const [title, y] of [['alpha bravo charlie delta', 20], ['alpha bravo charlie delta', 180], ['z'.repeat(50), 20]]) {
    const o = { x: 90, y, r: 4 }, open = openGraphLabel(o, at, title, measure, 100, 200);
    assert.ok(open.lines.length > 1);
    assert.equal(open.lines.join('').replace(/ /g, ''), title.replace(/ /g, ''), 'no letter is lost');
    for (const line of open.lines) {
      const mid = o.x + open.x, half = measure(line) / 2;
      assert.ok(mid - half >= 8 && mid + half <= 92, `${line} stays on the canvas`);
    }
    const top = open.y - 7, bottom = open.y + (open.lines.length - 1) * 14 + 7;
    assert.ok(y === 20 ? top >= o.r : bottom <= -o.r, 'and clear of its own dot, on the roomier side');
  }
});

test('a web lies along the longer side of its canvas', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }));
  const model = { nodes, edges: nodes.slice(1).map((n, i) => ({ a: nodes[i].id, b: n.id })) };
  for (const [width, height] of [[240, 600], [600, 240]]) {
    const pts = [...graphLayout(model, { width, height, margin: 20 }).values()];
    const span = k => Math.max(...pts.map(p => p[k])) - Math.min(...pts.map(p => p[k]));
    assert.equal(span('y') > span('x'), height > width, `${width}x${height}`);
  }
});
