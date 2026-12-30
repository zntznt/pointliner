#!/usr/bin/env node
// Paired browser timings, never a wall-clock CI threshold. See guidance/performance.md.
// node tools/render-benchmark.mjs --baseline 76f6c5c --output /tmp/render-results.json
// Playwright is a development tool, not a shipped dependency. PLAYWRIGHT_CHROMIUM_PATH is optional.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import os from 'node:os';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

// This exact function runs in the browser and in the fixture tests. Use the app's real node
// factory so structural undo serializes the actual model. IDs must satisfy linkTokenRe:
// hyphenated benchmark IDs turn links into literal text and silently change the workload.
export function makeRenderFixture(count, makeNode, computed = false) {
  let seed = 123456789;
  const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const root = makeNode(''); root.id = 'benchroot'; root.children = [];
  const all = [root];
  if (computed) {
    const decl = makeNode('{strength := 10}'); decl.id = 'bench1';
    root.children.push(decl); all.push(decl);
  }
  while (all.length < count + 1) {
    const parent = all[Math.floor(rand() * all.length)];
    if (parent.children.length >= 6) continue;
    const i = all.length, node = makeNode('');
    node.id = 'bench' + i; node.type = 'ul'; node.children = []; node.collapsed = false;
    node.text = computed ? `Item ${i} rolls {2d6} at {strength} #project/sub${i % 7}` : `Point ${i} with some words to render`;
    if (!computed && i % 10 === 0) node.text += ' #project';
    if (!computed && i % 25 === 0) node.text += ` see [[#${all[Math.floor(rand() * all.length)].id}|ref]]`;
    parent.children.push(node); all.push(node);
  }
  return { root, all };
}

export async function runRenderBenchmark({ baseline = 'HEAD', sizes = [10000, 50000, 100000], samples = 7,
  editTrials = 4, computedSize = 5000, output = null, log = console.log } = {}) {
  assert(sizes.length && sizes.every(n => Number.isInteger(n) && n >= 10));
  assert(Number.isInteger(samples) && samples > 0 && Number.isInteger(editTrials) && editTrials > 0);
  assert(Number.isInteger(computedSize) && computedSize >= 10);
  const git = (...args) => execFileSync('git', ['-C', REPO, ...args], { encoding: 'utf8', maxBuffer: 30e6 });
  const sha = git('rev-parse', '--verify', `${baseline}^{commit}`).trim();
  const sources = { baseline: git('show', `${sha}:index.html`), candidate: readFileSync(join(REPO, 'index.html'), 'utf8') };
  const results = { date: new Date().toISOString(), baseline: sha,
    candidateSha256: createHash('sha256').update(sources.candidate).digest('hex'),
    machine: { cpu: os.cpus()[0].model, ramGiB: os.totalmem() / 2 ** 30, os: `${os.platform()} ${os.release()}` },
    method: { sizes, samples, warmups: 2, editTrials, computedSize, viewport: { width: 1280, height: 900 },
      note: 'Alternating build order each pass; fresh pages per size; document caches reset before render. Edit ends after two animation frames, not input-to-photon.' }, events: [] };
  const record = (stage, data) => { results.events.push({ stage, ...data }); log(JSON.stringify({ stage, ...data })); };
  const server = createServer((req, res) => {
    const key = req.url.split('/')[1];
    if (Object.hasOwn(sources, key) && req.url.endsWith('/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); res.end(sources[key]);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let browser;
  const timer = setTimeout(() => browser?.close(), 300000);
  const frames = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const order = pass => pass % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate'];
  async function boot(key) {
    const context = await browser.newContext({ viewport: results.method.viewport, serviceWorkers: 'block' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/${key}/index.html`);
    await page.evaluate(async () => { if (typeof opfsReconciled !== 'undefined') await opfsReconciled; });
    await page.evaluate(() => { if (_welcomeOpen) dismissWelcome(); _showingExamples = false; });
    await page.evaluate(`window.__renderFixture = (${makeRenderFixture.toString()});`);
    await frames(page);
    return { context, page, errors };
  }
  async function setup(page, n, computed = false) {
    const data = await page.evaluate(({ n, computed }) => {
      commitActiveEdit(); document.activeElement?.blur(); clearTimeout(autosaveTimer);
      const fixture = window.__renderFixture(n, mkNode, computed);
      zoomTo(null); root = fixture.root; undoStack = []; redoStack = [];
      buildIndex(root, null); resetDocCaches(); window.scrollTo(0, 0);
      if (computed) promoteLoadedShorthand(root, () => {});
      render(); clearTimeout(autosaveTimer);
      window.__renderTarget = flatRows[Math.floor(flatRows.length / 2)].node.id;
      let links = 0;
      for (const node of fixture.all) for (const m of node.text.matchAll(linkTokenRe())) {
        if (!nodeById(m[2])) throw Error('Broken benchmark link: ' + m[2]);
        links++;
      }
      return { points: fixture.all.length - 1, rows: flatRows.length, links };
    }, { n, computed });
    assert.equal(data.points, n); assert.equal(data.rows, n);
    assert.equal(data.links, computed ? 0 : Math.floor(n / 25));
    await frames(page); return data;
  }
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {});
    results.machine.browser = browser.version();
    for (const [n, computed] of [...sizes.map(n => [n, false]), [computedSize, true]]) {
      const tabs = {}, timings = { baseline: [], candidate: [] };
      for (const key of order(0)) { tabs[key] = await boot(key); record('fixture', { key, n, computed, ...await setup(tabs[key].page, n, computed) }); }
      for (let pass = 0; pass < samples + 2; pass++) for (const key of order(pass)) {
        const page = tabs[key].page;
        const data = await page.evaluate(() => {
          resetDocCaches(); const t = performance.now(); render(); const ms = performance.now() - t;
          clearTimeout(autosaveTimer);
          return { ms, rows: flatRows.length, mounted: document.querySelectorAll('.node[data-id]').length };
        });
        assert.equal(data.rows, n); assert(data.mounted > 0 && data.mounted <= n && data.mounted < 100);
        if (pass >= 2) timings[key].push(data);
        await frames(page);
      }
      for (const key of order(0)) { record('render', { key, n, computed, samples: timings[key] }); assert.deepEqual(tabs[key].errors, []); await tabs[key].context.close(); }
    }
    const n = Math.max(...sizes), tabs = {};
    for (const key of order(0)) tabs[key] = await boot(key);
    for (let trial = 0; trial < editTrials; trial++) for (const key of order(trial)) {
      const page = tabs[key].page; await setup(page, n);
      const data = await page.evaluate(async () => {
        const before = JSON.stringify(root), parent = parentOf(window.__renderTarget);
        const ix = parent.children.findIndex(n => n.id === window.__renderTarget), t = performance.now();
        insertSiblingAfter(window.__renderTarget);
        const sync = performance.now() - t, id = parent.children[ix + 1].id;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const throughTwoFrames = performance.now() - t, focused = document.activeElement?.dataset.id === id;
        commitActiveEdit(); document.activeElement?.blur(); undo();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const undoRestored = JSON.stringify(root) === before;
        redo(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const redoRestored = !!nodeById(id);
        commitActiveEdit(); document.activeElement?.blur(); clearTimeout(autosaveTimer);
        return { sync, throughTwoFrames, focused, undoRestored, redoRestored };
      });
      assert(data.focused && data.undoRestored && data.redoRestored);
      record('edit', { key, n, trial, ...data });
    }
    for (const key of order(0)) { assert.deepEqual(tabs[key].errors, []); await tabs[key].context.close(); }
    results.completedAt = new Date().toISOString();
    return results;
  } catch (e) { results.error = e.message; throw e; }
  finally {
    clearTimeout(timer); await browser?.close(); await new Promise(r => server.close(r));
    if (output) writeFileSync(output, JSON.stringify(results, null, 2) + '\n');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { baseline: { type: 'string', default: 'HEAD' },
    sizes: { type: 'string', default: '10000,50000,100000' }, samples: { type: 'string', default: '7' }, output: { type: 'string' } } });
  runRenderBenchmark({ baseline: values.baseline, sizes: values.sizes.split(',').map(Number),
    samples: Number(values.samples), output: values.output }).catch(e => { console.error(e); process.exitCode = 1; });
}
