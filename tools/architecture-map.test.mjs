import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { analyze } from './architecture-map.mjs';
import { inlineScripts } from './check-undefined-names.mjs';

test('lexical references exclude shadowing, properties and initialization; callbacks retain their owner', () => {
  const g = analyze(`
    // ═ DOMAIN: Model ═
    let state = 1, other = 2;
    function read() { return change(state); }
    // ═ DOMAIN: UI ═
    function change(state) {
      const obj = { state };
      return () => { other += obj.state; return read(); };
    }
    register(() => change(0));
  `);
  assert.deepEqual(g.groups, [['change', 'read']]);
  assert.deepEqual(g.matrix, [[1,1],[2,1]]);
  assert.deepEqual(g.edges.filter(e => e.write), [{ from: 'change', domain: 1, to: 'other', write: true }]);
  assert.deepEqual(g.external['@top:1'], ['register']);
  assert.equal(g.startup.length, 1);
});

test('a missing boundary or syntax error cannot produce a green report', () => {
  assert.throws(() => analyze('const a = 1;'), /Missing DOMAIN/);
  assert.throws(() => analyze('const a = 1;\n// ═ DOMAIN: Late ═'), /Unclassified/);
  assert.throws(() => analyze('// ═ DOMAIN: Broken ═\nfunction ('));
});

test('manifest JS parts are complete strict-script units and match the shipped script in order', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const scripts = inlineScripts(read('index.html'));
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].module, false);
  const { code } = scripts[0];
  const graph = analyze(code);
  const js = JSON.parse(read('src/manifest.json')).filter(path => path.endsWith('.js'));
  assert.equal(js.length, graph.domains.length + 1);
  assert.equal(new Set(graph.domains).size, graph.domains.length);
  const parts = js.map(path => read('src/' + path));
  assert.equal(parts[0].trim(), "'use strict';");
  for (const [i, part] of parts.entries()) {
    new Script("'use strict';\n" + part, { filename: js[i] });
    if (i) assert.ok(part.trimStart().startsWith('// ═') && part.includes('DOMAIN: ' + graph.domains[i - 1]), js[i]);
  }
  // The opening tag's line ending belongs to the shell.
  assert.ok(code === '\n' + parts.join(''), 'all application JavaScript comes from the declared parts');
});
