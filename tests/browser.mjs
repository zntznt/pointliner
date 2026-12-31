// Browser smoke — the layer the source pins explicitly cannot prove (#1427).
//
// `tests/test.mjs` proves DOM wiring by source PRESENCE (fnBody/between/windowAfter). That is a
// strong guard and it is not behavior: #1021 shipped a dead keyboard handler that passed its pin,
// because a handler on an unfocusable element is present and inert. Everything below drives the real
// `index.html` in a real browser and asserts on what MOVED — where focus went, what the point holds
// afterwards, whether a pill is still a pill.
//
// Deliberately small and deliberately not a feature sweep. Each check is one defect CLASS this repo
// has actually shipped, so a regression in any of them is the kind that reaches a user:
//   1. boot            a page error at load takes everything with it
//   2. the atom        type {2d6} -> a live pill (IA-2, the 30-second promise)
//   3. click re-rolls  the P1 sign-off, and the point survives the gesture
//   4. keyboard door   Shift+F10 lands focus INSIDE the menu -- the #1021 class exactly
//   5. dismissal       Escape puts the caret back in the point, not on <body>
//   6. pills survive   a `/` command applied to a point carrying a pill keeps the pill (#1396)
//
// RUNNING. `node --test tests/browser.mjs`. Playwright is NOT a committed dependency (see
// .gitignore: this is a no-build single-file repo), so CI installs it for the job and a developer
// without it gets a clean skip rather than a failure. Set PLAYWRIGHT_CHROMIUM_PATH to point at an
// already-installed browser binary; otherwise Playwright resolves its own. Locally,
// `node tools/browser-shards.mjs` runs the same checks as parallel shards on one shared Chromium.
//
// THE SKIP IS THE DANGEROUS PART, so it is fenced. A gate that skips is a gate that passed while
// proving nothing (#1133) -- and this whole file exists because presence is not proof. CI runs the
// install step, so an absent module THERE means the gate quietly stopped running rather than that
// it is unavailable. `POINTLINER_REQUIRE_BROWSER=1`, set by the browser-smoke job, turns every
// skip into a failure; a launch error is never a skip in either environment, because a developer
// who has playwright and a broken browser wants to hear about it.

import { test as nodeTest, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { parseShard, inShard } from '../tools/browser-shards.mjs';
import { suiteModules } from './suite-modules.mjs';
import { registerStandaloneSaveTests } from './browser/standalone-save.mjs';
import { registerDialogLifecycleTests } from './browser/dialog-lifecycle.mjs';
import { registerBuilderRoutingTests } from './browser/builder-routing.mjs';
import { registerEditBoundaryTests } from './browser/edit-boundaries.mjs';
import { registerSelectionTests } from './browser/selection.mjs';
import { registerClickWithPointsPickedTests } from './browser/click-with-points-picked.mjs';
import { registerFileBindingTests } from './browser/file-binding.mjs';
import { registerDocumentUpdateTests } from './browser/document-updates.mjs';
import { registerTableViewTests } from './browser/table-view.mjs';
import { registerAutosaveSchedulingTests } from './browser/autosave-scheduling.mjs';
import { registerFolderDeleteTests } from './browser/folder-delete.mjs';
import { registerFolderCreationTests } from './browser/folder-creation.mjs';
import { registerFolderConflictsTests } from './browser/folder-conflicts.mjs';
import { registerFolderReopenTests } from './browser/folder-reopen.mjs';
import { registerFolderReconnectTests } from './browser/folder-reconnect.mjs';
import { registerStorageHandoffTests } from './browser/storage-handoff.mjs';
import { registerRecoveryRevisionTests } from './browser/recovery-revisions.mjs';
import { registerConnectExistingTests } from './browser/connect-existing.mjs';
import { registerCaptureTests } from './browser/capture.mjs';
import { registerJournalFilesTests } from './browser/journal-files.mjs';
import { registerDocumentSwapTests } from './browser/document-swap.mjs';
import { registerStorageFailuresTests } from './browser/storage-failures.mjs';

// #1735: tools/browser-shards.mjs runs this file as N shards against one shared Chromium. A shard
// registers only its own checks, counted in definition order; with no shard set, every check runs.
const SHARD = parseShard(process.env.POINTLINER_BROWSER_SHARD);
if (process.env.POINTLINER_BROWSER_SHARD && !SHARD)
  throw new Error(`POINTLINER_BROWSER_SHARD must look like 2/3, got ${process.env.POINTLINER_BROWSER_SHARD}`);
let checkNo = 0;
const test = (...args) => { if (inShard(checkNo++, SHARD)) nodeTest(...args); };

const browserModules = suiteModules('browser', test);

const APP = 'file://' + join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html');

let chromium = null, launchErr = null;
try { ({ chromium } = await import('playwright')); }
catch (e) { launchErr = 'playwright is not installed (npm i -D playwright). Skipping browser smoke.'; }

let browser = null, page = null, pageErrors = [];

// Registrars run before launch. Read the browser and the current page's errors only inside a test.
function newTestContext(options) {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  return browser.newContext(options);
}
function getPageErrors() { return pageErrors; }

before(async () => {
  if (!chromium) return;
  const opts = process.env.PLAYWRIGHT_CHROMIUM_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {};
  try {
    browser = process.env.POINTLINER_BROWSER_WS
      ? await chromium.connect(process.env.POINTLINER_BROWSER_WS) : await chromium.launch(opts);
  }
  catch (e) { launchErr = 'could not launch chromium: ' + String(e).split('\n')[0]; }
  // #1895: every context, and so every page (browser.newPage makes its own), carries the quiet
  // tracker that settle() reads.
  if (browser) {
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...a) => { const c = await newContext(...a); await c.addInitScript(QUIET_TRACKER); return c; };
  }
});

// #1895: a fixed sleep was both the floor of this suite (891 of them, about 330 s) and its
// flake source, because under load any fixed number is eventually too short. settle() waits on the
// app's own queued work instead: no short timer and no animation frame pending, seen across two
// frames, and no finite CSS transition or animation running. The tracker counts setTimeout callbacks
// of at most QUIET_MS and rAF callbacks.
// shortcut: timers longer than QUIET_MS (the 800 ms autosave debounce, toasts, the 500 ms tooltip
// delay) are not waited on; a check that needs one waits on its own predicate.
const QUIET_MS = 450;
const QUIET_TRACKER = `(() => {
  if (window.__plBusy) return;
  const timers = new Set(), frames = new Set();
  const sT = window.setTimeout, cT = window.clearTimeout, rAF = window.requestAnimationFrame, cAF = window.cancelAnimationFrame;
  window.setTimeout = function (fn, ms, ...a) {
    if (typeof fn !== 'function' || (+ms || 0) > ${QUIET_MS}) return sT.call(window, fn, ms, ...a);
    const id = sT.call(window, function () { timers.delete(id); return fn.apply(this, arguments); }, ms, ...a);
    timers.add(id); return id;
  };
  window.clearTimeout = function (id) { timers.delete(id); return cT.call(window, id); };
  window.requestAnimationFrame = function (fn) {
    const id = rAF.call(window, t => { frames.delete(id); return fn(t); });
    frames.add(id); return id;
  };
  window.cancelAnimationFrame = function (id) { frames.delete(id); return cAF.call(window, id); };
  window.__plRaf = rAF;
  window.__plBusy = () => timers.size + frames.size;
})();`;

// Resolve once the page has nothing short queued across two frames. Throws (via waitFn) rather than
// falling back to a sleep, so a page without the tracker or a never-quiet page is a red check.
async function settle(pg, timeout = 10000) {
  await waitFn(pg, () => {
    if (!window.__plBusy) throw new Error('settle(): this page has no quiet tracker');
    // A CSS transition or animation still running (a panel sliding in) counts as busy; an endless
    // one (a spinner) never ends, so it cannot.
    const moving = () => document.getAnimations().some(a => a.playState === 'running'
      && a.effect?.getComputedTiming().endTime !== Infinity);
    return new Promise(r => __plRaf(() => __plRaf(() => r(__plBusy() === 0 && !moving()))));
  }, null, timeout);
}
after(async () => { if (browser) await browser.close(); });
// #1735: every page and context a check opened closes when the check ends, passed or failed. 26
// checks never closed theirs and a failing one leaks whatever it held, so a full run kept ~27 live
// renderers and 6.8 GB, all still running their timers, and several runs at once ran the box out of
// memory. browser.newPage() makes a context too, so this reaches every page.
afterEach(async () => { if (browser) await Promise.all(browser.contexts().map(c => c.close())); });

// One fresh page per check: a shared page would let an earlier failure cascade, and these are
// cheap. Every page records its own page errors, which check 1 asserts and the rest inherit.
async function fresh(url = APP) {
  // Never a skip: `skip:` is evaluated when the test is DEFINED, so a launch failure inside
  // before() cannot reach it. Failing here is also the behaviour we want -- playwright resolved
  // and the browser did not start, which is a broken gate rather than an absent one.
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  page = await browser.newPage();
  pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error') pageErrors.push('console: ' + m.text()); });
  await page.goto(url);
  await page.waitForSelector('#outline', { timeout: 10000 });
  await dismissWelcomeByKey(page);
  // On desktop dismissWelcome also focuses the first point.
  await waitFn(page, () => document.activeElement.matches('.node-content'), null, 10000);
  return page;
}

// Boot is settled once the OPFS reconcile has released autosave and the Welcome chooser's rAF has
// put focus on its card: Escape is handled on that overlay, so pressing it any earlier is lost.
// #1895: every page that boots through the Welcome waits on this, never on a fixed 800 ms.
async function dismissWelcomeByKey(pg) {
  await waitFn(pg, () => _opfsReconciled && _welcomeOpen
    && document.getElementById('io-card').contains(document.activeElement), null, 10000);
  await pg.keyboard.press('Escape');          // dismiss the first-run welcome
  await waitFn(pg, () => !_welcomeOpen, null, 10000);
  await settle(pg);
}

// #1516: a PHONE page — 390x844, hasTouch, isMobile. The touch bars (#edit-bar, #quick-bar) are the
// only place some doors exist, and a desktop page never renders them, which is how a door verified
// "on desktop" shipped dead on the surface it was built for. Its own context, so the desktop checks
// above are untouched.
let touchCtx = null;
async function touchPage() {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  touchCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  const pg = await touchCtx.newPage();
  pageErrors = [];
  pg.on('pageerror', e => pageErrors.push(String(e).split('\n')[0]));
  pg.on('console', m => { if (m.type() === 'error') pageErrors.push('console: ' + m.text()); });
  await pg.goto(APP);
  await pg.waitForSelector('#outline', { timeout: 10000 });
  await dismissWelcomeByKey(pg);   // #1895: was a fixed 800 ms, then Escape
  return pg;
}

// A blank document with the caret in its one point — the state every check below starts from.
async function blankWithCaret(pg) {
  await pg.evaluate(() => { root.children = [mkNode('')]; buildIndex(root); markDirty(); render(); });
  await settle(pg);
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id);
    enterEdit(c, n); c.focus();
  });
  await settle(pg);
}

const REQUIRE_BROWSER = !!process.env.POINTLINER_REQUIRE_BROWSER;
const skip = () => (REQUIRE_BROWSER ? false : (launchErr || false));

test('lazy render context: a real plain outline skips unused document preparation', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    commitActiveEdit(); document.activeElement?.blur();
    root = mkRoot();
    root.children = Array.from({ length: 2000 }, (_, i) => {
      const n = mkNode('Point ' + i + ' with plain words'); n.id = 'plain' + i; return n;
    });
    root.children[1].text = 'Read [[#plain0|a fixed caption]]';
    buildIndex(root, null); resetDocCaches(); zoomRoot.home();
    const calls = { varMapAt: 0, renderPosVarMaps: 0, collectRules: 0, knownStates: 0 };
    const originals = {};
    for (const name of Object.keys(calls)) {
      originals[name] = window[name];
      window[name] = function (...args) { calls[name]++; return originals[name].apply(this, args); };
    }
    try {
      render();
      return { calls, rows: flatRows.length, mounted: document.querySelectorAll('.node-content[data-id]').length,
        caption: document.querySelector('.node-link')?.textContent };
    } finally {
      for (const name of Object.keys(calls)) window[name] = originals[name];
      clearTimeout(autosaveTimer);
    }
  });
  assert.deepEqual(r.calls, { varMapAt: 0, renderPosVarMaps: 0, collectRules: 0, knownStates: 0 });
  assert.equal(r.rows, 2000);
  assert.ok(r.mounted > 0 && r.mounted < 100, 'the real outline still paints a virtual window');
  assert.equal(r.caption, 'a fixed caption');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('lazy render context: calculations, mirrors and task states follow changes without scope leaks', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.setViewportSize({ width: 1280, height: 1100 });
  const r = await pg.evaluate(() => {
    commitActiveEdit(); document.activeElement?.blur(); root = mkRoot(); root.docId = 'doca';
    const add = (id, text) => { const n = mkNode(text); n.id = id; root.children.push(n); return n; };
    add('decl', '{v := 10}');
    add('early', 'First {= v + 2}');
    add('plain', 'Ordinary text between calculations');
    add('shadow', '{v := 20}');
    add('late', 'Second {= v + 5}');
    add('inline', '{v} {v := 30} {v}');
    add('mirror', 'Mirror [[#early|]]');
    add('inlinemirror', '[[#inline|]]');
    add('seq', '{seq Flow: DOING | SHIPPED}');
    add('task', '#DOING [#A] Work');
    const rule = add('rule', '[[grammar:gr]]');
    rule.grammar = [{ key: 'gr', def: 'weapon: sword', origin: 'weapon', result: 'sword' }];
    const raw = add('raw', 'placeholder');
    add('plain2', 'Ordinary text clears the grammar snapshot');
    add('rawmirror', 'Mirror [[#raw|]]');
    add('foreign', 'Foreign [[docb#fm|]]');
    add('qualified', 'Self [[doca#early|]]');
    add('afterforeign', 'Local again {= v + 1}');
    buildIndex(root, null); resetDocCaches(); promoteLoadedShorthand(root);
    raw.text = 'Raw {weapon}'; // left authored, so mdInline exercises its diagnostics fallback
    const other = mkRoot(); other.docId = 'docb';
    const fv = mkNode('[[var:fv]]'); fv.vars = [{ key: 'fv', name: 'v', expr: '99' }];
    const fm = mkNode('Foreign {= v + 1}'); fm.id = 'fm'; other.children = [fv, fm];
    promoteLoadedShorthand(other);
    workspaceIndex = buildWorkspaceIndex([{ docId: 'doca', name: 'A.opml', root },
      { docId: 'docb', name: 'B.opml', root: other }]);
    resetDocCaches(); zoomRoot.home(); render();
    const take = () => {
      const row = id => document.querySelector('.node-content[data-id="' + id + '"]');
      const math = id => row(id).querySelector('.math-result').textContent;
      const vars = id => [...row(id).querySelectorAll('.var-val')].map(e => e.textContent);
      return { early: math('early'), late: math('late'), mirror: math('mirror'),
        inline: vars('inline'), inlineMirror: vars('inlinemirror'), foreign: math('foreign'),
        qualified: math('qualified'), afterForeign: math('afterforeign'),
        state: row('task').querySelector('.todo-state')?.textContent,
        priority: row('task').querySelector('.todo-prio')?.textContent,
        rawInvalid: !!row('raw').querySelector('.brace-attempt'),
        mirrorInvalid: !!row('rawmirror').querySelector('.brace-attempt') };
    };
    const before = take();
    nodeById('decl').vars[0].expr = '11';
    rule.grammar[0].def = 'blade: axe';
    nodeById('seq').seq[0].states[0] = 'BUILD'; nodeById('task').text = '#BUILD [#B] Work';
    markDirty(); render(); const after = take(); clearTimeout(autosaveTimer);
    return { before, after };
  });
  assert.deepEqual(r.before, { early: '12', late: '25', mirror: '12', inline: ['20', '30', '30'],
    inlineMirror: ['20', '30', '30'], foreign: '100', qualified: '12', afterForeign: '31',
    state: 'DOING', priority: 'A', rawInvalid: false, mirrorInvalid: false });
  assert.deepEqual(r.after, { ...r.before, early: '13', mirror: '13', qualified: '13',
    state: 'BUILD', priority: 'B', rawInvalid: true, mirrorInvalid: true });
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('undoing or redoing any change lands on the point that changed, in its text only if it was open for the change', { skip: skip() }, async () => {
  const pg = await fresh();
  const start = () => pg.evaluate(() => { closeIo(); clearSelection(); document.activeElement?.blur(); if (zoomRoot.id) zoomTo(null); pointSelection.clear(); const kid = mkNode('Kid'), two = mkNode('Two');
    two.children = [kid]; root.children = [mkNode('One'), two, mkNode('Three'), mkNode('Four')]; buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); });
  const at = () => pg.evaluate(() => { const c = document.querySelector('.node-cursor'), t = id => id && nodeById(id).text; return [t(pointEdit.id), c && t(c.dataset.id), root.children.map(n => n.text).join()]; });
  for (const key of ['Control+d', 'Control+Shift+Backspace', 'Alt+ArrowUp', 'Tab', 'Enter']) for (const typing of key === 'Tab' || key === 'Enter' || key === 'Alt+ArrowUp' ? [true] : [true, false]) {
    await start(); await settle(pg);
    await pg.evaluate(typing => { const n = root.children[2]; if (typing) focusNodeAtOffset(n.id, 5); else moveRowCursor(n.id); }, typing);
    await pg.keyboard.press(key); await settle(pg);
    const changed = await pg.evaluate(() => snapshot().pieces.length + '|' + root.children.map(n => n.text + n.children.length).join());
    await pg.keyboard.press('Control+z'); await settle(pg);
    const text = typing && key !== 'Control+Shift+Backspace';   // Delete closes the point first, so it comes back as a row
    assert.deepEqual(await at(), [text ? 'Three' : null, text ? null : 'Three', 'One,Two,Three,Four'], `${key}, ${typing ? 'typing' : 'on the row'}: undo`);
    await pg.keyboard.press('Control+y'); await settle(pg);
    assert.equal(await pg.evaluate(() => snapshot().pieces.length + '|' + root.children.map(n => n.text + n.children.length).join()), changed, `${key}: redo`);
    const [into, row] = await at(); assert.ok(into != null || row != null, `${key}: redo leaves a place too`);
  }
  // A step in which no point changed leaves the row you are on.
  await start(); await pg.evaluate(() => { moveRowCursor(root.children[1].id); pushUndo(); }); await pg.keyboard.press('Control+z'); await settle(pg);
  assert.deepEqual((await at()).slice(0, 2), [null, 'Two'], 'nothing changed: the row stays');
  // The mouse does the work far from the row cursor: undo shows what changed, stays there, and opens nothing to type into.
  await pg.evaluate(() => { closeIo(); clearSelection(); document.activeElement?.blur(); root.children = Array.from({ length: 120 }, (_, i) => mkNode('Row ' + i)); buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); }); await settle(pg);
  await pg.locator('.node-content').first().click(); await pg.keyboard.press('Escape'); await pg.evaluate(() => scrollTo(0, 2200)); await settle(pg);
  const far = await pg.evaluate(() => { const row = [...document.querySelectorAll('.node[data-id]')].find(e => e.getBoundingClientRect().top > 300); showBulletPopup(row.dataset.id, row.querySelector('.bullet')); return nodeById(row.dataset.id).text; });
  await pg.locator('#bpop .cmd-item', { hasText: 'Delete' }).first().click(); await settle(pg); const y = await pg.evaluate(() => scrollY);
  await pg.keyboard.press('Control+z'); await settle(pg); await pg.keyboard.type('OOPS'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [pointEdit.id, nodeById(document.querySelector('.node-cursor').dataset.id).text, root.children.some(n => /OOPS/.test(n.text)), root.children.length]), [null, far, false, 120]);
  assert.ok(Math.abs(await pg.evaluate(() => scrollY) - y) < 60, 'the page stays where it was');
  // What keeps its own place keeps it: a selection, and a strip's field.
  await start(); await pg.evaluate(() => { const [a, b] = [root.children[2].id, root.children[3].id]; pointSelection.cursorTo(b); pointSelection.toggle(b); pointSelection.toggle(a); updateSelVisuals(); });
  await pg.keyboard.press('Tab'); await pg.keyboard.press('Control+z'); await settle(pg); assert.equal(await pg.evaluate(() => pointSelection.size), 2);
  await start(); await pg.evaluate(() => { moveRowCursor(root.children[1].id); pushUndo(); root.children[0].text = 'x'; markDirty(); render(); openCaptureDialog(); }); await waitFn(pg, () => document.activeElement.id === 'cap-input');
  await pg.keyboard.press('Control+z'); await settle(pg); assert.deepEqual(await pg.evaluate(() => [document.activeElement.id, root.children[0].text]), ['cap-input', 'One']);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
// A cell edit is a text step, and focusNode never opens a table: undo changed the number and left you nowhere.
test('undoing or redoing a table cell edit shows the row of the table, and the arrows carry on from it', { skip: skip() }, async () => {
  const pg = await fresh();
  // [row painted, point open, what holds focus, the number in the cell]
  const at = () => pg.evaluate(() => { const c = document.querySelector('.node-cursor'); return [c ? nodeById(c.dataset.id).text.split(' ')[0] : null, pointEdit.id, document.activeElement.id, /Rope\s*\|\s*(\d+)/.exec(root.children[1].text)?.[1]]; });
  const edit = async () => {
    await pg.evaluate(() => { closeIo(); clearSelection(); document.activeElement?.blur(); const t = mkNode('| Item | Cost |\n| --- | --- |\n| Rope | 10 |'); t.type = 'base';
      root.children = [mkNode('Before'), t, mkNode('After'), mkNode('Last')]; buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); });
    await settle(pg);
    await pg.evaluate(() => document.querySelector('.mt-cell[data-r="1"][data-c="1"]').focus()); await settle(pg);
    await pg.keyboard.press('Control+a'); await pg.keyboard.type('99'); await settle(pg);
    await pg.evaluate(() => document.activeElement.blur()); await settle(pg);
    assert.deepEqual([await pg.evaluate(() => undoStack.length), (await at())[3]], [1, '99'], 'precondition: the cell edit is one step');
  };
  for (const from of ['another row', 'nowhere']) {
    await edit();
    if (from === 'another row') { await pg.evaluate(() => { moveRowCursor(root.children[3].id); }); await settle(pg); }
    await pg.keyboard.press('Control+z'); await settle(pg);
    assert.deepEqual(await at(), ['|', null, 'vlist', '10'], `from ${from}: undo shows the table`);
    await pg.keyboard.press('ArrowDown'); await settle(pg);
    assert.equal((await at())[0], 'After', `from ${from}: the arrows carry on from the table`);
    await pg.keyboard.press('Control+y'); await settle(pg);
    assert.deepEqual(await at(), ['|', null, 'vlist', '99'], `from ${from}: redo shows it too`);
  }
  // What keeps its own place keeps it: a selection, and the field of a strip.
  await edit(); await pg.evaluate(() => { const [a, b] = [root.children[2].id, root.children[3].id]; pointSelection.cursorTo(b); pointSelection.toggle(b); pointSelection.toggle(a); updateSelVisuals(); });
  await pg.keyboard.press('Control+z'); await settle(pg);
  assert.deepEqual([await pg.evaluate(() => pointSelection.size), (await at())[3]], [2, '10'], 'the selection stays');
  await edit(); await pg.evaluate(() => { openCaptureDialog(); }); await waitFn(pg, () => document.activeElement.id === 'cap-input');
  await pg.keyboard.press('Control+z'); await settle(pg);
  assert.deepEqual((await at()).slice(2), ['cap-input', '10'], 'the field keeps the keyboard');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
// Closing the open point on the way back turned its {a|b} into a pill, which counted as a new edit and ended the redo branch.
test('undo all the way back and redo brings back every step, with a pill still in its braces', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { commitActiveEdit(); const n = mkNode('Say {a|b} now'); promoteInlineShorthand(n); root.children = [mkNode('One'), n, mkNode('Last')]; buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); });
  await settle(pg);
  // As it would be saved: a point open for typing spells its pill out.
  const text = () => pg.evaluate(() => { const said = n => foldedTextForSave(n).replace(/\[\[grammar:\w+\]\]|\{a\|b\}/g, '<pill>') + '[' + n.children.map(said) + ']'; return root.children.map(said).join(); });
  await pg.evaluate(() => { focusNodeAtOffset(root.children[1].id, 3); });
  for (const key of ['Control+d', 'Alt+ArrowDown', 'Alt+ArrowUp', 'Tab', 'Control+d']) { await pg.keyboard.press(key); await settle(pg); }
  await pg.keyboard.press('Escape'); await settle(pg);
  const end = await text(), steps = await pg.evaluate(() => undoStack.length); assert.ok(steps >= 4, 'precondition: ' + steps + ' steps');
  for (let i = 0; i < steps; i++) await pg.keyboard.press('Control+z');
  assert.deepEqual([await pg.evaluate(() => [undoStack.length, redoStack.length]), await text()], [[0, steps], 'One[],Say <pill> now[],Last[]']);
  for (let i = 0; i < steps; i++) await pg.keyboard.press('Control+y');
  assert.deepEqual([await pg.evaluate(() => [undoStack.length, redoStack.length]), await text()], [[steps, 0], end]);
  // Open and untouched, with braces that are not a pill yet: undoing a step made elsewhere must not close it as an edit.
  await pg.evaluate(() => { commitActiveEdit(); document.activeElement?.blur(); root.children = [mkNode('Say {a|b} now'), mkNode('Two'), mkNode('Last')]; buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); moveNode(root.children[2].id, -1, false); focusNodeAtOffset(root.children[0].id, 3); });
  await settle(pg);
  const now = () => pg.evaluate(() => [root.children.map(n => n.text).join(), undoStack.length, redoStack.length]);
  assert.deepEqual([await now(), await pg.evaluate(() => 'editing' in document.activeElement.dataset)], [['Say {a|b} now,Last,Two', 1, 0], true], 'precondition: one step, and the point is open in its braces');
  await pg.keyboard.press('Control+z'); await settle(pg); assert.deepEqual(await now(), ['Say {a|b} now,Two,Last', 0, 1], 'undone, and the step can be redone');
  await pg.keyboard.press('Control+y'); await settle(pg); assert.deepEqual(await now(), ['Say {a|b} now,Last,Two', 1, 0]);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
async function pillPage() {
  const pg = await fresh();
  const start = t => pg.evaluate(t => { commitActiveEdit(); document.activeElement?.blur(); const n = mkNode(t); promoteInlineShorthand(n); root.children = [n, mkNode('Last')]; buildIndex(root, null); undoStack.length = redoStack.length = 0; removedPills.clear(); markDirty(); render(); focusNodeAtOffset(n.id, 99); }, t);
  const keys = async (...ks) => { for (const k of ks) { await pg.keyboard.press(k); await settle(pg); } };
  // Every pill in the text, by what it holds, here and after a save and a reload.
  const pills = () => pg.evaluate(() => { const all = r => { const o = []; (function w(n) { for (const c of n.children) { for (const [, k, key] of foldedTextForSave(c).matchAll(/\[\[(dice|grammar|math):(\w+)\]\]/g)) { const p = c[k].find(x => x.key === key); o.push(p ? p.expr || p.def : 'LOST'); } w(c); } })(r); return o; };
    const back = fromOpml(withFoldedActive(() => toOpml(root))); return [all(root), all(back.root || back)]; });   // folded, as every save is
  const edit = (i, expr) => pg.evaluate(([i, expr]) => { const n = root.children[i]; Object.assign(n.dice[0], { expr, total: 112, parts: [] }); markDirty(); repaintAfterRoll(n); }, [i, expr]);   // what the dice editor does on Save
  const open = (i, at = 99) => pg.evaluate(([i, at]) => focusNodeAtOffset(root.children[i].id, at), [i, at]);
  return { pg, start, keys, pills, edit, open, done: async () => { assert.deepEqual(pageErrors, []); await pg.close(); } };
}
test('undoing a split never loses a pill', { skip: skip() }, async () => {
  const { pg, start, keys, pills, done } = await pillPage();
  await start('See {x|y} now'); await settle(pg); const first = (await pills())[0][0];
  await pg.keyboard.type(' {a|b}'); await settle(pg);
  await pg.evaluate(() => setCaretByOffset(document.activeElement, 4)); await pg.keyboard.press('Enter'); await settle(pg);   // nothing between the two: a wait puts the caret back at the end
  assert.deepEqual(await pg.evaluate(() => [root.children.length, root.children[0].text.trim()]), [3, 'See'], 'precondition: the point was split before its first pill');
  for (let i = 0; i < 3; i++) { await keys('Control+z'); const [here, saved] = await pills(); assert.ok(here.includes(first) && !here.includes('LOST') && !saved.includes('LOST'), `undo ${i + 1}: ${JSON.stringify([here, saved])}`); await keys('Escape'); }
  await done();
});
// A pill typed just before Enter or Backspace is made as the point closes. That is a step under the split or join, never on top.
test('a split or join right after typing a pill is undone and redone whole, with the same roll', { skip: skip() }, async () => {
  const { pg, start, keys, pills, open, done } = await pillPage();
  const rows = () => pg.evaluate(() => root.children.map(n => foldedTextForSave(n).replace(/\[\[dice:(\w+)\]\]/g, (_, key) => { const r = n.dice.find(x => x.key === key); return r ? `<${r.total}>` : '<LOST>'; }).trim()));
  const at = async (offset, key) => { await pg.evaluate(o => setCaretByOffset(document.activeElement, o), offset); await pg.keyboard.press(key); await settle(pg); };
  const typingIn = () => pg.evaluate(() => root.children.findIndex(n => n.id === document.activeElement?.dataset.id && 'editing' in document.activeElement.dataset));
  const there = async (what, i, before, whole, after) => {
    assert.equal(await pg.evaluate(() => undoStack.length), 3, `${what}: precondition, the typing, its pill and the ${what}`);
    for (const leave of [[], ['Escape']]) {
      await keys('Control+z'); assert.deepEqual(await rows(), whole, `${what}: the first undo puts it back whole`);
      if (!leave.length) assert.equal(await typingIn(), i, `${what}: and you are typing where you were`);
      await keys(...leave, 'Control+z', 'Control+z'); assert.deepEqual(await rows(), before, `${what}: then the pill and the typing go`);
      await keys(...leave, 'Control+y', 'Control+y'); assert.deepEqual(await rows(), whole, `${what}: redo brings the same roll back`);
      await keys(...leave, 'Control+y'); assert.deepEqual(await rows(), after, `${what}: and then the ${what}, nothing twice`);
      const [here, saved] = await pills(); assert.deepEqual([here, saved.length], [['2d6'], 1]);
    }
  };
  await start('See now it'); await settle(pg); await pg.keyboard.type(' {2d6}'); await settle(pg); await at(4, 'Enter');
  const split = await rows(); assert.equal(split[0], 'See'); assert.match(split[1], /^now it <\d+>$/, 'precondition: split, and the pill went along');
  await there('split', 0, ['See now it', 'Last'], [`See ${split[1]}`, 'Last'], split);
  await start('Top'); await settle(pg); await open(1); await settle(pg); await pg.keyboard.type(' {2d6}'); await settle(pg); await at(0, 'Backspace');
  const joined = await rows(); assert.equal(joined.length, 1); const [low] = joined[0].match(/Last <\d+>$/) || []; assert.ok(low, 'precondition: joined, with the pill');
  await there('join', 1, ['Top', 'Last'], ['Top', low], joined);
  // A repeating to-do typed to a done state of another length: the line is cut where the caret stood.
  await pg.evaluate(() => { commitActiveEdit(); const n = mkNode('#IDEA alpha beta'), s = mkNode('{seq Flow: IDEA DRAFT | PUBLISHED}'); promoteInlineShorthand(s); root.children = [n, s]; buildIndex(root, null); n.type = 'todo'; setDateProp(n, 'due', formatEpochDays(dueDateToday())); setProp(n, 'repeat', 'every 3 days'); undoStack.length = redoStack.length = 0; markDirty(); render(); focusNodeAtOffset(n.id, 99); }); await settle(pg);
  await pg.evaluate(() => { const el = document.activeElement; el.textContent = '#PUBLISHED alpha beta'; setCaretByOffset(el, 17); }); await pg.keyboard.press('Enter'); await settle(pg);
  const cut = (await rows()).slice(0, 2).map(t => t.split(' ').slice(1).join(' ')); assert.deepEqual(cut, ['alpha', 'beta'], 'cut at the caret');
  await keys('Control+z'); assert.equal((await rows())[0].endsWith(' alpha beta'), true, 'and undone whole');
  await done();
});
// The move was recorded before the point closed, so the pill became a step on top of it and the first undo seemed to do nothing.
test('one undo takes back a move made right after typing a pill, and the pill keeps its roll', { skip: skip() }, async () => {
  const pg = await fresh();
  const shape = () => pg.evaluate(() => { const say = n => foldedTextForSave(n).replace(/\[\[dice:(\w+)\]\]/g, (_, k) => `<${n.dice.find(d => d.key === k)?.total ?? 'LOST'}>`).trim() + (n.children.length ? `[${n.children.map(say)}]` : ''); return root.children.map(say).join(); });
  const press = async k => { await pg.keyboard.press(k); await settle(pg); };
  for (const [key, moved] of [['Tab', 'Top[one[Roll #],two]'], ['Shift+Tab', 'Top[one,two],Roll #'], ['Alt+ArrowUp', 'Top[Roll #,one,two]'], ['Alt+ArrowDown', 'Top[one,two,Roll #]'], ['Enter', 'Top[one,Roll #,,two]'], ['Control+d', 'Top[one,Roll #,Roll #,two]']]) {
    await pg.evaluate(() => { commitActiveEdit(); document.activeElement?.blur(); const p = mkNode('Top'); p.children = [mkNode('one'), mkNode('Roll'), mkNode('two')]; root.children = [p]; buildIndex(root, null); undoStack.length = redoStack.length = 0; removedPills.clear(); markDirty(); render(); focusNodeAtOffset(p.children[1].id, 99); });
    await settle(pg); await pg.keyboard.type(' {2d6}'); await settle(pg); await press(key);
    const roll = /<(\d+)>/.exec(await shape())?.[0], is = async (want, why) => assert.equal(await shape(), want.replaceAll('#', roll), `${key}: ${why}`);
    assert.ok(roll, `${key}: precondition, the pill was made`); await is(moved, 'precondition, it did its work');
    await press('Control+z'); await is('Top[one,Roll #,two]', 'one undo takes it back');
    assert.equal(await pg.evaluate(() => root.children[0].children[1].id === document.activeElement?.dataset.id), true, `${key}: and you are typing where you were`);
    await press('Control+y'); await is(moved, 'one redo does it again, with the same roll');
    await press('Control+z'); await press('Control+z'); await is('Top[one,Roll,two]', 'the next undo takes back the typing');
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
// Enter and Tab saved the typing first, so closing the point took it for a to-do that was done already and its date never moved.
test('a repeating to-do marked done while typing rolls on after Enter, Tab or a move as after a click away', { skip: skip() }, async () => {
  const pg = await fresh();
  const at = () => pg.evaluate(() => { let n; (function w(p) { for (const c of p.children) { if (/Water/.test(c.text)) n = c; w(c); } })(root); return [foldedTextForSave(n), todoDoneFromText(n.text), n.props.find(p => p.key === 'due').val]; });
  const [today, next] = await pg.evaluate(() => [0, 3].map(d => formatEpochDays(dueDateToday() + d)));
  for (const how of ['the state key', 'typing']) for (const key of ['clicking away', 'Enter', 'Tab', 'Shift+Tab', 'Alt+ArrowUp']) {
    await pg.evaluate(() => { commitActiveEdit(); document.activeElement?.blur(); const p = mkNode('Top'), n = mkNode('#TODO Water plants'); n.type = 'todo'; p.children = [mkNode('one'), n]; root.children = [p]; buildIndex(root, null); setDateProp(n, 'due', formatEpochDays(dueDateToday())); setProp(n, 'repeat', 'every 3 days'); undoStack.length = redoStack.length = 0; markDirty(); render(); focusNodeAtOffset(n.id, 99); });
    await settle(pg);
    if (how === 'typing') await pg.evaluate(() => { const el = document.activeElement; el.textContent = '#DONE Water plants'; setCaretByOffset(el, 99); });
    else for (let i = 0; i < 8 && !await pg.evaluate(() => /^#DONE/.test(document.activeElement.innerText)); i++) await pg.keyboard.press('Control+Shift+s');
    assert.match(await pg.evaluate(() => document.activeElement.innerText), /^#DONE Water plants/, `${how}: precondition, marked done and still open`);
    if (key === 'clicking away') await pg.evaluate(() => document.activeElement.blur()); else await pg.keyboard.press(key);
    await settle(pg);
    assert.deepEqual(await at(), ['#TODO Water plants', false, next], `${how}, then ${key}: open again on its next date`);
    if (key !== 'clicking away') { await pg.keyboard.press('Control+z'); await settle(pg); assert.deepEqual(await at(), ['#TODO Water plants', false, next], `${how}, then ${key}: undoing the move leaves the date`); }
    await pg.keyboard.press('Control+z'); await settle(pg);
    assert.deepEqual(await at(), ['#TODO Water plants', false, today], `${how}, then ${key}: the next undo takes back the typing and the date`);
  }
  // Reopened in a state of another length: the caret stays by the word it was in front of.
  for (const [key, text, at, want] of [...['Tab', 'Shift+Tab', 'Alt+ArrowUp'].map(k => [k, '#PUBLISHED alpha beta', 17, '#IDEA alpha Xbeta']), ['Tab', '#PUBLISHED alpha {2d6} beta', 23, '#IDEA alpha {2d6} Xbeta'], ['Tab', '#PUBLISHED alpha', 2, 'X#IDEA alpha']]) {
    await pg.evaluate(() => { commitActiveEdit(); const p = mkNode('Top'), n = mkNode('#IDEA alpha beta'), s = mkNode('{seq Flow: IDEA DRAFT | PUBLISHED}'); promoteInlineShorthand(s); n.type = 'todo'; p.children = [mkNode('one'), n]; root.children = [p, s]; buildIndex(root, null); setDateProp(n, 'due', formatEpochDays(dueDateToday())); setProp(n, 'repeat', 'every 3 days'); markDirty(); render(); focusNodeAtOffset(n.id, 99); });
    await settle(pg); await pg.evaluate(([text, at]) => { const el = document.activeElement; el.textContent = text; setCaretByOffset(el, at); }, [text, at]);
    await pg.keyboard.press(key); await settle(pg); await pg.keyboard.type('X'); await settle(pg);
    assert.equal(await pg.evaluate(() => editableText(document.activeElement).trim()), want, `${key} from ${at} in ${text}: the caret stays by its word`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('a pill edited since is never put back as it was', { skip: skip() }, async () => {
  const { pg, start, keys, pills, edit, done } = await pillPage();
  // A pencil edit is no step of its own. Undone past and redone, the pill is as it was edited, not as it was typed.
  for (const more of ['', ' y']) {
    await start('Plain'); await settle(pg); await pg.keyboard.type(' {2d6}'); await keys('Control+z', 'Control+y', 'Escape');
    if (more) { await pg.evaluate(() => focusNodeAtOffset(root.children[0].id, 99)); await pg.keyboard.type(more); await keys('Escape'); }
    const steps = await pg.evaluate(() => undoStack.length); assert.ok(steps >= 2, `precondition: ${steps} steps`);
    for (const expr of ['3d8+100', '4d6+200']) {   // edited, undone past and redone, then the same again
      await edit(0, expr); await keys('Control+z', 'Control+y', 'Escape'); assert.deepEqual(await pills(), [[expr], [expr]], `one step back and forth${more}`);
      await keys(...Array(steps).fill('Control+z')); assert.deepEqual(await pills(), [[], []]);
      await keys(...Array(steps).fill('Control+y'), 'Escape'); assert.deepEqual(await pills(), [[expr], [expr]], `all the way back and forth${more}`);
    }
  }
  await done();
});
test('a copied pill is never taken for the original one, undone or joined', { skip: skip() }, async () => {
  const { pg, start, keys, pills, edit, open, done } = await pillPage();
  const both = [['2d6', '3d8+100'], ['2d6', '3d8+100']];
  for (const older of [false, true]) {   // a document from before copies got their own keys has two pills with one key
    const copied = async () => {
      await start('Hit {2d6}'); await settle(pg); await keys('Escape', 'Control+d', 'Escape');
      if (older) await pg.evaluate(() => { const [a, b] = root.children; b.dice[0].key = a.dice[0].key; b.text = a.text; markDirty(); render(); });
      assert.equal(await pg.evaluate(() => root.children[0].dice[0].key === root.children[1].dice[0].key), older, 'a copy has its own key');
      await edit(1, '3d8+100');
    };
    const takeOut = async i => { await open(i); for (let j = 0; j < 5; j++) await pg.keyboard.press('Backspace'); await keys('Escape'); };
    const join = async () => { await open(1, 0); await keys('Backspace', 'Escape'); assert.equal(await pg.evaluate(() => root.children.length), 2, 'precondition: joined'); };
    const clear = async () => { await open(0); await keys('Control+a', 'Backspace', 'Escape'); assert.deepEqual(await pills(), [[], []], 'precondition: no pill left'); };
    await copied(); await takeOut(0); await takeOut(1); assert.deepEqual(await pills(), [[], []], 'precondition: both pills are gone');
    await keys('Control+z', 'Control+z', 'Escape'); assert.deepEqual(await pills(), both, `taken out of both, older=${older}`);
    await edit(0, '1d4'); assert.deepEqual((await pills())[0], ['1d4', '3d8+100'], 'changing one leaves the other');
    await copied(); await join(); assert.deepEqual(await pills(), both, `joined, older=${older}`);
    await clear(); await keys('Control+z', 'Escape'); assert.deepEqual(await pills(), both, `joined, cleared and undone, older=${older}`);
    await copied(); await takeOut(0); await join(); await clear();
    await keys('Control+z', 'Control+z', 'Control+z', 'Escape'); assert.deepEqual(await pills(), both, `the original's taken out first, older=${older}`);
  }
  await done();
});
test('lazy render context: Enter keeps focus and typing survives structural undo and redo', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    commitActiveEdit(); document.activeElement?.blur(); root = mkRoot();
    root.children = [mkNode('first'), mkNode('other')]; buildIndex(root, null);
    resetDocCaches(); undoStack = []; redoStack = []; render();
  });
  await pg.locator('.node-content[data-id]').first().click();
  await pg.keyboard.press('End');
  await pg.keyboard.press('Enter');
  await waitFn(pg, () => root.children.length === 3 && document.activeElement?.dataset.id === root.children[1].id);
  await pg.keyboard.type('new text');
  await pg.keyboard.press('Escape');
  const r = await pg.evaluate(async () => {
    commitActiveEdit(); document.activeElement?.blur();
    const text = () => root.children.map(n => n.text);
    const entered = text(); undo(); const noTyping = text(); undo(); const noInsert = text();
    redo(); redo();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    clearTimeout(autosaveTimer);
    return { entered, noTyping, noInsert, redone: text(), focused: document.activeElement?.dataset.id === root.children[1].id };
  });
  assert.deepEqual(r.entered, ['first', 'new text', 'other']);
  assert.deepEqual(r.noTyping, ['first', '', 'other']);
  assert.deepEqual(r.noInsert, ['first', 'other']);
  assert.deepEqual(r.redone, r.entered);
  assert.equal(r.focused, true);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1802: the structural moves were pinned or untested, never driven. Each one moves whole subtrees,
// so a regression here drops or misfiles a user's points. These drive the real gesture and read the
// tree afterwards: a bullet dragged by the mouse (alone and as a Ctrl-click selection), Backspace at
// the start of a point that has children, and Alt+Up/Down.
const shape = pg => pg.evaluate(() => (function walk(n) {
  return n.children.map(c => c.children.length ? { [c.text]: walk(c) } : c.text);
})(root));
async function threePoints(pg, kids = {}) {
  await pg.evaluate(k => {
    commitActiveEdit(); document.activeElement?.blur(); clearSelection(); root = mkRoot();
    root.children = ['A', 'B', 'C'].map(t => {
      const n = mkNode(t); n.id = 'p' + t; n.children = (k[t] || []).map(x => { const c = mkNode(x); c.id = 'k' + x; return c; });
      return n;
    });
    buildIndex(root, null); resetDocCaches(); undoStack = []; redoStack = []; render();
  }, kids);
}
const bulletOf = id => `.node[data-id="${id}"] > .node-row .bullet`;
const rowOf = id => `.node[data-id="${id}"] > .node-row`;

test('#1802 dragging a bullet reorders and nests the point, alone and as a selection, and undo reverses it', { skip: skip() }, async () => {
  const pg = await fresh();
  await threePoints(pg);
  const box = async id => pg.locator(rowOf(id)).boundingBox();
  // The drop zone is the row's own math: top 45% is "before", below it and right of the text is "child".
  const dropChild = async id => { const b = await box(id); return { x: b.width - 12, y: b.height * 0.8 }; };
  const dropBefore = { x: 40, y: 2 };

  await pg.dragAndDrop(bulletOf('pA'), rowOf('pC'), { targetPosition: await dropChild('pC') });
  assert.deepEqual(await shape(pg), ['B', { C: ['A'] }], 'A dropped as the child of C');
  await pg.dragAndDrop(bulletOf('pA'), rowOf('pB'), { targetPosition: dropBefore });
  assert.deepEqual(await shape(pg), ['A', 'B', 'C'], 'A dropped back before B, out of C');
  await pg.evaluate(() => undo());
  assert.deepEqual(await shape(pg), ['B', { C: ['A'] }], 'one undo reverses one drop');
  await pg.evaluate(() => undo());
  assert.deepEqual(await shape(pg), ['A', 'B', 'C']);

  // Multi: Ctrl-click two points, then drag one of them: both move, in document order.
  await pg.locator('.node-content[data-id="pB"]').click({ modifiers: ['Control'] });
  await pg.locator('.node-content[data-id="pA"]').click({ modifiers: ['Control'] });
  assert.deepEqual(await pg.evaluate(() => pointSelection.ids().sort()), ['pA', 'pB'], 'precondition: two points selected');
  await pg.dragAndDrop(bulletOf('pB'), rowOf('pC'), { targetPosition: await dropChild('pC') });
  assert.deepEqual(await shape(pg), [{ C: ['A', 'B'] }], 'the whole selection nests under C in document order');
  assert.equal(await pg.evaluate(() => pointSelection.size), 0, 'the drop clears the selection');
  await pg.evaluate(() => undo());
  assert.deepEqual(await shape(pg), ['A', 'B', 'C'], 'one undo reverses the multi drop');
  assert.deepEqual(pageErrors, []);
});

test('#1802 Backspace merges a point and its children up, and Alt+Up/Down move a point with its subtree', { skip: skip() }, async () => {
  const pg = await fresh();
  await threePoints(pg, { B: ['b1', 'b2'] });
  await pg.locator('.node-content[data-id="pB"]').click();
  await pg.keyboard.press('Home');
  await pg.keyboard.press('Backspace');
  await waitFn(pg, () => root.children.length === 2);
  assert.deepEqual(await shape(pg), [{ AB: ['b1', 'b2'] }, 'C'], 'B joins A and its children come with it');
  assert.deepEqual(await pg.evaluate(() => ({ id: document.activeElement?.dataset.id, off: getCaretOffset(document.activeElement) })),
    { id: 'pA', off: 1 }, 'the caret lands at the join');

  await pg.keyboard.press('Alt+ArrowDown');
  assert.deepEqual(await shape(pg), ['C', { AB: ['b1', 'b2'] }], 'Alt+Down moves the point and its children');
  assert.equal(await pg.evaluate(() => document.activeElement?.dataset.id), 'pA', 'focus follows the moved point');
  await pg.keyboard.press('Alt+ArrowDown');
  assert.equal(await pg.evaluate(() => document.getElementById('flash-hint')?.textContent), 'Already last under its parent',
    'a refused move says why');
  await pg.keyboard.press('Alt+ArrowUp');
  assert.deepEqual(await shape(pg), [{ AB: ['b1', 'b2'] }, 'C'], 'Alt+Up moves it back');
  await pg.evaluate(() => { commitActiveEdit(); undo(); undo(); undo(); });
  assert.deepEqual(await shape(pg), ['A', { B: ['b1', 'b2'] }, 'C'], 'undo restores the unmerged tree');
  assert.deepEqual(pageErrors, []);
});

// #1796, driven with real keys at the size the review measured: one whole-tree snapshot per Enter let
// a single entry fill the budget at 50k points, so 10 Ctrl+Z left 9 Enters in place, and the presses
// past the end said nothing.
test('#1796 at 50k points, Ctrl+Z walks back typing and ten Enters, then says there is nothing more', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    commitActiveEdit(); document.activeElement?.blur(); root = mkRoot();
    for (let i = 0; i < 50000; i++) root.children.push(mkNode('point ' + i));
    buildIndex(root, null); resetDocCaches(); undoStack = []; redoStack = []; render();
  });
  await pg.locator('.node-content[data-id]').first().click();
  await pg.keyboard.press('End');
  await pg.keyboard.type(' edited');
  for (let i = 0; i < 10; i++) await pg.keyboard.press('Enter');
  await waitFn(pg, () => root.children.length === 50010, null, 20000);
  for (let i = 0; i < 11; i++) await pg.keyboard.press('Control+z');
  const undone = await pg.evaluate(() => ({ count: root.children.length, first: root.children[0].text }));
  assert.deepEqual(undone, { count: 50000, first: 'point 0' }, 'every Enter and the typing are undone');
  await pg.keyboard.press('Control+z');
  await waitFn(pg, () => document.getElementById('a11y-live').textContent === 'Nothing more to undo');
  const hint = await pg.evaluate(() => document.getElementById('flash-hint')?.textContent);
  await pg.evaluate(() => clearTimeout(autosaveTimer));
  assert.equal(hint, 'Nothing more to undo', 'the press past the end is visible, not silent');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('render benchmark: the paired driver measures real rows and verifies structural recovery', { skip: skip() }, async () => {
  const { runRenderBenchmark } = await import('../tools/render-benchmark.mjs');
  const result = await runRenderBenchmark({ sizes: [200], samples: 2, editTrials: 1, computedSize: 50, log: () => {} });
  assert.equal(typeof result.completedAt, 'string');
  assert.equal(result.error, undefined);
  const renders = result.events.filter(e => e.stage === 'render');
  assert.equal(renders.length, 4);
  for (const r of renders) {
    assert.equal(r.samples.length, 2);
    for (const sample of r.samples) { assert.equal(sample.rows, r.n); assert.ok(sample.ms >= 0); }
  }
  const edits = result.events.filter(e => e.stage === 'edit');
  assert.equal(edits.length, 2);
  for (const e of edits) assert.deepEqual([e.focused, e.undoRestored, e.redoRestored], [true, true, true]);
});

test('boot: the app loads and renders an outline with no page errors', { skip: skip() }, async () => {
  const pg = await fresh();
  const state = await pg.evaluate(() => ({
    rows: document.querySelectorAll('.node-content').length,
    hasRoot: typeof root === 'object' && Array.isArray(root.children),
  }));
  assert.ok(state.hasRoot, 'the document model exists after boot');
  assert.ok(state.rows > 0, 'at least one point is rendered');
  assert.deepEqual(pageErrors, [], 'boot must be free of page errors');
  await pg.close();
});

test('the atom: typing {2d6} produces a live pill showing a number', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('Damage {2d6}', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const r = await pg.evaluate(() => {
    const n = root.children[0];
    const pill = document.querySelector('.dice-roll');
    return { text: n.text, records: (n.dice || []).length,
      pillPresent: !!pill, shown: pill ? pill.innerText.replace(/\s+/g, ' ').trim() : null };
  });
  assert.match(r.text, /\[\[dice:[a-z0-9]+\]\]/, 'the brace promoted to a folded token');
  assert.equal(r.records, 1, 'with exactly one sidecar record');
  assert.ok(r.pillPresent, 'and a rendered pill');
  assert.match(r.shown, /\d/, 'that shows a number: ' + r.shown);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1794: a pill's result is painted in the accent, so every accent preset the picker offers must
// read at 4.5:1 on the pill it sits in, in both themes. Seven light presets shipped at ~2.5:1. The
// unit guard measures the palette tokens; this measures what Chromium actually painted.
test('#1794 every accent preset paints pill results at 4.5:1 on their own pill, in both themes', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => showExamplesDoc());
  await settle(pg);
  const r = await pg.evaluate(() => {
    // the pills animate their background, so a just-flipped theme still reads the old tint: measure
    // the settled paint, not the first frame of the transition
    const still = document.createElement('style');
    still.textContent = '*{transition:none!important}';
    document.head.appendChild(still);
    // Chromium serializes color-mix() as oklab(); a 1px canvas turns any CSS colour into sRGB bytes
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = s => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data]; };
    const lum = c => c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const backdrop = el => { for (; el; el = el.parentElement) { const bg = rgba(getComputedStyle(el).backgroundColor);
      if (bg[3] === 255) return bg; } return [255, 255, 255]; };
    const KINDS = ['.math-result', '.dice-total', '.var-val'];
    const failures = [], seen = {};
    for (const theme of ['light', 'dark']) for (const p of ACCENT_PRESETS) {
      forcedTheme = theme; accentId = p.id; applyTheme();
      for (const sel of KINDS) for (const el of [...document.querySelectorAll('#outline ' + sel)].filter(e => e.offsetWidth)) {
        const cr = ratio(rgba(getComputedStyle(el).color), backdrop(el));
        seen[sel] = (seen[sel] || 0) + 1;
        if (cr < 4.5) failures.push(`${theme} ${p.id} ${sel} ${cr.toFixed(2)}:1`);
      }
    }
    return { failures: [...new Set(failures)], seen, presets: ACCENT_PRESETS.length };
  });
  assert.equal(r.presets, 9, 'the picker offers nine presets');
  // a guard that measured nothing must not pass (#1133): every result kind was on screen
  for (const sel of ['.math-result', '.dice-total', '.var-val'])
    assert.ok(r.seen[sel] > 0, `precondition: the examples document renders a ${sel}`);
  assert.deepEqual(r.failures, [], 'accent text below 4.5:1 on its pill');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1817: the expression echo inside a pill (`2d6`, `price * qty`) is muted ink on the pill's tint,
// which the token-level audit never measured. Measured where it paints, every preset, both themes.
test('#1817 the muted expression inside math, estimate and dice pills reads at 4.5:1 on its pill', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    showExamplesDoc();
    const bad = mkNode('[[math:bad]] [[est:bad]]');   // a recipe paints only where something is wrong
    bad.math = [{ key: 'bad', expr: 'nope + 1', result: '' }]; bad.est = [{ key: 'bad', expr: 'nope to 3', seed: 1 }];
    root.children.unshift(bad); buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
  const r = await pg.evaluate(() => {
    const still = document.createElement('style');
    still.textContent = '*{transition:none!important}';
    document.head.appendChild(still);
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = s => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data]; };
    const lum = c => c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const backdrop = el => { for (; el; el = el.parentElement) { const bg = rgba(getComputedStyle(el).backgroundColor);
      if (bg[3] === 255) return bg; } return [255, 255, 255]; };
    // a pill's own background is translucent-free (color-mix over --cbg), so it is the backdrop found
    const KINDS = ['.math-err .math-expr', '.est-err .est-expr', '.var-name'];
    const failures = [], seen = {};
    for (const theme of ['light', 'dark']) for (const p of ACCENT_PRESETS) {
      forcedTheme = theme; accentId = p.id; applyTheme();
      for (const sel of KINDS) for (const el of [...document.querySelectorAll('#outline ' + sel)].filter(e => e.offsetWidth)) {
        const cr = ratio(rgba(getComputedStyle(el).color), backdrop(el));
        seen[sel] = (seen[sel] || 0) + 1;
        if (cr < 4.5) failures.push(`${theme} ${p.id} ${sel} ${cr.toFixed(2)}:1`);
      }
    }
    return { failures: [...new Set(failures)], seen };
  });
  for (const sel of ['.math-err .math-expr', '.est-err .est-expr', '.var-name'])
    assert.ok(r.seen[sel] > 0, `precondition: the document paints a ${sel}`);
  assert.deepEqual(r.failures, [], 'muted expression ink below 4.5:1 on its pill');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// visual-spec §3, measured where it paints. A reserved pencil slot left 32px of blank on the right that
// opened the editor, centred digits sat up to 2.5px off the words beside them, and long pills ran past
// the text column.
async function pillDoc(pg) {
  await pg.evaluate(() => {
    const n = mkNode('Spent [[math:m]] on [[dice:d]] now'), n2 = mkNode('At [[var:v]] for [[est:e]] nights');
    n.math = [{ key: 'm', expr: 'sum(cost)', result: '390' }]; n.dice = [Object.assign(makeDiceRoll('2d6'), { key: 'd' })];
    n2.vars = [{ key: 'v', name: 'price', expr: '1200' }]; n2.est = [{ key: 'e', expr: '5 to 10', seed: 3 }];
    n.children = [mkNode('Train'), mkNode('Hotel')]; n.children.forEach((k, i) => { k.props = [{ key: 'cost', val: String(120 + i * 150) }]; });
    root.children = [mkNode('Plain words'), n, n2]; buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
}
test('pills sit on the text baseline, stay balanced, and hovering one moves nothing', { skip: skip() }, async () => {
  const pg = await fresh();
  await pillDoc(pg);
  const PILLS = '#outline :is(.math-roll,.dice-roll,.var-pill,.est-pill)';
  const m = await pg.evaluate(PILLS => {
    const base = el => { const p = document.createElement('span'); p.style.cssText = 'display:inline-block;width:0;height:0'; el.prepend(p); const y = p.getBoundingClientRect().bottom; p.remove(); return y; };
    const col = document.querySelector('#outline .node-content').getBoundingClientRect().right;
    return [...document.querySelectorAll(PILLS)].map(p => {
      const line = document.createElement('span'); p.before(line); const text = base(line); line.remove();
      const box = p.getBoundingClientRect();
      const kids = [...p.children].filter(k => k.offsetWidth && getComputedStyle(k).position !== 'absolute').map(k => k.getBoundingClientRect());
      return { cls: p.className, base: Math.abs(base(p.querySelector('.math-result,.dice-total,.var-val,.est-summary')) - text),
        slack: Math.abs((Math.min(...kids.map(k => k.left)) - box.left) - (box.right - Math.max(...kids.map(k => k.right)))), past: box.right - col,
        tall: box.height, recipe: [...p.querySelectorAll('.math-expr,.dice-formula,.est-expr')].some(k => k.offsetWidth) };
    });
  }, PILLS);
  assert.equal(m.length, 4, 'four families measured');
  for (const p of m) {
    assert.ok(p.base < 0.5, `${p.cls}: value ${p.base}px off the text baseline`);
    assert.ok(p.slack < 1.5, `${p.cls}: ${p.slack}px lopsided`);
    assert.ok(p.past <= 0.5, `${p.cls}: ${p.past}px past the text column`);
    assert.ok(p.tall < 27, `${p.cls}: ${p.tall}px tall`);
    assert.equal(p.recipe, false, `${p.cls}: the recipe is off a healthy pill`);
  }
  const prose = await pg.evaluate(() => {
    root.children.forEach(n => { n.type = 'para'; }); markDirty(); render();
    return [...document.querySelectorAll('#outline :is(.math-roll,.dice-roll,.var-pill,.est-pill)')].map(p => ({
      icon: [...p.querySelectorAll('[class$="-ico"]')].some(i => i.getClientRects().length), border: getComputedStyle(p).borderTopColor }));
  });
  assert.deepEqual(prose, Array(4).fill({ icon: false, border: 'rgba(0, 0, 0, 0)' }), 'a paragraph drops the icon and the capsule for every family');
  await pillDoc(pg);
  const place = () => pg.evaluate(() => { const r = document.createRange(); r.selectNodeContents([...document.querySelectorAll('#outline .node-content')][1]); const b = r.getBoundingClientRect(); return [b.width, b.height, document.documentElement.scrollWidth]; });
  const rest = await place();
  await pg.hover('#outline .dice-roll .dice-total');
  await waitFn(pg, () => getComputedStyle(document.querySelector('#outline .dice-edit')).opacity === '1');
  assert.deepEqual((await place()).slice(1), rest.slice(1), 'the pencil shows without moving a line');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('saved searches, folder hits and errors use the search panel without losing the remove target', { skip: skip() }, async () => {
  for (const width of [320, 390, 1280, 1366]) {
    const pg = width < 500 ? await touchPage() : await fresh();
    await pg.setViewportSize({ width, height: 760 });
    await pg.evaluate(width => {
      setVerbosity([320, 1280].includes(width) ? 'lean' : 'standard');
      root.docId = 'live';
      root.savedSearches = ['#trip', 'deadline ' + 'long-project-name-'.repeat(7)];
      const other = mkRoot(); other.docId = 'other';
      other.children = [mkNode('Budget' + 'proposal'.repeat(12))];
      docLocation.resume({ name: 'ws' });
      workspaceIndex = buildWorkspaceIndex([{ docId: 'other', name: 'Conference planning.opml', root: other }]);
      render(); renderSavedSearches();
    }, width);
    for (const [query, section] of [['Budget', '#sh-workspace-list'], ['is:completelyinvalidfilter', '#sh-invalid']]) {
      await pg.fill('#search-box', query);
      await pg.waitForSelector(section);
      await settle(pg);
      const sizes = await pg.evaluate(section => {
        const panel = document.querySelector('#search-hint'), style = getComputedStyle(panel);
        const available = panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return { available, extra: panel.scrollWidth - panel.clientWidth,
          widths: [section, '#sh-saved-list'].map(sel => document.querySelector(sel).offsetWidth) };
      }, section);
      assert.equal(sizes.extra, 0, width + ': no sideways scrolling');
      for (const w of sizes.widths) assert.ok(w >= sizes.available - 2, width + ': ' + JSON.stringify(sizes));
    }
    const remove = pg.locator('#sh-saved-list .sh-chip-x').last();
    if (width < 500) await remove.tap({ timeout: 3000 });
    else await remove.click({ timeout: 3000 });
    assert.deepEqual(await pg.evaluate(() => root.savedSearches), ['#trip']);
    assert.deepEqual(pageErrors, []);
    await pg.context().close();
  }
});

test('Explain distinguishes cancelling values, missing numbers and saved folder rows', { skip: skip() }, async () => {
  const pg = await fresh();
  await pillDoc(pg);
  const inspect = async (expr, mode) => {
    await pg.evaluate(({ expr, mode }) => {
      closeIo();
      const n = root.children[1];
      root.docId = 'live';
      n.math[0].expr = expr;
      n.children.forEach((k, i) => {
        k.text = (i ? 'Refund' : 'Fare') + ' #trip';
        k.props[0].val = mode === 'bad' ? 'pending' : i ? '-5' : '5';
      });
      const other = mkRoot(), saved = mkNode('Lunch #trip');
      saved.props = [{ key: 'cost', val: '12' }];
      other.docId = 'saved'; other.children = [saved];
      workspaceIndex = mode === 'folder' ? buildWorkspaceIndex([{ docId: 'saved', name: 'Day.opml', root: other }]) : null;
      resetDocCaches(); markDirty(); render();
    }, { expr, mode });
    const pill = pg.locator('#outline .math-roll[data-key="m"]');
    const title = await pill.getAttribute('aria-label');
    await pill.locator('.math-explain').focus();
    await pg.keyboard.press('Enter');
    await pg.waitForSelector('#io-card .io-lede', { timeout: 2500 });
    return { title, body: await pg.textContent('#io-card') };
  };
  const expr = 'sum("#trip", cost, folder)';
  const zero = await inspect(expr);
  assert.match(zero.title, /This document only/);
  assert.match(zero.body, /= 0.*2 points counted.*Fare.*Refund/s);
  const saved = await inspect(expr, 'folder');
  assert.match(saved.title, /as saved/);
  assert.match(saved.body, /= 12.*Lunch.*Day\.opml .saved./s);
  assert.match((await inspect(expr, 'bad')).body, /No numeric values for cost.*2 points here are not counted/s);
  assert.match((await inspect('count("#absent", document)')).body, /= 0.*No points matched/s);
  assert.match((await inspect('sum("#trip", cost) + 9')).body, /Part of the formula: sum.*= 0/);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('the recipe behind a pill is reachable in every verbosity tier and from the dialogs', { skip: skip() }, async () => {
  const pg = await fresh();
  await pillDoc(pg);
  const tips = () => pg.evaluate(() => ['.math-roll', '.dice-roll', '.est-pill'].map(s => document.querySelector('#outline ' + s).title));
  const RECIPES = [/^sum\(cost\) = 390/, /^2d6: \d, \d = \d+/, /^5 to 10 ≈ /];
  for (const tier of ['guided', 'standard', 'lean']) {
    await pg.evaluate(t => { setVerbosity(t); render(); }, tier); await settle(pg);
    (await tips()).forEach((t, i) => assert.match(t, RECIPES[i], tier));
    assert.equal((await tips())[1].includes('Click to re-roll'), tier === 'guided', `${tier}: the teaching stays a Guided thing`);
  }
  await pg.evaluate(() => { const n = root.children[1]; editDice(n, 'd'); });
  assert.match(await pg.textContent('#io-card'), /Last roll: 2d6: \d, \d = \d+/, 'the dice dialog says what was rolled');
  await pg.evaluate(() => { closeIo(); editMath(root.children[1], 'm'); });
  await pg.click('#io-card .io-foot >> text=Explain');
  assert.match(await pg.textContent('#io-card'), /Explain this number[\s\S]*Train[\s\S]*120/, 'Explain opens from the dialog, so touch reaches it');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// visual-spec §4, measured. Opening an h1 shrank its row 19.5px and swapped its typeface, dots sat up to
// 14px off the line they mark, and heading margins the virtualiser cannot see made scrolling lurch.
async function everyPointType(pg) {
  await pg.evaluate(() => {
    const T = { h1: '# Field notes', h2: '## Second level', h3: '### Third level', h4: '#### Fourth level', h5: '##### Fifth level', h6: '###### Sixth level',
      body: 'Plain words', quote: '> A quoted line', todo: '- [ ] Open item', done: '- [x] Finished item', num: '1. A numbered point', state: '#TODO [#A] Write it', code: '```\nlet a = 1;\n```' };
    root.children = Object.values(T).map(t => mkNode(t)); root.children.forEach(rederiveFromText);
    window.__types = Object.fromEntries(root.children.map((n, i) => [n.id, Object.keys(T)[i]]));
    buildIndex(root, null); markDirty(); render(); document.activeElement?.blur();
  });
  await settle(pg);
}
async function markersHold(opts) {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const ctx = await browser.newContext(opts);
  const pg = await bootIn(ctx);
  await everyPointType(pg);
  const got = await pg.evaluate(() => {
    const firstLine = c => { const t = document.createTreeWalker(c, NodeFilter.SHOW_TEXT, { acceptNode: n => n.data.trim() ? 1 : 2 }).nextNode();
      const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 1); const b = r.getBoundingClientRect(); return (b.top + b.bottom) / 2; };
    return Object.entries(window.__types).map(([id, type]) => {
      const el = document.querySelector(`.node[data-id="${id}"]`), c = el.querySelector('.node-content'), d = el.querySelector('.bullet-dot').getBoundingClientRect();
      const h = el.getBoundingClientRect().height, y = firstLine(c), face = getComputedStyle(c.querySelector('.md-h,.md-bq') || c).fontFamily;
      enterEdit(c, nodeById(id));
      const r = { type, dot: Math.abs((d.top + d.bottom) / 2 - y), grew: Math.abs(el.getBoundingClientRect().height - h), moved: Math.abs(firstLine(c) - y), face: getComputedStyle(c).fontFamily === face };
      exitEdit(c, nodeById(id));
      return r;
    });
  });
  assert.equal(got.length, 13, 'every type measured');
  for (const g of got) {
    assert.ok(g.dot <= 1, `${g.type}: the dot is ${g.dot}px off its first line`);
    if (g.type === 'code') continue;   // its fences are text only the editor shows
    assert.ok(g.moved <= 0.5 && g.grew <= 0.5, `${g.type}: opening it moved the text ${g.moved}px and the row ${g.grew}px`);
    assert.ok(g.face, `${g.type}: the editor keeps the typeface`);
  }
  const boxes = await pg.evaluate(() => [...document.querySelectorAll('.md-task-check')].map(b => { const l = b.closest('.md-task').getBoundingClientRect(), r = b.getBoundingClientRect(); return Math.round((r.top + r.bottom - l.top - l.bottom) / 2); }));
  assert.equal(boxes[0], boxes[1], 'a ticked box sits where an empty one does');
  assert.deepEqual(pg.__errs, []);
  await ctx.close();
}
// The fences are two lines only the editor shows, and it wrapped the long lines the closed box scrolls: all below dropped.
test('opening a code block moves nothing below it, long lines included', { skip: skip() }, async () => {
  for (const [where, opts] of [['light', {}], ['dark', { colorScheme: 'dark' }], ['a phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
    const ctx = await browser.newContext(opts), pg = await bootIn(ctx);
    for (const [what, code] of [['one line', '```js\nlet a = 1;\n```'], ['three lines', '```\nlet a = 1;\n\nlet b = 2;\n```'], ['a long line', '```\nlet a = ' + '1 + '.repeat(80) + '1;\nlet b = 2;\n```'], ['not closed', '```js\nlet a = 1;\nlet b = 2;'], ['what /code makes', '```let a = 1;']]) {
      await pg.evaluate(code => { commitActiveEdit(); root.children = [mkNode('Before'), mkNode(code), mkNode('After')]; root.children.forEach(rederiveFromText); buildIndex(root, null); markDirty(); render(); document.activeElement?.blur(); }, code);
      await settle(pg);
      // [top of the first code line, middle of the dot, top of the next point]
      const at = () => pg.evaluate(() => { const [, n, after] = root.children, el = document.querySelector(`.node[data-id="${n.id}"]`), w = document.createTreeWalker(el.querySelector('.node-content'), NodeFilter.SHOW_TEXT); let t, i = -1; while (i < 0 && (t = w.nextNode())) i = t.data.indexOf('let a');
        const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); const d = el.querySelector('.bullet-dot').getBoundingClientRect(); return [r.getBoundingClientRect().top, (d.top + d.bottom) / 2, document.querySelector(`.node[data-id="${after.id}"]`).getBoundingClientRect().top]; });
      const shut = await at(); await pg.evaluate(() => focusNodeAtOffset(root.children[1].id, 8)); await settle(pg);
      assert.match(await pg.evaluate(() => document.activeElement.textContent), /^```/, 'precondition: open, with its fences');
      const open = await at();
      ['the code', 'the dot', 'the next point'].forEach((it, i) => assert.ok(Math.abs(open[i] - shut[i]) <= 1, `${where}, ${what}: opening moved ${it} ${open[i] - shut[i]}px`));
    }
    assert.deepEqual(pg.__errs, []);
    await ctx.close();
  }
});
// A flex or grid box makes every loose run of text beside a bold word, a pill or a search hit a column of its own.
test('every kind of line reads as one sentence, whatever is in it, and a search moves none of them', { skip: skip() }, async () => {
  for (const phone of [false, true]) {
    const pg = phone ? await touchPage() : await fresh();
    if (phone) await pg.setViewportSize({ width: 375, height: 700 });
    const r = await pg.evaluate(async () => {
      const said = 'Pay **the train** fare, `bring` cash {2d6} to [Ana](https://a.example) #trip about the train on https://example.com/' + 'long'.repeat(40);
      const kinds = ['', '- [ ] ', '- [x] ', 'TODO [#A] ', '> ', '1. ', '- ', '# ', '### ', '>! '].map(k => k + said).concat('- [ ] ' + said + '\n- [ ] and **one** more train');
      const list = mkNode('Trip'); list.children = kinds.map(t => { const n = mkNode(t); n.type = deriveTypeFromText(t) || n.type; n.checked = todoDoneFromText(t); promoteInlineShorthand(n); return n; });
      root.children = [list]; buildIndex(root, null); markDirty(); render(); document.activeElement?.blur();
      const frames = () => new Promise(f => requestAnimationFrame(() => requestAnimationFrame(f)));
      const row = n => document.querySelector(`.node-content[data-id="${n.id}"]`);
      const look = () => list.children.map(n => { const c = row(n), w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT), loose = []; let t;
        while ((t = w.nextNode())) { const p = t.parentElement; if (t.data.trim() && p.childNodes.length > 1 && /flex|grid/.test(getComputedStyle(p).display) && !p.closest('[data-key], .dice-roll')) loose.push(t.data.trim().slice(0, 20)); }
        const g = document.createRange(); g.selectNodeContents(c);
        return { line: n.text.slice(0, 12), loose: loose.join(' / '), spill: Math.max(0, Math.round(g.getBoundingClientRect().right - c.getBoundingClientRect().right)), h: Math.round(c.getBoundingClientRect().height) }; });
      await frames(); const plain = look();
      const s = document.getElementById('search-box'); s.value = 'train'; s.dispatchEvent(new Event('input', { bubbles: true }));
      for (let i = 0; i < 60 && list.children.some(n => !row(n)?.querySelector('mark')); i++) await frames();
      return { plain, hit: look(), marks: list.children.filter(n => row(n)?.querySelector('mark')).length };
    });
    assert.equal(r.marks, 11, 'precondition: the search marked every line');
    for (const [i, p] of r.plain.entries()) for (const x of [p, r.hit[i]]) assert.deepEqual([x.loose, x.spill <= 1, x.h], ['', true, p.h], `${phone ? 'phone' : 'desktop'} ${JSON.stringify(x)}`);
    assert.deepEqual(pageErrors, []);
    await pg.close();
  }
});
test('on a desktop a marker sits on its first line and opening a point moves nothing', { skip: skip() }, () =>
  markersHold({ viewport: { width: 1280, height: 1400 } }));
test('on a phone a marker sits on its first line and opening a point moves nothing', { skip: skip() }, () =>
  markersHold({ viewport: { width: 390, height: 1400 }, hasTouch: true, isMobile: true }));

test('scrolling past headings moves text exactly as far as the wheel', { skip: skip() }, async () => {
  const pg = await fresh();
  const steps = await pg.evaluate(async () => {
    root.children = Array.from({ length: 200 }, (_, i) => mkNode((i % 5 ? '' : '## ') + 'Point ' + i)); root.children.forEach(rederiveFromText);
    buildIndex(root, null); markDirty(); render();
    const paint = () => new Promise(r => __plRaf(() => __plRaf(r)));
    window.scrollTo(0, 400); await paint();
    const out = new Set();
    for (let i = 0; i < 60; i++) {
      const el = [...document.querySelectorAll('.node[data-id]')].find(e => e.getBoundingClientRect().top > 200), a = el.getBoundingClientRect().top;
      window.scrollBy(0, 40); await paint();
      out.add(Math.round((a - document.querySelector(`.node[data-id="${el.dataset.id}"]`).getBoundingClientRect().top) * 10) / 10);
    }
    return [...out];
  });
  assert.deepEqual(steps, [40]);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// visual-spec §5. Nine boxes of six sizes, two always lit; a search field each autosave pushed 41px;
// strips that ignored the text column; tooltips past the window edge.
test('the toolbar is one quiet row: equal buttons, tint only for what is on, and nothing pushes the search', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.setViewportSize({ width: 1000, height: 700 });
  await pg.evaluate(() => { root.children = [mkNode('# Title'), mkNode('Words')]; root.children.forEach(rederiveFromText); buildIndex(root, null); markDirty(); render(); });
  await settle(pg);
  const bar = await pg.evaluate(() => {
    const shown = [...document.querySelectorAll('#toolbar-row .tbtn-toggle')].filter(b => b.offsetWidth);
    const strip = document.getElementById('tbtn-cluster');
    return { sizes: [...new Set(shown.map(b => b.offsetWidth + 'x' + b.offsetHeight))], tinted: shown.filter(b => b.classList.contains('active')).map(b => b.id),
      gaps: shown.filter(b => b.classList.contains('tb-group')).map(b => b.id), hidden: strip.scrollWidth - strip.clientWidth, floating: getComputedStyle(document.getElementById('sc-toggle')).position };
  });
  assert.deepEqual(bar, { sizes: ['30x28'], tinted: [], gaps: ['btn-agenda', 'btn-done', 'sc-toggle'], hidden: 0, floating: 'static' }, 'all of it fits at 1000px, and nothing is lit at rest');
  await pg.click('#btn-done');
  assert.equal(await pg.evaluate(() => { const b = document.getElementById('btn-done'); return b.classList.contains('active') + ' ' + b.getAttribute('aria-pressed') + ' ' + b.title; }),
    'true false Done points are hidden. Click to show them.', 'the tint appears once it hides something');
  const at = [];
  for (const [k, t] of [['saving', 'Saving…'], ['saved', 'Saved just now'], ['saved', 'Saved 59 min ago'], ['saved', 'Saved 12 days ago'], ['unsaved', 'Unsaved changes']])
    at.push(await pg.evaluate(([k, t]) => { const e = document.getElementById('save-status'); e.dataset.kind = k; e.querySelector('.ss-text').textContent = t;
      const x = e.querySelector('.ss-text'); return [document.getElementById('search-wrap').getBoundingClientRect().left, x.scrollWidth <= x.clientWidth]; }, [k, t]));
  assert.equal(new Set(at.map(a => a[0])).size, 1, 'the search field stays put through every save state');
  assert.ok(at.every(a => a[1]), 'and every ordinary state fits its width');
  for (const id of ['btn-rolllog-tb', 'btn-notes']) {
    await pg.hover('#' + id);
    const r = await pg.evaluate(() => { const b = document.getElementById('tbtn-tooltip').getBoundingClientRect(); return [b.width, b.left, innerWidth - b.right]; });
    assert.ok(r[0] > 0 && r[1] >= 8 && r[2] >= 8, `${id}: its tooltip stays on screen (${r})`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('a toolbar button that does not fit is in the ⋯ menu by name, works from there, and gets focus back', { skip: skip() }, async () => {
  const pg = await fresh();
  const state = () => pg.evaluate(() => { const s = document.getElementById('tbtn-cluster'), vis = e => e.offsetWidth > 0;
    return { over: s.scrollWidth - s.clientWidth, more: vis(document.getElementById('btn-more')), folded: TOOLBAR_FEATURES.filter(f => document.getElementById(f.id).classList.contains('tb-folded')).map(f => f.name),
      lost: TOOLBAR_FEATURES.filter(f => f.id !== 'btn-chronicle' && !vis(document.getElementById(f.id)) && !document.getElementById(f.id).classList.contains('tb-folded')).map(f => f.name) }; });
  for (const w of [1280, 1000, 820, 700, 561, 560, 390, 320]) {
    await pg.setViewportSize({ width: w, height: 700 }); await settle(pg);
    const s = await state();
    assert.ok(s.over <= 1, `${w}: nothing is scrolled out of sight (${s.over}px)`);
    assert.deepEqual(s.lost, [], `${w}: every button is on the bar or in the menu`);
    assert.equal(s.more, s.folded.length > 0, `${w}: ⋯ shows exactly when something is behind it`);
    if (w >= 1000) assert.deepEqual(s.folded, [], `${w}: all of it fits`);
  }
  // Mid-edit, by mouse: the menu names what folded, the strip opens, and Escape gives the caret back.
  await pg.setViewportSize({ width: 390, height: 700 });
  await pg.evaluate(() => { root.children = [mkNode('Alpha beta')]; buildIndex(root, null); markDirty(); render(); }); await settle(pg);
  const { folded } = await state();
  assert.ok(folded.includes('Agenda') && folded.includes('Notes'), 'precondition: ' + folded);
  const rows = () => pg.evaluate(() => [...document.querySelectorAll('#mt-colpanel.on .mt-col-item')].map(e => e.innerText.replace(/\s+/g, ' ').trim()));
  await pg.click('#btn-more'); await settle(pg);
  assert.deepEqual((await rows()).map(r => r.replace(/ (shown|hidden|on)$/, '')), folded, 'the menu lists them by name, in order');
  await pg.click('#btn-more'); await settle(pg);
  assert.deepEqual(await rows(), [], 'a second press closes it');
  // By keyboard: a panel that opens from the menu hands focus back to ⋯, its own button being folded.
  await pg.focus('#btn-more'); await pg.keyboard.press('Enter'); await waitFn(pg, () => document.activeElement?.classList.contains('mt-col-item'));
  for (let i = folded.indexOf('Agenda'); i > 0; i--) await pg.keyboard.press('ArrowDown');
  await pg.keyboard.press('Enter');
  await waitFn(pg, () => agendaOpen && document.getElementById('agenda-strip').contains(document.activeElement));
  assert.equal(await pg.evaluate(() => document.getElementById('btn-more').classList.contains('active')), true, 'the tint says something behind it is open');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.equal(await pg.evaluate(() => document.activeElement.id), 'btn-more');
  assert.equal(await pg.evaluate(() => document.getElementById('btn-more').classList.contains('active')), false, 'and goes with it');
  // Journal, folded here by turning the others' order round, still returns to the edit it interrupted.
  await pg.evaluate(() => { const i = TOOLBAR_FEATURES.findIndex(f => f.id === 'btn-journal'); TOOLBAR_FEATURES.push(...TOOLBAR_FEATURES.splice(i, 1)); applyToolbarPrefs(); }); await settle(pg);
  await pg.click('.node-content'); await pg.keyboard.press('Home'); for (let i = 0; i < 5; i++) await pg.keyboard.press('ArrowRight');
  await pg.click('#btn-more'); await settle(pg);
  await pg.evaluate(() => { lastEdit.t -= 1000; });   // reading a menu outlasts the 400 ms a blurred edit stays fresh
  await pg.locator('#mt-colpanel .mt-col-item', { hasText: 'Journal' }).click();
  await waitFn(pg, () => document.getElementById('journal-strip').contains(document.activeElement));
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => { const e = document.querySelector('.node-content[data-editing]'); return e && [document.activeElement === e, getCaretOffset(e)]; }), [true, 5], 'the caret is back where it was');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('strips and breadcrumbs share the text column, and a toast clears the selection bar', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { const p = mkNode('Parent'); p.children = [mkNode('One'), mkNode('Two')]; root.children = [p]; buildIndex(root, null); markDirty(); render(); toggleCapture(); openAgenda(); });
  await settle(pg);
  const left = s => pg.evaluate(s => { const e = document.querySelector(s); return Math.round(e.getBoundingClientRect().left + parseFloat(getComputedStyle(e).paddingLeft)); }, s);
  const column = await left('#outline');
  for (const s of ['#capture-strip', '#agenda-strip']) assert.equal(await left(s), column, s);
  await pg.setViewportSize({ width: 500, height: 700 });   // no gap in the bar, so the path has its own row
  await pg.evaluate(() => zoomTo(root.children[0].id)); await settle(pg);
  assert.equal(await left('#breadcrumb-row .crumb'), await left('#outline'), 'the breadcrumb starts where its title does');
  await pg.evaluate(() => { pointSelection.toggle(root.children[0].children[0].id); updateSelVisuals(); updateNodeSelBar(); flashHint('A message'); }); await settle(pg);
  const gap = await pg.evaluate(() => document.getElementById('node-sel-bar').getBoundingClientRect().top - document.getElementById('flash-hint').getBoundingClientRect().bottom);
  assert.ok(gap >= 0, `the toast sits above the selection bar, not on it (${gap}px)`);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// Opening a point grew the bar by a whole row for "Home > ooo", most of it empty.
test('the breadcrumb never grows the bar: a long path folds its middle into a menu', { skip: skip() }, async () => {
  const pg = await fresh();
  const open = titles => pg.evaluate(ts => { root.children = []; let at = root; for (const t of ts) { const n = mkNode(t); at.children.push(n); at = n; }
    at.children = [mkNode('First')]; buildIndex(root, null); markDirty(); render(); zoomTo(at.id); }, titles);
  const look = async (w) => { if (w) await pg.setViewportSize({ width: w, height: 700 }); await settle(pg); return pg.evaluate(() => {
    const c = [...document.querySelectorAll('#breadcrumb-row .crumb')].filter(e => e.offsetWidth), at = e => e.getBoundingClientRect();
    return { bar: document.getElementById('toolbar').offsetHeight, search: at(document.getElementById('search-wrap')).left, steps: c.map(e => e.textContent),
      clear: !c.length || (at(c.at(-1)).right <= at(document.getElementById('search-wrap')).left && at(c[0]).left >= at(document.getElementById('save-status')).right && c.at(-1).offsetWidth >= 30),
      words: document.querySelector('#save-status .ss-text').offsetWidth > 0 }; }); };
  await pg.evaluate(() => { root.children = [mkNode('ooo')]; buildIndex(root, null); markDirty(); render(); });
  const home = await look(1330);
  const user = ['ooo', 'fgfkgk', 'kkkkvkkkkgkgk', 'kkkkk'];
  await open(user);
  const seated = await look();
  assert.deepEqual([seated.bar, seated.search, seated.steps, !!seated.clear], [home.bar, home.search, ['Home', ...user], true], 'four levels fit whole, and nothing else moves');
  await pg.evaluate(() => { document.querySelector('#save-status .ss-text').textContent = 'Saved a rather long time ago'; });
  assert.deepEqual((await look()).steps, seated.steps, 'autosave changing its words does not refold the path');
  assert.ok(await pg.evaluate(() => { const s = document.getElementById('save-status'), k = s.dataset.kind; s.dataset.kind = 'memory'; const w = s.querySelector('.ss-text').offsetWidth; s.dataset.kind = k; return w > 0; }), 'a warning keeps its words');
  await pg.click('#search-box'); await settle(pg);
  assert.deepEqual((await look()).steps, seated.steps, 'focused search respects the space left by the path');
  await pg.evaluate(() => document.activeElement.blur());

  const deep = ['Campaign', 'Act one', 'The road north', 'Chapter two', 'The bridge', 'A very long point title that goes on'];
  await open(deep);
  for (const w of [1330, 1200, 1000, 900, 700]) {
    const r = await look(w);
    assert.equal(r.bar, home.bar, `one line at ${w}px`);
    assert.ok(r.clear, `the path overlaps neither neighbour at ${w}px: ${r.steps}`);
    assert.ok(r.steps.includes('…') && r.steps.at(-1) === deep.at(-1), `folded, and still says where you are at ${w}px: ${r.steps}`);
  }
  // At 700px focused search covers the row. Its temporary left edge is not the breadcrumb's limit.
  const resting = await look(700);
  await pg.focus('#search-box');
  const focused = await look();
  assert.ok(focused.search < resting.search, 'search expanded over the path');
  assert.deepEqual([focused.bar, focused.steps], [home.bar, resting.steps], 'the overlay neither adds a row nor refolds the path');
  await pg.locator('#search-box').blur();
  assert.deepEqual(await look(), resting, 'closing search restores the same toolbar layout');
  assert.deepEqual((await look(1330)).steps.slice(0, 2), ['Home', '…'], 'and it unfolds again when the window widens');
  await pg.click('#crumb-more .crumb'); await settle(pg);
  const menu = await pg.evaluate(() => { const m = document.getElementById('mt-colpanel').getBoundingClientRect(), a = document.querySelector('#crumb-more .crumb').getBoundingClientRect();
    return { under: Math.abs(m.left - a.left) < 2 && m.top >= a.bottom, items: [...document.querySelectorAll('#mt-colpanel .mt-col-item-label')].map(e => e.textContent) }; });
  assert.ok(menu.under, 'the menu opens under the dots');
  assert.deepEqual(menu.items.slice(0, 2), ['Campaign', 'Act one'], 'and lists what is hidden, from the top');
  await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await pg.evaluate(() => displayTitle(nodeById(zoomRoot.id))), 'Act one', 'picking a step goes there');

  await open(deep);
  const phone = await look(390);
  assert.ok(phone.bar > home.bar && phone.bar - home.bar < 40, `a phone has no gap, so the path has a row, but never two (${phone.bar})`);
  await look(1330); await pg.click('#breadcrumb-row .crumb'); await settle(pg);
  assert.ok((await look()).words, 'back home the save status has its words again');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// Picking a starter with the mouse painted the 2px row cursor round its title, the loudest thing on a
// first screen. It is a keyboard cursor: a press hides it and the next key brings it back.
test('the row cursor paints for the keyboard, not for the mouse', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { root.children = [mkNode('One'), mkNode('Two')]; buildIndex(root, null); markDirty(); render(); });
  const ink = () => pg.evaluate(() => getComputedStyle(document.querySelector('.node-cursor>.node-row')).outlineColor);
  await pg.mouse.click(420, 22);   // bare toolbar: a press that opens nothing
  await pg.evaluate(() => moveRowCursor(root.children[0].id));   // where a mouse-picked starter leaves it
  assert.equal(await ink(), 'rgba(0, 0, 0, 0)', 'hidden after a mouse press');
  await pg.keyboard.press('ArrowDown'); await settle(pg);
  assert.notEqual(await ink(), 'rgba(0, 0, 0, 0)', 'painted once a key is used');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1820: in row mode focus sits on <body>, so the row cursor is the only focus indicator, and a
// selection is what a bulk delete hits. The cursor must clear 3:1 against the page, and under forced
// colors (Windows High Contrast) a selected row must still look different from an unselected one.
test('#1820 the row cursor clears 3:1 and a selection stays visible under forced colors', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('One'), mkNode('Two'), mkNode('Three'), mkNode('Four')];
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content[data-id]')[1];
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  const cursor = await pg.evaluate(() => {
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = s => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data]; };
    const lum = c => c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const out = [];
    for (const theme of ['light', 'dark']) for (const p of ACCENT_PRESETS) {
      forcedTheme = theme; accentId = p.id; applyTheme();
      const rows = document.querySelectorAll('.node-cursor>.node-row');
      if (rows.length !== 1) { out.push(`${theme} ${p.id}: ${rows.length} cursor rows`); continue; }
      const cs = getComputedStyle(rows[0]);
      const oc = rgba(cs.outlineColor);
      const cr = ratio(oc, rgba(getComputedStyle(document.body).backgroundColor));
      if (cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) < 2 || oc[3] !== 255 || cr < 3)
        out.push(`${theme} ${p.id}: ${cs.outlineStyle} ${cs.outlineWidth} alpha ${oc[3]} ${cr.toFixed(2)}:1`);
    }
    forcedTheme = 'light'; accentId = ACCENT_PRESETS[0].id; applyTheme();
    return out;
  });
  assert.deepEqual(cursor, [], 'the row cursor must be one solid 2px outline at 3:1 or better');

  await pg.emulateMedia({ forcedColors: 'active' });
  await pg.keyboard.press('Shift+ArrowDown'); await settle(pg);
  const fc = await pg.evaluate(() => {
    // compare what PAINTS: forced colors keeps a tint's alpha, so a 10% white over white is a
    // different string from transparent and the same pixel. Composite each row over the page.
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const paint = el => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = getComputedStyle(document.body).backgroundColor; cx.fillRect(0, 0, 1, 1);
      cx.fillStyle = getComputedStyle(el).backgroundColor; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data]; };
    const lum = c => c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const sel = [...document.querySelectorAll('.node-selected>.node-row')];
    const plain = [...document.querySelectorAll('.node:not(.node-selected)>.node-row')];
    return { forced: matchMedia('(forced-colors: active)').matches, nSel: sel.length, nPlain: plain.length,
      ratios: sel.flatMap(s => plain.map(p => ratio(paint(s), paint(p)))) };
  });
  assert.ok(fc.forced, 'precondition: forced colors is emulated');
  assert.equal(fc.nSel, 2, 'precondition: two points are selected');
  assert.ok(fc.nPlain > 0, 'precondition: some point is not selected');
  const worst = Math.min(...fc.ratios);
  assert.ok(worst >= 3, `under forced colors a selected row paints at ${worst.toFixed(2)}:1 against an unselected one`);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1819: seven focusable controls signalled focus by box-shadow or tint alone with outline:none, and
// forced colors drops both. Each must show a real outline there. Driven with real :focus-visible
// (a keyboard press first), since that is the state whose paint was missing.
test('#1819 focus stays visible under forced colors on the add-row door, starter gallery and their siblings', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.emulateMedia({ forcedColors: 'active' });
  const CLASSES = ['ghost-row', 'tpl-pick', 'rp-chip', 'mt-promote', 'web-img-blocked', 'pack-tpl-rm'];
  await pg.evaluate(cls => {
    const box = document.createElement('div'); box.id = 'fc-1819';
    for (const c of cls) { const b = document.createElement('button'); b.className = c; b.textContent = c; box.appendChild(b); }
    document.body.appendChild(box);
  }, CLASSES);
  await pg.keyboard.press('Shift');
  const r = await pg.evaluate(cls => {
    const out = { forced: matchMedia('(forced-colors: active)').matches, bad: [], visible: 0 };
    for (const c of cls) {
      const el = document.querySelector('#fc-1819 .' + c); el.focus();
      if (!el.matches(':focus-visible')) continue;
      out.visible++;
      const cs = getComputedStyle(el);
      if (cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) < 2) out.bad.push(`${c}: ${cs.outlineStyle} ${cs.outlineWidth}`);
    }
    return out;
  }, CLASSES);
  assert.ok(r.forced, 'precondition: forced colors is emulated');
  assert.equal(r.visible, CLASSES.length, 'precondition: every control matched :focus-visible');
  assert.deepEqual(r.bad, [], 'focus indicators that vanish under forced colors');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1821 #1827 #1828 #1829: four LOW accessibility findings from the 2026-12-09 review, each measured on
// the running page. The date picker's weekday row sat outside its grid (axe aria-required-parent); the app
// had no main landmark; four controls measured under the 24px floor on desktop; and the dialog help button
// scrolled smoothly under reduced motion because an explicit `behavior` overrides the CSS reduce rule.
test('#1821 #1827 #1828 #1829 picker rows, landmarks, desktop targets and reduced-motion scroll', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.setViewportSize({ width: 1280, height: 900 });
  // #1821: every row and column header in the Schedule dialog's picker lives inside its grid
  const cal = await pg.evaluate(() => {
    openDueDateDialog(root.children[0].id);
    const q = sel => [...document.querySelectorAll('#io-card ' + sel)];
    return { cells: q('.cal [role=gridcell]').length,
      orphans: q('.cal [role=row], .cal [role=columnheader]').filter(e => !e.closest('[role=grid]')).length };
  });
  assert.ok(cal.cells >= 28, `precondition: the Schedule dialog painted a picker (${cal.cells} day cells)`);
  assert.equal(cal.orphans, 0, 'no row or column header sits outside its grid');
  await pg.evaluate(() => closeIo());
  // #1828: exactly one main landmark, and it is the outline; the search box sits in the banner
  const land = await pg.evaluate(() => ({ mains: [...document.querySelectorAll('main,[role=main]')].map(e => e.id),
    banner: document.getElementById('search-box').closest('[role=banner]')?.id || null }));
  assert.deepEqual(land.mains, ['outline'], 'the outline is the one main landmark');
  assert.equal(land.banner, 'toolbar', 'the toolbar is the banner landmark holding search');
  // #1827: hit-testable height and width (elementFromPoint, the repo's measure: an ::after overlay
  // counts, a bare rect does not) of each control the review measured under 24px on desktop
  const hit = sel => pg.evaluate(s => [...document.querySelectorAll(s)].filter(e => e.offsetParent).map(e => {
    const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const own = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t)); };
    let h = 0, w = 0;
    for (let y = Math.floor(r.top) - 12; y <= r.bottom + 12; y++) if (own(cx, y + 0.5)) h++;
    for (let x = Math.floor(r.left) - 12; x <= r.right + 12; x++) if (own(x + 0.5, cy)) w++;
    return { label: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20), w, h };
  }), sel);
  const floor = (name, list) => {
    assert.ok(list.length > 0, `precondition: ${name} is on screen`);
    for (const t of list) assert.ok(t.w >= 24 && t.h >= 24, `${name} "${t.label}" offers ${t.w}x${t.h} hit-testable px (floor 24)`);
  };
  await pg.evaluate(() => openVarPanel()); await settle(pg);
  floor('#var-panel-close', await hit('#var-panel-close'));
  await pg.evaluate(() => { closeVarPanel(); openJournalStrip(); }); await settle(pg);
  const strip = await hit('#journal-strip .cap-chip-pick');
  assert.equal(strip.length, 3, 'precondition: the journal date chip has its year, month and day');
  for (const t of strip) assert.ok(t.h >= 24, `journal "${t.label}" is ${t.h}px tall to the pointer (floor 24)`);
  await pg.evaluate(() => openFileMenu()); await settle(pg);
  floor('the File menu rail', await hit('#file-menu .guide-nav-btn'));
  await pg.keyboard.press('Escape'); await settle(pg);
  await pg.evaluate(() => openGuide()); await settle(pg);
  floor('the Concept guide rail', (await hit('#io-card .guide-nav-btn')).slice(0, 6));
  await pg.evaluate(() => closeIo());
  // #1829: the help button asks for an instant scroll under reduced motion, and keeps smooth otherwise
  const behaviorFor = async reducedMotion => {
    await pg.emulateMedia({ reducedMotion });
    return pg.evaluate(() => {
      const pane = document.createElement('div'), after = document.createElement('div'), head = document.createElement('div');
      after.className = 'builder-guide-after'; pane.append(head, after); document.body.appendChild(pane);
      let asked = null; after.scrollIntoView = o => { asked = o?.behavior ?? null; };
      dialogSession.openForm({ pane });
      try { dialogHelp(head, 'templates'); head.querySelector('.io-help').click(); }
      finally { dialogSession.closeForm(); pane.remove(); }
      return asked;
    });
  };
  assert.equal(await behaviorFor('reduce'), 'auto', 'reduced motion: the guide jumps, it does not glide');
  assert.equal(await behaviorFor('no-preference'), 'smooth', 'no preference: the smooth scroll stays');
  assert.deepEqual(pageErrors, []);
});

// #1825: on the Examples doc, one ArrowDown from the row cursor painted the + Add AND + Card doors, and
// both once-ever tips fired 15ms apart into the single polite region: the second overwrote the first, which
// was never spoken. Tips now take turns: each is written only after the one before it has faded.
test('#1825 two tips fired in one render take turns in the live region instead of overwriting', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    window.__said = [];
    const live = document.getElementById('a11y-live');
    new MutationObserver(() => window.__said.push({ t: Date.now(), v: live.textContent })).observe(live, { childList: true, characterData: true, subtree: true });
  });
  await settle(pg);
  // the two door tips, fired in one tick exactly as one render that paints both doors fires them
  const seen = await pg.evaluate(() => [
    fireNudge('addrow-affordance', 'Tip: the + Add on a section grows the list without typing tags or braces'),
    fireNudge('addcard-affordance', 'Tip: + Card adds to a deck without editing the pipe list')]);
  assert.deepEqual(seen, [true, true], 'precondition: both once-ever tips were unspent and fired');
  await waitFn(pg, () => new Set(window.__said.filter(e => /^Tip: /.test(e.v || '')).map(e => e.v)).size === 2, null, 15000).catch(() => {});
  const tips = await pg.evaluate(() => {
    const first = new Map();
    for (const e of window.__said) if (/^Tip: /.test(e.v || '') && !first.has(e.v)) first.set(e.v, e.t);
    return [...first.values()];
  });
  assert.equal(tips.length, 2, 'both tips are said, neither is dropped');
  assert.ok(tips[1] - tips[0] >= 1400, `the second tip waits for the first to fade (${tips[1] - tips[0]}ms apart, dwell floor 1400)`);
  assert.deepEqual(pageErrors, []);
});

test('G1: a modifier typed before the die rolls, and a declaration with dice inside math feeds its reader', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  for (const line of ['{a := 2}', 'Hit {a+1d6}', '{c := (a+1d6)*2}', 'Total {= c}']) {
    await pg.keyboard.type(line, { delay: 5 });
    await pg.keyboard.press('Enter');
    await settle(pg);
  }
  await pg.keyboard.press('Escape');
  await settle(pg);
  const r = await pg.evaluate(() => {
    const [, hit, decl, total] = root.children;
    const row = n => document.querySelector(`[data-id="${n.id}"]`);
    return {
      hitText: hit.text, hitDice: (hit.dice || []).map(d => ({ expr: d.expr, total: d.total })),
      hitPill: !!row(hit)?.querySelector('.dice-roll'),
      declText: decl.text, declVar: (decl.vars || []).map(v => ({ name: v.name, kind: v.kind, rolled: v.rolled })),
      totalText: total.text, totalShown: (row(total)?.innerText || '').replace(/\s+/g, ' ').trim(),
    };
  });
  assert.match(r.hitText, /^Hit \[\[dice:[a-z0-9]+\]\]$/, '{a+1d6} promoted to a dice pill: ' + r.hitText);
  assert.equal(r.hitDice.length, 1, 'with one dice record');
  assert.equal(r.hitDice[0].expr, 'a+1d6', 'that keeps the typed order');
  assert.ok(r.hitDice[0].total >= 3 && r.hitDice[0].total <= 8, 'and rolls 1d6 + 2: ' + r.hitDice[0].total);
  assert.ok(r.hitPill, 'and renders as a pill');
  assert.equal(r.declVar.length, 1, 'the declaration captured a variable: ' + r.declText);
  assert.equal(r.declVar[0].kind, 'pick', 'as a frozen roll');
  const c = Number(r.declVar[0].rolled);
  assert.ok(Number.isInteger(c) && c >= 6 && c <= 16, 'holding (2 + 1d6) * 2 as a number, not its text: ' + r.declVar[0].rolled);
  assert.doesNotMatch(r.totalText, /\{= c\}/, 'the reader promoted instead of staying raw: ' + r.totalText);
  assert.ok(r.totalShown.includes(String(c)), `the reader shows the captured ${c}: ${r.totalShown}`);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('click re-rolls the pill, and the point survives the gesture', { skip: skip() }, async () => {
  // A RANDOM VALUE IS NOT AN ASSERTION. The first draft rolled {20d6} and asserted the total moved,
  // on the reasoning that a repeat was "vanishingly rare" -- a constant I never computed. 20d6 has
  // sigma ~7.6, so consecutive totals collide about 5% of the time, and it failed once in ten runs.
  // Exactly the unmeasured constant #1132 bans, in the guard meant to catch unmeasured things.
  //
  // So the PROOF that the click re-rolled is the announcement, which fires on every re-roll whatever
  // the value lands on. The value only has to show that randomness reaches the pill at all, and it
  // does that over ten clicks: for 2d6, sum(p^2) = 0.1127, so all ten identical is 0.1127^9 ~ 3e-9.
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('{2d6}', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const before = await pg.evaluate(() => {
    window.__said = [];
    const oa = window.announce;
    window.announce = m => { window.__said.push(m); return oa(m); };
    return { text: root.children[0].text };
  });

  await pg.click('.dice-roll');
  await settle(pg);
  const one = await pg.evaluate(() => ({ said: window.__said.slice(), text: root.children[0].text,
    records: (root.children[0].dice || []).length, pill: !!document.querySelector('.dice-roll'),
    // `parts` is per-TERM (one term for `2d6`); the per-die array is parts[0].rolls. Checked
    // against rollParsed rather than assumed -- the first draft asserted parts.length === 2.
    dice: (root.children[0].dice[0].parts?.[0]?.rolls || []).length }));
  assert.ok(one.said.some(m => /re-rolled/.test(m)),
    'the click ran a re-roll and said so: ' + JSON.stringify(one.said));
  assert.equal(one.text, before.text, 'and left the point text byte-identical (the token is opaque)');
  assert.equal(one.records, 1, 'without duplicating the record');
  assert.ok(one.pill, 'and the pill is still rendered');
  assert.equal(one.dice, 2, 'with a fresh per-die array of the right length');

  const totals = new Set();
  for (let i = 0; i < 10; i++) {
    await pg.click('.dice-roll');
    await settle(pg);
    totals.add(await pg.evaluate(() => root.children[0].dice[0].total));
  }
  assert.ok(totals.size >= 2, 'ten clicks produced more than one total: ' + [...totals].join(','));
  await pg.close();
});

test('keyboard door: Shift+F10 opens the bullet menu and focus lands INSIDE it', { skip: skip() }, async () => {
  // The #1021 class. A handler on an unfocusable element passes a presence pin and does nothing;
  // only asking where focus went can tell the difference.
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('a point', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Shift+F10');
  await settle(pg);
  const r = await pg.evaluate(() => {
    const a = document.activeElement;
    return { menuOpen: !!document.querySelector('#bpop.on'),
      focusInMenu: !!a?.closest?.('#bpop'), onBody: a === document.body,
      landed: String(a?.className || a?.tagName).slice(0, 30) };
  });
  assert.ok(r.menuOpen, 'the menu opened');
  assert.ok(!r.onBody, 'focus did not fall to <body>');
  assert.ok(r.focusInMenu, 'focus is inside the menu, not merely near it: ' + r.landed);
  await pg.close();
});
// The menu and the picker share one box, so the menu's own clean-up took the picker's focus for its own leftovers.
test('every way into the state picker by keyboard keeps the keys in it, and hands the point back ready to go on', { skip: skip() }, async () => {
  const pg = await fresh();
  const start = t => pg.evaluate(t => { hideBpop(); document.activeElement?.blur(); const n = mkNode(t); n.type = deriveTypeFromText(t) || n.type; root.children = [mkNode('Above'), n, mkNode('Below')]; buildIndex(root, null); markDirty(); render(); }, t);
  const row = async () => { await waitFn(pg, () => bpop.contains(document.activeElement));
    await pg.evaluate(() => { [...bpop.querySelectorAll('.cmd-item')].find(e => /^Set state/.test(e.textContent.trim())).focus(); }); await pg.keyboard.press('Enter'); };
  const DOORS = {
    'Enter on the bullet': async () => { await pg.evaluate(() => document.querySelectorAll('.bullet')[1].focus()); await pg.keyboard.press('Enter'); await row(); },
    'the menu key in the text': async () => { await pg.evaluate(() => focusNodeAtOffset(root.children[1].id, 9)); await pg.keyboard.press('Shift+F10'); await row(); },
    'the menu key on the row cursor': async () => { await pg.evaluate(() => moveRowCursor(root.children[1].id)); await pg.keyboard.press('Shift+F10'); await row(); },
    'the badge': async () => { await pg.evaluate(() => document.querySelector('.todo-state')?.focus()); await pg.keyboard.press('Enter'); },
  };
  const rows = () => pg.evaluate(() => { commitActiveEdit(); return root.children.map(n => n.text); });
  for (const [door, go] of Object.entries(DOORS)) for (const [text, next] of [['#TODO Call Ana', '#NEXT Call Ana'], ['- [ ] Buy tickets', '#TODO - [ ] Buy tickets']]) {
    if (door === 'the badge' && text[0] !== '#') continue;
    for (const [keys, want] of [[['ArrowDown', 'Enter'], next], [['Escape'], text], [['Enter'], text]]) {
      await start(text); await settle(pg); await go(); await settle(pg);
      assert.ok(await pg.evaluate(() => !!document.activeElement.closest('#bpop .tp-chip')), `${door}, ${text}: the picker has the keyboard`);
      for (const k of keys) await pg.keyboard.press(k);
      await settle(pg); await pg.keyboard.type('!');
      assert.deepEqual(await rows(), ['Above', want + '!', 'Below'], `${door}, ${text}, ${keys.join(' ')}: no point split, and typing goes on after the text`);
    }
  }
  // A to-do with no words yet: what is typed next is its text, not the end of its state.
  await start('#TODO '); await settle(pg); await DOORS['the badge'](); await settle(pg); await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); await settle(pg); await pg.keyboard.type('Buy milk');
  assert.deepEqual(await rows(), ['Above', '#NEXT Buy milk', 'Below']);
  // A point taller than the window: its end is brought into view.
  await start('#TODO ' + 'a long line of words '.repeat(700)); await settle(pg); await pg.evaluate(() => { scrollTo(0, 0); focusNodeAtOffset(root.children[1].id, 6); }); await pg.keyboard.press('Shift+F10'); await waitFn(pg, () => bpop.contains(document.activeElement));
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.ok(await pg.evaluate(() => { const r = caretRectIn(document.activeElement); return r && r.top >= 0 && r.bottom <= innerHeight; }), 'the caret is on screen');
  // Not for a window that knows where the caret was: the graph gives it back at the top, and the page stays there.
  await pg.evaluate(() => { focusNodeAtOffset(root.children[1].id, 6); scrollTo(0, 0); openGraph(); }); await settle(pg); await pg.keyboard.press('Escape'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [getCaretOffset(document.activeElement), scrollY]), [6, 0]);
  // The menu itself, closed without choosing.
  await start('#TODO Call Ana'); await settle(pg); await pg.evaluate(() => focusNodeAtOffset(root.children[1].id, 9)); await pg.keyboard.press('Shift+F10'); await waitFn(pg, () => bpop.contains(document.activeElement));
  await pg.keyboard.press('Escape'); await settle(pg); await pg.keyboard.type('!');
  assert.deepEqual(await rows(), ['Above', '#TODO Call Ana!', 'Below']);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1873: a click inside the 200 ms hover dwell zoomed in, re-rendered the row away, and then the
// dwell timer opened the point menu against the DETACHED bullet, pinned at the window's top-left.
test('#1873 a quick click on a bullet zooms in and never opens the point menu afterwards', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('Rent 1200', { delay: 5 });
  await pg.keyboard.press('Escape'); await settle(pg);
  const id = await pg.evaluate(() => root.children[0].id);
  const box = await pg.locator(`.node[data-id="${id}"] .bullet`).first().boundingBox();
  await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Click at once: the dwell is the subject, and settle() here would wait it out (#1895).
  await pg.mouse.down(); await pg.mouse.up();
  await settle(pg);
  const r = await pg.evaluate(() => ({ zoomed: zoomRoot.id, menu: !!document.querySelector('#bpop.on') }));
  assert.equal(r.zoomed, id, 'the click zoomed into the point');
  assert.equal(r.menu, false, 'the point menu stays shut after the dwell would have fired');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#514 the # and : pickers apply by mouse and keyboard, land the caret after the pick and tidy ARIA', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { root.children = [mkNode('a #travel'), mkNode('b #travel'), mkNode('')]; buildIndex(root); markDirty(); render(); });
  await settle(pg);
  await pg.evaluate(() => {
    const c = document.querySelectorAll('.node-content[data-id]')[2];
    const n = nodeById(c.dataset.id);
    enterEdit(c, n); c.focus();
  });
  await settle(pg);
  const probe = () => pg.evaluate(() => {
    const c = document.activeElement;
    return { text: root.children[2].text, caret: getCaretOffset(c), inPoint: c?.dataset?.id === root.children[2].id,
      tagOn: tagPicker.isOpen(), emojiOn: emojiPicker.isOpen(),
      desc: c.getAttribute('aria-activedescendant'), controls: c.getAttribute('aria-controls'),
      rows: [...document.querySelectorAll('#tag-menu .bm-item, #emoji-menu .bm-item')].map(r => r.textContent) };
  });
  // # by mouse: the row's mousedown applies without stealing the caret
  await pg.keyboard.type('#tr', { delay: 5 });
  await settle(pg);
  let r = await probe();
  assert.ok(r.tagOn, 'the tag menu opened on #tr');
  assert.deepEqual(r.rows, ['#travel\u00d72'], 'one row: the tag and its count');
  assert.equal(r.desc, 'tm-opt-0'); assert.equal(r.controls, 'tag-menu');
  // a raw pointer, not locator.click: mouseenter re-renders the rows, which detaches a held handle
  const box = await pg.locator('#tag-menu .bm-item').boundingBox();
  const ptr = { x: box.x + box.width / 2, y: box.y + box.height / 2 };   // where the pointer rests
  await pg.mouse.click(ptr.x, ptr.y);
  await settle(pg);
  r = await probe();
  assert.equal(r.text, '#travel'); assert.equal(r.caret, 7, 'caret after the pick');
  assert.ok(r.inPoint && !r.tagOn, 'menu closed, focus still in the point');
  assert.equal(r.desc, null); assert.equal(r.controls, null);
  // : by keyboard: a typed filter engages, so Enter applies the highlighted shortcode.
  // The pointer stays where it clicked the # row, so the emoji menu opens under it: the real-user
  // path of #1912. Chromium replays a mousemove at that same point after a layout change, and a row's
  // mouseenter used to take the highlight back from ArrowDown (the #1911 flake).
  await pg.keyboard.type(' :smil', { delay: 5 });
  await settle(pg);
  r = await probe();
  assert.ok(r.emojiOn, 'the emoji menu opened on :smil');
  assert.equal(r.desc, 'em-opt-0'); assert.equal(r.controls, 'emoji-menu');
  await pg.keyboard.press('ArrowDown');
  const want = await pg.evaluate(() => emojiPicker.state.matches[emojiPicker.state.activeIdx].name);
  assert.equal(want, await pg.evaluate(() => emojiPicker.state.matches[1].name), 'ArrowDown moved to row 1');
  // Replay that same-point mousemove now rather than on Chromium's timer: a pointer left over the
  // menu then fails every run instead of one in N.
  await pg.mouse.move(ptr.x, ptr.y);
  await pg.keyboard.press('Enter');
  await settle(pg);
  r = await probe();
  assert.equal(r.text, `#travel :${want}:`);
  assert.equal(r.caret, r.text.length, 'caret after the shortcode');
  assert.ok(r.inPoint && !r.emojiOn); assert.equal(r.desc, null);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('a click or a tap puts the caret on the letter pressed, in every kind of line', { skip: skip() }, async () => {
  const KINDS = ['', '- [ ] ', '- [x] ', 'TODO ', '# ', '> ', '1. ', '- '];
  const LINES = ['Pay the **big fare** to the driver', 'Ask [Ana](https://example.com/a/big/driver) for the big keys from the driver', 'Bring {2d6} towels and the big keys to the driver'];
  for (const phone of [false, true]) {
    const pg = phone ? await touchPage() : await fresh();
    const show = t => pg.evaluate(async t => { document.activeElement?.blur(); const n = mkNode(t); n.type = deriveTypeFromText(t) || n.type; n.checked = todoDoneFromText(t); promoteInlineShorthand(n);
      root.children = [n, mkNode('Below')]; buildIndex(root, null); markDirty(); render(); await new Promise(f => requestAnimationFrame(f)); }, t);
    const press = (x, y) => phone ? pg.touchscreen.tap(x, y) : pg.mouse.click(x, y);
    const caret = async () => { await waitFn(pg, () => !!document.querySelector('[data-editing]')); await settle(pg);
      return pg.evaluate(() => { const e = document.querySelector('[data-editing]'), o = getCaretOffset(e), t = editableText(e); return t.slice(0, o) + '|' + t.slice(o); }); };
    const bad = [];
    for (const kind of KINDS) for (const line of LINES) for (const word of ['big', 'driver']) {
      await show(kind + line);
      const at = await pg.evaluate(w => { const walk = document.createTreeWalker(document.querySelector('.node-content'), NodeFilter.SHOW_TEXT); let n;
        while ((n = walk.nextNode())) { const i = n.data.indexOf(w); if (i < 0) continue; const g = document.createRange(); g.setStart(n, i + 1); g.setEnd(n, i + 2); const b = g.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2]; } }, word);
      await press(...at);
      const got = await caret(), i = line.lastIndexOf(word) + 1;
      if (got !== kind + line.slice(0, i) + '|' + line.slice(i)) bad.push(got);
    }
    assert.deepEqual(bad, [], phone ? 'phone' : 'desktop');
    // The blank after a line is its end, closing marks and all; an empty to-do is typed after its box.
    for (const [t, want] of [['- [ ] Pay **big**', '- [ ] Pay **big**|'], ['- [ ] one **two**\n- [ ] three', '- [ ] one **two**|\n- [ ] three'], ['- [ ] Roll {2d6}', '- [ ] Roll {2d6}|'], ['1. See **this**.', '1. See **this**.|'], ['1. Buy {2d6}.', '1. Buy {2d6}.|'], ['Pay {1.50|2.75}.', 'Pay {1.50|2.75}.|'], ['See [Ana](https://e.com "Dr. A").', 'See [Ana](https://e.com "Dr. A").|'], ['- [ ] ', '- [ ] |']])
      for (const from of t === '- [ ] ' ? ['left', 'right'] : ['right']) {
        await show(t); const b = await pg.locator('.node-content').first().boundingBox();
        await press(from === 'left' ? b.x + (phone ? 44 : 30) : b.x + b.width - 6, b.y + 12);   // left: just beside the box, where the raw marker will be
        assert.equal(await caret(), want, `${phone ? 'phone' : 'desktop'} ${from} of ${t}`);
      }
    await show('One'); await press(180, 600);
    assert.equal(await caret(), 'Below|', 'and empty space still opens the last point');
    assert.deepEqual(pageErrors, []);
    await pg.close();
  }
});
// The same two rules in the masthead of an opened point, which has an editor of its own.
test('a click or a double-click in the big title of an opened point lands on the word pressed', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const [text, word] of [['Plain title words', 'title'], ['A **bold** title here', 'title'], ['Ask [Ana](https://example.com/abc) about keys', 'about'], ['- [ ] Pay the fare', 'fare'], ['# Heading title', 'title']]) for (const clicks of [1, 2]) {
    await pg.mouse.move(2, 2);
    await pg.evaluate(t => { document.activeElement?.blur(); if (zoomRoot.id) zoomTo(null); const n = mkNode(t); n.type = deriveTypeFromText(t) || n.type; n.children = [mkNode('Kid')]; root.children = [n]; buildIndex(root, null); markDirty(); render(); zoomTo(n.id); document.activeElement?.blur(); }, text);
    await settle(pg);
    const at = await pg.evaluate(w => { const x = document.createTreeWalker(document.querySelector('.zoom-title'), NodeFilter.SHOW_TEXT); let n;
      while ((n = x.nextNode())) { const i = n.data.indexOf(w); if (i >= 0) { const g = document.createRange(); g.setStart(n, i + 1); g.setEnd(n, i + 2); const b = g.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2]; } } }, word);
    await pg.mouse.click(...at, { clickCount: clicks }); await settle(pg);
    const got = await pg.evaluate(() => { const e = document.querySelector('.zoom-title[data-editing]'), s = getSelection(), g = document.createRange(); g.setStart(e, 0); g.setEnd(s.anchorNode, s.anchorOffset); return [g.toString().length, s.toString()]; });
    assert.deepEqual(got, clicks === 1 ? [text.lastIndexOf(word) + 1, ''] : [text.lastIndexOf(word), word], `${clicks} on ${word} in ${text}`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
// A heading in the masthead took the browser's own 2em, margins and bold, and a ### child outgrew a ## one.
test('zoom heading hierarchy: every title level is one size, descendants step down, and editing moves nothing', { skip: skip() }, async () => {
  const pg = await fresh();
  const open = async text => {
    await pg.evaluate(t => { document.activeElement?.blur(); if (zoomRoot.id) zoomTo(null); const n = mkNode(t); n.children = ['# One', '## Two', '### Three', '#### Four'].map(k => mkNode(k));
      [n, ...n.children].forEach(rederiveFromText); root.children = [n]; buildIndex(root, null); markDirty(); render(); zoomTo(n.id); document.activeElement?.blur(); }, text);
    await settle(pg);
  };
  // What the reader sees: the heading while closed, the raw text's own box while open.
  const look = sel => pg.evaluate(s => { const box = document.querySelector(s), c = getComputedStyle(box.querySelector('.md-h') || box);
    return { size: parseFloat(c.fontSize), weight: c.fontWeight, track: c.letterSpacing, lead: c.lineHeight, face: c.fontFamily, opsz: c.fontVariationSettings, height: Math.round(box.getBoundingClientRect().height) }; }, sel);
  const shutEditor = async () => { await pg.evaluate(() => document.activeElement?.blur()); await settle(pg); };
  for (const [width, height, size] of [[390, 844, 22], [1280, 800, 30]]) {
    await pg.setViewportSize({ width, height });
    let plain = null;
    for (const text of ['Plan', '# Plan', '## Plan', '### Plan']) {
      const at = `${width}, ${text}`;
      await open(text);
      assert.equal(await pg.locator('.zoom-title .md-h').count(), text === 'Plan' ? 0 : 1, `${at}: precondition, the title is a real heading`);
      const shut = await look('.zoom-title');
      plain ??= shut;
      assert.equal(shut.size, size, `${at}: the title size`);
      assert.equal(await pg.locator('.zoom-fitted,.zoom-capped').count(), 0, `${at}: a title that fits is left alone`);
      assert.deepEqual(shut, plain, `${at}: the title looks like a plain one`);
      const kids = await pg.evaluate(() => nodeById(zoomRoot.id).children.map(k => parseFloat(getComputedStyle(document.querySelector(`.node-content[data-id="${k.id}"] .md-h`)).fontSize)));
      assert.equal(kids.length, 4, `${at}: four levels measured`);
      [shut.size, ...kids].forEach((s, i, all) => assert.ok(!i || all[i - 1] - s >= 0.8, `${at}: title, then h1 to h4, step down: ${all}`));
      assert.ok(kids[3] >= 17, `${at}: h4 is no smaller than body text: ${kids}`);
      await pg.click('.zoom-title'); await settle(pg);
      assert.equal(await pg.textContent('.zoom-title[data-editing]'), text, `${at}: the click opened the raw text`);
      assert.deepEqual(await look('.zoom-title'), shut, `${at}: opening the title moves nothing`);
      await pg.keyboard.press('End'); await pg.keyboard.type('ned'); await settle(pg);
      assert.equal(await pg.evaluate(() => nodeById(zoomRoot.id).text), text + 'ned', `${at}: typing reaches the point`);
      assert.deepEqual(await look('.zoom-title'), shut, `${at}: typing moves nothing`);
      await shutEditor();
      assert.deepEqual(await look('.zoom-title'), shut, `${at}: closing the title moves nothing`);
    }
    for (const id of await pg.evaluate(() => nodeById(zoomRoot.id).children.map(k => k.id))) {
      const sel = `.node-content[data-id="${id}"]`, shut = await look(sel);
      await pg.click(sel); await settle(pg);
      const raw = await pg.textContent(sel + '[data-editing]');
      assert.match(raw, /^#/, `${width}: the click opened the raw heading`);
      assert.deepEqual(await look(sel), shut, `${width}, ${raw}: opening a descendant moves nothing`);
      await shutEditor();
    }
    const long = 'Long title words '.repeat(40).trim(), fitted = [];
    for (const text of [long, '# ' + long]) {
      await open(text);
      const shut = (await look('.zoom-title')).size;
      assert.ok(shut < size && shut >= 17, `${width}: a long title shrinks to fit: ${shut}`);
      const h1 = await pg.evaluate(() => parseFloat(getComputedStyle(document.querySelector(`.node-content[data-id="${nodeById(zoomRoot.id).children[0].id}"] .md-h`)).fontSize));
      assert.ok(shut - h1 >= 0.8, `${width}: a long title still outranks the h1 under it: ${shut}, ${h1}`);
      // Whole lines, a cue while there is more below, and the end within reach.
      const cap = await pg.evaluate(() => {
        const e = document.querySelector('.zoom-title'), c = getComputedStyle(e), box = e.getBoundingClientRect();
        const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), r = document.createRange(); let last = null; while (w.nextNode()) last = w.currentNode;
        r.setStart(last, last.length - 1); r.setEnd(last, last.length);
        const end = () => r.getBoundingClientRect().bottom - box.bottom, hidden = end();
        e.scrollTop = 1e6; const reached = end(); e.scrollTop = 0;
        return { lines: (box.height - 1) / parseFloat(c.lineHeight), share: box.height / innerHeight, cue: c.backgroundAttachment, hidden, reached };
      });
      assert.ok(cap.lines > 3 && Math.abs(cap.lines - Math.round(cap.lines)) < 0.02, `${width}: the cap cuts no line in half: ${cap.lines}`);
      assert.ok(cap.share <= 0.401, `${width}: the title keeps to 40% of the window: ${cap.share}`);
      assert.equal(cap.cue, 'local, scroll', `${width}: a cue says there is more`);
      assert.ok(cap.hidden > 4 && cap.reached <= 4, `${width}: the end starts hidden and scrolls into view: ${cap.hidden}, ${cap.reached}`);
      await pg.click('.zoom-title'); await settle(pg);
      assert.equal((await look('.zoom-title[data-editing]')).size, shut, `${width}: opening a long title keeps its fitted size`);
      await pg.evaluate(() => { const s = getSelection(); s.selectAllChildren(document.querySelector('.zoom-title')); s.collapseToEnd(); });
      await pg.keyboard.type('ned'); await settle(pg);
      assert.equal(await pg.evaluate(() => nodeById(zoomRoot.id).text), text + 'ned', `${width}: the end of a long title can be edited`);
      const below = await pg.evaluate(() => { const e = document.querySelector('.zoom-title'), r = document.createRange(), t = e.lastChild;
        r.setStart(t, t.length - 1); r.setEnd(t, t.length); return r.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom; });
      assert.ok(below <= 4, `${width}: typing at the end stays in view: ${below}`);
      await shutEditor();
      fitted.push(shut);
    }
    assert.equal(fitted[0], fitted[1], `${width}: a long heading fits like a long plain title`);
    // Reduced motion gives every property a .01ms transition, so a measuring loop can read the size before its step.
    const sizes = () => pg.evaluate(() => { const e = document.querySelector('.zoom-title');
      return Array.from({ length: 50 }, (_, i) => { e.textContent = 'Long title words '.repeat(i + 1); fitZoomTitle(e); return parseFloat(e.style.fontSize); }); });
    const free = await sizes();
    assert.ok(free[0] === size && free.at(-1) === fitted[0], `${width}: precondition, from full size to the floor: ${free}`);
    await pg.emulateMedia({ reducedMotion: 'reduce' });
    assert.deepEqual(await sizes(), free, `${width}: reduced motion fits every title the same`);
    await pg.emulateMedia({ reducedMotion: null });
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
// The first press swaps in the raw text, so the second falls on whatever slid under the pointer.
test('a double-click selects the word pressed, exactly, whatever the line hides before it', { skip: skip() }, async () => {
  const pg = await fresh();
  // [the raw text, the shown words before the one pressed, the word, where it starts in the raw text]
  const CASES = [
    ['Pay the big fare', 'Pay the ', 'big', 8], ['Pay the big fare', 'Pay the big ', 'fare', 12],
    ['Ask [Ana](https://example.com/a/long/address) about the keys', 'Ask Ana about the ', 'keys', 56], ['Ask [Ana](https://example.com/a/long/address) about the keys', 'Ask Ana ', 'about', 46],
    ['- [ ] Ask [Ana](https://example.com/a) for keys', 'Ask Ana for ', 'keys', 43],
    ['Pay the **big fare** now', 'Pay the ', 'big', 10], ['Pay the **big fare** now', 'Pay the big fare ', 'now', 21], ['Say _soft_ words', 'Say ', 'soft', 5],
    ['# A **bold** title', 'A bold ', 'title', 13], ['> [x](https://example.com/abc) then end.', 'x then ', 'end', 36], ['1. one **two** three', 'one ', 'two', 9],
    ['Is it (really) done, **now**?', 'Is it (', 'really', 7], ['Is it (really) done, **now**?', 'Is it (really) ', 'done', 15], ['Is it **so**, yes', 'Is it so', ',', 12],
    ['Bring {2d6} spare towels', null, 'towels', 18], ['ha ha ha **ha ha**', 'ha ha ha ', 'ha', 11], ['**x** 2.50 now', 'x ', '2.50', 6], ['**x** don\u2019t', 'x ', 'don\u2019t', 6],
    ['See [[LINK]] and the keys', null, 'keys', null],
  ];
  const bad = [];
  for (const [text, before, word, from] of CASES) for (const edge of ['first', 'last']) {
    await pg.mouse.move(2, 2);
    await pg.evaluate(t => {
      document.activeElement?.blur(); getSelection().removeAllRanges();
      const below = mkNode('Below'), n = mkNode(t.replace('[[LINK]]', '[[#' + below.id + ']]')); n.type = deriveTypeFromText(n.text) || n.type; promoteInlineShorthand(n);
      root.children = [n, below]; buildIndex(root, null); markDirty(); render();
    }, text);
    await settle(pg); await pg.evaluate(() => document.fonts.ready);   // the quote's italic arrives late and moves its words
    const at = await pg.evaluate(([before, word, edge]) => {
      const c = document.querySelector('.node-content'), w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let x, seen = 0;
      const goal = (before == null ? c.textContent.lastIndexOf(word) : before.length) + (edge === 'last' ? word.length - 1 : 0);
      while ((x = w.nextNode())) { if (goal < seen + x.data.length) { const g = document.createRange(); g.setStart(x, goal - seen); g.setEnd(x, goal - seen + 1); const b = g.getBoundingClientRect(); return [edge === 'last' ? b.right - 1 : b.left + 1, b.top + b.height / 2]; } seen += x.data.length; }
    }, [before, word, edge]);
    await pg.mouse.dblclick(...at); await settle(pg);
    const got = await pg.evaluate(() => { const e = document.querySelector('[data-editing]'), s = getSelection(), o = (n, k) => { const r = document.createRange(); r.setStart(e, 0); r.setEnd(n, k); return r.toString().length; };
      return [s.toString(), o(s.anchorNode, s.anchorOffset), o(s.focusNode, s.focusOffset), editableText(e)]; });
    const start = from ?? got[3].lastIndexOf(word);
    if (got[0] !== word || got[1] !== start || got[2] !== start + word.length) bad.push(`${text}: ${edge} of ${word} -> ${JSON.stringify(got.slice(0, 3))}`);
  }
  assert.deepEqual(bad, []);
  // A third click still takes the line, and a key typed over the word replaces it.
  const show = t => pg.evaluate(async t => { document.activeElement?.blur(); getSelection().removeAllRanges(); root.children = [mkNode(t)]; buildIndex(root, null); markDirty(); render(); await new Promise(f => requestAnimationFrame(f));
    const x = document.createTreeWalker(document.querySelector('.node-content'), NodeFilter.SHOW_TEXT), at = w => { x.currentNode = x.root; let n; while ((n = x.nextNode())) { const i = n.data.indexOf(w); if (i >= 0) { const g = document.createRange(); g.setStart(n, i + 1); g.setEnd(n, i + 2); const b = g.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2]; } } };
    return [at('keys'), at('go')]; }, t);
  const TEXT = 'Ask [Ana](https://example.com/a) about keys and go';
  await pg.mouse.move(2, 2); let [keys] = await show(TEXT);
  await pg.mouse.click(...keys, { clickCount: 3 }); await settle(pg);
  assert.equal((await pg.evaluate(() => getSelection().toString())).trim(), TEXT);
  await pg.mouse.move(2, 2); [keys] = await show(TEXT);
  // The key first, always: on a fast machine the zero timer would win the race and hide what the key does.
  await pg.evaluate(() => { const later = window.__later = window.setTimeout; window.setTimeout = (f, ...a) => f === takeRightWord ? 0 : later(f, ...a); });
  await pg.mouse.dblclick(...keys); await pg.keyboard.type('maps'); await settle(pg);
  assert.equal(await pg.evaluate(() => { commitActiveEdit(); return root.children[0].text; }), TEXT.replace('keys', 'maps'));
  await pg.evaluate(() => { window.setTimeout = window.__later; });
  // Keep whole words both ways, across a row boundary and back, until release or Escape.
  const place = (w, row = 0) => pg.evaluate(([w, row]) => { const x = document.createTreeWalker(document.querySelectorAll('.node-content')[row], NodeFilter.SHOW_TEXT); let n;
    while ((n = x.nextNode())) { const i = n.data.lastIndexOf(w); if (i >= 0) { const g = document.createRange(); g.setStart(n, i + 1); g.setEnd(n, i + 2); const b = g.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; } } }, [w, row]);
  const held = async (text, w) => { await pg.mouse.move(2, 2); await show(text); await pg.evaluate(() => { root.children.push(mkNode('Second row')); buildIndex(root, null); render(); }); await settle(pg);
    await pg.mouse.move(...await place(w)); await pg.mouse.down(); await pg.mouse.up(); await pg.mouse.down({ clickCount: 2 }); await settle(pg); };
  const selected = () => pg.evaluate(() => getSelection().toString());
  for (const [w, to, row, want] of [['big', 'driver', 0, 'big fare to the driver'], ['big', 'row', 1, 'big fare to the driver now']]) {
    await held('Pay the big fare to the driver now', w); await pg.mouse.move(...await place(to, row), { steps: 4 }); await settle(pg);
    assert.equal(await selected(), want, `${w} to ${to}`); await pg.mouse.up({ clickCount: 2 });
  }
  for (let i = 0; i < 4; i++) {   // and with no pause at all, when the correction runs after the drag
    await pg.mouse.move(2, 2); await show('Pay the big fare to the driver now'); await pg.evaluate(() => { root.children.push(mkNode('Second row')); buildIndex(root, null); render(); }); await settle(pg);
    const from = await place('big'), to = await place('row', 1);
    await pg.mouse.move(...from); await pg.mouse.down(); await pg.mouse.up(); await Promise.all([pg.mouse.down({ clickCount: 2 }), pg.mouse.move(...to)]); await settle(pg);
    assert.equal(await selected(), 'big fare to the driver now', 'an instant drag is kept'); await pg.mouse.up({ clickCount: 2 });
  }
  await held('Pay the big fare to the driver now', 'big');
  await pg.mouse.move(...await place('row', 1)); await settle(pg);
  await pg.mouse.move(...await place('driver')); await settle(pg);
  assert.equal(await selected(), 'big fare to the driver', 'returning to the source row restores word dragging');
  await pg.mouse.up({ clickCount: 2 });
  await pg.mouse.move(2, 2); await show('First row');
  await pg.evaluate(() => { root.children.push(mkNode('Pay the big fare')); buildIndex(root, null); render(); });
  await settle(pg);
  await pg.mouse.move(...await place('big', 1)); await pg.mouse.down(); await pg.mouse.up();
  await pg.mouse.down({ clickCount: 2 }); await settle(pg);
  await pg.mouse.move(...await place('First')); await settle(pg);
  await pg.mouse.up({ clickCount: 2 });
  assert.equal(await selected(), 'Pay the big', 'dragging up stops at the start of the edited row');
  await settle(pg);
  assert.ok(await pg.locator('#sel-tb').isVisible(), 'the selection toolbar returns on release');
  await held('Pay the big fare', 'fare'); await pg.mouse.move(...await place('big'), { steps: 4 }); await settle(pg);
  assert.equal(await selected(), 'big fare', 'and backwards'); await pg.mouse.up({ clickCount: 2 });
  await held(TEXT, 'keys'); assert.equal(await selected(), 'keys', 'the right word while still held');
  await pg.keyboard.press('Escape'); await pg.mouse.move(400, 300, { steps: 4 }); await settle(pg);
  assert.equal(await pg.evaluate(() => !!document.querySelector('[data-editing]')), false, 'a point left while held stays closed'); await pg.mouse.up({ clickCount: 2 });
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1836 IME Escape and ArrowDown preserve query and focus in Search, Menu and Guide', { skip: skip() }, async () => {
  const pg = await fresh();
  const check = async (selector, query, destination) => {
    await pg.fill(selector, query);
    await settle(pg);
    for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const key of ['Escape', 'ArrowDown']) {
        const state = await pg.evaluate(init => {
          const field = document.activeElement;
          const allowed = field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
          return [allowed, field === document.activeElement && field.matches(init.selector), field.value];
        }, { selector, key, ...flags });
        assert.deepEqual(state, [true, true, query], selector + ' ' + key + ' ' + JSON.stringify(flags));
      }
    }
    await pg.keyboard.press('ArrowDown');
    assert.ok(await pg.evaluate(sel => document.activeElement.matches(sel), destination), selector + ' ordinary ArrowDown');
    await pg.focus(selector);
    await pg.keyboard.press('Escape');
  };
  await pg.evaluate(() => { root.children = [mkNode('needle')]; buildIndex(root); markDirty(); render(); });
  await check('#search-box', 'needle', '.node-content');
  assert.equal(await pg.inputValue('#search-box'), '');
  await pg.click('#logo-btn');
  await check('#fm-search', 'zoom out', '#btn-zoomcleanup');
  assert.equal(await pg.inputValue('#fm-search'), '');
  await pg.keyboard.press('Escape');
  await pg.evaluate(() => openGuide('shortcuts'));
  await check('#io-card .guide-search', 'keyboard', '#io-card .guide-nav-btn');
  assert.equal(await pg.evaluate(() => guideOpen()), false);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1836 IME keys precede the slash picker and document search shortcuts', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    verbosity = 'standard';
    root.children = [mkNode('')]; buildIndex(root); markDirty(); render();
    const c = document.querySelector('.node-content[data-id]');
    enterEdit(c, root.children[0]); c.focus();
  });
  await settle(pg);
  await pg.keyboard.type('/');
  await settle(pg);
  const state = () => pg.evaluate(() => ({
    picker: isSlashMenuOpen(), editing: document.activeElement.matches('.node-content[data-editing]'),
  }));
  assert.deepEqual(await state(), { picker: true, editing: true });
  for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const chord of [{ key: 'Escape' }, { key: 'f', ctrlKey: true }]) {
      const allowed = await pg.evaluate(init => document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
      ), { ...chord, ...flags });
      assert.equal(allowed, true, chord.key + ' must remain available to the IME');
      assert.deepEqual(await state(), { picker: true, editing: true });
    }
  }
  await pg.keyboard.press('Escape');
  assert.deepEqual(await state(), { picker: false, editing: true }, 'Escape closes only the picker');
  await pg.keyboard.press('Control+f');
  assert.equal(await pg.evaluate(() => document.activeElement.id), 'search-box');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1912: every caret menu re-renders under a pointer that is not moving, and Chromium replays a
// mousemove at that same point after the layout change. The row now under it got mouseenter and
// took the highlight back from the keyboard, so Enter applied a row the user never chose. Each
// member: rest the pointer on a row, arrow away, replay the zero-distance move (the highlight must
// stay put), then really move off and back (the hover must still count, or the fix killed hover).
test('#1912 a pointer resting on a caret menu never takes the highlight back from the arrow keys', { skip: skip() }, async () => {
  const pg = await fresh();
  const vp = pg.viewportSize();
  const editLast = async (texts) => {
    await pg.mouse.move(vp.width - 2, vp.height - 2);   // off every menu while it opens
    await pg.evaluate((texts) => { root.children = texts.map(t => mkNode(t)); buildIndex(root); markDirty(); render(); }, texts);
    await settle(pg);
    await pg.evaluate(() => {
      const all = document.querySelectorAll('.node-content[data-id]'), c = all[all.length - 1];
      const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
    });
    await settle(pg);
  };
  const hiOf = sel => pg.evaluate(sel => [...document.querySelectorAll(sel)].findIndex(r => r.classList.contains('hi')), sel);
  // The inline / and @ menus are the Standard tier's door; the default tier opens the builder.
  const members = [
    { name: 'emoji', rows: '#emoji-menu .bm-item', key: 'ArrowDown', open: async () => { await editLast(['']); await pg.keyboard.type(':smil', { delay: 5 }); } },
    { name: 'tag', rows: '#tag-menu .bm-item', key: 'ArrowDown', open: async () => { await editLast(['a #travel', 'b #trek', '']); await pg.keyboard.type('#tr', { delay: 5 }); } },
    { name: 'brace', rows: '#brace-menu .bm-item', key: 'ArrowDown', open: async () => { await editLast(['']); await pg.keyboard.type('{', { delay: 5 }); } },
    { name: 'link', rows: '#lp-menu .lp-item', key: 'ArrowDown', open: async () => { await editLast(['Alpha', 'Alps', '']); await pg.keyboard.type('[[Al', { delay: 5 }); } },
    { name: 'slash', rows: '#slash-menu .cmd-item', key: 'ArrowDown', open: async () => { await editLast(['']); await pg.evaluate(() => { verbosity = 'standard'; }); await pg.keyboard.type('/', { delay: 5 }); } },
    { name: 'size', rows: '#size-picker .sp-cell', key: 'ArrowRight', hi: () => pg.evaluate(() => sizePickerState && sizePickerState.cols),
      open: async () => { await editLast(['']); await pg.evaluate(() => { verbosity = 'standard'; }); await pg.keyboard.type('@table', { delay: 5 }); await settle(pg);
        await pg.evaluate(() => { slashState.activeIdx = slashState.matches.findIndex(c => c.id === 'table'); slashApply(); }); } },   // @rolltable ranks first
    { name: 'tree', rows: '#tp-list .tp-row', key: 'ArrowDown', open: async () => { await editLast(['one', 'two', 'three', 'four']); await pg.keyboard.press('Escape'); await pg.evaluate(() => openRefileDialog(root.children[3].id)); } },
  ];
  for (const m of members) {
    await m.open();
    await settle(pg);
    const hi = m.hi || (() => hiOf(m.rows));
    const n = await pg.locator(m.rows).count();
    assert.ok(n >= 2, `${m.name}: the menu opened with rows to move between (${n})`);
    const box = await pg.locator(m.rows).first().boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await pg.mouse.move(at.x, at.y, { steps: 2 });   // a real move onto the first row
    await settle(pg);
    const rested = await hi();
    await pg.keyboard.press(m.key);
    await settle(pg);
    const moved = await hi();
    assert.notEqual(moved, rested, `${m.name}: ${m.key} moved the highlight`);
    await pg.mouse.move(at.x, at.y);   // Chromium's synthetic replay: zero distance
    await settle(pg);
    assert.equal(await hi(), moved, `${m.name}: a pointer that did not move left the keyboard highlight alone`);
    await pg.mouse.move(vp.width - 2, vp.height - 2, { steps: 2 });   // the negative case: a real hover still counts
    await pg.mouse.move(at.x, at.y, { steps: 2 });
    await settle(pg);
    assert.equal(await hi(), rested, `${m.name}: a pointer that really moved onto a row still highlights it`);
    await pg.keyboard.press('Escape'); await settle(pg);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('dismissal: Escape from the menu puts the caret back in the point', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('a point', { delay: 5 });
  await settle(pg);
  const id = await pg.evaluate(() => root.children[0].id);
  await pg.keyboard.press('Shift+F10');
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const r = await pg.evaluate((id) => {
    const a = document.activeElement;
    return { onBody: a === document.body, backInPoint: a?.dataset?.id === id,
      landed: String(a?.className || a?.tagName).slice(0, 30), text: root.children[0].text };
  }, id);
  assert.ok(!r.onBody, 'Escape did not strand focus on <body>');
  assert.ok(r.backInPoint, 'focus returned to the point it came from: ' + r.landed);
  assert.equal(r.text, 'a point', 'and the typing is intact');
  await pg.close();
});

test('a / command applied to a point carrying a pill keeps the pill', { skip: skip() }, async () => {
  // #1396: the apply used to splice the row's RENDERED text at an offset measured in a different
  // text space, overwriting the pill's token with its own glyphs. No source pin can see that.
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('Damage {2d6}', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id);
    enterEdit(c, n); c.focus();
    const r = document.createRange(); r.selectNodeContents(c); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await settle(pg);
  await pg.keyboard.type(' /todo', { delay: 6 });
  await settle(pg);
  await pg.keyboard.press('Enter');
  await settle(pg);
  await pg.evaluate(() => document.activeElement?.blur?.());
  await settle(pg);
  const r = await pg.evaluate(() => ({ text: root.children[0].text, records: (root.children[0].dice || []).length }));
  assert.match(r.text, /\[\[dice:[a-z0-9]+\]\]/, 'the pill token survived the command: ' + r.text);
  assert.equal(r.records, 1, 'and its record was not pruned');
  assert.match(r.text, /^- \[ \] /, 'while the command itself applied');
  await pg.close();
});

test('a shipped list section renders its + Add door, and the door adds a row', { skip: skip() }, async () => {
  // #1428. The pure core (inferRowShape) says a section HAS a shape; it says nothing about whether
  // a door reaches the screen, and the reported symptom was measured in the DOM: zero
  // `.addrow-affordance` in the whole document. So this asserts the DOM, then uses the door.
  const pg = await fresh();
  await pg.evaluate(() => { adoptDoc(fromOpml(STARTERS.find(s => s.id === 'freelance-costing').opml));
    markDirty(); render(); });
  await settle(pg);
  const seen = await pg.evaluate(() => {
    const sec = [...document.querySelectorAll('.node-row')].find(r =>
      /Hours logged so far/.test(r.querySelector('.node-content')?.innerText || ''));
    const doors = [...(sec?.querySelectorAll(':scope > .addrow-affordance') || [])];
    return { total: document.querySelectorAll('.addrow-affordance').length,
      here: doors.length, labels: doors.map(d => d.innerText.trim()) };
  });
  assert.ok(seen.total > 0, 'the document has add-row doors at all (it shipped with zero)');
  assert.ok(seen.here > 0, 'and the section the report named has its own: ' + JSON.stringify(seen.labels));

  // Use it. A door that renders and does nothing is the #1021 shape wearing a different hat.
  const before = await pg.evaluate(() => {
    const s = root.children.flatMap(function f(n) { return [n, ...(n.children||[]).flatMap(f)]; })
      .find(n => /Hours logged so far/.test(n.text));
    return { id: s.id, kids: s.children.length };
  });
  await pg.evaluate(() => {
    const sec = [...document.querySelectorAll('.node-row')].find(r =>
      /Hours logged so far/.test(r.querySelector('.node-content')?.innerText || ''));
    sec.querySelector(':scope > .addrow-affordance').click();
  });
  await settle(pg);
  const after = await pg.evaluate((id) => ({
    opened: !!document.querySelector('#io-card'),
    kids: nodeById(id).children.length,
  }), before.id);
  assert.ok(after.opened || after.kids > before.kids,
    'clicking the door opened its form or added a row, rather than doing nothing');
  await pg.close();
});

// #1240 phase 4 — the doors of the point you are LOOKING AT.
//
// Every "+ Add"/"+ Total"/"+ Check" door hangs off its PARENT's rendered row. The point you are
// looking at has no row in its own view (it is the masthead, or it is the document), so its doors
// had nowhere to hang and silently vanished. Measured on the pre-fix build by driving it:
//   zoom into "## Groceries"      -> its three doors disappeared
//   a shaped list at the top level -> never had them at all
// The zoom case is the P1 break: you zoom in to work on that exact list and its controls go away on
// arrival. This drives BOTH, plus the two negative cases, because "complete the set" onto a list
// that should stay door-free is its own bug.
test('#1240 the view parent keeps its doors when its row is not on screen', { skip: skip() }, async () => {
  const pg = await fresh();
  const doc = body => `<?xml version="1.0" encoding="UTF-8"?><opml version="2.0">` +
    `<head><title>Notes</title></head><body>${body}</body></opml>`;
  const rows = `<outline text="Aldi #august {prop cost: 92.4}"/><outline text="Lidl #august {prop cost: 40.1}"/>`;

  const view = (xml, zoom) => pg.evaluate(([x, z]) => {
    adoptDoc(fromOpml(x)); zoomRoot.home(); render();
    if (z) { zoomRoot.to(root.children[0].id); render(); }
    const bar = document.querySelector('#outline > .view-doors');
    return {
      row: [...document.querySelectorAll('.node-row .addrow-affordance')].map(e => e.textContent.trim()),
      view: bar ? [...bar.querySelectorAll('.addrow-affordance')].map(e => e.textContent.trim()) : [],
      label: bar ? bar.getAttribute('aria-label') : null,
    };
  }, [xml, zoom]);

  const zoomed = await view(doc(`<outline text="## Groceries">${rows}</outline>`), true);
  assert.ok(zoomed.view.includes('+ Add'),
    'zoomed into the list, its + Add must still be reachable: ' + JSON.stringify(zoomed));
  assert.ok(zoomed.view.includes('+ Total'), 'and the + Total it earned: ' + JSON.stringify(zoomed.view));
  assert.equal(zoomed.label, 'Add to Groceries',
    'the group names the point it acts on, with the heading markers stripped (not "## Groceries")');

  const top = await view(doc(rows), false);
  assert.ok(top.view.includes('+ Add') && top.view.includes('+ Total'),
    'a shaped list at the top level of a document earns its doors: ' + JSON.stringify(top));

  // Unchanged: a row that CAN host its doors still does, and the view adds no second copy.
  const nested = await view(doc(`<outline text="## Groceries">${rows}</outline>`), false);
  assert.ok(nested.row.includes('+ Add'), 'the row path is untouched');
  assert.deepEqual(nested.view, [], 'and the view does not duplicate what a row already carries');

  // The negative case. An ordinary prose outline must grow no chrome at all.
  const prose = await view(doc(`<outline text="Woke up late"/><outline text="Rewrote chapter one"/>`), false);
  assert.deepEqual(prose.view, [], 'ordinary prose at the top level stays door-free');

  // A door that renders and does nothing is the #1021 shape wearing a different hat.
  const acted = await pg.evaluate(() => {
    const bar = document.querySelector('#outline > .view-doors');
    return !!bar;
  });
  assert.ok(acted === false, 'prose left no bar behind to click');
});

// #1797: the spreadsheet user's first list is "Rent 1200 / Food 300 / Bus pass 60", plain numbers at
// the end of plain lines. No property, so no shape, so no door, and a hand-typed {= sum(cost)} said
// "check the property name" without ever naming the property. Drives the door end to end: it
// appears, it asks for the column name, one click converts every line and totals them, and ONE undo
// puts the plain lines back.
test('#1797 a list of label-number lines earns a + Total that names the column and totals it', { skip: skip() }, async () => {
  const pg = await fresh();
  const doc = body => `<?xml version="1.0" encoding="UTF-8"?><opml version="2.0">` +
    `<head><title>Notes</title></head><body>${body}</body></opml>`;
  const budget = head => doc(`<outline text="${head}"><outline text="Rent 1200"/><outline text="Food 300"/><outline text="Bus pass 60"/></outline>`);
  const doors = () => pg.evaluate(() => [...document.querySelectorAll('.node-row .addrow-affordance')].map(e => e.textContent.trim()));
  await pg.evaluate(x => { adoptDoc(fromOpml(x)); zoomRoot.home(); render(); }, budget('Budget'));
  assert.deepEqual(await doors(), ['+ Total'], 'a plain-bullet list of label-number lines earns exactly one door');

  await pg.click('.node-row .addrow-affordance');
  await pg.waitForSelector('#io-fld-key');
  assert.equal(await pg.inputValue('#io-fld-key'), 'amount', 'the column name defaults to amount');
  await pg.fill('#io-fld-key', 'cost');
  await pg.press('#io-fld-key', 'Enter');
  await settle(pg);
  const done = await pg.evaluate(() => {
    const b = root.children[0];
    return {
      props: b.children.map(c => (c.props || []).map(p => p.key + '=' + p.val).join()),
      raw: b.children.some(c => /\{prop/.test(c.text)),
      expr: (b.math || []).map(m => m.expr),
      shown: document.querySelector('.node-row .math-result')?.textContent,
    };
  });
  assert.deepEqual(done.props, ['cost=1200', 'cost=300', 'cost=60'], 'every line now carries its number as cost');
  assert.equal(done.raw, false, 'the {prop} shorthand promoted, no raw braces left in the text');
  assert.deepEqual(done.expr, ['sum(cost)'], 'the parent totals the new column');
  assert.match(done.shown || '', /1,?560/, 'and shows the total');

  await pg.evaluate(() => undo());
  const back = await pg.evaluate(() => root.children[0].children.map(c => c.text).concat(root.children[0].text));
  assert.deepEqual(back, ['Rent 1200', 'Food 300', 'Bus pass 60', 'Budget'], 'one undo restores the plain lines');

  // The empty-rollup tip on the same list names the door, not "check the property name".
  await pg.evaluate(x => { adoptDoc(fromOpml(x)); promoteLoadedShorthand(root); zoomRoot.home(); render(); }, budget('Budget {= sum(cost)}'));
  const tip = await pg.evaluate(() => document.querySelector('.math-empty')?.getAttribute('title') || '');
  assert.match(tip, /\+ Total/, 'the tip points at the door: ' + tip);
  // Submitting over an existing empty sum(cost) adopts it, so the column fills the pill already there.
  await pg.click('.node-row .addrow-affordance');
  await pg.waitForSelector('#io-fld-key');
  assert.equal(await pg.inputValue('#io-fld-key'), 'cost', 'the default is the column the empty pill asks for');
  await pg.press('#io-fld-key', 'Enter');
  await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children[0].math.map(m => m.expr)), ['sum(cost)'], 'no second sum pill');

  // Elsewhere the tip names the property door.
  await pg.evaluate(x => { adoptDoc(fromOpml(x)); promoteLoadedShorthand(root); zoomRoot.home(); render(); },
    doc(`<outline text="Budget {= sum(cost)}"><outline text="Rent"/><outline text="Food"/></outline>`));
  const tip2 = await pg.evaluate(() => document.querySelector('.math-empty')?.getAttribute('title') || '');
  assert.match(tip2, /\{prop cost: /, 'the generic tip shows how to give a point a cost: ' + tip2);
  assert.deepEqual(pageErrors, []);
});

// On paper a total goes at the end of its list; here a roll-up reads what is below it. Three of six people in one
// study wrote it there and were told "nothing matched". This follows what the app says instead, click by click.
const totalWrittenBesideItsRows = async (pg, press) => {
  await pg.evaluate(() => { setVerbosity('guided'); const n = mkNode('Budget'); root.children = [n]; buildIndex(root, null); markDirty(); render(); focusNode(n.id); });
  await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg); await pg.keyboard.press('Tab'); await settle(pg);
  for (const line of ['Train cost: 80', 'Guesthouse cost: 140', 'Total {= sum(cost)}']) { await pg.keyboard.type(line, { delay: 5 }); if (line[0] !== 'T' || line[1] === 'r') await pg.keyboard.press('Enter'); await settle(pg); }
  await pg.keyboard.press('Escape'); await settle(pg);
  const last = () => pg.locator('.node-content', { hasText: 'Total' }).last().locator('.math-roll');
  const says = async () => {   // what a click on the pill shows, which is also what hovering shows
    assert.match(await last().innerText(), /no cost below/);
    const title = await last().getAttribute('title');
    await press(last().locator('.math-result')); await settle(pg);
    const lede = (await pg.locator('#io-card .io-lede').innerText()).replaceAll('\u00a0', ' ');
    assert.ok(title.startsWith(lede), `the dialog gives the reason the pill does: ${lede}`);
    await pg.locator('#io-card .io-btn', { hasText: 'Cancel' }).click(); await settle(pg);
    return lede.replace('This pill reads the points below it, and the cost numbers are beside it. ', '');
  };
  assert.equal(await says(), 'Click each + property, then click + Total on Budget.');
  for (let i = 0; i < 2; i++) { await press(pg.locator('.addrow-affordance', { hasText: '+ property' }).first()); await settle(pg); }
  assert.equal(await says(), 'Click + Total on Budget.');
  await press(pg.locator('.addrow-affordance', { hasText: '+ Total' }).first()); await settle(pg);
  assert.match(await pg.locator('.math-roll .math-result').first().innerText(), /220/, 'and there the total is');
  assert.equal(await says(), 'Budget already totals them.');
};
test('a total written beside its rows says why it is empty and leads to one that works', { skip: skip() }, async () => {
  const pg = await fresh(); await totalWrittenBesideItsRows(pg, l => l.click());
  assert.deepEqual(pageErrors, []); await pg.close();
});
test('the same on a phone, where nothing hovers', { skip: skip() }, async () => {
  const pg = await touchPage(); await totalWrittenBesideItsRows(pg, l => l.tap());
  assert.deepEqual(pageErrors, []); await touchCtx.close();
});
// The sentence is a promise. This reads whatever is shown, does that and nothing else, and checks the number.
test('whatever an empty total says to do, doing it gives the total', { skip: skip() }, async () => {
  const pg = await fresh();
  const T = 'Total {= sum(cost)}', p = (...n) => n.map((v, i) => `Item${i} {prop cost: ${v}}`);
  const lists = { typed: [['Item cost: 80', 'Item cost: 140', T], 220], 'one typed': [['Item cost: 80', T], 80], stored: [[...p(80, 140), T], 220], 'one stored': [[...p(80), T], 80],
    mixed: [['Item cost: 80', ...p(140), T], 220], currency: [['Item cost: 80', 'Item cost: 5', 'Item cost: $140', T], 225], 'two spellings': [['Item {prop Cost: 80}', 'Item {prop cost: 140}', T], 220],
    'a word': [[...p(80, 140, 'tbd'), T], 220], average: [[...p(80, 140), 'Mean {= avg(cost)}'], 110], 'average, typed': [['Item cost: 80', 'Item cost: 140', 'Mean {= avg(cost)}'], 110],
    formula: [['Item cost: 80', 'Item cost: 140', 'With tax {= sum(cost) * 2}'], 440], 'two columns': [['A {prop cost: 80} {prop hours: 1}', 'B {prop cost: 140} {prop hours: 2}', T], 220],
    'a note under a row': [['Item {prop cost: 80}>a note', 'Item {prop cost: 140}', T], 220], 'the total first': [[T, ...p(80, 140)], 220], 'an average beside it': [[...p(80, 140), 'Average cost: {= avg(cost)}', T], 220], 'two keys typed': [['A qty: 2 cost: 80', 'B qty: 3 cost: 140', T], 220] };
  const bad = [];
  for (const tier of ['guided', 'standard', 'lean']) for (const parent of ['Budget', '## Budget', 'Budget {= sum(cost)}', 'Budget {= sum(cost) * 3}']) for (const [name, [rows, want]] of Object.entries(lists)) {
    const r = await pg.evaluate(async ({ tier, parent, rows }) => {
      const wait = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      closeIo(); setVerbosity(tier); const b = mkNode(parent); b.children = rows.map(t => { const [a, kid] = t.split('>'), n = mkNode(a); if (kid) n.children = [mkNode(kid)]; return n; });
      root.children = [b]; promoteLoadedShorthand(root); buildIndex(root, null); markDirty(); render(); document.activeElement?.blur(); await wait();
      const node = b.children.findLast(n => n.math?.length), rec = node.math[0], own = b.math?.length || 0;
      const door = label => [...document.querySelectorAll('.addrow-affordance')].filter(e => e.textContent === label && e.getBoundingClientRect().width);
      editMath(node, rec.key); await wait(); const said = ioCard.querySelector('.io-lede')?.textContent.replaceAll('\u00a0', ' ') || ''; closeIo();
      const steps = said.replace(/^.*?beside it\. /, '').replace(/\.$/, '').split(/, then /).map(s => s[0]?.toLowerCase() + s.slice(1));
      for (const s of steps) {
        const click = /^click (\+ Total.*?) on (.+)$/.exec(s);
        if (s === 'click each + property') { let d = door('+ property'); if (!d.length) return { said, fail: 'no + property' }; while ((d = door('+ property')).length) { d[0].click(); await wait(); } }
        else if (s.startsWith('make each one a property, like {prop cost: 80}')) { for (const c of b.children) c.text = c.text.replace(/cost: (\S+)$/, '{prop cost: $1}'); promoteLoadedShorthand(b); buildIndex(root, null); markDirty(); render(); }
        else if (click) { const d = door(click[1]); if (d.length !== 1 || click[2] !== 'Budget') return { said, fail: 'no ' + click[1] }; d[0].click(); }
        else if (s === 'put this formula on Budget') { b.text += ` {= ${rec.expr}}`; promoteLoadedShorthand(b); buildIndex(root, null); markDirty(); render(); }
        else if (!/^Budget (already )?totals them$/i.test(s)) return { said, fail: 'cannot follow: ' + s };
        await wait();
      }
      const pills = b.math || [], at = /totals them/.test(said) ? pills.find(m => /^sum\(cost\)$/.test(m.expr)) : pills.at(-1);
      const el = at && [...document.querySelectorAll('.math-roll')].find(e => e.dataset.key === at.key);
      return { said, got: el?.querySelector('.math-result')?.textContent, grew: pills.length - own };
    }, { tier, parent, rows });
    if (r.fail || Number(r.got) !== want) bad.push(`${tier}, ${parent}, ${name}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(bad, []);
  // A subtotal is about the points under it, whatever its neighbors hold.
  const sub = await pg.evaluate(() => { setVerbosity('guided'); const t = mkNode('Trip'), f = mkNode('Food {= sum(cost)}'); f.children = [mkNode('Lunch 12'), mkNode('Dinner 30')]; t.children = [mkNode('Hotel {prop cost: 140}'), f];
    root.children = [t]; promoteLoadedShorthand(root); buildIndex(root, null); markDirty(); render(); return [document.querySelector('.math-empty').title, document.querySelector('.math-empty-mark').textContent]; });
  assert.match(sub[0], /^The points below end in plain numbers.*Click \+ Total on this point/); assert.equal(sub[1], 'nothing matched');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('the first-pill tip does not congratulate an empty total, and still greets the next pill', { skip: skip() }, async () => {
  const pg = await fresh();
  const tips = await pg.evaluate(async () => {
    setVerbosity('guided'); const said = []; const real = flashHint; flashHint = m => { said.push(m); real(m); };
    try { localStorage.removeItem('ol_nudges'); } catch (_) {}
    const p = mkNode('Budget'), rows = ['Train cost: 80', 'Guesthouse cost: 140', 'Total ', 'Two '].map(t => mkNode(t));
    p.children = rows; root.children = [p]; buildIndex(root, null); markDirty(); render();
    const type = async (n, t) => { focusNode(n.id); document.execCommand('insertText', false, t); document.activeElement.blur(); await new Promise(r => setTimeout(r, 50)); };
    _nudgeBusyUntil = 0; await type(rows[2], '{= sum(cost)}'); await new Promise(r => setTimeout(r, 1500));
    _nudgeBusyUntil = 0; await type(rows[3], '{= 1 + 1}'); await new Promise(r => setTimeout(r, 1500));
    return said;
  });
  assert.deepEqual(tips.map(t => t.slice(0, 40)), ['Tip: this pill reads the points below it,'.slice(0, 40), 'Nice, that is a live pill. It recalculat']);
  await pg.close();
});

// #1937: in Guided, a total from the doors is edited through "What to add up", the formula behind a disclosure.
test('#1937 Guided edits a total through a picker without showing the formula; Standard is unchanged', { skip: skip() }, async () => {
  const pg = await fresh();
  const open = v => pg.evaluate(v => {
    verbosity = v;
    adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>N</title></head><body>' +
      '<outline text="Budget {= sum(cost)}"><outline text="Rent {prop cost: 1200} {prop hours: 3}"/>' +
      '<outline text="Food {prop cost: 300} {prop hours: 2}"/></outline></body></opml>'));
    promoteLoadedShorthand(root); zoomRoot.home(); render();
    const n = root.children[0]; editMath(n, n.math[0].key);
  }, v);
  const seen = () => pg.evaluate(() => ({
    picker: !!document.getElementById('io-fld-rollkey')?.checkVisibility(),
    options: [...document.querySelectorAll('#io-fld-rollkey option')].map(o => o.value),
    formula: !!document.getElementById('io-fld-expr')?.checkVisibility(),
    focus: document.activeElement.id,
  }));
  await open('guided');
  await settle(pg);
  const g = await seen();
  assert.deepEqual(g, { picker: true, options: ['cost', 'hours'], formula: false, focus: 'io-fld-rollkey' }, 'the picker leads and the formula box is not shown');
  await pg.selectOption('#io-fld-rollkey', 'hours');
  assert.equal((await seen()).formula, false, 'choosing never shows the formula box');
  assert.match(await pg.textContent('#io-card > .io-preview'), /=\s*5\b/, 'the preview totals the new property');
  await pg.press('#io-fld-rollkey', 'Enter');
  await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [root.children[0].math[0].expr, document.querySelector('.node-row .math-result')?.textContent]),
    ['sum(hours)', '5'], 'the total now adds up hours');

  // The formula stays one click away, and leaving the plain shape falls back to the box.
  await open('guided');
  await settle(pg);
  await pg.click('.io-disclose > summary');
  await pg.fill('#io-fld-expr', 'sum(cost) * 2');
  assert.deepEqual(await seen(), { picker: false, options: ['cost', 'hours'], formula: true, focus: 'io-fld-expr' }, 'a formula hides the picker');
  await pg.keyboard.press('Escape');
  await settle(pg);

  await open('standard');
  await settle(pg);
  assert.deepEqual(await seen(), { picker: false, options: [], formula: true, focus: 'io-fld-expr' }, 'Standard opens the Expression box as before');
  assert.equal(await pg.evaluate(() => document.querySelectorAll('#io-card .io-disclose').length), 0, 'and no disclosure');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1438 / UXP-329 — the KEYBOARD route to "add a row like these".
//
// The "+ Add" door was mouse-only: every affordance is tabindex="-1" with no keydown path, and
// driving Tab through the outline reaches `.node-content` and never a door. The guided-authoring
// proposal always specified the other half ("via `/` ... exactly like every other command") and it
// was never built: openAddRowForm had exactly ONE caller, the door itself. This check exists
// BECAUSE a source-pin cannot tell the difference -- a registered command that nothing routes looks
// identical in the source to one that works. So it types the verb like a user and watches.
test('#1438 /addrow opens the same form from the keyboard, and refuses out loud', { skip: skip() }, async () => {
  const pg = await fresh();
  const shaped = '<outline text="## Groceries">' +
    '<outline text="Aldi #august {prop cost: 92.4}"/><outline text="Lidl #august {prop cost: 40.1}"/></outline>';
  const load = body => pg.evaluate(x => {
    adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>N</title></head><body>' + x + '</body></opml>'));
    zoomRoot.home(); render();
  }, body);
  const caretInto = re => pg.evaluate(r => {
    const e = [...document.querySelectorAll('.node-content')].find(x => new RegExp(r).test(x.innerText));
    if (!e) throw new Error('no point matching ' + r);
    e.focus();
    const s = getSelection(), g = document.createRange();
    g.selectNodeContents(e); g.collapse(false); s.removeAllRanges(); s.addRange(g);
  }, re);
  // The form is a persistent container, so presence is NOT openness -- it is always in the DOM.
  // Measured the hard way: an earlier probe read `!!querySelector('#io-card')` and called a closed
  // dialog open. Openness is laid out AND carrying text.
  const state = () => pg.evaluate(() => {
    const c = document.querySelector('#io-card');
    const open = !!(c && c.offsetParent !== null && c.innerText.trim());
    return { open, title: open ? c.innerText.split('\n')[0] : null,
             said: (document.getElementById('flash-hint')?.innerText || '').trim() || null };
  });
  const type = async () => {
    await pg.keyboard.type(' /addrow'); await settle(pg);
    await pg.keyboard.press('Enter');  await settle(pg);
  };

  // From a ROW inside the list.
  await load(shaped); await caretInto('Aldi'); await type();
  let s = await state();
  assert.ok(s.open, 'typing /addrow from a row must open the add form');
  assert.match(s.title, /Groceries/, 'and it targets the list, not the row: ' + JSON.stringify(s.title));

  // From the CONTAINER itself — the other caret position a user can be in.
  await pg.keyboard.press('Escape'); await settle(pg);
  await load(shaped); await caretInto('Groceries'); await type();
  assert.ok((await state()).open, 'and from the heading above the list');

  // P4, both refusals. They are DIFFERENT reasons and must not collapse into one:
  // "there is no list here" is not "these points share no shape".
  await pg.keyboard.press('Escape'); await settle(pg);
  // A coaching tip queued by the opens above yields 1.5 s and would land on top of the refusal.
  await waitFn(pg, () => Date.now() >= _nudgeBusyUntil);
  await load('<outline text="just one thought"/>'); await caretInto('one thought'); await type();
  s = await state();
  assert.equal(s.open, false, 'a lone point is not a list, so no form');
  assert.match(s.said || '', /caret in a list/, 'and it says so rather than no-opping: ' + JSON.stringify(s.said));

  await pg.keyboard.press('Escape'); await settle(pg);
  await load('<outline text="Alpha"/><outline text="Beta"/>'); await caretInto('Alpha'); await type();
  s = await state();
  assert.equal(s.open, false, 'two points sharing no shape earn no form');
  assert.match(s.said || '', /share a shape/, 'with the OTHER reason, not the same one: ' + JSON.stringify(s.said));
});

browserModules.register('autosave-scheduling', registerAutosaveSchedulingTests, { skip, fresh, waitFn, getPageErrors });

browserModules.register('folder-delete', registerFolderDeleteTests, { skip, swOrigin, newTestContext, bootIn, waitFn });
browserModules.register('folder-creation', registerFolderCreationTests, { skip, swOrigin, newTestContext, bootIn, waitFn });
browserModules.register('folder-conflicts', registerFolderConflictsTests, { swOrigin, fresh, skip, waitFn, getPageErrors, newTestContext, bootIn });

browserModules.register('folder-reopen', registerFolderReopenTests, { skip, fresh, waitFn, swOrigin, settle, getPageErrors });

browserModules.register('standalone-save', registerStandaloneSaveTests, { skip, fresh });

browserModules.register('folder-reconnect', registerFolderReconnectTests, { skip, swOrigin, fresh, waitFn, getPageErrors });

browserModules.register('storage-handoff', registerStorageHandoffTests, { skip, swOrigin, waitFn, fresh, newTestContext, getPageErrors });
browserModules.register('recovery-revisions', registerRecoveryRevisionTests, { skip, swOrigin, waitFn, newTestContext });

// #1443 — the fix must not demote an INHERITED-tag match to a context row.
//
// The cheap version of this fix (pass '' everywhere) is 43% faster and WRONG: `self` decides whether
// a row renders as a real match or as surrounding context, so a node matching only through an
// ancestor's tag would silently become context. A 25k synthetic fixture cannot see it — every row
// there matches directly. This is the fixture that can.
test('#1443 a point that matches only by an inherited tag is still a match', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>N</title></head><body>' +
      '<outline text="Session one #campaign">' +
      '<outline text="Alder the smith"/><outline text="Bram the cooper"/></outline>' +
      '<outline text="Shopping list"><outline text="bread"/></outline></body></opml>'));
    zoomRoot.home(); render();
    applySearch('#campaign');
    const out = flatRows.map(x => ({ text: x.node.text, hl: !!x.highlight }));
    applySearch('');
    return out;
  });
  const byText = t => r.find(x => x.text.startsWith(t));
  assert.ok(byText('Alder'), 'the inheriting child is in the results at all');
  assert.equal(byText('Alder').hl, true,
    'Alder carries no tag of its own and must still count as a MATCH, not context');
  assert.equal(byText('Bram').hl, true, 'and so must its sibling');
  assert.equal(byText('Session one').hl, true, 'as must the point that owns the tag');
  assert.equal(r.length, 3, 'and the untagged branch stays out entirely');
});

// #1581: is:failing read its variables from a snapshot taken when a ROW painted. The filter runs
// before any row exists, and a filter showing nothing paints nothing, so a budget the check reads
// could drop and the list stayed empty through every render, undo and redo. Driven on 01145bc.
async function budgetDoc(pg) {
  await pg.evaluate(() => {
    const d = mkNode('Budget {limit := 100}');
    const plan = mkNode('Plan'); setCheckProp(plan, 'sum(cost) <= limit');
    const kid = mkNode('Item'); setProp(kid, 'cost', '50');
    plan.children = [kid]; root.children = [d, plan];
    promoteLoadedShorthand(root); buildIndex(root, null); resetDocCaches(); markDirty(); render();
  });
}
test('#1581 is:failing answers from the variables as they are now, even when it showed no rows', { skip: skip() }, async () => {
  const pg = await fresh();
  await budgetDoc(pg);
  const r = await pg.evaluate(() => {
    const shown = () => flatRows.map(x => x.node.text);
    applySearch('is:failing');
    const before = shown();
    pushUndo(); root.children[0].vars[0].expr = '10'; markDirty(); render();
    const dropped = shown();
    undo(); const undone = shown();
    redo(); const redone = shown();
    applySearch('is:passing'); const passing = shown();
    applySearch('');
    return { before, dropped, undone, redone, passing };
  });
  assert.deepEqual(r.before, [], 'baseline: 50 <= 100 is not failing');
  assert.deepEqual(r.dropped, ['Plan'], 'the limit dropped to 10, so the check fails and is:failing must show it');
  assert.deepEqual(r.undone, [], 'undo puts the limit back, and the list must follow');
  assert.deepEqual(r.redone, ['Plan'], 'and redo brings it back again');
  assert.deepEqual(r.passing, [], 'is:passing must not list a failing check');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1581 reopening a copy of the file is silent about checks; undo still announces its flip', { skip: skip() }, async () => {
  const pg = await fresh();
  await budgetDoc(pg);
  const r = await pg.evaluate(() => {
    const said = [];
    const orig = window.announce;
    window.announce = (m, ...rest) => { said.push(m); return orig(m, ...rest); };
    const take = () => said.splice(0).filter(m => /^Check /.test(m));
    // the same document saved with a lower limit: same ids, a verdict the user never saw change
    const copy = JSON.parse(JSON.stringify(root)); copy.children[0].vars[0].expr = '10';
    adoptDoc(copy, { fileName: 'copy.opml' });
    const opened = take();
    pushUndo(); root.children[0].vars[0].expr = '100'; markDirty(); render();
    const edited = take();
    undo(); const undone = take();
    window.announce = orig;
    return { opened, edited, undone };
  });
  assert.deepEqual(r.opened, [], 'opening a document must not announce a flip against the previous one');
  assert.deepEqual(r.edited, ['Check passing on Plan'], 'an edit that flips the check is announced');
  assert.deepEqual(r.undone, ['Check failing on Plan'], 'and so is the undo of it, so the memory must survive resetDocCaches');
  await pg.close();
});

test('#1609 adopting several malformed dates shows one summary and keeps their braces literal', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const said = [];
    const original = window.announce;
    window.announce = (message, ...args) => { said.push(message); return original(message, ...args); };
    const doc = mkRoot();
    doc.children = [mkNode('{date due: bad-one}'), mkNode('{date start: bad-two}')];
    adoptDoc(doc, { fileName: 'bad-dates.opml' });
    window.announce = original;
    return { said: said.filter(message => /Not valid dates:/.test(message)),
      text: root.children.map(node => node.text), toast: document.querySelector('#flash-hint')?.textContent || '' };
  });
  assert.deepEqual(r.said, ['Not valid dates: bad-one, bad-two. ' + await pg.evaluate(() => dateFormsHint())],
    'adoption announces one aggregated summary');
  assert.deepEqual(r.text, ['{date due: bad-one}', '{date start: bad-two}'], 'the malformed braces remain literal');
  assert.equal(r.toast, r.said[0], 'the visible toast is the same single summary');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1834: a malformed sidecar used to vanish at load with no word, and the next save made it permanent.
// #1842: a file from a newer build lost the attributes and head elements this build did not know.
test('#1834 #1842 a malformed sidecar is named on open, and a newer build\'s data survives the save', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const said = [];
    const original = window.announce;
    window.announce = (message, ...args) => { said.push(message); return original(message, ...args); };
    adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>N</title><_format>999</_format><_boards>[1]</_boards></head><body>'
      + '<outline text="a [[dice:d1]]" _dice="[{broken" _id="a"/><outline text="b [[dice:d2]]" _dice="{}" _id="b"/>'
      + '<outline text="c" _gallery="{&quot;kind&quot;:&quot;wall&quot;}" _id="c"/></body></opml>'), { fileName: 'n.opml' });
    window.announce = original;
    const saved = toOpml(root);
    return { said: said.filter(m => /saved by a newer version|could not be read/.test(m)), saved };
  });
  assert.deepEqual(r.said, ['This file was saved by a newer version of Pointliner. Reload the page to update before editing, or its newer settings may be lost.'
    + ' Some saved data in this file could not be read and does not show here: _dice on 2 points. Keep a copy of the original file.'], 'one message names both');
  assert.ok(r.saved.includes('_gallery="{&quot;kind&quot;:&quot;wall&quot;}"'), 'the newer attribute reaches the next save');
  assert.ok(r.saved.includes('<_boards>[1]</_boards>'), 'and so does the newer head element');
  const clean = await pg.evaluate(() => {
    const said = []; const original = window.announce;
    window.announce = (m, ...a) => { said.push(m); return original(m, ...a); };
    adoptDoc(fromOpml(toOpml(root)), { fileName: 'n.opml' });
    window.announce = original;
    return said.filter(m => /could not be read/.test(m));
  });
  assert.deepEqual(clean, [], 'a file this build wrote opens without a message');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// 12. import formats -- the sniff picks the right PARSER, and the import reaches the doc store.
// A source pin cannot see this class: `indexOf('sniffBibtex') < indexOf('sniffDelimited')` stayed
// green with the branch disabled (`false && sniffBibtex(text)`), because the substring never moved.
// And the hazard is live -- sniffDelimited claims a plain .bib -- so a wrong order silently lands
// every citation as a spreadsheet row. This drives the real door and asserts on what ARRIVED.
test('#1265 a pasted .bib imports as references, and its citations reach the footnote store', { skip: skip() }, async () => {
  const pg = await fresh();
  const BIB = [
    '@article{smith2020,',
    '  author  = {Smith, Jane and Doe, John},',
    '  title   = {A Study of {DNA} Things},',
    '  journal = {Journal of Things},',
    '  year    = {2020}',
    '}',
    '@book{muller-2019,',
    '  author    = {M{\\"u}ller, Anna},',
    '  title     = {Origins of Everything},',
    '  publisher = "Big Press",',
    '  year      = {2019}',
    '}',
  ].join('\n');

  const before = await pg.evaluate(() => (root.footnotes || []).length);
  await pg.click('#logo-btn');                       // the real File menu, then the real door
  await settle(pg);
  await pg.click('#btn-import');
  await settle(pg);
  await pg.fill('#io-import-paste', BIB);
  // the footer's commit button, by its visible label -- not by calling doImport ourselves
  await pg.evaluate(() => [...document.querySelectorAll('#io-card button')]
    .find(b => /Add pasted points/.test(b.textContent)).click());
  await settle(pg);

  const got = await pg.evaluate(() => {
    const sec = root.children.find(n => /Imported references/.test(n.text || ''));
    const kid = sec && sec.children[0];
    return {
      section: sec ? sec.text : null,
      anyTable: root.children.some(n => /Imported table/.test(n.text || '')),
      kids: sec ? sec.children.length : 0,
      kidText: kid ? kid.text : '',
      kidProps: kid ? (kid.props || []).map(p => p.key + '=' + p.val) : [],
      store: (root.footnotes || []).map(f => f.text),
      // the marker must now hold a STORE id, not the raw cite key: that is the lift having run
      markerIsStoreId: kid ? (root.footnotes || []).some(f => kid.text.includes('[^' + f.id + ']')) : false,
      rendered: [...document.querySelectorAll('.node-content')]
        .some(el => /A Study of DNA Things/.test(el.innerText || '')),
      sups: document.querySelectorAll('.fn-ref').length,
    };
  });

  assert.equal(got.section, '## Imported references', 'the .bib landed as a references section');
  assert.equal(got.anyTable, false, 'and NOT as a spreadsheet table (the sniff order held)');
  assert.equal(got.kids, 2, 'one point per entry');
  assert.ok(got.rendered, 'the reference is on screen, with its LaTeX resolved to real characters');
  assert.ok(got.markerIsStoreId,
    'the [^key] marker was remapped to a doc-store id: the footnote lift ran on insert');
  assert.equal(got.store.length - before, 2, 'both citations reached the document footnote store');
  assert.ok(got.store.some(t => /Smith, Jane; Doe, John\. A Study of DNA Things\./.test(t)),
    'and the store holds the citation, not the raw BibTeX');
  assert.ok(got.store.some(t => /Müller, Anna/.test(t)), 'including the one whose author was spelled in LaTeX');
  assert.ok(got.sups >= 2, 'each reference renders a real footnote marker');
  // the cite key is the identity that has to survive the trip out of her reference manager
  assert.ok(got.kidProps.includes('cite=smith2020'), 'the cite key promoted to a real property');
  assert.ok(got.kidProps.includes('year=2020'), 'and the year, so a reading list can sort by it');
  assert.deepEqual(pageErrors, [], 'no page errors during the import');
});

// 13. the math pill's DIAGNOSIS, not just its number. #1449 was invisible to every unit test: the
// pure cores were all correct and fully pinned, and the defect lived in which core the renderer
// ASKED. {= max("due:overdue", cost)} read "#ERR (divide by zero)" when nothing had divided --
// ±Infinity is the identity of an empty extremal, and firstEmptyRollup's regex could not see the
// quoted-search form. A wrong diagnosis sends a user hunting a division that does not exist.
test('#1449 an empty min/max over a search reads "nothing matched", not "divide by zero"', { skip: skip() }, async () => {
  const pg = await fresh();
  const got = await pg.evaluate(() => {
    const lines = [
      '{= max("due:overdue", cost)}',   // the guide's own `rollups` example
      '{= min("due:overdue", cost)}',
      '{= max(cost)}',                  // the BARE sibling: the treatment being matched
      '{= sum("due:overdue", cost)}',   // sum keeps its own "0 in scope" cue
      '{= 1/0}',                        // a REAL divide by zero must keep saying so
    ];
    root.children = lines.map(t => mkNode(t));
    promoteLoadedShorthand(root); buildIndex(root, null); markDirty(); render();
    const els = [...document.querySelectorAll('.node-content[data-id]')];
    return root.children.map((n, i) => ({
      src: lines[i],
      text: (els.find(e => e.dataset.id === n.id) || {}).innerText || '',
    }));
  });
  const by = s => got.find(g => g.src === s).text;

  for (const s of ['{= max("due:overdue", cost)}', '{= min("due:overdue", cost)}']) {
    assert.ok(/nothing matched/.test(by(s)), `${s} should say nothing matched, got: ${JSON.stringify(by(s))}`);
    assert.ok(!/divide by zero/.test(by(s)), `${s} must not claim a division that never happened`);
  }
  // the whole point is that the two forms of the SAME question now answer alike
  assert.ok(/nothing matched/.test(by('{= max(cost)}')), 'the bare form still carries the cue');
  assert.ok(/∞/.test(by('{= max("due:overdue", cost)}')),
    'and still shows the identity value, exactly as the bare form does');
  assert.ok(/0 in scope/.test(by('{= sum("due:overdue", cost)}')), 'sum keeps its own distinct cue');
  assert.ok(/divide by zero/.test(by('{= 1/0}')), 'a genuine n/0 is still called a divide by zero');
});

test('Component families: clocks, meters and actions keep their body scale inside headings', { skip: skip() }, async () => {
  const pg = await fresh();
  const readings = await pg.evaluate(() => {
    const text = 'Health [o 2/6] {meter: hp/10} {hp -= 1}';
    root.children = [mkNode('{hp := 4}'), mkNode(text), mkNode('# ' + text)];
    promoteLoadedShorthand(root); buildIndex(root); markDirty(); render();
    return root.children.slice(1).map((n, i) => {
      const row = document.querySelector('.node-content[data-id="' + n.id + '"]');
      const scope = i ? row.querySelector('.md-h') : row;
      return ['.clock', '.meter', '.act-pill'].map(sel => {
        const el = scope.querySelector(sel), s = getComputedStyle(el);
        return [parseFloat(s.fontSize), s.fontFamily, s.fontWeight, el.getAttribute('role')];
      });
    });
  });
  const [body, heading] = readings;
  assert.deepEqual(heading, body);
  assert.equal(new Set(body.map(v => v[0])).size, 1);
  assert.deepEqual(body.map(v => v[3]), ['button', null, 'button']);
  await pg.close();
});

test('Component families: dismissing a dock returns its keyboard user to the row, not a reopened editor', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const dock of ['fn', 'bl']) {
    await pg.evaluate(dock => {
      commitActiveEdit();
      const n = mkNode(dock === 'fn' ? 'Note [^src]' : 'Note');
      root.footnotes = [{ id: 'src', text: 'Source' }];
      root.children = [n, mkNode('See [[#' + n.id + ']]')];
      buildIndex(root); markDirty(); render();
      document.querySelector('.node-content').focus();
    }, dock);
    await settle(pg);
    const panel = pg.locator('#' + dock + '-panel');
    const button = panel.getByRole('button', { name: /^Close / });
    assert.ok(await button.isVisible(), dock + ' exposes a named close control on focus');
    await button.focus();
    await pg.keyboard.press('Enter');
    await settle(pg);
    assert.equal(await panel.evaluate(el => el.classList.contains('on')), false, dock + ' hides');
    assert.deepEqual(await pg.evaluate(() => [document.activeElement.id, pointSelection.cursor === root.children[0].id]), ['vlist', true], dock + ' returns to the row');
  }
  await pg.close();
});

// 14. a meter driven by a VARIABLE. Reported from real use: `{hp := 4}` + `{meter: hp/100}` drew a
// bare red {meter?}. resolveMeter's var branch read `.value ?? .rolled` off collectVars, which is a
// flat name → value map, so it was NaN for every variable and the branch was dead. Driven, not pinned:
// the pure core was reachable all along, and what was broken was the value it was handed.
test('#1451 a meter reads a declared variable, and a property still wins over one', { skip: skip() }, async () => {
  const pg = await fresh();
  const got = await pg.evaluate(() => {
    const shot = (kids) => {
      root.children = kids.map(t => mkNode(t));
      promoteLoadedShorthand(root); buildIndex(root, null); markDirty(); render();
      const els = [...document.querySelectorAll('.node-content[data-id]')];
      const last = root.children[root.children.length - 1];
      const el = els.find(e => e.dataset.id === last.id);
      const meter = el && el.querySelector('.meter');
      return { text: el ? el.innerText : '', aria: meter ? meter.getAttribute('aria-label') : null,
               bad: !!(el && el.querySelector('.meter-bad')) };
    };
    return {
      user:  shot(['{hp := 4}', '{meter: hp/100}']),                       // the reported case
      both:  shot(['{hp := 4}{hpmax := 100}', '{meter: hp/hpmax}']),
      pool:  shot(['{hp := 3}', '{meter: hp/5 hearts}']),                  // icons carry no innerText
      prop:  shot(['P {prop hp: 4}{prop hpmax: 100} {meter: hp/hpmax}']),  // must be unchanged
      text:  shot(['{tone := warm}', '{meter: tone/100}']),                // must still refuse
      none:  shot(['{meter: nope/100}']),
      // #1451b: the BRACED var form, and the guide's own {meter: {done}/{goal}}. These break on the
      // LOAD path only: promotion used to descend into the meter body and rewrite {hp} to a
      // [[var:…]] token, so a saved document rendered {meter?} on reopen while it looked fine when
      // first typed. shot() promotes exactly as a load does, which is what exposes it.
      braced: shot(['{hp := 4}', '{meter: {hp}/100}']),
      guide:  shot(['{done := 3}{goal := 10}', '{meter: {done}/{goal}}']),
      prose:  shot(['{just prose holding {2d6} inside}']),   // prose braces must STILL come alive
    };
  });
  assert.equal(got.user.bad, false, 'the reported case must not render the {meter?} marker');
  assert.ok(/4\/100/.test(got.user.text), `a variable drives the bar, got: ${JSON.stringify(got.user.text)}`);
  assert.ok(/4\/100/.test(got.both.text), 'both sides may be variables');
  // the pool style draws Font Awesome glyphs, which have no text at all -- assert the accessible name
  assert.ok(/3 of 5 filled/.test(got.pool.aria || ''), `a variable drives a pool too, aria: ${got.pool.aria}`);
  assert.ok(/4\/100/.test(got.prop.text), 'the property form is unchanged');
  assert.equal(got.text.bad, true, 'a TEXT variable still refuses rather than drawing a wrong bar');
  assert.equal(got.none.bad, true, 'a name resolving nowhere still refuses');
  assert.ok(/declare it as a variable/.test(got.none.aria || ''), 'and the refusal offers both doors');
  assert.equal(got.braced.bad, false, 'the braced var form survives a load-path promote');
  assert.ok(/4\/100/.test(got.braced.text), 'and resolves');
  assert.ok(/3\/10/.test(got.guide.text), "the guide's own {meter: {done}/{goal}} renders");
  assert.ok(/\{meter: \{done\}\/\{goal\}\}/.test(got.guide.text) === false, 'it is a bar, not literal text');
  // the anti-shred widening must not stop PROSE braces from bringing an inner pill alive
  assert.ok(/\d/.test(got.prose.text) && !/2d6/.test(got.prose.text),
    'a {2d6} inside prose braces still promotes, so the widened rule did not over-reach');
});

// 15. THE CONCEPT-GUIDE SWEEP — every example the guide teaches, rendered in the real app.
//
// The guide is a promise: "type this, get that". Nothing checked it, and two shipped bugs lived
// exactly there (#1449's rollup, #1451's meter), each in an example a reader would copy verbatim.
//
// The trick is CONTEXT. A first pass rendered every example into an EMPTY document, so an example
// that merely needed a variable was indistinguishable from one that was broken -- 162 of 197 "failed"
// and a real meter bug was dismissed as noise inside that pile. This provisions first: every
// identifier an example mentions is declared as a document variable AND as a property on the host
// and on two child rows, so scoped reads and rollups both find real values. Only then is a failure
// a failure, and the count drops from 162 to a handful.
//
// What it asserts is the app's OWN failure chrome (.meter-bad / .math-err / .math-bad /
// .brace-attempt) -- never a raw-text heuristic, which is what made the first pass so noisy.
// The allow-list is EMPTY, and getting it there was the work. Six of its seven entries were the
// harness's fault, not the app's: five needed a KIND the flat provisioner could not invent (a
// distribution for percentile, a dice literal, custom units for convert, a named base for a dotted
// ref), and one — {= Orc.HP + 5} — failed only because the harness promoted BEFORE buildIndex, so a
// base's row variables did not exist yet at promotion time. The seventh was a real guide error, fixed
// in index.html: {= simulate(2000, atk, >= ac)} used a VARIABLE as the die, which simulate does not
// take, while its own description says "thresholds can be declared variables" (the threshold works).
// Keep this empty. An entry here is a promise the guide makes and the app does not keep.
const GUIDE_NEEDS_RICHER_SETUP = new Map([]);

test('#1452 every concept-guide example renders, once its context exists', { skip: skip() }, async () => {
  const pg = await fresh();
  const got = await pg.evaluate(() => {
    const listed = GUIDE.flatMap(e => (e.examples || []).map(x => ({ id: e.id, syn: x.syn })))
      .filter(x => /[{[]/.test(x.syn));
    // ALSO the prose. An entry's BODY shows syntax too ("widen it with sum(cost, document)"), and
    // that half was never checked -- an example list can be perfect while the paragraph above it
    // promises something the app does not do. Braces are the honest extraction: a {…} in guide prose
    // is unambiguously syntax being shown. Backticked spans and bare name(…) runs were measured and
    // rejected as too noisy -- the guide backticks single characters ({, /, @) and prose swallows
    // parentheses ("date (when any child carries a due date)"), so both manufacture fake failures.
    const seen = new Set(listed.map(x => x.syn));
    // Not every brace in prose is something to TYPE. Three generic rules cover most of it, because
    // each follows a convention the app or the writing already keeps:
    //   • `…?}` is the app's OWN unresolved-marker convention ({meter?}, {cond?}) — prose quotes those
    //     when explaining what a failure looks like, so "typing" one is meaningless.
    //   • an ellipsis is a placeholder for the part being discussed ({= …}), never a literal.
    //   • a whitespace-only brace is punctuation in a sentence ("use { } not [ ]").
    const notSyntax = (s) => /\?\}$/.test(s) || /\.\.\.|…/.test(s) || !s.slice(1, -1).trim();
    // and three that need naming, because no rule catches them without also eating real syntax
    const PROSE_NOT_SYNTAX = new Map([
      ['{vs ac}', 'a sentence fragment ("or one of your own variables, like {vs ac}"), not a whole pill'],
      ['{= simulate(N, roll, over a bar)}', 'a prose SIGNATURE — N and "over a bar" are placeholders'],
      ['{= (5 to 10) * 2}', 'a deliberate COUNTER-example: the prose says it fails, and it does'],
    ]);
    const prose = [];
    for (const e of GUIDE) {
      for (const m of String(e.body || '').matchAll(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g)) {
        if (seen.has(m[0]) || notSyntax(m[0]) || PROSE_NOT_SYNTAX.has(m[0])) continue;
        seen.add(m[0]); prose.push({ id: e.id + ':body', syn: m[0] });
      }
    }
    const examples = listed.concat(prose);
    // RESERVED = only what would BREAK if declared (functions, scope words, style words, artifact
    // keywords). Everything else is a user DATA name and gets provisioned. Reserving an ordinary
    // name like `a`, `x`, `due` or `done` starves the example under test and manufactures a failure
    // that reads like an app bug -- that mistake cost a full pass, so the list stays deliberately tight.
    const reserved = new Set([
      ...Object.keys(typeof FN1 !== 'undefined' ? FN1 : {}),
      ...Object.keys(typeof FN2 !== 'undefined' ? FN2 : {}),
      ...Object.keys(typeof FN3 !== 'undefined' ? FN3 : {}),
      'sum','avg','count','min','max','and','or','if','words','simulate','percentile','chanceover','chanceunder','face',
      'self','children','subtree','document','doc','folder','notes','true','false','pi','e',
      'meter','roll','rule','shuffle','cycle','once','stopping','markov','oracle','query','prop','date',
      'is','has','tag','hearts','stars','blocks','dots','likely','unlikely','even',
      'cap','title','upper','lower','s','ed','poss','ord','png','url','alt','http','https','md','opml','csv','to',
    ]);
    const namesIn = (syn) => [...new Set((syn.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []))]
      .filter(n => !reserved.has(n.toLowerCase()) && !/^\d/.test(n));

    const MARKERS = '.meter-bad, .math-err, .math-bad, .brace-attempt';
    const failed = [];
    for (const ex of examples) {
      const syn = ex.syn;
      // ── provision by KIND. A flat "every name is the number 12" is not enough: percentile needs an
      // UNCERTAIN value, convert needs declared UNITS, a dotted ref needs a BASE whose rows declare
      // Row.Column variables. Giving the wrong kind produces the app's correct complaint about the
      // kind, which reads exactly like a bug.
      const dists = [
        ...[...syn.matchAll(/\b(?:percentile|chanceover|chanceunder)\s*\(\s*([A-Za-z_]\w*)/g)].map(m => m[1]),
        // a BARE brace doing arithmetic ({cost * 2}) is only meaningful for an UNCERTAIN value —
        // a plain number needs {= cost * 2}. So the shape itself names the kind. Unless the brace
        // holds a DIE: {str+1d20} is a roll with a modifier first (G1), and its name is a number.
        ...[...syn.matchAll(/\{\s*([A-Za-z_]\w*)\s*[*/+-][^{}]*\}/g)]
          .filter(m => !/(?<![\w.])\d*d(?:\d+|[fF])/.test(m[0])).map(m => m[1]),
      ];
      // #tags an example rolls or searches over need points that actually carry them
      const tags = [...new Set([...syn.matchAll(/#([A-Za-z][\w-]*)/g)].map(m => m[1]))];
      const units = [...syn.matchAll(/\bconvert\s*\(\s*[^,]+,\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)/g)].flatMap(m => [m[1], m[2]]);
      const dotted = [...syn.matchAll(/\b([A-Z][A-Za-z0-9_]*)\.([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?/g)]
        .map(m => ({ a: m[1], b: m[2], c: m[3] }));
      const aggBase = /\b(?:sum|avg|count|min|max)\s*\(\s*([A-Z][A-Za-z0-9_]*)\.([A-Za-z_]\w*)\s*\)/.exec(syn);
      // G5: face(c, n) reads the DICE of a captured roll, so its name must hold a roll, not 12
      const rolls = [...syn.matchAll(/\bface\s*\(\s*([A-Za-z_]\w*)/g)].map(m => m[1]);
      const typed = new Set([...dists, ...units, ...rolls, ...dotted.flatMap(d => [d.a, d.b, d.c].filter(Boolean))]);
      const names = namesIn(syn).filter(n => !typed.has(n));

      const props = names.map(n => `{prop ${n}: 12}`).join(' ');
      const host = mkNode('Host ' + props);
      host.children = [mkNode('Row A ' + props), mkNode('Row B ' + props)];
      const target = mkNode(syn);
      host.children.push(target);
      const decls = [...names.map(n => `{${n} := 12}`), ...dists.map(n => `{${n} := 100 to 200}`), ...rolls.map(n => `{${n} := 2d10}`)].join('');
      root.children = [mkNode(decls || 'ctx')];
      // two tagged points per tag: enough for a roll to pick and a query to match
      for (const t of tags) { root.children.push(mkNode(`Ana #${t}`), mkNode(`Bo #${t}`)); }
      // a query or roll over is:todo / is:done needs points in those STATES, not just tagged ones
      if (/\bis:(?:todo|done)\b/.test(syn)) root.children.push(mkNode('- [ ] Open task'), mkNode('- [x] Closed task'));
      // custom units: the app's own stored shape, one private dimension so no built-in is shadowed
      if (units.length) {
        const u = {}; units.forEach((n, k) => { u[n.toLowerCase()] = { dim: 'guidesweep', ratio: Math.pow(10, k) }; });
        root.units = normalizeUnits(u) || undefined;
      } else root.units = undefined;
      // a base whose rows declare Row.Column variables (named, when the ref is 3-segment or an aggregate)
      if (dotted.length) {
        const named = aggBase ? aggBase[1] : (dotted.find(d => d.c) || {}).a;
        const rowName = aggBase ? 'Orc' : (dotted[0].c ? dotted[0].b : dotted[0].a);
        const col = aggBase ? aggBase[2] : (dotted[0].c || dotted[0].b);
        const b = mkNode(`| Name | ${col} |\n| --- | --- |\n| ${rowName} | 12 |\n| Goblin | 7 |`, 'base');
        b.varbase = named ? { name: named } : {};
        root.children.push(b);
      }
      root.children.push(host);
      try {
        // markDirty FIRST: collectVars is cached on _varsVer, and this loop reuses one page, so
        // without invalidation every example after the first asks a STALE cache whether a name is
        // known — and a perfectly good base looks broken. Then buildIndex, because a base's row
        // variables must exist before promotion asks. Both orderings cost a pass to find.
        markDirty(); buildIndex(root, null); promoteLoadedShorthand(root); buildIndex(root, null); render();
      } catch (e) {
        failed.push({ syn: ex.syn, id: ex.id, why: 'THREW ' + String(e).slice(0, 60) });
        continue;
      }
      const el = [...document.querySelectorAll('.node-content[data-id]')].find(e => e.dataset.id === target.id);
      if (!el) { failed.push({ syn: ex.syn, id: ex.id, why: 'never rendered' }); continue; }
      const mark = el.querySelector(MARKERS);
      if (mark) failed.push({ syn: ex.syn, id: ex.id, why: mark.className, text: el.innerText.replace(/\n/g, ' | ').slice(0, 60) });
      // THE SECOND SIGNAL, and the one a marker cannot give. An example can fail SILENTLY: the brace
      // simply never promotes and the reader is left looking at the recipe instead of the result, with
      // no error anywhere. That is how {meter: {done}/{goal}} hid, and a marker sweep alone is blind
      // to it. Once context is provisioned, a brace still visible in the RENDERED text is a broken
      // promise -- the example said "type this, get that" and delivered the this.
      else if (/\{[^}]*\}/.test(el.innerText)) {
        failed.push({ syn: ex.syn, id: ex.id, why: 'rendered as literal text (never promoted)',
                      text: el.innerText.replace(/\n/g, ' | ').slice(0, 60) });
      }
    }
    return { total: examples.length, failed };
  });

  assert.ok(got.total > 150, `the sweep must actually find the guide's examples, got ${got.total}`);
  const unexpected = got.failed.filter(f => !GUIDE_NEEDS_RICHER_SETUP.has(f.syn));
  assert.deepEqual(unexpected.map(f => `[${f.id}] ${f.syn} -> ${f.why} ${f.text || ''}`), [],
    'a guide example renders a failure marker even with its context provisioned. Either the example ' +
    'is wrong, the feature is broken, or it needs setup beyond names (then add it to ' +
    'GUIDE_NEEDS_RICHER_SETUP with the reason)');
  // the allow-list is a live list, not a dumping ground: an entry that starts working must leave it
  const fixed = [...GUIDE_NEEDS_RICHER_SETUP.keys()].filter(s => !got.failed.some(f => f.syn === s));
  assert.deepEqual(fixed, [],
    'these examples now render with plain provisioning — remove them from GUIDE_NEEDS_RICHER_SETUP');
});

// 16. every / and @ COMMAND the guide shows must open a door whose SELECTED row is the one the pure
// ranking picks. tests/test.mjs pins the ranking itself; this pins the wiring around it, which is a
// separate thing and has broken on its own: #1396 threw away the query the trigger had already
// consumed, so /note filtered on "ote", Quote outranked Note, and Enter turned a scene heading into a
// blockquote. The core was right the whole time — only the seeding was wrong, so nothing that tested
// the core could have seen it.
// Note the door: at the DEFAULT guidance tier checkSlash hides the inline menu and opens the BUILDER,
// so `slashState` is null here and reading it is how a probe silently measures nothing.
test('#1459 every / and @ command the guide teaches selects that command in the builder', { skip: skip() }, async () => {
  const pg = await fresh();
  const cmds = await pg.evaluate(() => {
    const out = new Map();
    for (const e of GUIDE) for (const x of (e.examples || [])) {
      for (const m of String(x.syn || '').matchAll(/(?:^|\s)([/@])([a-z][\w-]*)/gi)) {
        const k = m[1] + m[2].toLowerCase();
        if (!out.has(k)) out.set(k, { entry: e.id, sigil: m[1], cmd: m[2] });
      }
    }
    return [...out.values()];
  });
  assert.ok(cmds.length > 10, `only ${cmds.length} commands found in the guide — the scan broke`);

  // BOTH POSITIONS, and the second is the one that carries the weight. At the start of a point the
  // bare trigger opens the builder on its own and every later keystroke is typed straight into the
  // search box — so the seeding path is never used and re-introducing #1396 leaves a start-only check
  // green (measured: it did). Mid-line the #1108 guard suppresses the bare trigger, the first word
  // character is what opens the door, and that character only reaches the filter by being seeded.
  const bad = [];
  for (const { entry, sigil, cmd } of cmds) {
    for (const prefix of ['', 'Scene ']) {
      await pg.evaluate((prefix) => {
        root.children = [mkNode(prefix)]; buildIndex(root); markDirty(); render();
        const c = document.querySelector('.node-content[data-id]');
        const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
        const r = document.createRange(); r.selectNodeContents(c); r.collapse(false);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      }, prefix);
      await settle(pg);
      await pg.keyboard.type(sigil + cmd);
      await settle(pg);
      const seen = await pg.evaluate(([sigil, cmd]) => {
        const rows = [...document.querySelectorAll('.builder-item')];
        const sel = document.querySelector('.builder-item[aria-selected="true"] .cmd-label');
        // what the pure ranking says SHOULD be selected, computed from the same live pool
        const vis = builderFilterCmds(builderCmdPool(sigil), cmd, sigil);
        const pick = vis[builderBestIdx(vis, cmd, sigil)];
        return { rows: rows.length, sel: sel ? sel.textContent.trim() : null, want: pick ? pick.label : null };
      }, [sigil, cmd]);
      // Asserting only "a row is selected" would pass on the #1396 bug — a row is always selected.
      // The claim is that the door and the ranking agree about WHICH one.
      const where = prefix ? 'mid-line' : 'at the start';
      if (!seen.rows) bad.push(`[${entry}] ${sigil}${cmd} ${where} — no door opened`);
      else if (seen.sel !== seen.want)
        bad.push(`[${entry}] ${sigil}${cmd} ${where} — builder selected ${JSON.stringify(seen.sel)}, ranking says ${JSON.stringify(seen.want)}`);
      await pg.keyboard.press('Escape');
      await settle(pg);
    }
  }
  assert.deepEqual(bad, [],
    'a command the guide teaches opens a door that highlights a different command than the ranking ' +
    'picks, so Enter fires something other than what was typed');
});

// 17. every CONTROL the guide points at must exist, be visible, and still answer to the name the
// guide uses for it.
//
// This closes the last mechanizable slice of the guide. The examples here describe a control rather
// than naming it -- "Toolbar hourglass button", "chip ✕", "Home crumb", "▶ (top left of a base)" --
// so no string in the app matches and every text-based guard was structurally blind to them. The fix
// is data, not cleverness: each such example now carries `ctl`, the control's REAL accessible name,
// and this drives the app to prove that name is still on screen.
//
// Every `ctl` value was measured by driving and reading the live accessible name, never guessed. That
// matters: "Show Week view" and "Include completed points" are nothing a reader of the guide copy
// ("Week", "Done / Running") could have predicted, and a guessed value would have made this guard a
// second source of false accusations rather than a check.
const CTL_UNREACHABLE = new Map([
  ['New document in the folder',
   'the document switcher only exists once a folder is connected, and File System Access is not ' +
   'available to a headless file:// page. The anchor still pins the name; only the driving is absent'],
]);

test('#1460 every control the guide points at is on screen under the name the guide uses', { skip: skip() }, async () => {
  const pg = await fresh();
  const wanted = await pg.evaluate(() =>
    GUIDE.flatMap(e => (e.examples || []).filter(x => x.ctl).map(x => ({ id: e.id, syn: x.syn, ctl: x.ctl }))));
  assert.ok(wanted.length >= 20, `only ${wanted.length} anchored controls found — the scan broke`);

  // Each opener reveals the surface its entry documents. Tried only AFTER a bare look, so a control
  // that is already on screen never depends on one working.
  const OPEN = {
    agenda:   () => openAgenda(),
    timeline: () => openTimeline(),
    // renderGraph offers Nearby only when `graphAnchorId && nodeById(graphAnchorId)` -- "Nearby
    // needs a point to centre on". graphAnchorNow() reads pointEdit.id, which after an earlier
    // example still names a point from a DOCUMENT THAT NO LONGER EXISTS: non-null, unresolvable,
    // so the scope silently falls back to This document and the button never renders. Putting the
    // caret in a live point is the provisioning, not a workaround.
    'link-graph': () => {
      const c = document.querySelector('.node-content[data-id]');
      const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
      graphAnchorId = null; openGraph();
    },
    hashtags:   () => document.querySelector('#logo-btn').click(),
    tags:       () => document.querySelector('#logo-btn').click(),
    'workspace-search': () => document.querySelector('#logo-btn').click(),
    // #search-save is display:none unless the wrap has focus AND a search is live, so focusing
    // the box is part of revealing it, not incidental setup.
    // #search-save is display:none unless the wrap has focus AND a search is live, so focusing the
    // box is part of revealing it. The two saved-search examples describe OPPOSITE states of the
    // same control, so they cannot share one opener -- keyed by ctl below.
    'Save this search': () => {
      const s = document.getElementById('search-box');
      s.focus(); s.value = 'dragon'; s.dispatchEvent(new Event('input', { bubbles: true }));
    },
    'Forget this search': () => {
      const s = document.getElementById('search-box');
      s.focus(); s.value = 'dragon'; s.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('search-save').click();   // ★ filled is the SAVED state
      s.focus();
    },
    'base-views': () => {
      const n = mkNode('Table'); n.type = 'base';
      n.base = { cols: [{ name: 'A' }, { name: 'B' }], rows: [['1', '2'], ['3', '4']] };
      root.children = [n]; buildIndex(root); markDirty(); render();
    },
    corkboard: () => {
      const n = mkNode('Table'); n.type = 'base';
      n.base = { cols: [{ name: 'A' }, { name: 'B' }], rows: [['1', '2'], ['3', '4']] };
      root.children = [n]; buildIndex(root); markDirty(); render();
    },
    zoom: () => {
      root.children = [mkNode('Parent')]; root.children[0].children = [mkNode('Child')];
      buildIndex(root); markDirty(); render(); zoomTo(root.children[0].id); render();
    },
    backlinks: () => {
      root.children = [mkNode('Parent')]; root.children[0].children = [mkNode('Child')];
      buildIndex(root); markDirty(); render(); zoomTo(root.children[0].id); render();
    },
    // a list whose points share a property earns the + Table view door
    'list-table-view': () => {
      root.children = [mkNode('## Crops')];
      root.children[0].children = [mkNode('Kale'), mkNode('Chard')];
      root.children[0].children.forEach((k, i) => { k.props = [{ key: 'beds', val: String(i + 2) }]; });
      buildIndex(root); markDirty(); render();
    },
    // #1666: the format fields live in the pill's dialog, so open the one a pencil opens.
    'number-format': () => openMathDialog({ title: 'Edit expression', expr: '2 + 2', node: root.children[0], onResult() {} }),
    'multi-select': () => {
      root.children = [mkNode('One'), mkNode('Two')]; buildIndex(root); markDirty(); render();
      pointSelection.clear(); root.children.forEach(n => pointSelection.toggle(n.id));
      updateNodeSelBar();   // the bar is display:none until this adds .on
      render();
    },
  };

  // STARTS WITH, not contains. `includes` was tried and is vacuous: renaming the Notes button to
  // "Annotations" left this green because the File menu offers "Footnotes", which contains "notes".
  // That is the same substring trap that made the command guard useless, found the same way -- by
  // mutation, not by reading. A prefix still allows the names that are genuinely longer than the
  // anchor ("Show what links to the point you are on, within 2 steps", "Connect a folder…Auto-save
  // every document"), which is why the anchors are prefixes rather than exact strings.
  const look = (ctl) => {
    const nameOf = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
    return [...document.querySelectorAll('*')].some(el =>
      el.offsetParent !== null && nameOf(el).toLowerCase().startsWith(ctl.toLowerCase()));
  };

  const bad = [], reached = [];
  for (const { id, syn, ctl } of wanted) {
    if (CTL_UNREACHABLE.has(ctl)) continue;
    // Panels and the File menu are toggles, and an earlier example's opener leaves one on. Without
    // this the graph refused to open behind a still-open menu and the guard blamed the GUIDE for it
    // -- a false accusation of exactly the kind it exists to prevent.
    // Panels are toggles and an earlier example's opener leaves one up, so each example starts by
    // closing all three through the app's own close functions. Toggling the toolbar buttons instead
    // does NOT work: those three panels each track their own `…Open` flag, and clicking a button
    // whose aria-pressed has drifted out of step with that flag closes what was never open. Chasing
    // that with retries cost several rounds before the flags were read directly.
    await pg.evaluate(() => {
      closeAgenda(); closeTimeline(); closeGraph();
      // The document state earlier examples leave behind changes what a panel HAS TO SHOW, which is
      // not the same problem as a panel being open. A saved search of "dragon" filters every point
      // away and a live zoom narrows the tree, and the link graph then renders a reduced scope strip
      // with no Nearby button at all -- reported, wrongly, as the guide naming a control that does
      // not exist. Restore the plain document view before looking.
      const sb = document.getElementById('search-box');
      if (sb && sb.value) { sb.value = ''; sb.dispatchEvent(new Event('input', { bubbles: true })); }
      zoomRoot.home();
      pointSelection.clear(); updateNodeSelBar();
      if (typeof hideSlashMenu === 'function') hideSlashMenu();
      const back = document.getElementById('io-back'); if (back) back.classList.remove('on');
      const card = document.getElementById('io-card'); if (card) card.classList.remove('builder-open');
    });
    await settle(pg);
    let seen = await pg.evaluate(look, ctl).catch(() => false);
    const open = OPEN[ctl] || OPEN[id];
    if (!seen && open) {
      await pg.evaluate(open);
      await settle(pg);
      seen = await pg.evaluate(look, ctl).catch(() => false);
    }
    if (seen) reached.push(ctl);
    else bad.push(`[${id}] ${JSON.stringify(syn)} points at a control named ${JSON.stringify(ctl)}, which is nowhere on screen`);
    await pg.keyboard.press('Escape');
    await pg.evaluate(() => { root.children = [mkNode('Parent')]; buildIndex(root); markDirty(); render(); }).catch(() => {});
    await settle(pg);
  }
  assert.deepEqual(bad, [],
    'the guide points a reader at a control that is not there under that name. Either the control was ' +
    'renamed (update the `ctl` anchor AND the guide copy) or it is gone (drop the example)');
  // the unreachable list is live, not a dumping ground
  const fixed = [...CTL_UNREACHABLE.keys()].filter(c => wanted.some(w => w.ctl === c) === false);
  assert.deepEqual(fixed, [], 'these entries name no anchored control any more — drop them from CTL_UNREACHABLE');
});

// 18. the min/max DEPTH TRAP tip reaches the pill.
// `sum(cost, 2)` is a depth; `min(cost, 2)` is the two-value numeric min and cannot be one, because
// min(a, b) owns that spelling. The capability gap stays open; what closed is the DEAD END, and only
// driving shows whether the tip survives the render. A source pin proves the string exists in the
// file, which is exactly what it proved before #1021 shipped a handler nothing could reach.
test('the min/max depth trap explains itself on the rendered pill', { skip: skip() }, async () => {
  const pg = await fresh();
  const seen = await pg.evaluate(() => {
    const kid = (t, cost) => { const n = mkNode(t); n.props = [{ key: 'cost', val: String(cost) }]; return n; };
    const parent = mkNode('Budget {= min(cost, 2)}');
    parent.children = [kid('a', 10), kid('b', 5)];
    root.children = [parent];
    markDirty(); buildIndex(root, null); promoteLoadedShorthand(root); buildIndex(root, null); render();
    const pill = document.querySelector('.math-err');
    return { found: !!pill, title: pill ? pill.getAttribute('title') : null,
             aria: pill ? pill.getAttribute('aria-label') : null };
  });
  assert.ok(seen.found, 'min(cost, 2) must render the error pill, not a confident number');
  assert.match(seen.title, /word scope, not a depth number/, 'the tip names the trap: ' + seen.title);
  assert.match(seen.title, /min\(cost, subtree\)/, 'and names the door out of it');
  assert.match(seen.aria, /word scope/, 'assistive tech gets the same explanation, not just the glyph');
});

// 19. #1463 — the / builder's block commands must produce the object they promise.
// This is the defect the multi-agent UX drive surfaced, and it is a DRIVEN check by necessity: the
// applier's text was already correct in source, and both failures were about state the source cannot
// show. The prefix strip read `node.type`, which the `/` trigger invalidates (the text is briefly
// "/# Chapter one", which derives to `ul`), and the caret was never placed past the marker it wrote.
// Both announced plain success, so nothing but driving could see them.
test('#1463 a / block command replaces the marker and leaves the caret past it', { skip: skip() }, async () => {
  const pg = await fresh();
  const startEditing = () => pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  const pick = async (name) => {
    await pg.keyboard.type('/', { delay: 25 }); await settle(pg);
    await pg.keyboard.type(name, { delay: 30 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
  };
  const caret = () => pg.evaluate(() => {
    const el = document.activeElement.closest && document.activeElement.closest('.node-content');
    if (!el) return { caret: null };
    const s = getSelection(); if (!s.rangeCount) return { text: el.textContent, caret: null };
    const m = document.createRange(); m.selectNodeContents(el);
    m.setEnd(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset);
    return { text: el.textContent, caret: m.toString().length };
  });

  // 1. the caret lands past the marker, so the next keystroke is CONTENT and not syntax
  await startEditing();
  await pg.keyboard.type('Shopping', { delay: 15 });
  await pg.keyboard.press('Enter'); await settle(pg);
  await pick('To-do');
  const c1 = await caret();
  assert.equal(c1.text, '- [ ] ', 'the marker is written');
  assert.equal(c1.caret, 6, `the caret must sit past the marker, not inside it (got ${c1.caret})`);
  await pg.keyboard.type('milk', { delay: 30 }); await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), ['Shopping', '- [ ] milk'],
    'typing after the command must extend the to-do, not shred it into "-milk [ ] "');
  assert.ok(await pg.evaluate(() =>
    document.querySelectorAll('#outline input[type=checkbox], #outline .md-task').length > 0),
    'and it renders as a real to-do with a checkbox');

  // 2. markers REPLACE rather than stack, and /Bullet strips whatever is there
  for (const [first, second, want] of [
    ['Heading 1', 'Heading 2', '## Hello'],
    ['Quote', 'Heading 1', '# Hello'],
    ['Heading 1', 'Bullet', 'Hello'],
    ['Quote', 'Bullet', 'Hello'],
    ['Numbered', 'Bullet', 'Hello'],
  ]) {
    await pg.evaluate(() => { root.children = [mkNode('Hello')]; buildIndex(root, null); markDirty(); render(); });
    await settle(pg);
    await startEditing();
    await pg.keyboard.press('Home'); await settle(pg);
    await pick(first);
    await pg.keyboard.press('Home'); await settle(pg);
    await pick(second);
    assert.equal(await pg.evaluate(() => root.children[0].text), want,
      `/${first} then /${second} must land on ${JSON.stringify(want)}, not stack markers`);
  }
});

// 20. #1464 — dismissing a surface must not strand the keyboard.
// Three symptoms of one shape, all driven because all three are about where focus WENT, which a
// source pin cannot see. The worst had no keyboard exit at all: Escape inside a /-command form left
// the full-screen modal up and dropped focus onto the point BEHIND it, so everything typed after
// landed invisibly in the document.
test('#1464 Escape from a command form returns to the builder, not behind it', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await pg.keyboard.type('Anchor', { delay: 15 });
  await pg.keyboard.press('Enter'); await settle(pg);
  await pg.keyboard.type('/', { delay: 25 }); await settle(pg);
  await pg.keyboard.type('Dice roll', { delay: 25 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.match(await pg.evaluate(() => document.activeElement.id), /io-fld/, 'the form opened with focus in a field');

  await pg.keyboard.press('Escape'); await settle(pg);
  const back = await pg.evaluate(() => ({
    overlay: getComputedStyle(document.getElementById('io-back')).display,
    active: document.activeElement.className || document.activeElement.tagName,
    rows: root.children.map(n => n.text),
  }));
  // The overlay staying up is CORRECT -- the builder is still open. What must not happen is focus
  // leaving it, which is what made the state unrecoverable.
  assert.match(back.active, /builder-search|guide-search/,
    `Escape must land focus back in the builder, got ${JSON.stringify(back.active)}`);
  await pg.keyboard.type('hello', { delay: 25 }); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), back.rows,
    'typing after the dismissal must not fall through into the document beneath the modal');

  // and there IS a way out: a second Escape closes the builder and returns the caret to the point
  await pg.keyboard.press('Escape'); await settle(pg);
  const out = await pg.evaluate(() => ({
    overlay: getComputedStyle(document.getElementById('io-back')).display,
    active: document.activeElement.className || document.activeElement.tagName,
  }));
  assert.equal(out.overlay, 'none', 'the second Escape closes the builder');
  assert.match(out.active, /node-content/, 'and the caret is back in the point');
});

// Typed on after every way out, because the next letter is what shows where the caret really is.
// `|` marks the caret; what was typed must read as if the command window had never opened.
const cancelKeepsPlace = async (pg, phone) => {
  const card = pg.locator('#io-card'), press = l => phone ? l.tap() : l.click();
  const isOpen = () => pg.evaluate(() => ioBack.classList.contains('on'));
  const outs = {
    Escape: async () => { for (let i = 0; i < 3 && await isOpen(); i++) { await pg.keyboard.press('Escape'); await settle(pg); } },
    'the close button': () => press(card.locator('.guide-close')),
    'the backdrop': () => pg.mouse.click(pg.viewportSize().width / 2, 2),
    'the shortcut again': () => pg.keyboard.press('ControlOrMeta+k'),
  };
  const run = async (at, typed, out, form, want, next = 'X') => {
    await pg.evaluate(at => {
      document.activeElement?.blur();
      const n = mkNode(at.replace('|', '')); root.children = [n, mkNode('Other')];
      promoteInlineShorthand(n); buildIndex(root); markDirty(); render(); focusNodeAtOffset(n.id, at.indexOf('|'));
    }, at);
    await settle(pg);
    if (typed.startsWith('^')) {   // All commands: from the toolbar on a phone, by shortcut elsewhere
      await (phone ? pg.locator('#btn-builder').tap() : pg.keyboard.press('ControlOrMeta+k')); await settle(pg);
      if (typed.length > 1) await pg.locator('.builder-search').fill(typed.slice(1));
    } else { await pg.keyboard.type(typed, { delay: 5 }); await settle(pg); }
    if (form) { await pg.keyboard.press('Enter'); await settle(pg); }
    const what = `${phone ? 'phone' : 'desktop'}: ${at} + ${typed}${form ? ' Enter' : ''}, ${out}`;
    assert.ok(await isOpen(), what + ': the window opened');
    if (form) assert.ok(await card.locator('.builder-pane input').count(), what + ': the form opened');
    await outs[out]();
    await waitFn(pg, () => !ioBack.classList.contains('on'), null, 3000).catch(() => assert.fail(what + ': the window stayed open'));
    await settle(pg);
    await pg.keyboard.type(next); await settle(pg);
    const got = await pg.evaluate(() => {
      const ed = document.querySelector('.node-content[data-editing]'), live = ed && editableText(ed);
      commitActiveEdit(); enterEdit(document.querySelector('.node-content'), root.children[0]);   // and again as saved, reopened
      return [live, editableText(document.querySelector('.node-content'))];
    });
    const line = want || at.replace('|', typed + next);
    assert.deepEqual(got, [line, line], what);
  };
  // A phone shows 8px of backdrop, and Chromium moves a tap that near an edge onto the card.
  const ways = phone ? ['Escape', 'the close button'] : Object.keys(outs);
  for (const out of ways) await run('Buy | later', '@date', out);
  // The pill left of the caret is folded while the window is open. Text must follow: a wrong offset is clamped at the end.
  await run('Roll {2d6} | later', '@date', 'Escape');
  // From inside a form. Its fields keep their keystrokes, so the shortcut is no way out of one.
  for (const out of ways.slice(0, 3)) await run('{2d6} and |', '@dice', out, true);
  await run('Buy| milk', '^budget', 'the close button', false, 'Buy milkbudgetX');   // handed back at the end, where this door inserts
  if (phone) return;
  await run('- [ ] Buy |', '@date', 'Escape');
  await run('Ask |', '@Anna', 'Escape');                  // a name keeps its capital
  await run('|', '{=1+1} and @date', 'Escape', false, '{= 1+1} and @dateX');   // a pill typed just now reopens one space wider
  // Typing the word on must not bring back the window that was just dismissed, and retyping it must.
  await run('Buy | milk', '/quo', 'Escape', false, 'Buy /quote: milk', 'te:');
  await pg.evaluate(() => focusNodeAtOffset(root.children[0].id, 'Buy /quote:'.length)); await settle(pg);
  for (let i = 0; i < 7; i++) await pg.keyboard.press('Backspace');
  await pg.keyboard.type('/quo', { delay: 5 }); await settle(pg);
  assert.ok(await isOpen(), 'the same command typed afresh opens the window again');
  await outs.Escape(); await settle(pg);
  await run('Buy| milk', '^', 'Escape', false, 'BuyX milk');
  await run('Buy| milk', '^budget', 'the shortcut again', false, 'BuyX milk');
  await run('Buy |', '@link', 'Escape', true);
};
test('cancelling the command window leaves the line and the caret as typed', { skip: skip() }, async () => {
  const pg = await fresh(); await cancelKeepsPlace(pg, false); await pg.close();
});
test('cancelling the command window on a phone leaves the line and the caret as typed', { skip: skip() }, async () => {
  const pg = await touchPage(); await cancelKeepsPlace(pg, true); await touchCtx.close();
});

// Leaving a point turns a typed `[[Other]]` into `[[#id]]`, which is longer. Whatever comes back to that line
// (or splices into it) with a position read before must not land inside the link. `|` is the caret, # the link.
const typedLinkKeepsPlace = async pg => {
  const key = (...ks) => async () => { for (const k of ks) { await pg.keyboard.press(k); await settle(pg); } };
  const run = async (tier, what, typed, act, next, want, at = 'See [[Other]] | tail') => {
    await pg.evaluate(([tier, at]) => {
      setVerbosity(tier); document.activeElement?.blur();
      const o = mkNode('Other'), bar = at.includes('^') ? '^' : '|'; window.link = `[[#${o.id}]]`; window.lid = '#' + o.id;
      const line = at.includes('@') ? at.replace('@', lid) : at.replace('#', link), n = mkNode(line.replace(bar, '')); window.nid = n.id;
      root.children = [o, n]; buildIndex(root); markDirty(); render();
      focusNodeAtOffset(n.id, line.indexOf(bar));
    }, [tier, at]);
    await settle(pg);
    if (typed) { await pg.keyboard.type(typed, { delay: 5 }); await settle(pg); }
    await act(); await settle(pg);
    if (next) { await pg.keyboard.type(next); await settle(pg); }
    const live = await pg.evaluate(() => { const ed = document.querySelector('.node-content[data-editing]'); return ed && editableText(ed); });
    const got = await pg.evaluate(() => {
      commitActiveEdit(); const n = nodeById(nid), sib = parentOf(nid).children;
      return [n, sib[sib.indexOf(n) + 1]].filter(k => k && k.text !== 'Other').map(k => k.text.replaceAll(link, '#').replaceAll(lid, '@').replace(/\[\[(dice|math|var):\w+\]\]/g, 'PILL')).join(' / ');
    });
    assert.equal(got, want, `${tier}: ${at} + ${typed} ${what}`);
    return live;
  };
  await run('guided', 'Enter splits the point', '', key('Enter'), '', 'See #  /  tail');
  await run('guided', 'Tab', '', key('Tab'), 'X', 'See # X tail');
  await run('guided', 'move up', '', key('Alt+ArrowUp'), 'X', 'See # X tail');
  await run('guided', 'search and back', '', key('ControlOrMeta+f', 'Escape'), 'X', 'See # X tail');
  await run('guided', 'a link to the same point is already there', '', key('ControlOrMeta+f', 'Escape'), 'X', '# and # X tail', '# and [[Other]] | tail');
  await run('guided', 'the guide and back', '', async () => { await pg.evaluate(() => openGuide()); await settle(pg); await key('Escape')(); }, 'X', 'See # X tail');
  await run('standard', 'a command straight after coming back', '', async () => { await key('ControlOrMeta+f', 'Escape')(); await pg.keyboard.type('/quote', { delay: 5 }); await settle(pg); await key('Enter')(); }, '', '> See #  tail');
  await run('guided', 'All commands and back', '', key('ControlOrMeta+k', 'Escape'), 'X', 'See # X tail');
  await run('guided', 'change how much help shows', '', () => pg.evaluate(() => setVerbosity('standard')), 'X', 'See # X tail');
  await run('guided', 'copying through the fallback', '', () => pg.evaluate(() => { fallbackCopy('z'); }), 'X', 'See # X tail');
  await run('guided', 'cancel a command', '@dice', key('Escape'), 'X', 'See # @diceX tail');
  await run('guided', 'apply a command', '/quote', key('Enter'), '', '> See #  tail');
  for (const tier of ['guided', 'standard']) {
    assert.equal(await run(tier, 'fill in a property', '/prop', key('Enter'), 'X', 'Go PILL  tail', 'Go {=1+1} | tail'), 'Go {= 1+1} {prop X: } tail', tier + ': the name goes in its blank');
    await run(tier, 'hide a line', '/secret', key('Enter'), '', '# and #\n>! two', '[[Other]] and [[Other]]\n|two');
  }
  await run('lean', 'fill in a due date', '/due', key('Enter'), 'X', 'See # {date due: X} tail');
  await run('standard', 'insert a link', '@link', key('Enter', 'u', 'Enter'), '', 'See # [u](u) tail');
  // A property typed in the line leaves it altogether, and becomes a chip.
  for (const [what, typed, keys, next, want] of [['Enter splits the point', '', ['Enter'], '', 'Buy  milk  /  tail'], ['Tab', '', ['Tab'], 'X', 'Buy  milk X tail'],
    ['cancel a command', '@dice', ['Escape'], 'X', 'Buy  milk @diceX tail'], ['apply a command', '/quote', ['Enter'], '', '> Buy  milk  tail']])
    await run('guided', what, typed, key(...keys), next, want, 'Buy {prop cost: 5} milk | tail');
  // A formula waiting for that property comes alive in the same commit, after the property has gone: a third rewrite.
  await run('standard', 'Enter right after a formula that was waiting', '', key('Enter'), '', 'Roof PILL /  days  end', 'Roof {= cost*2}| days {prop cost: 5} end');
  await run('guided', 'Tab after a formula that was waiting', '', key('Tab'), 'X', 'Roof PILL days X  end', 'Roof {= cost*2} days | {prop cost: 5} end');
  await run('guided', 'apply past a link and a formula that was waiting', '/quote', key('Enter'), '', '> PILL #  then PILL end', '{price} [[Other]] | then {price := 3} end');
  // Inside the label of a saved link the cut happens in the label, and never past it.
  for (const tier of ['guided', 'standard']) await run(tier, 'apply a command from inside a link label', '/quote', key('Enter'), '', '> a [[@|the  label]] bread and butter', 'a [[@|the ^ label]] bread and butter');
  await run('guided', 'a pill typed just now', '', key('Tab'), 'X', 'Go PILL X tail', 'Go {=1+1} | tail');
};
test('a link typed by name is never cut by what comes back to the line', { skip: skip() }, async () => {
  const pg = await fresh(); await typedLinkKeepsPlace(pg); await pg.close();
});
test('a link typed by name is never cut on a phone', { skip: skip() }, async () => {
  const pg = await touchPage(); await typedLinkKeepsPlace(pg); await touchCtx.close();
});

// The command window takes the caret with it, so what it inserts goes where the trigger stood, not where a
// caret set in the point behind it ended up. A link and a pill typed just now stand in front: both change width.
const insertsAtTheTrigger = async (pg, tiers, only) => {
  const fill = { '@dice': '3d8', '@est': '1 to 5', '@math': '1+1', '@link': 'u', '@image': 'u', '@query': 'Other', '@count': 'Other',
    '@rollpick': 'Other', '@var': 'zz', '@deck': 'shuffle: a | b', '@oracle': null, '@meter': '3/10', '@cite': null,
    '@footnote': null, '@progress': null, '@clock': null, '@action': null };
  const all = await pg.evaluate(() => INSERT_CMDS.map(c => '@' + c.id));
  for (const id of Object.keys(fill)) assert.ok(all.includes(id), id + ' is still an insert command');
  for (const tier of tiers) for (const [id, v] of Object.entries(fill)) {
    if (only && !only.includes(id)) continue;
    await pg.evaluate(tier => {
      setVerbosity(tier); document.activeElement?.blur();
      const o = mkNode('Other'), n = mkNode('Buy [[Other]] {=1+1} , then rest'); window.nid = n.id; window.link = `[[#${o.id}]]`;
      root.children = [o, n, mkNode(`Cited [^${newFootnote('source')}]`)]; buildIndex(root); markDirty(); render();
      focusNodeAtOffset(n.id, 21);
    }, tier);
    await settle(pg);
    await pg.keyboard.type(id, { delay: 5 }); await settle(pg);
    // This command, whatever else the word matches: by its row in the window, by its index in the inline menu.
    await pg.evaluate(id => {
      if (!ioCard.classList.contains('builder-open')) { slashState.activeIdx = slashState.matches.findIndex(m => m.id === id); return; }
      const { label, desc } = INSERT_CMDS.find(c => c.id === id), at = (r, k) => r.querySelector('.cmd-' + k)?.textContent;
      [...ioCard.querySelectorAll('.builder-item')].find(r => at(r, 'label') === label && at(r, 'desc') === desc).click();
      ioCard.querySelector('.builder-search')?.focus();
    }, id.slice(1));
    await settle(pg);
    if (await pg.evaluate(() => !dialogSession.form?.ok && !ioCard.querySelector('.builder-pane .tpl-pick'))) { await pg.keyboard.press('Enter'); await settle(pg); }
    if (await pg.evaluate(() => ioBack.classList.contains('on'))) {
      await pg.evaluate(v => {
        const pane = ioCard.querySelector('.builder-pane') || ioCard, cite = pane.querySelector('.tpl-pick');
        if (cite) return cite.click();
        const field = pane.querySelector('textarea, input:not([type=checkbox]):not([type=radio])');
        if (v) { field.value = v; field.dispatchEvent(new Event('input', { bubbles: true })); }
        (dialogSession.form?.ok || pane.querySelector('.builder-form-submit, .io-foot .io-btn:last-child')).click();
      }, v);
      await waitFn(pg, () => !ioBack.classList.contains('on'), null, 3000).catch(() => assert.fail(`${tier}: ${id} did not submit`));
      await settle(pg);
    }
    if (id !== '@footnote') { await pg.keyboard.type('X'); await settle(pg); }   // a footnote hands focus to its note
    const got = await pg.evaluate(() => { commitActiveEdit(); return nodeById(nid).text.replaceAll(link, '#'); });
    assert.match(got, id === '@footnote' ? /^Buy # \[\[math:\w+\]\] \S+, then rest$/ : /^Buy # \[\[math:\w+\]\] \S.*[^\w ]X, then rest$/, `${tier}: ${id} lands where it was typed, and the next letter after it`);
  }
};
test('an inserted pill lands where it was asked for, from every @ command', { skip: skip() }, async () => {
  const pg = await fresh(); await insertsAtTheTrigger(pg, ['guided', 'standard']); await pg.close();
});
test('an inserted pill lands where it was asked for on a phone', { skip: skip() }, async () => {
  const pg = await touchPage(); await insertsAtTheTrigger(pg, ['guided'], ['@dice', '@progress', '@footnote', '@cite']); await touchCtx.close();
});

// With one command's form open, choosing another starts from the line as typed, not from the cut already made.
test('changing your mind with a form open inserts only the second command', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const [search, field, value, want] of [['progress', null, null, 'Buy [/]more milk'], ['link', 'input', 'u', 'Buy [u](u)more milk'],
    ['math', 'input', '1+1', /^Buy \[\[math:\w+\]\]more milk$/]]) {
    await pg.evaluate(() => {
      setVerbosity('guided'); document.activeElement?.blur(); const n = mkNode('Buy more milk'); window.nid = n.id;
      root.children = [n]; buildIndex(root); markDirty(); render(); focusNodeAtOffset(n.id, 4);
    });
    await settle(pg);
    await pg.keyboard.type('@deck', { delay: 5 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    await pg.locator('.builder-pane textarea').first().fill('shuffle: a | b');   // ready, so Enter could still insert the wrong one
    await pg.locator('.builder-search').fill(search); await settle(pg);
    await pg.locator('.builder-search').press('Enter'); await settle(pg);
    if (field) { await pg.locator('.builder-pane ' + field).first().fill(value); await pg.keyboard.press('Enter'); await settle(pg); }
    const got = await pg.evaluate(() => { commitActiveEdit(); return nodeById(nid).text; });
    assert.ok(want instanceof RegExp ? want.test(got) : want === got, `deck, then ${search}: ${got}`);
  }
  await pg.close();
});

// A table only renders on lines of its own. The window's form put it mid-line, as a row of bars, and the next
// letter at the end of the point; `@table` in the small menu picked Roll table.
test('@table makes a table on its own lines from both doors, and typing goes on after it', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const tier of ['guided', 'standard']) for (const [at, want] of [['Aa | bb', 'Aa \nT\nX bb'], ['|', 'TX'], ['Buy {prop cost: 5} [[Other]] | bb', 'Buy  # \nT\nX bb']]) {
    await pg.evaluate(([tier, at]) => {
      setVerbosity(tier); document.activeElement?.blur(); _builderFormDrafts = {}; const o = mkNode('Other'), n = mkNode(at.replace('|', '')); window.nid = n.id; window.link = `[[#${o.id}]]`;
      root.children = [o, n]; buildIndex(root); markDirty(); render(); focusNodeAtOffset(n.id, at.indexOf('|'));
    }, [tier, at]);
    await settle(pg);
    await pg.keyboard.type('@table', { delay: 5 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    if (tier === 'guided') { await pg.keyboard.type('2'); await pg.keyboard.press('Tab'); await pg.keyboard.type('2'); } else assert.ok(await pg.evaluate(() => isSizePickerOpen()), 'the size grid opened');
    await pg.keyboard.press('Enter'); await settle(pg);
    await pg.keyboard.type('X'); await settle(pg);
    const got = await pg.evaluate(tier => { commitActiveEdit(); const t = tier === 'guided' ? starterTableText(2, 2) : starterTableText(3, 3); return [nodeById(nid).text.replace(link, '#').replace(t, 'T'), !!document.querySelector(`.node-content[data-id="${nid}"] table`)]; }, tier);
    assert.deepEqual(got, [want, true], `${tier}: ${at}`);
  }
  await pg.close();
});

// Insert with a form that is not filled in yet has nothing to insert. It cut the trigger a second time instead,
// which by then was two letters of the sentence, and drew the form again without what had been typed in it.
test('pressing Insert before a form is ready changes nothing', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    setVerbosity('guided'); const n = mkNode('Buy tail'); window.nid = n.id;
    root.children = [n]; buildIndex(root); markDirty(); render(); focusNodeAtOffset(n.id, 4);
  });
  await settle(pg);
  await pg.keyboard.type('@deck', { delay: 5 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  const field = pg.locator('.builder-pane textarea').first();
  await field.fill('no mode yet'); await settle(pg);
  for (let i = 0; i < 2; i++) { await pg.locator('.builder-insert-btn').first().click(); await settle(pg); }
  assert.deepEqual(await pg.evaluate(() => [nodeById(nid).text, ioCard.querySelector('.builder-pane textarea').value, !!document.activeElement.closest('.builder-pane')]),
    ['Buy tail', 'no mode yet', true], 'the sentence and the draft are intact, and focus is in the form');
  await field.fill('shuffle: a | b'); await settle(pg);
  await pg.locator('.builder-insert-btn').first().click(); await settle(pg);
  assert.match(await pg.evaluate(() => { commitActiveEdit(); return nodeById(nid).text; }), /^Buy \[\[grammar:\w+\]\]tail$/, 'and once it is ready it goes in');
  await pg.close();
});

// #1877: the same walk for every EMBEDDED form (BUILDER_FORMS). Their Cancel re-rendered the pane
// and focused nothing, so Escape dropped focus on <body> and a second Escape could not close the
// builder. One handler serves the whole family, so every member is driven.
test('#1877 Escape from every embedded builder form returns to the builder, and a second Escape closes it', { skip: skip() }, async () => {
  const pg = await fresh();
  const doors = await pg.evaluate(() => Object.keys(BUILDER_FORMS));
  assert.deepEqual(doors.slice().sort(), ['@table', 'convert', 'image', 'link', 'meter'],
    'the census: a new embedded form joins this walk');
  for (const typed of ['/table', '/meter', '@link', '@image', '@convert']) {
    await blankWithCaret(pg);
    await pg.keyboard.type(typed, { delay: 25 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    assert.ok(await pg.evaluate(() => document.activeElement.matches('.builder-field-input')),
      `${typed}: the embedded form opened with focus in its first field`);
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.ok(await pg.evaluate(() => document.activeElement.matches('.builder-search')),
      `${typed}: Escape lands focus in the builder search, not on <body>`);
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => getComputedStyle(document.getElementById('io-back')).display), 'none',
      `${typed}: a second Escape closes the builder`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1464 Enter on Cancel cancels, and Enter on the commit button still commits', { skip: skip() }, async () => {
  const pg = await fresh();
  const openForm = async () => {
    // the first half leaves the builder open; start each half from closed chrome or the `/` is
    // typed into the builder's search box instead of into a point
    await pg.evaluate(() => { if (typeof closeBuilderWindow === 'function') closeBuilderWindow(); });
    await settle(pg);
    await pg.evaluate(() => {
      root.children = [mkNode('Anchor'), mkNode('')];
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content[data-id]')[1];
      const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
    });
    await settle(pg);
    await pg.keyboard.type('/', { delay: 25 }); await settle(pg);
    await pg.keyboard.type('Dice roll', { delay: 25 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    // the cancelled half's draft survives (UXP-246): replace it, or this types 3d83d8, which is no roll (#1831)
    await pg.keyboard.press('ControlOrMeta+A');
    await pg.keyboard.type('3d8', { delay: 30 }); await settle(pg);
  };
  const tabTo = async (label) => {
    for (let i = 0; i < 6; i++) {
      await pg.keyboard.press('Tab'); await settle(pg);
      if (await pg.evaluate(l => (document.activeElement.textContent || '').trim() === l, label)) return true;
    }
    return false;
  };

  // Assert on the text the insert actually produces ("{3d8}"), not on a folded [[dice:…]] token:
  // the token form is not what sits in node.text at this moment, so a regex for it would pass the
  // cancel half no matter what happened. Measured, not assumed.
  const hasRoll = () => pg.evaluate(() => root.children.some(n => n.text.includes('3d8')));

  await openForm();
  assert.ok(await tabTo('Cancel'), 'the Cancel button is reachable by Tab');
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await hasRoll(), false,
    'Enter on Cancel must CANCEL: it used to run the confirm action and insert the pill');

  await openForm();
  assert.ok(await tabTo('Roll'), 'the commit button is reachable by Tab');
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await hasRoll(), true,
    'and Enter on the commit button must still commit');
});

test('#1464 Escape closes the agenda the way it closes the graph and the timeline', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { root.children = [mkNode('Task')]; buildIndex(root, null); markDirty(); render(); });
  await settle(pg);
  await pg.evaluate(() => document.querySelector('#btn-agenda').click());
  await settle(pg);
  // openAgenda must put focus INSIDE the strip -- the strip's own keydown is what closes it, so
  // leaving focus on the toolbar button made Escape a no-op here while it worked on the other two.
  assert.ok(await pg.evaluate(() => document.getElementById('agenda-strip').contains(document.activeElement)),
    'opening the agenda must move focus into the strip');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.ok(!(await pg.evaluate(() => document.getElementById('agenda-strip').classList.contains('on'))),
    'Escape must close the agenda strip');
  assert.equal(await pg.evaluate(() => document.activeElement.id), 'btn-agenda',
    'and hand focus back to the button that opened it');
});

// 21. #1465 — the multi-select bar's thirteen actions must have a keyboard door.
// Tab is NOT that door and must not become it: this app's grammar is "plain = text, Tab = depth"
// (ux-discipline §3), and Tab correctly indents the selection instead. The door is the one the graph,
// the timeline and the agenda already use -- the surface moves focus into itself when it appears.
// Every claim below was measured before it was built: focus is on <body> when the bar appears (so
// nothing is taken), Shift+arrows still extend from inside the bar, and Tab still indents.
test('#1465 the selection bar is reachable, announced, and does not steal Tab', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('One'), mkNode('Two'), mkNode('Three'), mkNode('Four')];
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content[data-id]')[1];
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  const st = () => pg.evaluate(() => ({
    n: pointSelection.size,
    active: document.activeElement.id || document.activeElement.tagName,
    inBar: document.getElementById('node-sel-bar').contains(document.activeElement),
    live: (document.getElementById('a11y-live') || {}).textContent || '',
  }));

  await pg.keyboard.press('Shift+ArrowDown'); await settle(pg);
  const made = await st();
  assert.equal(made.n, 2, 'two points are selected');
  assert.ok(made.inBar, `focus must land in the selection bar, got ${JSON.stringify(made.active)}`);
  assert.match(made.live, /2 points selected/, 'and the selection must be announced, not silent');

  // arrows rove the group (UXP-240's convention), ends clamp via the shared roveIndex
  await pg.keyboard.press('ArrowRight'); await settle(pg);
  const roved = await st();
  assert.ok(roved.inBar && roved.active !== made.active, 'ArrowRight moves along the bar');
  await pg.keyboard.press('End'); await settle(pg);
  assert.equal((await st()).active, 'nsb-clear', 'End reaches the last action');

  // Shift+arrows STILL extend from inside the bar, and the count re-announces
  await pg.keyboard.press('Shift+ArrowDown'); await settle(pg);
  const ext = await st();
  assert.equal(ext.n, 3, 'Shift+arrows still extend the selection from inside the bar');
  assert.match(ext.live, /3 points selected/, 'and the new count is announced');

  // Tab still means DEPTH. This is the regression the fix could have caused and did not.
  await pg.keyboard.press('Tab'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), ['One'],
    'Tab from the bar must still indent the selection, not move focus');
  assert.match((await st()).live, /Indented 3 points/, 'and say so');

  // Escape clears and hands focus back to the outline, not to <body>
  await pg.keyboard.press('Escape'); await settle(pg);
  const done = await st();
  assert.equal(done.n, 0, 'Escape clears the selection');
  assert.notEqual(done.active, 'BODY', 'and focus returns to the outline rather than going homeless');
});

test('#1836 Tab in search moves focus without indenting a retained outline selection', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('One'), mkNode('Two'), mkNode('Three')];
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content[data-id]')[1];
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  await pg.keyboard.press('Shift+ArrowDown'); await settle(pg);
  await pg.keyboard.press('Control+f'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [document.activeElement.id, pointSelection.size]), ['search-box', 2]);
  await pg.keyboard.press('Tab'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), ['One', 'Two', 'Three']);
  assert.notEqual(await pg.evaluate(() => document.activeElement.id), 'search-box');
});

// 22. #1467 — a base cell must edit its SOURCE, not the internal token.
// Driven because all three claims are about what the cell shows and what survives a focus cycle,
// and the dangerous one is invisible in source: the authored focusout ALWAYS writes the cell back,
// so unfolding without care would re-promote the shorthand and silently re-roll a frozen pill just
// because someone clicked through.
test('#1467 a base cell shows {2d6} on entry and keeps its frozen roll when untouched', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await pg.keyboard.type('/', { delay: 22 }); await settle(pg);
  await pg.keyboard.type('base', { delay: 25 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);

  const SEL = '.mt-cell[data-r="1"][data-c="0"]';
  const focusCell = () => pg.evaluate((s) => document.querySelector(s).focus(), SEL);
  const blur = () => pg.evaluate(() => document.activeElement.blur());
  const state = () => pg.evaluate((s) => {
    const cell = document.querySelector(s), n = root.children[0];
    return { editText: cell.textContent, shown: cell.innerText.replace(/\n/g, ' '),
             tokens: (n.text.match(/\[\[dice:[a-z0-9]+\]\]/g) || []),
             isPill: !!cell.querySelector('.dice-roll') };
  }, SEL);

  await focusCell(); await settle(pg);
  await pg.keyboard.type('roll {2d6}', { delay: 30 }); await settle(pg);
  await blur(); await settle(pg);
  const made = await state();
  assert.equal(made.tokens.length, 1, 'the typed shorthand promoted to a folded token');
  assert.ok(made.isPill, 'and renders as a pill');

  // 1. entering the cell shows the SOURCE
  await focusCell(); await settle(pg);
  assert.equal((await state()).editText, 'roll {2d6}',
    'clicking into the cell must show the {2d6} that was typed, never the [[dice:key]] token');

  // 2. leaving it untouched changes nothing -- same token, same roll, still a pill
  await blur(); await settle(pg);
  const through = await state();
  assert.deepEqual(through.tokens, made.tokens,
    'a click-through must not re-promote: the token (and its frozen roll) has to survive');
  assert.equal(through.shown, made.shown, 'and the shown value must not change');
  assert.ok(through.isPill, 'and it is still a pill, not literal {2d6} text');

  // 3. a REAL edit still re-promotes
  await focusCell(); await settle(pg);
  await pg.keyboard.press('Control+a'); await settle(pg);
  await pg.keyboard.type('roll {3d6}', { delay: 30 }); await settle(pg);
  await blur(); await settle(pg);
  const edited = await state();
  assert.equal(edited.tokens.length, 1, 'the edit promoted to one token');
  assert.notEqual(edited.tokens[0], made.tokens[0], 'a NEW record, since the expression changed');
  assert.match(await pg.evaluate(() => document.querySelector('.md-table-host .dice-roll').dataset.recipe), /^3d6: /, 'and the pill now rolls 3d6');
});

// 23. #1468 — the first arrow-nav inside a base must not throw focus away.
// Moving focus between cells fires the old cell's focusout, which commits and can REBUILD the whole
// widget. The rebuild replaces the element mtFocusCell just focused, so focus fell to <body> with no
// ring, nothing announced, and everything typed next silently swallowed. Measured before fixing:
// the target cell existed but was a DIFFERENT element and the old host was disconnected.
// Only the FIRST navigation of a session hit it, which is what made it read as a glitch.
test('#1468 arrowing inside a base lands in the cell above and keeps what you type', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await pg.keyboard.type('Shopping list', { delay: 15 });
  await pg.keyboard.press('Enter'); await settle(pg);
  await pg.keyboard.type('/', { delay: 22 }); await settle(pg);
  await pg.keyboard.type('base', { delay: 25 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);

  // fill the grid the way a person would, so the first arrow carries a pending commit
  await pg.evaluate(() => document.querySelector('.mt-cell[data-r="0"][data-c="0"]').focus());
  await settle(pg);
  for (const t of ['Item', 'Cost', 'Qty', 'Rope', '10', '2', 'Torch', '3', '5']) {
    await pg.keyboard.type(t, { delay: 18 });
    await pg.keyboard.press('Tab'); await settle(pg);
  }
  await pg.evaluate(() => document.activeElement.blur()); await settle(pg);

  const baseIdx = await pg.evaluate(() => root.children.findIndex(n => n.type === 'base'));
  assert.ok(baseIdx >= 0, 'the base exists');
  const before = await pg.evaluate(i => root.children[i].text, baseIdx);

  await pg.evaluate(() => document.querySelector('.mt-cell[data-r="2"][data-c="1"]').focus());
  await settle(pg);
  await pg.keyboard.press('ArrowUp'); await settle(pg);

  const landed = await pg.evaluate(() => {
    const a = document.activeElement;
    return { tag: a.tagName, r: a.dataset ? a.dataset.r : null, c: a.dataset ? a.dataset.c : null,
             ring: !!document.querySelector(':focus-visible') };
  });
  assert.equal(landed.tag, 'TD', `the FIRST ArrowUp must stay in the grid, got ${landed.tag}`);
  assert.equal(landed.r, '1', 'and land one row up');
  assert.equal(landed.c, '1', 'in the same column');
  assert.ok(landed.ring, 'with a visible focus ring, not an invisible <body> focus');

  await pg.keyboard.type('99', { delay: 35 }); await settle(pg);
  const after = await pg.evaluate(i => root.children[i].text, baseIdx);
  assert.notEqual(after, before, 'what you type after arrowing must reach the model, not vanish');
  assert.match(after, /\b99\b/, 'and be the value you typed');
});

// #1793: a base grid is an island inside #outline. Its cells own their keys, so the outline's row
// cursor, Shift+Arrow range select and bulk delete must not also act on them. Measured on main:
// Shift+ArrowDown twice in a cell selected 3 points and Backspace deleted the base with its neighbours.
test('#1793 keys pressed in a base cell do not drive the outline behind it', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('Inventory'), mkNode('After'), mkNode('Third')]; buildIndex(root); markDirty(); render();
    createBaseAt(root.children[0].id, 3, 3);
  });
  await settle(pg);
  const ids = await pg.evaluate(() => root.children.map(n => n.id));
  const inGrid = () => pg.evaluate(() => !!document.activeElement.closest('[role=grid]'));
  assert.ok(await inGrid(), 'focus starts inside the base grid');

  const cursor = await pg.evaluate(() => pointSelection.cursor);
  await pg.keyboard.press('ArrowDown'); await settle(pg);
  assert.ok(await inGrid(), 'ArrowDown moves within the grid');
  assert.equal(await pg.evaluate(() => pointSelection.cursor), cursor, 'and leaves the outline row cursor where it was');

  for (let i = 0; i < 2; i++) { await pg.keyboard.press('Shift+ArrowDown'); await settle(pg); }
  assert.equal(await pg.evaluate(() => pointSelection.size), 0, 'Shift+ArrowDown in a cell selects no points');

  await pg.keyboard.press('Backspace'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.id)), ids, 'Backspace in a cell deletes no points');
  assert.ok(await inGrid(), 'and focus stays in the grid');
  assert.deepEqual(pageErrors, []);
});

// 24. #1469 — the same column, two commands in one menu, two answers. Calculate → Sum read the
//     Cost column as 10+3+99+100 = 212; Sort → Ascending read it as words and ordered 10, 100,
//     3, 99. A pure test can prove the comparator; only a driven one proves that the MENU the
//     user opens routes both commands to the same reading, with role inference in the path.
test('#1469 Sort and Calculate give the same column the same answer', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await pg.keyboard.type('Kit', { delay: 15 });
  await pg.keyboard.press('Enter'); await settle(pg);
  await pg.keyboard.type('/', { delay: 22 }); await settle(pg);
  await pg.keyboard.type('base:5x3', { delay: 25 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);

  // the issue's own grid, typed the way a person types it
  const cells = ['Item', 'Cost', 'Qty', 'Rope', '10', '2', 'Torch', '3', '5',
                 'Anvil', '99', '1', 'Lamp', '100', '7'];
  await pg.evaluate(() => document.querySelector('.mt-cell[data-r="0"][data-c="0"]').focus());
  await settle(pg);
  for (let i = 0; i < cells.length; i++) {
    await pg.keyboard.type(cells[i], { delay: 12 });
    if (i < cells.length - 1) { await pg.keyboard.press('Tab'); await settle(pg); }
  }
  await pg.evaluate(() => document.activeElement.blur()); await settle(pg);

  const baseIdx = await pg.evaluate(() => root.children.findIndex(n => n.type === 'base'));
  assert.ok(baseIdx >= 0, 'the base exists');
  // no role was ever set: this is the un-roled column the issue is about, not a Number column
  assert.equal(await pg.evaluate(i => root.children[i].colRole ? 'set' : 'none', baseIdx), 'none',
    'the repro is a column with NO role, which is where the two commands disagreed');

  // the keyboard door to the column menu, on a Cost cell
  const openColMenu = async () => {
    await pg.evaluate(() => document.querySelector('.mt-cell[data-r="1"][data-c="1"]').focus());
    await settle(pg);
    await pg.keyboard.press('Shift+F10'); await settle(pg);
  };
  // identity, not existence: exactly one item carries this name, and that is the one we click
  const clickItem = async (label) => {
    const hits = await pg.evaluate(l => [...document.querySelectorAll('#mt-colpanel .mt-col-item')]
      .map((el, k) => [el.querySelector('.mt-col-item-label')?.textContent.trim(), k])
      .filter(([t]) => t === l).map(([, k]) => k), label);
    assert.equal(hits.length, 1, `exactly one menu item named "${label}"`);
    await pg.locator('#mt-colpanel .mt-col-item').nth(hits[0]).click();
    await settle(pg);
  };

  await openColMenu();
  await clickItem('Sum');
  const total = await pg.evaluate(() => {
    const tot = [...document.querySelectorAll('.mt-total-cell[data-c="1"]')];
    return tot.length === 1 ? tot[0].textContent.trim() : `${tot.length} total cells`;
  });
  assert.equal(total, '212', 'Calculate reads the column as numbers');

  // the menu SAYS which reading it is about to apply -- the issue's aggravator: "Ascending" of what?
  await openColMenu();
  const said = await pg.evaluate(() => {
    const secs = [...document.querySelectorAll('#mt-colpanel .mt-col-section')].map(s => s.textContent.trim());
    const item = l => [...document.querySelectorAll('#mt-colpanel .mt-col-item')]
      .find(i => i.querySelector('.mt-col-item-label')?.textContent.trim() === l);
    return { sortSecs: secs.filter(t => t.startsWith('Sort rows')),
             asc: item('Ascending')?.title, desc: item('Descending')?.title };
  });
  assert.deepEqual(said.sortSecs, ['Sort rows (as numbers)'], 'the section names the reading, once');
  assert.equal(said.asc, 'Smallest number first');
  assert.equal(said.desc, 'Largest number first');

  await clickItem('Ascending');
  const order = await pg.evaluate(() => [...document.querySelectorAll('.mt-cell[data-c="1"]')]
    .filter(el => el.tagName === 'TD' && !el.classList.contains('mt-total-cell'))
    .map(el => el.textContent.trim()).filter(Boolean));
  assert.deepEqual(order, ['3', '10', '99', '100'],
    'and Sort must read the SAME column the same way, not 10 / 100 / 3 / 99');
  // and the confirmation says which reading was applied, not just "ascending"
  const flash = await pg.evaluate(() => document.getElementById('flash-hint')?.textContent.trim() || '');
  assert.match(flash, /Sorted rows by Cost, smallest number first\./, `flash said: ${flash}`);

  // the Item column beside it is words, and it must still sort alphabetically
  await pg.evaluate(() => document.querySelector('.mt-cell[data-r="1"][data-c="0"]').focus());
  await settle(pg);
  await pg.keyboard.press('Shift+F10'); await settle(pg);
  const saidText = await pg.evaluate(() => {
    const secs = [...document.querySelectorAll('#mt-colpanel .mt-col-section')].map(s => s.textContent.trim());
    const item = l => [...document.querySelectorAll('#mt-colpanel .mt-col-item')]
      .find(i => i.querySelector('.mt-col-item-label')?.textContent.trim() === l);
    return { sortSecs: secs.filter(t => t.startsWith('Sort rows')), asc: item('Ascending')?.title };
  });
  assert.deepEqual(saidText.sortSecs, ['Sort rows (as text)'], 'the words column says so, in the same place');
  assert.equal(saidText.asc, 'A to Z');
  await clickItem('Ascending');
  const names = await pg.evaluate(() => [...document.querySelectorAll('.mt-cell[data-c="0"]')]
    .filter(el => el.tagName === 'TD' && !el.classList.contains('mt-total-cell'))
    .map(el => el.textContent.trim()).filter(Boolean));
  assert.deepEqual(names, ['Anvil', 'Lamp', 'Rope', 'Torch'], 'a text column is untouched by the change');
});

// 25. #1470 — the reported defect, exactly as filed. A footnote marker on a point that has never
//     been focused this session (i.e. every point on a freshly loaded document): Enter on the
//     marker landed the caret in the POINT and the footnote text was typed into the document.
//     Source-pinnable only as far as "activateFnRef calls focus()", which was true the whole time
//     — the branch that calls it never ran, because focus had already left the marker.
test('#1470 Enter on a cold footnote marker writes the footnote, not the point', { skip: skip() }, async () => {
  const pg = await fresh();
  // Build the document from the model and never touch a point: "cold" is the whole bug.
  await pg.evaluate(() => {
    root.children = [mkNode('Interview with Rosa[^src]')];
    root.children[0].type = 'ul';
    buildIndex(root); markDirty(); render();
  });
  await settle(pg);
  const marker = await pg.evaluate(() => {
    const el = document.querySelector('.node-content .fn-ref');
    return el ? { name: el.getAttribute('aria-label'), editable: el.isContentEditable } : null;
  });
  assert.ok(marker, 'the marker rendered');
  assert.match(marker.name, /^Footnote 1, not written yet/, 'and says what activating it will do');
  assert.equal(marker.editable, false, 'an atomic island: the editing host must not swallow it');

  // focus it the way assistive tech does, then activate it
  await pg.evaluate(() => document.querySelector('.node-content .fn-ref').focus());
  await settle(pg);
  assert.equal(await pg.evaluate(() => document.activeElement.className.split(' ')[0]), 'fn-ref',
    'the marker holds focus before the key');
  await pg.keyboard.press('Enter'); await settle(pg);
  const landed = await pg.evaluate(() => ({
    ae: document.activeElement.tagName + '.' + String(document.activeElement.className || '').split(' ')[0],
    panelOn: document.getElementById('fn-panel')?.classList.contains('on'),
    points: root.children.length,
  }));
  assert.equal(landed.ae, 'DIV.fn-content', 'the caret lands in the footnote body, as the name promises');
  assert.ok(landed.panelOn, 'with the Footnotes panel open around it');
  assert.equal(landed.points, 1, 'and Enter did NOT split the point');

  await pg.keyboard.type('Rosa M., interview.', { delay: 12 });
  await settle(pg);
  const wrote = await pg.evaluate(() => ({
    point: root.children[0].text,
    notes: (root.footnotes || []).map(f => f.text),
  }));
  assert.equal(wrote.point, 'Interview with Rosa[^src]', 'the point is untouched by what you typed');
  assert.deepEqual(wrote.notes, ['Rosa M., interview.'], 'and the footnote holds it');
  await pg.close();
});

// 26. #1470 — the family, because .fn-ref was one of NINE. Every focusable control rendered inside
//     a point's contenteditable must be an atomic island, or the editing host swallows focus on the
//     first keystroke and Enter reaches the outline handler that splits the point. This census is
//     discovered from the DOM, not from a list, so a control added later is covered by seeding it.
test('#1470 every focusable control inside a point is an atomic island', { skip: skip() }, async () => {
  // One seed carrying the whole family, reused per member below.
  const seedFamily = () => {
    const lines = [
      'Interview with Rosa[^src]', 'A {2d6} roll here', 'Sum is {= 2 + 2}',
      '{rule Loot: gold | silver}', 'Pick {Loot}', '{markov: a→b, b→c}', 'Est {5 to 10} days',
      '{hp := 9}', 'Hit {hp -= 1}', '{seq Flow: TODO DOING | DONE}', '#TODO [#A] Urgent thing',
      'Progress [o 0/3] here', 'Tagged #alpha here', '- [ ] a task item', '>! a hidden secret',
      '{meter: nosuch/10}',
    ];
    root.children = [];
    for (const t of lines) { const n = mkNode(t); n.type = 'ul'; root.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, root); }
    if (typeof promoteLoadedShorthand === 'function') promoteLoadedShorthand(root);
    buildIndex(root, null); markDirty(); render();
  };
  const pg = await fresh();
  await pg.evaluate(seedFamily);
  await settle(pg);

  const found = await pg.evaluate(() => {
    const out = [];
    for (const c of document.querySelectorAll('.node-content')) {
      for (const el of c.querySelectorAll('[tabindex="-1"], input, a[href], [role="button"], [role="link"]')) {
        out.push({ cls: String(el.className || el.tagName).split(' ')[0], editable: el.isContentEditable });
      }
    }
    return out;
  });
  assert.ok(found.length >= 12, `the seed must actually render the family, got ${found.length}`);
  const swallowed = found.filter(f => f.editable).map(f => f.cls);
  assert.deepEqual([...new Set(swallowed)], [],
    'a focusable control the editing host can swallow loses its keyboard twin on a cold point');
  // and the ones the issue is about are genuinely among them, not an empty sweep
  const seen = new Set(found.map(f => f.cls));
  for (const need of ['fn-ref', 'clock', 'act-pill', 'hashtag', 'md-task-check', 'md-spoiler', 'todo-state', 'meter'])
    assert.ok(seen.has(need), `${need} must be in the census, not silently absent from the seed`);

  await pg.close();

  // Enter on each named member: none of them may reach the outline's split handler. A FRESH PAGE
  // per member, and this is not caution -- "cold" is the bug's precondition. Reusing one page made
  // .act-pill and .hashtag pass while they were broken, because activating the first member gives
  // the editing host a selection and the retarget stops happening. Re-rendering is not enough;
  // that state is the document's, not the element's.
  const MEMBERS = ['.fn-ref', '.clock:not(.clock-computed)', '.act-pill', '.hashtag',
                   '.md-task-check', '.md-spoiler', '.todo-state', '.todo-prio', '.meter.meter-bad'];
  for (const sel of MEMBERS) {
    const p2 = await fresh();
    await p2.evaluate(seedFamily);
    await settle(p2);
    const before = await p2.evaluate(() => root.children.length);
    const ok = await p2.evaluate(s => {
      const el = document.querySelector('.node-content ' + s);
      if (!el) return false;
      el.focus(); return document.activeElement === el;
    }, sel);
    assert.ok(ok, `${sel} must be focusable for this to measure anything`);
    await p2.keyboard.press('Enter'); await settle(p2);
    const after = await p2.evaluate(() => ({ n: root.children.length,
      ae: document.activeElement.tagName + '.' + String(document.activeElement.className || '').split(' ')[0] }));
    assert.equal(after.n, before, `Enter on ${sel} split the point instead of activating it (${after.ae})`);
    await p2.close();
  }
});

// 27. #1470 — the two members whose fix was a missing keyboard twin rather than the island
//     attribute, and the one that needed nothing. Driven because "the branch exists" is exactly
//     the claim that was already true and already useless for .fn-ref.
test('#1470 the task checkbox answers Enter, the meter says why, the link still follows', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [];
    for (const t of ['- [ ] a task item', '{meter: nosuch/10}', 'Target point', 'PLACEHOLDER']) {
      const n = mkNode(t); n.type = 'ul'; root.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, root);
    }
    root.children[3].text = 'See [[#' + root.children[2].id + ']]';
    if (typeof promoteLoadedShorthand === 'function') promoteLoadedShorthand(root);
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);

  // Enter toggles the box the way Space always did, and focus stays on the box you ticked
  await pg.evaluate(() => document.querySelector('.md-task-check').focus());
  await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  let r = await pg.evaluate(() => ({ text: root.children[0].text,
    checked: document.querySelector('.md-task-check')?.checked,
    ae: document.activeElement.className.split(' ')[0] }));
  assert.equal(r.text, '- [x] a task item', 'Enter writes the tick through to the point');
  assert.equal(r.checked, true, 'and the box shows it');
  assert.equal(r.ae, 'md-task-check', 'and you are still standing on the box');
  // Space keeps its native path and lands the same way (one write, not two)
  await pg.keyboard.press('Space'); await settle(pg);
  r = await pg.evaluate(() => ({ text: root.children[0].text, ae: document.activeElement.className.split(' ')[0] }));
  assert.equal(r.text, '- [ ] a task item', 'Space still toggles, exactly once');
  assert.equal(r.ae, 'md-task-check', 'and also keeps focus');

  // the meter is a diagnostic: the key does nothing to the document and is not silent
  await pg.evaluate(() => { document.querySelector('.meter-bad').focus(); const a = document.getElementById('a11y-live'); if (a) a.textContent = ''; });
  await settle(pg);
  const nBefore = await pg.evaluate(() => root.children.length);
  await pg.keyboard.press('Enter'); await settle(pg);
  const m = await pg.evaluate(() => ({ n: root.children.length,
    ae: document.activeElement.className.split(' ')[0],
    said: (document.getElementById('a11y-live')?.textContent || '').trim() }));
  assert.equal(m.n, nBefore, 'Enter on a meter must not split the point');
  assert.equal(m.ae, 'meter', 'and must not throw focus away');
  assert.match(m.said, /[Mm]eter/, 'and says why it has no value rather than nothing (P4)');

  // the link needed no change: it was already an island, and Enter follows it
  await pg.evaluate(() => document.querySelector('.node-content .node-link').focus());
  await settle(pg);
  const target = await pg.evaluate(() => root.children[2].id);
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await pg.evaluate(() => zoomRoot.id), target,
    'the negative case: the link was never broken and still zooms to its target');
  await pg.close();
});

// 28. #1471 — the shortcut the app's own SHORTCUTS panel advertises did nothing at all, silently,
//     on a plain point, which is the point most people try it on first. Driven because the whole
//     defect is "the key reaches the page and is ignored": a source pin on the handler was green
//     throughout, and what is being asserted here is the caret, the text and the announcement.
test('#1471 Ctrl+Shift+X makes a to-do, ticks it, and says so every time', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('Buy milk', { delay: 12 });
  await settle(pg);
  // caret parked mid-word, so the marker must not drag it out of position
  await pg.evaluate(() => { setCaretByOffset(document.querySelector('.node-content[data-editing]'), 3);
    const a = document.getElementById('a11y-live'); if (a) a.textContent = ''; });
  await settle(pg);

  const press = async () => {
    await pg.keyboard.press('Control+Shift+X'); await settle(pg);
    return pg.evaluate(() => ({ text: root.children[0].text,
      said: (document.getElementById('a11y-live')?.textContent || '').trim() }));
  };
  let r = await press();
  assert.equal(r.text, '- [ ] Buy milk', 'a plain point becomes a to-do, which is what the label promises');
  assert.equal(r.said, 'Turned into a to-do', 'and it is not silent about it');
  // the caret rode along with the words: typing lands where it was, not at the marker
  await pg.keyboard.type('X', { delay: 12 }); await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[0].text), '- [ ] BuyX milk',
    'the caret stays where the words are, not stranded inside the marker');
  await pg.evaluate(() => { root.children[0].text = '- [ ] Buy milk';
    const c = document.querySelector('.node-content[data-editing]');
    c.innerHTML = editModeHTML(root.children[0]); setCaretByOffset(c, 8); });
  await settle(pg);

  r = await press();
  assert.equal(r.text, '- [x] Buy milk', 'an unchecked box ticks');
  assert.equal(r.said, 'To-do checked');
  r = await press();
  assert.equal(r.text, '- [ ] Buy milk', 'a ticked box un-ticks');
  assert.equal(r.said, 'To-do unchecked');
  assert.notEqual(r.text, 'Buy milk', 'and the marker is never removed: that is the edit bar button');
  await pg.close();
});

// 29. #1471 — the same key from the cursor state (not editing), and the two refusals in the family.
//     Both entry paths must answer the key the same way (P1), and no branch may be silent (P4).
test('#1471 the cursor-state path agrees, and the refusals name their remedy', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('Buy milk'), mkNode('#TODO Call Rosa'), mkNode('Plain again')];
    for (const n of root.children) { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); }
    if (typeof promoteLoadedShorthand === 'function') promoteLoadedShorthand(root);
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);

  // standing on a point without editing it
  const stand = async (i) => {
    await pg.evaluate(n => {
      const c = [...document.querySelectorAll('.node-content')][n];
      commitActiveEdit(); pointSelection.cursorTo(c.dataset.id);
      const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    }, i);
    await settle(pg);
  };
  const say = () => pg.evaluate(() => (document.getElementById('a11y-live')?.textContent || '').trim());

  await stand(0);
  await pg.keyboard.press('Control+Shift+X'); await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[0].text), '- [ ] Buy milk',
    'standing on a point answers the key the same way editing it does');
  assert.equal(await say(), 'Turned into a to-do');
  const shape = await pg.evaluate(() => ({ type: root.children[0].type, checked: root.children[0].checked }));
  assert.equal(shape.type, 'todo', 'and the derived hints follow the text');
  assert.equal(shape.checked, false);

  // a keyword to-do is already a to-do: refuse, and name the key that owns that form
  await stand(1);
  await pg.keyboard.press('Control+Shift+X'); await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[1].text), '#TODO Call Rosa', 'left alone');
  assert.match(await say(), /already uses a keyword.*Shift\+S/, 'and told why, with the remedy');

  // the sibling that was silent for the same reason: a priority needs a state to hang off
  await pg.evaluate(() => {
    const c = [...document.querySelectorAll('.node-content')][2];
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
    const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
  });
  await settle(pg);
  await pg.keyboard.press('Control+Shift+P'); await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[2].text), 'Plain again', 'nothing to prioritise');
  assert.match(await say(), /priority needs a state.*Shift\+S/, 'and it says so rather than nothing');
  await pg.close();
});

// #1851: the Shortcuts sheet says Ctrl/Cmd+Shift+S and +P act on "this point", but from the row
//     cursor (no selection) they fell through to the browser (Firefox: a private window). Their
//     siblings L and Shift+F10 also only worked while editing. Driven from a real Escape-to-cursor.
test('#1851 the row cursor cycles state and priority, copies a link and opens the menu', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('Call Rosa'), mkNode('Buy milk')];
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelector('.node-content'); enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  const cursor = await pg.evaluate(() => ({ editing: pointEdit.id, sel: pointSelection.size, on: pointSelection.cursor === root.children[0].id }));
  assert.deepEqual(cursor, { editing: null, sel: 0, on: true }, 'precondition: standing on the first point, not editing, nothing selected');
  const press = async (k) => pg.evaluate(k => {
    const ev = new KeyboardEvent('keydown', { key: k, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
    (document.activeElement || document.body).dispatchEvent(ev); return ev.defaultPrevented;
  }, k);
  assert.equal(await press('S'), true, 'S is the app\'s, not the browser\'s');
  assert.match(await pg.evaluate(() => root.children[0].text), /^#TODO Call Rosa$/, 'S gave the cursor point a state');
  assert.equal(await press('P'), true);
  assert.match(await pg.evaluate(() => root.children[0].text), /^#TODO \[#A\] Call Rosa$/, 'P gave it a priority');
  assert.equal(await pg.evaluate(() => root.children[1].text), 'Buy milk', 'only the cursor point moved');
  assert.equal(await pg.evaluate(() => pointEdit.id), null, 'and it stayed out of edit');
  assert.equal(await press('L'), true, 'L copies the cursor point\'s link');
  await pg.keyboard.press('Shift+F10'); await settle(pg);
  assert.equal(await pg.evaluate(() => document.getElementById('bpop')?.classList.contains('on') && bpopReturnFocus === root.children[0].id), true,
    'Shift+F10 opens the cursor point\'s menu');
  await pg.close();
});

// 30. #1472 — typing a command's whole name pre-selected a DIFFERENT command, and Enter then did
//     something unrelated: `Variable` selected `Variables panel` (a side-panel toggle whose id
//     starts with the word) and opened a panel instead of declaring a variable. Driven because the
//     claim is about what `.builder-item.active` is and what Enter does to the point, neither of
//     which a source pin can see.
test('#1472 typing a command name selects that command, and Enter runs it', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('HP ', { delay: 14 });
  await settle(pg);
  await pg.keyboard.type('/', { delay: 20 }); await settle(pg);
  await pg.keyboard.type('Variable', { delay: 22 }); await settle(pg);

  const menu = await pg.evaluate(() => {
    const items = [...document.querySelectorAll('.builder-item')];
    const name = el => (el.querySelector('.cmd-label')?.innerText || '').trim();
    const act = items.filter(i => i.classList.contains('active'));
    return { labels: items.map(name), active: act.length === 1 ? name(act[0]) : `${act.length} active`,
             ariaSelected: items.filter(i => i.getAttribute('aria-selected') === 'true').map(name) };
  });
  assert.ok(menu.labels.length > 1, `the menu must be offering a choice, got ${JSON.stringify(menu.labels)}`);
  assert.ok(menu.labels.includes('Variables panel'),
    'precondition: the command that used to win is still on offer, so this cannot pass by it vanishing');
  assert.equal(menu.active, 'Variable',
    `the exactly-named command must be pre-selected, offered ${JSON.stringify(menu.labels)}`);
  assert.deepEqual(menu.ariaSelected, ['Variable'],
    'and the selection a screen reader hears is the same one, not just the painted highlight');

  // and Enter must run THAT command: a variable dialog, not the side panel
  await pg.keyboard.press('Enter'); await settle(pg);
  const after = await pg.evaluate(() => ({
    varPanelOpen: !!document.getElementById('var-panel')?.classList.contains('on'),
    dialogOpen: !!document.querySelector('#io-card.on, #io-card:not([hidden])'),
    text: root.children[0].text,
  }));
  assert.equal(after.varPanelOpen, false, 'Enter must not open the Variables side panel');
  assert.ok(!/\/Variable/i.test(after.text), 'and must not leave the typed command sitting in the point');
  await pg.close();
});

// #1878: `/roll` + Enter wrote {roll: is:todo} (a pick from your document, empty on a fresh one)
//     because that form's id is the word itself. At a table the word means dice.
test('#1878 /roll pre-selects Dice roll and Enter opens the dice form', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('/', { delay: 20 }); await settle(pg);
  await pg.keyboard.type('roll', { delay: 22 }); await settle(pg);
  const menu = await pg.evaluate(() => {
    const items = [...document.querySelectorAll('.builder-item')];
    const name = el => (el.querySelector('.cmd-label')?.innerText || '').trim();
    const act = items.filter(i => i.classList.contains('active'));
    return { labels: items.map(name), active: act.length === 1 ? name(act[0]) : `${act.length} active` };
  });
  assert.ok(menu.labels.filter(l => l === 'roll').length >= 1, `precondition: the roll form is still offered, got ${JSON.stringify(menu.labels)}`);
  assert.equal(menu.active, 'Dice roll');
  await pg.keyboard.press('Enter'); await settle(pg);
  const t = await pg.evaluate(() => ({ text: root.children[0].text }));
  assert.ok(!/roll:/.test(t.text), `Enter must not write the roll-on-document form, got ${JSON.stringify(t.text)}`);
  assert.equal(await pg.evaluate(() => document.activeElement.id), 'io-fld-expr', 'Enter opened the dice form');
  await pg.keyboard.type('2d6', { delay: 20 }); await pg.keyboard.press('Enter'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => (root.children[0].dice || []).map(d => d.expr)), ['2d6'], 'and the point holds one live dice roll');
  await pg.close();
});

// 31. #1473 — two panels appear as a side effect of moving the caret, and a screen-reader user was
//     never told. Both exposed role=null and no name, reading as bare `generic` nodes, while their
//     six sibling docked panels all carried a role and a label. Driven because the claim is about
//     the accessibility tree and the live region, neither of which a source pin can see.
test('#1473 the docked strips are named, and say so when they appear', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const mk = t => { const n = mkNode(t); n.type = 'ul'; return n; };
    root.children = [mk('Claim[^a] and[^b] and[^c]'), mk('Plain point'), mk('Target'), mk('PH')];
    root.children[3].text = 'See [[#' + root.children[2].id + ']]';
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    if (typeof promoteLoadedShorthand === 'function') promoteLoadedShorthand(root);
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);

  const sentinel = () => pg.evaluate(() => { document.getElementById('a11y-live').textContent = 'SENTINEL'; });
  const said = () => pg.evaluate(() => (document.getElementById('a11y-live').textContent || '').trim());
  const caretTo = (i) => pg.evaluate(n => {
    const c = [...document.querySelectorAll('.node-content')][n];
    const node = nodeById(c.dataset.id); enterEdit(c, node); c.focus();
    updateFnPanel(node); updateBlPanel(node.id);
  }, i);
  const named = (sel) => pg.evaluate(s => {
    const el = document.querySelector(s), lb = el.getAttribute('aria-labelledby');
    return { role: el.getAttribute('role'),
             name: el.getAttribute('aria-label') || (lb ? (document.getElementById(lb)?.textContent || '').trim() : null),
             open: el.classList.contains('on'),
             focusInside: !!(document.activeElement && el.contains(document.activeElement)) };
  }, sel);

  // the footnote strip: appears because the caret moved, so the caret must stay put AND it must speak
  await sentinel(); await caretTo(0); await settle(pg);
  let p = await named('#fn-panel');
  assert.ok(p.open, 'the footnote strip is showing');
  assert.equal(p.role, 'region', 'it has a role, not a bare generic node');
  assert.equal(p.name, 'Footnotes · 3', 'and a name, taken from its own header');
  assert.equal(p.focusInside, false, 'the caret stays in the point: that is why it has to speak');
  assert.equal(await said(), 'Footnotes, 3', 'and it says its own header, with the dot spoken as a pause');

  // it must not repeat itself on every caret move within the same point
  await sentinel(); await caretTo(0); await settle(pg);
  assert.equal(await said(), 'SENTINEL', 're-announcing on every caret move would make the strip unusable');

  // the backlinks strip, same treatment
  await sentinel(); await caretTo(2); await settle(pg);
  p = await named('#bl-panel');
  assert.ok(p.open, 'the backlinks strip is showing');
  assert.equal(p.role, 'region');
  assert.equal(p.name, 'Linked from · 1');
  assert.equal(p.focusInside, false);
  assert.equal(await said(), 'Linked from, 1');

  // leaving and returning is news again, or the second appearance would be silent
  await sentinel(); await caretTo(1); await settle(pg);
  await sentinel(); await caretTo(0); await settle(pg);
  assert.equal(await said(), 'Footnotes, 3', 'a strip that hid and came back must speak again');

  // the negative case, measured: a panel the user ASKS for and that takes focus is announced by
  // that focus move, and must NOT also speak here or every open double-speaks.
  for (const [opener, sel] of [['openGraph()', '#graph-panel'], ['openTimeline()', '#timeline-panel'],
                               ['openAgenda()', '#agenda-strip']]) {
    const p2 = await fresh();
    await p2.evaluate(() => { root.children = [mkNode('a'), mkNode('b')];
      root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
      buildIndex(root, null); markDirty(); render(); });
    await settle(p2);
    await p2.evaluate(() => { document.getElementById('a11y-live').textContent = 'SENTINEL'; });
    // The opener is interpolated into the evaluated SOURCE, never eval()'d inside the page: the
    // app ships a CSP without unsafe-eval, and a swallowed CSP error here would leave the panel
    // shut and the assertions measuring nothing.
    await p2.evaluate('(async () => { ' + opener + ' })()');
    await settle(p2);
    const st = await p2.evaluate(s => {
      const el = document.querySelector(s);
      return { focusInside: !!(document.activeElement && el && el.contains(document.activeElement)),
               said: (document.getElementById('a11y-live').textContent || '').trim() };
    }, sel);
    assert.equal(st.focusInside, true, `${sel} takes focus, which is what announces it`);
    assert.equal(st.said, 'SENTINEL', `${sel} must not ALSO speak, or every open double-speaks`);
    await p2.close();
  }
  await pg.close();
});

// 32. #1474 — typing until the builder's list emptied announced nothing, so the live region kept
//     naming a command that was no longer in the list, over an empty list where Enter does nothing.
//     Driven because the claim is about WHEN the live region changes, which a source pin cannot see:
//     the transition must speak, the next keystroke at zero must not, and recovery must speak again.
test('#1474 the builder says when the list empties, once, and speaks again on recovery', { skip: skip() }, async () => {
  for (const trig of ['/', '@']) {
    const pg = await fresh();
    await blankWithCaret(pg);
    // record every value the live region is ever set to, so a re-announce of the SAME sentence is
    // visible: announce() clears and re-sets, so reading the final value would hide a stutter.
    await pg.evaluate(() => {
      window.__spoken = [];
      const el = document.getElementById('a11y-live');
      new MutationObserver(() => { const t = (el.textContent || '').trim(); if (t) window.__spoken.push(t); })
        .observe(el, { childList: true, characterData: true, subtree: true });
    });
    const drain = async () => { await settle(pg);
      return pg.evaluate(() => { const s = window.__spoken.slice(); window.__spoken.length = 0; return s; }); };
    const items = () => pg.evaluate(() => document.querySelectorAll('.builder-item').length);

    await pg.keyboard.type(trig, { delay: 20 }); await settle(pg);
    assert.deepEqual(await drain(), [], `${trig}: opening the builder must not announce a command nobody chose`);

    await pg.keyboard.press('q'); const matched = await drain();
    assert.ok(await items() > 0, `${trig}: precondition, q matches something`);
    assert.equal(matched.length, 1, `${trig}: a match names the selected command`);

    await pg.keyboard.press('q'); await pg.keyboard.press('q');
    const emptied = await drain();
    assert.equal(await items(), 0, `${trig}: precondition, the list is now empty`);
    assert.equal(await pg.evaluate(() => (document.querySelector('.builder-no-results')?.textContent || '').trim()),
      'No commands match your search.', 'the empty state is on screen');
    assert.deepEqual(emptied, ['No commands match your search.'],
      `${trig}: the list emptying is announced, in the words already on screen`);

    await pg.keyboard.press('q');
    assert.deepEqual(await drain(), [],
      `${trig}: still empty is not news; repeating it would stutter on every keystroke`);

    // three back: qqqq -> qqq -> qq are all still empty, and only qq -> q matches again
    await pg.keyboard.press('Backspace'); await pg.keyboard.press('Backspace'); await pg.keyboard.press('Backspace');
    const back = await drain();
    assert.ok(await items() > 0, `${trig}: precondition, backspacing matches again`);
    assert.equal(back.length, 1, `${trig}: recovery names the command that is selected again`);
    assert.ok(!/No commands/.test(back[0]), `${trig}: and is not the empty sentence`);
    await pg.close();
  }
});

// #1660: the non-empty half of #1474. Typing an argument after /check re-read the unchanged
//     command's whole description under every letter: 15 announcements for 11 characters. The
//     selection never moves, so after the first naming nothing is news until it does.
test('#1660 typing an argument does not re-announce the command it already named', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.evaluate(() => {
    window.__spoken = [];
    const el = document.getElementById('a11y-live');
    new MutationObserver(() => { const t = (el.textContent || '').trim(); if (t) window.__spoken.push(t); })
      .observe(el, { childList: true, characterData: true, subtree: true });
  });
  await pg.keyboard.type('/check:hours <= 8', { delay: 30 });
  await settle(pg);
  const spoken = await pg.evaluate(() => window.__spoken.slice());
  const sel = await pg.evaluate(() => document.querySelector('.builder-item[aria-selected="true"] .cmd-label')?.textContent);
  assert.equal(sel, 'Check', 'precondition: the builder selected Check');
  const named = spoken.filter(s => s.startsWith('Check: '));
  assert.equal(named.length, 1, `Check is named once, not per keystroke; heard ${JSON.stringify(spoken)}`);
  // a real change of selection still speaks: `c` selects another command, and `ch` moves it to Check
  assert.ok(spoken.length >= 2 && !spoken[0].startsWith('Check: '),
    `the command selected before Check was named too; heard ${JSON.stringify(spoken)}`);
  await pg.close();

  // the sibling door: Lean has no menu, only a one-line tip that speaks its match, and it stuttered
  // "Check. Enter to insert." under every letter the same way
  const lp = await fresh();
  await lp.evaluate(() => setVerbosity('lean'));
  await blankWithCaret(lp);
  await lp.evaluate(() => {
    window.__spoken = [];
    const el = document.getElementById('a11y-live');
    new MutationObserver(() => { const t = (el.textContent || '').trim(); if (t) window.__spoken.push(t); })
      .observe(el, { childList: true, characterData: true, subtree: true });
  });
  await lp.keyboard.type('/check:hours <= 8', { delay: 30 });
  await settle(lp);
  const lean = await lp.evaluate(() => window.__spoken.slice());
  assert.equal(lean.filter(s => s === 'Check. Enter to insert.').length, 1,
    `Lean names Check once; heard ${JSON.stringify(lean)}`);
  assert.ok(lean.length >= 2, `and still names each earlier match; heard ${JSON.stringify(lean)}`);
  await lp.close();
});

// 33. #1475 — the Alignment section reported a state the grid was not in: after Show as > Number
//     the cells render right-aligned and the menu still ticked "Left". Driven because the claim is
//     that a computed style and a menu tick disagree, which no source pin can compare.
test('#1475 the Alignment tick says what the cells are doing, and the way back exists', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const rows = ['| Item | Cost | Qty |', '| --- | --- | --- |',
                  '| Rope | 10 | 2 |', '| Torch | 3 | 5 |', '| Anvil | free | 1 |'];   // one word: an all-number column starts right
    const n = mkNode(rows.join('\n')); n.type = 'base';
    root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);

  const openMenu = async () => {
    await pg.evaluate(() => document.querySelector('.mt-cell[data-r="1"][data-c="1"]').focus());
    await settle(pg);
    await pg.keyboard.press('Shift+F10'); await settle(pg);
  };
  // the Alignment rows only, read between its header and the next one
  const alignRows = () => pg.evaluate(() => {
    const all = [...document.querySelectorAll('#mt-colpanel > *')];
    const start = all.findIndex(e => e.classList.contains('mt-col-section') && e.textContent.trim() === 'Alignment');
    const out = [];
    for (let i = start + 1; i < all.length && !all[i].classList.contains('mt-col-section'); i++)
      out.push({ label: (all[i].querySelector('.mt-col-item-label')?.textContent || '').trim(),
                 ticked: all[i].classList.contains('on') });
    return out;
  });
  const ticked = async () => (await alignRows()).filter(r => r.ticked).map(r => r.label);
  const cells = () => pg.evaluate(() => [...document.querySelectorAll('.mt-cell[data-c="1"]')]
    .filter(e => e.tagName === 'TD').map(e => getComputedStyle(e).textAlign));
  const clickItem = async (label) => {
    const idx = await pg.evaluate(l => [...document.querySelectorAll('#mt-colpanel .mt-col-item')]
      .findIndex(i => i.querySelector('.mt-col-item-label')?.textContent.trim() === l), label);
    assert.ok(idx >= 0, `the menu must offer "${label}"`);
    await pg.locator('#mt-colpanel .mt-col-item').nth(idx).click();
    await settle(pg);
  };
  // "start" is how Chromium reports an unstyled cell; treat it as left
  const isRight = (a) => a.every(x => x === 'right');
  const isLeft = (a) => a.every(x => x === 'left' || x === 'start');

  await openMenu();
  assert.deepEqual(await ticked(), ['Automatic (left)'], 'a fresh column is on its automatic setting');
  assert.ok(isLeft(await cells()), 'and renders left');

  await clickItem('Number');
  await openMenu();
  assert.ok(isRight(await cells()), 'Show as Number right-aligns the cells');
  assert.deepEqual(await ticked(), ['Automatic (right)'],
    'and the tick follows: this is the row that used to read "Left" over right-aligned cells');

  await clickItem('Left');
  await openMenu();
  assert.ok(isLeft(await cells()), 'an explicit Left still works');
  assert.deepEqual(await ticked(), ['Left']);
  const back = (await alignRows()).find(r => r.label.startsWith('Automatic'));
  assert.ok(back, 'and the automatic row is still offered: that is the route back');

  await clickItem(back.label);
  await openMenu();
  assert.ok(isRight(await cells()), 'which returns the column to what it was a moment earlier');
  assert.deepEqual(await ticked(), ['Automatic (right)']);
  // and it is genuinely the UNSET state in the text, not a third explicit value
  assert.match(await pg.evaluate(() => root.children[0].text.split('\n')[1]), /^\| --- \| --- \| --- \|$/,
    'automatic writes no alignment marker at all');
  await pg.close();
});

// 34. #1466 — a trigger that opens LATE seeds the search box with the character that opened it, so
//     those characters lived in two places at once, and Escape wrote both: `Roll @` + `d` + `ice`
//     came back as `Roll @ddice`, saved, with no warning. Driven because the defect is in what
//     reaches node.text after a real dismissal.
test('#1466 dismissing a late-opening trigger writes what was typed, once', { skip: skip() }, async () => {
  // Both doors. The report called `/` immune; it is immune only AT THE START of a point, where a
  // bare trigger opens on its own and nothing is seeded.
  for (const [trig, word] of [['@', 'dice'], ['/', 'head']]) {
    const pg = await fresh();
    await blankWithCaret(pg);
    await pg.keyboard.type('Roll ', { delay: 14 }); await settle(pg);
    await pg.keyboard.type(trig, { delay: 20 }); await settle(pg);
    assert.equal(await pg.evaluate(() => !!document.querySelector('.builder-search')), false,
      `${trig}: precondition, a bare trigger mid-text is punctuation until a word character follows`);

    await pg.keyboard.type(word[0], { delay: 30 }); await settle(pg);
    const opened = await pg.evaluate(() => ({ box: document.querySelector('.builder-search')?.value ?? null,
                                              text: root.children[0].text }));
    assert.equal(opened.box, word[0], `${trig}: precondition, the box is seeded with the character that opened it`);
    assert.equal(opened.text, 'Roll ' + trig + word[0],
      `${trig}: precondition, the point holds that character too — which is the whole bug`);

    await pg.keyboard.type(word.slice(1), { delay: 30 }); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => root.children[0].text), 'Roll ' + trig + word,
      `${trig}: the character that opened the palette must be counted once`);
    await pg.close();
  }

  // and the box is authoritative: editing it away from the seed leaves no stale character behind
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('Roll @d', { delay: 30 }); await settle(pg);
  assert.ok(await pg.evaluate(() => !!document.querySelector('.builder-search')), 'the palette is open');
  await pg.keyboard.press('Backspace');
  await pg.keyboard.type('note', { delay: 30 }); await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[0].text), 'Roll @note',
    'backspacing the seed in the box removes it from the point too');
  await pg.close();
});

// 35. #1464 B3/B5/B6 — where focus goes when a surface closes or acts. Driven, and driven as
//     CENSUSES rather than the issue's samples: it named two menu rows that lost focus and there
//     were eleven, and named Schedule against Check and Aliases while all nine forms lost the
//     caret through the point menu. No source pin can see any of it.
test('#1464 every point-actions row leaves focus somewhere usable', { skip: skip() }, async () => {
  const seed = async (pg) => {
    await pg.evaluate(() => {
      const mk = t => { const n = mkNode(t); n.type = 'ul'; return n; };
      root.children = [mk('Damage {2d6} to the orc'), mk('Second point'), mk('Third point')];
      root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
      if (typeof promoteLoadedShorthand === 'function') promoteLoadedShorthand(root);
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content')[0]; c.focus();
    });
    await settle(pg);
    await pg.keyboard.press('Shift+F10'); await settle(pg);
  };
  const first = await fresh();
  await seed(first);
  const labels = await first.evaluate(() => [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')]
    .map(e => (e.innerText || '').split('\n')[0].trim()));
  assert.ok(labels.length >= 20, `the census must cover the real menu, found ${labels.length} rows`);
  await first.close();

  const lost = [];
  for (let i = 0; i < labels.length; i++) {
    const pg = await fresh();
    await seed(pg);
    const ok = await pg.evaluate(n => {
      const el = [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')][n];
      if (!el) return false; el.focus(); return document.activeElement === el;
    }, i);
    if (!ok) { await pg.close(); continue; }
    await pg.keyboard.press('Enter');
    // Wait for focus to SETTLE rather than sampling once at a fixed deadline. The claim is "this row
    // does not leave the keyboard on <body>", and a row that lands somewhere usable a little late
    // still honours it -- but a fixed 600ms turns CI load into a verdict about the app. This check
    // opens ~28 fresh pages and took 94s in CI against ~35s locally, and it failed there on a row
    // that passes locally and is untouched by the change under test. Polling removes the deadline
    // without softening the assertion: the final read is still "where did focus actually end up",
    // taken after a settle pause, so a row that moves focus and then drops it is still caught.
    const ae = await pg.evaluate(async () => {
      const idle = () => new Promise(r => setTimeout(r, 100));
      for (let n = 0; n < 25 && document.activeElement.tagName === 'BODY'; n++) await idle();
      await idle(); await idle();                      // settle: catch a late drop back to <body>
      return document.activeElement.tagName;
    });
    if (ae === 'BODY') lost.push(labels[i] || `row ${i}`);
    await pg.close();
  }
  assert.deepEqual(lost, [],
    'a row that acts and drops focus on <body> leaves the keyboard with nowhere to go');
});

test('#1464 B3/B5: forms hand the caret back, and Tab stays in the menu', { skip: skip() }, async () => {
  // B3 — every form the point menu opens, dismissed with Escape
  for (const label of ['Set dates', 'Add check', 'Add alias', 'Add property', 'Refile…']) {
    const pg = await fresh();
    await pg.evaluate(() => {
      const mk = t => { const n = mkNode(t); n.type = 'ul'; return n; };
      root.children = [mk('Damage {2d6} to the orc'), mk('Second')];
      root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
      if (typeof promoteLoadedShorthand === 'function') promoteLoadedShorthand(root);
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content')[0]; c.focus();
    });
    await settle(pg);
    await pg.keyboard.press('Shift+F10'); await settle(pg);
    const i = await pg.evaluate(l => [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')]
      .findIndex(e => (e.innerText || '').split('\n')[0].trim() === l), label);
    assert.ok(i >= 0, `the menu must offer "${label}"`);
    await pg.evaluate(n => [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')][n].focus(), i);
    await pg.keyboard.press('Enter'); await settle(pg);
    assert.notEqual(await pg.evaluate(() => document.activeElement.tagName), 'BODY',
      `${label}: precondition, the form takes focus when it opens`);
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => document.activeElement.className.includes('node-content')), true,
      `${label}: Escape must hand the caret back to the point, not to <body>`);
    await pg.close();
  }

  // B3 through the OTHER door: `/` verbs whose dialog opens after the builder is gone. Only the
  // commands that actually open a form belong here -- /Property and /Repeat write an inline stub
  // and leave the caret in the point, so Escape there means "stop editing", which lands on <body>
  // for every ordinary edit in the app and is not this defect. Measured against that baseline
  // before being excluded, rather than assumed.
  for (const cmd of ['Schedule', 'Check', 'Aliases', 'Refile']) {
    const p3 = await fresh();
    await blankWithCaret(p3);
    await p3.keyboard.type('Buy milk', { delay: 12 }); await settle(p3);
    await p3.keyboard.press('Home'); await settle(p3);
    await p3.keyboard.type('/', { delay: 20 }); await settle(p3);
    await p3.keyboard.type(cmd, { delay: 25 }); await settle(p3);
    await p3.keyboard.press('Enter'); await settle(p3);
    const inForm = await p3.evaluate(() => {
      const a = document.activeElement;
      return { tag: a.tagName, isPoint: a.classList.contains('node-content') };
    });
    assert.equal(inForm.tag, 'INPUT',
      `/${cmd}: precondition, this verb opens a form and puts focus in it`);
    await p3.keyboard.press('Escape'); await settle(p3);
    assert.equal(await p3.evaluate(() => document.activeElement.classList.contains('node-content')), true,
      `/${cmd}: Escape must hand the caret back to the point it was typed from`);
    await p3.close();
  }

  // B5 — Tab used to walk out to the help button BEHIND the still-open menu
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('Buy milk'), mkNode('Second')];
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content')[0]; c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Shift+F10'); await settle(pg);
  const seen = [];
  for (let i = 0; i < 6; i++) {
    await pg.keyboard.press('Tab'); await settle(pg);
    const r = await pg.evaluate(() => {
      const a = document.activeElement;
      const items = [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item, #bpop .tp-chip')];
      return { inMenu: document.getElementById('bpop').contains(a), idx: items.indexOf(a) };
    });
    assert.equal(r.inMenu, true, `Tab ${i + 1} left the menu, which stays open behind it`);
    seen.push(r.idx);
  }
  assert.ok(new Set(seen).size > 1, 'and Tab actually moves through the rows rather than sticking');
  const back = await (async () => { await pg.keyboard.press('Shift+Tab'); await settle(pg);
    return pg.evaluate(() => { const items = [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item, #bpop .tp-chip')];
      return items.indexOf(document.activeElement); }); })();
  assert.equal(back, seen[seen.length - 1] - 1, 'Shift+Tab walks back');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.equal(await pg.evaluate(() => document.activeElement.className.includes('node-content')), true,
    'and Escape is still the way out, back to the point');
  await pg.close();
});

// #1927: Enter on a point-menu row dispatches a synthetic mousedown, which used to arm #1211's
// click swallow; with no trailing click to consume it, the next real click in the dialog was eaten.
test('#1927 a keyboard-activated point-menu row does not swallow the next click; a mouse press still arms', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('Task'), mkNode('Two')];
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content')[0]; c.focus();
  });
  await settle(pg);
  const row = label => pg.evaluate(l => [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')]
    .find(e => (e.innerText || '').split('\n')[0].trim() === l).focus(), label);
  await pg.keyboard.press('Shift+F10'); await settle(pg);
  await row('Add property');
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await pg.evaluate(() => _bpopSwallowClick), false, 'a keypress has no trailing click, so nothing is armed');
  await pg.keyboard.type('status'); await pg.keyboard.press('Tab'); await pg.keyboard.type('open'); await settle(pg);
  const save = await pg.evaluate(() => { const r = [...document.querySelectorAll('#io-card .io-btn')].find(x => x.textContent === 'Save').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await pg.mouse.click(save.x, save.y); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children[0].props), [{ key: 'status', val: 'open' }], 'the first real click on Save acts');
  // the negative case: a real press on a row still arms the swallow for its fall-through click
  await pg.evaluate(() => { const c = document.querySelectorAll('.node-content')[1]; c.focus(); });
  await pg.keyboard.press('Shift+F10'); await settle(pg);
  const box = await pg.evaluate(() => { const r = document.querySelector('#bpop .bpop-type').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await pg.mouse.move(box.x, box.y); await pg.mouse.down();
  assert.equal(await pg.evaluate(() => _bpopSwallowClick), true, 'a real mouse press on a row arms the #1211 swallow');
  await pg.mouse.up(); await settle(pg);
  assert.equal(await pg.evaluate(() => _bpopSwallowClick), false, 'and its trailing click consumes it');
  await pg.close();
});

// #1705: the CONFIRM half of #1464 B3. Escape kept the caret because dismiss never re-renders; every
// commit does, so the element captured on open was detached by close and focus fell to <body>. One
// check per door the panel measured, each asserting where focus landed AND that typing reaches it.
test('#1705 confirming a dialog hands focus back where dismissing does', { skip: skip() }, async () => {
  const onPoint = pg => pg.evaluate(() => document.activeElement.classList.contains('node-content'));
  const clickBtn = async (pg, label) => {
    await pg.evaluate(l => [...document.querySelectorAll('#io-card .io-btn')].find(x => x.textContent === l).click(), label);
  };
  // `/` verbs: a value, then Enter
  for (const [cmd, val] of [['due', '2026-12-01'], ['check', '1 < 2']]) {
    const pg = await fresh();
    await blankWithCaret(pg);
    await pg.keyboard.type('Task /' + cmd, { delay: 20 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    assert.equal(await pg.evaluate(() => document.activeElement.tagName), 'INPUT', `/${cmd}: precondition, the form has focus`);
    await pg.keyboard.type(val, { delay: 15 }); await pg.keyboard.press('Enter'); await settle(pg);
    assert.equal(await onPoint(pg), true, `/${cmd}: Enter must hand the caret back to the point, not to <body>`);
    await pg.keyboard.type('X'); await settle(pg);
    // #1723: at the END of the point. A bare /X/ passed with the caret at offset 0 ("XTask").
    assert.match(await pg.evaluate(() => editableText(document.activeElement)), /^Task.*X$/, `/${cmd}: and what is typed next lands at the end of the point`);
    await pg.close();
  }
  // Properties, from the point menu: Save
  { const pg = await fresh();
    await pg.evaluate(() => {
      root.children = [mkNode('Task'), mkNode('Two')];
      root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content')[0]; c.focus();
    });
    await settle(pg);
    await pg.keyboard.press('Shift+F10'); await settle(pg);
    await pg.evaluate(() => [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')]
      .find(e => (e.innerText || '').split('\n')[0].trim() === 'Add property').focus());
    await pg.keyboard.press('Enter'); await settle(pg);
    await pg.keyboard.type('status'); await pg.keyboard.press('Tab'); await pg.keyboard.type('open'); await settle(pg);
    await clickBtn(pg, 'Save'); await settle(pg);
    assert.deepEqual(await pg.evaluate(() => root.children[0].props), [{ key: 'status', val: 'open' }], 'precondition, Save saved');
    assert.equal(await onPoint(pg), true, 'Properties: Save must hand the caret back to the point');
    await pg.keyboard.type('X'); await settle(pg);
    assert.equal(await pg.evaluate(() => editableText(document.activeElement)), 'TaskX', '#1723 Properties: at the end of the point');
    await pg.close(); }
  // #1723: the DISMISS door shares closeIo, so Escape lands the caret at the end too
  { const pg = await fresh();
    await blankWithCaret(pg);
    await pg.keyboard.type('Task /due', { delay: 20 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg);
    await pg.keyboard.type('X'); await settle(pg);
    assert.match(await pg.evaluate(() => editableText(document.activeElement)), /^Task.*X$/, '#1723 /due Escape: at the end of the point');
    await pg.close(); }
  // Edit query base, from the table view strip: Save
  { const pg = await fresh();
    await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>F</title></head><body>' +
      '<outline text="## Crops"><outline text="Kale {prop beds: 4}"/><outline text="Chard {prop beds: 2}"/></outline></body></opml>')); render(); });
    await settle(pg);
    await pg.evaluate(() => [...document.querySelectorAll('.addrow-affordance')].find(d => d.textContent.trim() === '+ Table view').click());
    await settle(pg);
    await pg.locator('.mt-qbase-head').first().focus(); await pg.keyboard.press('Enter'); await settle(pg);
    await pg.evaluate(() => { const c = document.getElementById('io-fld-cols'); c.value = 'Title: title'; c.dispatchEvent(new Event('input', { bubbles: true })); });
    await clickBtn(pg, 'Save'); await settle(pg);
    assert.equal(await pg.evaluate(() => document.activeElement.classList.contains('mt-qbase-head') && document.activeElement.isConnected), true,
      'Edit query base: Save must hand focus back to the strip it was opened from');
    await pg.close(); }
  // File menu: New (confirm, name, Create) and Export Markdown
  for (const row of ['btn-new', 'btn-export-md']) {
    const pg = await fresh();
    await pg.keyboard.type('Task'); await settle(pg);
    await pg.evaluate(() => document.getElementById('logo-btn').click()); await settle(pg);
    await pg.evaluate(id => document.getElementById(id).click(), row); await settle(pg);
    if (row === 'btn-new') {
      await clickBtn(pg, 'New document'); await settle(pg);
      await pg.keyboard.type('Second'); await pg.keyboard.press('Enter'); await settle(pg);
    }
    assert.equal(await onPoint(pg), true, `${row}: focus must land in a point, not on the File button`);
    await pg.keyboard.type('Z'); await settle(pg);
    assert.match(await pg.evaluate(() => root.children[0].text), /Z/, `${row}: and typing reaches the document`);
    await pg.close();
  }
});

// 39. #1465 C2 — the docked panels were unreachable, and REACHING for them edited the document.
// Driven because every claim here is about what focus did: the rows already carried role="link"
// and tabindex="0" and already had a hide-suppressor for focus-in, so a source pin would have
// reported this surface healthy for as long as it was dead (#1021's class exactly). The negative
// case is measured too: with no panel open the key must stay the browser's.
test('#1465 C2 F6 reaches the Linked from rows, and comes back to the caret', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const plan = mkNode('Plan'), target = mkNode('Draft the proposal');
    root.children = [plan, target];
    [plan, target].forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    ['Monday: see [[#' + target.id + ']]', 'Tuesday: also [[#' + target.id + ']]'].forEach(t => {
      const n = mkNode(t); n.type = 'ul'; plan.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, plan);
    });
    buildIndex(root, null); markDirty(); render();
    const c = [...document.querySelectorAll('.node-content')].find(e => e.dataset.id === target.id);
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
    setCaretByOffset(c, 6);                        // mid-word, so a restore has something to prove
  });
  await settle(pg);
  const st = () => pg.evaluate(() => {
    const a = document.activeElement;
    return {
      inPanel: document.getElementById('bl-panel').contains(a),
      isRow: !!a.classList?.contains('bl-item'),
      role: a.getAttribute ? a.getAttribute('role') : null,
      shape: root.children.map(n => n.text + '(' + n.children.length + ')').join(' | '),
      live: (document.getElementById('a11y-live') || {}).textContent || '',
      caret: a.classList?.contains('node-content') && a.dataset.editing ? getCaretOffset(a) : null,
    };
  });
  const start = await st();
  assert.equal(start.caret, 6, 'precondition: the caret is mid-word in the linked-to point');
  assert.equal(await pg.evaluate(() => document.querySelectorAll('#bl-panel .bl-item').length), 2,
    'precondition: the strip is open with two rows');

  // F6 is the door.
  await pg.keyboard.press('F6'); await settle(pg);
  const inPanel = await st();
  assert.equal(inPanel.inPanel, true, 'F6 must land focus inside the strip');
  assert.equal(inPanel.isRow, true, 'and on a ROW, not on the panel or a header control');
  assert.equal(inPanel.role, 'link', 'the row it lands on is the one that advertises itself');
  assert.match(inPanel.live, /Linked from/, 'and arriving says where you are (P4)');
  assert.equal(inPanel.shape, start.shape, 'reaching the panel must not touch the document');

  // Enter on the row does what the row says.
  const opened = await (async () => {
    await pg.keyboard.press('Enter'); await settle(pg);
    return pg.evaluate(() => !!zoomRoot.id);
  })();
  assert.equal(opened, true, 'Enter on a row opens the source point');

  // ...and the ring is its own way home, with the caret where it stood.
  const pg2 = await fresh();
  await pg2.evaluate(() => {
    const plan = mkNode('Plan'), target = mkNode('Draft the proposal');
    root.children = [plan, target];
    [plan, target].forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    const s = mkNode('Monday: see [[#' + target.id + ']]');
    s.type = 'ul'; plan.children.push(s); nodeMap.set(s.id, s); parentMap.set(s.id, plan);
    buildIndex(root, null); markDirty(); render();
    const c = [...document.querySelectorAll('.node-content')].find(e => e.dataset.id === target.id);
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
    setCaretByOffset(c, 6);
  });
  await settle(pg2);
  const home = () => pg2.evaluate(() => {
    const a = document.activeElement;
    return { isPoint: !!a.classList?.contains('node-content'),
             caret: a.classList?.contains('node-content') && a.dataset.editing ? getCaretOffset(a) : null };
  });
  for (const [n, key] of [[1, 'F6'], [2, 'F6']]) {
    await pg2.keyboard.press(key); await settle(pg2);
    if (n === 2) {
      const back = await home();
      assert.equal(back.isPoint, true, 'a step past the last panel goes back to the outline, not to <body>');
      assert.equal(back.caret, 6, 'and the caret lands exactly where it stood');
    }
  }
  // Escape is the other way home, from a fresh trip in.
  await pg2.keyboard.press('F6'); await settle(pg2);
  assert.equal(await pg2.evaluate(() => document.getElementById('bl-panel').contains(document.activeElement)), true);
  await pg2.keyboard.press('Escape'); await settle(pg2);
  const esc = await home();
  assert.equal(esc.isPoint, true, 'Escape from the panel returns to the point');
  assert.equal(esc.caret, 6, 'with the caret where it stood');

  // The regression the fix could have caused and must not: Tab still means DEPTH. A fresh page,
  // because this one deliberately restructures the document.
  const pg3 = await fresh();
  await pg3.evaluate(() => {
    const plan = mkNode('Plan'), target = mkNode('Draft the proposal');
    root.children = [plan, target];
    [plan, target].forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    const s = mkNode('Monday: see [[#' + target.id + ']]');
    s.type = 'ul'; plan.children.push(s); nodeMap.set(s.id, s); parentMap.set(s.id, plan);
    buildIndex(root, null); markDirty(); render();
    const c = [...document.querySelectorAll('.node-content')].find(e => e.dataset.id === target.id);
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg3);
  await pg3.keyboard.press('Tab'); await settle(pg3);
  assert.deepEqual(await pg3.evaluate(() => root.children.map(n => n.text + '(' + n.children.length + ')')),
    ['Plan(2)'], 'Tab from a point still indents it — the ring must not redefine the depth key');
  assert.equal(await pg3.evaluate(() => document.getElementById('bl-panel').contains(document.activeElement)),
    false, 'and Tab is not a second door into the panel');
  await pg.close(); await pg2.close(); await pg3.close();
});

// The census half: every member of the family, plus the NEGATIVE case. Five findings in a row
// were a capability applied to some siblings and not others, so the ring is driven per member
// rather than proved once on the one the issue happened to name.
// #1795: the row focus listener fills the Linked from / Unlinked references strip, and the old row's
// commit used to bump the generation on every move, so each arrow press re-rendered every point to
// look for mentions. Driven with real keys: the caret moves, the generation does not, the scan reads
// only the target's own name, and a real edit still reaches the strip.
test('#1795 arrowing between points leaves the generation alone, and an edit still reaches the strip', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const pts = ['Dragon', 'the cave', 'a dragon sleeps here', 'the hoard'].map(t => mkNode(t));
    for (let i = 0; i < 60; i++) pts.push(mkNode('filler ' + i));
    pts.forEach(n => { n.type = 'ul'; });
    root.children = pts; buildIndex(root, null); markDirty(); render();
    const c = document.querySelector(`.node-content[data-id="${pts[0].id}"]`);
    enterEdit(c, pts[0]); c.focus();
    const dt = window.displayText;
    window.__forMatch = 0;
    window.displayText = function (n, o) { if (o && o.forMatch) window.__forMatch++; return dt.apply(this, arguments); };
  });
  await settle(pg);
  const st = () => pg.evaluate(() => ({
    at: nodeById(document.activeElement.dataset.id)?.text, ver: _varsVer, reads: window.__forMatch,
    unlinked: [...document.querySelectorAll('#bl-panel.on .bl-unlinked-label')].map(e => e.textContent),
  }));
  const start = await st();
  assert.equal(start.at, 'Dragon');
  assert.deepEqual(start.unlinked, ['a dragon sleeps here'], 'precondition: the strip lists the one mention');
  await pg.evaluate(() => { window.__forMatch = 0; });
  const visited = [];
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp']) {
    await pg.keyboard.press(key); await settle(pg);
    visited.push((await st()).at);
  }
  assert.deepEqual(visited, ['the cave', 'a dragon sleeps here', 'the hoard', 'a dragon sleeps here', 'the cave', 'Dragon'],
    'the caret really moved point to point');
  const moved = await st();
  assert.equal(moved.ver, start.ver, 'leaving a point unchanged is not an edit, so the generation holds');
  assert.ok(moved.reads <= 12, `six moves read only the targets' own names, not all 64 points (${moved.reads} reads)`);
  assert.deepEqual(moved.unlinked, ['a dragon sleeps here'], 'and the strip still answers for Dragon');

  // A real edit: go to the hoard, mention the dragon, come back.
  for (let i = 0; i < 3; i++) { await pg.keyboard.press('ArrowDown'); await settle(pg); }
  await pg.keyboard.press('End');
  await pg.keyboard.type(' and the Dragon');
  for (let i = 0; i < 3; i++) { await pg.keyboard.press('ArrowUp'); await settle(pg); }
  const after = await st();
  assert.equal(after.at, 'Dragon');
  assert.ok(after.ver > moved.ver, 'typing bumped the generation');
  assert.deepEqual(after.unlinked.sort(), ['a dragon sleeps here', 'the hoard and the Dragon'], 'the edited point is found');
  assert.deepEqual(pageErrors, []);
});

test('F6 then keyboard Close resumes the original edit without reopening its dock', { skip: skip() }, async () => {
  for (const kind of ['fn', 'bl']) {
    const pg = await fresh();
    try {
      await pg.evaluate(kind => {
        commitActiveEdit();
        const n = mkNode('Draft the proposal' + (kind === 'fn' ? ' [^a]' : ''));
        if (kind === 'fn') root.footnotes = [{ id: 'a', text: 'due Friday' }];
        root.children = [n, mkNode(kind === 'bl' ? 'See [[#' + n.id + ']]' : 'Other')];
        buildIndex(root); markDirty(); render();
        const el = document.querySelector('.node-content');
        enterEdit(el, n); el.focus(); setCaretByOffset(el, 6);
      }, kind);
      await settle(pg);
      const panel = '#' + kind + '-panel';
      await pg.keyboard.press('F6');
      await settle(pg);
      assert.ok(await pg.locator(panel).evaluate(el => el.contains(document.activeElement)));
      await pg.keyboard.press('Shift+Tab');
      assert.ok(await pg.locator(panel + '-close').evaluate(el => el === document.activeElement), kind + ' close reached');
      await pg.keyboard.press('Enter');
      await settle(pg);
      assert.equal(await pg.evaluate(() => {
        const a = document.activeElement;
        return a.dataset.editing ? getCaretOffset(a) : null;
      }), 6, kind + ' restores the caret');
      await pg.keyboard.type('new ');
      await settle(pg);
      assert.match(await pg.evaluate(() => root.children[0].text), /^Draft new the proposal/);
      assert.equal(await pg.locator(panel).evaluate(el => el.classList.contains('on')), false, kind + ' stays closed');
      await pg.evaluate(() => { const el = document.activeElement; el.blur(); el.focus(); });
      await settle(pg);
      assert.ok(await pg.locator(panel).evaluate(el => el.classList.contains('on')), kind + ' returns for a fresh edit');
    } finally { await pg.close(); }
  }
});

test('#1465 C2 every docked panel is reachable, and F6 is unclaimed when none is', { skip: skip() }, async () => {
  // mode -> [what to seed, which panel id must take focus]
  const cases = [
    ['bl',   'bl-panel'],
    ['fn',   'fn-panel'],
    ['var',  'var-panel'],
    ['zoom', 'zoom-bl'],
    ['none', null],          // the negative case: nothing open, so the key stays the browser's
  ];
  for (const [mode, want] of cases) {
    const pg = await fresh();
    await pg.evaluate((mode) => {
      window.__f6 = [];
      document.addEventListener('keydown', e => { if (e.key === 'F6') window.__f6.push(e.defaultPrevented); });
      const plan = mkNode('Plan');
      const wantFn = mode === 'fn';
      const target = mkNode('Draft the proposal' + (wantFn ? ' [^a]' : ''));
      if (wantFn) root.footnotes = [{ id: 'a', text: 'due Friday' }];
      root.children = [plan, target];
      [plan, target].forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
      if (mode === 'bl' || mode === 'zoom') {
        const s = mkNode('Monday: see [[#' + target.id + ']]');
        s.type = 'ul'; plan.children.push(s); nodeMap.set(s.id, s); parentMap.set(s.id, plan);
      }
      buildIndex(root, null); markDirty(); render();
      window.__targetId = target.id;
    }, mode);
    await settle(pg);
    if (mode === 'zoom') {
      await pg.evaluate(() => zoomTo(window.__targetId));
      await settle(pg);
    } else {
      await pg.evaluate(() => {
        const c = [...document.querySelectorAll('.node-content')].find(e => e.dataset.id === window.__targetId);
        enterEdit(c, nodeById(c.dataset.id)); c.focus();
      });
      if (mode === 'var') await pg.keyboard.press('Control+Shift+V');
      await settle(pg);
    }
    if (want) {
      assert.equal(await pg.evaluate(w => {
        const e = document.getElementById(w);
        return !!e && (e.classList.contains('on') || e.classList.contains('zoom-bl'));
      }, want), true, `${mode}: precondition, ${want} is open`);
    }
    await pg.keyboard.press('F6'); await settle(pg);
    const r = await pg.evaluate((w) => ({
      inWanted: w ? !!document.getElementById(w)?.contains(document.activeElement) : false,
      onBody: document.activeElement === document.body,
      f6: window.__f6.slice(),
    }), want);
    if (want) {
      assert.equal(r.inWanted, true, `${mode}: F6 must land focus inside #${want}`);
      assert.deepEqual(r.f6, [true], `${mode}: and claim the key`);
      // Every member must also have a way BACK, or the ring is a new trap of the #1464 B1 kind.
      // The variables panel is the member that proves the armed-caret restore is load-bearing:
      // it is about the document, not a point, so it has no subject to fall back to.
      await pg.keyboard.press('F6'); await settle(pg);
      const home = await pg.evaluate(() => {
        const a = document.activeElement;
        return { isPoint: !!(a.classList?.contains('node-content') || a.classList?.contains('zoom-title')),
                 onBody: a === document.body, where: a.tagName + '.' + (a.className || '') };
      });
      assert.equal(home.isPoint, true,
        `${mode}: a step past the last panel must come home to a point, got ${home.where}`);
      assert.equal(home.onBody, false, `${mode}: and never to <body>`);
    } else {
      assert.deepEqual(r.f6, [false],
        'with no docked panel open F6 must stay unclaimed, so the browser keeps its own');
      assert.equal(r.onBody, false, 'and focus must not be thrown anywhere');
    }
    await pg.close();
  }
});

// 41. #1463 A4 — a code block leaked the internal pill token. Driven because the claim is about
// what the RENDERED block shows, and because the round-trip (convert away, get the pill back with
// its frozen roll) cannot be seen from source at all.
test('#1463 A4 a code block shows the source, and converting back restores the frozen pill', { skip: skip() }, async () => {
  const pg = await fresh();
  const before = await pg.evaluate(() => {
    document.getElementById('storage-warn')?.remove();
    const n = mkNode('Damage {2d6} to the orc');
    n.type = 'ul'; root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null); markDirty(); render();
    promoteInlineShorthand(n);
    buildIndex(root, null); markDirty(); render();
    return { text: n.text, key: (n.dice || [])[0]?.key || null, roll: (n.dice || [])[0]?.value ?? null };
  });
  assert.match(before.text, /\[\[dice:[a-z0-9]+\]\]/, 'precondition: the pill folded to a token');
  assert.ok(before.key, 'precondition: with a sidecar record');

  const asCode = await pg.evaluate(() => {
    const n = root.children[0];
    n.type = 'code'; n.text = '```' + n.text;     // what the / applier produces
    buildIndex(root, null); markDirty(); render();
    return {
      rendered: (document.querySelector('#outline pre.md-code')?.textContent || ''),
      text: n.text,
    };
  });
  assert.equal(asCode.rendered, 'Damage {2d6} to the orc',
    'the code block must show the authored source, not the opaque internal key');
  assert.doesNotMatch(asCode.rendered, /\[\[dice:/, 'and never the token');
  assert.match(asCode.text, /\[\[dice:/, 'while node.text keeps the token — the render unfolds, the model does not');

  // Convert away: the pill comes back LIVE, with the same key and the same frozen roll.
  const back = await pg.evaluate(() => {
    const n = root.children[0];
    n.type = 'ul'; n.text = n.text.replace(/^```/, '');
    buildIndex(root, null); markDirty(); render();
    return { text: n.text, key: (n.dice || [])[0]?.key || null, roll: (n.dice || [])[0]?.value ?? null,
             pill: !!document.querySelector('#outline .node-content [data-key]') };
  });
  assert.equal(back.key, before.key, 'the same pill, not a fresh one');
  assert.equal(back.roll, before.roll, 'and the same frozen roll — a code-block detour must not re-roll');
  await pg.close();
});

// 42. #1490 — Escape out of an edit. Driven because every claim is about what the keyboard does
// from a state where activeElement never changes: reading activeElement alone is exactly how the
// issue concluded the arrows were dead when they were in fact moving the row cursor.
test('#1490 Escape leaves a cursor you can hear, and Enter gets back into that point', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('One'), mkNode('Two'), mkNode('Three')];
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content')[1];
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg);
  const st = () => pg.evaluate(() => {
    const a = document.activeElement, cur = document.querySelector('.node-cursor');
    return {
      onBody: a === document.body || a === vlist,   // #1824: the rung parks on the tree, still not on a point
      editing: a.classList?.contains('node-content') && a.dataset.editing ? nodeById(a.dataset.id)?.text : null,
      caret: a.classList?.contains('node-content') && a.dataset.editing ? getCaretOffset(a) : null,
      cursorRow: cur ? nodeById(cur.dataset.id)?.text : null,
      live: (document.getElementById('a11y-live') || {}).textContent || '',
      model: root.children.map(n => n.text),
    };
  });

  await pg.keyboard.press('Escape'); await settle(pg);
  const esc = await st();
  assert.equal(esc.onBody, true, 'blur is still the rung (focus on the tree, #1824): focus on the point would re-enter the edit');
  assert.equal(esc.cursorRow, 'Two', 'but the cursor is PAINTED on the point you left, not nowhere');
  assert.equal(esc.live, 'Two, 2 of 3', 'and said, with its position — there is no focused element to fall back on');

  // The arrows were never dead; they move the cursor. Now they say so too.
  await pg.keyboard.press('ArrowDown'); await settle(pg);
  let r = await st();
  assert.equal(r.cursorRow, 'Three'); assert.equal(r.live, 'Three, 3 of 3');
  await pg.keyboard.press('ArrowUp'); await settle(pg);
  r = await st();
  assert.equal(r.cursorRow, 'Two'); assert.equal(r.live, 'Two, 2 of 3');

  // Enter is the way back IN, on the point under the cursor — not the different point Tab lands on.
  await pg.keyboard.press('Enter'); await settle(pg);
  const back = await st();
  assert.equal(back.editing, 'Two', 'Enter re-enters the point the cursor was on');
  assert.equal(back.caret, 3, 'at the end of its text, as the chrome restore does');
  await pg.keyboard.type('!', { delay: 40 }); await settle(pg);
  assert.deepEqual((await st()).model, ['One', 'Two!', 'Three'], 'and typing goes where it looks like it will');

  // The negative case: a dialog owns its own Enter, because it holds focus and this branch is
  // gated on <body>. Without that gate the row cursor would fire under every open surface.
  const pg2 = await fresh();
  await pg2.evaluate(() => {
    root.children = [mkNode('One'), mkNode('Two')];
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content')[1];
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg2);
  await pg2.keyboard.press('Escape'); await settle(pg2);
  await pg2.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await settle(pg2);
  assert.equal(await pg2.evaluate(() => document.activeElement === document.body), false,
    'precondition: the builder holds focus, so the row-cursor Enter is out of reach');
  await pg2.close(); await pg.close();
});

// 42b. #1818 #1822 #1823 #1824: what assistive tech is handed, read from Chromium's own AX tree.
// Driven because every one of these is a fact about the computed tree (accessible names, roles,
// focus) that no source pin can see: an aria-label the name computation ignores passes its pin.
test('#1822 the tree, its pills and the row cursor read as what they are to assistive tech', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('One'), mkNode('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |'), mkNode('Three')];
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    root.children[1].type = 'base';
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content')[0];
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('End'); await pg.keyboard.type(' {2d6}', { delay: 30 }); await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  const cdp = await pg.context().newCDPSession(pg);
  const ax = async () => (await cdp.send('Accessibility.getFullAXTree')).nodes
    .filter(n => !n.ignored).map(n => ({ role: n.role?.value, name: n.name?.value || '' }));
  const live = () => pg.evaluate(() => (document.getElementById('a11y-live') || {}).textContent || '');
  const total = () => pg.evaluate(() => document.querySelector('.dice-roll .dice-total')?.textContent);

  // #1822: each row is named by its words alone, no control labels around them.
  let tree = await ax();
  const items = tree.filter(n => n.role === 'treeitem').map(n => n.name);
  assert.equal(items.length, 3, `three rows in the tree (${items})`);
  assert.equal(items[0], `One ${await total()}`, 'the row reads what it shows; the pill itself names the roll');
  assert.equal(items[1], 'Base, 2 columns, 2 rows', '#1818: a base is a summary, not its source');
  assert.equal(items[2], 'Three');
  // #1823: the pill is a button (its pencil still one too), the editor a named textbox.
  const pills = tree.filter(n => n.name.startsWith('Dice roll 2d6'));
  assert.deepEqual(pills.map(n => n.role), ['button'], 'exactly one dice pill, and it is a button');
  assert.deepEqual(tree.filter(n => n.name === 'Edit dice').map(n => n.role), ['button'], 'the edit door stays reachable');
  assert.equal(tree.filter(n => n.role === 'textbox' && n.name === 'Point').length, 2, 'two text points, the base is no textbox');

  // #1824: the cursor's focus home is the tree, with the cursor row as its active descendant.
  const focus = () => pg.evaluate(() => {
    const ad = vlist.getAttribute('aria-activedescendant'), el = ad && document.getElementById(ad);
    return { onTree: document.activeElement === vlist, ad: el ? nodeById(el.dataset.id).text.split('\n')[0] : ad,
             cursorIsAd: !!el && el.classList.contains('node-cursor') };
  });
  let f = await focus();
  assert.equal(f.onTree, true, 'Escape parks focus on the tree, so a screen reader passes the arrows through');
  assert.match(String(f.ad), /^One /, 'with the row it left as the active descendant');
  assert.equal(f.cursorIsAd, true, 'the same row the cursor paints');
  assert.match(await live(), /^One \d+, 1 of 3$/);
  await pg.keyboard.press('ArrowDown'); await settle(pg);
  f = await focus();
  assert.equal(f.onTree, true, 'the arrows keep focus on the tree');
  assert.equal(f.ad, '| A | B |', 'and the active descendant follows the cursor');
  assert.equal(await live(), 'Base, 2 columns, 2 rows, 2 of 3', '#1818: the cursor says the summary too');

  // #1822: the name follows an in-place repaint (a re-roll), not the words the row was built with.
  const before = await total();
  for (let i = 0; i < 12 && (await total()) === before; i++)
    await pg.evaluate(() => { const n = root.children[0]; rerollDice(n, n.dice[0].key); });
  const after = await total();
  assert.notEqual(after, before, 'precondition: a re-roll changed the total');
  assert.equal(await pg.evaluate(() => document.querySelector('.node[data-id="' + root.children[0].id + '"]').getAttribute('aria-label')),
    `One ${after}`);

  // and Enter from the tree still gets back in (the #1490 way in, now gated on the tree too).
  await pg.keyboard.press('ArrowDown'); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await pg.evaluate(() => document.activeElement.dataset?.editing ? nodeById(document.activeElement.dataset.id).text : null),
    'Three', 'Enter on the tree re-enters the point under the cursor');
  await pg.close();
});

// 43. #1244 — an imported bibliography you can CITE. Driven because the claim is about what the two
// P2 doors OFFER after a real import, and because the defect it fixes was a silent wrong answer:
// citing by your reference manager's key used to make a second, EMPTY footnote beside the real one.
test('#1244 an imported source is citable by its own key, and both doors offer it', { skip: skip() }, async () => {
  const BIB = '@book{ives2019, title = {The Politics of Memory}, author = {Ives, Sarah}, year = {2019}, publisher = {Harvard University Press}}';
  const pg = await fresh();
  await pg.evaluate((BIB) => {
    root.children = []; root.footnotes = [];
    const res = bibToPoints(BIB);
    res.points.forEach(p => root.children.push(p));
    migrateFootnotesToStore(res.points[0], root.footnotes);   // the real insert-path lift
    const attach = (n, parent) => { nodeMap.set(n.id, n); parentMap.set(n.id, parent); (n.children || []).forEach(k => attach(k, n)); };
    res.points.forEach(p => attach(p, root));
    const claim = mkNode('Memory is contested');
    claim.type = 'ul'; root.children.push(claim); nodeMap.set(claim.id, claim); parentMap.set(claim.id, root);
    buildIndex(root, null); markDirty(); render();
    window.__claimId = claim.id;
  }, BIB);
  await settle(pg);

  const imported = await pg.evaluate(() => ({
    refText: root.children[0].children[0].text,
    store: (root.footnotes || []).map(f => ({ id: f.id, text: (f.text || '').slice(0, 40) })),
  }));
  assert.match(imported.refText, /\[\^ives2019\]/,
    'the lift must KEEP the cite key as the marker, or nothing downstream can name this source');
  assert.equal(imported.store.length, 1);
  assert.equal(imported.store[0].id, 'ives2019');

  // The defect: citing by the key you already know used to mint a SECOND, empty entry.
  const cited = await pg.evaluate(() => {
    const n = nodeById(window.__claimId);
    n.text = 'Memory is contested [^ives2019]';
    buildIndex(root, null); markDirty(); render();
    syncFnEntries(n);
    return {
      count: (root.footnotes || []).length,
      resolves: (root.footnotes.find(f => f.id === 'ives2019') || {}).text || '',
    };
  });
  assert.equal(cited.count, 1, 'citing the key must reuse the imported footnote, not add an empty twin');
  assert.match(cited.resolves, /Ives, Sarah\. The Politics of Memory/, 'and it resolves to the real citation');

  // P2 door one: the Cite-footnote picker offers it, named by its text rather than by an opaque id.
  await pg.evaluate(() => {
    const c = [...document.querySelectorAll('.node-content')].find(e => e.dataset.id === window.__claimId);
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
    openCitePicker(window.__claimId, { offset: editableText(c).length });
  });
  await settle(pg);
  const picks = await pg.evaluate(() => [...document.querySelectorAll('.tpl-row .tpl-pick')]
    .map(e => e.getAttribute('aria-label')));
  assert.equal(picks.length, 1, 'exactly one citable footnote is offered');
  assert.match(picks[0], /Cite footnote 1: Ives, Sarah\. The Politics of Memory/);
  await pg.keyboard.press('Escape'); await settle(pg);

  // P2 door two: the Footnotes manager lists it, with its use count.
  await pg.evaluate(() => document.getElementById('btn-footnotes')?.click());
  await settle(pg);
  const rows = await pg.evaluate(() => [...document.querySelectorAll('.tpl-row')].map(e => (e.textContent || '').trim()));
  assert.equal(rows.length, 1, 'the manager lists the one imported source');
  assert.match(rows[0], /Ives, Sarah\. The Politics of Memory/);
  assert.match(rows[0], /2 uses/,
    'two markers now point at ONE citation — the reference point the import made, and the claim. ' +
    'That count IS the fix: before it, the claim had its own empty footnote and this read "1 use".');
  await pg.close();
});

// The point menu flipped to the left of its bullet with nothing to stop it at the window's edge: on a 390px
// phone it was half off the screen from the sixth level, and on touch it is the only door to Delete.
// It may not cover the bullet either: driven, lifting the finger then pressed whichever row was under it.
test('a point\'s menu, and every menu that drops from the text, opens on the screen at phone sizes', { skip: skip() }, async () => {
  for (const [w, h] of [[390, 664], [360, 640], [320, 568], [640, 600]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
    const pg = await ctx.newPage(); await pg.goto(APP); await settle(pg);
    const boxes = await pg.evaluate(async () => {
      closeIo(); root.children = []; let at = root;
      for (let i = 1; i <= 12; i++) { const n = mkNode('Level ' + i); at.children.push(n); at = n; }
      buildIndex(root, null); markDirty(); render(); document.activeElement?.blur();
      const out = [], frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const b of document.querySelectorAll('.node-row > .bullet')) {
        showBulletPopup(b.closest('.node').dataset.id, b); await frame();
        const r = document.getElementById('bpop').getBoundingClientRect(), a = b.getBoundingClientRect();
        out.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, onBullet: r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top, tight: a.right + 4 + r.width > innerWidth - 8 && a.left - r.width - 4 < 8 });
        hideBpop();
      }
      return out;
    });
    assert.ok(boxes.some(b => b.tight), `at ${w}px some bullet has room on neither side, or this proves nothing`);
    for (const [i, b] of boxes.entries()) assert.ok(b.left >= 8 && b.right <= w - 8 && b.top >= 8 && b.bottom <= h && !b.onBullet, `level ${i + 1} at ${w}px: ${JSON.stringify(b)}`);
    await ctx.close();
  }
  // A keyboard covers the bottom of the page without shrinking innerHeight, so stand one in.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });
  const pg = await ctx.newPage(); await pg.goto(APP); await settle(pg);
  const r = await pg.evaluate(async () => {
    closeIo(); Object.defineProperty(visualViewport, 'height', { get: () => 364 });
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), out = {};
    const el = document.getElementById('brace-menu'); el.innerHTML = '<div style="height:600px">rows</div>'; el.style.display = 'block';
    for (const y of [40, 150, 280]) { placePopup(el, { left: 60, top: y, bottom: y + 22 }); await frame(); const b = el.getBoundingClientRect(); out[y] = [b.top, b.bottom]; }
    return out;
  });
  for (const [y, [top, bottom]] of Object.entries(r)) assert.ok(top >= 8 && bottom <= 356 && bottom - top > 80 && (top >= +y + 22 || bottom <= +y), `anchor at ${y}: ${top}..${bottom} is above the keyboard and off its own line`);
  await ctx.close();
});

test('a list reads as text: properties end their line, row doors wait, and an opened point is a clean page', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.setViewportSize({ width: 1100, height: 700 });
  await pg.evaluate(() => {
    const k = (t, props, kids = []) => Object.assign(mkNode(t), { props: Object.entries(props).map(([key, val]) => ({ key, val })), children: kids });
    root.children = [k('Budget', {}, [k('Slate', { cost: '1450' }), k('Scaffold', { cost: '600' }),
      k('A long line that needs the whole width of the column to itself and then goes on past the end of it', { cost: '39' })]), k('Alone', {})];
    buildIndex(root, null); markDirty(); render(); document.activeElement?.blur();
  });
  await pg.mouse.move(5, 690); await settle(pg);
  const rows = await pg.evaluate(() => root.children[0].children.map(n => {
    const row = document.querySelector(`.node[data-id="${n.id}"] > .node-row`), b = e => e.getBoundingClientRect(), t = b(row.querySelector('.node-content')), c = b(row.querySelector('.props-area'));
    return { right: Math.round(c.right), text: Math.round(t.left), chip: Math.round(b(row.querySelector('.prop-chip')).left), beside: c.top < t.bottom - 4 && c.left >= t.right - 1, under: c.top >= t.bottom - 1, h: row.offsetHeight }; }));
  assert.ok(rows[0].beside && rows[1].beside && rows[0].h < 36, 'a short point and its property share one line: ' + JSON.stringify(rows));
  assert.ok(rows[2].under, 'a long point keeps its full width and the property drops under it');
  assert.equal(rows[0].right, rows[1].right, 'properties beside their text end on one edge');
  assert.ok(Math.abs(rows[2].chip - rows[2].text) <= 4, 'one that drops starts under its own text, not nearer the next point');
  const door = () => pg.evaluate(() => getComputedStyle(document.querySelector('.node-row > .addrow-affordance')).opacity);
  assert.equal(await door(), '1', 'Guided teaches, so the row doors show');
  await pg.evaluate(() => { setVerbosity('standard'); document.activeElement?.blur(); }); await settle(pg);
  await waitFn(pg, () => getComputedStyle(document.querySelector('.node-row > .addrow-affordance')).opacity === '0');   // Standard: they wait
  await pg.hover('.node-row:has(> .addrow-affordance)');
  await waitFn(pg, () => getComputedStyle(document.querySelector('.node-row > .addrow-affordance')).opacity === '1');
  await pg.mouse.move(5, 690);
  await pg.evaluate(() => moveRowCursor(root.children[0].id)); await settle(pg);
  await waitFn(pg, () => getComputedStyle(document.querySelector('.node-row > .addrow-affordance')).opacity === '1');   // the keyboard's way to see them

  const page = () => pg.evaluate(() => ({ from: document.getElementById('zoom-bl')?.hidden === false, view: !!document.querySelector('.zoom-view-toggle') }));
  await pg.evaluate(() => zoomTo(root.children[1].id)); await waitFn(pg, () => blGatherWarm(zoomRoot.id)); await settle(pg);
  assert.deepEqual(await page(), { from: false, view: false }, 'nothing links here and there is nothing to lay out, so neither shows');
  await pg.evaluate(() => { const n = mkNode('See [[#' + root.children[1].id + ']]'); root.children.push(n); buildIndex(root, null); markDirty(); render(); });
  await waitFn(pg, () => document.getElementById('zoom-bl')?.hidden === false);
  await pg.evaluate(() => zoomTo(root.children[0].id)); await settle(pg);
  assert.equal((await page()).view, true, 'a point with several children offers Cards');
  assert.deepEqual(pageErrors, []);
  await pg.close();
  // The marker column is wider on touch. Text too wide for the room beside it falls below its own bullet.
  const phone = await touchPage();
  const fell = await phone.evaluate(() => {
    const long = 'A long line that needs more than the whole width of a phone to itself', k = (t, x) => Object.assign(mkNode(t), { props: [{ key: 'cost', val: '39' }] }, x);
    root.children = [k(long), k('- [ ] ' + long, { type: 'todo' }), k('## ' + long, { type: 'h2' }), ...Array.from({ length: 101 }, (_, i) => k(i === 8 || i === 100 ? long : 'Step', { type: 'ol' }))];
    buildIndex(root, null); markDirty(); render();
    return [0, 1, 2, 11, 103].map(i => { const e = document.querySelector(`.node[data-id="${root.children[i].id}"] > .node-row`); if (!e) return 'not drawn';
      const m = e.querySelector('.bullet').getBoundingClientRect(), c = e.querySelector('.node-content').getBoundingClientRect(); return c.top < m.bottom && c.left >= m.right - 1; });
  });
  assert.deepEqual(fell.slice(0, 4), [true, true, true, true], 'text stays beside its bullet: ' + fell);
});

// 44. #1493 — a code block must survive both exports. Driven because the failure was in what
// SHIPPED, and because the round trip (export, re-import, still a code block with the same lines)
// is the export's own stated spec and cannot be seen from source.
test('#1493 a code block exports as a code block, keeps its lines, and round-trips', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const out = {};
    const mk = (text) => {
      const n = mkNode(text); n.type = 'code';
      root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
      buildIndex(root, null); markDirty(); render();
      return { node: n, md: toMarkdown(root), web: String(nodeToReadonlyHtml(n, varMapAt(n))) };
    };
    out.multi = mk('```js\nconst x = 1;\nconsole.log(x);');
    out.plain = mk('```hello world');
    // the round trip, which is the spec: export -> import -> the same block
    const back = markdownToPoints(out.multi.md);
    out.reimported = (back.points || back).map(p => ({ type: p.type, text: p.text }));
    return out;
  });

  // Markdown: a real fence, the language on it, every line still a line.
  const lines = r.multi.md.split('\n');
  assert.ok(lines.includes('```js'), `the fence carries the language, got:\n${r.multi.md}`);
  assert.ok(lines.includes('const x = 1;') && lines.includes('console.log(x);'),
    'both lines survive as lines — they used to be joined by spaces into one');
  assert.doesNotMatch(r.multi.md, /- `/, 'and it is a block, not an inline span in a list item');
  assert.doesNotMatch(r.multi.md, /`js const x/, 'the language token is not part of the code');

  // Web page: a real code block, not a paragraph div holding a literal fence.
  assert.match(r.multi.web, /<pre class="ro-code"><code class="language-js">/);
  assert.match(r.multi.web, /const x = 1;\nconsole\.log\(x\);/, 'with its line breaks intact');
  assert.doesNotMatch(r.multi.web, /```/, 'and no leaked fence');
  assert.doesNotMatch(r.plain.web, /```/);
  assert.match(r.plain.web, /<pre class="ro-code"><code>hello world<\/code><\/pre>/);

  // The round trip: what came back is the same code block, not prose.
  assert.equal(r.reimported.length, 1);
  assert.equal(r.reimported[0].type, 'code', 'a re-imported code block is still a code block');
  assert.match(r.reimported[0].text, /const x = 1;/);
  assert.match(r.reimported[0].text, /console\.log\(x\);/);
  await pg.close();
});

// The shared page takes its look from the app's live stylesheet, so prove that on a real export: open the
// file it would download and compare what each element computes to with the same element in the app.
test('the shareable page wears the app\'s own type, colours and tables, in both themes and on paper', { skip: skip() }, async () => {
  const pg = await fresh();
  const html = await pg.evaluate(() => {
    const k = (t, type, x) => Object.assign(mkNode(t), { type }, x);
    root.children = [k('# Plan', 'h1'), k('## Costs', 'h2'), k('> A quote', 'quote'), k('- [x] Done', 'todo'), k('#TODO Paint #hall', 'todo'),
      k('With `code` and ==light== [out](https://example.org)', 'ul', { props: [{ key: 'owner', val: 'Maren' }] }),
      k('| Item | Cost |\n| --- | ---: |\n| Roof | 12 |', 'para')];
    buildIndex(root, null); markDirty(); render();
    applyTheme('dark');   // the author's choice must not travel: the reader's setting decides
    const page = docToReadonlyHtml(root, readonlyThemeCss);
    applyTheme('light');
    return page;
  });
  await settle(pg);
  assert.doesNotMatch(html, /: ;/, 'a rule that Chromium cannot serialize arrives with holes: write its longhands out');
  assert.doesNotMatch(html, /body > :not|body>\*/, 'the app\'s own print rules would blank the page');
  const read = () => {
    const out = {};
    for (const s of ['h1.md-h', 'h2.md-h', '.md-bq', '.md-task-check', '.todo-state', '.hashtag', 'code', '.md-hl', '.prop-chip', '.prop-key', '.md-table th', '.md-table td.mt-a-right', 'a[href^=https]']) {
      const el = (document.querySelector('#outline') || document).querySelector(s); if (!el) { out[s] = null; continue; }
      const g = getComputedStyle(el), b = getComputedStyle(el, '::before');
      out[s] = [g.fontFamily, g.fontSize, g.fontWeight, g.fontStyle, g.fontVariationSettings, g.letterSpacing, g.lineHeight, g.textTransform, g.textAlign.replace('left', 'start'), el.matches('input') ? '' : g.color, g.backgroundColor, g.borderBottom, g.borderLeft, g.borderRadius, g.paddingLeft, b.content, b.borderBottomWidth].join(' | ');
    }
    return out;
  };
  const app = await pg.evaluate(read);
  const page = await browser.newPage();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(Object.values(app).every(Boolean), 'the sample holds every kind of mark');
  assert.deepEqual(await page.evaluate(read), app, 'each mark computes to what the app shows');
  const look = () => page.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, h1: Math.round(document.querySelector('h1').getBoundingClientRect().height), fonts: ['Geist', 'Fraunces'].every(f => document.fonts.check('16px ' + f)), wide: document.documentElement.scrollWidth - innerWidth }));
  const light = await look();
  assert.deepEqual({ ...light, h1: light.h1 > 20 }, { bg: 'rgb(247, 244, 237)', h1: true, fonts: true, wide: 0 }, 'paper background, the app\'s faces loaded under the page\'s own policy');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.ro-list')).marginBottom), '0px', 'the app\'s reset came along, so no browser default margins');
  await page.emulateMedia({ colorScheme: 'dark' });
  assert.equal((await look()).bg, 'rgb(27, 24, 21)', 'dark follows the reader');
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
  const paper = await look();
  assert.equal(paper.bg, 'rgb(247, 244, 237)', 'paper is never the dark palette');
  assert.ok(paper.h1 > 20, 'and the page still has its words');
  await page.close(); await pg.close();
});

// 45. #1493 — and the three surfaces agree on a block holding a pill. They showed three different
// strings for one literal block; the owner's call is the SOURCE everywhere.
test('#1493 screen, Markdown and web page show a code block the same way', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const n = mkNode('Damage {2d6} to the orc'); n.type = 'ul';
    root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null); markDirty(); render();
    promoteInlineShorthand(n);
    n.type = 'code'; n.text = '```' + n.text;
    buildIndex(root, null); markDirty(); render();
    return {
      screen: (document.querySelector('#outline pre.md-code')?.textContent || ''),
      md: toMarkdown(root),
      web: String(nodeToReadonlyHtml(n, varMapAt(n))),
      text: n.text,
    };
  });
  const WANT = 'Damage {2d6} to the orc';
  assert.equal(r.screen, WANT, 'screen');
  assert.ok(r.md.split('\n').includes(WANT), `Markdown export, got:\n${r.md}`);
  assert.ok(r.web.includes(WANT), `web page export, got:\n${r.web}`);
  // None of them leaks the internal name, and the model still holds the token.
  for (const [where, s] of [['screen', r.screen], ['markdown', r.md], ['web', r.web]])
    assert.doesNotMatch(s, /\[\[dice:/, `${where} must never show the internal token`);
  assert.match(r.text, /\[\[dice:/, 'the model is untouched: the surfaces read it, they do not rewrite it');
  await pg.close();
});

// 46. #1496 — Enter on a focused in-content control fired twice: the control acted, then the
// document-level #1490 row-cursor gate saw <body> and opened the point behind it, and the NEXT
// Enter split that point. Driven, and driven as a CENSUS, because the family is every control that
// repaints on activate and the defect was reported on only one member of it.
test('#1496 Enter on a focused in-content control acts once and chains, on every member', { skip: skip() }, async () => {
  // [label, text to type, selector for the control]
  const FAMILY = [
    ['dice',      'Attack {2d6+3}',            '[data-key]'],
    ['oracle',    'Q {oracle: likely}',        '[data-key]'],
    ['deck',      'D {shuffle 2: a|b|c|d}',    '[data-key]'],
    ['cycle',     'C {cycle: dawn|noon|dusk}', '[data-key]'],
    ['pick',      'P {sword|axe|bow}',         '[data-key]'],
    ['clock',     'Track [o 0/6]',             '.clock'],
    ['taskcheck', '- [ ] do it',               '.md-task-check'],
    // The negative case, and it BOUNDS the fix: a spoiler toggles a class instead of repainting, so
    // focus never fell to <body> and it never had the defect. If it ever starts failing here, the
    // guard has been widened past what it should cover.
    ['spoiler',   '>! secret',                 '.md-spoiler'],
  ];

  for (const [label, typed, sel] of FAMILY) {
    const pg = await fresh();
    // TYPE it, never seed: seeding replaces root.children and orphans the cursor, which silently
    // disables the very gate under test. That is exactly how the original report's contrast case
    // came out clean and mis-stated the precondition.
    await pg.evaluate(() => {
      const c = document.querySelector('.node-content');
      enterEdit(c, nodeById(c.dataset.id)); c.focus();
    });
    await pg.keyboard.type(typed, { delay: 18 }); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg);

    const focused = await pg.evaluate(s => { const el = document.querySelector(s); if (!el) return false; el.focus(); return true; }, sel);
    assert.equal(focused, true, `${label}: precondition, the control rendered and can take focus`);
    await settle(pg);

    const snap = () => pg.evaluate(() => ({
      rows: root.children.length,
      editing: !!document.querySelector('.node-content[data-editing]'),
      onControl: document.activeElement !== document.body && !document.activeElement.classList.contains('node-content'),
      live: (document.getElementById('a11y-live') || {}).textContent || '',
    }));
    const before = await snap();
    assert.equal(before.rows, 1, `${label}: precondition, one point`);

    await pg.keyboard.press('Enter'); await settle(pg);
    const one = await snap();
    assert.equal(one.editing, false, `${label}: Enter must not open the point for editing`);
    assert.equal(one.rows, 1, `${label}: Enter must not change the document shape`);
    assert.equal(one.onControl, true, `${label}: focus must stay on the control so the next Enter repeats it`);

    await pg.keyboard.press('Enter'); await settle(pg);
    const two = await snap();
    assert.equal(two.rows, 1, `${label}: a SECOND Enter must not add a point — the reported symptom`);
    assert.equal(two.editing, false, `${label}: nor open the point`);
    await pg.close();
  }
});

// 47. #1496 — and the gate it gutters must still do its own job (#1490).
test('#1496 the row-cursor Enter still works when nothing else handled the key', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('One'), mkNode('Two'), mkNode('Three')];
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content')[1];
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  const parked = await pg.evaluate(() => ({
    onBody: document.activeElement === document.body || document.activeElement === vlist,
    cursor: document.querySelector('.node-cursor') ? nodeById(document.querySelector('.node-cursor').dataset.id).text : null,
  }));
  assert.equal(parked.onBody, true, 'precondition: the blur rung parks focus on the tree (#1824), no field or dialog');
  assert.equal(parked.cursor, 'Two', 'with the row cursor on the point it left');

  await pg.keyboard.press('Enter'); await settle(pg);
  const back = await pg.evaluate(() => {
    const a = document.activeElement;
    return { editing: a.dataset && a.dataset.editing ? nodeById(a.dataset.id).text : null,
             caret: a.dataset && a.dataset.editing ? getCaretOffset(a) : null };
  });
  assert.equal(back.editing, 'Two', 'an unhandled Enter still enters the point under the cursor');
  assert.equal(back.caret, 3, 'at the end of its text');
  await pg.close();
});

// 48. #1497 — two aria-modal dialogs opened without taking focus, so they had no keyboard exit at
// all and keys reached the document behind the scrim. Driven, and driven through the REAL door,
// because the whole defect is about where focus is and a source pin cannot see that.
test('#1497 a dialog opened from the point menu takes focus, holds Tab, and Escape returns to the point', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('First point'), mkNode('R {2d6+3}')];
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    promoteInlineShorthand(root.children[1]);
    buildIndex(root, null); markDirty(); render();
    const c = [...document.querySelectorAll('.node-content')][1];
    enterEdit(c, nodeById(c.dataset.id)); c.focus();
  });
  await settle(pg);
  const before = await pg.evaluate(() => root.children.map(n => n.text));

  // The real keyboard door: Shift+F10, walk to the row, Enter.
  await pg.keyboard.press('Shift+F10'); await settle(pg);
  let reached = false;
  for (let i = 0; i < 30 && !reached; i++) {
    await pg.keyboard.press('ArrowDown'); await settle(pg);
    reached = await pg.evaluate(() => /Show distribution/i.test((document.activeElement.textContent || '')));
  }
  assert.equal(reached, true, 'precondition: the Show distribution row is reachable in the point menu');
  await pg.keyboard.press('Enter'); await settle(pg);

  const st = () => pg.evaluate(() => {
    const card = document.getElementById('io-card'), a = document.activeElement;
    return { open: getComputedStyle(card).display, inDialog: card.contains(a),
             isPoint: !!a.classList?.contains('node-content'),
             texts: root.children.map(n => n.text),
             // SHAPE, not text: opening the dialog blurs the point, which refolds its pill and
             // legitimately rewrites the text. Indenting is what changes the shape, and indenting
             // through the scrim is the claim under test.
             shape: root.children.map(n => (n.children || []).length).join(',') + '|' + root.children.length };
  });
  const opened = await st();
  assert.equal(opened.open, 'block', 'the dialog is open');
  assert.equal(opened.inDialog, true, 'and focus is INSIDE it — the whole defect was that it was not');
  // Baseline taken AFTER the open, so the refold is already accounted for.
  const baseShape = opened.shape, baseTexts = opened.texts;

  // Tab must stay in the dialog rather than indenting the outline behind the scrim.
  await pg.keyboard.press('Tab'); await settle(pg);
  const tabbed = await st();
  assert.equal(tabbed.inDialog, true, 'Tab stays inside the dialog');
  assert.equal(tabbed.shape, baseShape, 'and does not indent the document behind it');

  // Typing must not author into the document under the scrim.
  await pg.keyboard.type('XYZ', { delay: 40 }); await settle(pg);
  const typed = await st();
  assert.deepEqual(typed.texts, baseTexts, 'keystrokes must not reach the document behind an aria-modal dialog');
  assert.equal(typed.shape, baseShape);

  // Escape closes it and hands the caret back.
  await pg.keyboard.press('Escape'); await settle(pg);
  const closed = await st();
  assert.equal(closed.open, 'none', 'Escape closes it — it could not before, because Escape never reached it');
  assert.equal(closed.isPoint, true, 'and focus returns to the point');
  assert.equal(closed.shape, baseShape, 'with the document shape untouched throughout');
  assert.equal(before.length, 2, 'and the document still has its two points');
  await pg.close();
});

// 49. #1497 — the census. The fix is in the shell, so it must hold for the whole family, including
// the read-only reports that have no input to focus and the callers that pick their own field.
test('#1497 every dialog lands focus inside itself, whichever door opened it', { skip: skip() }, async () => {
  // [label, how to open it]
  const DIALOGS = [
    ['distribution', () => { const n = root.children[1]; openDistributionPanel(n, 'dice', (n.dice || [])[0].key); }],
    ['pill audit',   () => { const p = root.children[2]; openPillAudit(p, (p.math || [])[0].key); }],
    ['footnotes',    () => document.getElementById('btn-footnotes').click()],
    ['appearance',   () => document.getElementById('btn-appearance').click()],
    ['import',       () => document.getElementById('btn-import').click()],
  ];
  for (const [label] of DIALOGS) {
    const pg = await fresh();
    await pg.evaluate(() => {
      const roll = mkNode('R {2d6+3}');
      const tot  = mkNode('Kitchen {= sum(cost)}');
      const kid  = mkNode('Cabinets {prop cost: 1200}');
      tot.children = [kid];
      root.children = [mkNode('First point [^a]'), roll, tot];
      root.footnotes = [{ id: 'a', text: 'a source' }];
      const attach = (n, par) => { n.type = n.type || 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, par); (n.children || []).forEach(k => attach(k, n)); };
      root.children.forEach(n => attach(n, root));
      buildIndex(root, null); markDirty(); render();
      root.children.forEach(n => { promoteInlineShorthand(n); (n.children || []).forEach(k => promoteInlineShorthand(k)); });
      buildIndex(root, null); markDirty(); render();
    });
    await settle(pg);
    const idx = DIALOGS.findIndex(d => d[0] === label);
    await pg.evaluate((i) => {
      const opens = [
        () => { const n = root.children[1]; openDistributionPanel(n, 'dice', (n.dice || [])[0].key); },
        () => { const p = root.children[2]; openPillAudit(p, (p.math || [])[0].key); },
        () => document.getElementById('btn-footnotes').click(),
        () => document.getElementById('btn-appearance').click(),
        () => document.getElementById('btn-import').click(),
      ];
      opens[i]();
    }, idx);
    await settle(pg);
    const r = await pg.evaluate(() => {
      const card = document.getElementById('io-card'), a = document.activeElement;
      const SEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
      return { open: getComputedStyle(card).display, inDialog: card.contains(a),
               onBody: a === document.body, onCard: a === card,
               controls: card.querySelectorAll(SEL).length,
               ae: a.tagName + '.' + String(a.className || '').split(' ')[0] };
    });
    assert.equal(r.open, 'block', `${label}: precondition, the dialog opened`);
    assert.equal(r.inDialog, true, `${label}: focus must land inside the dialog, got ${r.ae}`);
    assert.equal(r.onBody, false, `${label}: and never on the page body`);
    // Landing on the CARD is the fallback for a report with nothing to operate. Where the dialog
    // has a control, focus belongs ON it — otherwise the user has to hunt for the first field, and
    // a guard that accepts either cannot tell the two apart (it let a mutant through that did).
    if (r.controls > 0)
      assert.equal(r.onCard, false,
        `${label}: the dialog has ${r.controls} focusable control(s), so focus must be on one of them, not the card`);

    // and Escape must reach it, which is only true because focus is inside
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => getComputedStyle(document.getElementById('io-card')).display), 'none',
      `${label}: Escape closes it`);
    await pg.close();
  }
});

// 50. #1498 — the check flip announced its point's INTERNAL name to assistive tech, and a
// first-encounter tip landed in the same frame and buried it. Driven because the failure is confined
// to the aria-live channel: every visible surface was correct throughout, so nothing but a live
// MutationObserver on #a11y-live can see it.
test('#1498 a check flip says a label a person can hear, and nothing buries it', { skip: skip() }, async () => {
  const pg = await fresh();   // fresh context = empty localStorage = the nudge is unspent
  assert.equal(await pg.evaluate(() => isGuided() && !nudgeSeen('sum')), true,
    'precondition: Guided verbosity with the once-ever sum tip still unspent — the defect is first-encounter only');

  await pg.evaluate(() => {
    const parent = mkNode('Kitchen job {= sum(cost)}');
    const a = mkNode('Cabinets'), c = mkNode('Worktop');
    parent.children = [a, c]; root.children = [parent];
    const attach = (n, p) => { n.type = n.type || 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); (n.children || []).forEach(k => attach(k, n)); };
    root.children.forEach(n => attach(n, root));
    setProp(a, 'cost', '1200'); setProp(c, 'cost', '600');
    setProp(parent, 'check', 'sum(cost) <= 2000');
    buildIndex(root, null); markDirty(); render();
    promoteInlineShorthand(parent);
    buildIndex(root, null); markDirty(); render();
    window.__live = [];
    const el = document.getElementById('a11y-live');
    new MutationObserver(() => window.__live.push({ t: Date.now(), v: el.textContent }))
      .observe(el, { childList: true, characterData: true, subtree: true });
  });
  await settle(pg);
  const chip = () => pg.evaluate(() => {
    const c = document.querySelector('.prop-check');
    return { cls: c.className, txt: c.textContent, aria: c.getAttribute('aria-label') };
  });
  assert.match((await chip()).cls, /prop-check-pass/, 'precondition: the check is passing at 1,800');

  // Flip it past the limit, through the path openPropsDialog uses after a commit.
  await pg.evaluate(() => {
    const w = root.children[0].children[1];
    setProp(w, 'cost', '1500');
    buildIndex(root, null); markDirty(); render();
    maybeNudgeSum(w, 'cost');
  });
  await pg.waitForTimeout(2400);   // well past the tip's yield delay

  const after = await chip();
  assert.match(after.cls, /prop-check-fail/, 'the check flipped to failing');
  assert.match(after.aria, /is failing/, 'and the chip label says so');

  const live = await pg.evaluate(() => window.__live.slice());
  const spoken = live.filter(e => e.v);
  assert.ok(spoken.length, 'something was announced');
  for (const e of spoken) assert.doesNotMatch(e.v, /\[\[math:/, `an internal token was read aloud: ${JSON.stringify(e.v)}`);
  const at = spoken.findIndex(e => /^Check failing on/.test(e.v));
  assert.ok(at >= 0, `the flip must be announced, got ${JSON.stringify(spoken.map(e => e.v))}`);
  assert.match(spoken[at].v, /^Check failing on Kitchen job\b/, 'named by its readable label');

  // The clobber: the flip must OCCUPY the polite region long enough to be spoken, not exist for one
  // frame before a coaching tip replaces it in the same tick. Measured as a gap, not as "still there
  // at the end": a later unrelated tip (the deferred + Add one) legitimately takes the region after,
  // and asserting the flip is the FINAL value would fail on that legitimate handover rather than on
  // the defect. A same-tick clobber shows up as a gap of ~0ms; the real handover here is ~1.1s.
  const next = spoken[at + 1];
  assert.ok(!next || next.t - spoken[at].t >= 400,
    `the flip was buried after only ${next ? next.t - spoken[at].t : 0}ms by ${JSON.stringify(next && next.v)}`);
  // and the tip is withheld entirely here, because this point already carries {= sum(cost)}
  for (const e of spoken) assert.doesNotMatch(e.v, /Tip: put \{= sum\(cost\)\}/,
    'the tip recommends a pill this very point is already displaying');
  await pg.close();
});

// 51. #1498 — and the teaching moment must survive for someone who actually needs it, WITHOUT
// stealing the frame from what the app is saying about the edit that triggered it. Same tree as 50
// but the parent carries no rollup, so the tip is genuinely new information and fires for real: the
// flip and the tip are produced in one tick, which is the exact collision that lost the flip.
test('#1498 the sum tip still fires when there is no rollup, and waits its turn', { skip: skip() }, async () => {
  const pg = await fresh();
  assert.equal(await pg.evaluate(() => isGuided() && !nudgeSeen('sum')), true,
    'precondition: Guided verbosity with the once-ever sum tip still unspent');

  await pg.evaluate(() => {
    const parent = mkNode('Kitchen job');          // no pill: the tip is genuinely new information
    const a = mkNode('Cabinets'), c = mkNode('Worktop');
    parent.children = [a, c]; root.children = [parent];
    const attach = (n, p) => { n.type = n.type || 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); (n.children || []).forEach(k => attach(k, n)); };
    root.children.forEach(n => attach(n, root));
    setProp(a, 'cost', '1200'); setProp(c, 'cost', '600');
    setProp(parent, 'check', 'sum(cost) <= 2000');   // a check needs no {= sum(cost)} pill of its own
    buildIndex(root, null); markDirty(); render();
    window.__live = [];
    const el = document.getElementById('a11y-live');
    new MutationObserver(() => window.__live.push({ t: Date.now(), v: el.textContent }))
      .observe(el, { childList: true, characterData: true, subtree: true });
  });
  await settle(pg);
  assert.equal(await pg.evaluate(() => hasRollupFor(root.children[0], 'cost')), false,
    'precondition: this parent has no rollup, so withholding the tip here would be wrong');

  // One tick: the property commit flips the check AND is the first-encounter the tip teaches from.
  await pg.evaluate(() => {
    const w = root.children[0].children[1];
    setProp(w, 'cost', '1500');
    buildIndex(root, null); markDirty(); render();
    maybeNudgeSum(w, 'cost');
  });
  // the tip lands after its yield delay; wait for it to hold the region, which the asserts below read
  await waitFn(pg, () => /Tip: put \{= sum\(cost\)\}/.test(document.getElementById('a11y-live').textContent || ''),
    null, 15000).catch(() => {});

  const spoken = (await pg.evaluate(() => window.__live.slice())).filter(e => e.v);
  const at = spoken.findIndex(e => /^Check failing on/.test(e.v));
  assert.ok(at >= 0, `the flip must be announced, got ${JSON.stringify(spoken.map(e => e.v))}`);
  const next = spoken[at + 1];
  assert.ok(!next || next.t - spoken[at].t >= 400,
    `the tip took the frame ${next ? next.t - spoken[at].t : 0}ms after the flip, so the flip was never spoken`);

  const live = await pg.evaluate(() => (document.getElementById('a11y-live').textContent || '').trim());
  assert.match(live, /Tip: put \{= sum\(cost\)\}/, 'the first-encounter tip must still reach someone who has no rollup');
  assert.equal(await pg.evaluate(() => nudgeSeen('sum')), true, 'and be spent, so it never nags again');
  await pg.close();
});

// 52. #1526 — a live `[[#id]]` title reference printed the target's raw `[[math:key]]` on screen, in
// ordinary prose. Driven because the defect IS the rendered output: the source pin can only say
// which helper the sink calls, and the whole point of #1140/#1402/#1526 is that the family kept
// getting the helper half-right. The negatives ride along, because the fix swaps the outermost
// helper at a sink that four separate issues have already tuned (#943 tags, #1402 nesting, mirrors).
test('#1526 a live title reference reads what the target shows, and the tuned cases survive', { skip: skip() }, async () => {
  const pg = await fresh();
  const rows = await pg.evaluate(() => {
    const mk = (t) => { const n = mkNode(t); n.type = 'ul'; return n; };
    const attach = (arr) => { root.children = arr; arr.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); }); buildIndex(root, null); markDirty(); render(); };
    const plain  = mk('Kitchen job');
    const tagged = mk('Atomic notes #zettelkasten/principle');
    const pill   = mk('Payroll {= 3 * 400}');
    attach([plain, tagged, pill]);
    promoteInlineShorthand(pill); buildIndex(root, null); markDirty(); render();
    const nested = mk('Inner [[#' + plain.id + ']] outer');
    const refs = [
      mk('refA: [[#' + pill.id + ']]'),                 // the defect: a target holding a pill
      mk('refB: [[#' + tagged.id + ']]'),               // #943: the target's tags stay off the caption
      mk('refC: [[#' + pill.id + '|My own words]]'),    // a fixed caption is the user's words, untouched
      mk('refD: [[#' + pill.id + '|]]'),                // the mirror form must still transclude
    ];
    attach([plain, tagged, pill, nested, ...refs]);
    const nestedRef = mk('refE: [[#' + nested.id + ']]');   // #1402: a title that itself holds a link
    attach([plain, tagged, pill, nested, ...refs, nestedRef]);
    const shown = [...document.querySelectorAll('.node-content')].map(e => e.innerText.replace(/\s+/g, ' ').trim());
    return { shown, tokens: root.children.map(n => n.text).filter(t => /\[\[math:/.test(t)).length,
             mirrors: document.querySelectorAll('.node-link-mirror').length };
  });
  // an exact, unique prefix: a bare letter matched the 'Atomic notes' TARGET row, not the reference
  const row = (p) => {
    const hit = rows.shown.filter(t => t.startsWith(p + ': '));
    assert.equal(hit.length, 1, `expected exactly one ${p} row, got ${JSON.stringify(hit)}`);
    return hit[0];
  };

  assert.equal(rows.tokens, 1, 'precondition: the target really does hold a folded pill');
  assert.equal(row('refA'), 'refA: Payroll 1,200',
    `a live title reference must read what the target shows, got ${JSON.stringify(row('refA'))}`);
  for (const t of rows.shown) assert.doesNotMatch(t, /\[\[math:/, `an internal token reached the screen: ${JSON.stringify(t)}`);

  assert.equal(row('refB'), 'refB: Atomic notes', '#943: the target\'s #tags stay off the caption');
  assert.equal(row('refC'), 'refC: My own words', 'a fixed caption is the user\'s own words and is never resolved over');
  assert.equal(row('refE'), 'refE: Inner Kitchen job outer', '#1402: a nested link still resolves, and leaves no literal [[]]');
  assert.ok(rows.mirrors >= 1, 'the mirror form still transcludes rather than degrading to a title');
  await pg.close();
});

// 53. #1526 — and the query base's title column, which projects `[[#id]]` and so inherits the same
// sink. Built through its own front door (`/querybase` → the builder → Create), because the whole
// finding is that a surface no test drove was reading a helper nobody had checked.
test('#1526 a query base names its rows the way the points read', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await pg.keyboard.type('Payroll {= 3 * 400} #pay', { delay: 12 });
  await pg.keyboard.press('Enter'); await settle(pg);
  await pg.keyboard.type('/querybase', { delay: 16 }); await settle(pg);
  await pg.evaluate(() => document.querySelector('#io-card .builder-insert-btn').click());
  await settle(pg);
  await pg.evaluate(() => document.querySelector('#io-card input').focus());
  await pg.keyboard.type('#pay', { delay: 18 }); await settle(pg);
  await pg.evaluate(() => { const t = document.querySelector('#io-card textarea'); t.focus(); t.select(); });
  await pg.keyboard.type('Title: title\ndue', { delay: 14 }); await settle(pg);
  await pg.evaluate(() => [...document.querySelectorAll('#io-card button')].find(b => /^Create$/.test(b.textContent.trim())).click());
  await settle(pg);
  await pg.evaluate(() => { setProp(root.children[0], 'due', '2026-09-01'); buildIndex(root, null); markDirty(); render(); });
  await settle(pg);

  const titleCell = () => pg.evaluate(() => {
    const c = document.querySelector('.mt-cell[data-r="1"][data-c="0"]');
    return c ? c.innerText.replace(/\s+/g, ' ').trim() : null;
  });
  assert.equal(await pg.evaluate(() => /\[\[math:/.test(root.children[0].text)), true,
    'precondition: the source point holds a folded pill');
  assert.equal(await titleCell(), 'Payroll 1,200',
    'the projected title column must read what the point shows, not its [[math:key]]');

  // the same row's cell-commit toast names it the same way (it said "Payroll 🖩" before)
  // The new pill's coaching tip yields 1.5 s and would land on top of the toast read below.
  await waitFn(pg, () => Date.now() >= _nudgeBusyUntil);
  await pg.evaluate(() => document.querySelector('.mt-cell[data-r="1"][data-c="1"]').focus());
  await settle(pg);
  await pg.keyboard.press('Control+a'); await pg.keyboard.type('2026-10-05', { delay: 16 });
  await settle(pg);
  await pg.evaluate(() => document.activeElement.blur());
  await settle(pg);
  const said = await pg.evaluate(() => (document.getElementById('a11y-live').textContent || '').trim());
  assert.match(said, /Updated due on "Payroll 1,200/,
    `the toast must name the point the way the grid does, got ${JSON.stringify(said)}`);
  assert.doesNotMatch(said, /🖩|\[\[math:/, 'never a glyph placeholder and never a token');
  await pg.close();
});

// 54. #1528 — a caption built from a FOREIGN title resolved that title's own bare `[[#id]]`s
// against the OPEN document, found nothing, and printed the bare node id: "Ecological rationality
// argued in qyhvfq73". #1402's own reported example, surviving in its cross-doc twin.
//
// Driven, and this one has no unit alternative: the resolution branch reads the module-level
// nodeMap/workspaceIndex, which the vm harness cannot rebind — the linkText unit test says so at
// its own head. Everything below therefore runs against a real two-document workspace.
test('#1528 a foreign title resolves its own links in its own document', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const mk = (t) => { const n = mkNode(t); n.type = 'ul'; return n; };
    const attach = (arr) => { root.children = arr; arr.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); }); buildIndex(root, null); markDirty(); render(); };
    const here = mk('Gigerenzer 1996');
    attach([here]);
    root.docId = 'DOCA';
    // Document B: a title holding a BARE link to another point in B (the broken case), and one
    // holding a QUALIFIED link back to A (the case that was always right — the negative).
    const bOther   = mk('Bounded rationality');
    const bLinker  = mk('Ecological rationality argued in [[#' + bOther.id + ']]');
    const bBackToA = mk('Mentions [[DOCA#' + here.id + ']] over in A');
    const otherRoot = { id: 'r2', text: '', children: [bOther, bLinker, bBackToA] };
    const wi = buildWorkspaceIndex([
      { docId: 'DOCA', name: 'A.opml', root: root },
      { docId: 'DOCB', name: 'B.opml', root: otherRoot },
    ]);
    docLocation.resume({ name: 'ws' }); workspaceIndex = wi;   // truthy: unlocks the cross-doc picker rows
    const fTitle = wi.titles.get('DOCB').get(bLinker.id);

    const x1 = mk('X: [[DOCB#' + bLinker.id + ']]');
    const x2 = mk('Y: [[DOCB#' + bBackToA.id + ']]');
    const z  = mk('Z: [[#' + here.id + ']]');            // a same-doc reference, the untouched default
    attach([here, x1, x2, z]);
    const rows = [...document.querySelectorAll('.node-content')].map(e => e.innerText.replace(/\s+/g, ' ').trim());

    // the CF-4 cross-doc backlink rows, through the real row renderer
    const host = document.getElementById('bl-list');
    renderBlRows(host, document.getElementById('bl-panel-hd'), here.id,
      { sources: [], unlinked: [],
        cross: [{ docId: 'DOCB', docName: 'B.opml', nodeId: bLinker.id, title: fTitle, snippet: '' }],
        crossUnlinked: [] }, {});
    // the `[[` picker's other-doc rows, through the real menu renderer
    lpState = { nodeId: here.id, content: null, triggerOffset: 0, query: 'eco', activeIdx: 0,
                matches: [{ id: bLinker.id, docId: 'DOCB', docName: 'B.opml', title: fTitle }],
                create: null, createNote: null };
    renderLinkMenu();

    return {
      bOtherId: bOther.id, indexTitle: fTitle,
      crossPill:   rows.find(t => t.startsWith('X: ')),
      qualified:   rows.find(t => t.startsWith('Y: ')),
      sameDoc:     rows.find(t => t.startsWith('Z: ')),
      blCrossRow:  [...host.querySelectorAll('.bl-item.bl-cross')].map(e => e.textContent.trim())[0],
      pickerRow:   [...document.querySelectorAll('.lp-item')].map(e => e.textContent.trim())[0],
    };
  });

  assert.match(r.indexTitle, /\[\[#/, "precondition: the index keeps the foreign title's link token raw (#1526)");
  const id = new RegExp(r.bOtherId);

  assert.equal(r.crossPill, 'X: Ecological rationality argued in Bounded rationality',
    'the cross-doc caption must resolve the foreign title in ITS document');
  assert.equal(r.blCrossRow, 'Ecological rationality argued in Bounded rationality · B',
    'and so must the cross-doc backlink row');
  assert.match(r.pickerRow, /^Ecological rationality argued in Bounded rationality\b/,
    "and the `[[` picker's other-doc row, which had nd.docId in scope on the next line");
  for (const [k, v] of Object.entries(r)) {
    if (k === 'bOtherId' || k === 'indexTitle') continue;
    assert.doesNotMatch(String(v), id, `a bare node id reached the reader in ${k}: ${JSON.stringify(v)}`);
  }

  // the two forms that were always correct and must stay that way
  assert.equal(r.qualified, 'Y: Mentions Gigerenzer 1996 over in A',
    'a QUALIFIED token names its own document, so it still resolves back into the open one');
  assert.equal(r.sameDoc, 'Z: Gigerenzer 1996', 'and a same-doc reference is the untouched default');
  await pg.close();
});

// 55. #1499 — `{oracle: likely}` promoted to an anonymous `Yes 3 | No 1` grammar and the word
// `oracle` was gone: the pill unfolded to odds, its label read "Grammar: Yes" exactly like a
// hand-typed pick, and nothing on any surface said it had ever been an oracle. Driven because the
// harm is the AUTHORING CYCLE — type, promote, click back in, read — which no pure test performs,
// and because the same cycle is where the reverse mistake would show: rebuilding `{oracle: …}` from
// odds alone would rewrite a hand-typed `{Yes 3 | No 1}`, so that negative is driven beside it.
test('#1499 an oracle keeps its own words through the authoring cycle, and a hand-typed one is left alone', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const mk = (t) => { const n = mkNode(t); n.type = 'ul'; return n; };
    const setup = (arr) => { root.children = arr; arr.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); }); buildIndex(root, null); markDirty(); render(); };
    const out = {};

    // the reported case, and the one the issue calls the real bite (a swing body no one can invert by eye)
    const a = mk('Q1 {oracle: likely}'), b = mk('Q2 {oracle: certain + swing}');
    const typed = mk('Coin {Yes 3 | No 1}');            // NOT an oracle: authored as plain odds
    setup([a, b, typed]);
    [a, b, typed].forEach(n => promoteInlineShorthand(n));
    buildIndex(root, null); markDirty(); render();

    out.folded = [a, b, typed].map(n => /\[\[grammar:/.test(n.text));
    out.bands = [a, b, typed].map(n => (n.grammar || [])[0]?.oracle ?? null);
    out.unfolded = [a, b, typed].map(n => unfoldTokensIn(n.text, n));
    out.labels = [...document.querySelectorAll('.gr-roll')].map(e => e.getAttribute('aria-label'));

    // the CYCLE: what the unfold produced must promote back to the same thing, twice over
    a.text = unfoldTokensIn(a.text, a); a.grammar = [];
    promoteInlineShorthand(a); buildIndex(root, null); markDirty(); render();
    out.cycleBand = (a.grammar || [])[0]?.oracle ?? null;
    out.cycleUnfold = unfoldTokensIn(a.text, a);

    // and the band must not outlive the odds it describes (Edit grammar rewrites the def)
    b.grammar[0].def = 'origin: Yes 5 | No 2';
    out.staleUnfold = unfoldTokensIn(b.text, b);
    return out;
  });

  assert.deepEqual(r.folded, [true, true, true], 'precondition: all three promoted to folded pills');
  assert.deepEqual(r.bands, ['likely', 'certain + swing', null],
    'both oracles record their band; the hand-typed alternation records none');
  assert.equal(r.unfolded[0], 'Q1 {oracle: likely}', 'an oracle unfolds to the words it was authored with');
  assert.equal(r.unfolded[1], 'Q2 {oracle: certain + swing}',
    'including the swing form, whose odds body is the one no author could rewrite by hand');
  assert.equal(r.unfolded[2], 'Coin {Yes 3 | No 1}',
    'and a hand-typed alternation is returned untouched — naming it "likely" would be the same rewrite, reversed');

  // positional, so the negative is asserted as a negative rather than swept up by a blanket rule:
  // the third pill IS a bare grammar and must keep reading as one.
  assert.equal(r.labels.length, 3, `one label per pill, got ${JSON.stringify(r.labels)}`);
  assert.match(r.labels[0], /^Oracle \(likely\): /, 'the label names the band, not just the result');
  assert.match(r.labels[1], /^Oracle \(certain \+ swing\): /, 'the swing form names itself too');
  assert.match(r.labels[2], /^Grammar: /,
    'and the hand-typed alternation stays a grammar — calling it an oracle would be the same overreach');

  assert.equal(r.cycleBand, 'likely', 're-promoting the unfolded source records the band again');
  assert.equal(r.cycleUnfold, 'Q1 {oracle: likely}', 'so the cycle is a fixed point, not a one-way trip');
  assert.equal(r.staleUnfold, 'Q2 {Yes 5 | No 2}',
    'once the odds are edited the band stops being claimed, rather than naming odds it no longer rolls');
  await pg.close();
});

// #1935: three pill edit doors. Sequence and query pills had no Shift+F10 Edit row (their pencils
// are tabindex=-1, so the dialog was mouse-only); an oracle's pencil opened raw grammar code; and
// Backspace or Delete against an atomic chip removed it in one keystroke with nothing selected.
test('#1935 sequence and query pills edit from the keyboard, an oracle edits as an oracle, and a chip is selected before it is deleted', { skip: skip() }, async () => {
  const pg = await fresh();
  const title = () => pg.evaluate(() => document.querySelector('#io-card .io-title')?.textContent || null);
  const menuRow = async label => {
    await pg.evaluate(() => { const c = document.querySelector('.node-content[data-id]'); c.focus(); });
    await pg.keyboard.press('Shift+F10');
    await settle(pg);
    const found = await pg.evaluate(l => {
      const row = [...document.querySelectorAll('#bpop [role=menuitem]')].find(e => e.textContent.trim().startsWith(l));
      row?.focus();
      return !!row && document.activeElement === row;
    }, label);
    assert.ok(found, `the Shift+F10 menu has a focusable "${label}" row`);
    await pg.keyboard.press('Enter');
    await settle(pg);
  };
  await pg.evaluate(() => {
    const n = mkNode('Flow [[seq:s1]] and [[query:q1]]');
    n.seq = [{ key: 's1', name: 'Flow', states: ['a', 'b'], doneFrom: 1 }];
    n.query = [{ key: 'q1', expr: 'is:todo' }];
    root.children = [n]; buildIndex(root); markDirty(); render();
  });
  await settle(pg);
  await menuRow('Edit sequence');
  assert.equal(await title(), 'Edit sequence', 'the row opens the sequence dialog');
  await pg.keyboard.press('Escape');
  await settle(pg);
  await menuRow('Edit query');
  assert.equal(await title(), 'Edit query', 'the row opens the query dialog');
  await pg.keyboard.press('Escape');
  await settle(pg);

  // the oracle: its pencil names it and opens the oracle dialog on the stored odds
  await pg.evaluate(() => {
    const n = mkNode('Q {oracle: likely}'); root.children = [n];
    promoteInlineShorthand(n); buildIndex(root); markDirty(); render();
  });
  await settle(pg);
  const pen = await pg.evaluate(() => document.querySelector('.gr-roll .gr-edit')?.getAttribute('aria-label'));
  assert.equal(pen, 'Edit oracle', 'the pencil says what it edits');
  await pg.evaluate(() => document.querySelector('.gr-roll .gr-edit')
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })));
  await settle(pg);
  assert.equal(await title(), 'Edit oracle', 'the oracle dialog, not Edit grammar');
  const field = await pg.evaluate(() => {
    const f = document.querySelector('#io-card input, #io-card textarea');
    return f && f.value;
  });
  assert.equal(field, 'Yes 3 | No 1', 'opened on the odds it rolls, not on `origin: ...` grammar code');
  await pg.evaluate(() => {
    const f = document.querySelector('#io-card input, #io-card textarea');
    f.value = 'Yes 1 | No 3'; f.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll('#io-card button')].find(b => b.textContent.trim() === 'Save').click();
  });
  await settle(pg);
  const saved = await pg.evaluate(() => ({ def: root.children[0].grammar[0].def, band: root.children[0].grammar[0].oracle ?? null,
    pills: root.children[0].grammar.length }));
  assert.equal(saved.def, 'origin: Yes 1 | No 3', 'Save writes the new odds into the same record');
  assert.equal(saved.pills, 1, 'and makes no second pill');
  assert.equal(saved.band, 'unlikely', 'and records the band those odds name');

  // the chip: Backspace after it and Delete before it each select it first, then delete it. The caret
  // is placed where a click lands (End stops short of a trailing chip in Chromium): in the ZWSP anchor
  // after it, or at the end of the text before it.
  for (const key of ['Backspace', 'Delete']) {
    await pg.evaluate(() => {
      const n = mkNode('a [[query:q1]]'); n.query = [{ key: 'q1', expr: 'is:todo', scope: 'folder' }];
      root.children = [n, mkNode('b')]; buildIndex(root); markDirty(); render();
    });
    await settle(pg);
    await pg.evaluate(() => {
      const c = document.querySelector('.node-content[data-id]'); const n = nodeById(c.dataset.id);
      enterEdit(c, n); c.focus();
    });
    await settle(pg);
    await pg.evaluate(back => {
      const c = document.querySelector('.node-content[data-id]');
      const t = back ? c.lastChild : c.firstChild;
      getSelection().collapse(t, t.data.length);
    }, key === 'Backspace');
    await pg.keyboard.press(key);
    await settle(pg);
    const first = await pg.evaluate(() => {
      const chip = document.querySelector('.node-content[data-id] [data-token]');
      const sel = getSelection();
      return { present: !!chip, selected: !!chip && sel.rangeCount > 0 && sel.getRangeAt(0).cloneContents().querySelector?.('[data-token]') != null };
    });
    assert.deepEqual(first, { present: true, selected: true }, key + ': the first press selects the pill and keeps it');
    await pg.keyboard.press(key);
    await settle(pg);
    assert.equal(await pg.evaluate(() => !!document.querySelector('.node-content[data-id] [data-token]')), false,
      key + ': the second press deletes it');
    await pg.keyboard.press('Escape');
    await settle(pg);
    assert.deepEqual(await pg.evaluate(() => [root.children[0].text, (root.children[0].query || []).length]), ['a ', 0],
      key + ': the commit drops the token and its record');
    await pg.keyboard.press('Control+z');
    await settle(pg);
    assert.deepEqual(await pg.evaluate(() => [root.children[0].text, (root.children[0].query || []).length]), ['a [[query:q1]]', 1],
      key + ': undo restores the pill and its record');
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// 55b. G2 (#1736): the oracle's odds read the session's state. `{oracle: {= 50 + chaos*5}}` stayed raw
// text, so every chaos-factor procedure abandoned the oracle for weighted alternation. Driven because
// the claim is about TIME: the pill must re-read the variable on every ask, which only a click after
// a change can show, and a value that stops reading must say why on the pill rather than flip a
// coin. Math.random is pinned to 0.75 so each verdict is a fact: Yes exactly while the odds exceed 75.
test('G2 an oracle reads its odds from a variable on every ask, and says why when they stop reading', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('{chaos := 6} Rain? {oracle: {= 50 + chaos*5}} Calm? {oracle: chaos_odds}', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const read = () => pg.evaluate(() => {
    const el = document.querySelector('.gr-roll');
    const att = document.querySelector('.brace-attempt');
    return { text: root.children[0].text, label: el && el.getAttribute('aria-label'),
      shown: el && el.querySelector('.gr-result').textContent, stale: !!(el && el.classList.contains('gr-stale')),
      yes: !!(el && el.querySelector('.gr-yes')), attempt: att && att.textContent, reason: att && att.getAttribute('aria-label') };
  });
  const setChaos = (v) => pg.evaluate((v) => { root.children[0].vars.find(x => x.name === 'chaos').expr = v; markDirty(); render(); }, v);
  const ask = async () => { await pg.click('.gr-roll .gr-result'); await settle(pg); return read(); };
  await pg.evaluate(() => { Math.random = () => 0.75; });

  const typed = await read();
  assert.match(typed.text, /^\[\[var:\w+\]\] Rain\? \[\[grammar:\w+\]\] Calm\? \{oracle: chaos_odds\}$/,
    'the expression form promotes to one pill; the undefined name stays literal');
  assert.match(typed.label, /^Oracle \(\{= 50 \+ chaos\*5\}\): (Yes|No)\. /, 'the pill names itself an oracle, with its own words');
  assert.equal(typed.attempt, '{oracle: chaos_odds}');
  assert.match(typed.reason, /“chaos_odds” is none of these\. Try \{oracle: likely\}\./, 'and the literal one says why (P4)');

  const at6 = await ask();
  assert.equal(at6.shown, 'Yes', 'chaos 6 is 80% odds, and 75 < 80');
  assert.ok(at6.yes, 'tinted as a Yes, like every oracle');

  await setChaos('4');
  const changed = await read();
  assert.ok(changed.stale, 'the pill shows its input changed');
  const at4 = await ask();
  assert.equal(at4.shown, 'No', 'the SAME pill at chaos 4 is 70% odds, and 75 >= 70: the odds were re-read');

  await setChaos('20');
  const at20 = await ask();
  assert.equal(at20.shown, 'no answer', 'odds past 100 do not answer');
  assert.match(at20.label, /are 150, outside 0 to 100\. .*Click to ask again/, 'and the pill says why and what to do');

  await setChaos('6');
  const back = await ask();
  assert.equal(back.shown, 'Yes', 'fixing the variable and asking again recovers the pill');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// 56. #1500 — convert() fails in four ways and reported the fourth for all of them: an unknown unit
// read as "a conversion between two different kinds of units (like a length and a mass)". Driven on
// BOTH surfaces because the issue is that they agree on the wrong thing — the pill says it, and so
// does the edit dialog the user opens to repair it, so a fix proved on one proves nothing about the
// other. The dialog's preview is exercised through its own live field, not by calling its helpers.
test('#1500 convert() names the failure it actually had, on the pill and in the repair dialog', { skip: skip() }, async () => {
  const pg = await fresh();
  const CASES = [
    { src: 'convert(12, m3, ft3)',   reason: 'unknown unit',   says: /a unit this document does not know, "m3"/ },
    { src: 'convert(10, blorp, kg)', reason: 'unknown unit',   says: /a unit this document does not know, "blorp"/ },
    { src: 'convert(10, km, kg)',    reason: 'convert',        says: /different kinds of units/ },
    { src: 'convert(budgt, km, m)',  reason: 'convert amount', says: /amount is not a number/ },
    { src: 'convert(10, km)',        reason: 'convert parts',  says: /wrong number of parts/ },
  ];

  // SURFACE 1 — the pill
  const pills = await pg.evaluate((cases) => {
    const mk = (t) => { const n = mkNode(t); n.type = 'ul'; return n; };
    const nodes = cases.map((cse, i) => mk(`P${i} {= ${cse.src}}`)).concat(mk('OK {= convert(10, km, m)}'));
    root.children = nodes; nodes.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    nodes.forEach(n => promoteInlineShorthand(n));
    buildIndex(root, null); markDirty(); render();
    return {
      rows: [...document.querySelectorAll('.math-roll')].map(e => ({
        cls: e.className, shown: e.querySelector('.math-result')?.textContent || '',
        aria: e.getAttribute('aria-label') || '',
      })),
      screen: document.body.innerText,
    };
  }, CASES);

  assert.equal(pills.rows.length, CASES.length + 1, 'one pill per case, plus the working one');
  CASES.forEach((cse, i) => {
    assert.match(pills.rows[i].cls, /math-err/, `${cse.src} must still be a loud error pill`);
    assert.equal(pills.rows[i].shown, `#ERR (${cse.reason})`, `${cse.src} names its own failure`);
    assert.match(pills.rows[i].aria, cse.says, `${cse.src} explains its own failure`);
  });
  const last = pills.rows[CASES.length];
  assert.doesNotMatch(last.cls, /math-err/, 'a good conversion is untouched');
  assert.equal(last.shown, '10,000');

  // exactly ONE pill may claim a dimension mismatch, and it is the one that has one
  const claimingMismatch = pills.rows.filter(r => /different kinds of units/.test(r.aria));
  assert.equal(claimingMismatch.length, 1, `only the real mismatch may say so, got ${claimingMismatch.length}`);
  assert.match(claimingMismatch[0].aria, /convert\(10, km, kg\)/, 'and it is the km-to-kg one');
  // no internal marker may reach the reader
  assert.doesNotMatch(pills.screen, /#ERR_(UNIT|CONV)/, 'the sentinel is internal and must never be on screen');

  // SURFACE 2 — the repair dialog, driven through its own field
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await pg.keyboard.type('@math', { delay: 14 }); await settle(pg);
  await pg.evaluate(() => document.querySelector('#io-card .builder-insert-btn')?.click());
  await settle(pg);
  const field = await pg.evaluate(() => {
    const el = [...document.querySelectorAll('#io-card input, #io-card textarea')].find(e => !/builder-search/.test(e.className));
    return !!el;
  });
  assert.ok(field, 'the math dialog offers an expression field');

  for (const cse of CASES) {
    const line = await pg.evaluate((src) => {
      const el = [...document.querySelectorAll('#io-card input, #io-card textarea')].find(e => !/builder-search/.test(e.className));
      el.value = src;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return document.querySelector('#io-card .io-preview-bad')?.textContent || '(no error line)';
    }, cse.src);
    assert.match(line, cse.says, `the repair dialog must agree with the pill for ${cse.src}, got ${JSON.stringify(line)}`);
    assert.doesNotMatch(line, /#ERR_(UNIT|CONV)/, 'and never show the internal marker');
  }
  await pg.close();
});

// 57. #1501 — `{3x {a|b}}` (the colon-less form) had its INNER brace promoted and its outer left
// literal: `{3x [[grammar:key]]}`, rendered `{3x a}`, no cue. Driven because every part of the harm
// is on the real commit path: the shred needs promoteInlineShorthand's descent, the false success
// needs the first-pill nudge (which only fires on a genuine commit, not a direct promote call), and
// the corruption only appears one step LATER, when the user adds the missing colon.
test('#1501 a colon-less generate keyword survives whole, and the repair does not corrupt the point', { skip: skip() }, async () => {
  const pg = await fresh();
  const type = async (text) => {
    await pg.evaluate(() => {
      const c = document.querySelector('.node-content[data-id]');
      const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
      window.__live = []; const el = document.getElementById('a11y-live');
      new MutationObserver(() => window.__live.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
      // DIAGNOSIS, not assertion. This check failed in CI on unrelated PRs (4d913df, run 1694,
      // #1577, and main at 01145bc) and never locally, because edit mode shows the raw text and so
      // the text asserts pass whether or not the point actually committed. The fourth failure
      // printed this diagnosis and named the cause: edit-off, then a focusin from
      // checkInlineHighlight's caret-restore frame, then edit-on. That restore re-entered an edit
      // the Escape had just ended; fixed and pinned as UXP-339, which reproduces it
      // deterministically. These listeners only record, and stay so that any other re-entry names
      // its own call site the same way.
      window.__trace = []; const t0 = performance.now();
      const at = () => Math.round(performance.now() - t0);
      document.addEventListener('focusin', ev => window.__trace.push({ at: at(), ev: 'focusin',
        on: (ev.target.tagName + '.' + ev.target.className).slice(0, 60), stack: (new Error().stack || '').split('\n').slice(2, 7).map(x => x.trim().split(' ')[1]).join(' < ') }), true);
      new MutationObserver(ms => { for (const m of ms) window.__trace.push({ at: at(), ev: m.target.dataset.editing ? 'edit-on' : 'edit-off', row: m.target.dataset.id }); })
        .observe(document.getElementById('outline'), { subtree: true, attributes: true, attributeFilter: ['data-editing'] });
    });
    await pg.keyboard.type(text, { delay: 12 });
    await pg.evaluate(() => { window.__atEscape = {
      menus: INLINE_MENU_NAV.map((m, i) => (m.open() ? i : -1)).filter(i => i >= 0),
      active: (document.activeElement.tagName + '.' + document.activeElement.className).slice(0, 60),
      overlay: getComputedStyle(document.getElementById('io-back')).display, t: window.__trace.length }; });
    await pg.keyboard.press('Escape');
    const escapedAt = Date.now();
    // WAIT FOR THE CUE, not for a number. This was a flat waitForTimeout(2200), which is a bet on
    // how fast the runner is, and the bet has now been lost twice in CI on the same assertion --
    // once on main at 4d913df and once on the service-worker branch -- while passing every time
    // locally. The cue is what the assertions below actually read, so wait for the thing itself.
    // Swallow the timeout rather than throwing here: if it genuinely never paints, the assertion
    // below is the one that should report it, in its own words.
    await pg.waitForSelector('.brace-attempt', { timeout: 15000 }).catch(() => {});
    // ...and still sit out the whole nudge window regardless, because the negative assertion below
    // (a failed form is NEVER announced as a success, P4-1) only means anything once a first-pill
    // nudge would have had time to land. NUDGE_YIELD_MS is 1500; 2200 keeps the original margin.
    const remaining = 2200 - (Date.now() - escapedAt);
    if (remaining > 0) await pg.waitForTimeout(remaining);
  };
  await type('M2 {3x {a|b}}');

  const after = await pg.evaluate(() => ({
    text: root.children[0].text,
    rendered: document.querySelector('.node-content')?.innerText.replace(/\s+/g, ' ').trim(),
    attempt: !!document.querySelector('.brace-attempt'),
    said: window.__live.filter(Boolean),
    diag: { atEscape: window.__atEscape, afterEscape: window.__trace.slice(window.__atEscape.t),
      editingNow: !!document.querySelector('.node-content[data-editing]'),
      active: (document.activeElement.tagName + '.' + document.activeElement.className).slice(0, 60),
      classify: classifyBraceBody('3x {a|b}', collectRules(), collectVars()),
      row: document.querySelector('.node-content')?.innerHTML.slice(0, 240) },
  }));
  assert.equal(after.text, 'M2 {3x {a|b}}', 'the form must survive whole, not be taken apart around a promoted inner pill');
  assert.doesNotMatch(after.text, /\[\[grammar:/, 'nothing inside it may be promoted');
  assert.equal(after.rendered, 'M2 {3x {a|b}}', 'and it reads back as what was typed');
  assert.equal(after.attempt, true, 'it carries the attempt cue, the way {rule x {a|b}} already does. '
    + 'Diagnosis (menus open at Escape are INLINE_MENU_NAV indexes; afterEscape is every focus and edit-mode change since): '
    + JSON.stringify(after.diag));
  assert.ok(after.said.some(m => /needs a colon after 3x/.test(m)),
    `the cue must say what is wrong, got ${JSON.stringify(after.said)}`);
  for (const m of after.said) assert.doesNotMatch(m, /Nice, that is a live pill/,
    'a form that failed must never be announced as a success (P4-1)');

  // THE REPAIR: add the missing colon, the way a person would. This is where the old behaviour
  // baked the raw token into the visible text and into the Markdown export.
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
    setCaretByOffset(c, editableText(c).indexOf('3x') + 2);
  });
  await settle(pg);
  await pg.keyboard.type(':', { delay: 20 });
  await pg.keyboard.press('Escape');
  await settle(pg);

  const fixed = await pg.evaluate(() => ({
    text: root.children[0].text,
    rendered: document.querySelector('.node-content')?.innerText.replace(/\s+/g, ' ').trim(),
    md: toMarkdown(root).split('\n').filter(Boolean)[0],
  }));
  assert.match(fixed.text, /^M2 \[\[grammar:[a-z0-9]+\]\]$/, 'the repaired form promotes to ONE pill');
  assert.match(fixed.rendered, /^M2 [ab] [ab] [ab]$/,
    `the repeat must emit its template three times, got ${JSON.stringify(fixed.rendered)}`);
  assert.doesNotMatch(fixed.rendered, /\[\[grammar:/, 'never the raw token on screen');
  assert.match(fixed.md, /^- M2 [ab] [ab] [ab]$/,
    `and the export carries values, not tokens, got ${JSON.stringify(fixed.md)}`);
  await pg.close();
});

// 58. #1502 — a repeating point completed OUTSIDE an edit session lost its recurrence for good.
// rollForwardRepeat was wired into exitEdit and toggleTaskInNode only, so the state-badge picker,
// the bulk cycle chord and the row-cursor state command each flipped the point to done and left its
// schedule where it was, with no cue. The split was display-mode vs edit-mode, which is not a
// distinction a user can see: Ctrl+Shift+S meant "reschedule" while editing and "end this forever"
// from the row cursor. Driven through the real doors, because the model-level roll is unit-tested
// and what this proves is that each DOOR reaches it.
test('#1502 every door that completes a repeating point rolls it forward', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const out = {};
    const seed = () => {
      const n = mkNode('#WAITING Water plants'); n.type = 'todo';
      const filler = mkNode('Filler'); filler.type = 'ul';
      root.children = [n, filler];
      root.children.forEach(x => { nodeMap.set(x.id, x); parentMap.set(x.id, root); });
      buildIndex(root, null);
      setDateProp(n, 'due', formatEpochDays(dueDateToday()));
      setProp(n, 'repeat', 'every 3 days');
      n.checked = todoDoneFromText(n.text);
      markDirty(); render();
      return n;
    };
    const snap = n => ({
      due: (n.props || []).find(p => p.key.toLowerCase() === 'due')?.val ?? null,
      checked: n.checked, text: n.text,
    });
    out.today = formatEpochDays(dueDateToday());
    out.next = formatEpochDays(dueDateToday() + 3);
    out.before = snap(seed());

    // DOOR A — the state-badge picker's own apply path
    let n = seed();
    showTodoPicker(n.id, document.querySelector('.node-content'));
    const doneRow = [...document.querySelectorAll('#bpop .tp-chip')]
      .find(e => (e.innerText || e.textContent || '').trim() === 'DONE');
    out.pickerOfferedDone = !!doneRow;
    // the chip is wired on mousedown+preventDefault, the caret invariant -- a plain .click() never
    // reaches its handler, which is exactly the kind of miss a source pin cannot catch.
    if (doneRow) doneRow.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    out.A_picker = snap(nodeById(n.id));

    // DOOR B — the bulk cycle over a selection
    n = seed();
    applyTodoCycleToNodes([n], t => setTodoState(t, 'DONE'));
    out.B_bulkCycle = snap(n);

    // DOOR C — the row-cursor state command
    n = seed();
    applyBlockCmd('state:DONE', n.id, n, document.querySelector('.node-content'), {});
    out.C_rowCursor = snap(nodeById(n.id));
    return out;
  });

  assert.equal(r.before.due, r.today, 'precondition: it is due today and not yet done');
  assert.equal(r.before.checked, false);
  assert.equal(r.pickerOfferedDone, true, 'precondition: the picker really offers DONE');

  for (const door of ['A_picker', 'B_bulkCycle', 'C_rowCursor']) {
    assert.equal(r[door].due, r.next, `${door}: the schedule must advance by the cadence, not stay put`);
    assert.equal(r[door].checked, false, `${door}: and the point must re-open, not stay done`);
    assert.doesNotMatch(r[door].text, /#DONE/, `${door}: the done marker must be cleared from the text`);
  }
  await pg.close();
});

test('#1609 checking a recurring task checkbox uses the shared completion path', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const n = mkNode('- [ ] Water plants'); n.type = 'todo';
    root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null);
    const today = dueDateToday();
    setDateProp(n, 'due', formatEpochDays(today));
    setProp(n, 'repeat', 'every 3 days');
    n.checked = todoDoneFromText(n.text);
    markDirty(); render();
    const said = [];
    const original = window.announce;
    window.announce = (message, ...args) => { said.push(message); return original(message, ...args); };
    window.__taskCheckboxAnnouncements = said;
    return { id: n.id, next: formatEpochDays(today + 3) };
  });
  const checkbox = pg.getByRole('checkbox', { name: 'Water plants', exact: true });
  assert.equal(await checkbox.count(), 1, 'precondition: the recurring task has its checkbox');
  await checkbox.click();
  await settle(pg);
  const after = await pg.evaluate(id => {
    const n = nodeById(id);
    return {
      due: (n.props || []).find(p => p.key.toLowerCase() === 'due')?.val ?? null,
      checked: n.checked, text: n.text,
      rowChecked: document.querySelector(`.node-content[data-id="${id}"] input.md-task-check`)?.checked,
      live: document.getElementById('a11y-live')?.textContent || '',
    };
  }, r.id);
  assert.equal(after.due, r.next, 'the due date advances by the repeat cadence');
  assert.equal(after.checked, false, 'the recurring point reopens');
  assert.doesNotMatch(after.text, /\[x\]/i, 'the completed checkbox is cleared in the saved text');
  assert.equal(after.rowChecked, false, 'the rendered checkbox reflects the reopened point');
  assert.match(after.live, /Rescheduled to/, 'the screen-reader live region announces the reschedule');
  assert.ok(await pg.evaluate(() => window.__taskCheckboxAnnouncements.some(m => /Rescheduled to/.test(m))),
    'the shared completion path sends the reschedule through announce');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// 59. #1503 — a rollup computed AROUND a hole rendered in the plain success chrome. Driven because
// the defect IS the rendered comparison: the reported pill was identical to an all-numeric control
// in className, title, border and aria, so the only way to show the fix is to render both and
// compare them. The helper knew all along; the pill never asked.
test('#1503 a partial total says so, and a correct one is left alone', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const build = (expr, kids, deep) => {
      const parent = mkNode('Kitchen refit {= ' + expr + '}');
      parent.children = kids.map(([t, v]) => { const n = mkNode(t); n.type = 'ul'; if (v !== null) setProp(n, 'cost', v); return n; });
      if (deep) { const g = mkNode('Deep'); g.type = 'ul'; setProp(g, 'cost', 'TBC'); parent.children[0].children = [g]; }
      root.children = [parent];
      const attach = (n, p) => { n.type = n.type || 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); (n.children || []).forEach(k => attach(k, n)); };
      root.children.forEach(n => attach(n, root));
      buildIndex(root, null); markDirty(); render(); promoteInlineShorthand(parent);
      buildIndex(root, null); markDirty(); render();
      const pill = document.querySelector('.math-roll');
      const cs = pill ? getComputedStyle(pill) : null;
      return {
        cls: pill?.className, aria: pill?.getAttribute('aria-label'), title: pill?.title,
        value: pill?.querySelector('.math-result')?.textContent,
        mark: pill?.querySelector('.math-empty-mark')?.textContent ?? null,
        border: cs ? `${cs.borderStyle} ${cs.borderColor}` : null,
        hasExplain: !!pill?.querySelector('.math-explain'),
        hasPencil: !!pill?.querySelector('.math-edit'),
      };
    };
    const HOLE = [['Cabinets', '1200'], ['Worktop', 'about 850'], ['Install', '600']];
    const ALL  = [['Cabinets', '1200'], ['Worktop', '850'], ['Install', '600']];
    return {
      hole: build('sum(cost)', HOLE),
      allNumeric: build('sum(cost)', ALL),
      noProp: build('sum(cost)', [['Cabinets', '1200'], ['Notes', null], ['Install', '600']]),
      // a real hole AND an ordinary no-cost point together: the mark must count only the hole.
      // Without this case the count is unobservable -- auditAgg's `missing` mixes both reasons, and
      // a cue that counted them all would overstate on almost every real rollup.
      mixed: build('sum(cost)', [['Cabinets', '1200'], ['Worktop', 'about 850'], ['Notes', null]]),
      deep: build('sum(cost, subtree)', [['Cabinets', '1200'], ['Install', '600']], true),
    };
  });

  // the reported case: the total is PARTIAL and the pill says so
  assert.match(r.hole.cls, /math-partial/, 'a rollup with a skipped value must not wear the success chrome');
  assert.equal(r.hole.value, '1,800', 'the partial total is still shown, not withheld');
  assert.equal(r.hole.mark, '1 not counted', 'and a mark says so in words, not colour alone');
  assert.match(r.hole.aria, /partial total/, 'assistive tech is told too');
  assert.match(r.hole.aria, /Worktop/, 'and the offender is named');
  assert.ok(r.hole.hasExplain && r.hole.hasPencil, 'it keeps its Explain and edit doors');

  // the control: identical input minus the hole, and it must be untouched
  assert.doesNotMatch(r.allNumeric.cls, /math-partial/, 'a correct total keeps the plain chrome');
  assert.equal(r.allNumeric.value, '2,650');
  assert.equal(r.allNumeric.mark, null);
  // the two must now be DISTINGUISHABLE, which is the whole finding
  assert.notEqual(r.hole.cls, r.allNumeric.cls, 'the broken and correct pills must not look identical');
  assert.notEqual(r.hole.border, r.allNumeric.border, 'including to the eye, not only to a screen reader');

  // a point with NO cost is the ordinary case and must not be cued
  assert.doesNotMatch(r.noProp.cls, /math-partial/, 'a child with no cost at all is not a hole');
  assert.equal(r.noProp.mark, null);

  // a real hole beside an ordinary no-cost point: only the hole counts
  assert.match(r.mixed.cls, /math-partial/, 'the real hole still cues');
  assert.equal(r.mixed.mark, '1 not counted',
    'a point with no cost is not "not counted" -- counting it would overstate on almost every rollup');
  assert.match(r.mixed.aria, /Worktop/, 'and the named offender is the hole, not the unpriced point');
  assert.doesNotMatch(r.mixed.aria, /Notes/, 'the unpriced point is not blamed');

  // #1503: a subtree rollup sees a hole three levels down, where it is hardest to spot by eye
  assert.match(r.deep.cls, /math-partial/, 'a scoped rollup must see the hole its scope reaches');
  assert.equal(r.deep.mark, '1 not counted');
  await pg.close();
});

test('sum(cost, children) flags the same skipped Worktop cost as sum(cost)', { skip: skip() }, async () => {
  const pg = await fresh();
  const totals = await pg.evaluate(() => {
    return ['sum(cost)', 'sum(cost, children)'].map(expr => {
      const parent = mkNode('Kitchen refit {= ' + expr + '}');
      parent.type = 'ul';
      parent.children = [['Cabinets', '1200'], ['Worktop', 'about 850']].map(([title, cost]) => {
        const child = mkNode(title);
        child.type = 'ul';
        setProp(child, 'cost', cost);
        return child;
      });
      root.children = [parent];
      buildIndex(root, null); markDirty(); render(); promoteInlineShorthand(parent);
      buildIndex(root, null); markDirty(); render();
      const pill = document.querySelector('.math-roll');
      return {
        expr,
        value: pill.querySelector('.math-result').textContent,
        partial: pill.classList.contains('math-partial'),
        mark: pill.querySelector('.math-empty-mark')?.textContent,
        aria: pill.getAttribute('aria-label'),
      };
    });
  });
  await pg.close();
  for (const { expr, value, partial, mark, aria } of totals) {
    assert.equal(value, '1,200', expr);
    assert.ok(partial, expr + ' must flag the partial total');
    assert.equal(mark, '1 not counted', expr);
    assert.match(aria, /partial total/, expr);
    assert.match(aria, /Worktop/, expr);
    assert.doesNotMatch(aria, /Cabinets/, expr);
  }
});

// 60. #1536 -- `fallbackCopy` borrowed focus and never gave it back, so every copy taken on the
// clipboard API's FAILURE path ended with the caret on <body>: in a contenteditable outliner that is
// the caret gone, arrows dead, the next keystroke nowhere. Driven, and driven with the rejection
// FORCED: locally `navigator.clipboard.writeText` resolves, the fallback never runs, and the defect
// is invisible -- which is exactly how it reached CI as a one-row failure in check 37 and nothing
// else. Forcing the rejection is the only way a check can see the path it is about.
test('#1536 a copy that falls back to execCommand gives the caret back', { skip: skip() }, async () => {
  const CARET = 6;
  const setup = async (mode) => {
    const pg = await fresh();
    await pg.evaluate((m) => {
      // the three environments the fallback exists for: a denied or insecure write, no API at all,
      // and the ordinary success that must stay ordinary. ALL THREE are stubbed, the success
      // included -- the real API resolves on a developer machine and REJECTS in CI (headless, the
      // document does not hold focus), so an unstubbed "control" is a control in one environment
      // and a second copy of the reject case in the other. That is not a hypothetical: it is how
      // this check first went red in CI while passing locally.
      if (m === 'resolve') navigator.clipboard.writeText = () => Promise.resolve();
      if (m === 'reject') navigator.clipboard.writeText = () => new Promise((_, rej) => setTimeout(() => rej(new Error('Document is not focused')), 5));
      if (m === 'absent') { try { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); } catch (_) {} }
      // #1585: the fallback now REPORTS execCommand's answer, and that answer depends on the
      // environment (user activation, headless policy) exactly as the API's does, so it is pinned
      // the same way: the real command still runs, because the focus it borrows is what this check
      // is about, and its answer is fixed. A refused answer is #1585's own check, below.
      const realExec = document.execCommand.bind(document);
      document.execCommand = (cmd, ...rest) => { const r = realExec(cmd, ...rest); return cmd === 'copy' ? true : r; };
      const mk = t => { const n = mkNode(t); n.type = 'ul'; return n; };
      root.children = [mk('Damage to the orc'), mk('Second point')];
      root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content')[0];
      c.focus();
      // put the caret in the MIDDLE, so a restore that only refocuses is distinguishable from one
      // that puts the insertion point back where it was
      const sel = window.getSelection(), r = document.createRange();
      r.setStart(c.firstChild, 6); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
    }, mode);
    await settle(pg);
    return pg;
  };
  const land = (pg) => pg.evaluate(async () => {
    const idle = () => new Promise(r => setTimeout(r, 100));
    for (let n = 0; n < 20 && document.activeElement.tagName === 'BODY'; n++) await idle();
    await idle(); await idle();                        // settle: catch a LATE drop back to <body>
    const ae = document.activeElement;
    return {
      tag: ae.tagName,
      cls: String(ae.className || ''),
      // the APP's logical offset, not the DOM one: a raw startOffset is relative to whichever
      // boundary node the selection happens to sit on, so two paths that put the caret in the same
      // place can report 0 and 17. getCaretOffset is the model the app itself edits against.
      offset: ae.classList?.contains('node-content') ? getCaretOffset(ae) : null,
      said: (document.getElementById('flash-hint')?.textContent || '').trim(),
    };
  });

  // ── route A: the keyboard door, where the caret never left the point
  for (const mode of ['reject', 'absent', 'resolve']) {
    const pg = await setup(mode);
    await pg.keyboard.press('Control+Shift+L');
    const r = await land(pg);
    await pg.close();
    assert.notEqual(r.tag, 'BODY', `${mode}: a copy must not end with focus on <body>`);
    assert.match(r.cls, /node-content/, `${mode}: focus goes back to the point, not somewhere else on the page`);
    assert.equal(r.offset, CARET,
      `${mode}: and the caret goes back WHERE it was -- refocusing alone collapses to the start of the point`);
    assert.match(r.said, /Link copied/, `${mode}: and the copy still reports success (P4)`);
  }

  // ── route B: the point-actions row, which is the case CI actually caught
  const viaMenu = async (mode) => {
    const pg = await setup(mode);
    await pg.keyboard.press('Shift+F10'); await settle(pg);
    const found = await pg.evaluate(() => {
      const el = [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')]
        .find(e => (e.innerText || '').split('\n')[0].trim() === 'Copy link');
      if (!el) return false; el.focus(); return document.activeElement === el;
    });
    await pg.keyboard.press('Enter');
    const r = await land(pg);
    await pg.close();
    return { found, ...r };
  };
  const control = await viaMenu('resolve');
  assert.equal(control.found, true, 'precondition: the Copy link row exists and takes focus');
  assert.match(control.cls, /node-content/, 'precondition: the working path lands back in the point');
  for (const mode of ['reject', 'absent']) {
    const r = await viaMenu(mode);
    assert.equal(r.found, true, `${mode}: precondition -- the Copy link row exists and takes focus`);
    assert.notEqual(r.tag, 'BODY',
      `${mode}: the row that CI caught -- a menu copy must not leave the keyboard on <body>`);
    assert.match(r.cls, /node-content/, `${mode}: and focus is back in the point, as on the working path`);
    assert.match(r.said, /Link copied/, `${mode}: and the copy still reports success`);
  }
  // NO CARET PIN ON THIS ROUTE, deliberately, and it took two CI runs to earn that sentence. Opening
  // the menu takes focus OUT of the point, so what the fallback finds to borrow from depends on
  // whether the rejection beats the menu's own hand-back: win it and the caret is saved from the
  // point, lose it and there is nothing yet to save. Both orderings are real (with no clipboard API
  // the fallback runs synchronously, inside the row's handler), no delay makes the race safe, and
  // the two CI failures here reported OPPOSITE offsets on the same code. That is a measurement of
  // scheduling, not of the app. The caret claim belongs to route A, where the point never loses
  // focus and there is no race to lose -- and it is pinned there exactly, in all three environments.
  // What this route owns is the defect CI actually caught, asserted above: focus, never <body>.
});

// 60b. #1585 -- every copy door claimed a success it had not checked. copySelection swallowed a
// refused write and flashed "Copied 3 points" anyway; the shared fallback ignored execCommand's
// `false`, which is how that command usually says no, so a refused copy still said "Link copied" and
// a throw said nothing; the base-cell copy said nothing either way; and Ctrl+X never wrote the
// system clipboard at all. Driven with the clipboard FORCED three ways (the #1536 lesson: the real
// API resolves locally and rejects in CI, so an unstubbed run is a different test in each place):
// the API resolving, the API refusing with execCommand answering false, and no API with
// execCommand throwing. What each door SAID is read through the app's own two channels.
test('#1585 every copy door says what the clipboard did, and a refused cut can be got back', { skip: skip() }, async () => {
  const POINTS = ['Damage to the orc', 'Second point', 'Third point'];
  const setup = async (mode) => {
    const pg = await fresh();
    await pg.evaluate((m) => {
      window.__wrote = []; window.__said = [];
      const hint = flashHint, err = flashError;
      window.flashHint = (msg, replay) => { window.__said.push(['hint', msg]); return hint(msg, replay); };
      window.flashError = (msg) => { window.__said.push(['error', msg]); return err(msg); };
      if (m === 'ok') navigator.clipboard.writeText = (t) => { window.__wrote.push(t); return Promise.resolve(); };
      if (m === 'false') navigator.clipboard.writeText = () => new Promise((_, rej) => setTimeout(() => rej(new Error('NotAllowedError')), 5));
      if (m === 'throw') Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      const realExec = document.execCommand.bind(document);
      document.execCommand = (cmd, ...rest) => {
        if (cmd !== 'copy') return realExec(cmd, ...rest);
        if (m === 'throw') throw new Error('SecurityError');
        return false;
      };
    }, mode);
    return pg;
  };
  const seedPoints = (pg) => pg.evaluate((pts) => {
    root.children = pts.map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    buildIndex(root, null); markDirty(); render();
    return root.children[0].id;
  }, POINTS);
  const seedBase = (pg) => pg.evaluate(() => {
    const n = mkNode(['| Task | Cost |', '| --- | --- |', '| Roof | 1200 |', '| Paint | 300 |'].join('\n'));
    n.type = 'base'; root.children = [n]; buildIndex(root, null); markDirty(); render();
    return n.id;
  });
  const editFirst = (pg) => pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  const selectTwo = async (pg) => {
    await editFirst(pg); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg);
    await pg.keyboard.press('Shift+ArrowDown'); await settle(pg);
  };
  const menuRow = async (pg, label) => {
    const focusRow = (l) => pg.evaluate((l) => {
      const el = [...document.querySelectorAll('#bpop .bpop-type, #bpop .cmd-item')]
        .find(e => (e.innerText || '').split('\n').map(x => x.trim()).includes(l));
      if (!el) return false; el.focus(); return document.activeElement === el;
    }, l);
    if (!(await focusRow(label))) {                       // the base copy rows sit under More actions
      assert.ok(await focusRow('More actions'), 'precondition: the base menu has More actions');
      await pg.keyboard.press('Enter'); await settle(pg);
      assert.ok(await focusRow(label), `precondition: the base menu offers ${label}`);
    }
    await pg.keyboard.press('Enter');
  };
  const DOORS = {
    'Copy link': {
      run: async (pg) => { const id = await seedPoints(pg); await settle(pg); await editFirst(pg); await settle(pg);
        await pg.keyboard.press('Control+Shift+L'); return `[[#${id}]]`; },
      ok: /^Link copied$/, fail: /^The browser blocked the clipboard, so the link was not copied\./ },
    'Copy points': {
      run: async (pg) => { await seedPoints(pg); await settle(pg); await selectTwo(pg);
        await pg.keyboard.press('Control+c'); return '- Damage to the orc\n- Second point'; },
      ok: /^Copied 2 points$/, fail: /^Copied 2 points for pasting inside Pointliner only\./ },
    'Cut points': {
      run: async (pg) => { await seedPoints(pg); await settle(pg); await selectTwo(pg);
        await pg.keyboard.press('Control+x'); return '- Damage to the orc\n- Second point'; },
      ok: /^Cut 2 points\. /, fail: /^Cut 2 points for pasting inside Pointliner only\..*\+Z to undo\.$/ },
    'Footnote Copy': {
      run: async (pg) => { await pg.evaluate(() => {
          const n = mkNode('Claim [^fnA]'); n.type = 'ul'; root.children = [n]; root.footnotes = [{ id: 'fnA', text: 'A source' }];
          buildIndex(root, null); markDirty(); render(); showFootnotesReport(); });
        await settle(pg);
        assert.ok(await pg.evaluate(() => { const b = [...document.querySelectorAll('button')]
          .find(x => /^Copy the link for footnote/.test(x.getAttribute('aria-label') || '')); if (b) b.click(); return !!b; }),
          'precondition: the Footnotes manager offers Copy');
        return '[^fnA]'; },
      ok: /^Footnote link copied\./, fail: /^The browser blocked the clipboard, so the footnote link was not copied\./ },
    'Copy as Markdown': {
      run: async (pg) => { const id = await seedBase(pg); await settle(pg);
        await pg.evaluate((id) => showBulletPopup(id, document.querySelector('.bullet')), id); await settle(pg);
        await menuRow(pg, 'Copy as Markdown');
        return '| Task | Cost |\n| --- | --- |\n| Roof | 1200 |\n| Paint | 300 |'; },
      ok: /^Copied as Markdown$/, fail: /^The browser blocked the clipboard, so the table was not copied\./ },
    'Copy cells': {
      run: async (pg) => { await seedBase(pg); await settle(pg);
        const a = await pg.locator('.mt-cell[data-r="1"][data-c="0"]').boundingBox();
        const b = await pg.locator('.mt-cell[data-r="2"][data-c="1"]').boundingBox();
        await pg.mouse.move(a.x + 5, a.y + 5); await pg.mouse.down();
        await pg.mouse.move(b.x + 5, b.y + 5, { steps: 5 }); await pg.mouse.up(); await settle(pg);
        await pg.keyboard.press('Control+c'); return 'Roof\t1200\nPaint\t300'; },
      ok: /^Copied 4 cells$/, fail: /^The browser blocked the clipboard, so the cells were not copied\./ },
  };
  const read = (pg) => pg.evaluate(() => {
    const el = document.getElementById('flash-hint');
    // an empty hint is flashError creating the shared toast element on first use, not a message
    return { said: window.__said.filter(s => s[1]), wrote: window.__wrote, shown: (el?.textContent || '').trim(),
             red: /--bad/.test(el?.style.cssText || ''), points: root.children.map(n => n.text) };
  });
  const bad = [];
  for (const [door, d] of Object.entries(DOORS)) {
    for (const mode of ['ok', 'false', 'throw']) {
      const pg = await setup(mode);
      const text = await d.run(pg);
      await settle(pg);
      const r = await read(pg);
      const where = `${door} (${mode})`;
      // per page: fresh() resets the list, and the base-cell copy used to leave an unhandled rejection
      if (pageErrors.length) bad.push(`${where}: the page threw: ${JSON.stringify(pageErrors)}`);
      const errors = r.said.filter(s => s[0] === 'error');
      if (mode === 'ok') {
        if (!r.said.some(s => s[0] === 'hint' && d.ok.test(s[1]))) bad.push(`${where}: no success said, got ${JSON.stringify(r.said)}`);
        if (errors.length) bad.push(`${where}: a landed copy said an error: ${JSON.stringify(errors)}`);
        if (r.wrote[r.wrote.length - 1] !== text) bad.push(`${where}: the clipboard got ${JSON.stringify(r.wrote)}, not ${JSON.stringify(text)}`);
      } else {
        const last = r.said[r.said.length - 1];
        if (!last || last[0] !== 'error' || !d.fail.test(last[1])) bad.push(`${where}: the last word was not the door's failure: ${JSON.stringify(r.said)}`);
        // cut's own "Cut 2 points. ⌘+Z to undo" is true (they WERE cut, and held); every other door
        // must not have claimed a copy at all
        if (door !== 'Cut points' && r.said.some(s => s[0] === 'hint' && d.ok.test(s[1]))) bad.push(`${where}: claimed success: ${JSON.stringify(r.said)}`);
        if (!r.red || !d.fail.test(r.shown)) bad.push(`${where}: the toast on screen is not the error: ${JSON.stringify(r.shown)}`);
        if (door === 'Cut points') {
          // DATA SAFETY: the points left the outline, and the in-app paste the message names brings them back
          if (r.points.join('|') !== 'Third point') bad.push(`${where}: the cut removed ${JSON.stringify(r.points)}`);
          await pg.keyboard.press('Control+v'); await settle(pg);
          const back = await pg.evaluate(() => root.children.map(n => n.text));
          if (back.filter(t => t === 'Damage to the orc' || t === 'Second point').length !== 2) bad.push(`${where}: Ctrl+V did not bring the cut points back: ${JSON.stringify(back)}`);
        }
      }
      await pg.close();
    }
  }
  assert.deepEqual(bad, [], 'every copy door reports what the clipboard actually did');
});

test('#1621 refused selection copy tells you to Escape before in-app paste', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('NotAllowedError'));
    document.execCommand = (command) => command === 'copy' ? false : false;
    root.children = ['Held first', 'Held second', 'Leave in place'].map(text => {
      const n = mkNode(text); n.type = 'ul'; return n;
    });
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  await pg.keyboard.press('Shift+ArrowDown');
  await settle(pg);
  await pg.keyboard.press('Control+c');
  await settle(pg);

  const refused = await pg.evaluate(() => ({
    message: (document.getElementById('a11y-live')?.textContent || '').trim(),
    toast: (document.getElementById('flash-hint')?.textContent || '').trim(),
    held: (nodeClipboard?.nodes || []).map(n => n.text),
  }));
  assert.match(refused.message, /press Esc first, then paste them here with Ctrl\+V/i,
    `flashError's live-region message must explain the recovery route, got ${JSON.stringify(refused.message)}`);
  assert.match(refused.toast, /press Esc first, then paste them here with Ctrl\+V/i,
    'the visible error toast says the same thing as the live region');
  assert.deepEqual(refused.held, ['Held first', 'Held second'], 'the selected points remain held for an in-app paste');

  await pg.keyboard.press('Escape');
  await settle(pg);
  const cursor = await pg.evaluate(() => ({
    selected: pointSelection.size,
    cursor: document.querySelector('.node-cursor .node-content')?.innerText.trim() || null,
    held: (nodeClipboard?.nodes || []).map(n => n.text),
  }));
  assert.equal(cursor.selected, 0, 'Escape clears the selection');
  assert.equal(cursor.cursor, 'Held second', 'Escape returns to the active row cursor at the selection focus');
  assert.deepEqual(cursor.held, ['Held first', 'Held second'], 'the in-app payload survives leaving selection mode');

  await pg.keyboard.press('Control+v');
  await settle(pg);
  const afterPaste = await pg.evaluate(() => root.children.map(n => n.text));
  assert.deepEqual(afterPaste, ['Held first', 'Held second', 'Held first', 'Held second', 'Leave in place'],
    'the held points paste in-app after the row cursor without consulting the OS clipboard');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// 61. #1504 — a repeat phrase with NO due and NO start date is inert: rollForwardRepeat has always
// bailed on it, and every surface that could have said so stayed quiet. The chip read "Recurring",
// the Schedule dialog promised "Advances when you complete it", and ticking the box completed the
// point and ended the recurrence in silence. Driven because two of the three surfaces are chrome a
// source pin cannot read (a chip's rendered class/title/aria, a live preview that depends on two
// OTHER fields' current values), and the third is a cross-field listener that only exists at runtime.
test('#1504 an unanchored repeat says so on the chip, in the dialog, and at completion', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const out = {};
    const today = formatEpochDays(dueDateToday());
    out.today = today;
    const seed = (props) => {
      const n = mkNode('#TODO Water plants'); n.type = 'todo';
      const filler = mkNode('Filler'); filler.type = 'ul';
      root.children = [n, filler];
      root.children.forEach(x => { nodeMap.set(x.id, x); parentMap.set(x.id, root); });
      buildIndex(root, null);
      for (const [k, v] of props) (k === 'due' || k === 'start') ? setDateProp(n, k, v) : setProp(n, k, v);
      n.checked = todoDoneFromText(n.text);
      markDirty(); render();
      return n;
    };
    const chipOf = () => {
      const el = document.querySelector('.prop-chip.prop-repeat');
      return el ? { cls: el.className, title: el.title, aria: el.getAttribute('aria-label') } : null;
    };

    // ── surface 1: the property chip, with its three neighbours as controls
    out.chipDateless  = (seed([['repeat', 'every week']]), chipOf());
    out.chipDue       = (seed([['repeat', 'every week'], ['due', today]]), chipOf());
    out.chipStartOnly = (seed([['repeat', 'every week'], ['start', today]]), chipOf());
    out.chipBadPhrase = (seed([['repeat', 'every blue moon']]), chipOf());

    // ── surface 2: the real Schedule dialog, driven through its own fields
    const dn = seed([['repeat', 'every week']]);
    openDueDateDialog(dn.id);
    const q = s => document.querySelector(`[aria-label="${s}"]`);
    const preview = () => { const i = q('Repeat schedule'); return i ? i.parentElement.lastElementChild : null; };
    const say = () => (preview()?.textContent || '').trim();
    const type = (field, v) => { const i = q(field); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); };
    out.dlgOpened = !!q('Repeat schedule');
    out.dlgPrefilledDue = q('Due date')?.value ?? null;   // the dialog prefills today when nothing is set
    out.dlgWithDue = say();
    type('Due date', '');                                  // clear it, which is how the reported state is reached
    out.dlgCleared = say();
    out.dlgClearedColor = preview()?.style.color ?? null;
    type('Start date', today);                             // a START date is enough on its own
    out.dlgStartOnly = say();
    type('Start date', '');
    out.dlgBack = say();                                   // and taking it away brings the warning back
    closeIo();

    // ── surface 3: completing it, where the recurrence actually ends
    const flip = (n) => {
      const el = document.getElementById('flash-hint'); if (el) el.textContent = '';
      const w = n.checked; n.text = setTodoState(n.text, 'DONE');
      const rolled = commitTodoDone(n, w, flashHint);   // #1584: the voice every door hands the writer
      return { rolled, checked: n.checked, said: (document.getElementById('flash-hint')?.textContent || '').trim() };
    };
    out.completeDateless = flip(seed([['repeat', 'every week']]));
    out.completeDated    = flip(seed([['repeat', 'every week'], ['due', today]]));
    out.completePlain    = flip(seed([['due', today]]));
    return out;
  });

  // surface 1 — the chip
  assert.ok(r.chipDateless, 'precondition: a repeat property renders a chip');
  assert.match(r.chipDateless.cls, /prop-repeat-bad/, 'an inert repeat must not wear the healthy chrome');
  assert.match(r.chipDateless.title, /no date to advance from/i, 'and it says why, in the tooltip');
  assert.match(r.chipDateless.aria, /no date to advance from/i, 'and to assistive tech, not by colour alone (P3)');
  // the controls: each of these advances, so none may be flagged
  for (const k of ['chipDue', 'chipStartOnly']) {
    assert.doesNotMatch(r[k].cls, /prop-repeat-bad/, `${k}: an anchored repeat advances, so flagging it is a false alarm`);
    assert.match(r[k].title, /^Recurring\./, `${k}: it keeps the plain promise`);
    assert.doesNotMatch(r[k].aria, /no date/, `${k}: and says nothing about dates`);
  }
  // the two failures are different failures and must not be told the same way (P1/P4)
  assert.match(r.chipBadPhrase.cls, /prop-repeat-bad/, 'precondition: an unparseable phrase was already flagged');
  assert.notEqual(r.chipBadPhrase.title, r.chipDateless.title,
    '"we could not read this phrase" and "this phrase has nothing to advance from" need different remedies');
  assert.notEqual(r.chipBadPhrase.aria, r.chipDateless.aria, 'including for a screen reader');

  // surface 2 — the dialog, while both dates are still one keystroke away
  assert.equal(r.dlgOpened, true, 'precondition: the Schedule dialog really opened');
  assert.equal(r.dlgPrefilledDue, r.today, 'precondition: it prefills today, so the promise starts true');
  assert.match(r.dlgWithDue, /Advances when you complete it/, 'with a due date it still promises the rollover');
  assert.doesNotMatch(r.dlgCleared, /Advances when you complete it/,
    'clearing the last date must retract the promise, not keep printing it');
  assert.match(r.dlgCleared, /No date to advance from/, 'and say what is missing');
  assert.match(r.dlgCleared, /every week/i, 'while still confirming what it understood, so the field is not just an error');
  assert.notEqual(r.dlgClearedColor, '', 'the warning is styled as one');
  assert.match(r.dlgStartOnly, /Advances when you complete it/,
    'a start date alone is a real anchor, so the warning must clear on it');
  assert.match(r.dlgBack, /No date to advance from/, 'and return when the anchor is taken away again');

  // surface 3 — completion
  assert.equal(r.completeDateless.rolled, false, 'precondition: it genuinely cannot advance');
  assert.equal(r.completeDateless.checked, true, 'the completion itself still happens');
  assert.match(r.completeDateless.said, /does not come back/,
    'but the recurrence ending is announced, instead of returning false in silence');
  assert.match(r.completeDateless.said, /due or start date/, 'and the remedy is named');
  // the controls: neither of these has a dead recurrence, so neither may hear about one
  assert.equal(r.completeDated.rolled, true, 'an anchored repeat still rolls forward');
  assert.match(r.completeDated.said, /Rescheduled/, 'and says so, as it always did');
  assert.doesNotMatch(r.completeDated.said, /does not come back/, 'never both messages');
  assert.doesNotMatch(r.completePlain.said, /does not come back/,
    'a one-off to-do has no recurrence to lose, so completing it must stay quiet about repeats');
  await pg.close();
});

// 62. #1505 — an empty-bodied keyword pill is DELETED by the #1213 stub guard, and the app told the
// reader the opposite while they typed it. Driven, and it can only be driven: the contradiction is
// between something said at one moment (the live region, as the `}` lands) and something done at a
// later one (promotion, on exit). No source pin spans those two moments, and neither half is wrong
// on its own. The census matters more than the reported case here: the report named {= }, and
// driving the family found seven that lied and five that said nothing at all.
test('#1505 a brace that is about to be deleted says so, and one that stays still says it stays', { skip: skip() }, async () => {
  const drive = async (body) => {
    const pg = await fresh();
    await pg.evaluate(() => {
      const n = mkNode(''); n.type = 'ul';
      root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content')[0];
      c.focus();
      const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    });
    await settle(pg);
    await pg.keyboard.type('Subtotal {' + body + '}');   // the announcement fires on the closing }
    await settle(pg);
    const said = await pg.evaluate(() => (document.getElementById('a11y-live')?.textContent || '').trim());
    await pg.keyboard.press('Escape');
    await settle(pg);
    const after = await pg.evaluate(() => ({
      text: root.children[0].text,
      attempts: document.querySelectorAll('.brace-attempt').length,
    }));
    await pg.close();
    return { said, ...after };
  };

  // The whole deleted family, read out of the app's own list so a keyword added later is driven too.
  const KEYWORDS = ['=', 'roll', 'count', 'query', 'shuffle', 'cycle', 'once', 'stopping',
                    'markov', 'oracle', 'seq', 'rule'];
  const seen = new Set();
  for (const kw of KEYWORDS) {
    const body = kw === '=' ? '= ' : `${kw}: `;
    const r = await drive(body);
    // it really is deleted -- the precondition, and the #1213 behaviour this must not change
    assert.equal(r.text, 'Subtotal ', `{${body}} must still be consumed (that half is deliberate, #1213)`);
    // and it was never silent about it: five of these said nothing at all before
    assert.ok(r.said, `{${body}} is deleted, so it must not be deleted in silence`);
    assert.match(r.said, /removed when you leave the point/,
      `{${body}} must say the text goes, not that it stays`);
    assert.doesNotMatch(r.said, /stays plain text/,
      `{${body}} announced the opposite of what the next keystroke did`);
    // its own advice, not a neighbour's: three of these were told about decks
    assert.ok(r.said.includes(kw === '=' ? '{= ' : `{${kw}`),
      `{${body}} must show its own form, got: ${r.said}`);
    assert.ok(!seen.has(r.said), `{${body}} shares its sentence with another keyword: ${r.said}`);
    seen.add(r.said);
  }

  // THE CONTROL, and the reason the report could name the contradiction at all: near-identical,
  // classified the same way, and it STAYS. Measure the negative case or "complete the set" work
  // lands on a member that never needed it.
  const stays = await drive('= 1200 + ');
  assert.equal(stays.text, 'Subtotal {= 1200 + }', 'precondition: this one really does stay');
  assert.equal(stays.attempts, 1, 'and wears the .brace-attempt cue');
  assert.match(stays.said, /It stays plain text/, 'so it must still be told it stays');
  assert.doesNotMatch(stays.said, /removed/, 'and never that it will be deleted');
});

// 62b. #1538 — `deck` is the family name, not a keyword. {deck: a | b | c} froze a pill reading
// "deck: a" a third of the time, and {deck: } leaked its braces with no word at all. Driven for the
// #1505 reason: what is said as the `}` lands and what is done on exit are two moments no source pin
// spans. The two neighbours that DO work are measured beside it, so the fix cannot land on them.
// G6, driven. `{shuffle 3: {loot}}` used to deal ONE card holding the whole table. Typed with real
// keystrokes under a rule typed the same way, it must deal three DISTINCT entries, keep doing so on
// every click, and an over-ask must deal the whole table and SAY so in the tip and on the click.
test('G6 a deck over a named table deals distinct entries, and an over-ask says so', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const n = mkNode(''); n.type = 'ul';
    root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelector('.node-content'); c.focus();
  });
  await settle(pg);
  await pg.keyboard.type('{rule loot: sword | shield | gold | gem}', { delay: 5 });
  await pg.keyboard.press('Escape'); await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  await pg.evaluate(() => {   // a second point to type into, focused like a click would
    const n = mkNode(''); n.type = 'ul'; root.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null); markDirty(); render();
    const c = document.querySelectorAll('.node-content')[1]; c.focus();
  });
  await settle(pg);
  await pg.keyboard.type('Hoard {shuffle 3: {loot}} Pile {shuffle 9: {loot}}', { delay: 5 });
  await pg.keyboard.press('Escape'); await settle(pg);
  const read = () => pg.evaluate(() => [...document.querySelectorAll('.node-content .gr-seq')]
    .map(e => ({ cards: e.querySelector('.gr-result').textContent.trim().split(' '), tip: e.getAttribute('title') || '', aria: e.getAttribute('aria-label') || '' })));
  const ENTRIES = ['sword', 'shield', 'gold', 'gem'];
  const first = await read();
  assert.equal(first.length, 2, 'both braces became deck pills: ' + JSON.stringify(await pg.evaluate(() => root.children.map(n => n.text))));
  const [hoard, pile] = first;
  assert.equal(hoard.cards.length, 3, 'three cards, not one card holding the table: ' + hoard.cards);
  assert.equal(new Set(hoard.cards).size, 3, 'all distinct: ' + hoard.cards);
  for (const x of hoard.cards) assert.ok(ENTRIES.includes(x), 'each card is an entry of loot: ' + x);
  assert.doesNotMatch(hoard.tip, /Asked for/, 'a deal that fits says nothing extra');
  assert.deepEqual([...pile.cards].sort(), [...ENTRIES].sort(), 'an over-ask deals the whole table, once each');
  const NOTE = 'Asked for 9, the loot table holds 4: dealt all 4.';
  assert.ok(pile.tip.includes(NOTE) && pile.aria.includes(NOTE), 'and says so to the eye and to assistive tech: ' + pile.tip);

  for (let i = 0; i < 6; i++) {   // every click deals a fresh distinct hand
    await pg.click('.node-content .gr-seq >> nth=0'); await settle(pg);
    const h = (await read())[0].cards;
    assert.equal(new Set(h).size, 3, `click ${i + 1} repeated a card: ${h}`);
  }
  await pg.click('.node-content .gr-seq >> nth=1'); await settle(pg);
  const hint = await pg.evaluate(() => document.getElementById('flash-hint')?.textContent || '');
  assert.equal(hint.trim(), NOTE, 'the over-ask click says it too');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1871: the once-ever first-pill tip taught "click it and it answers again" even when the first
// pill was a calculation, whose click opens its editor. Typed for real, both kinds, with the tip's
// once-ever memory cleared between them.
test('#1871 the first-pill tip names the gesture the typed pill actually has', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { window.__said = []; const f = flashHint; flashHint = (m, ...a) => { window.__said.push(m); return f(m, ...a); }; });
  const tipFor = async typed => {
    await pg.evaluate(() => { localStorage.removeItem(NUDGE_STORE_KEY); window.__said = []; });
    await blankWithCaret(pg);
    await pg.keyboard.type(typed, { delay: 5 });
    await pg.keyboard.press('Enter');
    await waitFn(pg, () => window.__said.some(m => m.startsWith('Nice, that is a live pill.')), null, 5000);
    return pg.evaluate(() => window.__said.filter(m => m.startsWith('Nice, that is a live pill.')));
  };
  const calc = await tipFor('Total {= 120 + 80}');
  assert.equal(calc.length, 1, 'exactly one tip for the calculation');
  assert.doesNotMatch(calc[0], /answers again/, 'a calculation is not re-rolled by a click');
  assert.match(calc[0], /recalculates by itself/, 'it says what a calculation does instead');
  const roll = await tipFor('Attack {2d6}');
  assert.equal(roll.length, 1, 'exactly one tip for the roll');
  assert.match(roll[0], /Click it and it answers again/, 'a random pill keeps the re-roll gesture');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// G4, driven. A multi-die procedure was one click per pill and one undo per click. Typed with real
// keystrokes, `/reroll` in the point must roll every random pill again (and leave the plain total
// alone), push ONE undo step that a single Ctrl+Z reverses, and file the roll log as ONE group.
// Math.random is pinned low while typing and high for the re-roll, so every new value is a fact.
test('G4 /reroll re-rolls every random pill in the point as one undo step and one roll-log group', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  // A counter, not a constant: uid() draws from Math.random too, and a constant mints one key twice.
  await pg.evaluate(() => {
    let i = 0; window.__hi = false;
    Math.random = () => { const d = (i++ % 997) * 1e-5; return window.__hi ? 0.99 - d : d; };
    root.rollLog = { on: true, targetId: null };
    markNudgeSeen('firstpill');   // the once-ever welcome tip lands on a timer; keep it out of the way
  });
  await pg.keyboard.type('Act {a := 1d6} vs {2d10} harm {1d4} base {= 2+3}', { delay: 5 });
  await pg.keyboard.press('Escape'); await settle(pg);
  const read = () => pg.evaluate(() => {
    const n = root.children[0];
    return { a: n.vars.find(v => v.name === 'a')?.rolled, dice: n.dice.map(d => d.total), math: JSON.stringify(n.math),
      snaps: undoStack.filter(e => e.kind !== 'text').length, editing: pointEdit.id === n.id };
  });
  const before = await read();
  assert.deepEqual([before.a, before.dice], ['1', [2, 1]], 'typed at the floor: ' + JSON.stringify(before));
  // Back into the point with the caret at its end, then the command by real keystrokes.
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]'), n = nodeById(c.dataset.id);
    enterEdit(c, n); c.focus(); setCaretByOffset(c, editableText(c).length);
    window.__hi = true;
  });
  await settle(pg);
  await pg.keyboard.type(' /reroll', { delay: 5 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  const after = await read();
  assert.deepEqual([after.a, after.dice], ['6', [20, 4]], 'every random pill rolled again: ' + JSON.stringify(after));
  assert.equal(after.math, before.math, 'the plain total was left alone');
  assert.equal(after.snaps - before.snaps, 1, 'one undo step for the whole point');
  assert.ok(after.editing, 'the caret is back in the point');
  assert.equal(await pg.evaluate(() => root.children[0].text.includes('/reroll')), false, 'the typed command left no trace');
  const said = await pg.evaluate(() => ['flash-hint', 'a11y-live'].map(id => (document.getElementById(id)?.textContent || '').trim()));
  assert.deepEqual(said, ['Re-rolled 3 pills in this point.', 'Re-rolled 3 pills in this point.'], 'said on screen and to assistive tech (P4)');
  const log = await pg.evaluate(() => {
    const find = n => /re-rolled together/.test(n.text) ? n : (n.children || []).reduce((h, c) => h || find(c), null);
    const home = rollLogHome(), head = home && find(home);
    return head && { head: head.text, lines: head.children.map(c => c.text), groups: (function count(n) { return (/re-rolled together/.test(n.text) ? 1 : 0) + (n.children || []).reduce((s, c) => s + count(c), 0); })(home) };
  });
  assert.ok(log, 'the roll log holds a group heading');
  assert.equal(log.groups, 1, 'exactly one group');
  assert.match(log.head, /\[\[#\w+\|Act/, 'the heading links back to the point');
  assert.equal(log.lines.length, 3, 'the three logged rolls sit under the one heading: ' + JSON.stringify(log.lines));

  await pg.keyboard.press('Escape'); await settle(pg);
  await pg.keyboard.press('Control+z'); await settle(pg);
  const undone = await read();
  assert.deepEqual([undone.a, undone.dice], ['1', [2, 1]], 'one Ctrl+Z puts every pill back: ' + JSON.stringify(undone));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('G5 face(c, n) reads the dice of a captured roll, follows a re-roll, and a missing die says why', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  // A counter, not a constant: uid() draws from Math.random too, and a constant mints one key twice.
  await pg.evaluate(() => {
    let i = 0; window.__hi = false;
    Math.random = () => { const d = (i++ % 997) * 1e-5; return window.__hi ? 0.99 - d : d; };
    markNudgeSeen('firstpill');
  });
  await pg.keyboard.type('Act {hp := 5} {c := 2d10} first {= face(c, 1)} {face(c, 1) == face(c, 2): match | no match} bad {= face(c, 3)} odd {= face(hp, 1)}', { delay: 5 });
  await pg.keyboard.press('Escape'); await settle(pg);
  const read = () => pg.evaluate(() => {
    const n = root.children[0], el = document.querySelector(`.node-content[data-id="${n.id}"]`);
    const errs = [...el.querySelectorAll('.brace-attempt')].map(x => x.dataset.reason);
    return { faces: n.vars.find(v => v.name === 'c')?.faces, text: el.innerText.replace(/\s+/g, ' ').trim(), errs };
  });
  const before = await read();
  assert.deepEqual(before.faces, [1, 1], 'typed at the floor, the roll kept its dice: ' + JSON.stringify(before));
  assert.match(before.text, /first 1 match bad/, 'face(c, 1) reads the first die and the check reads both: ' + before.text);
  assert.equal(before.errs.length, 2, 'both bad calls stay braces that say why, never a pill: ' + JSON.stringify(before.errs));
  assert.match(before.errs[0], /a die the roll does not have/, 'a missing die says so (P4)');
  assert.match(before.errs[1], /holds no dice/, 'a name with no dice says so (P4)');
  // Re-roll the point by real keystrokes; every face must follow.
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]'), n = nodeById(c.dataset.id);
    enterEdit(c, n); c.focus(); setCaretByOffset(c, editableText(c).length);
    window.__hi = true;
  });
  await settle(pg);
  await pg.keyboard.type(' /reroll', { delay: 5 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  const after = await read();
  assert.deepEqual(after.faces, [10, 10], 'the re-roll captured fresh dice: ' + JSON.stringify(after));
  assert.match(after.text, /first 10 match bad/, 'and the readers follow: ' + after.text);
  // The function menu offers face while typing a calculation.
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]'), n = nodeById(c.dataset.id);
    enterEdit(c, n); c.focus(); setCaretByOffset(c, editableText(c).length);
  });
  await settle(pg);
  await pg.keyboard.type(' {= fac', { delay: 5 }); await settle(pg);
  const offered = await pg.evaluate(() => [...document.querySelectorAll('[role="option"]')].filter(o => o.offsetParent).map(o => o.textContent.trim()));
  assert.equal(offered.filter(t => t.startsWith('faceface(roll, n)')).length, 1, 'the menu offers face exactly once: ' + JSON.stringify(offered));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1538 {deck: …} teaches the mode and never becomes a pill, while {shuffle: …} still deals', { skip: skip() }, async () => {
  const drive = async (body) => {
    const pg = await fresh();
    await pg.evaluate(() => {
      const n = mkNode(''); n.type = 'ul';
      root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content')[0];
      c.focus();
      const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    });
    await settle(pg);
    await pg.keyboard.type('Draw {' + body + '}');   // the announcement fires on the closing }
    await settle(pg);
    const said = await pg.evaluate(() => (document.getElementById('a11y-live')?.textContent || '').trim());
    await pg.keyboard.press('Escape');
    await settle(pg);
    const after = await pg.evaluate(() => {
      const n = root.children[0], row = document.querySelector('.node-content');
      const cue = row ? [...row.querySelectorAll('.brace-attempt')] : [];
      return {
        text: n.text,
        grammar: (n.grammar || []).map(g => ({ mode: g.mode || null, origin: g.origin || null, def: g.def || null })),
        shown: row ? row.textContent : '',
        cues: cue.length, reason: cue[0] ? cue[0].dataset.reason : '',
      };
    });
    await pg.close();
    return { said, ...after };
  };
  const CUE = /^Deck is the family name, not a mode\. Pick a mode: try \{shuffle: a \| b \| c\}, or cycle, once or stopping\./;

  // the reported shape, with a list: no pill, the text kept whole, the cue on it and spoken
  const list = await drive('deck: a | b | c');
  assert.equal(list.text, 'Draw {deck: a | b | c}', 'the text stays exactly as typed');
  assert.deepEqual(list.grammar, [], 'no grammar record: this used to be a pill reading "deck: a"');
  assert.doesNotMatch(list.shown, /^Draw deck: [abc]$/, 'and nothing on screen shows the frozen coin flip');
  assert.equal(list.cues, 1, 'it wears the .brace-attempt cue, so the braces are marked, not leaked');
  assert.match(list.reason, CUE, 'whose reason teaches the mode');
  assert.match(list.said, CUE, 'and the same sentence is announced as the } lands');
  assert.match(list.said, /It stays plain text\.$/, 'with the outcome that really happens');

  // empty: consumed like {shuffle: }, and it says so instead of vanishing in silence
  const empty = await drive('deck: ');
  assert.equal(empty.text, 'Draw ', '{deck: } is consumed, never left as raw braces');
  assert.equal(empty.cues, 0);
  assert.match(empty.said, CUE, 'it teaches the mode');
  assert.match(empty.said, /This empty pill is removed when you leave the point\.$/, 'and says the text goes');

  // THE CONTROLS. A real deck still deals, and a rule NAMED deck is still a rule.
  const deck = await drive('shuffle: a | b | c');
  assert.match(deck.text, /^Draw \[\[grammar:[a-z0-9]+\]\]$/, '{shuffle: …} still promotes');
  assert.deepEqual(deck.grammar.map(g => g.mode), ['shuffle'], 'to a deck, with its mode');
  assert.doesNotMatch(deck.said, /family name/, 'and is never told it is a family name');
  const rule = await drive('rule deck: a | b');
  assert.match(rule.text, /^Draw \[\[grammar:[a-z0-9]+\]\]$/, '{rule deck: …} still promotes');
  assert.deepEqual(rule.grammar.map(g => g.origin), ['deck'], 'to a rule registered as deck');
  assert.deepEqual(pageErrors, []);
});

// 62c. #1591 — {meter: a | b}, {oracle: a | b | c} and {markov: a | b} announced "It stays plain text"
// and then became a pill reading "meter: a". Driven for the #1505 reason again: the sentence is spoken
// as the `}` lands and the pill is made on exit, two moments no source pin spans. {rule: a | b} is the
// sibling the census found (a silent "rule: a" pill). The controls beside them are the valid forms of
// the same words, and the general {name: a | b} that UXP-289 leaves as it is.
test('#1591 a keyword with a tail its parser rejects stays text as announced, and its valid forms still work', { skip: skip() }, async () => {
  const errors = [];
  const drive = async (body) => {
    const pg = await fresh();
    await pg.evaluate(() => {
      const n = mkNode(''); n.type = 'ul';
      root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
      buildIndex(root, null); markDirty(); render();
      const c = document.querySelectorAll('.node-content')[0];
      c.focus();
      const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    });
    await settle(pg);
    await pg.keyboard.type('Draw {' + body + '}');   // the announcement fires on the closing }
    await settle(pg);
    const said = await pg.evaluate(() => (document.getElementById('a11y-live')?.textContent || '').trim());
    await pg.keyboard.press('Escape');
    await settle(pg);
    const after = await pg.evaluate(() => {
      const n = root.children[0], row = document.querySelector('.node-content');
      const cue = row ? [...row.querySelectorAll('.brace-attempt')] : [];
      return {
        text: n.text,
        grammar: (n.grammar || []).map(g => ({ origin: g.origin || null, def: g.def || null })),
        cues: cue.length, reason: cue[0] ? cue[0].dataset.reason : '',
        meters: row ? row.querySelectorAll('.meter:not(.meter-bad)').length : 0,
        badMeters: row ? row.querySelectorAll('.meter-bad').length : 0,
      };
    });
    errors.push(...pageErrors);
    await pg.close();
    return { said, ...after };
  };

  for (const body of ['oracle: a | b | c', 'markov: a | b', 'rule: a | b', 'meter: a | b']) {
    const kw = body.split(':')[0];
    const r = await drive(body);
    assert.equal(r.text, `Draw {${body}}`, `{${body}} stays exactly as typed, as it was told`);
    assert.deepEqual(r.grammar, [], `{${body}} makes no grammar record: this was a pill reading "${kw}: a"`);
    assert.ok(r.said.toLowerCase().includes('{' + kw), `{${body}} is taught its own form (got: ${r.said})`);
    assert.match(r.said, /It stays plain text\.$/, `{${body}} is told the outcome that really happens`);
    if (kw === 'meter') {
      // A meter's recipe lives in the text, so an unreadable one renders as the meter's own {meter?}
      // marker, exactly like a malformed meter with no pipe in it, rather than as a brace attempt.
      assert.equal(r.badMeters, 1, '{meter: a | b} renders as an unresolved meter, like every malformed meter');
      continue;
    }
    assert.equal(r.cues, 1, `{${body}} wears the .brace-attempt cue`);
    assert.equal(r.said, r.reason + ' It stays plain text.', `{${body}}: what is announced is what the cue says`);
  }

  // THE CONTROLS: the same words in their working forms, and the case UXP-289 leaves open
  const oracle = await drive('oracle: likely');
  assert.match(oracle.text, /^Draw \[\[grammar:[a-z0-9]+\]\]$/, '{oracle: likely} still promotes');
  assert.equal(oracle.cues, 0);
  const named = await drive('rule meter: a | b');
  assert.match(named.text, /^Draw \[\[grammar:[a-z0-9]+\]\]$/, '{rule meter: …} still promotes');
  assert.deepEqual(named.grammar.map(g => g.origin), ['meter'], 'to a rule registered as meter');
  const meter = await drive('meter: 8/12');
  assert.equal(meter.text, 'Draw {meter: 8/12}', 'a meter keeps its recipe in the text');
  assert.equal(meter.meters, 1, 'and renders as a live meter');
  assert.equal(meter.cues, 0, 'with no attempt cue');
  const loot = await drive('loot: a | b');
  assert.match(loot.text, /^Draw \[\[grammar:[a-z0-9]+\]\]$/, '{loot: a | b} keeps its UXP-289 behaviour');
  // No colon, no keyword syntax: a phrase that only starts with the word is an ordinary pick. These two
  // were announced as attempts ("A rule needs a name before the colon… It stays plain text") and then
  // became the pill anyway; the pill was right, so the cue is what changed.
  for (const body of ['rule of thumb | rule of law', 'prop up | lean on']) {
    const r = await drive(body);
    assert.match(r.text, /^Draw \[\[grammar:[a-z0-9]+\]\]$/, `{${body}} is a pick-one pill`);
    assert.equal(r.cues, 0, `{${body}} wears no attempt cue`);
    assert.equal(r.said, '', `{${body}} is told nothing about a keyword it never used`);
  }
  assert.deepEqual(errors, []);
});

test('Command buttons show a press without moving and keep disabled actions legible', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => document.getElementById('btn-builder').click());
  const insert = pg.locator('.builder-insert-btn');
  const search = pg.locator('.builder-search');
  await search.fill('zzzz-no-such-command');
  await insert.hover();
  await settle(pg);
  assert.ok(await insert.evaluate(el => {
    const style = getComputedStyle(el);
    const sample = document.createElement('span');
    sample.style.color = 'var(--muted)';
    el.parentNode.append(sample);
    const muted = getComputedStyle(sample).color;
    sample.remove();
    return el.disabled && style.opacity === '1' && style.color === muted && style.cursor === 'not-allowed';
  }));
  await search.fill('');
  await settle(pg);
  assert.ok(await insert.isEnabled());
  await insert.hover();
  const box = await insert.boundingBox();
  const shadow = () => insert.evaluate(el => getComputedStyle(el).boxShadow);
  const hover = await shadow();
  await pg.mouse.down();
  try {
    assert.notEqual(await shadow(), hover);
    assert.deepEqual(await insert.boundingBox(), box);
  } finally {
    await pg.mouse.move(1, 1);
    await pg.mouse.up();
  }
  await pg.close();
});

test('All commands shows one field error until edited and keeps Cancel before Insert', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    document.getElementById('btn-builder').click();
    showBuilderForm({ id: 'link', label: 'Link', desc: 'A web link' }, ioCard.querySelector('.builder-pane'));
  });
  await settle(pg);
  const form = pg.locator('.builder-form');
  assert.deepEqual(await form.locator('.io-btn').allTextContents(), ['Cancel', 'Insert']);
  const field = form.locator('[data-bf="url"]');
  await field.fill(' ');
  for (let i = 0; i < 2; i++) await form.locator('.io-btn.primary').click();
  await settle(pg);
  const note = form.locator('.io-refusal');
  assert.equal(await note.count(), 1);
  assert.ok(await note.isVisible());
  assert.equal(await note.textContent(), 'Not inserted. URL is required.');
  assert.equal(await pg.locator('#a11y-live').textContent(), await note.textContent());
  assert.ok(await field.evaluate(el => el === document.activeElement && el.getAttribute('aria-invalid') === 'true' &&
    document.getElementById(el.getAttribute('aria-errormessage')) === el.nextElementSibling));
  await field.fill('https://example.org');
  await pg.keyboard.press('ArrowLeft');
  assert.equal(await field.evaluate(el => document.activeElement === el && el.selectionStart === el.value.length - 1), true);
  await pg.keyboard.press('Tab');
  assert.equal(await pg.evaluate(() => document.activeElement.id), 'bf-text');
  await pg.keyboard.press('Shift+Tab');
  assert.equal(await pg.evaluate(() => document.activeElement.id), 'bf-url');
  await pg.setViewportSize({ width: 320, height: 568 });
  await settle(pg);
  assert.ok((await field.boundingBox()).width >= 240, 'the form has the full narrow pane');
  assert.equal(await pg.locator('.builder-insert-btn:visible, .builder-form-submit:visible').count(), 1);
  assert.equal(await field.getAttribute('aria-invalid'), null);
  assert.equal(await field.getAttribute('aria-errormessage'), null);
  assert.equal(await note.count(), 0);
  await pg.close();
});

// 63. #1506 — a dialog Save that REFUSES was a total no-op: an ENABLED button, pressed, writing
// nothing, saying nothing, changing nothing on screen. Driven, because the finding IS what a press
// does: the validity cores are already tested and prove nothing about whether pressing Save tells
// anyone it refused. The census matters as much as the case: the family is the dialogs whose commit
// stays ENABLED, and the two that DISABLE theirs instead are a different, visible pattern.
test('#1506 an enabled Save that refuses says why, and a valid one still saves', { skip: skip() }, async () => {
  const pg = await fresh();
  const setup = () => pg.evaluate(() => {
    const n = mkNode('Dentist'); n.type = 'ul';
    root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null); markDirty(); render();
    return n.id;
  });
  const commit = () => pg.evaluate(async () => {
    const btn = [...document.querySelectorAll('#io-card button')]
      .filter(x => !/cancel|close/i.test(x.textContent || '') && !x.className.includes('io-x')).pop();
    const live = document.getElementById('a11y-live'); if (live) live.textContent = '';
    const out = { label: (btn?.textContent || '').trim(), disabled: !!btn?.disabled };
    btn?.click();
    await new Promise(r => setTimeout(r, 150));            // announce() lands on the next frame
    const ae = document.activeElement;
    return { ...out,
      said: (document.getElementById('a11y-live')?.textContent || '').trim(),
      focusName: ae?.getAttribute?.('aria-label') || ae?.tagName,
      focusInvalid: ae?.getAttribute?.('aria-invalid'),
      explanation: document.getElementById(ae?.getAttribute('aria-errormessage'))?.innerText,
      // #io-card is never removed, only emptied: openness is the backdrop's `on` class
      stillOpen: document.getElementById('io-back')?.classList.contains('on') === true,
      props: JSON.stringify((nodeById(pointEdit.id) || root.children[0]).props || []),
    };
  });
  const open = (fn, id) => pg.evaluate(([f, i]) => { window[f](i); }, [fn, id]);
  const type = (sel, v) => pg.evaluate(([s, val]) => {
    const d = document.querySelector(s); d.value = val; d.dispatchEvent(new Event('input', { bubbles: true }));
  }, [sel, v]);
  const close = () => pg.evaluate(() => { try { closeIo(); } catch (_) {} });

  const id = await setup();

  // ── the reported case: an impossible date the parser rejects
  await open('openDueDateDialog', id); await settle(pg);
  await type('[aria-label="Due date"]', '2026-02-30');
  const due = await commit();
  assert.equal(due.disabled, false, 'precondition: the button really is enabled, so pressing it is an action');
  assert.ok(due.said, 'an enabled Save that writes nothing must not do it in silence');
  assert.match(due.said, /^Not saved\./, 'and it leads with the outcome, not the diagnosis');
  assert.match(due.said, /Due date/, 'naming which of the three fields refused');
  assert.match(due.said, /YYYY-MM-DD/, 'and the same repair the typed door already offers');
  assert.equal(due.explanation, due.said);
  assert.equal(due.focusName, 'Due date', 'focus lands on the offending field');
  assert.equal(due.focusInvalid, 'true', 'and that field announces as invalid on arrival');
  assert.equal(due.props, '[]', 'nothing was written');
  assert.equal(due.stillOpen, true, 'and the dialog stays open to be fixed');
  await close();

  // ── the sibling field, which must name ITSELF and not borrow the date wording
  await open('openDueDateDialog', id); await settle(pg);
  await type('[aria-label="Repeat schedule"]', 'every weekday');
  const rep = await commit();
  assert.match(rep.said, /^Not saved\./, 'the repeat refusal is announced too');
  assert.match(rep.said, /repeat phrase/, 'in its own words, not the date field\'s');
  assert.equal(rep.focusName, 'Repeat schedule', 'and focus lands on the field that refused');
  assert.equal(rep.focusInvalid, 'true');
  assert.notEqual(rep.said, due.said, 'two different refusals must not read identically');
  // and the mark clears the moment the mistake does, or the next focus landing announces a lie
  await type('[aria-label="Repeat schedule"]', 'every week');
  const cleared = await pg.evaluate(() =>
    document.querySelector('[aria-label="Repeat schedule"]').getAttribute('aria-invalid'));
  assert.equal(await pg.locator('#io-card .io-refusal').count(), 0);
  assert.equal(cleared, null, 'a fixed field stops claiming to be invalid');
  await close();

  // ── the sibling DIALOG: the issue said treat the family, and this one shared the silence
  await open('openPropsDialog', id); await settle(pg);
  await pg.evaluate(() => {
    const k = document.querySelectorAll('#io-card .key-in'), v = document.querySelectorAll('#io-card .val-in');
    k[0].value = 'due'; k[0].dispatchEvent(new Event('input', { bubbles: true }));
    v[0].value = '2026-02-30'; v[0].dispatchEvent(new Event('input', { bubbles: true }));
  });
  const props = await commit();
  assert.equal(props.explanation, props.said);
  assert.match(props.said, /^Not saved\./, 'the Properties dialog refused in silence too');
  assert.match(props.said, /due/, 'and names WHICH property, since this dialog can hold several dates');
  assert.equal(props.focusInvalid, 'true', 'the offending value field announces as invalid');
  await close();

  // ── THE CONTROL. A valid Save must still save, and must say nothing about refusing.
  await open('openDueDateDialog', id); await settle(pg);
  await type('[aria-label="Due date"]', '2026-09-01');
  await type('[aria-label="Repeat schedule"]', '');
  const ok = await commit();
  assert.doesNotMatch(ok.said || '', /Not saved/, 'a Save that works is never told it refused');
  assert.equal(ok.stillOpen, false, 'and the dialog closes');
  const written = await pg.evaluate(() =>
    (root.children[0].props || []).map(p => p.key + '=' + p.val).join(','));
  assert.match(written, /due=2026-09-01/, 'and the date is actually written');
  await pg.close();
});

// 64. #1507 — deleting a pill's shorthand in edit mode prunes its sidecar record; undo then restored
// the TEXT, bringing the [[type:key]] token back with nothing behind it. The result was a
// "(missing data)" pill that in-row editing could not repair and that SURVIVED SAVE. Driven, because
// the defect spans three real moments no source pin joins: a keystroke edit, a prune on exit, and an
// undo. The cores are pure and were already right; what was wrong is what the sequence produced.
test('#1507 undo brings back a deleted pill whole, and redo takes it away again', { skip: skip() }, async () => {
  // Every sidecar a [[type:key]] token can name. The report named math; driving the family found
  // seven more, which is expected once the cause is "prune only ever deletes" rather than anything
  // math-specific -- and is exactly why the fix is at the prune and not at one pill type.
  const CASES = [
    ['{= 2+2}', 'math'], ['{2d6}', 'dice'], ['{a | b}', 'grammar'], ['{x := 1d6}', 'vars'],
    ['{query: is:todo}', 'query'], ['{seq s: a | b}', 'seq'], ['{3 to 9}', 'est'],
    ['{markov: a→b, b→c}', 'markov'],
  ];
  // node.text holds the UNFOLDED buffer while a row is in edit mode, so every read below waits for
  // the edit session to actually end rather than sampling at a fixed delay. Measured: at 250ms the
  // grammar case was still unfolded and read as "Quote {a | b}" while its record already existed.
  // LEAVE the edit session, rather than "press Escape once". Typing a body can leave an inline menu
  // open -- `{query: is:` opens the search completions -- and the first Escape is then spent closing
  // that, so the row is still editing and node.text is still the unfolded buffer. Bounded, and a row
  // that will not commit fails the assertion that follows rather than hanging.
  const commitEdit = async (pg) => {
    for (let i = 0; i < 4; i++) {
      if (!await pg.evaluate(() => !!document.querySelector('.node-content[data-editing]'))) break;
      await pg.keyboard.press('Escape');
      await settle(pg);
    }
    await settle(pg);
  };
  for (const [shorthand, sidecar] of CASES) {
    const pg = await fresh();
    // the shared helper, which enters a REAL edit session (enterEdit) rather than just focusing the
    // element. Without that the row never carries data-editing, so Escape commits nothing and every
    // read below sees the unfolded buffer instead of the folded text.
    await blankWithCaret(pg);
    await pg.keyboard.type('Quote ' + shorthand);
    await commitEdit(pg);
    const made = await pg.evaluate(sc => ({
      text: root.children[0].text, n: (root.children[0][sc] || []).length,
    }), sidecar);
    assert.equal(made.n, 1, `precondition: {${shorthand}} promoted to a live ${sidecar} record`);
    assert.match(made.text, /\[\[/, `precondition: and left a token in the text (got ${JSON.stringify(made.text)})`);

    // delete the shorthand the way a person does: click in, End, backspace it away
    await pg.evaluate(() => { const c = document.querySelectorAll('.node-content')[0]; c.focus(); c.click(); });
    await settle(pg);
    await pg.keyboard.press('End');
    for (let i = 0; i < shorthand.length; i++) await pg.keyboard.press('Backspace');
    await commitEdit(pg);
    const gone = await pg.evaluate(sc => ({
      text: root.children[0].text, n: (root.children[0][sc] || []).length,
    }), sidecar);
    assert.equal(gone.text, 'Quote ', `${sidecar}: precondition -- the shorthand is really deleted`);
    assert.equal(gone.n, 0, `${sidecar}: and the prune really dropped the record`);

    await pg.keyboard.press('Control+z');
    await settle(pg);
    await commitEdit(pg);                         // undo focuses back into an edit session
    const undone = await pg.evaluate(sc => ({
      text: root.children[0].text, n: (root.children[0][sc] || []).length,
      bad: document.querySelectorAll('.math-bad,.gr-bad,.var-bad,.dice-bad,.est-bad,.seq-bad,.query-bad,.mk-bad').length,
      md: toMarkdown(root),
    }), sidecar);
    assert.match(undone.text, /\[\[/, `${sidecar}: undo brings the token back`);
    assert.equal(undone.n, 1, `${sidecar}: and the record with it, or the token names nothing`);
    assert.equal(undone.bad, 0, `${sidecar}: so no "(missing data)" pill`);
    // it SURVIVED SAVE before: the export dropped the pill while node.text kept the orphan
    assert.match(undone.md, /Quote /, `${sidecar}: precondition -- the export still has the point`);

    // REDO must take it away again, or the fix trades one asymmetry for another
    await pg.keyboard.press('Control+Shift+z');
    await commitEdit(pg);
    const redone = await pg.evaluate(sc => ({
      text: root.children[0].text, n: (root.children[0][sc] || []).length,
    }), sidecar);
    assert.equal(redone.text, 'Quote ', `${sidecar}: redo removes the shorthand again`);
    assert.equal(redone.n, 0, `${sidecar}: and the record goes with the token, not back to orphaned`);
    await pg.close();
  }
});

// #1702 — typing after an undo must end the redo branch. undo() flushed the live edit before popping;
// redo() did not, so the new typing was never recorded, redoStack was never cleared, and Ctrl+Shift+Z
// laid the old future over it: " three" vanished and no history step held it.
test('#1702 redo after fresh typing keeps that typing and redoes nothing', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('one'), mkNode('other')]; buildIndex(root);
    undoStack.length = 0; redoStack.length = 0; markDirty(); render();
  });
  await settle(pg);
  const row = i => pg.locator('.node-content').nth(i);
  const text = () => pg.evaluate(() => root.children[0].text);
  await row(0).click(); await pg.keyboard.press('End'); await pg.keyboard.type(' two');
  await row(1).click(); await settle(pg);
  assert.equal(await text(), 'one two', 'precondition: the first edit committed');
  await pg.keyboard.press('Control+z'); await settle(pg);
  assert.equal(await text(), 'one', 'precondition: undo took it back');
  await row(0).click(); await pg.keyboard.press('End'); await pg.keyboard.type(' three');
  await settle(pg);
  await pg.keyboard.press('Control+Shift+z'); await settle(pg);
  const live = await pg.evaluate(() => ({
    model: root.children[0].text, dom: document.querySelectorAll('.node-content')[0].textContent,
    redo: redoStack.length,
  }));
  assert.equal(live.model, 'one three', 'redo must not lay the old future over the new typing');
  assert.equal(live.dom, 'one three', 'and the row must show it');
  assert.equal(live.redo, 0, 'the new typing ended the redo branch');
  await pg.keyboard.press('Control+z'); await settle(pg);
  assert.equal(await text(), 'one', 'and the typing is one undo step, so it is recoverable');
  await pg.close();
});

// 65. #1508 — the Agenda Month grid's keyboard. A <button> fires `click` on Enter/Space and NEVER
// `mousedown`, so "Show N more points for this day" was a focusable, labelled button that no key
// could operate: the #1021 shape exactly, and precisely what a source pin cannot catch, since the
// handler was present and simply unreachable. Driven for that reason, and because the day cell's
// Enter did not merely no-op -- it DROPPED FOCUS TO <body>.
test('#1508 the day’s expand button and the day cell both answer the keyboard', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    // enough points on one day that the cell overflows and renders the "+N more" control
    const today = formatEpochDays(dueDateToday());
    root.children = [];
    for (let i = 0; i < 15; i++) {
      const n = mkNode('#TODO Task ' + i); n.type = 'todo';
      root.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, root);
      setDateProp(n, 'due', today);
      n.checked = todoDoneFromText(n.text);
    }
    buildIndex(root, null); markDirty(); render();
    agendaView = 'month'; openAgenda();
  });
  await settle(pg);

  // `button.agd-more`, not `.agd-more`: a SIDE-MONTH day renders the same class as an inert <div>
  // (fillAgendaDay: createElement(expandable ? 'button' : 'div'), and the side months pass
  // expandable:false). When today also falls inside a side month's trailing or leading week -- the
  // first and last days of a month -- both cells overflow, and a bare `.agd-more` read whichever
  // came first in DOM order, so this test failed on those dates and only those. Keep the tag on it.
  const more = await pg.evaluate(() => {
    const el = document.querySelector('button.agd-more');
    return el ? { tag: el.tagName, label: el.getAttribute('aria-label') } : null;
  });
  assert.ok(more, 'precondition: the overflowing day renders its "+N more" control');
  assert.equal(more.tag, 'BUTTON', 'precondition: it is a real button, so it is focusable and Enter-able');
  assert.match(more.label, /more point/, 'precondition: and it is labelled for assistive tech');

  const press = async (key) => {
    await pg.evaluate(() => document.querySelector('button.agd-more')?.focus());
    const ok = await pg.evaluate(() => document.activeElement === document.querySelector('button.agd-more'));
    assert.equal(ok, true, 'precondition: the control takes focus');
    await pg.keyboard.press(key);
    await settle(pg);
    return pg.evaluate(() => ({
      expanded: document.querySelectorAll('.agd-expanded').length,
      label: document.querySelector('button.agd-more')?.getAttribute('aria-label') || null,
    }));
  };
  // Enter expands the day; the control becomes its collapse twin, and Space works there too
  const afterEnter = await press('Enter');
  assert.equal(afterEnter.expanded, 1, 'Enter on the expand button must expand the day');
  assert.match(afterEnter.label || '', /Collapse/, 'and the control becomes its collapse twin');
  const afterSpace = await press('Space');
  assert.equal(afterSpace.expanded, 0, 'Space on the collapse twin must collapse it: both keys, both twins');

  // and the MOUSE path is untouched, which is the half that always worked
  await pg.evaluate(() => document.querySelector('button.agd-more')
    ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  await settle(pg);
  assert.equal(await pg.evaluate(() => document.querySelectorAll('.agd-expanded').length), 1,
    'mousedown still expands, so the keyboard was added beside it and not instead of it');

  // ── the day CELL. Enter used to leave focus on <body>, which is the #1464 class.
  await pg.evaluate(() => {
    _agExpandedDay = null; renderAgenda();
  });
  await settle(pg);
  const cellInfo = await pg.evaluate(() => {
    const want = calDayLabel(dueDateToday()).split(',')[1].trim().split(' ')[0];   // the current month
    const cells = [...document.querySelectorAll('.agc-cell:not(.oom)')]
      .filter(x => (x.getAttribute('aria-label') || '').includes(want));
    const c = cells.find(x => !x.classList.contains('today')) || cells[0];
    if (!c) return null;
    window.__cell = c; c.setAttribute('tabindex', '0'); c.focus();
    const live = document.getElementById('a11y-live'); if (live) live.textContent = '';
    return { label: c.getAttribute('aria-label'), role: c.getAttribute('role'), focused: document.activeElement === c };
  });
  assert.ok(cellInfo, 'precondition: the current month renders day cells');
  assert.equal(cellInfo.role, 'gridcell', 'precondition: it is the same widget shape the Schedule picker uses');
  assert.equal(cellInfo.focused, true, 'precondition: and it takes focus');

  await pg.keyboard.press('Enter');
  await settle(pg);
  const acted = await pg.evaluate(() => ({
    ae: String(document.activeElement.className || document.activeElement.tagName),
    live: (document.getElementById('a11y-live')?.textContent || '').trim(),
  }));
  assert.doesNotMatch(acted.ae, /^v-guided$|^BODY$/,
    'Enter on a day cell must not leave the keyboard on <body> with nowhere to go');
  assert.match(acted.ae, /cap-input/, 'it lands in the capture strip, where the point gets typed');
  assert.match(acted.live, /schedule/i, 'and says what it opened, for a reader who cannot see it');
  await pg.close();
});

test('a base calendar day shows its hidden rows and folds them again, by key and pointer, without editing the document', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const query of [false, true]) {
    await pg.evaluate(query => {
      const today = dueDateToday(), iso = formatEpochDays(today);
      const n = mkNode(query ? '' : ['| Task | Due | N |', '| --- | --- | --- |', ...[1, 2, 3, 4, 5].map(i => `| Row ${i} | ${iso} | |`), '#+TBLFM: $3=1+1'].join('\n'));
      n.type = 'base'; n.view = { kind: 'calendar', dateBy: 1 };
      const tasks = query ? [1, 2, 3, 4, 5].map(i => { const t = mkNode('#TODO Row ' + i); t.type = 'todo'; setDateProp(t, 'due', iso); return t; }) : [];
      if (query) n.qbase = { expr: 'is:todo', cols: [{ name: 'Title', field: 'title' }, { name: 'Due', field: 'due' }] };
      root.children = [n, ...tasks]; buildIndex(root); markDirty(); render();
      window.__day = calDayLabel(today);
    }, query);
    await settle(pg);
    const kind = query ? 'query base' : 'authored base';
    const doc = () => pg.evaluate(() => [toOpml(root), _varsVer, undoStack.length]);
    const state = () => pg.evaluate(() => {
      const all = document.querySelectorAll('.cv-more'), b = all[0], cell = b.closest('.cv-cell');
      return { doors: all.length, tag: b.tagName, text: b.textContent, open: b.getAttribute('aria-expanded'), chips: cell.querySelectorAll('.cv-chip').length,
        named: b.getAttribute('aria-label').replace(window.__day, 'DAY'), focus: document.activeElement === b };
    });
    const shut = { doors: 1, tag: 'BUTTON', text: '+2 more', open: 'false', chips: 3, named: 'Show 2 more rows for DAY' };
    const opened = { doors: 1, tag: 'BUTTON', text: 'Show less', open: 'true', chips: 5, named: 'Show less for DAY' };
    const before = await doc();
    assert.deepEqual(await state(), { ...shut, focus: false }, `${kind}: starts folded`);
    await pg.locator('.cv-more').click(); await settle(pg);
    assert.deepEqual(await state(), { ...opened, focus: false }, `${kind}: a click opens it and leaves focus where it was`);
    await pg.locator('.cv-more').click(); await settle(pg);
    assert.deepEqual(await state(), { ...shut, focus: false }, `${kind}: a second click folds it`);
    await pg.focus('.cv-more');
    await pg.keyboard.press('Enter'); await settle(pg);
    assert.deepEqual(await state(), { ...opened, focus: true }, `${kind}: Enter opens it and focus stays on it`);
    if (query) assert.equal(await pg.evaluate(() => document.querySelectorAll('.cv-chip .node-link[tabindex="0"]').length), 5, 'every shown row is a Tab stop');
    await pg.keyboard.press('Space'); await settle(pg);
    assert.deepEqual(await state(), { ...shut, focus: true }, `${kind}: Space folds it`);
    assert.deepEqual(await doc(), before, `${kind}: no text, generation or undo step changed`);
    await pg.keyboard.press('Enter'); await settle(pg);
    await pg.evaluate(() => render()); await settle(pg);
    assert.equal((await state()).open, 'true', `${kind}: an open day survives a repaint`);
    for (const nav of ['1', '0']) { await pg.locator(`.cv-btn[data-nav="${nav}"]`).click(); await settle(pg); }
    assert.equal((await state()).open, 'false', `${kind}: changing the month folds it`);
    assert.deepEqual(await doc(), before, `${kind}: navigation also leaves the document alone`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1894: weekday names come from the document's <_calendar> head, so the Week header shows them as text.
test('related commands stay distinguishable with bundled icons or plain glyphs', { skip: skip() }, async () => {
  const pg = await fresh();
  const pairs = await pg.evaluate(() => {
    const file = id => document.querySelector('#btn-export-' + id + ' .cmd-icon').dataset;
    const insert = id => {
      const command = INSERT_CMDS.find(c => c.id === id);
      return { fa: command.fa, fb: command.icon };
    };
    const node = root.children[0];
    const action = label => bulletPointActions(node).find(a => a.label === label).icon;
    const markdown = action('Export to Markdown'), exclude = action('Exclude from export');
    node.noexport = true;
    const include = action('Include in export');
    return [[file('md'), file('share')], [markdown, exclude], [exclude, include], [insert('rollpick'), insert('grammar')]]
      .map(pair => pair.map(({ fa, fb }) => [fa, fb]));
  });
  assert.equal(pairs.length, 4);
  for (const [left, right] of pairs) {
    assert.ok([...left, ...right].every(Boolean));
    assert.notEqual(left[0], right[0]);
    assert.notEqual(left[1], right[1]);
  }
  assert.deepEqual(pageErrors, []);
});

test('phone agenda fits every navigation button and all seven month columns', { skip: skip() }, async () => {
  const pg = await touchPage();
  for (const width of [320, 390]) {
    await pg.setViewportSize({ width, height: 740 });
    for (const view of ['week', 'month']) {
      await pg.evaluate(view => {
        const task = mkNode('Return train tickets');
        setDateProp(task, 'due', formatEpochDays(dueDateToday()));
        root.children = [task]; buildIndex(root, null); markDirty(); render();
        agendaView = view; openAgenda();
      }, view);
      await settle(pg);
      const got = await pg.evaluate(() => {
        const buttons = [...document.querySelectorAll('#agenda-strip .agc-head [role="button"]')];
        const hit = e => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.left >= 0 && r.right <= innerWidth &&
            e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        };
        const cells = [...document.querySelectorAll('.agc-month-cur .agc-cell')].slice(0, 7);
        return [buttons.filter(hit).length, cells.filter(hit).length];
      });
      assert.deepEqual(got, [5, view === 'week' ? 0 : 7], width + 'px ' + view);
      await pg.locator('.agc-today').tap({ timeout: 3000 });
      await pg.evaluate(() => closeAgenda());
    }
  }
  assert.deepEqual(pageErrors, []);
});

test('#1894 a calendar weekday name renders as text in the agenda Week header, never as markup', { skip: skip() }, async () => {
  const pg = await fresh();
  const got = await pg.evaluate(() => {
    const today = dueDateToday();
    root.calendar = normalizeCalendar({ months: [{ name: 'Only', days: 400 }], epochDay: today, week: { length: 7, days: ['<b', '<i', '<u', '<s', '<q', '<p', '<a'] } });
    buildIndex(root, null); markDirty(); render();
    agendaView = 'week'; openAgenda();
    const grid = document.querySelector('#agenda-strip');
    return { dows: [...grid.querySelectorAll('.agw-dow')].map(e => e.textContent).sort(),
      stray: grid.querySelectorAll('.agw-colhead b, .agw-colhead i, .agw-colhead u, .agw-colhead s, .agw-colhead q, .agw-colhead p, .agw-colhead a').length };
  });
  assert.deepEqual(got, { dows: ['<a', '<b', '<i', '<p', '<q', '<s', '<u'], stray: 0 });
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// A phone has no Esc and its collapsed search box hides the ✕, so an empty result carries its own way
// out. Real taps, with the box focused, with it collapsed, and inside a zoom that hides the match.
test('touch empty search offers one tap to clear, before New point', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    const mk = (t, kids = []) => { const n = mkNode(t); n.type = 'ul'; n.children = kids; return n; };
    root.children = [mk('Garden', [mk('Order seeds')]), mk('Admin', [mk('Invoice filed')])];
    buildIndex(root, null); markDirty(); render();
  });
  for (const { q, zoom, collapsed } of [
    { q: 'zzzz', zoom: false, collapsed: false },
    { q: 'zzzz', zoom: false, collapsed: true },
    { q: 'seeds', zoom: true, collapsed: true },
  ]) {
    const at = JSON.stringify({ q, zoom, collapsed });
    await pg.evaluate(z => { zoomRoot.to(z ? root.children[1].id : null); render(); }, zoom);
    await settle(pg);
    await pg.locator('#search-box').tap();
    await pg.keyboard.type(q);
    await waitFn(pg, want => searchQuery === want, q);
    if (collapsed) await pg.evaluate(() => document.getElementById('search-box').blur());
    await settle(pg);
    const shown = await pg.evaluate(() => {
      const box = s => document.querySelector(s)?.getBoundingClientRect();
      const e = document.getElementById('search-empty');
      const clear = box('.se-clear'), out = box('.se-zoomout'), ghost = box('.ghost-row');
      return { hidden: e.hidden, text: e.textContent, height: clear?.height, bottom: clear?.bottom,
        left: clear?.left, right: clear?.right, ghostTop: ghost?.top, ghostHeight: ghost?.height,
        cross: getComputedStyle(document.getElementById('search-clear')).display !== 'none',
        showAll: !!out, apart: !out || out.right <= clear?.left || out.bottom <= clear?.top };
    });
    const saw = at + ' ' + JSON.stringify(shown);
    assert.equal(shown.hidden, false, saw);
    assert.doesNotMatch(shown.text, /\bEsc\b/, 'names no key a phone lacks: ' + saw);
    assert.ok(shown.height >= 36 && shown.left >= 0 && shown.right <= 390, 'a real tap target on screen: ' + saw);
    assert.ok(shown.ghostHeight > 0 && shown.bottom <= shown.ghostTop, 'above New point: ' + saw);
    assert.equal(shown.cross, !collapsed, 'precondition: the collapsed box hides its own ✕: ' + saw);
    assert.equal(shown.showAll, zoom, 'Show all stays, only when the zoom hides a match: ' + saw);
    assert.ok(shown.apart, 'the two buttons do not overlap: ' + saw);
    await pg.locator('.se-clear').tap({ timeout: 3000 });
    await settle(pg);
    const after = await pg.evaluate(() => ({
      query: searchQuery, box: document.getElementById('search-box').value,
      searching: document.activeElement === document.getElementById('search-box'),
      editing: !!document.querySelector('[data-editing]'), zoomed: zoomRoot.id != null,
      rows: document.querySelectorAll('.node-content[data-id]').length > 0,
      button: !!document.querySelector('.se-clear'),
    }));
    assert.deepEqual(after, { query: '', box: '', searching: false, editing: false, zoomed: zoom, rows: true, button: false }, at);
  }
  assert.deepEqual(pageErrors, []);
});

// 66. #1509 — a search while ZOOMED counted only inside the zoom and said nothing about it. The
// announcement and the empty state both did it. Driven, because the defect is the gap between a
// number and what the reader thinks it covers: the counter was correct for its own scope, so no
// pure test of it could fail, and only a real zoom + a real search produces the misleading pair.
test('#1509 a zoomed search says what the zoom is hiding, and offers the way out', { skip: skip() }, async () => {
  const pg = await fresh();
  const ids = await pg.evaluate(() => {
    const mk = (t, kids = []) => { const n = mkNode(t); n.type = 'ul'; n.children = kids; return n; };
    root.children = [
      mk('Study A', [mk('Participant P4 said propagation is the click')]),
      mk('Admin', [mk('Invoice filed')]),
    ];
    const attach = (n, p) => { nodeMap.set(n.id, n); parentMap.set(n.id, p); (n.children || []).forEach(k => attach(k, n)); };
    root.children.forEach(n => attach(n, root));
    buildIndex(root, null); markDirty(); render();
    return { admin: root.children[1].id };
  });
  const search = (q, zoom) => pg.evaluate(async ([qq, z]) => {
    zoomRoot.to(z); render();
    const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    applySearch(qq);
    await new Promise(r => setTimeout(r, 150));
    const e = document.getElementById('search-empty');
    const btn = e?.querySelector('.se-zoomout');
    return {
      live: (document.getElementById('a11y-live')?.textContent || '').trim(),
      rows: document.querySelectorAll('.node-content').length,
      emptyShown: e ? !e.hidden : false,
      emptyText: e && !e.hidden ? (e.firstChild?.textContent || '').trim() : null,
      btnLabel: btn?.getAttribute('aria-label') ?? null,
    };
  }, [q, zoom]);

  // UNZOOMED: the control. This is what the count has always meant, and must keep meaning.
  const open = await search('propagation', null);
  assert.equal(open.live, '1 matching point', 'unzoomed, the plain count is unchanged');
  assert.equal(open.emptyShown, false);

  // ZOOMED, zero here: the reported case. "0 matching points" while the document held one.
  const zeroHere = await search('propagation', ids.admin);
  assert.equal(zeroHere.rows, 0, 'precondition: the zoom really does hide the match');
  assert.match(zeroHere.live, /^0 matching points here · 1 in this document$/,
    'the count must not report 0 as if it meant the document');
  assert.equal(zeroHere.emptyShown, true, 'and the banner still shows');
  assert.match(zeroHere.emptyText, /Nothing in this zoom matches/, 'naming the zoom, not the document');
  assert.match(zeroHere.emptyText, /1 match is elsewhere in this document/, 'and what it is hiding');
  assert.ok(zeroHere.btnLabel, 'with a door out, not just a number');
  assert.match(zeroHere.btnLabel, /Zoom out and show all 1 matching point/);

  // ZOOMED, nonzero here: the half a reader would never suspect, because the number looks fine.
  const someHere = await search('i', ids.admin);
  assert.match(someHere.live, /^1 matching point here · 3 in this document$/,
    'a plausible-looking count is the more dangerous case and must qualify too');

  // ZOOMED with nothing elsewhere: the NEGATIVE. Qualifying here would be noise on every search.
  const onlyHere = await search('filed', ids.admin);
  assert.equal(onlyHere.live, '1 matching point', 'nothing elsewhere, so nothing to say about the zoom');

  // THE DOOR, driven with the KEYBOARD -- a mousedown-only control is the #1021 shape, and a
  // source pin proves the handler is present, never that it can be reached.
  await search('propagation', ids.admin);
  await pg.evaluate(() => {
    document.querySelector('.se-zoomout')?.focus();
    const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
  });
  const focused = await pg.evaluate(() => document.activeElement?.className || '');
  assert.match(focused, /se-zoomout/, 'the door takes focus, or no key can reach it');
  await pg.keyboard.press('Enter');
  await settle(pg);
  const after = await pg.evaluate(() => ({
    zoomed: zoomRoot.id != null, q: searchQuery,
    rows: document.querySelectorAll('.node-content').length,
    live: (document.getElementById('a11y-live')?.textContent || '').trim(),
  }));
  assert.equal(after.zoomed, false, 'Enter on the door zooms out');
  assert.equal(after.q, 'propagation', 'and KEEPS the query, or it has undone the search as well');
  assert.ok(after.rows > 0, 'so the match the zoom was hiding is now on screen');
  assert.match(after.live, /Zoomed out/, 'and it says what it did (P4)');
  await pg.close();
});

test('File and Guide follow the keyboard without losing the bottom of the pane', { skip: skip() }, async () => {
  const pg = await touchPage();
  const viewport = (height, top, scale = 1) => pg.evaluate(([height, offsetTop, scale]) => {
    const vv = window.visualViewport, resize = height !== vv.height;
    for (const [key, value] of Object.entries({ height, offsetTop, scale })) {
      Object.defineProperty(vv, key, { configurable: true, value });
    }
    vv.dispatchEvent(new Event(resize ? 'resize' : 'scroll'));
  }, [height, top, scale]);
  for (const file of [true, false]) {
    const card = pg.locator(file ? '#file-menu' : '#io-card');
    await pg.evaluate(file => file ? openFileMenu() : openGuide('shortcuts'), file);
    await settle(pg);
    await card.locator('.guide-search').tap();
    const room = async () => card.evaluate(el => {
      const pane = el.querySelector('.guide-pane');
      pane.style.scrollBehavior = 'auto';
      pane.scrollTop = pane.scrollHeight;
      const bounds = el.getBoundingClientRect(), content = pane.getBoundingClientRect();
      const close = el.querySelector('.guide-close').getBoundingClientRect();
      return { top: bounds.top, bottom: bounds.bottom, close: close.top, height: content.height,
        end: content.bottom, remaining: pane.scrollHeight - pane.clientHeight - pane.scrollTop };
    });
    for (const top of [0, 68]) {
      await viewport(314, top);
      const r = await room();
      assert.ok(r.top >= top && r.close >= top && r.bottom <= top + 314 && r.end <= r.bottom + 1 &&
        r.height >= 60 && Math.abs(r.remaining) < 1, JSON.stringify({ file, top, r }));
    }
    const before = await room();
    await viewport(240, 90, 1.5);
    assert.deepEqual(await room(), before, 'a pinch is not a new keyboard');
    await pg.setViewportSize({ width: 844, height: 390 });
    await viewport(244, 36);
    await settle(pg);
    const landscape = await room();
    assert.ok(landscape.top >= 36 && landscape.bottom <= 280 && landscape.height >= 60, JSON.stringify(landscape));
    await card.locator('.guide-close').tap(); await settle(pg);
    assert.ok(await card.isHidden());
    await pg.setViewportSize({ width: 390, height: 844 });
    await viewport(314, 0);
    await pg.evaluate(file => file ? openFileMenu() : openGuide('shortcuts'), file);
    await settle(pg);
    assert.ok((await room()).bottom <= 314, 'reopening measures the current keyboard');
    await viewport(844, 0);
    assert.ok((await room()).height > before.height, 'closing the keyboard restores the pane');
    await card.locator('.guide-close').tap(); await settle(pg);
  }
  assert.deepEqual(pageErrors, []);
});

test('narrow menu and guide give the pane the full width and keep navigation usable', { skip: skip() }, async () => {
  const pg = await touchPage();
  const check = async selector => {
    const size = await pg.locator(selector).evaluate(el => ({
      width: el.clientWidth, body: el.parentElement.clientWidth, height: el.clientHeight,
      overflow: el.scrollWidth - el.clientWidth,
    }));
    assert.ok(size.width >= size.body - 2 && size.height > 100 && size.overflow <= 1, JSON.stringify(size));
  };
  await pg.evaluate(() => openFileMenu());
  for (const width of [390, 320, 600]) {
    await pg.setViewportSize({ width, height: 780 }); await settle(pg);
    await check('#fm-pane');
    assert.ok(await pg.locator('#fm-nav').evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  }
  await pg.locator('#fm-nav [data-cat="settings"]').click(); await settle(pg);
  assert.ok(await pg.locator('#fm-pane').evaluate(el => el.scrollTop > 0));
  await pg.locator('#fm-close').click(); await settle(pg);
  await pg.setViewportSize({ width: 390, height: 780 });
  await pg.evaluate(() => openGuide('shortcuts')); await settle(pg);
  await check('#io-card .guide-pane');
  const picker = pg.locator('.guide-topics');
  assert.equal(await picker.inputValue(), 'shortcuts');
  const topic = await picker.selectOption({ index: 1 });
  assert.equal(await pg.locator('#io-card .guide-nav-btn.active').getAttribute('data-id'), topic[0]);
  const search = pg.locator('#io-card .guide-search');
  await search.fill('zzzzznoresults');
  assert.ok(await picker.isHidden());
  await search.fill(''); await search.press('ArrowDown');
  assert.ok(await picker.evaluate(el => document.activeElement === el));
  await pg.setViewportSize({ width: 800, height: 780 }); await settle(pg);
  assert.ok(await picker.isHidden() && await pg.locator('#io-card .guide-nav').isVisible());
  assert.deepEqual(pageErrors, []);
});

// The five Shortcuts topics share one page, so its category and its title were the same word, and
// the first topic opened with that title scrolled out of view.
test('the guide never says a heading twice, opens at its title, and has a close button', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => openGuide('shortcuts'));
  await settle(pg);
  const seen = await pg.evaluate(() => {
    const card = document.getElementById('io-card'), norm = e => (e?.textContent || '').trim().toLowerCase();
    return [...card.querySelectorAll('.guide-nav-btn')].map(b => {
      b.click();
      const pane = card.querySelector('.guide-pane'), row = card.querySelector('.guide-nav-btn.active').getBoundingClientRect();
      const nav = card.querySelector('.guide-nav').getBoundingClientRect();
      return { id: b.dataset.id, label: norm(pane.querySelector('.guide-cat-badge')), title: norm(pane.querySelector('.guide-entry-title')),
        top: pane.scrollTop, rowShown: row.top >= nav.top && row.bottom <= nav.bottom };
    });
  });
  assert.ok(seen.length > 50, `precondition: every topic was opened (${seen.length})`);
  assert.deepEqual(seen.filter(s => !s.title || s.label === s.title).map(s => s.id), [], 'a topic repeats its category as its title');
  assert.deepEqual(seen.filter(s => !s.rowShown).map(s => s.id), [], 'the rail must show the topic being read');
  assert.equal(seen.find(s => s.id === 'shortcuts').top, 0, 'the first shortcuts topic opens at the page title');
  assert.ok(seen.find(s => s.id === 'shortcuts-insert').top > 0, 'control: a later one still jumps to its section');

  await pg.evaluate(() => openGuide('estimates'));
  await settle(pg);
  assert.ok(await pg.evaluate(() => document.querySelector('#io-card .guide-nav').scrollTop > 0), 'a deep link brings its row into view');
  await pg.locator('#io-card .guide-close').click();
  assert.equal(await pg.evaluate(() => document.getElementById('io-back').classList.contains('on')), false, 'the close button closes it');
  await pg.close();
});

// ── Every overlay in the app, opened and measured ────────────────────────────
// A look-and-feel sweep that names its surfaces by hand misses some: one audit opened a single guide
// topic and never opened a dozen dialogs. The list below is held to the source, so a new dialog or
// menu fails here until it has been opened. Each driver runs over the seeded document in seedOverlays.
const OVERLAY_DRIVERS = {
  openAddCardForm: 'openAddCardForm(deck.id)',
  openAddRowForm: 'openAddRowForm(list.id)',
  openAddToPackDialog: 'openAddToPackDialog(n.id)',
  openAliasDialog: 'openAliasDialog(n.id)',
  openAppearanceDialog: 'openAppearanceDialog()',
  openBulkRefileDialog: 'if (!pointSelection.has(n.id)) pointSelection.toggle(n.id); openBulkRefileDialog()',
  openBulkTagDialog: 'openBulkTagDialog([n])',
  openCalendarAuditConfirm: "openCalendarAuditConfirm(null, { changed: [{ title: 'Order seeds', key: 'due', val: '2026-12-22' }], broken: [] }, () => {})",
  openCalendarDialog: 'openCalendarDialog()',
  openCaptureDialog: 'openCaptureDialog()',
  openCheckDialog: 'openCheckDialog(n.id)',
  openCitePicker: 'openCitePicker(n.id, { offset: 0 })',
  openColFmtDialog: 'openColFmtDialog(b, 5)',
  openConfirmDialog: "openConfirmDialog({ title: 'Delete this point?', message: 'Undo brings it back.', confirmLabel: 'Delete' })",
  openDataPackManager: 'openDataPackManager()',
  openDateSeriesDialog: 'openDateSeriesDialog(n.id)',
  openDeckDialog: "openDeckDialog({ title: 'Insert a deck', onResult() {} })",
  openDiceDialog: "openDiceDialog({ title: 'Roll dice', expr: '2d6', onResult() {} })",
  openDistributionPanel: "const r = makeDiceRoll('2d6'); n.dice = [r]; openDistributionPanel(n, 'dice', r.key)",
  openDueDateDialog: 'openDueDateDialog(n.id)',
  openDupDocIdDialog: "openDupDocIdDialog(['a.opml', 'b.opml'])",
  openEstimateDialog: "openEstimateDialog({ title: 'Insert an estimate', expr: '5 to 10', onResult() {} })",
  openFileMenu: 'openFileMenu()',
  openFormulaDialog: "openFormulaDialog(b, '$6', 'Column', { r: 1, c: 5 })",
  openGrammarDialog: "openGrammarDialog({ title: 'Insert a grammar', onResult() {} })",
  openImportDialog: 'openImportDialog()',
  openInsertDialog: "openInsertDialog({ title: 'Insert a link', fields: [{ key: 'u', label: 'Address' }], onSubmit() {} })",
  openMarkovDialog: "openMarkovDialog({ title: 'Markov chain', onResult() {} })",
  openMathDialog: "openMathDialog({ title: 'Insert a calculation', submitLabel: 'Insert', expr: '2+3', onResult() {} })",
  openNoteEditor: 'openNoteEditor(n.id)',
  openOracleDialog: 'openOracleDialog({ onResult() {} })',
  openPillAudit: "const m = { key: 'aud', expr: 'sum(cost)' }; list.math = [m]; openPillAudit(list, 'aud')",
  openPropsDialog: 'openPropsDialog(n.id)',
  openQBaseDialog: "openQBaseDialog({ title: 'New query base', submitLabel: 'Create', onResult() {} })",
  openQueryDialog: "openQueryDialog({ title: 'Insert a query', onResult() {} })",
  openReconcileDialog: "openReconcileDialog('campaign.opml', false)",
  openRefileDialog: 'openRefileDialog(n.id)',
  openRollPalette: 'openRollPalette()',
  openSaveTemplateDialog: 'openSaveTemplateDialog(n.id)',
  openSeedDialog: 'openSeedDialog()',
  openSeqDialog: "openSeqDialog({ title: 'Insert a sequence', onResult() {} })",
  openSizePicker: 'openSizePicker(el, 0, () => {})',
  openStarterGallery: 'openStarterGallery()',
  openTagBrowser: 'openTagBrowser()',
  openTemplatePicker: 'openTemplatePicker(n.id)',
  openUnitsDialog: 'openUnitsDialog()',
  openVarBaseDialog: 'openVarBaseDialog(b)',
  openVarDialog: "openVarDialog({ title: 'Insert a variable', name: 'gold', expr: '10*2', onResult() {} })",
  openVarPanel: 'openVarPanel()',
  openWorkspaceSwitcher: "const was = docLocation.directory; docLocation.resume({ name: 'Campaign', async *entries() { yield ['a.opml', { kind: 'file', name: 'a.opml' }]; }, async *values() { yield { kind: 'file', name: 'a.opml' }; }, async *keys() { yield 'a.opml'; } }); openWorkspaceSwitcher().finally(() => { docLocation.resume(was); })",
  showAdvanceMenu: 'showAdvanceMenu(el)',
  showBaseColumnsMenu: 'showBaseColumnsMenu(b, el)',
  showBaseRowsMenu: 'showBaseRowsMenu(b, el)',
  showBaseSettingsMenu: 'showBaseSettingsMenu(b, el)',
  showBlPanel: 'showBlPanel(n.id)',
  showBrokenLinksReport: 'showBrokenLinksReport()',
  showBuilderForm: "document.getElementById('btn-builder').click(); showBuilderForm({ id: 'link', label: 'Link', desc: 'A web link' }, document.querySelector('#io-card .builder-pane'))",
  showBulletPopup: 'showBulletPopup(n.id, el)',
  showCardMenu: "showCardMenu(b, 1, 1, el)",
  showCellEditorPop: "showCellEditorPop(b, document.querySelector('.md-table-host [data-r=\"1\"][data-c=\"2\"], .md-table-host [data-c=\"2\"][data-r]'))",
  showColPanel: 'showColPanel(b, 0, el)',
  showFnPanel: 'showFnPanel(cited.id)',
  showFootnotesReport: 'showFootnotesReport()',
  showGalleryCardMenu: 'showGalleryCardMenu(b, 1, el)',
  showNestedDialog: "document.getElementById('btn-builder').click(); [...document.querySelectorAll('#io-card .builder-item')].find(i => i.querySelector('.cmd-label')?.textContent === 'Math').click()",
  showQColPanel: 'showQColPanel(q, 0, el)',
  showQRowPanel: 'showQRowPanel(q, n.id, el)',
  showRowPanel: 'showRowPanel(b, 1, el)',
  showSelTypeMenu: 'if (!pointSelection.has(n.id)) pointSelection.toggle(n.id); showSelTypeMenu(el)',
  showTodoPicker: 'showTodoPicker(n.id, el)',
};
const OVERLAY_HOSTS = '#file-menu,#io-card,#mt-colpanel,#mt-cellpop,#bpop,#slash-menu,#roll-palette,#var-panel,#fn-panel,#bl-panel,#capture-strip,.node-note';
const seedOverlays = pg => pg.evaluate(() => {
  const mk = (text, type = 'ul', kids = [], x = {}) => Object.assign(mkNode(text), { type, children: kids }, x);
  const cost = v => ({ props: [{ key: 'cost', val: String(v) }] });
  const table = ['| Task | Status | Due | Qty | Unit | Cost |', '| --- | --- | --- | --- | --- | --- |',
    '| Fix the roof | TODO | 2026-12-28 | 2 | 1200 | |', '| Paint the hall | NEXT | 2026-12-22 | 6 | 42.5 | |', '#+TBLFM: $6=$4*$5'].join('\n');
  root.footnotes = [{ id: 'src', text: 'The almanac, page 12' }];
  root.calendar = { id:'vale', name:'Calendar of the Vale', epochDay:0, months: Array.from({ length:12 }, (_, i) => ({ name:'M' + (i + 1), days:30 })), week: { length:7, days:['a','b','c','d','e','f','g'] }, eras: [{ name:'AE', yearZero:1200 }], current: 1181 };
  root.children = [mk('TODO Order seeds #garden', 'todo'), mk('Costs', 'ul', [mk('Rope', 'ul', [], cost(10)), mk('Nails', 'ul', [], cost(4))]),
    mk('A claim [^src]'), mk('Omens', 'ul', [], { grammar: [{ key: 'dk', def: 'shuffle: owl | hare', mode: 'shuffle', items: ['owl', 'hare'], result: 'owl' }] }),
    mk(table, 'base'), mk('', 'base', [], { qbase: { expr: 'is:todo', cols: [{ name: 'Title', field: 'title' }] } })];
  buildIndex(root); for (const k of root.children) if (k.type === 'base' && !k.qbase) mtRecompute(k);
  markDirty(); render();
});

test('every dialog and menu opens, keeps its buttons in view, and uses the shared field and row', { skip: skip() }, async () => {
  const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const named = [...source.matchAll(/^(?:async )?function ((?:open|show)[A-Z]\w*?(?:Dialog|Panel|Menu|Popup|Pop|Form|Picker|Editor|Manager|Palette|Gallery|Audit|Switcher|Report|Browser|Confirm))\(/gm)].map(m => m[1]);
  assert.ok(named.length > 60, `precondition: the scan found the overlays (${named.length})`);
  assert.deepEqual([...new Set(named)].sort(), Object.keys(OVERLAY_DRIVERS).sort(), 'an overlay was added or removed: give it a driver here, and look at it');

  const pg = await fresh();
  const bad = [];
  for (const [name, js] of Object.entries(OVERLAY_DRIVERS)) {
    await seedOverlays(pg);
    const left = await pg.evaluate(h => [...document.querySelectorAll(h)].filter(e => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden').map(e => e.id || e.className), OVERLAY_HOSTS);
    if (left.length) bad.push(`${name}: the screen was not clear first (${left})`);   // or the last overlay would pass for this one
    await pg.evaluate(`{ const [n, list, cited, deck, b, q] = root.children, el = document.querySelector('.node-content'); ${js}; void 0; }`)
      .catch(e => bad.push(`${name}: threw ${String(e).split('\n')[0]}`));
    await settle(pg);
    bad.push(...(await pg.evaluate(({ name, hosts }) => {
      const out = [], shown = e => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden';
      const say = m => out.push(name + ': ' + m);
      const host = [...document.querySelectorAll(hosts)].find(shown);
      if (!host) return [name + ': nothing opened'];
      const modal = host.id === 'io-card' || host.id === 'file-menu', H = innerHeight, box = host.getBoundingClientRect();
      if (modal && ![...host.querySelectorAll('.close-btn')].some(b => shown(b) && /^Close/.test(b.getAttribute('aria-label')))) say('no close button');
      for (const b of host.querySelectorAll('.io-foot button')) {
        const r = b.getBoundingClientRect();
        if (r.bottom > Math.min(H, box.bottom) || r.top < box.top) say(`"${b.textContent}" is out of view`);
      }
      if (host.querySelectorAll('.io-foot .primary').length > 1) say('two main buttons');
      if (modal) for (const f of host.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=color]),textarea,select')) {
        const c = getComputedStyle(f);
        if (shown(f) && (!/^(Geist|ui-monospace)/.test(c.fontFamily) || c.fontSize !== '13px' || f.offsetHeight < 32)) say(`field ${f.id || f.className} is ${c.fontSize} ${c.fontFamily.split(',')[0]}, ${f.offsetHeight}px tall`);
      }
      for (const r of host.querySelectorAll('.cmd-item,.mt-col-item')) if (shown(r) && r.offsetHeight < 32) say(`row "${r.textContent.trim().slice(0, 20)}" is ${r.offsetHeight}px tall`);
      return out;
    }, { name, hosts: OVERLAY_HOSTS })));
    await pg.evaluate(() => { dialogSession.cancel(); closeIo(); closeFileMenu(); hideBpop(); clearSelection(); hideColPanel(); hideCellPop(); hideSlashMenu();
      closeRollPalette(); closeVarPanel(); hideFnPanel(); hideBlPanel(); closeCapture(); noteEditId = null; document.activeElement?.blur(); });
    await waitFn(pg, h => [...document.querySelectorAll(h)].every(e => !e.getBoundingClientRect().width || getComputedStyle(e).visibility === 'hidden'), OVERLAY_HOSTS, 2000).catch(() => {});
  }
  assert.deepEqual(bad, []);
  await pg.close();
});

// A click on something that takes no focus gives it to the nearest thing around it that does. With nothing in
// the window to catch it that was the page, where Escape is not heard and Enter opened the point behind.
test('a click on a blank part of any window keeps the keyboard in it', { skip: skip() }, async () => {
  const pg = await fresh();
  const bad = []; let seen = 0;
  const windows = { ...OVERLAY_DRIVERS, 'the graph': 'openGraph()', 'the timeline': 'openTimeline()', 'All commands': 'launchBuilder()', 'the guide': 'openGuide()' };
  for (const [name, js] of Object.entries(windows)) {
    await seedOverlays(pg);
    await pg.evaluate(`{ const [n, list, cited, deck, b, q] = root.children, el = document.querySelector('.node-content'); ${js}; void 0; }`);
    await settle(pg);
    const box = await pg.evaluate(() => {
      const card = fileMenu.classList.contains('on') ? fileMenu : ['io', 'graph', 'timeline'].filter(k => document.getElementById(k + '-back').classList.contains('on')).map(k => document.getElementById(k === 'io' ? 'io-card' : k + '-panel'))[0];
      if (!card) return null;   // a menu, not a window
      const r = card.getBoundingClientRect(); return { x: r.left + 4, y: r.top + 4 };   // inside its edge, where nothing is
    });
    if (!box) { await pg.evaluate(() => { hideBpop(); clearSelection(); hideColPanel(); hideCellPop(); hideSlashMenu(); closeRollPalette(); closeVarPanel(); hideFnPanel(); hideBlPanel(); closeCapture(); closeFileMenu(); noteEditId = null; document.activeElement?.blur(); }); continue; }
    seen++;
    await pg.mouse.click(box.x, box.y);
    if (await pg.evaluate(() => !document.activeElement.closest('[aria-modal="true"], #file-menu'))) bad.push(name + ': focus left it');
    await pg.keyboard.press('Shift+Tab');
    if (await pg.evaluate(() => !document.activeElement.closest('[aria-modal="true"], #file-menu'))) bad.push(name + ': Shift+Tab left it');
    for (let i = 0; i < 2; i++) await pg.keyboard.press('Escape');   // a calendar or a form steps back once first
    await settle(pg);
    if (await pg.evaluate(() => !!document.querySelector('#io-back.on, #graph-back.on, #timeline-back.on, #file-menu.on'))) bad.push(name + ': Escape did not close it');
    await pg.evaluate(() => { closeIo(); closeGraph(); closeTimeline(); document.activeElement?.blur(); });
  }
  assert.ok(seen > 45, `precondition: the windows were opened (${seen})`);
  assert.deepEqual(bad, []);
  await pg.close();
});

// What the card must not take over: a form inside All commands is one step of Escape, a list that scrolls is
// still what the page keys scroll, and the File menu's own Tab order starts at its ends.
test('after a click on a blank part, Escape steps back once, the page keys scroll that list, and Shift+Tab starts at the end', { skip: skip() }, async () => {
  const pg = await fresh();
  const blank = async sel => { const b = await pg.locator(sel).first().boundingBox(); await pg.mouse.click(b.x + 4, b.y + 4); await settle(pg); };
  const start = () => pg.evaluate(() => { closeIo(); closeFileMenu(); document.activeElement?.blur(); setVerbosity('guided'); root.children = Array.from({ length: 80 }, (_, i) => mkNode('Point ' + i)); buildIndex(root, null); markDirty(); render(); window.scrollTo(0, 0); });
  for (const [search, field] of [['Math', '#io-fld-expr'], ['Meter', '.builder-field-input']]) {   // a dialog in the pane, and a form of its own
    await start(); await pg.evaluate(() => launchBuilder()); await settle(pg);
    await pg.locator('.builder-search').fill(search); await settle(pg); await pg.keyboard.press('Enter'); await settle(pg);
    await pg.locator('.builder-pane ' + field).first().fill('6'); await settle(pg);
    await blank('.builder-header');
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.deepEqual(await pg.evaluate(f => [ioCard.classList.contains('builder-open'), !!ioCard.querySelector('.builder-pane ' + f)], field), [true, false], `${search}: Escape closes the form and not the window`);
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => ioBack.classList.contains('on')), false, `${search}: and the next one closes the window`);
  }
  for (const [name, open, sel] of [['the guide', () => openGuide(), '.guide-nav-group'], ['All commands', () => launchBuilder(), '.builder-nav > :not(.builder-item)'], ['the gallery', () => openStarterGallery(), '.tpl-list']]) {
    await start(); await pg.evaluate(open); await settle(pg);
    const top = () => pg.evaluate(s => { let e = ioCard.querySelector(s); while (e && !(e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return [e ? e.scrollTop : null, scrollY]; }, sel);
    assert.deepEqual(await top(), [0, 0], `precondition: ${name} has a list that scrolls`);
    // the first spot in the list that is not on a control
    const at = await pg.evaluate(s => { const r = ioCard.querySelector(s).getBoundingClientRect(); for (let y = r.top + 2; y < innerHeight - 40; y += 2) { const e = document.elementFromPoint(r.left + 6, y); if (ioCard.contains(e) && !e.closest('button, [role=option], input')) return { x: r.left + 6, y }; } }, sel);
    await pg.mouse.click(at.x, at.y); await settle(pg);
    await pg.keyboard.press('PageDown');
    let list, page; for (let i = 0; i < 60 && !(list > 100 || page); i++) { await settle(pg); [list, page] = await top(); }   // it scrolls smoothly
    assert.ok(list > 100 && page === 0, `${name}: Page Down scrolls its list (${list}), not the page behind (${page})`);
    assert.ok(await pg.evaluate(() => document.activeElement.matches('.builder-item') || getComputedStyle(document.activeElement).outlineStyle === 'none'), `${name}: no ring round the list (a selected command keeps its own)`);
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => ioBack.classList.contains('on')), false, `${name}: Escape still closes it`);
  }
  // The timeline scrolls inside its own window, and a field stays a stop for Tab however often it is clicked.
  await start(); await pg.evaluate(() => { for (const [i, n] of root.children.entries()) n.props = [{ key: 'due', val: `2027-0${1 + i % 9}-1${i % 9}` }]; markDirty(); render(); openTimeline(); }); await settle(pg);
  const line = () => pg.evaluate(() => { const e = [...document.querySelectorAll('#timeline-panel *')].find(e => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)); return [e?.scrollTop, scrollY]; });
  assert.deepEqual(await line(), [0, 0], 'precondition: the timeline scrolls');
  const free = await pg.evaluate(() => { const p = document.querySelector('.tl-body').getBoundingClientRect(); for (let y = p.top + 2; y < p.bottom - 20; y += 2) { const e = document.elementFromPoint(p.left + 24, y); if (e?.closest('.tl-body') && !e.closest('button, [tabindex="0"]')) return { x: p.left + 24, y }; } });
  await pg.mouse.click(free.x, free.y); await pg.keyboard.press('PageDown');
  let l, y; for (let i = 0; i < 60 && !(l > 100 || y); i++) { await settle(pg); [l, y] = await line(); }
  assert.ok(l > 100 && y === 0, `the timeline: Page Down scrolls it (${l}), not the page behind (${y})`);
  await pg.keyboard.press('Escape'); await settle(pg);
  await start(); await pg.evaluate(() => openGrammarDialog({ title: 'Grammar', onResult() {} })); await settle(pg);
  // Tab from a clicked list goes to its neighbors, both ways, by the app's own step (one browser left the window here).
  await pg.evaluate(() => openRefileDialog(root.children[0].id)); await settle(pg);
  const list = await pg.evaluate(() => { const e = [...ioCard.querySelectorAll('*')].find(e => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)), r = e.getBoundingClientRect(); for (let y = r.top + 1; y < r.bottom; y++) for (let x = r.left + 1; x < r.left + 5; x++) if (document.elementFromPoint(x, y) === e) return { x, y }; });
  for (const key of ['Tab', 'Shift+Tab']) {
    await pg.mouse.click(list.x, list.y);
    assert.ok(await pg.evaluate(() => document.activeElement.classList.contains('scroll-hold')), 'precondition: the list has the click');
    const own = await pg.evaluate(k => { const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: k !== 'Tab', bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e); return [e.defaultPrevented, !!document.activeElement.closest('#io-card'), document.activeElement.classList.contains('scroll-hold')]; }, key);
    assert.deepEqual(own, [true, true, false], `${key} from a clicked list`);
  }
  await pg.evaluate(() => closeIo()); await pg.evaluate(() => openGrammarDialog({ title: 'Grammar', onResult() {} })); await settle(pg);
  const area = pg.locator('#io-card textarea').first();
  await area.fill(Array(60).fill('line').join('\n')); await area.click();
  assert.ok(await area.evaluate(e => e === document.activeElement && getComputedStyle(e).outlineStyle + getComputedStyle(e).boxShadow !== 'nonenone' && !e.classList.contains('scroll-hold')), 'a long text box is a field, not a list: it keeps its own focus look');
  await pg.keyboard.press('Tab'); await pg.keyboard.press('Shift+Tab');
  assert.ok(await area.evaluate(e => e === document.activeElement && !e.hasAttribute('tabindex')), 'a long text box: Shift+Tab comes back to it after a click');
  await start(); await pg.evaluate(() => openGuide()); await settle(pg);
  await pg.locator('#io-card .guide-nav-btn').nth(1).click(); await settle(pg);
  assert.equal(await pg.evaluate(() => ioCard.querySelectorAll('.scroll-hold').length), 0, 'a click on a control in a list leaves no mark on the list');
  await start(); await pg.evaluate(() => openFileMenu()); await settle(pg);
  await blank('#file-menu');
  await pg.keyboard.press('Shift+Tab');
  assert.ok(await pg.evaluate(() => document.activeElement === fmItems().at(-1)), 'File menu: Shift+Tab goes to its last row');
  await pg.close();
});

test('Lean exposes focused toolbar controls and the Capture input', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.mouse.move(600, 550);
  await pg.evaluate(() => { setVerbosity('lean'); document.getElementById('logo-btn').focus(); });
  const visible = id => waitFn(pg, id => {
    const a = document.activeElement, r = a.getBoundingClientRect();
    return a.id === id && r.top >= 0 && r.height > 0 && r.bottom <= innerHeight;
  }, id, 3000);
  await visible('logo-btn');
  await pg.evaluate(() => openCaptureDialog());
  await visible('cap-input');
  await pg.close();
});

test('Touch cards expose their action targets without hover or focus', { skip: skip() }, async () => {
  const pg = await touchPage();
  const check = async sel => {
    await settle(pg);
    const available = await pg.evaluate(sel => {
      const el = document.querySelector(sel), r = el.getBoundingClientRect();
      return !el.matches(':focus,:hover') && getComputedStyle(el).opacity === '1' &&
        r.width >= 24 && r.height >= 24 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }, sel);
    assert.ok(available, sel);
  };
  await pg.evaluate(() => {
    const n = mkNode('| Task | Units |\n| --- | --- |\n| Rope | 5 |');
    n.type = 'base'; n.view = { kind: 'cards' };
    root.children = [n]; buildIndex(root); markDirty(); render();
  });
  await check('.gv-card-menu');
  await pg.evaluate(() => {
    const p = mkNode('Board'); p.children = [mkNode('One'), mkNode('Two')]; p.cards = true;
    root.children = [p]; buildIndex(root); markDirty(); render(); zoomInto(p.id);
  });
  await check('.cork-bullet');
  await pg.close();
});

test('File category navigation enters its first enabled action and returns to the same category', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => openFileMenu()); await settle(pg);
  const nav = cat => pg.locator(`#fm-nav [data-cat="${cat}"]`);
  const current = () => pg.locator('#fm-nav [aria-current="location"]').getAttribute('data-cat', { timeout: 1000 });
  const focused = () => pg.evaluate(() => document.activeElement.id || document.activeElement.dataset.cat);
  for (const [cat, row] of [['settings', 'btn-theme'], ['export', 'btn-export-md']]) {
    for (const key of ['Enter', 'Space', 'ArrowRight']) {
      await pg.fill('#fm-search', 'zoom out');
      await nav(cat).focus();
      await pg.keyboard.press(key); await settle(pg);
      assert.equal(await focused(), row, cat + ' via ' + key);
      assert.equal(await pg.inputValue('#fm-search'), '');
      assert.equal(await current(), cat);
      assert.equal(await pg.textContent('#a11y-live'), await nav(cat).textContent());
      await pg.keyboard.press('ArrowLeft');
      assert.equal(await focused(), cat);
    }
  }
  await pg.keyboard.press('Tab'); assert.equal(await focused(), 'settings');
  await pg.keyboard.press('Shift+Tab'); assert.equal(await focused(), 'export');
  await pg.evaluate(() => {
    document.querySelector('#btn-export-md').style.display = 'none';
    document.querySelector('#btn-export-txt').setAttribute('aria-disabled', 'true');
  });
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await focused(), 'btn-export-share');
  await pg.evaluate(() => document.querySelectorAll('.fm-cat[data-cat="export"] .cmd-item').forEach(el => el.classList.add('is-disabled')));
  await nav('export').focus(); await pg.keyboard.press('Space'); await settle(pg);
  assert.equal(await focused(), 'export', 'no enabled action: stay on the category');
  await nav('tools').focus(); await pg.keyboard.press('ArrowRight'); await settle(pg);
  assert.equal(await focused(), 'btn-brokenlinks');
  await pg.keyboard.press('ArrowLeft');
  assert.equal(await focused(), 'tools', 'even a short category that cannot reach the top');
  await nav('document').focus(); await pg.keyboard.press('Enter');
  await nav('tools').click(); await settle(pg);
  assert.equal(await current(), 'tools', 'pointer and keyboard agree at the bottom of the menu');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.ok(await pg.locator('#file-menu').isHidden());
});

// The menu moves Tab itself, over a list it writes: a control missing from the list has no keyboard way in,
// native button or not. The filename, Close, the color swatches and the narrow level buttons were missing.
test('Tab and Shift+Tab reach every control in the File menu, and each one works from the keyboard', { skip: skip() }, async () => {
  const pg = await fresh();
  const at = () => pg.evaluate(() => { const e = document.activeElement, d = e.dataset; return e.id || d.id || d.fid || d.tier || d.cat || (d.lvl ? 'level ' + d.lvl : e.tagName); });
  const isOpen = () => pg.evaluate(() => fileMenu.classList.contains('on'));
  const press = async key => { await pg.keyboard.press(key); await settle(pg); };
  const open = async () => { await pg.focus('#logo-btn'); await press('Enter'); assert.equal(await at(), 'fm-search', 'precondition: the menu opens on its search'); };
  const walk = async key => { const seen = []; for (let i = 0; i < 150; i++) { await pg.keyboard.press(key); const now = await at(); if (now === 'fm-search') return seen; seen.push(now); } assert.fail(`${key} never came back to the search: ${seen}`); };
  const tabTo = async name => { for (let i = 0; i < 150; i++) { if (await at() === name) return settle(pg); await pg.keyboard.press('Tab'); } assert.fail('Tab never reached ' + name); };
  const colors = await pg.evaluate(() => ACCENT_PRESETS.map(p => p.id));
  const HEAD = ['fm-tier-ind', 'fm-close', 'document', 'export', 'settings', 'learn', 'tools'];

  for (const [width, end] of [[1280, ['btn-seed', 'btn-tags']], [620, ['btn-tags', 'level 1', 'level 2', 'level 3', 'level 0']]]) {
    await pg.setViewportSize({ width, height: 700 }); await settle(pg);
    await open();
    const stops = await walk('Tab');
    assert.deepEqual(stops.slice(0, 9), [...HEAD, 'file-name', 'btn-new'], `${width}: the header, the categories, then the filename`);
    const theme = stops.indexOf('btn-theme');
    assert.deepEqual(stops.slice(theme, theme + colors.length + 2), ['btn-theme', ...colors, 'btn-width'], `${width}: the colors sit between their neighbors`);
    assert.deepEqual(stops.slice(-end.length), end, `${width}: the last stops`);
    assert.deepEqual(await walk('Shift+Tab'), [...stops].reverse(), `${width}: Shift+Tab is the same way back`);
    await pg.keyboard.type('zoom out'); await settle(pg);
    assert.deepEqual(await walk('Tab'), [...HEAD, 'btn-zoomcleanup'], `${width}: a search leaves out what it hides`);
    await press('Escape'); assert.equal(await isOpen(), true, 'the first Escape clears the search');
    await press('Escape'); assert.equal(await isOpen(), false, 'the next one closes the menu');
  }

  // The filename (the window is still narrow, for the level buttons below).
  const name = () => pg.evaluate(() => { const e = document.getElementById('file-name'); return [e.textContent.replace(/\u00a0/g, ' '), displayName(docLocation.name).replace(/\u00a0/g, ' '), e.contentEditable === 'true']; });
  await open(); await tabTo('file-name');
  await press('Enter'); assert.equal((await name())[2], true, 'Enter starts the rename');
  await pg.keyboard.type('Trip plan'); await press('ArrowLeft'); await pg.keyboard.type('X');
  assert.deepEqual([(await name())[0], await at()], ['Trip plaXn', 'file-name'], 'Space and the arrows edit the name');
  await press('Tab');
  assert.deepEqual([await name(), await at()], [['Trip plaXn', 'Trip plaXn', false], 'btn-new'], 'Tab keeps the name and goes to the next control');
  await press('Shift+Tab'); await press('Space'); await pg.keyboard.type('Scrapped'); await press('Escape');
  assert.deepEqual([await name(), await at(), await isOpen()], [['Trip plaXn', 'Trip plaXn', false], 'file-name', true], 'Escape drops the edit, not the menu');
  await press('Enter'); await pg.keyboard.type('Packing list'); await press('Enter');
  assert.deepEqual([await name(), await at()], [['Packing list', 'Packing list', false], 'file-name'], 'Enter keeps the name and the place');
  await press('Enter'); await press('Shift+Tab');
  assert.deepEqual([(await name())[2], await at()], [false, 'tools'], 'Shift+Tab leaves the rename the other way');

  // The colors, in place; the arrows still go from row to row.
  for (const [color, key] of [['green', 'Enter'], ['teal', 'Space']]) {
    await tabTo(color); await press(key);
    assert.deepEqual([await pg.evaluate(() => accentId), await at(), await isOpen()], [color, color, true], `${key} picks ${color} and the menu stays`);
  }
  await tabTo('btn-theme'); await press('ArrowDown');
  assert.equal(await at(), 'btn-width', 'an arrow goes from row to row, past the colors');
  await press('ArrowUp'); assert.equal(await at(), 'btn-theme', 'and back');
  await tabTo('pink'); await press('Escape');
  assert.equal(await isOpen(), false, 'Escape on a color closes the menu');

  // The level buttons and Close act once, and hand the keyboard to the File button.
  await pg.evaluate(() => { document.activeElement?.blur(); const p = mkNode('Parent'); p.children = [mkNode('Child')]; root.children = [p]; buildIndex(root); markDirty(); render(); });
  for (const [stop, key, collapsed] of [['level 1', 'Enter', true], ['level 0', 'Space', false], ['fm-close', 'Enter', false], ['fm-close', 'Space', false]]) {
    await open(); await tabTo(stop); await press(key);
    assert.deepEqual([await isOpen(), await at(), await pg.evaluate(() => !!root.children[0].collapsed)], [false, 'logo-btn', collapsed], `${key} on ${stop}`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('a See also topic in All commands opens in place and keeps the keyboard', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const how of ['click', 'Enter']) {
    await pg.evaluate(() => { closeIo(); document.activeElement?.blur(); const n = mkNode('Buy milk'); window.nid = n.id; root.children = [n]; buildIndex(root); markDirty(); render(); launchBuilder(); });
    await settle(pg);
    await pg.locator('.builder-item', { hasText: 'Progress' }).first().click(); await settle(pg);
    const title = () => pg.evaluate(() => [document.querySelector('.builder-pane .guide-entry-title').textContent, document.activeElement.className, document.activeElement.textContent]);
    const go = async () => {
      const chip = pg.locator('.builder-pane .guide-related-chip').first(), to = await chip.textContent();
      if (how === 'click') await chip.click(); else { await chip.focus(); await pg.keyboard.press('Enter'); }
      await settle(pg); return to;
    };
    for (let i = 0; i < 2; i++) { const to = await go(); assert.deepEqual(await title(), [to, 'guide-entry-title', to], `${how}: topic ${i + 1} is open and its title has focus`); }
    const here = (await title())[0];
    await pg.locator('.builder-pane .guide-entry-body').first().click({ position: { x: 4, y: 4 } }); await settle(pg);
    assert.equal((await title())[0], here, `${how}: a click in its text does not go back to the command`);
    await pg.locator('.builder-pane .guide-related-chip').first().focus(); await pg.keyboard.press('Enter'); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    assert.equal(await pg.evaluate(() => nodeById(nid).text), 'Buy milk', `${how}: Enter on a topic title inserts nothing`);
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => ioBack.classList.contains('on')), false, `${how}: Escape closes the window`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('a tip waits for the dialog to close, and an error does not', { skip: skip() }, async () => {
  const pg = await fresh();
  const toast = () => pg.evaluate(() => { const e = document.getElementById('flash-hint'); return e && +e.style.opacity ? e.textContent : ''; });
  await pg.evaluate(() => { openSeedDialog(); flashHint('Tip: try this'); });
  await settle(pg);
  assert.equal(await toast(), '', 'no advice over a dialog');
  await pg.evaluate(() => flashError('Could not save'));
  await settle(pg);
  assert.equal(await toast(), 'Could not save', 'control: a failure is shown at once');
  await pg.evaluate(() => { _errorHoldUntil = 0; clearTimeout(_hintTimer); document.getElementById('flash-hint').style.opacity = '0'; });
  await pg.locator('#io-card .io-close').click();
  await waitFn(pg, () => document.getElementById('flash-hint').textContent === 'Tip: try this', null, 5000);
  await pg.close();
});

test('every shortcut in the File menu is written for this keyboard', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => openFileMenu());
  const keys = await pg.evaluate(() => ({ mac: IS_MAC, keys: [...document.querySelectorAll('#file-menu .cmd-key')].map(e => e.textContent) }));
  assert.ok(keys.keys.length >= 4, `precondition: the menu prints its shortcuts (${keys.keys})`);
  assert.deepEqual(keys.keys.filter(k => k.includes('⌘') !== keys.mac), [], 'one row prints the other platform\'s keys');
  await pg.close();
});

test('a base lines its headers up with their columns, keeps numbers whole, and is not red about finished rows', { skip: skip() }, async () => {
  const pg = await fresh();
  const seen = await pg.evaluate(() => {
    const n = mkNode(['| Task | Status | Due | Cost |', '| --- | --- | --- | --- |', '| Fix the roof over the kitchen before winter | TODO | 2020-01-01 | 1234567 |',
      '| Paint | DONE | 2020-01-01 | 42.5 |', '#+TBLFM: @>$4=vsum(@2$4..@-1$4)'].join('\n').replace('\n#+TBLFM', '\n| | | | |\n#+TBLFM'));
    n.type = 'base'; root.children = [n]; buildIndex(root); mtRecompute(n); markDirty(); render();
    const cell = (r, col) => document.querySelector(`.md-table-host .mt-cell[data-r="${r}"][data-c="${col}"]`);
    const text = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); };
    const table = document.querySelector('.md-table').getBoundingClientRect();
    return { head: text(cell(0, 3)).right, body: text(cell(1, 3)).right, total: text(cell(3, 3)).right,
      nameHead: text(cell(0, 0)).left, name: text(cell(1, 0)).left, lines: cell(1, 3).getClientRects().length && text(cell(1, 3)).height,
      line: parseFloat(getComputedStyle(cell(1, 3)).lineHeight) || 30, open: cell(1, 2).querySelector('.ag-chip').className, done: cell(2, 2).querySelector('.ag-chip').className,
      doneText: cell(2, 2).textContent, width: table.width };
  });
  assert.ok(Math.abs(seen.head - seen.body) <= 1 && Math.abs(seen.total - seen.body) <= 1, `a number header, its cells and its total end on one line (${JSON.stringify(seen)})`);
  assert.ok(Math.abs(seen.nameHead - seen.name) <= 1, `a text header starts where its cells do (${seen.nameHead} vs ${seen.name})`);
  assert.ok(seen.lines <= seen.line, 'a number stays on one line');
  assert.match(seen.open, /overdue/, 'control: an open row past its deadline is still flagged');
  assert.doesNotMatch(seen.done, /overdue/, 'a finished row is not');
  assert.match(seen.doneText, /d ago$/);
  await pg.close();
});

test('the graph paints dots and not their tap circles, and no label sits on another', { skip: skip() }, async () => {
  const pg = await fresh();
  const seen = await pg.evaluate(() => {
    const names = ['Hollow Coast', 'The merchant Aldous', 'A debt unpaid', 'Sergeant Voss', 'The lighthouse', 'Salt road', 'Old harbor', 'Smugglers cove', 'The drowned bell', 'Mother Ingrid', 'Festival of lamps'];
    const ns = names.map(t => Object.assign(mkNode(t), { type: 'ul' }));
    for (const [a, b] of [[0, 1], [0, 3], [0, 4], [0, 6], [1, 2], [1, 6], [4, 8], [5, 6], [6, 7], [7, 1], [9, 10]]) ns[a].text += ` [[#${ns[b].id}|${names[b]}]]`;
    root.children = ns; buildIndex(root); markDirty(); render(); openGraph();
    const out = { hits: [], clash: 0, shown: 0 }, boxes = [];
    for (const g of document.querySelectorAll('.graph-node')) {
      const h = getComputedStyle(g.querySelector('.graph-hit')); out.hits.push(h.fill + ' ' + h.stroke);
      const t = g.querySelector('text');
      if (getComputedStyle(t).visibility !== 'hidden') boxes.push(t.getBoundingClientRect());
    }
    boxes.forEach((a, i) => boxes.forEach((b, j) => { if (j > i && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) out.clash++; }));
    out.shown = boxes.length;
    return out;
  });
  assert.equal(seen.hits.length, 11, 'precondition: every linked point is drawn');
  assert.deepEqual([...new Set(seen.hits)], ['rgba(0, 0, 0, 0) none'], 'a tap circle is never painted');
  assert.ok(seen.shown >= 9, `most labels are shown on a desktop canvas (${seen.shown} of 11)`);
  assert.equal(seen.clash, 0, 'no two labels overlap');
  await pg.close();
});

// 67. #1510 — the concept guide filtered 94 nav entries to 18 to 0 with focus still in its search
// box and said nothing at any step, kept the previous entry on screen in full beside a "No results"
// nav, and answered ArrowDown/Enter on the empty state with nothing at all. Driven, because all
// three are runtime state a source pin cannot read: what the live region holds, what the reading
// pane is showing, and whether a key reaches anything.
test('#1510 a filter says what it did, drops the stale entry, and answers its keys', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => openGuide());
  await settle(pg);
  // TWO surfaces carry class="guide-search": the File menu's and the guide's. Scoping to #io-card is
  // load-bearing -- an unscoped selector types into the File menu and measures a guide that never
  // filtered, which is exactly how the first run of this check "reproduced" nothing.
  const snap = () => pg.evaluate(() => {
    const nav = document.querySelector('#io-card .guide-nav'), pane = document.querySelector('#io-card .guide-pane');
    return {
      entries: nav?.querySelectorAll('.guide-nav-btn').length ?? -1,
      noResults: !!nav?.querySelector('.guide-no-results'),
      paneTitle: pane?.querySelector('.guide-entry-title')?.textContent ?? null,
      paneChars: (pane?.textContent || '').length,
      live: (document.getElementById('a11y-live')?.textContent || '').trim(),
    };
  });
  const type = async (v) => {
    await pg.evaluate(() => { const a = document.getElementById('a11y-live'); if (a) a.textContent = ''; });
    await pg.evaluate(t => {
      const s = document.querySelector('#io-card .guide-search');
      s.focus(); s.value = t; s.dispatchEvent(new Event('input', { bubbles: true }));
    }, v);
    await settle(pg);
    return snap();
  };

  const all = await snap();
  assert.ok(all.entries > 50, `precondition: the unfiltered guide is a long list (${all.entries})`);

  // (1) the filter is announced
  const some = await type('dice');
  assert.ok(some.entries > 0 && some.entries < all.entries,
    `precondition: "dice" really narrows the list (${all.entries} -> ${some.entries})`);
  assert.equal(some.live, some.entries + ' results',
    'a list that changed under a caret that never moved must say so');

  // (2) nothing matches: announced, AND the pane stops showing a non-matching entry
  const none = await type('dicezzzz');
  assert.equal(none.entries, 0, 'precondition: nothing matches');
  assert.equal(none.noResults, true, 'the nav says so');
  assert.match(none.live, /No topics match your search\./, 'and so does the live region');
  assert.equal(none.paneTitle, null,
    'the reading pane must not keep a full entry the filter just excluded');
  assert.ok(none.paneChars < 100,
    `the pane holds the empty sentence, not an article (${none.paneChars} chars)`);
  // ONE sentence for one state: the nav, the pane and the announcement must not tell three stories
  const paneText = await pg.evaluate(() =>
    (document.querySelector('#io-card .guide-pane')?.textContent || '').trim());
  assert.equal(paneText, none.live, 'the pane and the announcement say the same thing');

  // (3) the keys answer instead of doing nothing
  for (const key of ['ArrowDown', 'Enter']) {
    await pg.evaluate(() => {
      document.querySelector('#io-card .guide-search').focus();
      const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    });
    await pg.keyboard.press(key);
    await settle(pg);
    const said = await pg.evaluate(() => (document.getElementById('a11y-live')?.textContent || '').trim());
    assert.match(said, /No topics match your search\./, `${key} on an empty list must say why, not nothing`);
  }

  // THE CONTROL: back to a query that matches, and the guide reads normally again
  const back = await type('dice');
  assert.equal(back.entries, some.entries, 'the filter recovers');
  assert.ok(back.paneTitle, 'and the pane shows a real entry again');
  assert.equal(back.live, back.entries + ' results');
  await pg.close();
});

// 68. #1511 — the search legend stamped role=button, roving tabindex and "Add <token> to the
// search" onto every kbd it contained, including five trailing rows that document AUTHORING syntax
// rather than filters. Activating one pasted a pill body into the search box. Driven, because
// whether a chip ACTS is runtime behaviour: the handlers were present and correct, and the defect
// was which elements they were attached to.
test('#1511 a syntax sample does nothing to the search, and the filter chips still work', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    const mk = t => { const n = mkNode(t); n.type = 'todo'; n.checked = false; return n; };
    root.children = [mk('#TODO Alpha'), mk('#TODO Beta'), mkNode('Gamma plain')];
    root.children.forEach(n => { n.type = n.type || 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
  });
  await pg.evaluate(() => document.getElementById('search-box').focus());
  await settle(pg);

  const census = await pg.evaluate(() => {
    const ks = [...document.querySelectorAll('#search-hint .sh-row kbd')];
    return {
      total: ks.length,
      buttons: ks.filter(k => k.getAttribute('role') === 'button').length,
      docs: ks.filter(k => k.hasAttribute('data-doc')).map(k => k.textContent),
      docsFocusable: ks.filter(k => k.hasAttribute('data-doc') && k.getAttribute('tabindex') !== null).length,
    };
  });
  assert.equal(census.docs.length, 5, 'precondition: five rows document syntax rather than filters');
  assert.equal(census.buttons, census.total - 5, 'and only the rest claim to be buttons');
  assert.equal(census.docsFocusable, 0, 'a sample is not a tab stop, so roving cannot reach it');

  // activating a documentation sample must do NOTHING to the search
  const act = (tok) => pg.evaluate(async t => {
    const sb = document.getElementById('search-box');
    sb.value = 'is:todo'; applySearch('is:todo');
    await new Promise(r => setTimeout(r, 150));
    const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    const k = [...document.querySelectorAll('#search-hint .sh-row kbd')].find(x => x.textContent === t);
    k.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    k.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 250));
    return {
      box: sb.value,
      live: (document.getElementById('a11y-live')?.textContent || '').trim(),
      invalid: document.getElementById('sh-invalid')?.hidden === false,
    };
  }, tok);

  for (const tok of census.docs) {
    const r = await act(tok);
    // THE CONCRETE HARM the issue names: stacking onto a live filter dropped 2 points to 0
    assert.equal(r.box, 'is:todo', `${tok} must not paste a pill body onto a live filter`);
    assert.equal(r.invalid, false, `${tok} must not raise a diagnostic about a token nobody typed`);
    assert.doesNotMatch(r.live, /is not a filter this app knows/,
      `${tok} used to blame "is:todo}", a token the tokenizer manufactured, and prescribe advice ` +
      'already inside the failing string');
  }

  // THE CONTROL: the real operator chips are wired identically and must keep working, by mouse
  const chip = await pg.evaluate(async () => {
    const sb = document.getElementById('search-box');
    sb.value = ''; applySearch('');
    await new Promise(r => setTimeout(r, 150));
    const k = [...document.querySelectorAll('#search-hint .sh-row kbd')].find(x => x.textContent === 'is:todo');
    k.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 250));
    return { box: sb.value, live: (document.getElementById('a11y-live')?.textContent || '').trim() };
  });
  assert.equal(chip.box, 'is:todo', 'a real filter chip still stacks its token');
  assert.match(chip.live, /2 matching points/, 'and still runs the search');

  // ...and by keyboard, where the issue's reader reached the samples by roving one past the end
  await pg.evaluate(() => { document.querySelector('#search-hint .sh-row kbd[tabindex="0"]').focus(); });
  await pg.keyboard.press('End');
  await settle(pg);
  await pg.keyboard.press('ArrowRight');   // one past the end
  await settle(pg);
  const landed = await pg.evaluate(() => ({
    isDoc: document.activeElement.hasAttribute?.('data-doc') ?? false,
    text: document.activeElement.textContent,
  }));
  assert.equal(landed.isDoc, false,
    `roving past the last chip must clamp on a real one, not step onto a sample (landed on ${landed.text})`);
  await pg.close();
});

// 69. #1512 — the outline's global arrow and Delete/Backspace branches fired while a modal dialog
// had focus. DATA LOSS, driven: inside the Link graph, Shift+ArrowDown built a 4-point selection
// behind the scrim and Backspace took the document from 5 points to 1, while focus never left
// BUTTON.graph-close and the overlay went on reporting points that no longer existed. Only driving
// shows this: both branches were "correct" in isolation, and the defect was that nothing stopped
// them running when another surface owned the keyboard.
test('#1512 an open dialog owns its keys, and the outline still owns its own', { skip: skip() }, async () => {
  const pg = await fresh();
  const seed = () => pg.evaluate(() => {
    root.children = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Eps'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null);
    pointSelection.cursorTo(root.children[0].id);
    markDirty(); render();
  });
  const state = () => pg.evaluate(() => ({
    n: root.children.length,
    texts: root.children.map(c => c.text).join(','),
    sel: pointSelection.size,
    cursor: (nodeById(pointSelection.cursor) || {}).text ?? null,
    ae: document.activeElement.tagName + '.' + (document.activeElement.className || ''),
  }));

  // ── the leaking surfaces. A modal is open; the outline must not hear the keys at all.
  for (const [label, open, close] of [
    ['Link graph', () => openGraph(), () => { try { closeGraph(); } catch (_) {} }],
    ['File menu', () => openFileMenu(), () => { try { closeFileMenu(); } catch (_) {} }],
  ]) {
    await seed();
    await settle(pg);
    await pg.evaluate(open);
    await settle(pg);
    const before = await state();
    assert.equal(before.n, 5, `${label}: precondition -- five points`);
    for (let i = 0; i < 3; i++) { await pg.keyboard.press('Shift+ArrowDown'); await settle(pg); }
    await pg.keyboard.press('Backspace');
    await settle(pg);
    const after = await state();
    assert.equal(after.sel, 0, `${label}: arrows must not build a selection behind the scrim`);
    assert.equal(after.n, 5, `${label}: Backspace must not delete points through an open dialog`);
    assert.equal(after.texts, 'Alpha,Beta,Gamma,Delta,Eps', `${label}: and the document is untouched`);
    await pg.evaluate(close);
    await settle(pg);
  }

  // ── A SELECTION MADE FIRST, then a dialog opened over it. Without this case the delete branch's
  // guard is UNOBSERVABLE: with the arrows already gated, nothing builds a selection behind the
  // scrim, so Backspace has nothing to delete and removing its guard changes nothing. Registering
  // that mutant is what exposed the hole. It is also the more dangerous real sequence -- you have
  // points selected, you open the File menu, and Backspace reaches past it into the document.
  await seed();
  await settle(pg);
  await pg.evaluate(() => {
    const c = document.querySelectorAll('.node-content')[0];
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  for (let i = 0; i < 3; i++) { await pg.keyboard.press('Shift+ArrowDown'); await settle(pg); }
  const armed = await state();
  assert.ok(armed.sel >= 2, `precondition: a real selection exists first (${armed.sel})`);
  await pg.evaluate(() => openFileMenu());
  await settle(pg);
  await pg.keyboard.press('Backspace');
  await settle(pg);
  const survived = await state();
  assert.equal(survived.n, 5,
    'Backspace with a live selection must not reach past an open dialog into the document');
  assert.equal(survived.texts, 'Alpha,Beta,Gamma,Delta,Eps');
  await pg.evaluate(() => { try { closeFileMenu(); } catch (_) {} });
  await settle(pg);

  // ── THE CONTROL, and the reason a bare `activeElement === document.body` gate is wrong. This is
  // the flow the branches exist FOR, and Shift+ArrowDown moves focus onto the selection action bar,
  // so at the moment Backspace lands the active element is not <body>.
  await seed();
  await settle(pg);
  await pg.evaluate(() => {
    const c = document.querySelectorAll('.node-content')[0];
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Escape');            // row-cursor state
  await settle(pg);
  const cursor0 = await state();
  assert.equal(await pg.evaluate(() => document.activeElement === document.body || document.activeElement === vlist), true,
    'precondition: the row cursor leaves focus on its home (the tree since #1824), not on a control');
  await pg.keyboard.press('ArrowDown');
  await settle(pg);
  const moved = await state();
  assert.notEqual(moved.cursor, cursor0.cursor, 'plain ArrowDown still moves the row cursor');
  await pg.keyboard.press('Shift+ArrowDown');
  await settle(pg);
  const picked = await state();
  assert.ok(picked.sel >= 2, `Shift+ArrowDown still builds a selection (${picked.sel})`);
  assert.doesNotMatch(picked.ae, /BODY/,
    'and it moves focus onto the selection bar, which is why identity-with-<body> is the wrong gate');
  await pg.keyboard.press('Backspace');
  await settle(pg);
  const deleted = await state();
  assert.ok(deleted.n < 5, `bulk delete must still work from the outline (${deleted.n} left)`);
  await pg.close();
});

// One document-level handler answers every chord, and only the arrows and plain Delete asked whose key it was.
// With any window up, Ctrl+Shift+Backspace deleted the point behind it, unseen; nine more chords wrote there too.
const WINDOWS = { 'a dialog': "openDiceDialog({ title: 'Dice', onResult() {} })", 'the guide': 'openGuide()', 'All commands': 'launchBuilder()',
  'the File menu': 'openFileMenu()', 'the graph': 'openGraph()', 'the timeline': 'openTimeline()' };
const POINT_CHORDS = ['Control+d', 'Control+Shift+Backspace', 'Control+z', 'Control+y', 'Control+Shift+z', 'Control+Shift+x', 'Control+Shift+s', 'Control+Shift+p',
  'Control+.', 'Control+2', 'Control+x', 'Control+v', 'Tab', 'Shift+Tab', 'Delete', 'Backspace', 'Shift+ArrowDown', 'Control+Shift+v',
  'Control+Shift+i', 'Control+Shift+j', 'Control+Shift+Digit1', 'Control+Alt+Digit1'];
const behindWindow = async (pg, open, { selected = false, focus = 'button:not([disabled])' } = {}) => {
  await pg.evaluate(({ open, selected }) => {
    for (let i = 0; i < 3; i++) closeIo(); closeFileMenu(); closeGraph(); closeTimeline(); closeCapture(); closeVarPanel(); clearSelection(); hideBpop(); document.activeElement?.blur();
    const two = mkNode('Two'); two.children = [mkNode('Kid')]; root.children = [mkNode('One'), two, mkNode('Three'), mkNode('Four')];
    buildIndex(root, null); undoStack.length = 0; redoStack.length = 0; markDirty(); render();
    pushUndo(); two.text = 'Two!'; markDirty(); render(); moveRowCursor(two.id);
    if (open) eval(open);
    if (selected) { const both = () => [root.children[2].id, two.id].forEach(id => pointSelection.toggle(id)); pointSelection.cursorTo(two.id); both(); copySelection(); both(); }
  }, { open, selected });
  await settle(pg);
  if (focus) await pg.evaluate(f => { const c = [fileMenu, ioCard, document.getElementById('graph-panel'), document.getElementById('timeline-panel')].find(e => e.getBoundingClientRect().width > 0); (c.querySelector(f) || c).focus(); }, focus);
};
const outlineNow = pg => pg.evaluate(() => { const f = n => n.children.map(c => c.text + (c.collapsed ? '-' : '') + (c.children.length ? '[' + f(c) + ']' : '')).join();
  return [f(root), pointSelection.size, JSON.stringify(root.inboxes ?? null), undoStack.length, redoStack.length, ['capture-strip', 'journal-strip', 'var-panel'].filter(i => document.getElementById(i)?.classList.contains('on')).join()].join(' | '); });
test('with a window up, no shortcut changes the outline behind it', { skip: skip() }, async () => {
  const pg = await fresh();
  const bad = [];
  for (const [name, open] of Object.entries(WINDOWS)) for (const selected of [false, true]) {
    await behindWindow(pg, open, { selected });
    let was = await outlineNow(pg);
    for (const key of POINT_CHORDS) {
      await pg.keyboard.press(key);
      const now = await outlineNow(pg);
      if (now !== was) { bad.push(`${name}${selected ? ', points selected' : ''}: ${key} -> ${now}`); await behindWindow(pg, open, { selected }); was = await outlineNow(pg); }
    }
    assert.ok(await pg.evaluate(() => WINDOW_LAYERS.some(id => document.getElementById(id).classList.contains('on'))), `${name}: still open after all of them`);
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('#1836 Search and native textareas undo their text without stepping document history', { skip: skip() }, async () => {
  const pg = await fresh();
  await behindWindow(pg, null, { focus: null });
  await pg.evaluate(() => { pushUndo(); root.children[1].text = 'Later'; markDirty(); render(); });
  await pg.keyboard.press('Control+z'); await settle(pg);
  const history = () => pg.evaluate(() => [root.children[1].text, undoStack.length, redoStack.length]);
  assert.deepEqual(await history(), ['Two!', 1, 1], 'both document directions are live');

  for (const id of ['search-box', 'plain-textarea']) {
    if (id === 'search-box') await pg.keyboard.press('Control+f');
    else await pg.evaluate(id => {
      const field = document.createElement('textarea');
      field.id = id; document.body.append(field); field.focus();
    }, id);
    const state = () => pg.evaluate(() => [document.activeElement.id, document.activeElement.value]);
    await pg.keyboard.type('T'); await settle(pg);
    assert.deepEqual(await state(), [id, 'T']);
    for (const [key, value] of [['Control+z', ''], ['Control+y', 'T']]) {
      await pg.keyboard.press(key); await settle(pg);
      assert.deepEqual(await history(), ['Two!', 1, 1], id + ': ' + key);
      assert.deepEqual(await state(), [id, value], id + ': native ' + key);
    }
    await pg.keyboard.press('Control+Shift+z'); await settle(pg);
    assert.deepEqual(await history(), ['Two!', 1, 1], id + ': alternate redo');
  }
  assert.deepEqual(pageErrors, []);
});
test('a point menu under a resting mouse changes no shortcut, and one you are in answers for its own point', { skip: skip() }, async () => {
  const pg = await fresh();
  const rest = async t => { await pg.mouse.move(2, 2); await pg.locator('.node-row', { hasText: t }).first().locator('.bullet').hover(); await waitFn(pg, () => bpop.classList.contains('on')); };
  for (const over of ['One', 'Two']) for (const [key, want] of [['Control+Shift+Backspace', /^One,Three,Four/], ['Control+d', /^One,Two!\[Kid\],Two!\[Kid\]/], ['Control+Shift+x', /^One,- \[ \] Two!/]]) {
    await behindWindow(pg, null, { focus: null });   // the cursor is on Two; the menu opens by itself where the mouse rests
    await rest(over); await pg.keyboard.press(key); await settle(pg);
    assert.match(await outlineNow(pg), want, `mouse over ${over}: ${key}`);
  }
  await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);
  await pg.evaluate(() => { focusNodeAtOffset(root.children[1].id, 1); }); await rest('One');   // and while Two is being typed in
  await pg.keyboard.press('Control+Shift+Backspace'); await settle(pg);
  assert.match(await outlineNow(pg), /^One,Three,Four/);
  await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);
  await pg.evaluate(() => document.querySelector('.bullet').focus()); await pg.keyboard.press('Enter');   // One's menu, entered on purpose
  await waitFn(pg, () => bpop.contains(document.activeElement));
  await pg.keyboard.press('Control+d'); await settle(pg);
  assert.match(await outlineNow(pg), /^One,One,Two!/, 'the point whose menu it is, not the one the cursor was on');
  for (const [key, want] of [['Control+Shift+Backspace', /^Two!\[Kid\],Three,Four/], ['Control+d', /^One,One,Two!/]]) {   // a menu asked for by right-click counts too
    await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);
    await pg.locator('.bullet').first().click({ button: 'right' }); await waitFn(pg, () => bpop.classList.contains('on'));
    await pg.keyboard.press(key); await settle(pg);
    assert.match(await outlineNow(pg), want, 'right-clicked: ' + key);
  }
  await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);
  await pg.evaluate(() => document.querySelector('.bullet').focus()); await pg.keyboard.press('Enter'); await waitFn(pg, () => bpop.contains(document.activeElement));
  await pg.keyboard.press('Control+Alt+Digit1'); await settle(pg);
  assert.equal(await pg.evaluate(() => root.inboxes?.[0] === root.children[0].id), true, 'and the inbox set from it is that point');
  await pg.close();
});
test('a right-click opens the point menu at once, so no shortcut can beat it, and Escape closes only that', { skip: skip() }, async () => {
  const pg = await fresh();
  const rc = n => pg.locator('.bullet').nth(n).click({ button: 'right' });
  const menu = () => pg.evaluate(() => bpop.classList.contains('on') && nodeById(bpop.dataset.id).text);
  for (const [key, want] of [['Control+d', /^One,One,Two!\[Kid\],Three/], ['Control+Shift+Backspace', /^Two!\[Kid\],Three,Four/], ['Control+Shift+x', /^- \[ \] One,Two!/], ['Control+Alt+Digit1', null]]) {
    await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);   // the cursor is on Two
    // The click and the key inside one task: no timer, so no hover dwell, can run between them.
    await pg.locator('.bullet').first().hover();
    const prevented = await pg.evaluate(() => { clearTimeout(bpopShowTimer); hideBpop(); return !document.querySelector('.bullet').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })); });
    assert.equal(await menu(), 'One', 'the menu is up already'); assert.ok(prevented, 'and the browser\'s own does not cover it');
    await pg.keyboard.press(key); await settle(pg);
    if (want) assert.match(await outlineNow(pg), want, key);
    else assert.equal(await pg.evaluate(() => root.inboxes?.[0] === root.children[0].id), true, key);
  }
  await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);
  await pg.evaluate(() => { zoomTo(root.children[1].id); }); await settle(pg);
  await rc(0); assert.ok(await menu(), 'precondition: a menu, zoomed in');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.deepEqual([await menu(), await pg.evaluate(() => zoomRoot.id === root.children[1].id)], [false, true], 'Escape closes the menu and stays in the point');
  // One key, then it goes: the next one is for the point you are in.
  await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);
  await rc(0); await pg.keyboard.press('Control+d'); await settle(pg);
  assert.equal(await pg.evaluate(() => menuPointId()), null, 'the menu went with the key it answered (a resting mouse may open its own)');
  await pg.evaluate(() => focusNodeAtOffset(root.children[3].id, 1)); await pg.keyboard.press('Control+Shift+Backspace'); await settle(pg);
  assert.match(await outlineNow(pg), /^One,One,Two!\[Kid\],Four/, 'and the next shortcut is Three\'s');
  await behindWindow(pg, null, { focus: null, selected: true }); await pg.mouse.move(2, 2);
  await rc(0); await pg.keyboard.press('Escape'); await settle(pg);
  assert.deepEqual([await menu(), await pg.evaluate(() => pointSelection.size)], [false, 2], 'Escape is spent on the menu, not on the selection');
  await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);   // the menu key on a bullet: its own menu, with focus in it
  await pg.evaluate(() => document.querySelector('.bullet').focus()); await pg.keyboard.press('Shift+F10');
  await waitFn(pg, () => bpop.contains(document.activeElement)); assert.equal(await menu(), 'One');
  await pg.keyboard.press('ArrowDown'); assert.ok(await pg.evaluate(() => bpop.contains(document.activeElement)), 'the arrows move in it');
  // Asked for on One, then the mouse only passes over Two and back: resting there asks for nothing.
  await behindWindow(pg, null, { focus: null }); await pg.mouse.move(2, 2);
  await rc(0);
  for (const [n, t] of [[1, 'Two!'], [0, 'One']]) { await pg.locator('.bullet').nth(n).hover(); await waitFn(pg, x => bpop.classList.contains('on') && nodeById(bpop.dataset.id).text === x, t); }
  await pg.keyboard.press('Control+d'); await settle(pg);
  assert.match(await outlineNow(pg), /^One,Two!\[Kid\],Two!\[Kid\]/, 'the cursor\'s point again');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('a menu opened on a pill or a point stays when the mouse crosses a bullet, and one a hover opened still goes', { skip: skip() }, async () => {
  const pg = await fresh();
  const start = async () => { await pg.mouse.move(2, 2); await pg.evaluate(() => { hideBpop(); document.activeElement?.blur(); root.children = ['Trip', 'Food {2d6}', 'Umbrella', 'Good shoes', 'Last'].map(t => mkNode(t)); promoteInlineShorthand(root.children[1]); buildIndex(root, null); markDirty(); render(); }); await settle(pg); };
  const menu = () => pg.evaluate(() => [bpop.classList.contains('on'), root.children.findIndex(n => n.id === bpop.dataset.id), bpop.dataset.pill]);
  const cross = async n => {
    const b = await pg.locator('.bullet').nth(n).boundingBox(), [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    assert.ok(await pg.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.bullet'), [x, y]), 'precondition: the menu does not cover that bullet');
    await pg.mouse.move(x, y); await pg.mouse.move(2, 2); await pg.evaluate(() => new Promise(f => setTimeout(f, 450)));   // longer than the 300ms the menu waits
  };
  // Asked for with the mouse parked away from it: a menu that opens under the mouse closes when the mouse leaves it.
  const ask = (sel, n) => pg.evaluate(([sel, n]) => { document.querySelectorAll(sel)[n].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })); }, [sel, n]).then(() => waitFn(pg, () => bpop.classList.contains('on')));
  for (const n of [1, 3]) {   // the pill's own point, and another
    await start(); await ask('.dice-roll', 0);
    await cross(n); assert.deepEqual(await menu(), [true, 1, '1'], `the pill's menu stays when the mouse crosses bullet ${n}`);
  }
  await start(); await ask('.bullet', 1);
  await cross(3); assert.deepEqual(await menu(), [true, 1, ''], "nor does another bullet close a point's menu");
  await start(); await pg.locator('.bullet').nth(1).hover(); await waitFn(pg, () => bpop.classList.contains('on'));
  await pg.mouse.move(2, 2); await waitFn(pg, () => !bpop.classList.contains('on'));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('a menu the resting mouse opened goes when the keyboard takes over, and comes back only with the mouse', { skip: skip() }, async () => {
  const pg = await fresh();
  const open = () => pg.evaluate(() => bpop.classList.contains('on'));
  const start = async () => { await pg.mouse.move(2, 2); await pg.evaluate(() => { closeIo(); captureDraft = ''; closeCapture(); hideBpop(); const s = document.getElementById('search-box'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); document.activeElement?.blur();
    root.children = ['Trip', 'Train tickets', 'Book the train', 'Umbrella', 'Good shoes', 'Last train home'].map(t => mkNode(t)); buildIndex(root, null); markDirty(); render(); }); await settle(pg); };
  const dwell = async () => { await pg.locator('.bullet').nth(1).hover(); await waitFn(pg, () => bpop.classList.contains('on')); };
  const later = () => pg.evaluate(() => new Promise(f => setTimeout(f, 350)));   // longer than the dwell
  for (const [name, use] of [
    ['search', async () => { await pg.keyboard.press('ControlOrMeta+f'); await pg.keyboard.type('train'); }],
    ['arrows', async () => { await pg.evaluate(() => moveRowCursor(root.children[1].id)); await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowDown'); }],
    ['typing', async () => { await pg.evaluate(() => focusNodeAtOffset(root.children[4].id, 3)); await pg.keyboard.type(' more'); }],
    ['a capture', async () => { await pg.evaluate(() => openCaptureDialog()); await waitFn(pg, () => document.activeElement.id === 'cap-input'); await pg.evaluate(() => { bpop.classList.add('on'); }); await pg.keyboard.type('note'); }],
    ['a new point', async () => { await pg.evaluate(() => focusNodeAtOffset(root.children[0].id, 4)); await pg.keyboard.press('Enter'); await pg.keyboard.type('new'); }]]) {
    await start(); await dwell(); await use(); await later();
    assert.equal(await open(), false, `${name}: it is out of the way, and rows redrawn under the mouse do not bring it back`);
    const at = await pg.locator('.bullet').nth(2).boundingBox();   // not the point just typed in, where it stays shut
    await pg.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await waitFn(pg, () => bpop.classList.contains('on'));   // the mouse itself does
    await pg.keyboard.press('F9'); assert.equal(await open(), false, name);
    await later(); await pg.mouse.move(at.x + at.width / 2 + 1, at.y + at.height / 2); await waitFn(pg, () => bpop.classList.contains('on'));   // and a nudge on the same bullet is enough
  }
  // Enter, a key and a nudge inside one dwell: the nudge asked last, so it opens.
  await start(); const near = await pg.locator('.bullet').nth(1).boundingBox(); const [nx, ny] = [near.x + near.width / 2, near.y + near.height / 2];
  await pg.mouse.move(nx, ny); await pg.keyboard.press('F9'); await pg.mouse.move(nx + 1, ny); await waitFn(pg, () => bpop.classList.contains('on'));
  // A pill's own menu gives way to the point's when the mouse goes on to rest on its bullet.
  await start(); await pg.evaluate(() => { root.children[1].text = 'Roll {2d6}'; promoteInlineShorthand(root.children[1]); buildIndex(root, null); markDirty(); render(); }); await settle(pg);
  await pg.locator('.dice-roll').first().click({ button: 'right' }); await waitFn(pg, () => bpop.classList.contains('on'));
  const rows = () => pg.evaluate(() => bpop.querySelectorAll('.cmd-item, .bpop-type').length), few = await rows();
  await pg.locator('.bullet').nth(1).hover(); await later(); assert.ok(await rows() > few, 'the whole menu, not only the pill rows');
  await start(); await dwell(); await pg.keyboard.press('F9');
  await pg.evaluate(() => { const b = document.querySelectorAll('.bullet')[1], { x, y } = lastPointer; b.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y })); }); await later();
  assert.equal(await open(), false, 'a move the browser replays where the mouse already is asks for nothing');
  await start(); await pg.locator('.bullet').nth(1).hover(); await pg.keyboard.press('Shift'); await waitFn(pg, () => bpop.classList.contains('on'));
  await pg.keyboard.press('Shift'); assert.equal(await open(), true, 'a modifier alone is not the keyboard taking over');
  await start(); await pg.evaluate(() => { focusNodeAtOffset(root.children[4].id, 3); }); await pg.locator('.bullet').nth(1).hover(); await pg.keyboard.type('x'); await later();
  assert.equal(await open(), false, 'nor does it open over someone who has started to type');
  await start(); await pg.evaluate(() => document.querySelector('.bullet').focus()); await pg.keyboard.press('Enter'); await waitFn(pg, () => bpop.contains(document.activeElement));
  await pg.keyboard.press('ArrowDown'); assert.equal(await open(), true, 'a menu entered by keyboard keeps its keys');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
// Focus can still end up behind a window (a caret set there, a click on its plain text). The next key brings it back.
test('a key pressed behind a window goes to the window, and never into the point there', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const [name, open] of Object.entries(WINDOWS)) {
    for (const key of ['Q', 'Tab', 'Enter', 'Backspace', 'Control+Shift+Backspace', 'Control+b', 'ArrowDown', 'F6', 'Escape']) {
      await behindWindow(pg, open);
      const was = await outlineNow(pg);
      await pg.evaluate(() => { const el = document.querySelectorAll('.node-content')[1]; el.focus(); setCaretByOffset(el, 2); });
      assert.ok(await pg.evaluate(() => !!document.activeElement.closest('#outline')), 'precondition: focus is behind it');
      await pg.keyboard.press(key); await settle(pg);
      const now = await pg.evaluate(() => { const open = WINDOW_LAYERS.some(id => document.getElementById(id).classList.contains('on')); const inside = !!document.activeElement.closest('[aria-modal="true"]'); commitActiveEdit(); return [open, inside]; });
      assert.equal(await outlineNow(pg), was, `${name}: ${key}`);
      assert.deepEqual(now, key === 'Escape' ? [false, false] : [true, true], `${name}: ${key} ${key === 'Escape' ? 'closes it' : 'puts focus in it'}`);
    }
    await behindWindow(pg, open); await pg.evaluate(() => document.activeElement.blur());   // focus on nothing at all
    await pg.keyboard.press('Tab'); assert.ok(await pg.evaluate(() => !!document.activeElement.closest('[aria-modal="true"]')), `${name}: Tab from nowhere goes in`);
    await pg.evaluate(() => document.activeElement.blur()); await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => WINDOW_LAYERS.some(id => document.getElementById(id).classList.contains('on'))), false, `${name}: Escape from nowhere closes it`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('with windows stacked, or a form in one, a key from nowhere goes to the top one and Escape takes one step', { skip: skip() }, async () => {
  const pg = await fresh();
  const up = () => pg.evaluate(() => ['io-back', 'graph-back', 'timeline-back'].filter(id => document.getElementById(id).classList.contains('on')).join());
  const nowhere = () => pg.evaluate(() => document.activeElement.blur());
  for (const [below, id] of [['openGraph()', 'graph-back'], ['openTimeline()', 'timeline-back']]) for (const above of ['openGuide()', 'launchBuilder()']) {
    await behindWindow(pg, below); await pg.evaluate(o => { eval(o); }, above); await settle(pg);
    assert.equal(await up(), 'io-back,' + id, 'precondition: two windows');
    await nowhere(); await pg.keyboard.press('Tab');
    assert.ok(await pg.evaluate(() => ioCard.contains(document.activeElement)), `${above} over ${below}: Tab goes into the one on top`);
    await nowhere(); await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await up(), id, `${above} over ${below}: Escape closes the one on top`);
  }
  for (const [search, field] of [['Dice', '#io-fld-expr'], ['Meter', '.builder-field-input']]) {
    await behindWindow(pg, WINDOWS['All commands'], { focus: '.builder-search' });
    await pg.keyboard.type(search); await settle(pg); await pg.keyboard.press('Enter'); await settle(pg);
    await pg.locator('.builder-pane ' + field).first().fill('4'); await nowhere();
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.deepEqual([await up(), await pg.locator('.builder-pane ' + field).count()], ['io-back', 0], `${search}: the form closed and the window did not`);
    await nowhere(); await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await up(), '', `${search}: the next one closes it`);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('closing the graph or the timeline puts the caret back where it was', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const name of ['the graph', 'the timeline']) {
    await behindWindow(pg, null, { focus: null });
    await pg.evaluate(o => { focusNodeAtOffset(root.children[1].id, 2); eval(o); }, WINDOWS[name]); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg); await pg.keyboard.type('Q'); await settle(pg);
    assert.equal(await pg.evaluate(() => { commitActiveEdit(); return root.children[1].text; }), 'TwQo!', name);
  }
  await pg.close();
});
test('the same shortcuts still work the moment no window is up', { skip: skip() }, async () => {
  const pg = await fresh();
  const does = async (key, want, o) => { await behindWindow(pg, null, { focus: null, ...o }); await pg.keyboard.press(key); await settle(pg); assert.match(await outlineNow(pg), want, key); };
  const after = async (open, close) => { await behindWindow(pg, open, { focus: null }); await pg.evaluate(close); await settle(pg); };
  await does('Control+d', /^One,Two!\[Kid\],Two!\[Kid\],Three,Four/);
  await does('Control+Shift+Backspace', /^One,Three,Four/);
  await does('Control+z', /^One,Two\[Kid\],Three,Four/);
  await does('Control+Shift+x', /^One,- \[ \] Two!/);
  await does('Control+.', /^One,Two!-\[Kid\]/);
  await does('Control+x', /^One,Four/, { selected: true });
  await does('Tab', /^One\[Two!\[Kid\],Three\],Four/, { selected: true });
  await does('Control+Alt+Digit1', /\["/);
  for (const [name, open] of Object.entries(WINDOWS)) {   // and once a window has closed by Escape
    await behindWindow(pg, open); await pg.keyboard.press('Escape'); await settle(pg);
    await pg.evaluate(() => { commitActiveEdit(); document.activeElement?.blur(); moveRowCursor(root.children[1].id); });
    await pg.keyboard.press('Control+Shift+Backspace'); await settle(pg);
    assert.match(await outlineNow(pg), /^One,Three,Four/, `after ${name} closed`);
  }
  await pg.close();
});
test('typing in a window keeps its own keys, one Escape closes one window, and windows keep the chords that are theirs', { skip: skip() }, async () => {
  const pg = await fresh();
  const field = '#io-fld-expr';
  await behindWindow(pg, WINDOWS['a dialog'], { focus: field });
  await pg.keyboard.type('2d6+3'); await pg.keyboard.press('Control+z'); await settle(pg);
  assert.notEqual(await pg.inputValue(field), '2d6+3', 'Ctrl+Z in a field undoes the typing');
  assert.match(await outlineNow(pg), /^One,Two!/, 'and not the outline');
  await pg.fill(field, 'abcd'); await pg.press(field, 'Control+a'); await pg.press(field, 'Control+x'); await pg.press(field, 'Control+v'); await pg.press(field, 'Control+v');
  assert.equal(await pg.inputValue(field), 'abcdabcd', 'cut and paste are the field\'s');
  await pg.press(field, 'Control+Backspace'); assert.equal(await pg.inputValue(field), '', 'and so is Ctrl+Backspace');
  // The guide opened from the dialog's ? button, then closed: each Escape one step, and nothing after the last.
  await pg.locator('#io-card .io-help').click(); await settle(pg);
  assert.ok(await pg.evaluate(() => ioCard.classList.contains('guide-open')), 'precondition: the guide replaced the dialog');
  const was = await outlineNow(pg); await pg.keyboard.press('Control+Shift+Backspace'); await pg.keyboard.press('Control+d');
  assert.equal(await outlineNow(pg), was);
  await pg.evaluate(() => ioCard.querySelector('.guide-close').focus());
  await pg.keyboard.press('Control+f');
  assert.ok(await pg.evaluate(() => document.activeElement.matches('#io-card .guide-search')), 'Ctrl+F looks in the guide, not behind it');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.equal(await pg.evaluate(() => ioBack.classList.contains('on')), false);
  // A form inside All commands: two layers, two Escapes.
  await behindWindow(pg, WINDOWS['All commands'], { focus: '.builder-search' });
  await pg.keyboard.type('Math'); await settle(pg); await pg.keyboard.press('Enter'); await settle(pg);
  await pg.keyboard.type('6*7'); await pg.keyboard.press('Control+Shift+Backspace'); await pg.keyboard.press('Control+z');
  assert.match(await outlineNow(pg), /^One,Two!\[Kid\],Three,Four/);
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.ok(await pg.evaluate(() => ioCard.classList.contains('builder-open') && !dialogSession.form), 'the form closed, the window did not');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.match(await pg.evaluate(() => document.activeElement.className), /node-content/, 'and focus is back in the point');
  // Zoomed in with points selected: the Escape that closes a dialog is spent on it.
  await behindWindow(pg, null, { focus: null });
  await pg.evaluate(() => { zoomTo(root.children[1].id); document.activeElement?.blur(); pointSelection.toggle(root.children[1].children[0].id); openDiceDialog({ title: 'Dice', onResult() {} }); }); await settle(pg);
  await pg.evaluate(() => ioCard.querySelector('.io-foot button').focus());   // a field stops the key itself
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [ioBack.classList.contains('on'), pointSelection.size, !!zoomRoot.id]), [false, 1, true], 'the selection and the zoom are still there');
  // Help, save and All commands belong to the app, not to a point.
  await behindWindow(pg, WINDOWS['a dialog']); await pg.keyboard.press('Control+/'); await settle(pg);
  assert.ok(await pg.evaluate(() => ioCard.classList.contains('guide-open')), 'help still opens');
  await pg.keyboard.press('Control+k'); await settle(pg);
  assert.ok(await pg.evaluate(() => ioCard.classList.contains('builder-open')), 'so does All commands');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// 70. #1513 — twelve legend chips are TEMPLATES: their labels carry a placeholder (`key:value`,
// `#tag`, `-term`, `start:<date`, `a | b`, …). Every one pasted literally with a COLLAPSED caret
// and ran, so the app wrote a teaching string and then delivered a verdict on it — eight said "0
// matching points" and blanked the outline, `-term` and `a | b` said a confident "3 matching
// points", `start:<date` blamed the user for its own string. Source pins cannot see any of that:
// the selection offset, whether the outline emptied, and what the live region said are all runtime
// facts. The whole family is driven here, and so are the 32 complete operators — the risk of this
// fix is misclassifying a working filter, which only shows up as a chip that stopped filtering.
test('#1513 a legend template chip lands ready to type, and an operator chip still filters', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = ['Alpha', 'Beta', 'Gamma'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    setProp(root.children[0], 'cost', '120');
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
  const reset = async () => {
    await pg.evaluate(() => {
      const sb = document.getElementById('search-box');
      sb.value = ''; applySearch(''); sb.focus();
      const a = document.getElementById('a11y-live'); if (a) a.textContent = '';
    });
    await settle(pg);
  };
  // mousedown, not click: the chips deliberately act on mousedown+preventDefault so the panel does
  // not blur shut mid-gesture, so a click() would measure a gesture the app never receives.
  const pick = async (label) => {
    await pg.evaluate((t) => {
      const k = [...document.querySelectorAll('#search-hint .sh-row kbd:not([data-doc])')].find(x => x.textContent === t);
      if (!k) throw new Error('no legend chip labelled ' + t);
      k.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    }, label);
    await settle(pg);
  };
  const state = () => pg.evaluate(() => {
    const sb = document.getElementById('search-box');
    return {
      v: sb.value, s: sb.selectionStart, e: sb.selectionEnd,
      rows: [...document.querySelectorAll('.node-content')].map(n => n.textContent.trim()),
      live: (document.getElementById('a11y-live')?.textContent || '').trim(),
    };
  });

  await pg.evaluate(() => document.getElementById('search-box').focus());
  await settle(pg);
  const labels = await pg.evaluate(() =>
    [...document.querySelectorAll('#search-hint .sh-row kbd:not([data-doc])')].map(k => k.textContent));
  assert.ok(labels.length >= 40, `the legend must actually be rendering its chips (${labels.length})`);

  // ── THE TWELVE. Each pastes, SELECTS its placeholder, and leaves the outline alone.
  const TEMPLATES = {
    '#tag': 'tag', '#tag/sub': 'tag/sub', 'start:<date': 'date', '-term': 'term',
    '"a b"': 'a b', 'a | b': 'a', 'has:key': 'key', 'key:value': 'key', 'key:>N': 'key',
    'key:<=N': 'key', 'state:value': 'value', 'var:name': 'name',
  };
  for (const [label, ph] of Object.entries(TEMPLATES)) {
    assert.ok(labels.includes(label), `the legend must still offer ${label}`);
    await reset();
    await pick(label);
    const r = await state();
    assert.equal(r.v, label, `${label}: the label is what lands in the box`);
    assert.notEqual(r.s, r.e, `${label}: the caret must NOT be collapsed — that is the bug`);
    assert.equal(r.v.slice(r.s, r.e), ph, `${label}: the placeholder must be selected, ready to type over`);
    assert.deepEqual(r.rows, ['Alpha', 'Beta', 'Gamma'],
      `${label}: a template must not filter — the outline stays as it was`);
    assert.doesNotMatch(r.live, /matching point/,
      `${label}: the app must not deliver a verdict on a string it wrote as a template (said "${r.live}")`);
    assert.ok(r.live.includes(label) && r.live.includes(ph),
      `${label}: and it must say what landed and what to type over (said "${r.live}")`);
  }

  // ── THE 32 OPERATORS, the negative case. Misclassifying one of these is the way this fix breaks:
  // a filter that quietly stops filtering. Every remaining chip must still run at once and leave a
  // collapsed caret at the end of the query.
  const operators = labels.filter(l => !(l in TEMPLATES));
  assert.ok(operators.length >= 30, `the operator half must be non-empty (${operators.length})`);

  // the classification and the door's own name, read off the LIVE dom. A source pin can see the
  // setAttribute call; only this can see whether it reached the element.
  const stamped = await pg.evaluate(() => {
    const ks = [...document.querySelectorAll('#search-hint .sh-row kbd:not([data-doc])')];
    return {
      tmpl: ks.filter(k => k.hasAttribute('data-tmpl')).map(k => k.textContent),
      unnamed: ks.filter(k => !(k.getAttribute('aria-label') || '').trim()).map(k => k.textContent),
      tagAria: ks.find(k => k.textContent === '#tag').getAttribute('aria-label'),
      opAria: ks.find(k => k.textContent === 'is:todo').getAttribute('aria-label'),
    };
  });
  assert.deepEqual(stamped.tmpl.slice().sort(), Object.keys(TEMPLATES).slice().sort(),
    'exactly the template chips carry data-tmpl in the live DOM');
  assert.deepEqual(stamped.unnamed, [], 'every chip keeps an accessible name (P3-1)');
  assert.match(stamped.tagAria, /template/, 'a template chip says so in its accessible name');
  assert.equal(stamped.opAria, 'Add is:todo to the search',
    'and an operator chip keeps the name it always had');

  for (const label of operators) {
    await reset();
    await pick(label);
    const r = await state();
    assert.equal(r.s, r.e, `${label}: a complete operator still leaves the caret collapsed`);
    assert.equal(r.s, r.v.length, `${label}: at the end of the query`);
    assert.match(r.live, /matching point/, `${label}: and it still answers with a count (said "${r.live}")`);
  }

  // ── FOLLOW-THROUGH: typing over the placeholder is what runs the search. Without this the fix
  // would be "the chip does nothing", which is a different defect.
  await reset();
  await pick('key:value');
  await pg.keyboard.type('cost');
  await settle(pg);
  const typed = await state();
  assert.equal(typed.v, 'cost:value', 'typing replaces the selected placeholder, it does not append');
  assert.match(typed.live, /matching point/, 'and once you type, the search runs again');

  // ── STACKING onto a live query: the selection is offset by what is already there, and the
  // running filter survives. A template branch anchored at 0 would select the wrong word here.
  await reset();
  await pg.evaluate(() => { const sb = document.getElementById('search-box'); sb.value = 'Alpha'; applySearch('Alpha'); sb.focus(); });
  await settle(pg);
  await pick('has:key');
  const stacked = await state();
  assert.equal(stacked.v, 'Alpha has:key', 'a chip still stacks onto the query you have built');
  assert.equal(stacked.v.slice(stacked.s, stacked.e), 'key', 'and the placeholder span is offset by it');
  assert.deepEqual(stacked.rows, ['Alpha'], 'the filter that was already running is not disturbed');

  // ── THE KEYBOARD DOOR takes the same branch (P3): Enter on a chip, not just the pointer.
  await reset();
  await pg.evaluate(() => {
    const k = [...document.querySelectorAll('#search-hint .sh-row kbd:not([data-doc])')].find(x => x.textContent === 'var:name');
    k.setAttribute('tabindex', '0'); k.focus();
  });
  await pg.keyboard.press('Enter');
  await settle(pg);
  const kb = await state();
  assert.equal(kb.v.slice(kb.s, kb.e), 'name', 'Enter on a template chip selects the placeholder too');
  assert.deepEqual(kb.rows, ['Alpha', 'Beta', 'Gamma'], 'and it does not filter either');

  // ── THE P1 CLAIM, both surfaces in one page. `#tag` is byte-identical in the legend and in the
  // @ Query dialog's chips; it used to leave [4,4] on one and [1,4] on the other.
  await reset();
  await pick('#tag');
  const fromLegend = await state();
  const fromDialog = await pg.evaluate(() => {
    const inp = document.createElement('input');
    document.body.appendChild(inp);
    inp.value = ''; inp.selectionStart = inp.selectionEnd = 0;
    QUERY_CHIPS.find(c => c.label === '#tag').insert(inp);
    const r = { v: inp.value, s: inp.selectionStart, e: inp.selectionEnd };
    inp.remove(); return r;
  });
  assert.equal(fromLegend.v, fromDialog.v, '#tag produces the same string on both surfaces');
  assert.deepEqual([fromLegend.s, fromLegend.e], [fromDialog.s, fromDialog.e],
    '#tag must leave the same selection on both surfaces — that is the P1 claim');
  await pg.close();
});

// 71. #1514 — the document tab strip advertised the roving pattern in its own comment and
// implemented none of it. Driven, because every symptom is a runtime fact a source pin cannot see:
// Home and End moved NOTHING (16 primitives, re-measured with a genuinely overflowing 30-tab
// strip); the single tab stop never followed focus, so Tab-away-Tab-back always landed on the
// active tab; and all four close buttons were Tab stops — six stops for four documents, GROWING one
// per open document, the first of them a Close button belonging to a tab that was itself -1. The
// growth is the half only a scale case shows, so this drives 4 tabs and 30.
test('#1514 the tab strip is one roving group whose stop follows focus, at any size', { skip: skip() }, async () => {
  const pg = await fresh();
  // The File System Access API is unavailable on file://, so the strip never renders on its own.
  // Seeding workspaceDir + openTabs is the documented repro, not a shortcut past one.
  const seed = (names, active) => pg.evaluate(([ns, a]) => {
    root.children = ['Alpha', 'Beta'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    docLocation.resume({ name: 'MyFolder' });
    openTabs = ns; docLocation.rename(a);
    renderDocTabs();
    const live = document.getElementById('a11y-live'); if (live) live.textContent = '';
  }, [names, active]);
  const label = () => pg.evaluate(() => (document.activeElement.getAttribute?.('aria-label') || '').trim());
  const stops = () => pg.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')]
    .map(t => t.tabIndex).filter(n => n === 0).length);
  const live = () => pg.evaluate(() => (document.getElementById('a11y-live')?.textContent || '').trim());

  const FOUR = ['one.opml', 'two.opml', 'three.opml', 'four.opml'];
  await seed(FOUR, 'two.opml');
  await settle(pg);

  // ── the close buttons are out of the Tab order. This is the growth defect.
  assert.deepEqual(await pg.evaluate(() => [...document.querySelectorAll('.doc-tab-close')].map(b => b.tabIndex)),
    [-1, -1, -1, -1], 'a close button must not be a native Tab stop');

  // ── arrows CLAMP and the single stop follows focus. Both halves fail on the old code: it wrapped,
  // and the tabindexes stayed [-1,0,-1,-1] however far you roved.
  await pg.evaluate(() => document.querySelector('.doc-tab.active').focus());
  assert.equal(await label(), 'Document two (current)', 'precondition: focus starts on the active tab');
  for (const [key, expect] of [
    ['ArrowRight', 'Document three'], ['ArrowRight', 'Document four'],
    ['ArrowRight', 'Document four'],                                    // clamps, does not wrap
    ['ArrowLeft', 'Document three'], ['ArrowLeft', 'Document two (current)'],
    ['ArrowLeft', 'Document one'], ['ArrowLeft', 'Document one'],       // clamps at the other end
    ['Home', 'Document one'], ['End', 'Document four'], ['End', 'Document four'],
  ]) {
    await pg.keyboard.press(key);
    await settle(pg);
    assert.equal(await label(), expect, `${key} must land on ${expect}`);
    assert.equal(await stops(), 1, `${key}: the group must keep exactly one tab stop`);
    assert.equal(await pg.evaluate(() => document.activeElement.tabIndex), 0,
      `${key}: the tab stop must have FOLLOWED focus (Tab away and back lands where you roved)`);
  }

  // ── THE SCALE CASE. Six stops for four documents was the measurement; the fix is a constant.
  // Counting stops by walking Tab is the only honest way to count them.
  const walkStrip = async (n) => {
    await pg.evaluate(() => document.querySelector('#doc-tabs .doc-tab[tabindex="0"]').focus());
    const seen = [];
    for (let i = 0; i < n; i++) {
      await pg.keyboard.press('Tab');
      await settle(pg);
      seen.push(await pg.evaluate(() => document.activeElement.className || document.activeElement.tagName));
      if (!seen[seen.length - 1].includes('doc-tab')) break;
    }
    return seen;
  };
  const after4 = await walkStrip(6);
  assert.equal(after4.filter(x => x.includes('doc-tab-close')).length, 0,
    `no close button may be a Tab stop (walked: ${after4.join(' → ')})`);
  assert.ok(after4[0].includes('doc-tab-add'),
    `from the tab group, the next stop is the + (walked: ${after4.join(' → ')})`);

  const THIRTY = Array.from({ length: 30 }, (_, i) => `doc${i}.opml`);
  await seed(THIRTY, 'doc0.opml');
  await settle(pg);
  assert.ok(await pg.evaluate(() => {
    const s = document.getElementById('doc-tabs');
    return s.scrollWidth > s.clientWidth;
  }), 'precondition: 30 tabs must genuinely overflow the strip');
  assert.equal(await stops(), 1, '30 documents is still ONE tab stop for the group');
  const after30 = await walkStrip(6);
  assert.ok(after30[0].includes('doc-tab-add'),
    `the stop count must not grow with the document count (walked: ${after30.join(' → ')})`);
  // and Home/End still reach the ends of a strip long enough to scroll
  await pg.evaluate(() => document.querySelector('#doc-tabs .doc-tab[tabindex="0"]').focus());
  await pg.keyboard.press('End');
  await settle(pg);
  assert.equal(await label(), 'Document doc29', 'End must reach the last tab of an overflowing strip');
  await pg.keyboard.press('Home');
  await settle(pg);
  assert.equal(await label(), 'Document doc0 (current)', 'and Home the first');

  // ── DELETE is now the keyboard door for closing, so it must land focus and say what happened.
  // Before: focus fell to BODY and the live region stayed empty.
  await seed(FOUR, 'two.opml');
  await settle(pg);
  await pg.evaluate(() => document.querySelector('#doc-tabs .doc-tab').focus());
  await pg.keyboard.press('Delete');
  await settle(pg);
  assert.deepEqual(await pg.evaluate(() => openTabs), ['two.opml', 'three.opml', 'four.opml'],
    'Delete on a tab closes it');
  assert.equal(await label(), 'Document two (current)',
    'focus must land on the tab that slid into the slot, not on <body>');
  assert.equal(await stops(), 1, 'and the restored focus carries the tab stop with it');
  assert.equal(await live(), 'Closed one. 3 documents open.', 'closing announces what went and what is left');

  // ── the last tab: nothing in the strip to focus, so the caret goes back to the document.
  await pg.evaluate(() => {
    openTabs = ['solo.opml']; docLocation.rename('solo.opml'); renderDocTabs();
    const l = document.getElementById('a11y-live'); if (l) l.textContent = '';
    document.querySelector('#doc-tabs .doc-tab').focus();
  });
  await settle(pg);
  await pg.keyboard.press('Delete');
  await settle(pg);
  assert.equal(await live(), 'Closed solo. No documents open.');
  assert.doesNotMatch(await pg.evaluate(() => document.activeElement.tagName), /BODY/,
    'closing the last tab must hand focus back to the document, not strand it on <body>');

  // ── THE NEGATIVE CASE: the keys that already worked still work. Enter opens a tab, and the +
  // is still its own Tab stop (it is not a tab, so it is not in the roving group).
  await seed(FOUR, 'two.opml');
  await settle(pg);
  assert.equal(await pg.evaluate(() => document.querySelector('.doc-tab-add').tabIndex), 0,
    'the + stays a Tab stop of its own');
  await pg.evaluate(() => { window.__opened = null; window.__origSwitch = switchWorkspaceDoc;
    switchWorkspaceDoc = async (n) => { window.__opened = n; return true; }; });
  await pg.evaluate(() => document.querySelectorAll('#doc-tabs .doc-tab')[2].focus());
  await pg.keyboard.press('Enter');
  await settle(pg);
  assert.equal(await pg.evaluate(() => window.__opened), 'three.opml',
    'Enter on a tab still opens that document');
  await pg.close();
});

// 72. #1515 — Escape out of the Capture strip stranded focus on the toolbar button, from TWO
// independent causes (fixing either alone leaves the bug): the Escape closed the strip TWICE, and
// the return target was a stored ELEMENT that a committed capture's render() detached. Both are
// runtime facts. `tests/browser.mjs` had no capture coverage at all, and `tests/test.mjs` pinned
// only that `function closeCapture` exists.
//
// THE FAMILY IS THREE. Driving found `#journal-strip` and `#chronicle-strip` carrying the identical
// element slot: after a committed entry, all three stranded focus on their own toolbar button. They
// share one exit now, and all three are driven here — the fix is only as good as its narrowest
// member.
test('#1515 every toolbar strip hands the caret back to the interrupted edit', { skip: skip() }, async () => {
  const pg = await fresh();
  const STRIPS = [
    { name: 'capture',   open: 'openCaptureDialog',   input: 'cap-input', btn: 'btn-capture' },
    { name: 'journal',   open: 'openJournalStrip',    input: 'jr-input',  btn: 'btn-journal' },
    { name: 'chronicle', open: 'openChronicleStrip',  input: 'chr-input', btn: 'btn-chronicle' },
  ];
  // A clean tree AND a clean nodeMap: a stale map lets a dropped node still resolve, which makes
  // the chrome-return report success over a point that is not rendered. That cost a diagnosis.
  const seed = () => pg.evaluate(() => {
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    root.children = ['Alpha', 'Beta', 'Gamma'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    root.gamelog = { targetId: root.children[2].id };        // the chronicle needs a home point
    buildIndex(root, null); markDirty(); render();
    forgetDocumentCaret();
    pointSelection.clear();
    const l = document.getElementById('a11y-live'); if (l) l.textContent = '';
  });
  const editBeta = () => pg.evaluate(() => {
    const el = document.querySelectorAll('.node-content')[1];
    const n = nodeById(el.dataset.id); enterEdit(el, n); el.focus();
    setCaretByOffset(el, 3);
    return n.id;
  });
  const state = () => pg.evaluate(() => {
    const a = document.activeElement, sel = window.getSelection();
    return {
      tag: a.tagName, id: pointEdit.id,
      caret: (a.classList?.contains('node-content') && sel?.anchorOffset != null) ? sel.anchorOffset : null,
      cursor: document.querySelector('.node-cursor')?.textContent?.trim() ?? null,
      live: (document.getElementById('a11y-live')?.textContent || '').trim(),
    };
  });

  // ── EVERY STRIP × committed and uncommitted. The two causes separate here: uncommitted fails on
  // the double-close alone (the stored element was still connected), committed fails on the
  // detached element alone. A fix for one leaves the other, so both rows have to be green.
  for (const commit of [false, true]) {
    for (const st of STRIPS) {
      await seed();
      await settle(pg);
      const betaId = await editBeta();
      await settle(pg);
      await pg.evaluate((o) => window[o](), st.open);
      await settle(pg);
      assert.equal(await pg.evaluate(() => document.activeElement.id), st.input,
        `${st.name}: precondition -- the strip opened and took the caret`);
      if (commit) {
        await pg.keyboard.type('note');
        await pg.keyboard.press('Enter');
        await settle(pg);
      }
      await pg.keyboard.press('Escape');
      await settle(pg);
      const after = await state();
      const why = `${st.name}, ${commit ? 'after a committed entry' : 'with nothing committed'}`;
      assert.notEqual(after.tag, 'BUTTON', `${why}: focus must not be stranded on the toolbar button`);
      assert.equal(after.id, betaId, `${why}: the interrupted point must be back in edit`);
      assert.equal(after.caret, 3, `${why}: and the caret where it stood, not at 0`);
    }
  }

  // ── the double-close, counted. Uncommitted capture is the case that isolates it.
  await seed();
  await settle(pg);
  await editBeta();
  await settle(pg);
  await pg.evaluate(() => {
    window.__closes = 0;
    const orig = closeCapture;
    window.closeCapture = closeCapture = function () { window.__closes++; return orig.apply(this, arguments); };
    openCaptureDialog();
  });
  await settle(pg);
  await pg.evaluate(() => { window.__closes = 0; });
  await pg.keyboard.press('Escape');
  await settle(pg);
  assert.equal(await pg.evaluate(() => window.__closes), 1,
    'one Escape must close the strip ONCE -- the second pass is what overrode the restored focus');

  // ── NOTHING INTERRUPTED: the Escape blur rung. Not the toolbar button, where the outline arrows
  // never reach (#1512) and Enter re-opens the strip you were leaving.
  await seed();
  await settle(pg);
  await pg.evaluate(() => document.getElementById('btn-capture').click());
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const rung = await state();
  assert.equal(await pg.evaluate(() => document.activeElement === document.body || document.activeElement === vlist), true,
    'with no edit to return to, Escape lands on the blur rung (the tree, #1824)');
  assert.equal(rung.cursor, '▶Alpha', 'and the row cursor is PAINTED, not merely implied');
  assert.equal(rung.live, 'Alpha, 1 of 3', 'and announced with its position');
  await pg.keyboard.press('ArrowDown');
  await settle(pg);
  const moved = await state();
  assert.equal(moved.cursor, '▶Beta', 'and the arrows actually reach it — the point of not parking on the button');

  // ── a remembered point that is OFF SCREEN must not become the cursor. Driven: a collapsed-away
  // point painted nothing and announced a positionless "(empty point)".
  await pg.evaluate(() => {
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    const p = mkNode('Parent'); p.type = 'ul';
    const kid = mkNode('Child'); kid.type = 'ul';
    const sib = mkNode('Sibling'); sib.type = 'ul';
    p.children = [kid]; root.children = [p, sib];
    [p, sib].forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    nodeMap.set(kid.id, kid); parentMap.set(kid.id, p);
    buildIndex(root, null); markDirty(); render();
    forgetDocumentCaret();
    moveRowCursor(kid.id, { silent: true });
    p.collapsed = true; markDirty(); render();
    const l = document.getElementById('a11y-live'); if (l) l.textContent = '';
  });
  await settle(pg);
  assert.equal(await pg.evaluate(() => flatIndex.get(pointSelection.cursor) != null), false,
    'precondition: the remembered point is genuinely off screen');
  await pg.evaluate(() => openCaptureDialog());
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const off = await state();
  assert.equal(off.cursor, '▶1Parent', 'an off-screen point must fall back to the first visible row');
  assert.match(off.live, /Parent, 1 of 2/, 'and be announced with a real position');

  // ── THE NEGATIVE CASE: Escape inside the destination manager still resolves ONE layer out, and
  // leaves the strip open. Making Escape stopPropagation must not collapse the two rungs (P1-3).
  await seed();
  await settle(pg);
  await pg.evaluate(() => { openCaptureDialog(); });
  await settle(pg);
  await pg.evaluate(() => { captureManage = true; renderCaptureStrip(); document.getElementById('cap-input')?.focus(); });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  assert.equal(await pg.evaluate(() => captureManage), false, 'the first Escape closes the manager layer');
  assert.equal(await pg.evaluate(() => document.getElementById('capture-strip').classList.contains('on')), true,
    'and leaves the strip open -- one layer out, not two');
  await pg.close();
});

// 73. #1516 — the touch edit bar's "Insert a pill" button typed a literal '@' and opened nothing at
// any caret past 0, silently and PERMANENTLY (the glued sigil stays in the text, so every later
// keystroke re-fails the same match). UXP-105 shipped it and recorded "Verified: the
// execCommand('@') path opens the insert menu on desktop" — verified at the one caret position
// where it happens to work. `#eb-insert` appeared in no driven check at all: this file had zero
// edit-bar coverage, and the edit bar only exists on a touch viewport, so a desktop page could
// never have caught it.
test('#1516 the touch Insert-a-pill button opens the menu at any caret', { skip: skip() }, async () => {
  const pg = await touchPage();
  const seed = (text) => pg.evaluate((t) => {
    const io = document.getElementById('io-back'); if (io?.classList.contains('on')) closeIo();
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    const n = mkNode(''); n.type = 'ul';
    root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
    buildIndex(root, null); markDirty(); render();
    const el = document.querySelector('.node-content');
    enterEdit(el, n); el.focus();
    if (t) document.execCommand('insertText', false, t);
  }, text);
  // pointerdown+pointerup, because ebBtn acts on pointerup gated on movement slop — a .click()
  // would measure a gesture the bar never receives.
  const tapInsert = () => pg.evaluate(() => {
    const el = document.getElementById('eb-insert');
    const b = el.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  });
  const open = () => pg.evaluate(() => ({
    builder: !!builderState,
    trigger: builderState?.trigger ?? null,
    scrim: document.getElementById('io-back')?.classList.contains('on') ?? false,
  }));

  await seed('Buy milk');
  await settle(pg);
  assert.equal(await pg.evaluate(() => document.getElementById('edit-bar').classList.contains('on')), true,
    'precondition: the edit bar is actually on screen — this door does not exist on a desktop page');

  // ── EVERY caret position, including the two the report did not name. The filed cause was "a word
  // character"; the regex condition is "not whitespace and not }", so punctuation is dead too.
  for (const [text, why] of [
    ['Buy milk', 'after a word character (the filed permanent dead end)'],
    ['Buy milk ', 'after a space (silent at tap, the filed variant B)'],
    ['Buy milk,', 'after punctuation — not named in the report, dead the same way'],
    ['Buy (', 'after an opening bracket'],
    ['', 'at caret 0 — the one position that always worked, and must keep working'],
  ]) {
    await seed(text);
    await settle(pg);
    await tapInsert();
    await settle(pg);
    const o = await open();
    assert.equal(o.builder, true, `"${text}": the insert menu must open — ${why}`);
    assert.equal(o.trigger, '@', `"${text}": and it must be the @ insert menu`);
    assert.equal(o.scrim, true, `"${text}": with its scrim up`);
    await pg.evaluate(() => closeBuilder(true));
    await settle(pg);
  }

  // ── END TO END: the pill has to land as its own token, with the text intact around it. A menu
  // that opens over a mangled `Buy milk@` would satisfy every assertion above and still be wrong.
  await seed('Buy milk');
  await settle(pg);
  await tapInsert();
  await settle(pg);
  await pg.keyboard.press('Enter');                      // first row of the @ menu: Dice roll
  await settle(pg);
  await pg.evaluate(() => {
    const f = [...document.querySelectorAll('#io-card input')].find(i => !i.classList.contains('builder-search'));
    f.focus(); f.value = '2d6'; f.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(pg);
  await pg.evaluate(() => [...document.querySelectorAll('#io-card button')].find(b => /^insert$/i.test(b.textContent.trim()))?.click());
  await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[0].text), 'Buy milk {2d6}',
    'the sigil is stripped, the inserted space survives, and the pill is its own token');
  assert.equal(await pg.evaluate(() => (root.children[0].dice || []).length), 1,
    'and it is a live pill, not literal text');

  // ── THE NEGATIVE CASE. #1108 is why a bare mid-text sigil is suppressed, and the button's escape
  // hatch must not leak to TYPED input: "the harbour master / his son" must still stay prose.
  await seed('Buy milk');
  await settle(pg);
  await pg.evaluate(() => document.execCommand('insertText', false, ' @'));
  await settle(pg);
  assert.equal((await open()).builder, false,
    'typing a bare @ mid-text must STILL open nothing — that is #1108, and the fix must not lift it');
  await pg.evaluate(() => document.execCommand('insertText', false, 'd'));
  await settle(pg);
  assert.equal((await open()).builder, true,
    'and typing on must still recover, exactly as before');
  await pg.evaluate(() => closeBuilder(true));
  await settle(pg);

  // ── the sibling door, unchanged: the quick bar's @ makes a NEW point, so it always landed at 0.
  await seed('');
  await settle(pg);
  await pg.evaluate(() => document.getElementById('qb-insert').click());
  await settle(pg);
  assert.equal((await open()).builder, true, 'the quick-bar insert door still works');

  assert.deepEqual(pageErrors, [], 'no page errors on the touch surface');
  await pg.close();
  await touchCtx.close();
});

// #1880 — the one-time touch tip fired on a 900 ms boot timer, under the first-run Welcome chooser,
// timed out before a starter was picked, and burned its once-only key: a phone user never saw the only
// explanation of the touch gestures. Driven on a FRESH profile, because the bug is the first run.
test('#1880 the touch tip waits for the Welcome chooser, then shows once over the outline', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const pg = await ctx.newPage();
  pageErrors = [];
  pg.on('pageerror', e => pageErrors.push(String(e).split('\n')[0]));
  await pg.goto(APP);
  await waitFn(pg, () => IS_TOUCH && _welcomeOpen && document.getElementById('io-card').contains(document.activeElement), null, 10000);
  const tip = () => pg.evaluate(() => ({ key: localStorage.getItem(TOUCH_HINT_KEY),
    shown: (document.getElementById('flash-hint')?.textContent || '').startsWith('Tip: swipe') }));
  await pg.waitForTimeout(1600);   // well past the boot timer
  assert.deepEqual(await tip(), { key: null, shown: false },
    'under the Welcome chooser the tip neither paints nor spends its once-only key');
  await pg.keyboard.press('Escape');   // Start blank
  await waitFn(pg, () => !_welcomeOpen && (document.getElementById('flash-hint')?.textContent || '').startsWith('Tip: swipe'), null, 5000);
  assert.deepEqual(await tip(), { key: '1', shown: true }, 'once the outline is in view the tip shows, and only then is it keyed');
  assert.deepEqual(pageErrors, [], 'no page errors');
  await ctx.close();
});

// #1881 — a swipe to indent a point nobody was editing ran the Tab path's "focus the moved point"
// contract, so it entered edit and, inside the pointerup's user activation, raised the soft keyboard
// after every swipe. Real CDP touch, so the swipe's own pointer handlers decide the gesture.
test('#1881 a swipe or long-press move on a point not being edited stays out of edit', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    if (_welcomeOpen) closeIo();
    root.children = ['Alpha', 'Beta', 'Gamma'].map(t => mkNode(t));
    buildIndex(root, null); markDirty(); render(); document.activeElement?.blur();
  });
  await settle(pg);
  const cdp = await touchCtx.newCDPSession(pg);
  const swipe = async (text, dx) => {
    const b = await pg.locator('.node-content', { hasText: text }).boundingBox();
    const x = b.x + 60, y = b.y + b.height / 2;
    const at = (type, xx) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: xx, y }] });
    await at('touchStart', x);
    for (let i = 1; i <= 9; i++) await at('touchMove', x + dx * i / 9);
    await at('touchEnd', x + dx);
    await settle(pg);
  };
  const state = () => pg.evaluate(() => ({
    shape: root.children.map(n => n.text + (n.children.length ? '[' + n.children.map(k => k.text).join(',') + ']' : '')),
    editing: document.querySelector('.node-content[data-editing]')?.textContent ?? null,
    editBar: document.getElementById('edit-bar').classList.contains('on'),
  }));
  await swipe('Beta', 90);
  assert.deepEqual(await state(), { shape: ['Alpha[Beta]', 'Gamma'], editing: null, editBar: false },
    'a right swipe indents the point and leaves the outline in display mode');
  await swipe('Beta', -90);
  assert.deepEqual(await state(), { shape: ['Alpha', 'Beta', 'Gamma'], editing: null, editBar: false },
    'a left swipe outdents it, still without entering edit');
  // The sibling door: the long-press bullet menu's Move down is display-mode reshaping on touch too.
  await pg.evaluate(() => {
    const id = root.children[0].id;
    showBulletPopup(id, document.querySelector(`.node-row:has(.node-content[data-id="${id}"]) .bullet`));
    const item = [...document.querySelectorAll('#bpop .cmd-item')].find(el => el.textContent.trim() === 'Move down');
    item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  });
  await settle(pg);
  assert.deepEqual(await state(), { shape: ['Beta', 'Alpha', 'Gamma'], editing: null, editBar: false },
    'the bullet menu Move down reorders without entering edit');
  assert.deepEqual(pageErrors, [], 'no page errors on the touch surface');
  await touchCtx.close();
});

// A generated pill is inline and may span lines. A re-roll made its result inline-block for the pop, so
// the line could break around it and leave the pill's edge as an empty capsule. Sweep widths 1px at a time.
test('grammar fragments: every piece of a generated pill holds words, and a long one still wraps', { skip: skip() }, async () => {
  for (const [device, open] of [['desktop', fresh], ['touch', touchPage]]) {
    const pg = await open();
    await pg.evaluate(() => {
      const line = 'the old lighthouse keeper counted nine ships before the fog came in';
      root.children = [
        'An omen for the evening {owl | owl}.',
        `Omen {${line} | ${line}}.`,
        // At the end of a mixed line the trailing pencil can wrap by itself, unlike before punctuation.
        'Roll {2d6+3}, cost {= 12*4}, stock {gold := 250}, wait {est: 5 to 10}, omen {hare | hare}'
      ].map(t => mkNode(t));   // equal arms: the result is fixed
      buildIndex(root, null); markDirty(); render();
      root.children.forEach(n => promoteInlineShorthand(n));
      buildIndex(root, null); markDirty(); render(); document.activeElement?.blur();
    });
    await settle(pg);
    const seen = await pg.evaluate(() => [...document.querySelectorAll('#outline .node-content .gr-roll')].flatMap((pill, i) => {
      const el = pill.closest('.node-content'), css = el.style.cssText;
      const textRects = n => { const r = document.createRange(); r.selectNodeContents(n); return [...r.getClientRects()].filter(q => q.width > 1); };
      const label = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
      const result = pill.querySelector('.gr-result').firstChild;
      const inside = (q, f) => { const x = (q.left + q.right) / 2, y = (q.top + q.bottom) / 2; return x > f.left && x < f.right && y > f.top && y < f.bottom; };
      const at = w => { el.style.cssText = `flex:none;max-width:none;width:${w}px`; return el.getBoundingClientRect(); };
      const out = ['', 'gr-stale', 'gr-rolled'].map(state => {
        if (state) pill.classList.add(state);
        const fades = +getComputedStyle(result.parentNode).opacity < 1;   // the pop's first frame: opacity shows on inline text, a transform does not
        const left = at(1000).left, fit = Math.round(pill.getBoundingClientRect().right - left);   // the width the short pill just fits
        const [from, to] = i === 1 ? [200, 320] : [fit - 30, fit + 50];
        const empty = [], spill = [], split = new Set(), besideLabel = new Set();
        for (let w = to; w >= from; w--) {
          const box = at(w), frags = [...pill.getClientRects()], words = textRects(result);
          if (frags.some(f => !words.some(q => inside(q, f)))) empty.push(w);
          if (words.some(q => q.right > box.right + 1)) spill.push(w);   // the words, not the cloned border
          split.add(frags.length > 1);
          besideLabel.add((frags[0].top + frags[0].bottom) / 2 < textRects(label)[0].bottom);
        }
        if (state) pill.classList.remove(state);
        return { pill: ['short', 'long', 'terminal'][i], state: state || 'fresh', fades, empty, spill, split: [...split], besideLabel: [...besideLabel] };
      });
      el.style.cssText = css;
      return out;
    }));
    assert.equal(seen.length, 9, 'precondition: all three pills measured fresh, stale and re-rolled');
    for (const r of seen) {
      const who = `${device} ${r.pill} ${r.state}`, long = r.pill === 'long';
      assert.deepEqual(r.empty, [], `${who}: no piece without words, at any width`);
      assert.deepEqual(r.spill, [], `${who}: no words past the text box, at any width`);
      assert.equal(r.fades, r.state === 'gr-rolled', `${who}: only a re-roll fades its result in`);
      assert.deepEqual(r.split, [long], `${who}: only the sentence splits`);
      assert.deepEqual(r.besideLabel, long ? [true] : [true, false],
        `${who}: ${long ? 'the sentence starts on the line it belongs to' : 'the sweep must cross the wrap, or it proved nothing'}`);
    }
    assert.deepEqual(pageErrors, []);
    await pg.context().close();
  }
});

// #1826 — reflow at 320px (WCAG 1.4.10, the 400% case of 1280x1024): a long pill was nowrap and
// pushed the page into horizontal scroll, and the fixed examples banner plus the toolbar left about
// 90px of outline in a 256px-tall view. Measured, because the failure is a layout number.
test('#1826 at 320px a long pill wraps inside the line, and the examples banner scrolls away', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const ctx = await browser.newContext({ viewport: { width: 320, height: 256 } });
  const pg = await bootIn(ctx);
  const r = await pg.evaluate(() => {
    const line = 'the old lighthouse keeper counted nine ships before the fog came in';   // a result long enough to need the wrap
    root.children = ['Total {= 123456789012 * 98765432109 * 1000000}', `Roll {${line} | ${line}}`].map(t => mkNode(t));
    buildIndex(root, null); markDirty(); render();
    root.children.forEach(n => promoteInlineShorthand(n));
    buildIndex(root, null); markDirty(); render(); document.activeElement?.blur();
    return { pills: document.querySelectorAll('#outline .math-roll, #outline .gr-roll').length,
      sw: document.documentElement.scrollWidth };
  });
  assert.equal(r.pills, 2, 'precondition: both long pills rendered');
  assert.ok(r.sw <= 320, `no horizontal scroll at 320px (scrollWidth ${r.sw})`);
  const banner = await pg.evaluate(async () => {
    showExamplesBanner();
    const b = document.getElementById('storage-warn');
    const before = b.getBoundingClientRect().top;
    document.getElementById('outline').style.minHeight = '3000px';
    window.scrollTo(0, 400);
    await new Promise(r => requestAnimationFrame(r));
    return { invite: b.matches('.invite.on'), moved: before - b.getBoundingClientRect().top };
  });
  assert.equal(banner.invite, true, 'precondition: the examples invite is showing');
  assert.equal(banner.moved, 400, 'on a short screen the invite scrolls with the outline instead of pinning over it');
  assert.deepEqual(pg.__errs, [], 'no page errors');
  await ctx.close();
});

// #1884 + #1882 — a landscape phone (640x360). With the soft keyboard up, the toolbar and the edit
// bar left two or three lines of outline, so the toolbar steps aside while the edit bar is up. The
// same phone has no Ctrl key: the undo toast names the ↺ button and the File menu shows no keycaps.
test('#1884 #1882 landscape phone: the toolbar steps aside mid-edit, and undo names the ↺ button', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, hasTouch: true, isMobile: true });
  const pg = await bootIn(ctx);
  const toolbar = () => pg.evaluate(() => ({ bar: document.getElementById('edit-bar').classList.contains('on'),
    toolbar: getComputedStyle(document.getElementById('toolbar')).visibility }));
  await pg.evaluate(() => {
    root.children = ['Alpha', 'Beta', 'Gamma'].map(t => mkNode(t)); buildIndex(root, null); markDirty(); render();
    const c = document.querySelector('.node-content[data-id]'); const n = nodeById(c.dataset.id);
    enterEdit(c, n); c.focus(); updateEditBar();
  });
  assert.deepEqual(await toolbar(), { bar: true, toolbar: 'hidden' }, 'editing: the edit bar is up and the toolbar is out of the way');
  await pg.evaluate(() => { document.activeElement.blur(); updateEditBar(); });
  assert.deepEqual(await toolbar(), { bar: false, toolbar: 'visible' }, 'done editing: the toolbar is back');
  const said = await pg.evaluate(() => {
    deleteNode(root.children[1].id);
    return document.getElementById('flash-hint').textContent;
  });
  assert.match(said, /^Deleted 1 point\. Tap ↺ to undo$/, 'the delete toast names the on-screen undo');
  const caps = await pg.evaluate(() => [...document.querySelectorAll('.cmd-key, #search-key')]
    .filter(k => getComputedStyle(k).display !== 'none').map(k => k.id || k.textContent));
  assert.deepEqual(caps, [], 'no keyboard keycap is shown on a phone');
  assert.deepEqual(pg.__errs, [], 'no page errors');
  await ctx.close();
});

// Driven with real taps: a dispatched pointerup carries no click, and the click is the defect.
test('Done on the phone edit bar only finishes the edit, whatever its tap uncovers', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    root.children = Array.from({ length: 25 }, (_, i) => Object.assign(mkNode('Point ' + i), { props: [{ key: 'cost', val: '12' }] }));
    buildIndex(root); markDirty(); render();
  });
  const line = pg.locator('#outline .node-content').first(), done = pg.locator('#eb-done');
  const after = () => pg.evaluate(() => ({ editing: pointEdit.id, dialog: ioBack.classList.contains('on'), bar: quickBar.classList.contains('on') }));
  const finished = { editing: null, dialog: false, bar: true };

  await line.tap(); await done.tap(); await settle(pg);
  assert.deepEqual(await after(), finished, 'the ? that takes its place is not pressed');

  // Lifted by the on-screen keyboard, the bar uncovers the page instead: here, a property.
  await line.tap(); await settle(pg);
  const under = await pg.evaluate(() => {
    editBar.style.bottom = '280px';
    const d = document.getElementById('eb-done').getBoundingClientRect(), x = d.left + d.width / 2, y = d.top + d.height / 2;
    const chip = [...document.querySelectorAll('#outline .prop-chip')].map(e => e.getBoundingClientRect()).find(b => b.top > y && b.left < x && b.right > x);
    window.scrollBy(0, chip.top + chip.height / 2 - y);
    editBar.style.visibility = 'hidden';
    const hit = document.elementFromPoint(x, y).closest('.prop-chip') != null;
    editBar.style.visibility = '';
    return hit;
  });
  assert.ok(under, 'precondition: a property sits right under Done');
  await done.tap(); await settle(pg);
  assert.deepEqual(await after(), finished, 'the property under the bar does not open');
  await touchCtx.close();
});

test('phone typing: the first letter keeps its line and a late keyboard pan is corrected', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    document.activeElement.blur();
    root.children = [mkNode('')]; buildIndex(root); markDirty(); render();
    showBlankInviteBanner();
  });
  await settle(pg);
  const banner = pg.locator('#storage-warn');
  assert.ok(await banner.isVisible());
  const point = pg.locator('#outline .node-content').first();
  await point.tap(); await settle(pg);
  assert.ok(!await banner.isVisible());
  const top = (await point.boundingBox()).y;
  await pg.keyboard.type('F'); await settle(pg);
  assert.ok(Math.abs((await point.boundingBox()).y - top) < 1);
  assert.equal(await pg.evaluate(() => {
    showRecoveryBanner('save', 'Save a copy', false);
    return storageWarn.offsetHeight > 0;
  }), true, 'never hide a real warning');
  await pg.evaluate(() => {
    hideStorageWarn();
    root.children.push(...Array.from({ length: 60 }, () => mkNode('More')));
    buildIndex(root); markDirty(); render(); focusNode(root.children[0].id);
  });
  await settle(pg);
  await pg.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 330 });
    visualViewport.dispatchEvent(new Event('resize'));
    document.execCommand('insertText', false, 'x');
    window.scrollTo(0, 240);
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 290 });
  });
  await settle(pg);
  const after = await pg.evaluate(() => ({ top: caretRectIn(document.activeElement).top, bar: editBar.getBoundingClientRect().bottom, active: document.activeElement.className, y: scrollY }));
  assert.ok(after.active.includes('node-content') && after.top >= 0 && Math.abs(after.bar - 290) < 1, JSON.stringify(after));
  await pg.evaluate(() => {
    document.execCommand('insertText', false, 'y');
    document.activeElement.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    window.scrollTo(0, 240);
  });
  await settle(pg);
  assert.equal(await pg.evaluate(() => scrollY), 240, 'a swipe after typing cancels the correction');
  assert.deepEqual(pageErrors, []);
});

test('phone rotation: a shrinking keyboard inset still brings the caret above the compact bar', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    const doc = mkRoot();
    doc.children = Array.from({ length: 60 }, () => mkNode('Point'));
    adoptDoc(doc);
    focusNodeAtOffset(root.children[25].id, 3);
  });
  await settle(pg);
  // Deliver the visual resize separately from layout, with no typing to rescue the caret.
  const resize = async (width, height) => {
    await pg.evaluate(([width, height]) => {
      Object.defineProperties(visualViewport, {
        width: { configurable: true, value: width }, height: { configurable: true, value: height }
      });
      visualViewport.dispatchEvent(new Event('resize'));
      if (height === 78) window.scrollBy(0, getSelection().getRangeAt(0).getBoundingClientRect().top - 75);
    }, [width, height]);
    await settle(pg);
    return pg.evaluate(() => {
      const sel = getSelection(), bar = editBar.getBoundingClientRect();
      const caret = sel.getRangeAt(0).getBoundingClientRect();
      return { tight: editBar.classList.contains('eb-tight'), height: bar.height, bottom: bar.bottom,
        focused: document.activeElement.dataset.id === root.children[25].id && sel.isCollapsed &&
          document.activeElement.contains(sel.focusNode), top: caret.top, caretHeight: caret.height, gap: bar.top - caret.bottom };
    });
  };
  await resize(390, 330);
  await pg.setViewportSize({ width: 874, height: 402 });
  const r = await resize(874, 78);
  assert.ok(r.tight && r.height > 0 && r.height <= 46 && Math.abs(r.bottom - 78) <= 1, JSON.stringify(r));
  assert.ok(r.focused && r.caretHeight > 0 && r.top >= -1 && r.gap >= 0, JSON.stringify(r));
  await pg.setViewportSize({ width: 390, height: 844 });
  const p = await resize(390, 330);
  assert.ok(p.focused && !p.tight && p.top >= -1 && p.gap >= 0 && p.height > 0 && Math.abs(p.bottom - 330) <= 1, JSON.stringify(p));
  assert.deepEqual(pageErrors, []);
});

// #1883 — iOS pans the visual viewport over an unshrunk layout viewport for the keyboard. Chromium
// cannot pan one, so the panned viewport is stood in for: with offsetTop 200, a caret at the top
// of the layout viewport is above the screen and keepCaretInView must scroll up to it.
test('#1883 keepCaretInView follows a caret above a panned visual viewport', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const pg = await bootIn(ctx);
  const r = await pg.evaluate(async () => {
    root.children = Array.from({ length: 80 }, (_, i) => mkNode('Point ' + i)); buildIndex(root, null); markDirty(); render();
    window.scrollTo(0, 1200);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const c = [...document.querySelectorAll('.node-content[data-id]')].find(e => e.getBoundingClientRect().top > 70);
    enterEdit(c, nodeById(c.dataset.id)); c.focus({ preventScroll: true });
    getSelection().collapse(c.firstChild || c, 0);
    const top = caretRectIn(c).top, y0 = window.scrollY;
    Object.defineProperty(window, 'visualViewport', { configurable: true,
      value: { offsetTop: 200, height: 300, addEventListener() {}, removeEventListener() {} } });
    keepCaretInView(c);
    return { top, moved: window.scrollY - y0 };
  });
  assert.ok(r.top > 48 && r.top < 200, `precondition: the caret is inside the old [0, height] band but above the panned one (top ${r.top})`);
  assert.ok(Math.abs(r.moved - (r.top - 248)) <= 1, `scrolled up to put the caret 48px into the panned band (moved ${r.moved})`);
  assert.deepEqual(pg.__errs, [], 'no page errors');
  await ctx.close();
});

// Safari can report a nonzero offsetTop while client rects are already
// relative to the visible viewport. Do not apply the keyboard pan twice.
test('#1883 Safari keeps an already visible caret clear of the keyboard after panning', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.setViewportSize({ width: 402, height: 714 });
  const result = await pg.evaluate(async () => {
    root.children = Array.from({ length: 80 }, (_, i) => mkNode('Point ' + i));
    buildIndex(root, null); markDirty(); render();
    window.scrollTo(0, 1109);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const el = [...document.querySelectorAll('#outline .node-content[data-id]')]
      .find(row => row.getBoundingClientRect().top > 180);
    enterEdit(el, nodeById(el.dataset.id)); el.focus({ preventScroll: true });
    getSelection().collapse(el.firstChild || el, 0);
    const start = scrollY, caret = caretRectIn(el);
    Object.defineProperty(window, 'visualViewport', { configurable: true,
      value: { offsetTop: 330, pageTop: start + 0.328125, height: 384,
        addEventListener() {}, removeEventListener() {} } });
    keepCaretInView(el);
    return { start, top: caret.top, bottom: caret.bottom, moved: scrollY - start };
  });
  await pg.context().close();
  assert.ok(result.start > 0 && result.top > 48 && result.bottom < 331 - 48, JSON.stringify(result));
  assert.equal(result.moved, 0, 'the caret already clears both bars');
});

// The keyboard is stood in for by a shorter visual viewport, as above.
test('on a phone a message keeps off the line being typed on, and rises with the keyboard', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.setViewportSize({ width: 360, height: 600 });
  const r = await pg.evaluate(async () => {
    const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const real = window.visualViewport; let kb = 0;
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: { offsetTop: 0, get height() { return innerHeight - kb; }, addEventListener() {}, removeEventListener() {} } });
    const keyboard = async h => { kb = h; real.dispatchEvent(new Event('resize')); await frames(); };
    const tip = 'Tip: to round this number, click the pill and set Decimal places (you can also add a $, %, or unit there).';
    const box = () => document.getElementById('flash-hint').getBoundingClientRect();
    root.children = Array.from({ length: 30 }, (_, i) => mkNode('Point ' + i)); buildIndex(root, null); markDirty(); render();
    document.activeElement.blur(); window.scrollTo(0, 0);
    flashHint(tip); await frames();
    await keyboard(270);
    const raised = innerHeight - 270 - box().bottom, seat = box();
    const row = [...document.querySelectorAll('#outline .node-content')].filter(e => e.getBoundingClientRect().bottom < seat.top).at(-1);
    focusNode(row.dataset.id); await frames();
    const gap = () => { const c = caretRectIn(document.activeElement); return c.top - box().bottom; };
    const moved = gap();   // the tip was already up when the caret arrived on its line
    flashHint(tip); await frames();
    return { raised, moved, fresh: gap(), ceiling: box().top - document.getElementById('toolbar').getBoundingClientRect().bottom, editing: document.activeElement.className };
  });
  assert.match(r.editing, /node-content/);
  assert.ok(r.raised >= 0, `the message is above the keyboard (${r.raised}px)`);
  assert.ok(r.moved >= 7, `a message already showing moves off the line (${r.moved}px)`);
  assert.ok(r.fresh >= 7, `a new one appears clear of it (${r.fresh}px)`);
  assert.ok(r.ceiling >= 0, `and it stays below the toolbar (${r.ceiling}px)`);
  await touchCtx.close();
});

browserModules.register('capture', registerCaptureTests, { skip, fresh, settle });

// #1582: an empty slot is a positional null (slot N = inboxes[N-1]). toOpml wrote the nulls and
// fromOpml filtered them out, so after Save and Open the inbox set as 3 answered to 1: the chord for
// 3 captured to the top level and the chord for 1 captured into a point nobody had made inbox 1.
// Driven through the real chords and the real Save/Open code, with only the file picker faked.
test('#1582 an inbox set past an empty slot keeps its number through Save and Open', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    window.__disk = null;
    const handle = { name: 'inboxes.opml', kind: 'file',
      async createWritable() { let buf = ''; return { async write(t) { buf += t; }, async close() { window.__disk = buf; } }; },
      async getFile() { return new File([window.__disk], 'inboxes.opml', { type: 'text/x-opml' }); },
      async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; } };
    window.showSaveFilePicker = async () => handle;
    window.showOpenFilePicker = async () => [handle];
    root.children = ['Alpha', 'Beta', 'Gamma'].map(t => mkNode(t));
    root.inboxes = [];
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
  await pg.evaluate(() => {
    const el = [...document.querySelectorAll('.node-content[data-id]')].find(e => nodeById(e.dataset.id).text === 'Gamma');
    const n = nodeById(el.dataset.id); enterEdit(el, n); el.focus();
  });
  await settle(pg);
  await pg.keyboard.press('Control+Alt+Digit3');
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const slots = () => pg.evaluate(() => (root.inboxes || []).map(id => (id ? nodeById(id)?.text ?? '(gone)' : null)));
  assert.deepEqual(await slots(), [null, null, 'Gamma'], 'precondition: the chord set inbox 3 and left 1 and 2 empty');

  await pg.keyboard.press('Control+s');
  await settle(pg);
  assert.match(await pg.evaluate(() => window.__disk || ''), /<_inboxes>\[null,null,&quot;[^&]+&quot;\]<\/_inboxes>/,
    'the file keeps the empty slots');
  await pg.keyboard.press('Control+o');
  await settle(pg);
  assert.equal(await pg.evaluate(() => docLocation.name), 'inboxes.opml', 'the document was reopened from the file');
  assert.deepEqual(await slots(), [null, null, 'Gamma'], 'and inbox 3 is still inbox 3 after the reopen');

  // The user-visible half: what each capture chord now targets. Nothing is current, so an empty
  // slot cannot adopt a point and has to say it is empty.
  const idle = () => pg.evaluate(() => { pointSelection.clear(); document.activeElement?.blur?.(); });
  const chip = () => pg.evaluate(() => document.querySelector('.cap-dest-name-btn')?.textContent.trim() ?? null);
  await idle();
  await pg.keyboard.press('Control+Shift+Digit3');
  await settle(pg);
  assert.equal(await chip(), '3 Gamma', 'the chord for inbox 3 names Gamma');
  await pg.keyboard.type('milk', { delay: 5 });
  await pg.keyboard.press('Enter');
  await settle(pg);
  assert.deepEqual(await pg.evaluate(() => root.children.map(c => c.text + '[' + c.children.map(k => k.text).join(',') + ']')),
    ['Alpha[]', 'Beta[]', 'Gamma[milk]'], 'and a capture through it lands in Gamma');
  await pg.keyboard.press('Escape');
  await settle(pg);
  await idle();
  await pg.keyboard.press('Control+Shift+Digit1');
  await settle(pg);
  assert.equal(await chip(), 'top level', 'the chord for inbox 1 still has no inbox, as before the save');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1582 census: every field toOpml SAVES must come back from fromOpml exactly as it went in. The
// fields are read out of toOpml's own source, so a field the save path learns to write fails here
// until it has a sample and survives the trip. Each sample must also CHANGE the file, or a sample the
// writer skips as a default would pass the round trip by never being written.
test('#1582 census: every document and point field toOpml saves comes back from fromOpml as it went in', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    const src = toOpml.toString();
    const fields = re => [...new Set([...src.matchAll(re)].map(m => m[1]))];
    const docFields = fields(/\br\.([A-Za-z_]\w*)/g), pointFields = fields(/\bn\.([A-Za-z_]\w*)/g);
    const cal = normalizeCalendar({ name: 'Harptos', months: [{ name: 'Hammer', days: 30 }, { name: 'Alturiak', days: 30 }] });
    const kid = mkNode('Kid'); kid.id = 'census-kid';
    const DOC = {
      text: 'Census & <title>', footnotes: [{ id: 'f1', text: 'Source & "quote"' }], savedSearches: ['#tag', 'is:todo'],
      templates: [{ name: 'Weekly', node: { text: 'T', children: [] } }],
      inboxes: [null, null, 'census-pt'],   // the sparse list #1582 lost; a dense one hides the bug
      plugins: [{ id: 'pack1', name: 'Pack' }],
      appearance: normalizeAppearance({ tags: { urgent: APPEARANCE_COLORS[0] }, props: { cost: APPEARANCE_ICONS[0] } }),
      calendar: cal, calendars: { harptos: cal }, gamelog: { targetId: 'census-kid', calendarId: 'harptos', cursor: 3 },
      units: normalizeUnits({ gp: { dim: 'coin', ratio: 1 }, sp: { dim: 'coin', ratio: 0.1 } }),
      docId: 'census-doc', seed: 1582, journal: { mode: 'file', targetId: 'census-kid' },
      rollLog: { on: true, targetId: 'census-kid' }, allowWebImages: true,
      xhead: { _boards: '[1]' },   // #1842: a newer build's head element, kept verbatim
    };
    const POINT = {
      id: 'census-pt', text: 'Census & "point" <b>', type: 'todo', checked: true, collapsed: true, folded: true, cards: true, noexport: true,
      note: 'a note\nwith a second line', props: [{ key: 'cost', val: '5' }],
      dice: [{ key: 'd1', expr: '2d6' }], markov: [{ key: 'm1' }], math: [{ key: 'x1', expr: '1+1' }], vars: [{ key: 'v1', name: 'hp', expr: '10' }],
      grammar: [{ key: 'g1' }], est: [{ key: 'e1' }], seq: [{ key: 's1' }], query: [{ key: 'q1', expr: 'is:todo' }],
      colW: [null, 120], colRole: [null, 'title'], colFmt: [null, { decimals: 2 }],   // sparse too, the same shape as inboxes
      qbase: { expr: 'is:todo', cols: [{ name: 'Title', field: 'title' }] }, varbase: { name: 'stats' },
      view: { kind: 'board', groupBy: 1 }, baseRows: 5,
      xattrs: { _gallery: '{"kind":"wall"}' },   // #1842: a newer build's attribute, kept verbatim
    };
    const build = (docOverride = {}, pointOverride = {}) => {
      const d = mkRoot();
      const p = mkNode(''); Object.assign(p, POINT, pointOverride); p.children = [kid];
      Object.assign(d, DOC, docOverride); d.children = [p];
      return d;
    };
    const file = d => toOpml(d).replace(/<dateModified>.*?<\/dateModified>/, '');
    const full = build(), written = file(full);
    const back = fromOpml(toOpml(full)), backPt = back.children[0];
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const out = { docFields, pointFields, docSamples: Object.keys(DOC).concat('children'), pointSamples: Object.keys(POINT).concat('children'),
      unwritten: [], trips: [] };
    for (const k of Object.keys(DOC)) {
      if (same(file(build({ [k]: mkRoot()[k] })), written)) out.unwritten.push('document.' + k);
      out.trips.push({ field: 'document.' + k, sent: JSON.stringify(full[k]), got: JSON.stringify(back[k]) });
    }
    for (const k of Object.keys(POINT)) {
      if (same(file(build({}, { [k]: mkNode('')[k] })), written)) out.unwritten.push('point.' + k);
      out.trips.push({ field: 'point.' + k, sent: JSON.stringify(full.children[0][k]), got: JSON.stringify(backPt[k]) });
    }
    out.kid = backPt.children.map(c => c.id + ':' + c.text);
    return out;
  });
  // sized first: an enumeration that silently went empty would classify nothing and pass
  assert.ok(r.docFields.length >= 15 && r.pointFields.length >= 20, `the field scan found ${r.docFields.length} document and ${r.pointFields.length} point fields`);
  const unclassified = (have, samples) => have.filter(k => !samples.includes(k));
  assert.deepEqual(unclassified(r.docFields, r.docSamples), [], 'toOpml saves a document field this census has no sample for: add one to DOC');
  assert.deepEqual(unclassified(r.pointFields, r.pointSamples), [], 'toOpml saves a point field this census has no sample for: add one to POINT');
  assert.deepEqual(r.docSamples.filter(k => !r.docFields.includes(k)), [], 'a DOC sample names a field toOpml no longer saves');
  assert.deepEqual(r.pointSamples.filter(k => !r.pointFields.includes(k)), [], 'a POINT sample names a field toOpml no longer saves');
  assert.deepEqual(r.unwritten, [], 'each sample must change the file, or its round trip proves nothing');
  assert.equal(r.trips.length, r.docSamples.length + r.pointSamples.length - 2, 'one round trip per sample');
  for (const t of r.trips) assert.deepEqual(JSON.parse(t.got ?? 'null'), JSON.parse(t.sent), `${t.field} must survive Save and Open`);
  assert.deepEqual(r.kid, ['census-kid:Kid'], 'children: the point keeps its child');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1746 wide OPML round-trips flat lists and late nested points', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    for (const withChild of [false, true]) {
      const count = withChild ? 1001 : 1002;
      const points = Array.from({ length: count }, (_, i) => `Point ${i}`);
      const reopened = await pg.evaluate(({ points, withChild }) => {
        const doc = mkRoot();
        doc.children = points.map(text => mkNode(text));
        if (withChild) doc.children.at(-1).children = [mkNode('Nested point')];
        return fromOpml(toOpml(doc)).children.map(point => [point.text, point.children.map(child => child.text)]);
      }, { points, withChild });
      assert.deepEqual(reopened, points.map((text, i) => [text, withChild && i === count - 1 ? ['Nested point'] : []]));
    }
    assert.deepEqual(pageErrors, []);
  } finally { await pg.close(); }
});

test('#1746 OPML still rejects excessive nesting', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await assert.rejects(pg.evaluate(() => {
      const count = MAX_OPML_DEPTH + 2; // The first outline is at depth zero.
      return fromOpml('<opml version="2.0"><body>' + '<outline text="Point">'.repeat(count)
        + '</outline>'.repeat(count) + '</body></opml>');
    }), /Document nesting is too deep \(over 1000 levels\)/);
    assert.deepEqual(pageErrors, []);
  } finally { await pg.close(); }
});

// 75. #1518 — `#fn-panel` docked at `bottom:0` under the opaque (z-640) touch quick bar, so the
// whole footnote editor was invisible: 53px overlap, the panel's only interactive row entirely
// inside the bar, and `elementFromPoint` on that row returning `qb-capture`. The editor was FOCUSED
// the whole time and typing reached the model, so nothing errored and no unit pin could see it —
// this is geometry, and geometry only exists on a real touch viewport with the bar rendered.
test('#1518 the footnote panel sits ON the touch quick bar, not under it', { skip: skip() }, async () => {
  for (const vp of [{ width: 390, height: 844 }, { width: 768, height: 1024 }]) {
    const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
    await pg.goto(APP);
    await pg.waitForSelector('#outline', { timeout: 10000 });
    await dismissWelcomeByKey(pg);
    await pg.evaluate(() => {
      nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
      const n = mkNode('A claim worth citing[^src1]'); n.type = 'ul';
      root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
      buildIndex(root, null); markDirty(); render();
    });
    await settle(pg);
    await pg.evaluate(() => {
      const m = document.querySelector('.fn-ref');
      m.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      m.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await settle(pg);

    const g = await pg.evaluate(() => {
      const r = (id) => { const e = document.getElementById(id); const b = e.getBoundingClientRect();
        return { on: e.classList.contains('on'), top: b.top, bottom: b.bottom, inline: e.style.bottom || null }; };
      const key = document.querySelector('#fn-panel .fn-key').getBoundingClientRect();
      const hit = document.elementFromPoint(40, key.top + key.height / 2);
      return { fn: r('fn-panel'), qb: r('quick-bar'), qbarH: getComputedStyle(document.documentElement).getPropertyValue('--qbar-h').trim(),
               hitInPanel: !!hit?.closest('#fn-panel'), hitId: hit ? (hit.id || hit.className) : null,
               ae: document.activeElement.className || document.activeElement.tagName };
    });
    const at = `${vp.width}x${vp.height}`;
    assert.equal(g.fn.on, true, `${at}: precondition — tapping the marker opens the panel`);
    assert.equal(g.qb.on, true, `${at}: precondition — the touch quick bar is up`);
    assert.ok(g.fn.bottom <= g.qb.top + 0.5,
      `${at}: the panel must sit ON the bar, not under it (overlap ${g.fn.bottom - g.qb.top}px)`);
    assert.equal(g.fn.inline, g.qbarH,
      `${at}: and it must lift by exactly the bar's own published height`);
    // the tap target is the half that was inoperable: the user sees the bar and taps what they see.
    assert.equal(g.hitInPanel, true,
      `${at}: the footnote row must hit-test to itself, not to the bar (got ${g.hitId})`);
    assert.match(g.ae, /fn-content/, `${at}: and the editor is still focused, as it always was`);

    // ── THE NEGATIVE CASE, and the reason this is a MAX rather than a sum: with a software
    // keyboard up, `position:fixed` keeps the bar at the LAYOUT viewport bottom, behind the
    // keyboard. Adding its height would float the panel 53px above the keyboard instead of on it.
    const lifted = await pg.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, get() { return 544; } });
      syncFnPanelBottom();
      const p = document.getElementById('fn-panel');
      return { inline: p.style.bottom, bottom: p.getBoundingClientRect().bottom };
    });
    await settle(pg);
    assert.equal(lifted.inline, (vp.height - 544) + 'px',
      `${at}: with the keyboard up the panel clears the KEYBOARD, and does not also add the hidden bar`);
    assert.ok(Math.abs(lifted.bottom - 544) < 1,
      `${at}: which puts it flush on the visual viewport's floor`);

    assert.deepEqual(errs, [], `${at}: no page errors`);
    await pg.close();
    await ctx.close();
  }

  // ── DESKTOP IS UNTOUCHED: no touch bar, so the floor is 0 and the panel docks flush as before.
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('A claim worth citing[^src1]')];
    root.children[0].type = 'ul';
    buildIndex(root); markDirty(); render();
  });
  await settle(pg);
  await pg.evaluate(() => {
    const m = document.querySelector('.fn-ref');
    m.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    m.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await settle(pg);
  const desk = await pg.evaluate(() => {
    const p = document.getElementById('fn-panel');
    return { on: p.classList.contains('on'), inline: p.style.bottom, qb: document.getElementById('quick-bar').classList.contains('on') };
  });
  assert.equal(desk.qb, false, 'precondition: no quick bar on a desktop page');
  assert.equal(desk.on, true, 'the panel still opens');
  assert.equal(desk.inline, '0px', 'and still docks flush — the fix costs desktop nothing');
  await pg.close();
});

test('#1553 backlinks and variables panels stay above the visual viewport keyboard floor', { skip: skip() }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
  await pg.goto(APP);
  await pg.waitForSelector('#outline', { timeout: 10000 });
  await dismissWelcomeByKey(pg);
  await pg.evaluate(() => {
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    const target = mkNode('Claim [^fnA]');
    const source = mkNode(`Source [[#${target.id}]]`);
    root.children = [target, source];
    root.footnotes = [{ id: 'fnA', text: 'A supporting source with enough detail to make the footnote panel measurable.' }];
    for (const n of root.children) { nodeMap.set(n.id, n); parentMap.set(n.id, root); }
    buildIndex(root, null); markDirty(); render();
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, get() { return 544; } });
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  await settle(pg);

  const floor = () => pg.evaluate(() => window.visualViewport.offsetTop + window.visualViewport.height);
  const box = (selector) => pg.locator(selector).boundingBox();
  const targetId = await pg.evaluate(() => root.children[0].id);

  await pg.evaluate((id) => openVarPanel(), targetId);
  await settle(pg);
  let floorY = await floor();
  let vars = await box('#var-panel');
  assert.ok(vars, 'the Variables panel opened');
  assert.ok(vars.y + vars.height <= floorY + 0.5,
    `Variables panel must end above the visual viewport floor ${floorY}, got ${JSON.stringify(vars)}`);
  await pg.evaluate(() => closeVarPanel());

  await pg.evaluate((id) => { showFnPanel(id); showBlPanel(id); }, targetId);
  await settle(pg);
  floorY = await floor();
  const fn = await box('#fn-panel');
  const bl = await box('#bl-panel');
  assert.ok(fn && bl, 'the footnotes and backlinks panels opened');
  assert.ok(fn.y + fn.height <= floorY + 0.5,
    `Footnotes panel must end above the visual viewport floor ${floorY}, got ${JSON.stringify(fn)}`);
  assert.ok(bl.y + bl.height <= fn.y + 0.5,
    `Backlinks panel must stack above the footnotes panel, got backlinks ${JSON.stringify(bl)} and footnotes ${JSON.stringify(fn)}`);
  assert.ok(Math.abs((bl.y + bl.height) - (floorY - fn.height)) < 1,
    `Backlinks panel must stack by the footnotes height above the shared floor, got backlinks ${JSON.stringify(bl)}, footnotes ${JSON.stringify(fn)}, floor ${floorY}`);
  assert.deepEqual(errs, []);
  await pg.close();
  await ctx.close();
});
// Chromium ends a field's undo step when any node on the page is removed, so what autosave repaints is part of it.
test('autosave landing in the middle of a draft leaves it one undo step, in every strip', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const [open, id] of [['openCaptureDialog', 'cap-input'], ['openJournalStrip', 'jr-input'], ['openChronicleStrip', 'chr-input']]) {
    await pg.evaluate(o => { closeCapture(); closeJournalStrip(); closeChronicleStrip(); captureDraft = journalDraft = chronicleDraft = '';
      root.children = [mkNode('One'), mkNode('Two')]; root.gamelog = { targetId: root.children[1].id }; buildIndex(root, null); render(); flushPendingAutosave(); window[o](); }, open);
    await waitFn(pg, i => document.activeElement.id === i, id);
    const box = () => pg.evaluate(i => { const e = document.getElementById(i); return [e.value, root.children.length, undoStack.length]; }, id);
    const [, points, steps] = await box();
    const said = () => pg.evaluate(() => document.querySelector('#save-status .ss-text').textContent);
    const was = await pg.evaluate(() => { markDirty(); return document.querySelector('#save-status .ss-text').textContent; });   // together: the real timer may land first on a slow machine
    await pg.keyboard.type('half ');
    await pg.evaluate(() => flushPendingAutosave());   // the write the 800 ms timer makes, at its worst moment
    await waitFn(pg, () => !_savePending);
    assert.notEqual(await said(), was, `${id}: precondition, the label was repainted meanwhile`);
    await pg.keyboard.type('a thought');
    await pg.keyboard.press('Control+z');
    assert.deepEqual(await box(), ['', points, steps], `${id}: one Ctrl+Z takes back the draft, and no point`);
    await pg.keyboard.press('Control+Shift+z');
    assert.deepEqual(await box(), ['half a thought', points, steps], `${id}: and redo brings all of it back`);
  }
  // A page translator wraps the words in an element of its own; the label must still tell the truth.
  const label = await pg.evaluate(() => { const at = document.querySelector('#save-status .ss-text'), f = document.createElement('font'); f.textContent = 'Guardado'; at.replaceChildren(f);
    markDirty(); const saving = at.textContent; flushPendingAutosave(); return [saving]; });
  await waitFn(pg, () => !_savePending);
  label.push(await pg.evaluate(() => document.querySelector('#save-status .ss-text').textContent));
  assert.ok(!label.includes('Guardado') && label[0] !== label[1], 'the label follows the state: ' + label.join(' / '));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// 76. #1519 — all THREE transient strips carried the same blanket `else if (e.key !== 'Tab')
// e.stopPropagation()`, which swallowed every global chord. Measured on each: after a commit,
// Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y were total no-ops while the commit sat on `undoStack`, and
// Ctrl+Shift+I could not close the strip it had opened. Driven because the finding is what the
// KEY does — a source pin sees the listener and not the swallow.
//
// The negative half is the reason this is an allow-list rather than "forward every chord": the
// global handler claims Ctrl+V whenever `pointEdit.id == null` (always, inside a strip) and
// Ctrl+C / Ctrl+X whenever points are selected. Those four are driven too.
test('#1519 undo reaches the document from inside a strip, and the text chords stay in the box', { skip: skip() }, async () => {
  const pg = await fresh();
  const STRIPS = [
    { name: 'capture',   open: 'openCaptureDialog',  input: 'cap-input' },
    { name: 'journal',   open: 'openJournalStrip',   input: 'jr-input' },
    { name: 'chronicle', open: 'openChronicleStrip', input: 'chr-input' },
  ];
  const seed = (selectPoints) => pg.evaluate((sel) => {
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    root.children = ['Alpha', 'Beta', 'Gamma'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    root.gamelog = { targetId: root.children[2].id }; root.inboxes = [];
    ['closeCapture', 'closeJournalStrip', 'closeChronicleStrip'].forEach(f => { try { window[f](); } catch (_) {} });
    undoStack.length = 0; redoStack.length = 0; nodeClipboard = null;
    buildIndex(root, null); markDirty(); render();
    if (sel) { pointSelection.clear(); root.children.forEach(x => pointSelection.toggle(x.id)); updateSelVisuals(); }
  }, !!selectPoints);
  const st = () => pg.evaluate(() => ({
    n: root.children.length, undo: undoStack.length, redo: redoStack.length,
    ae: document.activeElement.id || document.activeElement.tagName,
    val: document.querySelector('#capture-strip .cap-input, #journal-strip .cap-input, #chronicle-strip .cap-input')?.value ?? null,
    open: ['capture', 'journal', 'chronicle'].filter(k => document.getElementById(k + '-strip')?.classList.contains('on')),
    clip: !!nodeClipboard,
  }));

  // ── EVERY strip: a committed entry must be undoable without leaving the strip.
  for (const s of STRIPS) {
    await seed();
    await settle(pg);
    await pg.evaluate((o) => window[o](), s.open);
    await settle(pg);
    assert.equal(await pg.evaluate(() => document.activeElement.id), s.input,
      `${s.name}: precondition — the strip took the caret`);
    await pg.keyboard.type('wrong list entirely');
    await pg.keyboard.press('Enter');
    await settle(pg);
    const committed = await st();
    assert.ok(committed.undo >= 1, `${s.name}: precondition — the commit is on the undo stack`);

    await pg.keyboard.press('Control+z');
    await settle(pg);
    const undone = await st();
    assert.equal(undone.undo, committed.undo - 1,
      `${s.name}: Ctrl+Z must reach the DOCUMENT stack, not vanish into the strip`);
    assert.equal(undone.redo, committed.redo + 1, `${s.name}: and land on the redo stack`);
    assert.deepEqual(undone.open, [s.name], `${s.name}: the strip stays open through an undo`);
    assert.equal(undone.ae, s.input, `${s.name}: and keeps the caret`);

    await pg.keyboard.press('Control+Shift+z');
    await settle(pg);
    assert.equal((await st()).undo, committed.undo, `${s.name}: Ctrl+Shift+Z redoes`);
    await pg.keyboard.press('Control+z');
    await settle(pg);
    await pg.keyboard.press('Control+y');
    await settle(pg);
    assert.equal((await st()).undo, committed.undo, `${s.name}: and Ctrl+Y is the other redo spelling`);
  }

  // ── MID-DRAFT the box keeps its own undo. This is the behaviour a blanket forward destroys:
  // Ctrl+Z would undo a POINT while the user meant "take back what I just typed".
  await seed();
  await settle(pg);
  await pg.evaluate(() => openCaptureDialog());
  await settle(pg);
  await pg.keyboard.type('half a thought');
  await settle(pg);
  const drafted = await st();
  assert.equal(drafted.val, 'half a thought');
  await pg.keyboard.press('Control+z');
  await settle(pg);
  const afterDraftUndo = await st();
  assert.equal(afterDraftUndo.val, '', 'mid-draft Ctrl+Z is native TEXT undo');
  assert.equal(afterDraftUndo.n, drafted.n, 'and it must not touch the document');
  assert.equal(afterDraftUndo.undo, drafted.undo, 'nor the undo stack');

  // ── SYMPTOM B: the strip's own toggle closes it from inside, as §3 says it does.
  await seed();
  await settle(pg);
  await pg.evaluate(() => openCaptureDialog());
  await settle(pg);
  assert.deepEqual((await st()).open, ['capture'], 'precondition: the chord opened it');
  await pg.keyboard.press('Control+Shift+i');
  await settle(pg);
  const toggled = await st();
  assert.deepEqual(toggled.open, [], 'the same chord must close it from inside');
  assert.notEqual(toggled.ae, 'cap-input', 'and focus leaves the strip');

  // ── THE NEGATIVE CASE: the four chords the global handler would misfire on stay in the textarea.
  for (const [chord, check] of [
    ['Control+a', async () => {
      const r = await pg.evaluate(() => { const i = document.getElementById('cap-input'); return [i.selectionStart, i.selectionEnd, i.value.length]; });
      assert.deepEqual([r[0], r[1]], [0, r[2]], 'Ctrl+A selects the BOX TEXT, not the points');
    }],
    ['Control+c', async () => assert.equal((await st()).clip, false, 'Ctrl+C must not copy the selected POINTS')],
    ['Control+x', async () => {
      const r = await st();
      assert.equal(r.n, 3, 'Ctrl+X must not cut the selected points out of the document');
      assert.equal(r.val, '', 'it cuts the text');
    }],
    ['Control+v', async () => assert.equal((await st()).n, 3, 'Ctrl+V must not paste POINTS into the outline')],
  ]) {
    await seed(true);                       // points selected: the state that arms Ctrl+C / Ctrl+X
    await settle(pg);
    // the point clipboard is loaded ONLY for the paste case — it is Ctrl+V's precondition, and
    // pre-loading it for Ctrl+C would make "did it copy points" unmeasurable.
    await pg.evaluate((v) => { if (v) nodeClipboard = [mkNode('PASTED POINT')]; openCaptureDialog(); }, chord === 'Control+v');
    await settle(pg);
    await pg.keyboard.type('draft text');
    await settle(pg);
    if (chord !== 'Control+a') { await pg.keyboard.press('Control+a'); await settle(pg); }
    await pg.keyboard.press(chord);
    await settle(pg);
    await check();
  }
  await pg.close();
});

test('Narrow File status keeps the save instructions after a long name', { skip: skip() }, async () => {
  const pg = await touchPage();
  try {
    await pg.setViewportSize({ width: 320, height: 568 });
    await pg.evaluate(() => {
      openFileMenu();
      document.getElementById('fm-status').textContent = fmStatusLine({
        fileName: 'Quarterly'.repeat(14) + '.opml', route: 'pick', folder: false
      });
    });
    await settle(pg);
    const status = await pg.locator('#fm-status').evaluate(el => ({
      text: el.textContent, clipped: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight
    }));
    assert.match(status.text, /to save back to it$/);
    assert.equal(status.clipped, false);
  } finally { await touchCtx.close(); }
});

test('Reopening commands while zoomed does not reuse an old keyboard size', { skip: skip() }, async () => {
  const pg = await touchPage();
  try {
    await pg.evaluate(() => launchBuilder());
    await settle(pg);
    const bounds = () => pg.locator('.builder-wrap').boundingBox();
    const initial = await bounds();
    await pg.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 300 });
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 24 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.ok((await bounds()).height < initial.height);
    await pg.keyboard.press('Escape');
    await settle(pg);
    await pg.evaluate(() => {
      delete visualViewport.height;
      delete visualViewport.offsetTop;
      Object.defineProperty(visualViewport, 'scale', { configurable: true, value: 2 });
      visualViewport.dispatchEvent(new Event('resize'));
      launchBuilder();
    });
    await settle(pg);
    assert.deepEqual(await bounds(), initial);
  } finally { await touchCtx.close(); }
});

test('Landscape commands keep focused actions above a panned keyboard', { skip: skip() }, async () => {
  const pg = await touchPage();
  try {
    await pg.setViewportSize({ width: 640, height: 360 });
    await pg.evaluate(() => launchBuilder());
    await settle(pg);
    const initial = await pg.locator('.builder-wrap').boundingBox();
    await pg.locator('.builder-search').fill('link');
    await pg.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 260 });
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 24 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await pg.locator('.builder-item').filter({ has: pg.locator('.cmd-label', { hasText: /^Link$/i }) }).first().click();
    await pg.keyboard.press('ArrowRight');
    for (const selector of ['#bf-url', '#bf-text', '.builder-form-cancel', '.builder-form-submit', '.guide-close']) {
      await settle(pg);
      assert.ok(await pg.locator('.builder-wrap ' + selector).evaluate(el => {
        const r = el.getBoundingClientRect(), { offsetTop, height } = visualViewport;
        return document.activeElement === el && r.top >= offsetTop && r.bottom <= offsetTop + height &&
          el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }), selector + ' is focused and reachable');
      if (selector !== '.guide-close') await pg.keyboard.press('Tab');
    }
    await pg.evaluate(() => {
      delete visualViewport.height;
      delete visualViewport.offsetTop;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await settle(pg);
    assert.deepEqual(await pg.locator('.builder-wrap').boundingBox(), initial);
  } finally { await touchCtx.close(); }
});

test('Narrow commands keep list and detail reachable above the keyboard', { skip: skip() }, async () => {
  const pg = await touchPage();
  try {
    await pg.setViewportSize({ width: 320, height: 640 });
    await pg.evaluate(() => {
      launchBuilder();
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 364 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await settle(pg);
    const bounds = () => pg.evaluate(() => {
      const rect = sel => document.querySelector(sel).getBoundingClientRect();
      const list = rect('.builder-nav'), detail = rect('.builder-pane');
      return [list.width >= 290, list.height >= 60, list.bottom <= detail.top + 1,
        detail.height >= 100, detail.bottom <= visualViewport.height + visualViewport.offsetTop];
    });
    assert.deepEqual(await bounds(), Array(5).fill(true), 'list and detail fit together');
    await pg.evaluate(() => {
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 52 });
      visualViewport.dispatchEvent(new Event('scroll'));
    });
    await settle(pg);
    assert.equal(await pg.locator('#io-card').evaluate(el => Math.round(el.getBoundingClientRect().top)), 60);
    const beforeZoom = await pg.locator('.builder-wrap').evaluate(el => el.clientHeight);
    await pg.evaluate(() => {
      Object.defineProperty(visualViewport, 'scale', { configurable: true, value: 1.5 });
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 242 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.equal(await pg.locator('.builder-wrap').evaluate(el => el.clientHeight), beforeZoom, 'pinching is not a keyboard resize');
    await pg.evaluate(() => {
      delete visualViewport.scale;
      delete visualViewport.offsetTop;
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 364 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    const search = pg.locator('.builder-search');
    await search.fill('link');
    const item = pg.locator('.builder-item').filter({ has: pg.locator('.cmd-label', { hasText: /^Link$/i }) }).first();
    await item.click({ timeout: 3000 });
    await settle(pg);
    assert.deepEqual(await bounds(), Array(5).fill(true), 'form and list both fit');
    await pg.keyboard.press('ArrowRight');
    assert.ok(await pg.evaluate(() => document.activeElement.matches('.builder-field-input')));
    await pg.keyboard.press('Shift+Tab');
    assert.ok(await pg.evaluate(() => document.activeElement.matches('.builder-item.active')));
    await pg.evaluate(() => {
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await settle(pg);
    assert.ok(await pg.locator('.builder-pane').evaluate(el => el.getBoundingClientRect().bottom > 600));
  } finally { await touchCtx.close(); }
});

// 77. #1520 — in the Guided command builder, the phone's MAIN `@` and `/` menu, 48 of 89 command
// NAMES rendered at `clientWidth 0` (descriptions too), leaving a column of bare syntax fragments.
// 14 were still at zero on a 1280px desktop, so this was never only a narrow defect.
//
// UXP-250 shipped that row and verified PRESENCE only — "0 without a label, 0 without a
// description" — at one width. Presence cannot see a zero-width render, which is why this check
// measures GEOMETRY, at three widths, for both sigils.
//
// And it measures against the NAV'S OWN RECT, not just the element's width: the first attempt at
// this fix put a min-width floor on the name column, which made every label "visible" by
// clientWidth while pushing it outside the 150px nav, where it was clipped. A width-only check
// passed that. This one did not.
test('#1520 every command name and description renders inside the builder nav', { skip: skip() }, async () => {
  for (const vp of [{ width: 390, height: 844, touch: true }, { width: 768, height: 1024, touch: true }, { width: 1280, height: 900, touch: false }]) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: vp.touch, isMobile: vp.touch, deviceScaleFactor: vp.touch ? 2 : 1,
    });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
    await pg.goto(APP);
    await pg.waitForSelector('#outline', { timeout: 10000 });
    await dismissWelcomeByKey(pg);

    for (const sigil of ['@', '/']) {
      await pg.evaluate(() => {
        const io = document.getElementById('io-back'); if (io?.classList.contains('on')) closeIo();
        nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
        const n = mkNode(''); n.type = 'ul';
        root.children = [n]; nodeMap.set(n.id, n); parentMap.set(n.id, root);
        buildIndex(root, null); markDirty(); render();
        const el = document.querySelector('.node-content');
        enterEdit(el, n); el.focus();
      });
      await settle(pg);
      await pg.evaluate((sg) => document.execCommand('insertText', false, sg), sigil);
      await settle(pg);

      const g = await pg.evaluate(() => {
        const nav = document.querySelector('.builder-nav');
        if (!nav) return null;
        const navR = nav.getBoundingClientRect();
        const audit = (sel) => {
          const els = [...document.querySelectorAll('.builder-item ' + sel)];
          const bad = els.filter(e => {
            const r = e.getBoundingClientRect();
            return e.clientWidth === 0 || r.right > navR.right + 0.5 || r.left < navR.left - 0.5;
          }).map(e => e.textContent.slice(0, 28));
          return { n: els.length, bad: bad.slice(0, 5), badCount: bad.length };
        };
        return { navW: Math.round(navR.width), label: audit('.cmd-label'), desc: audit('.cmd-desc'), typed: audit('.builder-typed') };
      });
      const at = `${vp.width}x${vp.height} "${sigil}"`;
      assert.ok(g, `${at}: the builder must be open`);
      assert.ok(g.label.n > 40, `${at}: precondition — the whole command list is rendered (${g.label.n})`);
      assert.equal(g.label.badCount, 0,
        `${at}: every command NAME must render inside the nav (${g.label.badCount} did not: ${g.label.bad.join(' | ')})`);
      assert.equal(g.desc.badCount, 0,
        `${at}: and every description (${g.desc.badCount} did not: ${g.desc.bad.join(' | ')})`);
      // P2-2 wants all THREE parts: the syntax may be ellipsised, never zero-width or outside.
      assert.equal(g.typed.badCount, 0,
        `${at}: and the typed form is still shown (${g.typed.badCount} did not: ${g.typed.bad.join(' | ')})`);
    }
    assert.deepEqual(errs, [], `${vp.width}x${vp.height}: no page errors`);
    await pg.close();
    await ctx.close();
  }
});

// 78. #1521 — the verbosity dial called a bare `render()`, which tears down the active
// contenteditable: `activeElement` fell to BODY, `pointEdit.id` to null, and the next characters
// typed vanished. Driven because the finding is where the caret IS afterwards and whether the next
// keystroke lands — neither is visible to a source pin.
//
// The filed repro named the two chords. Driving the family found all FOUR doors broken, so all four
// are here. The two contrast chords are driven too: they always kept the caret, and this fix must
// not be measuring something that was already true.
test('#1521 every verbosity door keeps the caret, and the next keystroke lands', { skip: skip() }, async () => {
  const pg = await fresh();
  const seed = () => pg.evaluate(() => {
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    root.children = ['Buy milk and bread', 'Two', 'Three'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    verbosity = 'guided'; syncVerbosityClass();
    buildIndex(root, null); markDirty(); render();
    const el = document.querySelector('.node-content');
    const n = nodeById(el.dataset.id);
    enterEdit(el, n); el.focus(); setCaretByOffset(el, 8);
    return n.id;
  });
  const st = () => pg.evaluate(() => {
    const el = document.querySelector('.node-content[data-editing]');
    return {
      ae: document.activeElement.tagName, id: pointEdit.id,
      caret: el ? getCaretOffset(el) : null,
      tier: [...document.body.classList].find(x => x.startsWith('v-')),
      text: root.children[0].text,
    };
  });

  const DOORS = [
    ['Ctrl+Shift+.', async () => pg.keyboard.press('Control+Shift+Period')],
    ['Ctrl+Shift+,', async () => pg.keyboard.press('Control+Shift+Comma')],
    ['the File-menu tier indicator', async () => pg.evaluate(() => document.getElementById('fm-tier-ind').click())],
    ['the tier card', async () => pg.evaluate(() => setVerbosity('standard'))],
  ];
  for (const [name, act] of DOORS) {
    const id = await seed();
    await settle(pg);
    const before = await st();
    assert.equal(before.caret, 8, `${name}: precondition — the caret is at offset 8`);
    await act();
    await settle(pg);
    const after = await st();
    assert.notEqual(after.ae, 'BODY', `${name}: the dial must not drop the caret to <body>`);
    assert.equal(after.id, id, `${name}: the same point is still being edited`);
    assert.equal(after.caret, 8, `${name}: at the same offset`);
    assert.notEqual(after.tier, before.tier, `${name}: and the tier actually changed`);
    // the half a user feels: the next keystroke has to land
    await pg.keyboard.type(' XYZ');
    await settle(pg);
    assert.equal((await st()).text, 'Buy milk XYZ and bread',
      `${name}: typing after the dial must reach the point, not vanish`);
  }

  // ── THE CONTRAST, driven so the assertions above are not measuring something already true of
  // every chord: these two always kept the caret, and still do.
  for (const [name, key, expect] of [
    ['Ctrl+Shift+V', 'Control+Shift+V', 'Buy milk XYZ and bread'],
    ['Ctrl+Shift+X', 'Control+Shift+X', '- [ ] Buy milk XYZ and bread'],
  ]) {
    await seed();
    await settle(pg);
    await pg.keyboard.press(key);
    await settle(pg);
    assert.notEqual((await st()).ae, 'BODY', `${name}: keeps the caret, as it always did`);
    await pg.keyboard.type(' XYZ');
    await settle(pg);
    assert.equal((await st()).text, expect, `${name}: and typing lands`);
  }

  // ── THE NEGATIVE CASE: with nothing being edited the dial is a plain re-render, and must not
  // invent a caret in a point the user was not in.
  await pg.evaluate(() => {
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    root.children = ['Alpha'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    document.activeElement.blur();
  });
  await settle(pg);
  await pg.evaluate(() => toggleVerbosity(1));
  await settle(pg);
  assert.equal(await pg.evaluate(() => pointEdit.id), null,
    'with nothing being edited the dial must not pull the caret into a point');
  await pg.close();
});

// 79. #1522 — `adoptDoc` cleared the zoom and left the row cursor and its anchor pointing into the
// DISCARDED document, so the row cursor named a node the new document had never contained. The
// arrows then moved nothing, painted nothing, announced nothing — and SCROLLED THE PAGE
// (0 → 40 → 80 → 120 → 80), because the handler returned before `preventDefault()`. Driven: every
// symptom is runtime state, and the scroll in particular is the false feedback that made the state
// look like it was working.
test('#1522 a document swap leaves the arrows working, not scrolling', { skip: skip() }, async () => {
  const pg = await fresh();
  const st = () => pg.evaluate(() => ({
    cursor: pointSelection.cursor, anchor: pointSelection.anchor, sel: pointSelection.size,
    inFlat: pointSelection.cursor != null && flatIndex.has(pointSelection.cursor),
    rows: flatRows.length, cursors: document.querySelectorAll('.node-cursor').length,
    live: (document.getElementById('a11y-live') || {}).textContent?.trim() || '',
    scrollY: Math.round(window.scrollY), editing: pointEdit.id,
  }));
  const seed = () => pg.evaluate(() => {
    nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
    root.children = ['Alpha', 'Beta', 'Gamma'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
    root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    pointSelection.clear();
    buildIndex(root, null); markDirty(); render();
    document.activeElement.blur();
    const l = document.getElementById('a11y-live'); if (l) l.textContent = '';
  });

  // ── THE CAUSE: a swap taken while a cursor and a selection are live.
  await seed();
  await settle(pg);
  await pg.evaluate(() => {
    moveRowCursor(root.children[2].id, { silent: true });
    root.children.forEach(x => pointSelection.toggle(x.id));   // and a live multi-selection
    updateSelVisuals();
  });
  await settle(pg);
  const before = await st();
  assert.equal(before.inFlat, true, 'precondition: the cursor is on a real row');
  assert.equal(before.sel, 3, 'precondition: three points are selected');

  await pg.evaluate(() => {
    const r = mkRoot(); const n = mkNode('Fresh'); n.type = 'ul'; r.children = [n];
    adoptDoc(r, { fileName: 'x.opml' });
  });
  await settle(pg);
  const swapped = await st();
  assert.equal(swapped.cursor, null, 'the swap must drop the row cursor of the outgoing document');
  assert.equal(swapped.anchor, null, 'and its anchor');
  assert.equal(swapped.sel, 0,
    'and its selection — it named three points the new document has never contained');

  // the arrows work, and the PAGE DOES NOT SCROLL
  await pg.keyboard.press('ArrowDown');
  await settle(pg);
  const moved = await st();
  assert.equal(moved.inFlat, true, 'ArrowDown must put the cursor on a real row of the NEW document');
  assert.equal(moved.cursors, 1, 'painted');
  assert.match(moved.live, /Fresh, 1 of 1/, 'and announced');
  assert.equal(moved.scrollY, 0, 'and the page must not scroll instead — that is the false "it worked"');

  // ── THE DEFENCE, on a path that is NOT adoptDoc: undo replaces root too, and does not clear the
  // selection either. A cursor left on a point that undo removed must still yield a working arrow.
  await seed();
  await settle(pg);
  await pg.evaluate(() => {
    moveRowCursor(root.children[2].id, { silent: true });
    // drop the point the cursor is on, without touching the cursor
    root.children = root.children.slice(0, 2);
    buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
  const stale = await st();
  assert.equal(stale.inFlat, false, 'precondition: the cursor names a point that is no longer on screen');
  await pg.keyboard.press('ArrowDown');
  await settle(pg);
  const rescued = await st();
  assert.equal(rescued.inFlat, true, 'a stale cursor from ANY path must still yield a working arrow');
  assert.equal(rescued.scrollY, 0, 'without scrolling the page');

  // ── ENTRY LANDS ON THE NEAR END, both directions. The old fallback started at row 0 and STEPPED,
  // so ArrowDown skipped the first row and ArrowUp fell off the front and scrolled.
  await seed();
  await settle(pg);
  await pg.keyboard.press('ArrowDown');
  await settle(pg);
  assert.match((await st()).live, /Alpha, 1 of 3/, 'ArrowDown with no cursor enters at the FIRST row');
  await seed();
  await settle(pg);
  await pg.keyboard.press('ArrowUp');
  await settle(pg);
  assert.match((await st()).live, /Gamma, 3 of 3/, 'and ArrowUp at the last');

  // ── THE NEGATIVE CASE: a live cursor still steps, Shift+Arrow still ranges, Enter still re-enters.
  await seed();
  await settle(pg);
  await pg.evaluate(() => moveRowCursor(root.children[0].id, { silent: true }));
  await settle(pg);
  await pg.keyboard.press('ArrowDown');
  await settle(pg);
  assert.match((await st()).live, /Beta, 2 of 3/, 'an ordinary step is unchanged');
  await pg.keyboard.press('Shift+ArrowDown');
  await settle(pg);
  assert.equal((await st()).sel, 2, 'Shift+Arrow still extends a range');
  await pg.evaluate(() => { pointSelection.clear(); updateSelVisuals(); moveRowCursor(root.children[0].id, { silent: true }); });
  await settle(pg);
  await pg.keyboard.press('Enter');
  await settle(pg);
  assert.ok(await pg.evaluate(() => pointEdit.id != null),
    'and Enter is still the way back into the point');
  await pg.close();
});

test('Calendar notices clear the sticky phone footer even when flashed before opening', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    applyCalendarChange(buildCalendarFromFields({ months: 'Firstfrost: 30\nDeepwinter: 30', week: '', eras: '', current: '1-01-01' }));
    openCalendarDialog();
  });
  for (const width of [390, 320]) {
    if (width === 320) {
      await pg.setViewportSize({ width, height: 568 });
      await pg.evaluate(() => flashError('Calendar could not be saved'));
    }
    await waitFn(pg, () => document.getElementById('flash-hint')?.style.opacity === '1', null, 2000);
    await settle(pg); // measure after the card entrance animation
    const gap = await pg.evaluate(() => document.querySelector('#io-card .io-foot').getBoundingClientRect().top
      - document.getElementById('flash-hint').getBoundingClientRect().bottom);
    assert.ok(gap >= 0, width + ': footer gap ' + gap);
  }
  await touchCtx.close();
});

// #1523: EVERY dialog footer button stays inside the card and stays tappable at phone widths.
//
// `.io-foot` was a nowrap flex row justified to flex-end, so a footer wider than the card
// overflowed to the LEFT -- off the card, off the screen. Leftward overflow is invisible to
// scrollWidth (foot, #io-card and the document all reported scrollWidth === clientWidth), so
// nothing could scroll to it: scrollLeft and scrollIntoView were both no-ops.
//
// Measured before the fix, at 320 wide in a touch context: Reusable packs' "+ New pack" sat at
// -90..22 against a card starting at 14, leaving 7 hit-testable pixels; with the stale `welcome`
// class still on the card (the leak fixed alongside) it was -97..14 -- ZERO. The
// already-configured calendar's "Cancel" was worse: zero hit-testable pixels either way.
//
// The census matters here. The filed report named ONE dialog and called the others negative
// controls, but the controls were measured in their fresh state: openCalendarDialog and
// openUnitsDialog each grow a THIRD (danger) button once a calendar/units already exist, and both
// overflow at 320. So this check drives the three-button states too, and asserts the two-button
// ones stay single-row -- measuring the negative case, not just the positive.
//
// The assertion is a hit test, not a look: a clipped button can still report a healthy
// getBoundingClientRect (#1520's lesson), so elementFromPoint across the button's centre-y is what
// actually proves a finger can land on it. 24px is the repo's tap floor.
test('#1523 every dialog footer button stays inside the card and stays tappable at phone widths', { skip: skip() }, async () => {
  // ORDER MATTERS: the cases share one page, and the three-button states are three-button
  // BECAUSE they mutate the document (a calendar/units now exist, so the dialog grows its danger
  // button). Every fresh-state case therefore runs before anything that configures one, or it
  // inherits the previous case's document and stops measuring the state it names.
  const CASES = [
    ['units, none set',     `openUnitsDialog();`,                                                2],
    ['packs edit view',     `_packDraft = newPluginPack('P'); _packEditId = _packDraft.id; openDataPackManager();`, 2],
    ['Reusable packs',      `_packEditId = null; openDataPackManager();`,                       4],
    ['units, already set',  `applyUnitsChange('cp\\nsp = 10 cp'); openUnitsDialog();`,           3],
    ['calendar, already set', `applyCalendarChange(buildCalendarFromFields({ months: 'Firstfrost: 30\\nDeepwinter: 30', week: '', eras: '', current: '1-01-01' })); openCalendarDialog();`, 3],
  ];
  for (const width of [320, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
    await pg.goto(APP);
    await pg.waitForSelector('#outline', { timeout: 10000 });
    await dismissWelcomeByKey(pg);

    // The leak that made every measurement below worse: openStarterGallery sets `welcome` on the
    // SHARED #io-card, and closeIo used to remove `guide-open` but not `welcome`. The class then
    // rode along on every later dialog, where `#io-card.welcome{max-width:calc(100vw - 32px)}`
    // outranks the narrow-sheet rule and shaves 16px off the card.
    assert.equal(await pg.evaluate(() => document.getElementById('io-card').classList.contains('welcome')), false,
      `${width}: dismissing the welcome chooser must not leave its class on the shared card`);

    for (const [name, expr, wantBtns] of CASES) {
      const g = await pg.evaluate((e) => {
        (0, eval)(e);
        const card = document.getElementById('io-card');
        const foot = card.querySelector('.io-foot');
        const cr = card.getBoundingClientRect();
        const padL = parseFloat(getComputedStyle(card).paddingLeft);
        const bs = [...foot.querySelectorAll('.io-btn')];
        foot.scrollIntoView({ block: 'end' });   // the card scrolls; a tall dialog's footer starts below the fold
        const rects = bs.map(b => b.getBoundingClientRect());
        // widest escape past the card's left content edge, and the hit width of each button
        const clip = Math.max(0, ...rects.map(q => (cr.left + padL) - q.left));
        const hits = bs.map((b, i) => {
          const q = rects[i], cy = Math.round(q.top + q.height / 2);
          let n = 0;
          for (let x = 0; x < Math.min(window.innerWidth, Math.ceil(q.right) + 4); x++) {
            if (document.elementFromPoint(x, cy) === b) n++;
          }
          return { label: b.textContent, hit: n };
        });
        const rows = new Set(rects.map(q => Math.round(q.top))).size;
        return { n: bs.length, clip: Math.round(clip), rows, hits, cardW: Math.round(cr.width) };
      }, expr);

      assert.equal(g.n, wantBtns, `${width} ${name}: expected ${wantBtns} footer buttons, got ${g.n} (${g.hits.map(h => h.label).join(' | ')})`);
      assert.equal(g.clip, 0, `${width} ${name}: a footer button escapes the card's left edge by ${g.clip}px`);
      for (const h of g.hits) {
        assert.ok(h.hit >= 24, `${width} ${name}: "${h.label}" has only ${h.hit} hit-testable px (tap floor is 24)`);
      }
      // The negative case: a footer that FITS must not wrap. Without this, "clip === 0" would also
      // be satisfied by a rule that stacked every footer at every width, which is a different app.
      if (wantBtns === 2) {
        assert.equal(g.rows, 1, `${width} ${name}: a two-button footer must still be one row, not stacked`);
      }
      await pg.evaluate(() => closeIo());
      await settle(pg);
    }
    assert.deepEqual(errs, [], `${width}: no page errors while driving the dialog footers`);
    await pg.close();
    await ctx.close();
  }
});

// #1559: the layout sweep still MEASURES. This is the gate whose absence let the driver rot.
//
// The sweep used to be a fenced code block in guidance/ux-definition-of-done.md, copied into a
// scratchpad on demand. Nothing ran it, so nothing could tell when it stopped working -- and it had
// stopped: the first-run welcome chooser shipped after its numbers of record were taken, #io-back
// then covered the viewport, and elementFromPoint returned the backdrop for every control, so every
// non-dialog surface read 100% unreachable. It went stale silently instead of breaking loudly.
//
// WHAT THIS ASSERTS, AND WHAT IT DELIBERATELY DOES NOT. It proves the INSTRUMENT is alive: the seed
// really clears the modal layer, the save chip really is frozen, the reach walk really judges
// controls, and the cores really run in the page and agree with the same functions tests/test.mjs
// pins. It does NOT assert the app is layout-clean at every width -- #toolbar-row currently is not
// (#1560, a 561-660px band where the button cluster is unreachable), and baking that into a gate
// would either freeze the bug in place or paint the instrument red for a defect it exists to find.
// One width, verified clean and away from that band, carries the "a real surface measures sane"
// half; the sweep itself is the tool for breadth.
test('#1559 the layout sweep still measures: seed, freeze, and a live reach walk', { skip: skip() }, async () => {
  const { SEED, MEASURE, SAVE_STATUS_FREEZE, SURFACES, rowFails, sharesLine, spillPx } =
    await import('../tools/layout-sweep.mjs');
  const control = SURFACES[0];
  assert.equal(control.control, true, 'the first surface must be the control');

  const ctx = await browser.newContext({ viewport: { width: 1400, height: 640 }, hasTouch: true, isMobile: true });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
  await pg.goto(APP);
  await pg.waitForSelector('#outline', { timeout: 10000 });
  await settle(pg);

  // Before the seed, the chooser really is up -- otherwise the assertion after it proves nothing.
  assert.equal(await pg.evaluate(() => document.getElementById('io-back').classList.contains('on')), true,
    'the first-run chooser should be open before the seed; if it is not, the next assertion is vacuous');
  await pg.evaluate(SEED);
  await settle(pg);
  assert.equal(await pg.evaluate(() => document.getElementById('io-back').classList.contains('on')), false,
    'SEED must clear the modal backdrop, or every control reads unreachable (the rot this gate exists for)');
  assert.equal(await pg.evaluate(() => document.querySelector('#save-status .ss-text').textContent),
    SAVE_STATUS_FREEZE, 'SEED must freeze the save chip, or geometry races autosave');

  await pg.addScriptTag({ content: MEASURE });
  const r = await pg.evaluate(sel => window.__measure(sel), control.sel);

  // The reach walk must have JUDGED something. "unreachable: []" is also what a walk that skipped
  // everything reports, and that is exactly how the old band filter hid #1523's zero-pixel button.
  assert.ok(r.walked >= 5, `the reach walk judged only ${r.walked} controls; a walk that skips everything reports "clean"`);
  assert.ok(r.kids >= 3, `expected the toolbar's children, measured ${r.kids}`);
  assert.equal(r.lines, 1, 'the toolbar is one line at 1400px');
  assert.deepEqual(r.overlaps, [], 'no overlaps at 1400px');
  assert.deepEqual(r.unreachable, [], 'no unreachable control at 1400px');
  assert.deepEqual(r.offscreen, [], 'nothing offscreen at 1400px');
  assert.equal(rowFails(r, control), false, 'the control is clean at 1400px');

  // The cores really ran in the page, and they are the same functions the unit suite pins. A page
  // copy that had drifted would still produce a plausible-looking row, which is the whole problem
  // this file exists to make visible.
  const agree = await pg.evaluate(() => ({
    line: sharesLine({ top: 0, bottom: 44, left: 0, right: 10 }, { top: 13, bottom: 31, left: 0, right: 10 }),
    spill: spillPx({ left: 10, right: 655, top: 0, bottom: 44 }, 0, 620, 0, 0, false),
  }));
  assert.equal(agree.line, sharesLine({ top: 0, bottom: 44, left: 0, right: 10 }, { top: 13, bottom: 31, left: 0, right: 10 }),
    'the in-page sharesLine must agree with the pinned one');
  assert.equal(agree.spill, spillPx({ left: 10, right: 655, top: 0, bottom: 44 }, 0, 620, 0, 0, false),
    'the in-page spillPx must agree with the pinned one');
  assert.equal(agree.spill, 35, 'and both must give the measured answer');

  assert.deepEqual(errs, [], 'no page errors while running the sweep');
  await pg.close();
  await ctx.close();
});

test('expanded search leaves desktop toolbar buttons outside the field', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const width of [1280, 1366, 1440, 1600, 1920]) {
    await pg.setViewportSize({ width, height: 800 });
    await settle(pg);
    await pg.fill('#search-box', 'Budget');
    await settle(pg);
    const { overlap, count } = await pg.evaluate(() => {
      const field = document.querySelector('#search-box').getBoundingClientRect();
      const buttons = [...document.querySelectorAll('#toolbar-row button, #toolbar-row [role=button]')]
        .filter(el => !el.closest('#search-wrap') && el.getBoundingClientRect().width);
      const overlap = buttons.filter(el => {
        const r = el.getBoundingClientRect();
        return r.left < field.right && r.right > field.left && r.bottom > field.top && r.top < field.bottom;
      }).map(el => el.id || el.textContent);
      return { overlap, count: buttons.length };
    });
    assert.ok(count > 2, 'toolbar populated');
    assert.deepEqual(overlap, [], width + 'px: no control underneath the field');
    await pg.locator('#search-box').blur();
  }
  assert.deepEqual(pageErrors, []);
});

test('focused search stays centered across toolbar breakpoints with a long breadcrumb', { skip: skip() }, async () => {
  for (const touch of [false, true]) {
    const pg = touch ? await touchPage() : await fresh();
    await pg.evaluate(() => {
      const parent = mkNode('A long breadcrumb that competes with search for toolbar space');
      const child = mkNode('Current point');
      root.children = [parent]; parent.children = [child];
      buildIndex(root); markDirty(); zoomTo(child.id);
    });
    for (const width of touch ? [1366, 1439, 1440] : [1190, 951, 950, 561, 1279, 1280]) {
      await pg.setViewportSize({ width, height: 800 });
      await settle(pg);
      await pg.focus('#search-box');
      await settle(pg);
      const box = await pg.locator('#search-box').boundingBox();
      assert.ok(Math.abs(box.x + box.width / 2 - width / 2) < 1 && box.x >= 7,
        `width ${width}, touch ${touch}: ${JSON.stringify(box)}`);
      await pg.locator('#search-box').blur();
    }
  }
});

// #1560: every toolbar control is hit-testable at every width, and the level control's alternate
// door really works where the toolbar one is gone.
//
// The row could not stop overflowing: #save-status was flex-shrink:0, #level-ctl is flex-shrink:0
// by design, #search-wrap carries a 190px floor -- so logo + chip + search + level exceeded the
// viewport on their own and #tbtn-cluster, the element built to absorb the squeeze, was laid out
// PAST the right edge. Measured 5px of strip at x 650 in a 620px window, 8-11 controls with no
// hit-testable pixel across 561-675px, and the trigger was ordinary: the save chip gains 38px when
// autosave lands, so the app was clickable for a second after load and then was not.
//
// Source pins cannot see any of that -- the CSS was "present" the whole time. This drives it.
// Widths are chosen either side of both breakpoints, including 560/561 where the phone sheet takes
// over, because an off-by-one there would leave a one-pixel-wide broken band.
test('#1560 every toolbar control is reachable at every width, and the level door moves rather than vanishing', { skip: skip() }, async () => {
  const { SEED } = await import('../tools/layout-sweep.mjs');
  for (const width of [1440, 1439, 1400, 1366, 1280, 1279, 820, 760, 700, 620, 580, 561, 560, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
    await pg.goto(APP);
    await pg.waitForSelector('#outline', { timeout: 10000 });
    await settle(pg);
    await pg.evaluate(SEED);            // also freezes the save chip, so this does not race autosave
    await settle(pg);

    const g = await pg.evaluate(async () => {
      // Each button is revealed in turn and then judged. Scrolling the strip ONCE to its far end is not the same test: it hides the near-end
      // buttons, and reported 6 dead controls at 820px, a width that is demonstrably fine.
      const strip = document.getElementById('tbtn-cluster');
      strip.style.scrollBehavior = 'auto';
      const dead = [];
      const btns = [...document.querySelectorAll('#toolbar-row button')].filter(b => b.getBoundingClientRect().width > 0);
      for (const el of btns) {
        if (strip.contains(el)) {
          el.scrollIntoView({ block: 'nearest', inline: 'center' });
          await new Promise(r => setTimeout(r, 40));
        }
        const q = el.getBoundingClientRect();
        const L = Math.max(q.left, 0), R = Math.min(q.right, innerWidth);
        const T = Math.max(q.top, 0), B = Math.min(q.bottom, innerHeight);
        if (R - L < 1 || B - T < 1) { dead.push(el.id || String(el.className).split(' ')[0]); continue; }
        const t = document.elementFromPoint(Math.round((L + R) / 2), Math.round((T + B) / 2));
        if (!t || !(t === el || el.contains(t))) dead.push(el.id || String(el.className).split(' ')[0]);
      }
      const lvl = document.getElementById('level-ctl');
      const searchRight = document.getElementById('search-wrap').getBoundingClientRect().right;
      return { clearance: lvl.getBoundingClientRect().left - searchRight, dead, count: btns.length, folded: strip.querySelectorAll('.tb-folded').length, strip: strip.clientWidth,
               stripRight: Math.round(strip.getBoundingClientRect().right), innerWidth,
               levelInToolbar: getComputedStyle(lvl).display !== 'none',
               fmRow: getComputedStyle(document.getElementById('fm-levels-row')).display !== 'none' };
    });

    if (width > 760) assert.ok(g.clearance >= 0, width + ': search overlaps level buttons by ' + -g.clearance + 'px');
    assert.ok(g.count + g.folded >= 10, `${width}: expected the toolbar's buttons, found ${g.count} and ${g.folded} folded — a walk over nothing reports clean`);
    assert.deepEqual(g.dead, [], `${width}: ${g.dead.length} toolbar control(s) with no hit-testable pixel`);
    // The strip must be ON screen and wide enough to show a control, not merely scrollable in
    // principle. Its 5px remnant at x 650 in a 620px window satisfied "scrollable" and was useless.
    assert.ok(g.strip >= 44, `${width}: the icon strip is ${g.strip}px — below the one-button floor`);
    assert.ok(g.stripRight <= g.innerWidth + 1, `${width}: the icon strip ends at ${g.stripRight}, past the ${g.innerWidth}px viewport`);
    // Exactly one home for the level control at any width: moved, never removed, never duplicated.
    assert.equal(g.levelInToolbar, width > 760, `${width}: the toolbar level control should be ${width > 760 ? 'shown' : 'hidden'}`);
    assert.equal(g.fmRow, !g.levelInToolbar, `${width}: the File-menu level row must be shown exactly when the toolbar one is not`);
    assert.deepEqual(errs, [], `${width}: no page errors`);
    await pg.close();
    await ctx.close();
  }
});

// The alternate door has to WORK, not just render. #1560 hides the toolbar level control across a
// 200px band, so this drives the File-menu one: scroll to it, tap it, and watch the outline change.
test('#1560 the File-menu level control is tappable and actually changes the level', { skip: skip() }, async () => {
  const { SEED } = await import('../tools/layout-sweep.mjs');
  const ctx = await browser.newContext({ viewport: { width: 620, height: 700 }, hasTouch: true, isMobile: true });
  const pg = await ctx.newPage();
  await pg.goto(APP);
  await pg.waitForSelector('#outline', { timeout: 10000 });
  await settle(pg);
  await pg.evaluate(SEED);
  await pg.evaluate(() => {
    const par = root.children[0], kid = mkNode('Nested child'); kid.type = 'ul';
    par.children = [kid]; nodeMap.set(kid.id, kid); parentMap.set(kid.id, par);
    markDirty(); render();
  });
  await settle(pg);

  const r = await pg.evaluate(async () => {
    const before = document.querySelectorAll('.node-content').length;
    openFileMenu();
    await new Promise(r => setTimeout(r, 400));
    const btn = document.querySelector('#fm-levels .lvl-btn[data-lvl="1"]');
    // #fm-pane is the scroller and it scrolls SMOOTHLY: a scrollIntoView plus a short wait moves a
    // fraction of the distance and the control reads unreachable when it is merely still moving.
    for (let e = btn.parentElement; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (['auto', 'scroll'].includes(s.overflowY) && e.scrollHeight > e.clientHeight + 1) {
        e.style.scrollBehavior = 'auto'; e.scrollTop = e.scrollHeight;
      }
      if (e === document.body) break;
    }
    await new Promise(r => setTimeout(r, 250));
    const q = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.round(q.left + q.width / 2), Math.round(q.top + q.height / 2));
    const tappable = !!hit && (hit === btn || btn.contains(hit));
    btn.click();
    await new Promise(r => setTimeout(r, 400));
    return { before, tappable, h: Math.round(q.height), name: btn.getAttribute('aria-label'),
             after: document.querySelectorAll('.node-content').length };
  });

  assert.equal(r.tappable, true, 'the File-menu level button must be hit-testable once scrolled to');
  assert.ok(r.h >= 24, `the File-menu level button is ${r.h}px tall — below the 24px tap floor`);
  assert.equal(r.name, 'Show 1 level', 'and it must carry its accessible name');
  assert.ok(r.after < r.before, `pressing it must collapse the outline (${r.before} -> ${r.after} points)`);
  await pg.close();
  await ctx.close();
});

// #1557: scrolling an edited row out of the virtual window and back must not commit the edit.
//
// `renderWindow` tears the row out of the DOM and puts it back. Removing or moving a focused
// element blurs it, and the `.node-content` blur handler commits: `_vlPreservingFocus` exists so
// that blur is ignored, and it only works if it is armed AROUND the mutation rather than around the
// focus restore afterwards. #1557 moved the arming to the wrong side of the surgery, and the
// measured result was one `exitEdit` per scroll away and back -- 1, 2, then 3 over three round
// trips against 0 on main, with an undo entry and a dice sidecar record materialised from a scroll.
//
// Nothing caught it. The pins for this are `_src.includes('_vlPreservingFocus')` and a regex for
// the early return, and both stayed green while the guard was inert -- the vacuous-existence shape
// CLAUDE.md names. Presence of the flag says nothing about WHERE it is set, which is the entire bug.
// So this drives it instead: only a real scroll can tell the two orderings apart.
test('#1557 scrolling an edited row out of the window and back does not commit the edit', { skip: skip() }, async () => {
  const pg = await fresh();

  // Long enough that the window genuinely virtualises and row 5 leaves it on one scroll.
  await pg.evaluate(() => {
    root.children = [];
    for (let i = 0; i < 400; i++) {
      const n = mkNode('Point number ' + i); n.type = 'ul';
      root.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, root);
    }
    markDirty(); render();
    // Count commits without changing behaviour. exitEdit is a top-level function declaration, so
    // the global binding is what the blur handler resolves; the vacuity check at the end proves
    // this wrapper is actually live rather than silently bypassed.
    window.__exits = 0;
    const orig = window.exitEdit;
    window.exitEdit = function (...a) { window.__exits++; return orig.apply(this, a); };
  });
  await settle(pg);

  const before = await pg.evaluate(async () => {
    const t = root.children[5];
    const el = document.querySelector(`.node-content[data-id="${t.id}"]`);
    el.scrollIntoView({ block: 'center' });
    await new Promise(r => setTimeout(r, 150));
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.focus();
    if (!el.dataset.editing) enterEdit(el, t);
    await new Promise(r => setTimeout(r, 150));
    document.execCommand('insertText', false, ' EDITED');
    await new Promise(r => setTimeout(r, 150));
    return { id: t.id, caret: getCaretOffset(el), editing: !!el.dataset.editing,
             winStart, undo: undoStack.length, exits: window.__exits };
  });
  assert.equal(before.editing, true, 'the row must actually be in edit mode before we scroll');
  assert.equal(before.exits, 0, 'nothing has committed yet');

  await pg.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  await settle(pg);
  const away = await pg.evaluate(() => ({ winStart, parked: _vlParkedIdx }));
  await pg.evaluate(() => window.scrollTo(0, 0));
  await settle(pg);

  const back = await pg.evaluate((id) => {
    const el = document.querySelector(`.node-content[data-id="${id}"]`);
    let caret = null; try { caret = el ? getCaretOffset(el) : null; } catch (_) {}
    return { caret, editing: !!el?.dataset.editing, activeIsContent: document.activeElement === el,
             undo: undoStack.length, exits: window.__exits, winStart };
  }, before.id);

  // The path was actually exercised. Without these the whole check passes trivially on a document
  // that never virtualised or a scroll that never moved the window.
  assert.notEqual(away.winStart, before.winStart, 'the scroll must actually move the virtual window');
  assert.ok(away.parked != null, 'the edited row must actually park while it is out of the window');

  assert.equal(back.exits, 0, 'scrolling an edited row away and back must not call exitEdit');
  assert.equal(back.undo, before.undo, 'and must not record an undo entry the user did not earn');
  assert.equal(back.editing, true, 'the row is still being edited');
  assert.equal(back.activeIsContent, true, 'and still holds focus');
  assert.equal(back.caret, before.caret, 'with the caret where it was');

  // Inverse vacuity: `exits === 0` is also what a dead counter reports. Force a real commit and
  // watch it move, so the zero above means "did not happen" rather than "was never watched".
  await pg.evaluate((id) => document.querySelector(`.node-content[data-id="${id}"]`)?.blur(), before.id);
  await settle(pg);
  assert.ok(await pg.evaluate(() => window.__exits) >= 1,
    'the exitEdit counter must be live — a deliberate blur has to move it, or the zero above proved nothing');
  await pg.close();
});

// #1612: a cleared editor saved "\n". When the last line of a contenteditable empties, Chromium leaves
// a <br> there to hold the line open, and editableText read it as a newline. Driven with real keys on
// the editors the #1612 census in tests/test.mjs lists: the four that read through editableText or
// editableTextBlocks saved "\n" on main, the other four already saved "" and must keep doing so. The
// typed shapes beside them, measured on main, must save exactly what they did, and a screen reached
// with a Backspace must save what the same screen reached by typing alone saves.
test('#1612 every editor cleared with the keyboard saves "", and a newline the reader typed is kept', { skip: skip() }, async () => {
  const pg = await fresh();
  const W = () => settle(pg);   // #1895: was a fixed sleep of the given ms
  const keys = async (...ks) => {
    for (const k of ks) { if (k.startsWith('T:')) await pg.keyboard.type(k.slice(2), { delay: 10 }); else await pg.keyboard.press(k); }
    await W(100);
  };
  const clear = () => keys('End', 'Backspace', 'Backspace', 'Backspace');
  const seed = async (build) => { await pg.evaluate(build); await W(300); };
  const row = (i) => pg.evaluate((i) => `.node-content[data-id="${root.children[i].id}"]`, i);
  const flat = () => seed(() => { root.children = [mkNode(''), mkNode('Next')]; buildIndex(root); markDirty(); render(); });
  // Type into the first point and leave it by clicking the next one, the way a reader does.
  const typed = async (...ks) => {
    await flat(); await pg.click(await row(0)); await W(); await keys(...ks);
    await pg.click(await row(1)); await W();
    return pg.evaluate(() => root.children[0].text);
  };
  const BASE = (t) => `(() => { const b = mkNode(${JSON.stringify(t)}); b.type = 'base'; root.children = [b, mkNode('Next')]; buildIndex(root); markDirty(); render(); })()`;
  const got = {};

  // a point: type, leave, come back, clear, leave (both ways of clearing)
  for (const [name, del] of [['point, Backspace', clear], ['point, select all then Delete', () => keys('ControlOrMeta+a', 'Delete')]]) {
    await flat(); await pg.click(await row(0)); await W(); await keys('T:abc');
    await pg.click(await row(1)); await W();
    if (await pg.evaluate(() => root.children[0].text) !== 'abc') { got[name] = 'the fixture did not commit abc'; continue; }
    await pg.click(await row(0)); await W(); await del();
    await pg.click(await row(1)); await W();
    got[name] = await pg.evaluate(() => root.children[0].text);
  }
  // a corkboard card: the same editor, inside a zoom
  await seed(() => { const p = mkNode('Board'); p.children = [mkNode('abc'), mkNode('Two')]; p.cards = true; root.children = [p]; buildIndex(root); markDirty(); render(); zoomInto(p.id); });
  const card = (i) => pg.evaluate((i) => `.cork-body[data-id="${root.children[0].children[i].id}"]`, i);
  await pg.click(await card(0)); await W(); await clear(); await pg.click(await card(1)); await W();
  got['corkboard card'] = await pg.evaluate(() => root.children[0].children[0].text);
  await pg.evaluate(() => zoomOut()); await W(300);
  // the zoom title, left by clicking the point under it
  await seed(() => { const p = mkNode('abc'); p.children = [mkNode('kid')]; root.children = [p, mkNode('Next')]; buildIndex(root); markDirty(); render(); zoomInto(p.id); });
  await pg.click('.zoom-title'); await W(); await clear();
  await pg.click(`.node-content[data-id="${await pg.evaluate(() => root.children[0].children[0].id)}"]`); await W();
  got['zoom title'] = await pg.evaluate(() => root.children[0].text);
  await pg.evaluate(() => zoomOut()); await W(300);
  // a base edited as markdown (the base menu's door; the keys and the commit are what is measured)
  await seed(BASE('| a | b |\n|---|---|\n| 1 | 2 |'));
  await pg.evaluate(() => { const n = root.children[0], el = document.querySelector(`.node-content[data-id="${n.id}"]`); enterEdit(el, n); el.focus(); });
  await W(); await keys('ControlOrMeta+a', 'Delete'); await pg.click(await row(1)); await W();
  got['base as markdown'] = await pg.evaluate(() => root.children[0].text);
  // a base cell and a column name, left with Tab
  await seed(BASE('| a | b |\n|---|---|\n| abc | 2 |'));
  await pg.click('.mt-cell[data-r="1"][data-c="0"]'); await W(); await clear(); await keys('Tab'); await W(200);
  got['base cell'] = await pg.evaluate(() => mtModel(root.children[0]).rows[1][0]);
  await seed(BASE('| abc | b |\n|---|---|\n| 1 | 2 |'));
  await pg.click('.mt-name-pill[data-c="0"]'); await W(); await clear(); await keys('Tab'); await W(200);
  got['column name'] = await pg.evaluate(() => mtModel(root.children[0]).rows[0][0]);
  // a note, left with Escape
  await seed(() => { const n = mkNode('Point'); n.note = 'abc'; root.children = [n, mkNode('Next')]; buildIndex(root); markDirty(); render(); openNoteEditor(n.id); });
  await clear(); await keys('Escape'); await W(200);
  got['note'] = await pg.evaluate(() => root.children[0].note);
  // a footnote, in the panel its point opens
  await seed(() => { const n = mkNode('Point'); const fid = newFootnote('abc'); window.__fn1612 = fid; n.text = 'Point [^' + fid + ']'; root.children = [n, mkNode('Next')]; buildIndex(root); markDirty(); render(); });
  await pg.click(await row(0)); await W(300);
  await pg.evaluate(() => {
    showFnPanel(root.children[0].id);
    const el = document.querySelector(`#fn-list .fn-item[data-key="${CSS.escape(window.__fn1612)}"] .fn-content`);
    el.focus(); const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  });
  await W(); await clear(); await keys('Escape'); await W(200);
  got['footnote'] = await pg.evaluate(() => root.footnotes.find(f => f.id === window.__fn1612).text);
  assert.deepEqual(got, {
    'point, Backspace': '', 'point, select all then Delete': '', 'corkboard card': '', 'zoom title': '', 'base as markdown': '',
    'base cell': '', 'column name': '', 'note': '', 'footnote': '',
  }, 'every editor cleared with the keyboard saves the empty string');

  // typed shapes, measured on main, save what they did; and the same screen saves the same text
  const shapes = {};
  for (const [name, ks] of [
    ['ab, Shift+Enter, cd', ['T:ab', 'Shift+Enter', 'T:cd']],
    ['abc, Shift+Enter', ['T:abc', 'Shift+Enter']],
    ['Shift+Enter', ['Shift+Enter']],
    ['spaces around', ['T:  abc  ']],
    ['abc, Shift+Enter, Backspace', ['T:abc', 'Shift+Enter', 'Backspace']],
    ['abc, Shift+Enter, Backspace, Backspace', ['T:abc', 'Shift+Enter', 'Backspace', 'Backspace']],
  ]) shapes[name] = await typed(...ks);
  assert.deepEqual(shapes, {
    'ab, Shift+Enter, cd': 'ab\ncd', 'abc, Shift+Enter': 'abc\n', 'Shift+Enter': '\n', 'spaces around': '  abc  ',
    // the first Backspace after Shift+Enter takes only the caret anchor, so the screen still shows two
    // lines; main saved "abc\n\n" for it, and "abc\n" for the screen that shows abc alone
    'abc, Shift+Enter, Backspace': 'abc\n', 'abc, Shift+Enter, Backspace, Backspace': 'abc',
  }, 'a newline the reader typed is kept, spaces are not trimmed, and the placeholder adds nothing');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #653 — the two logs, driven. The journal and the roll log are IRL by decision (resolveCalendarId
// pins the journal subtree to CAL_GREGORIAN, the timeline reads its rungs with a bare Date.UTC);
// the Chronicle is the fiction-dated one. todayISO defaulted both of its seams to the ACTIVE
// calendar, so in a custom-calendar document the journal filed under the world's date -- a source
// pin cannot see this, because the defaulting is invisible at the call site and only the running
// document has a calendar at all.
test('a custom calendar moves the chronicle and the due dates, never the journal', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [mkNode('a thread'), mkNode('World log')];
    for (const n of root.children) { nodeMap.set(n.id, n); parentMap.set(n.id, root); }
    root.calendar = { id:'vale', name:'Calendar of the Vale', epochDay:0,
      months: Array.from({ length:12 }, (_, i) => ({ name:'M' + (i + 1), days:30 })),
      week: { length:7, days:['a','b','c','d','e','f','g'] },
      eras: [{ name:'AE', yearZero:1200 }], current: 1181 };
    root.calendars = { vale: root.calendar };
    root.gamelog = { targetId: root.children[1].id, calendarId: 'vale' };
    buildIndex(root); markDirty(); render();
  });
  await settle(pg);

  const r = await pg.evaluate(() => {
    const first = n => (n.text || '').split('\n', 1)[0].trim();
    openJournalEntry();          // the real-world log
    openChronicleDate();         // the in-world log, at its cursor
    const home = t => root.children.find(c => first(c) === t);
    const rungs = h => { const out = []; let n = h; while (n && (n.children || []).length) { n = n.children[0]; out.push(first(n)); } return out; };
    return {
      fictionDate: formatEpochDays(dueDateToday()),          // what a document date reads
      journal: rungs(home('Journal')).slice(0, 3),
      chronicle: rungs(home('World log')).slice(0, 3),
      realYear: String(new Date().getFullYear()),
    };
  });

  // The fiction really is live, or every assertion below passes on a document with no calendar.
  assert.match(r.fictionDate, /^1204-/, 'a document date must read in the fiction calendar: ' + r.fictionDate);
  // The chronicle is the fiction-dated log — the sibling that must NOT move with this fix.
  assert.equal(r.chronicle[0], '1204', 'the chronicle files under the world year: ' + r.chronicle.join('/'));
  // …and the journal is not.
  assert.equal(r.journal[0], r.realYear, 'the journal files under the real year: ' + r.journal.join('/'));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// The sibling of #1361, driven. A pill is expanded ONCE, at creation, so a rule declared above the
// rules it calls freezes `{name?}` markers into its result and shows them raw. Four members of the
// family did that under a tip reading "Click to re-generate"; two others already explained
// themselves. Source pins cannot see this: the markers only exist in a document that LOADED in that
// order, and the difference between the two states is what the pill SAYS.
test('a pill frozen before its rule existed says so, and one click heals it', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [
      mkNode('{rule tavern: The {adjective} Crown}'),   // declared ABOVE what it calls
      mkNode('{w := {weapon}}'),
      mkNode('{rule sign: The {nosuch} House}'),        // …and one that will never resolve
      mkNode('{rule adjective: Rusty | Salted}'),
      mkNode('{rule weapon: sword | axe}'),
    ];
    for (const n of root.children) { nodeMap.set(n.id, n); parentMap.set(n.id, root); }
    promoteLoadedShorthand(root); buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);

  const read = () => pg.evaluate(() => [...document.querySelectorAll('.node-content [class*="-roll"], .node-content .var-pill')]
    .map(e => ({ txt: e.textContent, marked: /gr-stale|var-stale/.test(e.className), tip: e.getAttribute('title') || '' })));

  const before = await read();
  const tavern = before.find(p => p.txt.startsWith('tavern'));
  const pick   = before.find(p => p.txt.startsWith('w='));
  const sign   = before.find(p => p.txt.startsWith('sign'));
  const clean  = before.find(p => p.txt.startsWith('adjective'));

  assert.match(tavern.txt, /\{adjective\?\}/, 'the load order must really freeze a marker, or nothing below is measured');
  for (const [name, p] of [['rule', tavern], ['pick', pick], ['missing', sign]])
    assert.equal(p.marked, true, `the ${name} pill must wear the mark, not only a tip`);
  assert.match(tavern.tip, /has a value now/, 'a name that resolves NOW says a click will fix it');
  // (the tip carries a trailing "Right-click for more…" hint, so match the phrase, not the end)
  assert.match(pick.tip, /has a value now[^.]*\. Click to re-roll\b/, "…in the verb that pill's own gesture uses");
  assert.match(sign.tip, /No rule or variable named "nosuch"/, 'a name that is still missing gets the plain-text sentence');
  // The negative case, or "everything is marked" would pass this test just as well.
  assert.equal(clean.marked, false, 'a pill that resolved cleanly must NOT be marked');
  assert.doesNotMatch(clean.tip, /has a value now/);

  // …and the advice is true: one click on the healable one resolves it and clears the mark.
  await pg.evaluate(() => {
    const el = [...document.querySelectorAll('.node-content .gr-roll')].find(e => e.textContent.startsWith('tavern'));
    for (const t of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
  });
  await settle(pg);
  const after = (await read()).find(p => p.txt.startsWith('tavern'));
  assert.doesNotMatch(after.txt, /\{adjective\?\}/, 'the click must actually re-generate: ' + after.txt);
  assert.equal(after.marked, false, 'and the mark clears with it');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
// Every command that opens a form, not a sample: each builds its own fields.
test('All commands: Tab from the search box goes back into the open form, with what was typed there, never behind the window', { skip: skip() }, async () => {
  const pg = await fresh();
  const FIELD = '.builder-pane input:not(:disabled), .builder-pane textarea';
  const open = () => pg.evaluate(() => {
    closeIo(); const kid = mkNode('Two'); root.children = [mkNode('One'), kid]; buildIndex(root, null); markDirty(); render();
    focusNodeAtOffset(kid.id, 2); launchBuilder();
  });
  const now = () => pg.evaluate(f => ({ inside: ioCard.contains(document.activeElement), value: ioCard.querySelector(f)?.value, text: root.children.map(n => n.text).join() }), FIELD);
  await open();
  const count = await pg.locator('.builder-item').count(), bad = []; let forms = 0;
  for (let i = 0; i < count; i++) {
    await open();
    const name = await pg.evaluate(([i, f]) => { const it = ioCard.querySelectorAll('.builder-item')[i]; it.click(); const el = ioCard.querySelector(f); if (!el) return null;
      if (el.type !== 'date') el.value = '5'; el.dispatchEvent(new Event('input', { bubbles: true })); return it.querySelector('.builder-typed').textContent; }, [i, FIELD]);
    if (name == null) continue;
    forms++;
    await settle(pg); await pg.evaluate(() => { ioCard.querySelector('.builder-search').focus(); });   // a form takes focus a frame after it opens
    const was = await now(); await pg.keyboard.press(forms % 2 ? 'Tab' : 'ArrowRight'); const is = await now();
    if (!is.inside || is.value !== was.value || is.text !== was.text || !await pg.evaluate(f => document.activeElement.matches(f), FIELD)) bad.push(`${name}: back ${JSON.stringify(is)}`);
    const again = await pg.evaluate(([i, f]) => { ioCard.querySelectorAll('.builder-item')[i].click(); return ioCard.querySelector(f)?.value; }, [i, FIELD]);
    if (again !== was.value) bad.push(`${name}: its row clicked again ${again}`);
    // Another command picked in the search instead: its page, still in the window, and the point as it was.
    await pg.locator('.builder-search').fill('heading'); await pg.keyboard.press('Tab'); const went = await now(); await pg.keyboard.type('Z'); const other = await now();   // before the letter: a key pressed behind the window is sent back to it
    if (!went.inside || !other.inside || other.text !== 'One,Two') bad.push(`${name}: to another ${JSON.stringify(other)}`);
  }
  // The same row again, then Enter or a double-click: still the form you were filling in.
  for (const again of ['Enter', 'double-click']) {
    await open();
    const row = pg.locator('.builder-item', { hasText: 'Meter' }).first();
    await row.click(); await settle(pg); await pg.locator('.builder-pane [data-bf="value"]').fill('77');
    if (again === 'Enter') { await row.click(); await pg.keyboard.press('Enter'); } else await row.dblclick();
    await settle(pg);
    assert.deepEqual(await pg.evaluate(() => [ioCard.querySelector('[data-bf="value"]')?.value, ioCard.contains(document.activeElement)]), ['77', true], again);
  }
  // One form, then another command's: the way back goes to the command that is highlighted.
  await open(); const search = pg.locator('.builder-search');
  for (const [q, v] of [['math', '6*7'], ['meter', '77']]) { await search.fill(q); await pg.keyboard.press('Enter'); await settle(pg); await pg.keyboard.type(v); }
  await search.fill('math'); await pg.keyboard.press('Tab'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [document.activeElement.id, ioCard.querySelectorAll('.builder-form').length]), ['io-fld-expr', 0], 'the math form, not the meter\'s');
  assert.ok(forms >= 15, 'precondition: commands with forms, found ' + forms);
  assert.deepEqual(bad, []);
  await open(); await pg.keyboard.type('dice'); await pg.keyboard.press('Enter'); await settle(pg); await pg.keyboard.type('4d8');
  await pg.locator('.builder-search').click(); await pg.keyboard.press('Tab'); await pg.keyboard.press('Enter'); await settle(pg);
  assert.match(await pg.evaluate(() => { commitActiveEdit(); return root.children[1].dice?.[0]?.expr ?? root.children[1].text; }), /4d8/, 'and Enter there inserts it');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});
test('All commands on a phone: a tap on the search and back leaves the open form as it was', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => { root.children = [mkNode('One'), mkNode('Two')]; buildIndex(root, null); markDirty(); render(); focusNodeAtOffset(root.children[1].id, 3); launchBuilder(); });
  await pg.evaluate(() => { [...ioCard.querySelectorAll('.builder-item')].find(el => el.querySelector('.builder-typed').textContent.startsWith('2d6+3')).click(); });
  await pg.locator('#io-fld-expr').tap(); await pg.keyboard.type('4d8');
  await pg.locator('.builder-search').tap();
  await pg.evaluate(() => { ioCard.querySelector('.builder-pane').focus(); });   // what a tap on the form's plain text does
  assert.deepEqual(await pg.evaluate(() => [ioCard.querySelector('#io-fld-expr')?.value, ioCard.contains(document.activeElement), root.children[1].text]), ['4d8', true, 'Two']);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('UXP-333 the guide and All commands can be read by heading', { skip: skip() }, async () => {
  const pg = await fresh();
  const names = async level => (await pg.locator('#io-card').getByRole('heading', { level }).allTextContents()).map(s => s.trim());
  await pg.evaluate(() => openGuide(GUIDE.find(e => e.cat === 'writing').id)); await settle(pg);
  const topic = await pg.evaluate(() => GUIDE.find(e => e.cat === 'writing').title);
  assert.deepEqual(await names(2), ['Concept guide']);
  const groups = await names(3);
  assert.equal(groups.length, 11, 'ten topic groups and the open topic');
  assert.ok(groups.includes('Writing & formatting'));
  assert.equal(groups.at(-1), topic);
  await pg.evaluate(() => openGuide(GUIDE.find(e => e.cat === 'shortcuts').id)); await settle(pg);
  assert.deepEqual(await names(4), await pg.evaluate(() => [...SC_SECTIONS]), 'every shortcut section');
  await pg.evaluate(() => { closeIo(); launchBuilder(); }); await settle(pg);
  assert.equal((await names(2)).length, 1);
  assert.equal((await names(3)).length, 1, 'the command shown in the reading pane');
});

// #1552 — the guide nav's ends, DRIVEN. A source pin cannot see this: Home/End/ArrowLeft were all
// bound-looking absences rather than broken code, and the measurement that found them was a browser
// one — with 97 topics in the nav, Home, End, PageUp and PageDown each moved focus NOWHERE, so the
// last category was 90-odd ArrowDowns away, and ArrowRight into the reading pane was a ONE-WAY trip.
// ux-discipline §3 requires Home/End of a roving overlay group ("Ends CLAMP, never wrap"), and the
// File menu one panel over had bound them all along, so it was also a P1 split between two lists
// that look identical. PageUp/PageDown stay unbound on purpose (the File menu does not bind them).
// This asserts on WHERE FOCUS WENT, which is the only thing that distinguishes a live binding from
// a handler nobody can reach.
test('#1552 the guide nav answers Home/End, and ArrowLeft returns from the reading pane',
  { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.click('#sc-toggle');
  await settle(pg);

  const at = () => pg.evaluate(() => {
    const a = document.activeElement;
    return { cls: (a && a.className) || '', text: ((a && a.textContent) || '').trim().slice(0, 40) };
  });

  const navBtns = await pg.evaluate(() => document.querySelectorAll('#io-card .guide-nav-btn').length);
  assert.ok(navBtns > 40, `the guide nav should hold every topic (got ${navBtns}) — did the panel not open?`);

  await pg.keyboard.press('Tab');            // search box -> first nav button
  await settle(pg);
  const first = await at();
  assert.match(first.cls, /guide-nav-btn/, 'Tab from the search box must land in the nav');

  await pg.keyboard.press('End');
  await settle(pg);
  const last = await at();
  assert.match(last.cls, /guide-nav-btn/, 'End must keep focus in the nav');
  assert.notEqual(last.text, first.text, 'End must MOVE focus, not sit still (the defect this pins)');
  const lastLabel = await pg.evaluate(() => {
    const b = document.querySelectorAll('#io-card .guide-nav-btn');
    return (b[b.length - 1].textContent || '').trim().slice(0, 40);
  });
  assert.equal(last.text, lastLabel, 'End must land on the LAST topic, and clamp there');

  await pg.keyboard.press('End');            // clamps, never wraps (§3)
  await settle(pg);
  assert.equal((await at()).text, lastLabel, 'End again must clamp on the last topic, not wrap');

  await pg.keyboard.press('Home');
  await settle(pg);
  assert.equal((await at()).text, first.text, 'Home must return to the first topic');

  // ArrowRight into the pane, ArrowLeft back out — the round trip that used to be one-way.
  await pg.keyboard.press('ArrowRight');
  await settle(pg);
  const pane = await at();
  assert.match(pane.cls, /guide-pane/, 'ArrowRight must move focus into the reading pane');
  await pg.keyboard.press('ArrowLeft');
  await settle(pg);
  const back = await at();
  assert.match(back.cls, /guide-nav-btn/, 'ArrowLeft must bring focus back to the nav, not strand it on the pane');

  assert.deepEqual(pageErrors, [], 'the guide panel must drive without page errors');
});

// #1571: the two data-loss defects a source pin structurally cannot reach, because in both of them
// `node.text` is byte-identical before and after and only the RENDER differs.
//
// Found by driving, not by reading: the app has ~2245 unit tests and 87 driven checks, and both of
// these sat under all of them. That is the #1427 case restated -- presence is not proof -- and it is
// why they are pinned HERE rather than in a scratch script nobody runs twice.

test('#1571 every pasted line becomes a live pill, not just the last one', { skip: skip() }, async () => {
  // handlePaste built its points with mkNode() and never promoted them, so exactly ONE line went
  // live: the last, because focusNode puts that one in edit mode and exitEdit converts on the way
  // out. Every earlier line stayed literal `{…}` text and was SAVED that way. guide/cookbook.md's
  // whole delivery mechanism is "paste the block in", so the omission sat on the documented
  // onboarding path -- and a per-line workaround (visit each pasted point by hand) is not one.
  const pg = await fresh();
  await blankWithCaret(pg);
  // A synthetic `paste` event, NOT navigator.clipboard + Control+V: the OS clipboard needs a
  // permission CI's Chromium denies ("Write permission denied"), and it is not the app's code
  // anyway. This dispatches what handlePaste actually receives, through the real listener that
  // `content.addEventListener('paste', …)` registers.
  await pg.evaluate(() => {
    const el = document.querySelector('.node-content[data-editing]') || document.querySelector('.node-content');
    const dt = new DataTransfer();
    dt.setData('text/plain', 'Session log\nDamage {2d6}\nCost {= 3 * 40}\nColour {red | blue}\nLast line {2d6}');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);

  const r = await pg.evaluate(() => ({
    texts: root.children.map(n => n.text),
    records: root.children.map(n => (n.dice || []).length + (n.math || []).length + (n.grammar || []).length),
  }));
  // Four of the five lines carry a brace; the plain first line is the control that must NOT gain one.
  assert.equal(r.texts.length, 5, 'the paste must land as five points');
  assert.deepEqual(r.texts.filter(t => t.includes('{')), [],
    'no pasted line may keep raw {…} shorthand: ' + JSON.stringify(r.texts));
  assert.deepEqual(r.records, [0, 1, 1, 1, 1],
    'each brace-carrying line gets exactly one record, and the plain line gets none');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1571 undo then redo keeps the pill record, on every prunable sidecar', { skip: skip() }, async () => {
  // applyEntry ran pruneArtifacts and threw the return value away, so the first Ctrl+Z discarded
  // exactly what the next Ctrl+Shift+Z needed. All EIGHT families came back as "(missing data)" and
  // autosaved that way. Asserted on the FROZEN VALUE, not just "a pill exists": a re-rolled pill
  // would also be a loss, and the value is what proves the original record came back rather than a
  // fresh one being minted.
  const KINDS = [
    ['dice',    'Damage {2d6}'],
    ['math',    'Ferry {= 40 * 2}'],
    ['grammar', 'Colour {red | blue}'],
    ['vars',    'HP {hp := 10}'],
    ['est',     'Travel {2 to 5}'],
    ['seq',     'State {seq s: A|B}'],
    ['markov',  'Chain {markov: sunny→cloudy, cloudy→sunny}'],
    ['queries', 'Open {count: is:todo}'],
  ];
  const pg = await fresh();
  const lost = [], vacuous = [];
  for (const [kind, line] of KINDS) {
    await blankWithCaret(pg);
    await pg.keyboard.type(line, { delay: 5 });
    await settle(pg);
    await pg.keyboard.press('Escape');
    await settle(pg);
    const before = await pg.evaluate(() => ({
      screen: document.querySelector('.node-content').innerText.replace(/\s+/g, ' ').trim(),
      text: root.children[0].text,
    }));
    // A row whose brace never promoted would pass every assertion below while testing nothing.
    if (before.text.includes('{')) { vacuous.push(kind); continue; }

    await pg.keyboard.press('Control+z');
    await settle(pg);
    await pg.keyboard.press('Control+Shift+z');
    await settle(pg);
    // applyEntry ends in focusNode, so the point is back in EDIT mode, where artifacts legitimately
    // unfold to `{…}`. Reading the screen there compares an unfolded buffer against a folded render
    // and reports a loss that is not one.
    await pg.keyboard.press('Escape');
    await settle(pg);

    const after = await pg.evaluate(() => ({
      screen: document.querySelector('.node-content').innerText.replace(/\s+/g, ' ').trim(),
      bad: document.querySelectorAll('[aria-label*="missing data"], .math-bad, .dice-bad, .gr-bad, .var-bad, .est-bad, .mk-bad').length,
    }));
    if (after.bad || after.screen !== before.screen)
      lost.push(`${kind}: "${before.screen}" -> "${after.screen}"${after.bad ? ' (bad pill)' : ''}`);
  }
  assert.deepEqual(vacuous, [],
    'these lines never promoted, so their rows proved nothing: ' + vacuous.join(', '));
  assert.deepEqual(lost, [],
    'undo->redo must restore the pill AND its frozen value:\n  ' + lost.join('\n  '));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1571 a left-fixed contest agrees with the number it feeds math', { skip: skip() }, async () => {
  // The pill printed "short by 2" while `{= L}` handed math +2 and `{= L > 0}` lit a TICK on a
  // failed roll. Only the stored margin was wrong -- the label was derived from the totals and was
  // right the whole time -- so the two halves of the guide's promised "either side can be a fixed
  // target" behaved oppositely. A target of 7 against 2d6 makes all three outcomes common, so this
  // does not pass by only ever seeing one branch.
  // A d1 always rolls 1, so each of these forces ONE outcome with certainty. The first draft rolled
  // {L := 7 vs 2d6} twenty-two times and HOPED to see all three, which is both slow and a latent
  // flake: "met it" needs an exact 7, so ~2% of runs would have missed it and failed on the census
  // rather than on the defect. Three certain cases beat twenty-two hopeful ones.
  const CASES = [
    ['1d1+9', 'beat by 3', 3],    // roll 10 against a target of 7
    ['1d1+6', 'met it', 0],       // roll 7
    ['1d1', 'short by 6', -6],    // roll 1
  ];
  const pg = await fresh();
  const bad = [];
  for (const [roll, label, margin] of CASES) {
    await blankWithCaret(pg);
    await pg.keyboard.type(`Duel {L := 7 vs ${roll}} m {= L} w {= L > 0}`, { delay: 3 });
    await settle(pg);
    await pg.keyboard.press('Escape');
    await settle(pg);
    const r = await pg.evaluate(() => {
      const rec = root.children[0].vars.find(v => v.versus);
      return { pill: document.querySelector('.var-versus').innerText.replace(/\s+/g, ' ').trim(),
               maths: [...document.querySelectorAll('.math-roll')].map(e => e.innerText.replace(/\s+/g, ' ').trim()),
               target: rec.versus.leftTotal, roll: rec.versus.rightTotal, rolled: Number(rec.rolled) };
    });
    if (!r.pill.includes(label)) bad.push(`${r.pill}: expected the verdict "${label}"`);
    if (r.rolled !== margin) bad.push(`${r.pill}: margin ${r.rolled}, expected ${margin} (roll - target)`);
    if (r.rolled !== r.roll - r.target)
      bad.push(`${r.pill}: margin ${r.rolled} is not roll(${r.roll}) - target(${r.target})`);
    const wantTick = r.rolled > 0;
    if ((r.maths[1] || '').includes('✓') !== wantTick)
      bad.push(`${r.pill}: "${r.maths[1]}" contradicts the verdict`);
  }
  assert.deepEqual(bad, [], 'the verdict and the math value must agree:\n  ' + bad.join('\n  '));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('G7 a contest against your own number reads from your side', { skip: skip() }, async () => {
  // Driven in the depth inventory: `{prog vs 1d10}` read "beat by 4" when the player MISSED, because
  // the words followed the die. A d1 forces each outcome. The last row is the negative case: a roll
  // that carries the player's own modifier is their roll, so it keeps the roll's wording.
  const CASES = [
    ['prog vs 1d1+9', 'you fall short by 4', 4],    // die 10 against progress 6
    ['prog vs 1d1+2', 'you beat it by 3', -3],      // die 3
    ['1d1+5 vs prog', 'you match it', 0],           // die 6, the reader on the right
    ['1d1+prog vs 9', 'short by 2', -2],            // 7 against a DC: the roll is the reader's
  ];
  const pg = await fresh();
  const bad = [];
  for (const [src, label, margin] of CASES) {
    await blankWithCaret(pg);
    await pg.keyboard.type(`Track {prog := 6} then {p := ${src}} m {= p}`, { delay: 3 });
    await settle(pg);
    await pg.keyboard.press('Escape');
    await settle(pg);
    const r = await pg.evaluate(() => {
      const el = document.querySelector('.var-versus');
      return { pill: el ? el.querySelector('.vs-margin').innerText.trim() : null, tip: el && el.title,
               math: [...document.querySelectorAll('.math-roll')].map(e => e.innerText.replace(/\s+/g, ' ').trim()).pop() };
    });
    if (r.pill !== label) bad.push(`${src}: pill reads "${r.pill}", expected "${label}"`);
    if (!(r.math || '').includes(String(margin))) bad.push(`${src}: {= p} reads "${r.math}", expected the roll's margin ${margin}`);
    if (label.startsWith('you') && !/the roll's margin/.test(r.tip || '')) bad.push(`${src}: tip "${r.tip}" does not name the roll's margin`);
  }
  assert.deepEqual(bad, [], 'your number reads from your side; the margin math reads stays the roll\'s:\n  ' + bad.join('\n  '));
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('G3 a printed range table pasted into the Roll table dialog rolls with the book\'s odds', { skip: skip() }, async () => {
  // Driven in the depth inventory: `{rule r: 1-3 gold | 4-6 gem}` rolled "1-3 gold", the range as
  // text and every row equally likely. Typed with real keystrokes into the @ Roll table dialog:
  // a gap first (the preview names the line and the dialog will not submit), then the fixed table.
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('@loot', { delay: 14 }); await settle(pg);
  await pg.evaluate(() => document.querySelector('#io-card .builder-insert-btn')?.click());
  await settle(pg);
  const title = await pg.evaluate(() => document.querySelector('#io-card')?.innerText || '');
  assert.match(title, /New roll table/, 'the @ menu opened the Roll table dialog');
  await pg.evaluate(() => document.querySelector('#io-card textarea').focus());
  const state = () => pg.evaluate(() => ({
    bad: document.querySelector('#io-card .io-preview-bad')?.textContent || null,
    note: document.querySelector('#io-card .io-preview-note')?.textContent || null,
    disabled: document.querySelector('#io-card .io-btn.primary')?.disabled,
  }));
  await pg.keyboard.type('Encounters\n01-14 Goblins\n16-30 Wolves\n31-95 Nothing\n96-00 Dragon', { delay: 3 });
  await settle(pg);
  let s = await state();
  assert.match(s.bad || '', /^Nothing covers 15: line 2 \(“01-14 Goblins”\) ends at 14 and line 3/, 'the gap is named, by line');
  assert.equal(s.disabled, true, 'and a table with a gap cannot be made');
  // fix the row the message named: 01-14 becomes 01-15
  await pg.keyboard.press('Control+Home'); await pg.keyboard.press('ArrowDown');
  await pg.keyboard.press('End'); for (let i = 0; i < 'Goblins'.length + 1; i++) await pg.keyboard.press('ArrowLeft');
  await pg.keyboard.press('Backspace'); await pg.keyboard.type('5', { delay: 3 });
  await settle(pg);
  s = await state();
  assert.equal(s.bad, null, `the fixed table reads: ${s.bad}`);
  assert.match(s.note || '', /^A d100 table named encounters/, 'the preview names the die it found');
  assert.equal(s.disabled, false);
  await pg.keyboard.press('Control+Enter');
  await settle(pg);
  const r = await pg.evaluate(() => {
    const n = root.children[0], g = (n.grammar || [])[0];
    return { def: g && g.def, shown: [...document.querySelectorAll('.gr-roll .gr-result')].map(e => e.textContent), dialog: !!document.querySelector('#io-card') && document.querySelector('#io-card').offsetParent !== null };
  });
  assert.equal(r.def, 'encounters: Goblins 15 | Wolves 15 | Nothing 65 | Dragon 5', 'the weights are the book\'s odds');
  assert.equal(r.shown.length, 1, 'one pill');
  assert.ok(['Goblins', 'Wolves', 'Nothing', 'Dragon'].includes(r.shown[0]), `the pill shows only the result, got ${JSON.stringify(r.shown[0])}`);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1571 freezing or exporting a contest keeps it, instead of writing a question mark', { skip: skip() }, async () => {
  // frozenTokenText's var arm read the resolved varMap, where a contest is not a plain number: an
  // ANONYMOUS one froze to " = ?" and a NAMED one to its bare margin. Not export-only -- "Freeze to
  // text" writes that string into the LIVE document behind a "Pill frozen to text." toast, which is
  // a silent success claim over total data loss (P4).
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('Duel {2d6 vs 2d6} and {hit := 2d6 vs 2d6}', { delay: 4 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);

  const r = await pg.evaluate(() => ({
    screen: document.querySelector('.node-content').innerText.replace(/\s*=\s*/g, ' = ').replace(/\s+/g, ' ').trim(),
    markdown: toMarkdown(root).trim(),
    plain: toPlainText(root).trim(),
  }));
  // The export has to carry BOTH totals and the verdict, exactly as the screen reads them.
  const body = r.screen.replace(/^Duel /, '');
  assert.ok(/\d+ vs \d+ · (won by \d+|tie|mixed)/.test(r.markdown),
    'markdown must keep both totals and the verdict, got: ' + r.markdown);
  assert.ok(r.markdown.includes(body), `markdown must read as the screen does.\n  screen: ${r.screen}\n  md:     ${r.markdown}`);
  assert.equal(r.plain.replace(/^Duel /, ''), body, 'and plain text must agree with it');
  assert.doesNotMatch(r.markdown, /=\s*\?/, 'and never the "= ?" the anonymous contest used to become');

  // The live-document door, which is the destructive one.
  const frozen = await pg.evaluate(() => {
    const n = root.children[0];
    const m = /\[\[var:([a-z0-9]+)\]\]/i.exec(n.text);       // the ANONYMOUS contest, the total-loss case
    freezePillToText(n, 'var', m[1]);
    return n.text;
  });
  assert.ok(/\d+ vs \d+ · (won by \d+|tie|mixed)/.test(frozen),
    'Freeze to text must write the contest the pill was showing, got: ' + frozen);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1572: three defects the live drive found, all of them invisible to a source pin for the same
// reason -- the code was PRESENT and simply did not do what it claimed. Two of them had a green pin
// sitting over them the whole time.

test('#1572 the document-tab chords actually reach their handler', { skip: skip() }, async () => {
  // `ctrl && e.shiftKey && e.key===']'` is unsatisfiable: Shift is required, and with Shift held the
  // browser delivers `}`. So both advertised chords did nothing for their whole life, and the source
  // pin that guarded them SPELLED THE UNSATISFIABLE CONDITION, so it was green throughout.
  // cycleDocTab needs two open tabs and a connected folder, neither of which a file:// page has, so
  // this spies the handler: what was broken is the chord REACHING it, not what it then does.
  const pg = await fresh();
  assert.equal(await pg.evaluate(() => typeof window.cycleDocTab), 'function',
    'cycleDocTab must be reachable as a global for this spy to mean anything');
  await pg.evaluate(() => { window.__calls = []; window.cycleDocTab = (dir) => window.__calls.push(dir); });
  await pg.keyboard.press('Control+Shift+BracketRight');
  await settle(pg);
  await pg.keyboard.press('Control+Shift+BracketLeft');
  await settle(pg);
  assert.deepEqual(await pg.evaluate(() => window.__calls), [1, -1],
    'Ctrl/Cmd+Shift+] must cycle forward and Ctrl/Cmd+Shift+[ back');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1572 a to-do checkbox announces which to-do it ticks', { skip: skip() }, async () => {
  // Chromium reported role=checkbox, name="" on every one of them.
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('- [ ] Buy milk', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const checkbox = pg.getByRole('checkbox', { name: 'Buy milk', exact: true });
  assert.equal(await checkbox.count(), 1, 'the checkbox is exposed by role with the to-do text as its accessible name');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1616 Enter and Tab while editing stamp the point and keep structural and text undo separate', { skip: skip() }, async () => {
  const pg = await fresh();
  const inspect = () => pg.evaluate(() => {
    const walk = (nodes, depth = 0) => nodes.flatMap(n => [{
      text: n.text,
      depth,
      stamps: (n.props || []).filter(p => p.key === 'created' || p.key === 'edited').map(p => p.key).sort().join(','),
    }, ...walk(n.children || [], depth + 1)]);
    return { points: walk(root.children), undo: undoStack.length };
  });

  const failures = [];
  for (const key of ['Enter', 'Tab']) {
    if (key === 'Enter') {
      await blankWithCaret(pg);
    } else {
      await pg.evaluate(() => {
        root.children = [mkNode('Anchor'), mkNode('')];
        buildIndex(root); markDirty(); render();
      });
      await settle(pg);
      await pg.evaluate(() => {
        const c = [...document.querySelectorAll('.node-content[data-id]')].find(el => nodeById(el.dataset.id)?.text === '');
        const n = nodeById(c.dataset.id);
        enterEdit(c, n); c.focus();
      });
      await settle(pg);
    }
    await pg.evaluate(() => { undoStack.length = 0; redoStack.length = 0; });
    const initial = await inspect();
    await pg.keyboard.type(`typed-${key.toLowerCase()}`, { delay: 5 });
    await pg.keyboard.press(key); // still editing: Enter splits; Tab indents.
    await settle(pg);
    await pg.keyboard.press('Escape'); // leave the edit and commit it
    await settle(pg);

    const after = await inspect();
    const typedAfter = after.points.filter(p => p.text.includes(`typed-${key.toLowerCase()}`));
    if (typedAfter.length !== 1) failures.push(`${key}: the typed point remains in the document`);
    if (typedAfter[0]?.stamps !== 'created,edited') {
      failures.push(`${key}: typed point has created+edited stamps, got ${JSON.stringify(after.points)}`);
    }
    if (!(after.undo > 0)) failures.push(`${key}: the edit is undoable`);

    // The key's structural change is one undo entry; committing the typed text and stamps is the
    // previous entry. Undo the structure first and prove the stamped text survives it.
    await pg.keyboard.press('Control+z');
    await settle(pg);
    const structureUndone = await inspect();
    const typed = structureUndone.points.filter(p => p.text.includes(`typed-${key.toLowerCase()}`));
    if (typed.length !== 1 || typed[0].stamps !== 'created,edited') {
      failures.push(`${key}: one undo keeps the typed point and its stamps, got ${JSON.stringify(structureUndone.points)}`);
    }
    if (key === 'Enter' && structureUndone.points.length !== 1) failures.push(`Enter: one undo removes the split point, got ${JSON.stringify(structureUndone.points)}`);
    if (key === 'Tab' && typed[0]?.depth !== 0) failures.push(`Tab: one undo restores the point to its original depth, got ${JSON.stringify(structureUndone.points)}`);

    await pg.keyboard.press('Control+z');
    await settle(pg);
    const textUndone = await inspect();
    if (JSON.stringify(textUndone.points) !== JSON.stringify(initial.points)) {
      failures.push(`${key}: the second undo restores the original unstamped tree, got ${JSON.stringify(textUndone.points)}`);
    }
  }
  assert.deepEqual(failures, []);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1572 a chooser pill shows the value it picked, even when that value is 0 or 1', { skip: skip() }, async () => {
  // The guide's own verbatim example, in the ordinary out-of-stock case: the answer is the number 0
  // (this item costs nothing because there is none), and the pill said ✗ and announced "false".
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('Stock {stock := 0} Price {price := 25} Line {= if(stock>0, price, 0)}', { delay: 4 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const chooser = await pg.evaluate(() => {
    const e = [...document.querySelectorAll('.math-roll')].pop();
    return { shown: e.innerText.replace(/\s+/g, ' ').trim(), aria: e.getAttribute('aria-label') };
  });
  assert.equal(chooser.shown, '0', 'the pill shows the chosen number: ' + chooser.shown);
  assert.doesNotMatch(chooser.shown, /[✓✗]/, 'never a verdict glyph for a chosen quantity');
  assert.match(chooser.aria, /=\s*0\./, 'and announces the number, not "false": ' + chooser.aria);

  // The negative control, in the SAME page: a real test must still read as a verdict, or this
  // "fix" would just have deleted the ✓/✗ feature the guide documents.
  await blankWithCaret(pg);
  await pg.keyboard.type('Alive {hp := 3} {= hp > 0}', { delay: 4 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const test0 = await pg.evaluate(() => {
    const e = [...document.querySelectorAll('.math-roll')].pop();
    return { shown: e.innerText.replace(/\s+/g, ' ').trim(), aria: e.getAttribute('aria-label') };
  });
  assert.match(test0.shown, /✓/, 'a comparison still reads as a pass: ' + test0.shown);
  assert.match(test0.aria, /true/, 'and still announces true');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1573: two more from the live drive. The first is a silent, un-undoable mutation of the reader's
// document; the second is a sentence that describes the wrong arithmetic to a screen reader.

test('#1573 zooming into a childless point does not leave a point behind', { skip: skip() }, async () => {
  // render() mints a child so a zoomed childless point has somewhere to type. Nothing removed it,
  // so zoom in and straight back out and the document has grown by an empty point -- with no undo
  // entry (measured: undoStack.length 0) and autosaved into the file.
  const pg = await fresh();
  const tree = () => pg.evaluate(() => {
    const w = (n, d = 0, o = []) => { o.push('  '.repeat(d) + JSON.stringify(n.text)); (n.children || []).forEach(c => w(c, d + 1, o)); return o; };
    return root.children.flatMap(n => w(n));
  });
  const seedDoc = (lines) => pg.evaluate((ls) => {
    const stack = [root]; root.children = [];
    for (const raw of ls) {
      const depth = Math.floor(raw.match(/^ */)[0].length / 2);
      const n = mkNode(raw.trim());
      (stack[depth] || root).children.push(n); stack[depth + 1] = n;
    }
    buildIndex(root); markDirty(); render();
  }, lines);

  await seedDoc(['Alpha', '  Leaf', 'Beta']);
  const before = await tree();
  await pg.evaluate(() => zoomInto(root.children[0].children[0].id));
  await settle(pg);
  await pg.evaluate(() => zoomTo(null));
  await settle(pg);
  assert.deepEqual(await tree(), before, 'a round trip through a childless point must change nothing');

  // Zooming childless -> ANOTHER point cleans up too, not only zooming out.
  await seedDoc(['Alpha', '  Leaf', 'Beta']);
  await pg.evaluate(() => zoomInto(root.children[0].children[0].id));
  await settle(pg);
  await pg.evaluate(() => zoomInto(root.children[1].id));
  await settle(pg);
  await pg.evaluate(() => zoomTo(null));
  await settle(pg);
  assert.deepEqual(await tree(), before, 'and neither does a hop to a different point');

  // THE THREE THINGS THAT MUST NOT BREAK. The minted point is load-bearing: a blank document needs
  // one to type into, and a point the reader actually wrote in is theirs.
  await pg.evaluate(() => { root.children = []; buildIndex(root); markDirty(); render(); });
  await settle(pg);
  assert.deepEqual(await tree(), ['""'], 'a blank document still gets its one point to type into');

  await seedDoc(['Alpha', '  Leaf', 'Beta']);
  await pg.evaluate(() => zoomInto(root.children[0].children[0].id));
  await settle(pg);
  await pg.evaluate(() => {
    const c = document.querySelector('.node-content[data-id]');
    const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus();
  });
  await pg.keyboard.type('real content', { delay: 4 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  await pg.evaluate(() => zoomTo(null));
  await settle(pg);
  assert.deepEqual(await tree(), ['"Alpha"', '  "Leaf"', '    "real content"', '"Beta"'],
    'a point the reader typed into is theirs and stays');

  await seedDoc(['Alpha', '  Kid one', 'Beta']);
  const withKids = await tree();
  await pg.evaluate(() => zoomInto(root.children[0].id));
  await settle(pg);
  await pg.evaluate(() => zoomTo(null));
  await settle(pg);
  assert.deepEqual(await tree(), withKids, 'a point that already has children is untouched');

  // An EMPTY child the reader made is still theirs. This is the case the _provisional mark exists
  // for, and without it the first draft of this test passed anyway: the "typed into it" case above
  // is non-empty, so it survives with or without the mark, and the mark was untested. An empty
  // point is a legitimate thing to have made -- a placeholder waiting for words.
  await pg.evaluate(() => {
    root.children = [mkNode('Alpha'), mkNode('Beta')];
    root.children[0].children = [mkNode('')];          // the reader's own empty child, unmarked
    buildIndex(root); markDirty(); render();
  });
  await settle(pg);
  const withEmptyKid = await tree();
  assert.deepEqual(withEmptyKid, ['"Alpha"', '  ""', '"Beta"'], 'the fixture is what this claims to test');
  await pg.evaluate(() => zoomInto(root.children[0].id));
  await settle(pg);
  await pg.evaluate(() => zoomTo(null));
  await settle(pg);
  assert.deepEqual(await tree(), withEmptyKid,
    'an empty child the reader created must survive the round trip -- only render\'s own is cleaned up');

  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('opening a point by tap is for reading: no edit, no keyboard, and the ways on and back still work', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    const i = mkNode('Ideas'), b = mkNode('Budget'); i.children = [mkNode('Tram early'), mkNode(`See [[#${b.id}]]`)]; b.children = [mkNode('Train')];
    root.children = [i, b, mkNode('Empty')]; buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
  const now = () => pg.evaluate(() => ({ open: zoomRoot.id && nodeById(zoomRoot.id).text, edit: pointEdit.id != null || document.activeElement.isContentEditable, bar: editBar.classList.contains('on') }));
  const reading = t => ({ open: t, edit: false, bar: false });
  const bullet = t => pg.locator('.node-row', { hasText: t }).first().locator('.bullet');
  for (const t of ['Ideas', 'Empty']) {
    // Every tip said, not the one showing now: the swipe tip of a new page may come up over it.
    if (t === 'Ideas') await pg.evaluate(() => { window.__tips = []; const say = flashHint; flashHint = (...a) => { __tips.push(a[0]); return say(...a); }; });
    await bullet(t).tap(); await waitFn(pg, () => zoomRoot.id != null);
    if (t === 'Ideas') assert.match(await pg.evaluate(() => __tips.join('\n')), /Tap Home at the top to go back/, 'the tip, shown once, names what a phone has');
    await settle(pg);
    assert.deepEqual(await now(), reading(t), `${t}: open, and not being edited`);
    await pg.locator('.crumb', { hasText: 'Home' }).tap(); await waitFn(pg, () => zoomRoot.id == null);
  }
  assert.equal(await pg.evaluate(() => root.children[2].children.length), 0, 'looking into an empty point leaves nothing in it');
  await bullet('Ideas').tap(); await waitFn(pg, () => zoomRoot.id != null); await settle(pg);
  await pg.locator('.node-content .node-link, .node-content a, .node-content [data-target]').first().tap(); await settle(pg);
  assert.deepEqual(await now(), reading('Budget'), 'a link opens its point the same way');
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.notEqual((await now()).open, 'Budget', 'Escape still goes back, for a phone with a keyboard');
  await pg.evaluate(() => { zoomOut(); zoomOut(); }); await settle(pg);
  await bullet('Ideas').tap(); await waitFn(pg, () => zoomRoot.id != null); await settle(pg);
  await pg.locator('.node-content', { hasText: 'Tram early' }).tap(); await settle(pg);
  assert.equal((await now()).edit, true, 'tapping the text is what edits it');
  // A journal day is opened to write in it, so there the caret is ready.
  await pg.evaluate(() => { zoomOut(); document.activeElement?.blur(); }); await settle(pg);
  await bullet('Budget').tap(); await waitFn(pg, () => zoomRoot.id != null);   // the last thing used was a finger
  await pg.evaluate(() => openJournalEntry('2027-01-05')); await waitFn(pg, () => zoomRoot.id != null && nodeById(zoomRoot.id).text !== 'Budget');
  await settle(pg); await pg.keyboard.type('Rain'); await settle(pg);
  assert.ok(await pg.evaluate(() => { commitActiveEdit(); const d = nodeById(zoomRoot.id); return [d, ...d.children].some(n => n.text.includes('Rain')); }), 'what is typed next is kept in that day');
  // Opened from a hardware keyboard, the caret lands in the list as it does on a desktop.
  await pg.evaluate(() => { zoomRoot.home(); render(); focusNode(root.children[0].id); }); await settle(pg);
  await pg.keyboard.press('Control+Enter'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [nodeById(zoomRoot.id).text, nodeById(pointEdit.id)?.text]), ['Ideas', 'Tram early']);
  assert.deepEqual(pageErrors, []);
  await touchCtx.close();
});

// #1580: the cleanup above judged "empty" from a field list kept inside dropProvisionalChild (text,
// children, props, the pill sidecars). The command browser builds a query base on the minted point
// IN PLACE and stamps nothing, so this exact sequence deleted the base on zoom out, autosaved the
// loss, and one undo gave back an empty point with no query. Measured on origin/main: kids 0.
test('#1580 a query base built on the point a zoom minted survives the zoom out, and saves', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { root.children = [mkNode('Alpha'), mkNode('Beta')]; buildIndex(root); markDirty(); render(); });
  await settle(pg);
  const [alpha, beta] = await pg.evaluate(() => root.children.map(n => n.id));
  const kids = (id) => pg.evaluate((i) => nodeById(i).children.map(k => ({ text: k.text, qbase: k.qbase?.expr ?? null, mark: !!k._provisional })), id);
  await pg.evaluate((id) => { const c = document.querySelector(`.node-content[data-id="${id}"]`); enterEdit(c, nodeById(id)); c.focus(); }, alpha);
  await pg.keyboard.press('Control+Enter');                    // zoom in: render mints a point to type into
  await settle(pg);
  assert.deepEqual(await kids(alpha), [{ text: '', qbase: null, mark: true }], 'the fixture: one point, and render minted it');

  await pg.keyboard.press('Control+k'); await settle(pg);
  await pg.keyboard.type('query base', { delay: 3 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await pg.evaluate(() => document.querySelector('#io-card .io-title')?.textContent), 'New query base');
  await pg.keyboard.type('is:todo', { delay: 3 }); await settle(pg);
  await pg.evaluate(() => [...document.querySelectorAll('#io-card button')].find(b => b.textContent.trim() === 'Create').click());
  await settle(pg);
  const built = await pg.evaluate((id) => { const k = nodeById(id).children[0]; return { type: k.type, text: k.text, props: (k.props || []).length }; }, alpha);
  assert.deepEqual(built, { type: 'base', text: '', props: 0 },
    'the base is built in place and unstamped: exactly the shape the old list read as empty');

  await pg.evaluate(() => document.activeElement?.blur()); await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);    // zoom out
  assert.equal(await pg.evaluate(() => zoomRoot.id), null, 'Escape zoomed out');
  assert.deepEqual((await kids(alpha)).map(k => k.qbase), ['is:todo'], 'the query base is still there after the zoom out');
  await pg.evaluate(() => flushPendingAutosave());
  await waitFn(pg, () => !USE_DOCUMENT_REVISIONS || !pendingRevision);
  const saved = await pg.evaluate(async (id) => {
    const back = fromOpml(toOpml(root)).children[0].children[0];
    const j = JSON.parse(USE_DOCUMENT_REVISIONS
      ? [...recoveryHeads(await readBrowserCopies())].find(c => c.docId === root.docId)?.raw
      : localStorage.getItem(AUTOSAVE_KEY));
    const a = j.root.children.find(n => n.id === id);
    return { opml: back?.qbase?.expr ?? null, autosave: a?.children?.[0]?.qbase?.expr ?? null };
  }, alpha);
  assert.deepEqual(saved, { opml: 'is:todo', autosave: 'is:todo' }, 'and it reaches the file and the autosave');

  // THE NEGATIVE CASE: a minted point nobody touched is still cleaned up.
  await pg.evaluate((id) => zoomInto(id), beta); await settle(pg);
  assert.equal((await kids(beta)).length, 1, 'zooming into Beta mints one point');
  await pg.evaluate(() => zoomTo(null)); await settle(pg);
  assert.deepEqual(await kids(beta), [], 'and an untouched one is removed on the way out');

  // A COPY of the minted point is the reader's: Ctrl+D it, Backspace the original, zoom out. The
  // mark used to ride along in the clone's {...node} spread, so the cleanup ate the copy.
  await pg.evaluate((id) => zoomInto(id), beta); await settle(pg);
  const minted = await pg.evaluate((id) => nodeById(id).children[0].id, beta);
  await pg.keyboard.press('Control+d'); await settle(pg);
  await pg.evaluate((id) => { const c = document.querySelector(`.node-content[data-id="${id}"]`); if (!c.dataset.editing) enterEdit(c, nodeById(id)); c.focus(); }, minted);
  await pg.keyboard.press('Backspace'); await settle(pg);
  assert.deepEqual(await kids(beta), [{ text: '', qbase: null, mark: false }], 'the copy is left, unmarked');
  await pg.evaluate(() => document.activeElement?.blur()); await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.equal((await kids(beta)).length, 1, 'a point the reader made by duplicating survives the zoom out');

  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1613: the point a zoom minted, typed into and cleared again, survived the zoom out. It keeps only
// the created/edited stamps, and the removal counted them. Measured on origin/main with exactly this
// sequence: 1 child left behind, against 0 for an untouched zoom. The owner's decision: a point added
// and not used goes, and the reader can turn that off in the File menu (Settings, "Remove unused
// points on zoom out"), on by default. Every step is a real key press: the File menu is the
// keyboard's way to leave a point and come back (the point's blur commits and stamps it, Escape hands
// the caret back), and the setting is found, toggled and persisted through that same menu.
test('#1613 a zoom point typed into and cleared goes on zoom out, and the File menu setting keeps it', { skip: skip() }, async () => {
  const pg = await fresh();
  const seed = async () => {
    await pg.evaluate(() => { root.children = [mkNode('Alpha'), mkNode('Beta')]; buildIndex(root); markDirty(); render(); });
    await settle(pg);
  };
  const kids = () => pg.evaluate(() => root.children[0].children.map(k => ({
    text: k.text.trim(), note: k.note || '', stamped: (k.props || []).some(p => p.key === 'edited'), mark: !!k._provisional })));
  const zoomIn = async () => {
    const id = await pg.evaluate(() => root.children[0].id);
    await pg.click(`.node-content[data-id="${id}"]`); await settle(pg);
    await pg.keyboard.press('Control+Enter'); await settle(pg);
    assert.deepEqual(await kids(), [{ text: '', note: '', stamped: false, mark: true }], 'zooming in minted one point to type into');
    assert.equal(await pg.evaluate(() => pointEdit.id === root.children[0].children[0].id), true, 'and the caret is in it');
  };
  const zoomOut = async () => {
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => zoomRoot.id), null, 'Escape zoomed out');
  };
  // Leave the point and come back, by the keyboard: focus the File button and press Enter, then Escape.
  const viaMenu = async (inMenu) => {
    const at = await pg.evaluate(() => pointEdit.id);
    await pg.focus('#logo-btn'); await pg.keyboard.press('Enter'); await settle(pg);
    assert.equal(await pg.evaluate(() => fileMenu.classList.contains('on')), true, 'the File menu opened from the keyboard');
    if (inMenu) await inMenu();
    await pg.keyboard.press('Escape'); await settle(pg);
    assert.equal(await pg.evaluate(() => fileMenu.classList.contains('on')), false, 'and Escape closed it');
    if (at) assert.equal(await pg.evaluate(() => pointEdit.id), at, 'handing the caret back to the point it left');
  };
  const typeAndClear = async () => {
    await pg.keyboard.type('abc', { delay: 5 }); await settle(pg);
    await viaMenu();
    assert.deepEqual(await kids(), [{ text: 'abc', note: '', stamped: true, mark: true }], 'leaving committed the typing and stamped it');
    for (let i = 0; i < 3; i++) await pg.keyboard.press('Backspace');
    await settle(pg);
    await viaMenu();
    assert.deepEqual(await kids(), [{ text: '', note: '', stamped: true, mark: true }],
      'the reported shape: cleared, still stamped, still the point render minted');
  };
  const noteOnly = async () => {
    await pg.keyboard.type('/note', { delay: 5 }); await settle(pg);
    await pg.keyboard.press('Enter'); await settle(pg);
    await pg.keyboard.type('call the venue', { delay: 5 }); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg);   // commits the note, caret back in the point
    assert.deepEqual(await kids(), [{ text: '', note: 'call the venue', stamped: true, mark: true }], 'the fixture: a note and nothing else');
  };
  const SHAPES = [['untouched', null], ['typed and cleared', typeAndClear], ['a note only', noteOnly]];
  const measure = async () => {
    const left = {};
    for (const [name, act] of SHAPES) {
      await seed(); await zoomIn();
      if (act) await act();
      await zoomOut();
      left[name] = (await kids()).length;
    }
    return left;
  };
  const row = () => pg.evaluate(() => {
    const r = document.getElementById('btn-zoomcleanup');
    return { pressed: r.getAttribute('aria-pressed'), label: r.querySelector('.cmd-label').textContent, stored: localStorage.getItem(ZOOM_CLEANUP_KEY) };
  });
  // Find the row through the menu search, land on it with the arrow, and press `key` on it.
  const toggle = (key, want) => viaMenu(async () => {
    await pg.keyboard.type('zoom out', { delay: 5 }); await settle(pg);
    assert.deepEqual(await pg.evaluate(() => fmItems().map(r => r.id)), ['btn-zoomcleanup'], 'the menu search finds the setting, and only it');
    await pg.keyboard.press('ArrowDown'); await settle(pg);
    assert.equal(await pg.evaluate(() => document.activeElement.id), 'btn-zoomcleanup', 'the arrow lands on the row');
    await pg.keyboard.press(key); await settle(pg);
    assert.deepEqual(await row(), want, `${JSON.stringify(key)} flips it, and the row and this browser's storage say so`);
    assert.equal(await pg.evaluate(() => fileMenu.classList.contains('on')), true, 'in place: the menu stays open');
    assert.equal(await pg.evaluate(() => document.getElementById('a11y-live').textContent.trim()),
      await pg.evaluate((on) => zoomCleanupCopy(on).say, want.pressed === 'true'), 'and the change is announced');
  });
  const reload = async () => {
    await pg.reload(); await pg.waitForSelector('#outline', { timeout: 10000 });
    await waitFn(pg, () => _opfsReconciled);
    if (await pg.evaluate(() => _welcomeOpen)) await pg.evaluate(() => dismissWelcome());
    await settle(pg);
  };

  // ON, the default: what is unused goes, a note keeps the point.
  assert.deepEqual(await row(), { pressed: 'true', label: 'Remove unused points on zoom out: On', stored: null }, 'on by default, nothing stored yet');
  assert.deepEqual(await measure(), { 'untouched': 0, 'typed and cleared': 0, 'a note only': 1 },
    'on: an untouched or cleared zoom point is removed, one with a note stays');

  // OFF, through the menu: nothing the zoom minted is removed.
  await seed();
  await toggle('Enter', { pressed: 'false', label: 'Remove unused points on zoom out: Off', stored: 'off' });
  assert.deepEqual(await measure(), { 'untouched': 1, 'typed and cleared': 1, 'a note only': 1 }, 'off: the zoom point stays every time');

  // A preference of this browser: it survives a reload, and so does turning it back on (Space this time).
  await reload();
  assert.deepEqual(await row(), { pressed: 'false', label: 'Remove unused points on zoom out: Off', stored: 'off' }, 'off is remembered');
  await seed(); await zoomIn(); await zoomOut();
  assert.equal((await kids()).length, 1, 'and still applies after the reload');
  await seed();
  await toggle(' ', { pressed: 'true', label: 'Remove unused points on zoom out: On', stored: 'on' });
  await reload();
  assert.equal((await row()).pressed, 'true', 'on is remembered too');
  await seed(); await zoomIn(); await zoomOut();
  assert.equal((await kids()).length, 0, 'and an untouched zoom point is removed again');

  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1580, the siblings: each door that REPLACES or FILLS a point it judges empty kept its own list.
// /template's read text and children only, so a point holding a note was replaced and the note lost
// (driven on origin/main); a Patterns drop and a pasted table filled such a point in place, so the
// note ended up on the recipe or the table. All three now ask isEmptyPoint, and each is measured on
// a plain point too, which must behave exactly as it did before the change.
test('#1580 a point carrying a note is not empty to /template, a Patterns drop or a pasted table', { skip: skip() }, async () => {
  const pg = await fresh();
  const rows = () => pg.evaluate(() => root.children.map(n => ({ text: n.text.replace(/\[\[[a-z]+:[^\]]+\]\]/g, '[pill]'), note: n.note || '', kids: (n.children || []).length })));
  const caretIn = (i) => pg.evaluate((ix) => {
    const n = root.children[ix]; const c = document.querySelector(`.node-content[data-id="${n.id}"]`);
    if (!c.dataset.editing) enterEdit(c, n); c.focus();
  }, i);
  // Another outliner's OPML: a note on a point with no text, and no stamp properties.
  const imported = () => pg.evaluate(() => {
    root.children = fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>t</title></head><body>'
      + '<outline text="" _note="Imported note"/><outline text="Next"/></body></opml>').children;
    buildIndex(root); markDirty(); render();
  });
  const plain = () => pg.evaluate(() => { root.children = [mkNode(''), mkNode('Next')]; buildIndex(root); markDirty(); render(); });

  // /template, with the note committed through the real note editor.
  await pg.evaluate(() => { root.templates = [{ name: 'Card', node: mkNode('Stamped card') }]; });
  await plain(); await settle(pg);
  await pg.evaluate(() => openNoteEditor(root.children[0].id)); await settle(pg);
  await pg.keyboard.type('Remember to call the venue', { delay: 3 });
  await pg.keyboard.press('Escape'); await settle(pg);
  await caretIn(0);
  await pg.keyboard.type('/template:Card', { delay: 3 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.deepEqual((await rows()).map(r => [r.text, r.note]),
    [['', 'Remember to call the venue'], ['Stamped card', ''], ['Next', '']], '/template keeps the noted point and stamps below it');
  await plain(); await settle(pg);
  await caretIn(0);
  await pg.keyboard.type('/template:Card', { delay: 3 }); await settle(pg);
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.deepEqual((await rows()).map(r => r.text), ['Stamped card', 'Next'], 'an empty point is still replaced');

  // A Patterns drop. The row is double-clicked as #1267 does; the builder is opened by Ctrl+K for the
  // noted point, because typing `@` used to stamp the point it is typed into (#1596), and the stamps
  // alone kept the old check off it. Through Ctrl+K nothing stamps, and the old check filled the
  // noted point in place, where the recipe was lost outright (#1594).
  const dropRecipe = async (door) => {
    await caretIn(0);
    if (door === '@') await pg.keyboard.type('@', { delay: 25 });
    else await pg.keyboard.press('Control+k');
    await settle(pg);
    const r = await pg.evaluate(() => ({ label: PATTERN_RECIPES[0].label, desc: PATTERN_RECIPES[0].desc }));
    await pg.fill('.builder-search', r.label); await settle(pg);
    const box = await pg.evaluate(({ label, desc }) => {
      const it = [...ioCard.querySelectorAll('.builder-item')].find(e =>
        e.querySelector('.cmd-label')?.textContent === label && e.querySelector('.cmd-desc')?.textContent === desc);
      if (!it) return null;
      it.scrollIntoView({ block: 'center' });
      const b = it.getBoundingClientRect(); return { x: b.x + 20, y: b.y + b.height / 2 };
    }, r);
    assert.ok(box, 'the Patterns row is in the builder');
    await pg.mouse.dblclick(box.x, box.y); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg);
  };
  await imported(); await settle(pg);
  await dropRecipe('ctrl+k');
  let got = await rows();
  assert.deepEqual([got.length, got[0].text, got[0].note], [3, '', 'Imported note'], 'the noted point is left alone and the recipe lands below it');
  assert.ok(got[1].text.startsWith('Damage') && !got[1].note, 'the recipe is its own point, carrying no stranger\'s note');
  // The negative: a plain point still gets its recipe through the @ door, now IN PLACE: typing `@` no
  // longer stamps it (#1596), so it is empty and nothing is left above the recipe.
  await plain(); await settle(pg);
  await dropRecipe('@');
  got = await rows();
  assert.deepEqual(got.map(r => r.text.slice(0, 6)), ['Damage', 'Next'], 'a plain point receives the recipe in place');

  // A pasted spreadsheet (#1324's in-place fill).
  const pasteTable = () => pg.evaluate(() => {
    const c = document.querySelector(`.node-content[data-id="${root.children[0].id}"]`);
    const dt = new DataTransfer(); dt.setData('text/plain', 'name\tcost\nsword\t10\nshield\t5');
    c.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await imported(); await settle(pg);
  await caretIn(0); await pasteTable(); await settle(pg);
  got = await rows();
  assert.deepEqual(got.map(r => [r.note, r.kids]), [['Imported note', 0], ['', 2], ['', 0]], 'the table lands below the noted point');
  await plain(); await settle(pg);
  await caretIn(0); await pasteTable(); await settle(pg);
  got = await rows();
  assert.deepEqual(got.map(r => r.kids), [2, 0], 'an empty point is still filled in place');

  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// ── #1594 / #1596: a Patterns recipe on a blank point fills it in place, from every door ────────
// Two defects met here. (#1596) Typing `/`, `@` or the `{` of a Browse opens the command browser,
// the browser takes focus, and the point's blur committed the trigger as an edit: created/edited were
// stamped onto a point nobody had changed, so the recipe's "is this point empty?" said no and the
// recipe landed BELOW, leaving the blank point above it. (#1594) Through the doors that type no
// trigger (Ctrl+K, the toolbar, /builder) the point stayed empty and the in-place fill ran, but
// closeBuilder had handed focus back to the point, and the render() after the fill committed that
// editor's empty buffer over the recipe: the recipe was lost and the point stayed empty. The doors
// are the ones the census in tests/test.mjs enumerates; a point carrying a note is the negative.
test('#1596 a recipe chosen on a blank point fills it in place, through every door that opens the command browser', { skip: skip() }, async () => {
  const pg = await fresh();
  const recipe = await pg.evaluate(() => ({ label: PATTERN_RECIPES[0].label, desc: PATTERN_RECIPES[0].desc, sel: PATTERN_RECIPES[0].sel }));
  const DOORS = {
    '/': () => pg.keyboard.type('/', { delay: 25 }),
    '@': () => pg.keyboard.type('@', { delay: 25 }),
    '{ Browse': async () => {
      await pg.keyboard.type('{', { delay: 25 }); await settle(pg);
      await pg.keyboard.press('ArrowUp'); await settle(pg); await pg.keyboard.press('Enter');
    },
    'Ctrl+K': () => pg.keyboard.press('Control+k'),
    'toolbar': () => pg.click('#btn-builder'),
    '/builder': async () => { await pg.keyboard.type('/builder', { delay: 25 }); await settle(pg); await pg.keyboard.press('Enter'); },
  };
  const setup = (kind) => pg.evaluate((kind) => {
    root.children = kind === 'note'
      ? fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>t</title></head><body>'
        + '<outline text="" _note="Imported note"/><outline text="Next"/></body></opml>').children
      : [mkNode(''), mkNode('Next')];
    buildIndex(root, null); markDirty(); render();
    const n = root.children[0], c = document.querySelector(`.node-content[data-id="${n.id}"]`);
    enterEdit(c, n); c.focus();
    return n.id;
  }, kind);
  const point = (id) => pg.evaluate((id) => {
    const n = nodeById(id);
    return n && { text: n.text, note: n.note || '', stamps: (n.props || []).filter(p => TIMESTAMP_KEYS.has(p.key)).length };
  }, id);
  const bad = [];
  for (const [door, open] of Object.entries(DOORS)) for (const kind of ['fresh', 'note']) {
    const id = await setup(kind); await settle(pg);
    await open(); await settle(pg);
    if (!await pg.evaluate(() => ioCard.classList.contains('builder-open'))) { bad.push(`${door} ${kind}: the browser did not open`); continue; }
    // The source of #1596: the browser holds the point now, and the point must not be stamped for it.
    const held = await point(id);
    if (held.stamps) bad.push(`${door} ${kind}: opening the browser stamped the point`);
    await pg.fill('.builder-search', recipe.label); await settle(pg);
    const box = await pg.evaluate(({ label, desc }) => {
      const it = [...ioCard.querySelectorAll('.builder-item')].find(e =>
        e.querySelector('.cmd-label')?.textContent === label && e.querySelector('.cmd-desc')?.textContent === desc);
      if (!it) return null;
      it.scrollIntoView({ block: 'center' });
      const b = it.getBoundingClientRect(); return { x: b.x + 20, y: b.y + b.height / 2 };
    }, recipe);
    if (!box) { bad.push(`${door} ${kind}: no Patterns row`); await pg.keyboard.press('Escape'); continue; }
    await pg.mouse.dblclick(box.x, box.y); await settle(pg);
    const sel = await pg.evaluate(() => getSelection().toString());
    await pg.keyboard.press('Escape'); await settle(pg);
    const got = await pg.evaluate(() => root.children.map(n => n.id));
    const p = await point(id);
    if (kind === 'fresh') {
      // in place: the same point now holds the recipe, nothing is left above it, the value is selected
      if (got.length !== 2 || got[0] !== id || !p.text.startsWith('Damage'))
        bad.push(`${door} fresh: the recipe did not fill the point in place (${got.length} points, first ${JSON.stringify(p && p.text)})`);
      if (sel !== recipe.sel) bad.push(`${door} fresh: selected ${JSON.stringify(sel)}, want ${JSON.stringify(recipe.sel)}`);
    } else {
      // the negative: a point with a note is not empty, so the recipe lands below and the point is untouched
      const below = await pg.evaluate(() => root.children[1] && root.children[1].text);
      if (got.length !== 3 || got[0] !== id || p.text !== '' || p.note !== 'Imported note' || !String(below).startsWith('Damage'))
        bad.push(`${door} note: want the noted point untouched and the recipe below it, got ${got.length} points, ${JSON.stringify(p)}`);
      if (p.stamps) bad.push(`${door} note: the noted point was stamped although nothing in it changed`);
    }
  }
  assert.deepEqual(bad, [], 'every door must fill a blank point in place and leave a noted point alone');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('editing integrity: a late Guided trigger cannot redirect an open search or its caret', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await pg.evaluate(() => {
      commitActiveEdit();
      root.children = [mkNode('Costs'), mkNode('/note')];
      buildIndex(root); markDirty(); render();
      const first = document.querySelector('.node-content');
      enterEdit(first, root.children[0]); first.focus(); setCaretByOffset(first, 2);
    });
    await pg.keyboard.press('ControlOrMeta+k');
    await pg.fill('.builder-search', 'task');
    await pg.evaluate(() => {
      // Replay the trigger handler for a second row while the original card is still up.
      const other = root.children[1], el = document.querySelector('.node-content[data-id="' + other.id + '"]');
      setCaretByOffset(el, other.text.length);
      checkSlash(el, other.id);
      document.querySelector('.builder-search').focus();
    });
    await pg.keyboard.press('Escape');
    await settle(pg);
    assert.deepEqual(await pg.evaluate(() => {
      const a = document.activeElement;
      return [root.children.map(n => n.text), a.dataset.id === root.children[0].id, getCaretOffset(a)];
    }), [['Coststask', '/note'], true, 9]);
    await pg.evaluate(() => { commitActiveEdit(); undo(); });
    assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), ['Costs', '/note']);
  } finally { await pg.close(); }
});

test('editing integrity: a later interaction wins over Escape before the caret frame', { skip: skip() }, async () => {
  const pg = await fresh();
  const outcomes = {};
  for (const mode of ['return', 'focus', 'pointer', 'switch']) {
    outcomes[mode] = await pg.evaluate(async mode => {
      commitActiveEdit();
      const n = mkNode('Costs');
      root.children = [n]; buildIndex(root); markDirty(); render();
      const el = document.querySelector('.node-content');
      enterEdit(el, n); el.focus(); setCaretByOffset(el, 2);
      openFileMenu();
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      await frame();
      document.getElementById('fm-search').dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', bubbles: true, cancelable: true
      }));
      const search = document.getElementById('search-box');
      if (mode === 'focus') search.focus();
      if (mode === 'pointer') document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      if (mode === 'switch') {
        const next = mkRoot();
        next.children = [Object.assign(mkNode('Other document'), { id: n.id })];
        adoptDoc(next);
      }
      await frame();
      const a = document.activeElement;
      if (mode === 'focus') return a === search;
      if (mode === 'return') return a === el && getCaretOffset(a) === 2;
      return a.dataset.id !== n.id;
    }, mode);
  }
  assert.deepEqual(outcomes, { return: true, focus: true, pointer: true, switch: true });
  await pg.close();
});

test('editing integrity: undo table demotion restores the widget, projection and formula', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const variable of [false, true]) {
    const original = await pg.evaluate(variable => {
      commitActiveEdit();
      const n = mkNode('| Item | Cost | Total |\n| --- | --- | --- |\n| Rope | 5 | 10 |\n#+TBLFM: $3=$2*2');
      n.type = 'base';
      if (variable) n.varbase = { name: 'stock' };
      root.children = [n]; buildIndex(root); markDirty(); render();
      const el = document.querySelector('.node-content');
      enterEdit(el, n); el.focus();
      return n.text;
    }, variable);
    await pg.keyboard.press('ControlOrMeta+a');
    await pg.keyboard.insertText('Just prose');
    await pg.evaluate(() => commitActiveEdit());
    const read = () => pg.evaluate(() => {
      const n = root.children[0];
      return [n.type, n.text, !!document.querySelector('.md-table-host'), !!isVarBase(n)];
    });
    const prose = ['ul', 'Just prose', false, false];
    assert.deepEqual(await read(), prose);
    await pg.evaluate(() => undo());
    assert.deepEqual(await read(), ['base', original, true, variable]);
    await pg.evaluate(() => redo());
    assert.deepEqual(await read(), prose);
  }
});

test('editing integrity: redo restores the whole dismissed trigger search', { skip: skip() }, async t => {
  const pg = await fresh();
  t.after(() => pg.close());
  const results = [];
  for (const key of ['@', '/', '{']) {
    await pg.evaluate(() => {
      setVerbosity('guided');
      const n = mkNode('');
      root.children = [n]; buildIndex(root); markDirty(); render(); focusNodeAtOffset(n.id, 0);
    });
    await settle(pg);
    await pg.keyboard.type(key);
    await settle(pg);
    if (key === '{') {
      await pg.keyboard.press('ArrowUp'); await settle(pg); await pg.keyboard.press('Enter');
    }
    await pg.locator('.builder-search:focus').fill('Anna', { timeout: 3000 });
    await pg.keyboard.press('Escape');
    await settle(pg);
    results.push(await pg.evaluate(() => {
      const read = () => root.children[0].text;
      const after = read(); undo(); const prior = read(); redo();
      return [after, prior, read()];
    }));
  }
  assert.deepEqual(results, ['@', '/', '{'].map(key => [key + 'Anna', '', key + 'Anna']));
});

test('editing integrity: command handback and shorthand promotion undo together, not later typing', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    for (const suffix of ['', ' later']) {
      await pg.evaluate(() => {
        commitActiveEdit();
        root.children = [mkNode('Costs')]; buildIndex(root); markDirty(); render();
        const el = document.querySelector('.node-content');
        enterEdit(el, root.children[0]); el.focus(); setCaretByOffset(el, 2);
      });
      await pg.keyboard.press('ControlOrMeta+k');
      await pg.fill('.builder-search', ' {prop cost: 80}');
      await pg.keyboard.press('Escape');
      await settle(pg);
      if (suffix) await pg.keyboard.insertText(suffix);
      await pg.evaluate(() => commitActiveEdit());
      const read = () => pg.evaluate(() => [root.children[0].text, root.children[0].props]);
      const final = await read();
      assert.ok(final[1].some(p => p.key === 'cost' && p.val === '80'));
      assert.equal(final[0], 'Costs ' + suffix);
      for (let round = 0; round < 2; round++) {
        await pg.evaluate(() => undo());
        if (suffix) {
          assert.equal((await read())[0], 'Costs {prop cost: 80}', 'first undo removes only the later typing and its promotion');
          await pg.evaluate(() => undo());
        }
        assert.deepEqual(await read(), ['Costs', []]);
        await pg.evaluate(() => redo());
        if (suffix) await pg.evaluate(() => redo());
        assert.deepEqual(await read(), final);
      }
    }
  } finally { await pg.close(); }
});

test('editing integrity: an unchanged handback blur preserves redo', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await blankWithCaret(pg);
    await pg.keyboard.press('ControlOrMeta+k');
    await pg.fill('.builder-search', 'first');
    await pg.keyboard.press('Escape');
    await settle(pg);
    await pg.keyboard.insertText(' second');
    await pg.evaluate(() => undo());
    await settle(pg);
    assert.equal(await pg.evaluate(() => root.children[0].text), 'first');
    await pg.evaluate(() => {
      const el = document.querySelector('.node-content');
      el.focus(); el.blur();
      redo();
    });
    assert.equal(await pg.evaluate(() => root.children[0].text), 'first second');
  } finally { await pg.close(); }
});

test('editing integrity: interrupted command return leaves formatted display markup', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await pg.evaluate(() => {
      commitActiveEdit();
      root.children = [mkNode('**Costs**')]; buildIndex(root); markDirty(); render();
      const el = document.querySelector('.node-content');
      enterEdit(el, root.children[0]); el.focus();
    });
    await pg.keyboard.press('ControlOrMeta+k');
    await pg.fill('.builder-search', 'note');
    await pg.evaluate(() => {
      document.querySelector('.builder-search').dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', bubbles: true, cancelable: true
      }));
      document.getElementById('search-box').focus();
    });
    await settle(pg);
    assert.deepEqual(await pg.evaluate(() => {
      const el = document.querySelector('.node-content');
      return [document.activeElement.id, !!el.dataset.editing, el.textContent, root.children[0].text];
    }), ['search-box', false, 'Costsnote', '**Costs**note']);
  } finally { await pg.close(); }
});

test('editing integrity: returning command search text is one reversible edit', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const escape of [true, false]) {
    await pg.evaluate(() => {
      commitActiveEdit();
      const n = mkNode('Costs');
      root.children = [n]; buildIndex(root); markDirty(); render();
      const el = document.querySelector('.node-content');
      enterEdit(el, n); el.focus(); setCaretByOffset(el, 2);
    });
    await pg.keyboard.press('ControlOrMeta+k');
    await pg.fill('.builder-search', 'note');
    if (escape) await pg.keyboard.press('Escape');
    else await pg.mouse.click(10, 10);
    await settle(pg);
    await pg.evaluate(() => commitActiveEdit());
    const read = () => pg.evaluate(() => [root.children[0].text, root.children[0].props]);
    const returned = await read();
    assert.equal(returned[0], 'Costsnote');
    assert.ok(returned[1].length);
    await pg.evaluate(() => undo());
    assert.deepEqual(await read(), ['Costs', []]);
    await pg.evaluate(() => redo());
    assert.deepEqual(await read(), returned);
  }
});

// #1596: the other half of the stamp rule. Opening the command browser is not an edit, and every real
// edit made through it still is: what the reader typed before it opened, a command it applied, a pill
// it inserted, and the typing a dismissal hands back. Two of these were already wrong before the fix
// in the other direction (Ctrl+K's handed-back typing and Standard's inserted pill never stamped), and
// the inserted pill in Guided was stamped only by the trigger's blur, so it is the case to watch.
test('#1596 opening the command browser stamps nothing, and every real edit through it still stamps', { skip: skip() }, async () => {
  const pg = await fresh();
  const start = (tier) => pg.evaluate((tier) => {
    setVerbosity(tier);
    root.children = [mkNode(''), mkNode('Next')]; buildIndex(root, null); markDirty(); render();
    const n = root.children[0], c = document.querySelector(`.node-content[data-id="${n.id}"]`);
    enterEdit(c, n); c.focus();
  }, tier);
  const typeIn = async (s) => { await pg.keyboard.type(s, { delay: 25 }); await settle(pg); };
  const press = async (k) => { await pg.keyboard.press(k); await settle(pg); };
  const CASES = [
    ['typing Hello', 'guided', async () => { await typeIn('Hello'); }, true],
    ['/ then Escape (the slash stays)', 'guided', async () => { await typeIn('/'); await press('Escape'); }, true],
    ['/note then Escape (the typing is handed back)', 'guided', async () => { await typeIn('/note'); await press('Escape'); }, true],
    ['Ctrl+K, note, Escape (the typing is handed back)', 'guided', async () => { await press('Control+k'); await typeIn('note'); await press('Escape'); }, true],
    ['/todo applied', 'guided', async () => { await typeIn('/todo'); await press('Enter'); }, true],
    ['@progress inserted (Guided)', 'guided', async () => { await typeIn('@progress'); await press('Enter'); }, true],
    ['@progress inserted (Standard)', 'standard', async () => { await typeIn('@progress'); await press('Enter'); }, true],
    ['Hi typed, then Ctrl+K and Escape', 'guided', async () => { await typeIn('Hi'); await press('Control+k'); await press('Escape'); }, true],
    ['Ctrl+K then Escape', 'guided', async () => { await press('Control+k'); await press('Escape'); }, false],
    // a command that changes nothing in the point: the trigger is stripped and the panel opens
    ['/ then Variables', 'guided', async () => { await typeIn('/'); await pg.fill('.builder-search', 'variables'); await settle(pg); await press('Enter'); }, false],
  ];
  const bad = [];
  for (const [name, tier, act, want] of CASES) {
    await start(tier); await settle(pg);
    await act();
    await pg.evaluate(() => commitActiveEdit()); await settle(pg);   // leave the point
    const got = await pg.evaluate(() => {
      const n = root.children[0];
      return { text: n.text, stamps: (n.props || []).filter(p => TIMESTAMP_KEYS.has(p.key)).map(p => p.key).sort().join(',') };
    });
    if ((got.stamps === 'created,edited') !== want) bad.push(`${name}: ${want ? 'not stamped' : 'stamped'} (${JSON.stringify(got)})`);
  }
  assert.deepEqual(bad, [], 'a stamp follows a change to what the point says, and only that');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1595 / #1596: the other doors that fill a point in place. A pasted spreadsheet filled an empty point
// and then lost the table's title, the same stale-buffer commit as #1594. A point the reader typed into
// and cleared again keeps created/edited and looks blank, and /template and /base filled it while a
// Patterns recipe and a paste went below it, leaving the blank line the in-place fill exists to avoid.
test('#1595 a pasted table keeps its title, and a cleared point is blank to every door that fills in place', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { root.templates = [{ name: 'Card', node: mkNode('Stamped card') }]; });
  const caret = (at = 0) => pg.evaluate((at) => {
    const n = root.children[0], c = document.querySelector(`.node-content[data-id="${n.id}"]`);
    if (!c.dataset.editing) enterEdit(c, n); c.focus();
    setCaretByOffset(c, at);
  }, at);
  const blank = async (cleared) => {
    await pg.evaluate(() => { root.children = [mkNode(''), mkNode('Next')]; buildIndex(root, null); markDirty(); render(); });
    await settle(pg); await caret(); await settle(pg);
    if (!cleared) return;
    await pg.keyboard.type('Draft', { delay: 10 });
    await pg.evaluate(() => commitActiveEdit()); await settle(pg);
    await caret(5); await settle(pg);
    for (let i = 0; i < 5; i++) await pg.keyboard.press('Backspace');
    await pg.evaluate(() => commitActiveEdit()); await settle(pg);
    await caret(); await settle(pg);
  };
  const paste = () => pg.evaluate(() => {
    const c = document.querySelector(`.node-content[data-id="${root.children[0].id}"]`);
    const dt = new DataTransfer(); dt.setData('text/plain', 'name\tcost\nsword\t10\nshield\t5');
    c.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  const recipe = async () => {
    await pg.keyboard.type('@', { delay: 25 }); await settle(pg);
    const r = await pg.evaluate(() => ({ label: PATTERN_RECIPES[0].label, desc: PATTERN_RECIPES[0].desc }));
    await pg.fill('.builder-search', r.label); await settle(pg);
    // label AND description: "Dice roll" is also the @dice command, which Enter would pick
    const box = await pg.evaluate(({ label, desc }) => {
      const it = [...ioCard.querySelectorAll('.builder-item')].find(e =>
        e.querySelector('.cmd-label')?.textContent === label && e.querySelector('.cmd-desc')?.textContent === desc);
      if (!it) return null;
      it.scrollIntoView({ block: 'center' });
      const b = it.getBoundingClientRect(); return { x: b.x + 20, y: b.y + b.height / 2 };
    }, r);
    assert.ok(box, 'the Patterns row is in the builder');
    await pg.mouse.dblclick(box.x, box.y); await settle(pg);
  };
  const template = async () => { await pg.keyboard.type('/template:Card', { delay: 20 }); await settle(pg); await pg.keyboard.press('Enter'); await settle(pg); };
  const tops = () => pg.evaluate(() => root.children.map(n => n.text.replace(/\[\[[a-z]+:[^\]]+\]\]/g, '[pill]')));

  // The reported shape: the title survives the in-place fill.
  await blank(false); await paste(); await settle(pg);
  await pg.keyboard.press('Escape'); await pg.evaluate(() => commitActiveEdit()); await settle(pg);
  let kids = await pg.evaluate(() => root.children.map(n => (n.children || []).length));
  assert.deepEqual(await tops(), ['## Imported table', 'Next'], 'the pasted table fills the point and keeps its title');
  assert.deepEqual(kids, [2, 0], 'with its rows under it');

  const bad = [];
  for (const [door, act, want] of [['paste', paste, '## Imported table'], ['Patterns', recipe, 'Damage [pill]'], ['/template', template, 'Stamped card']]) {
    await blank(true);
    const stamped = await pg.evaluate(() => (root.children[0].props || []).map(p => p.key).sort().join(','));
    if (stamped !== 'created,edited') { bad.push(`${door}: the fixture did not stamp the cleared point (${stamped})`); continue; }
    await act(); await settle(pg);
    await pg.keyboard.press('Escape'); await pg.evaluate(() => commitActiveEdit()); await settle(pg);
    const got = await tops();
    if (JSON.stringify(got) !== JSON.stringify([want, 'Next'])) bad.push(`${door}: ${JSON.stringify(got)}`);
  }
  assert.deepEqual(bad, [], 'a cleared point is filled in place by every door, with nothing left above');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1614: a paste of two or more lines made points that never got created/edited, while the single
// line and typed text did. The merge target's baseline was moved past the paste and the new points
// were built whole, so no commit ever saw a change. Every door that writes the reader's own content is
// driven here on the point being edited, with a real paste event and the real undo. The negative is a
// copy: Ctrl+C or Ctrl+X then Ctrl+V outside an edit clones the points, and a clone keeps its source's
// stamps, so a cut-and-paste move keeps the point's created date.
test('#1614 every paste door stamps the points it writes as typing does, and a copied point keeps its own', { skip: skip() }, async () => {
  const pg = await fresh();
  const OLD = '2020-01-01T09:00';
  const setup = (kids) => pg.evaluate(({ kids, OLD }) => {
    const mk = (k) => {
      const n = mkNode(k.text || '');
      if (k.old) n.props = [{ key: 'created', val: OLD }, { key: 'edited', val: OLD }];
      n.children = (k.children || []).map(mk); return n;
    };
    root.children = kids.map(mk); buildIndex(root, null); markDirty(); render();
    undoStack.length = 0; redoStack.length = 0;
  }, { kids, OLD });
  const caret = (i, end) => pg.evaluate(({ i, end }) => {
    const n = root.children[i], c = document.querySelector(`.node-content[data-id="${n.id}"]`);
    if (!c.dataset.editing) enterEdit(c, n); c.focus();
    if (end) setCaretByOffset(c, (c.textContent || '').length);
  }, { i, end });
  const paste = (text, i = 0) => pg.evaluate(({ text, i }) => {
    const c = document.querySelector(`.node-content[data-id="${root.children[i].id}"]`);
    const dt = new DataTransfer(); dt.setData('text/plain', text);
    c.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { text, i });
  const leave = async () => { await pg.keyboard.press('Escape'); await pg.evaluate(() => commitActiveEdit()); await settle(pg); };
  // every point in document order as `text [stamps]`, `old` marking a stamp the fixture wrote
  const tree = () => pg.evaluate((OLD) => {
    const st = n => (n.props || []).filter(p => TIMESTAMP_KEYS.has(p.key))
      .map(p => p.key + (p.val === OLD ? ':old' : '')).sort().join(',') || '-';
    const walk = (n, d) => [`${'>'.repeat(d)}${n.text.replace(/\[\[[a-z]+:[^\]]+\]\]/g, '[pill]')} [${st(n)}]`, ...n.children.flatMap(k => walk(k, d + 1))];
    return root.children.flatMap(n => walk(n, 0));
  }, OLD);
  const S = 'created,edited';
  const bad = [];
  const check = async (name, want) => { const got = await tree(); if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${name}: ${JSON.stringify(got)}`); };

  // The controls, which stamped before the fix: typed text, and a one-line paste.
  await setup([{}]); await caret(0); await pg.keyboard.type('alpha', { delay: 10 }); await leave();
  await check('typed alpha', [`alpha [${S}]`]);
  await setup([{}]); await caret(0); await paste('alpha'); await leave();
  await check('one pasted line', [`alpha [${S}]`]);
  // The reported case: two lines on a fresh point.
  await setup([{}]); await caret(0); await paste('alpha\nbeta'); await settle(pg); await leave();
  await check('two pasted lines', [`alpha [${S}]`, `beta [${S}]`]);
  // An outline: list markers and indentation nest, and a nested point is the reader's too.
  await setup([{}]); await caret(0); await paste('- a\n  - b\n- c'); await settle(pg); await leave();
  await check('a pasted outline', [`a [${S}]`, `>b [${S}]`, `c [${S}]`]);
  // Typed text, then a paste, on one edit: the merge target says something else either way.
  await setup([{}]); await caret(0); await pg.keyboard.type('x', { delay: 10 }); await paste('alpha\nbeta'); await settle(pg); await leave();
  await check('typed, then pasted', [`xalpha [${S}]`, `beta [${S}]`]);
  // Into a point that already has text and stamps: its created stays, its edited moves on.
  await setup([{ text: 'Existing', old: true }]); await caret(0, true); await paste('alpha\nbeta'); await settle(pg); await leave();
  await check('into a stamped point', ['Existingalpha [created:old,edited]', `beta [${S}]`]);
  // A spreadsheet fills the fresh point in place (#1324): the heading and every row.
  await setup([{}]); await caret(0); await paste('name\tcost\nsword\t10\nshield\t5'); await settle(pg); await leave();
  await check('a pasted spreadsheet', [`## Imported table [${S}]`, `>sword  [${S}]`, `>shield  [${S}]`]);
  // A dropped image makes a point, the drag twin of pasting its address.
  await setup([{ text: 'Here' }]);
  await pg.evaluate(() => {
    const dt = new DataTransfer(); dt.setData('text/uri-list', 'https://example.com/cat.png');
    document.querySelector('.node-content[data-id]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await settle(pg); await leave();
  await check('a dropped image', ['Here [-]', `![image](https://example.com/cat.png) [${S}]`]);
  // A Patterns recipe on a fresh point (the command browser's doors to it are driven by #1596).
  await setup([{}]); await caret(0);
  await pg.evaluate(() => insertRecipe(PATTERN_RECIPES[0], root.children[0].id)); await settle(pg); await leave();
  const recipe = await tree();
  if (recipe.length < 1 || !recipe.every(r => r.endsWith(`[${S}]`))) bad.push(`a Patterns recipe: ${JSON.stringify(recipe)}`);

  // One undo still takes the whole paste back, stamps included.
  await setup([{ text: 'Keep', old: true }, {}]); await caret(1); await paste('alpha\nbeta', 1); await settle(pg); await leave();
  await check('before the undo', ['Keep [created:old,edited:old]', `alpha [${S}]`, `beta [${S}]`]);
  await pg.keyboard.press('Control+z'); await settle(pg);
  await check('one undo', ['Keep [created:old,edited:old]', ' [-]']);

  // The negative: a copy keeps its source's stamps. A stamped point with a stamped child, selected from
  // the row (Shift+ArrowDown takes the child too, so the copy is the point and its subtree).
  const copyOf = async (chord) => {
    await setup([{ text: 'Old', old: true, children: [{ text: 'kid', old: true }] }, { text: 'Next' }]);
    await caret(0); await settle(pg);
    await pg.keyboard.press('Escape'); await settle(pg);
    await pg.keyboard.press('Shift+ArrowDown'); await settle(pg);
    await pg.keyboard.press(chord); await settle(pg);
    // Ctrl+C hands the caret back to a point. A Ctrl+V there pastes the held points too (#1617), but
    // through the paste event that carries the copied text, which a key press here cannot deliver
    // (there is no system clipboard), so leave the edit to the row, where the key alone pastes them.
    // The point door is driven by the #1617 check below.
    if (await pg.evaluate(() => pointEdit.id != null)) { await pg.keyboard.press('Escape'); await settle(pg); }
    await pg.keyboard.press('Control+v'); await settle(pg);
    return (await tree()).map(r => r.replace(/^>+/, '')).sort();
  };
  const keptOld = ['Old [created:old,edited:old]', 'kid [created:old,edited:old]'];
  const copied = await copyOf('Control+c');
  if (JSON.stringify(copied) !== JSON.stringify(['Next [-]', ...keptOld, ...keptOld].sort())) bad.push(`Ctrl+C then Ctrl+V: ${JSON.stringify(copied)}`);
  const moved = await copyOf('Control+x');
  if (JSON.stringify(moved) !== JSON.stringify(['Next [-]', ...keptOld].sort())) bad.push(`Ctrl+X then Ctrl+V (a move): ${JSON.stringify(moved)}`);
  assert.deepEqual(bad, [], 'a paste stamps what it writes as typing would, and a copy keeps the stamps it came with');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1617: Ctrl+C on a selection holds the points AND writes their text to the system clipboard, and it
// hands the caret back to a point. So the next Ctrl+V is a paste INTO a point, and that took the text
// path: every pill came back a broken `?`, the note and the properties were dropped. Now a paste that
// carries exactly the text the copy wrote pastes the points, in every door that is a point's own text,
// and the global Ctrl+V no longer takes the key from a field that holds text (it pasted the points
// into the outline from the search box, the command browser, the File menu, a base cell).
//
// Real keys for the copy, the caret (clicks, Ctrl+F, Ctrl+K) and Ctrl+V. The paste PAYLOAD is the text
// the copy wrote (recorded at navigator.clipboard.writeText; CI's Chromium refuses the real write),
// dispatched to whatever has focus only when no app handler claimed the Ctrl+V keydown, which is what
// the browser does. A window listener runs after every app handler: it notes the claim and stops the
// browser's own paste, so the dispatched one is the only paste on every platform.
test('#1617 copied points pasted while a point is being edited arrive as the points, and a text field keeps the text (#1620 readable after reload)', { skip: skip() }, async () => {
  const pg = await fresh();
  const OLD = '2020-01-01T09:00';
  const W = () => settle(pg);   // #1895: was a fixed sleep of the given ms
  await pg.evaluate(() => {
    window.__wrote = [];
    navigator.clipboard.writeText = (t) => { window.__wrote.push(t); return Promise.resolve(); };
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'v') { window.__claimed = e.defaultPrevented; e.preventDefault(); }
    });
  });
  // the document every door starts from; the held copy survives a rebuild, as it survives an edit
  const build = () => pg.evaluate((OLD) => {
    const io = document.getElementById('io-back'); if (io?.classList.contains('on')) closeIo();
    if (zoomRoot.id) zoomTo(null);
    const stamp = n => { n.props = [{ key: 'created', val: OLD }, { key: 'edited', val: OLD }, ...n.props]; return n; };
    const target = stamp(mkNode('Target'));
    const cleared = stamp(mkNode(''));                                    // typed into and cleared again
    const noted = stamp(Object.assign(mkNode(''), { note: 'only a note' }));
    const page = stamp(mkNode('Page'));
    const kept = root.children.find(n => n.note === 'Remember the bonus');   // the copy's source, once typed
    if (kept) kept.children = kept.children.filter(k => k.text === 'kid');      // as it was copied
    root.children = [...(kept ? [kept] : [mkNode('')]), target, cleared, noted, page];
    buildIndex(root, null); markDirty(); render(); undoStack.length = 0; redoStack.length = 0;
    return root.children.map(n => n.id);
  }, OLD);
  // every point as `text|note|props|old stamps|sidecars`, `>` per level, pills as [type]
  const tree = () => pg.evaluate((OLD) => {
    const row = (n, d) => {
      const stamps = (n.props || []).filter(p => TIMESTAMP_KEYS.has(p.key));
      const own = (n.props || []).filter(p => !TIMESTAMP_KEYS.has(p.key)).map(p => `${p.key}=${p.val}`).join(',');
      const side = ['dice', 'grammar'].map(k => (n[k] || []).length).join('/');
      return `${'>'.repeat(d)}${n.text.replace(/\[\[([a-z]+):[^\]]+\]\]/g, '[$1]')}|${n.note || ''}|${own}|${stamps.length && stamps.every(p => p.val === OLD) ? 'old' : stamps.length ? 'new' : '-'}|${side}`;
    };
    const walk = (n, d) => [row(n, d), ...n.children.flatMap(k => walk(k, d + 1))];
    return root.children.flatMap(n => walk(n, 0));
  }, OLD);
  const caretTo = async (id) => { await pg.click(`.node-content[data-id="${id}"]`); await W(250); await pg.keyboard.press('End'); await W(80); };
  const ctrlV = async (payload) => {
    await pg.evaluate(() => { window.__claimed = undefined; });
    await pg.keyboard.press('Control+v'); await W(300);
    const claimed = await pg.evaluate(() => window.__claimed);
    if (claimed === true) return 'claimed';
    await pg.evaluate((payload) => {
      const dt = new DataTransfer(); dt.setData('text/plain', payload ?? window.__wrote[window.__wrote.length - 1]);
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, payload);
    await W(400);
    return 'pasted';
  };
  const leave = async () => { await pg.keyboard.press('Escape'); await W(250); await pg.evaluate(() => commitActiveEdit()); await W(150); };
  const bad = [];
  const expect = async (name, want) => { const got = await tree(); if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${name}:\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); };

  // The source: typed, so its pills are made the real way, with a note, a property and a child.
  let ids = await build();
  await caretTo(ids[0]);
  await pg.keyboard.type('Hit {2d6} {red | blue}', { delay: 8 }); await leave();
  await pg.evaluate((OLD) => {
    const a = root.children[0];
    a.note = 'Remember the bonus'; a.children = [mkNode('kid')];
    a.props = [{ key: 'created', val: OLD }, { key: 'edited', val: OLD }, { key: 'dmg', val: '7' }];
    buildIndex(root, null); markDirty(); render();
  }, OLD);
  await W(200);
  ids = await build();
  const SRC = ['Hit [dice] [grammar]|Remember the bonus|dmg=7|old|1/1', '>kid|||-|0/0'];
  const COPY = SRC;   // a copy is the point: pills with their records, note, property, stamps, child
  const REST = ['Target|||old|0/0', '|||old|0/0', '|only a note||old|0/0', 'Page|||old|0/0'];
  await expect('the source', [...SRC, ...REST]);

  // Copy it the way a reader does: Escape to the row, Shift+Down (it takes the child too), Ctrl+C.
  await caretTo(ids[0]); await pg.keyboard.press('Escape'); await W(250);
  await pg.keyboard.press('Shift+ArrowDown'); await W(300);
  await pg.keyboard.press('Control+c'); await W(350);
  const wrote = await pg.evaluate(() => window.__wrote[window.__wrote.length - 1]);
  assert.match(wrote || '', /^- Hit \{2d6\} \{red \| blue\}\n {2}- kid$/, 'the clipboard exposes readable source instead of private pill tokens');
  // The issue's measurement, and the reason this door is the common one: the caret is back in a point.
  assert.equal(await pg.evaluate(() => pointEdit.id && nodeById(pointEdit.id).text), 'kid', 'Ctrl+C hands the caret back to the last selected point');

  // 1. Ctrl+V right there: the copy follows that point.
  assert.equal(await ctrlV(), 'pasted', 'a point being edited keeps Ctrl+V for its paste');
  await leave();
  await expect('Ctrl+V where Ctrl+C left the caret', [...SRC, ...COPY.map(r => '>' + r), ...REST]);

  // 2. A point with text: it keeps its text, and the copy follows it. One Ctrl+Z takes it back.
  ids = await build(); await caretTo(ids[1]); await ctrlV(); await leave();
  await expect('into a point with text', [...SRC, REST[0], ...COPY, ...REST.slice(1)]);
  const shown = await pg.evaluate(() => [...document.querySelectorAll('.node-content')].map(e => e.innerText.replace(/\s+/g, ' ').trim()).filter(t => t.startsWith('Hit')));
  assert.equal(shown.length, 2, 'the source and the copy are both shown');
  assert.ok(shown.every(t => /^Hit \d+ (red|blue)$/.test(t)), `both show live pills, never a broken one: ${JSON.stringify(shown)}`);
  await pg.keyboard.press('Control+z'); await W(400);
  await expect('one Ctrl+Z', [...SRC, ...REST]);

  // 3. Twice: two copies, each with ids of its own.
  ids = await build(); await caretTo(ids[1]); await ctrlV(); await leave(); await caretTo(ids[1]); await ctrlV(); await leave();
  await expect('pasted twice', [...SRC, REST[0], ...COPY, ...COPY, ...REST.slice(1)]);
  const idsNow = await pg.evaluate(() => { const all = []; const walk = n => { all.push(n.id); n.children.forEach(walk); }; root.children.forEach(walk); return all; });
  assert.equal(new Set(idsNow).size, idsNow.length, 'every copy has its own ids');

  // 4. An empty point (only the stamps of a cleared one) is filled in place; a note-only one is not.
  ids = await build(); await caretTo(ids[2]); await ctrlV(); await leave();
  await expect('into an empty point', [...SRC, REST[0], ...COPY, ...REST.slice(2)]);
  ids = await build(); await caretTo(ids[3]); await ctrlV(); await leave();
  await expect('into a point with only a note', [...SRC, ...REST.slice(0, 3), ...COPY, REST[3]]);

  // 5. What an OS clipboard does to the text (\r\n, a trailing line end) is still the copy...
  ids = await build(); await caretTo(ids[1]); await ctrlV(wrote.replace(/\n/g, '\r\n') + '\r\n'); await leave();
  await expect('the copy with \\r\\n line ends', [...SRC, REST[0], ...COPY, ...REST.slice(1)]);
  // ...and anything copied in between is text, as it always was.
  ids = await build(); await caretTo(ids[1]); await ctrlV('from another app'); await leave();
  await expect('other text', [...SRC, 'Targetfrom another app|||new|0/0', ...REST.slice(1)]);

  // 6. The zoom title is the zoomed point's own text: the copies open the page, under the title.
  ids = await build();
  await pg.evaluate((id) => { zoomTo(id); }, ids[4]); await W(400);
  await pg.click('.zoom-title'); await W(250);
  assert.equal(await ctrlV(), 'pasted', 'the zoom title keeps Ctrl+V for its paste');
  assert.equal(await pg.evaluate(() => zoomRoot.id != null), true, 'still on the page');
  await pg.evaluate(() => { commitActiveEdit(); zoomTo(null); }); await W(300);
  await expect('into the zoom title', [...SRC, ...REST.slice(0, 3), REST[3], ...COPY.map(r => '>' + r)]);

  // 7. A field that holds text keeps Ctrl+V: the outline gains nothing. (The browser pastes the text.)
  const FIELDS = {
    'search box': async () => { await pg.keyboard.press('Control+f'); },
    'command browser search': async (ids) => { await caretTo(ids[1]); await pg.keyboard.press('Control+k'); await W(500); },
    'base cell': async () => {
      await pg.evaluate(() => { const b = mkNode('| a | b |\n| --- | --- |\n| 1 | 2 |'); b.type = 'base'; root.children.push(b); buildIndex(root, null); markDirty(); render(); });
      await W(300); await pg.click('.mt-cell[data-r="1"][data-c="0"]');
    },
    'note editor': async (ids) => { await pg.evaluate(id => openNoteEditor(id), ids[3]); },
    'File menu search': async () => { await pg.click('#logo-btn'); await W(300); await pg.click('#fm-search'); },
  };
  for (const [name, open] of Object.entries(FIELDS)) {
    ids = await build();
    await open(ids); await W(350);
    const before = await tree();
    const at = await pg.evaluate(() => { const a = document.activeElement; return a.id || a.className || a.tagName; });
    const r = await ctrlV();
    if (r === 'claimed') bad.push(`${name} (${at}): Ctrl+V was taken from the field`);
    const after = await tree();
    if (JSON.stringify(after) !== JSON.stringify(before)) bad.push(`${name} (${at}): the outline changed: ${JSON.stringify(after)}`);
    await pg.keyboard.press('Escape'); await W(250); await pg.keyboard.press('Escape'); await W(250);
  }
  assert.deepEqual(bad, [], 'a copy pastes as the points it is, and a text field keeps its own paste');

  // After a reload the in-app held copy is gone; the system clipboard's source form is still
  // readable and promotes back to live pills through the ordinary text-paste path (#1620).
  ids = await build();
  await pg.evaluate(() => { nodeClipboard = null; });
  await caretTo(ids[1]);
  assert.equal(await ctrlV(wrote), 'pasted', 'without the held sidecars, the system text takes the ordinary paste path');
  await leave();
  const recovered = await pg.evaluate(id => {
    const n = nodeById(id);
    return { text: n.text, dice: n.dice.map(r => r.key), grammar: n.grammar.map(r => r.key) };
  }, ids[1]);
  assert.equal(recovered.dice.length, 1, 'the pasted dice shorthand becomes a live pill after reload');
  assert.equal(recovered.grammar.length, 1, 'the pasted grammar shorthand becomes a live pill after reload');
  assert.ok(recovered.text.includes(`[[dice:${recovered.dice[0]}]]`), 'the dice token refers to its restored sidecar');
  assert.ok(recovered.text.includes(`[[grammar:${recovered.grammar[0]}]]`), 'the grammar token refers to its restored sidecar');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1573 an action pill announces the arithmetic it actually does', { skip: skip() }, async () => {
  // Every operator was described by one ADDITIVE template, so `{hp *= 2}` announced
  // "change hp by * 2" -- and that string is the accessible name and the hover tooltip both.
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('HP {hp := 10} A {hp += 2} B {hp -= 2} C {hp *= 2} D {hp /= 2} E {hp = 10}', { delay: 3 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const pills = await pg.evaluate(() => [...document.querySelectorAll('.act-pill')].map(e => ({
    shown: e.innerText.replace(/\s+/g, ' ').trim(),
    aria: e.getAttribute('aria-label'),
    title: e.getAttribute('title'),
  })));
  assert.deepEqual(pills.map(p => p.aria), [
    'Action, add 2 to hp. Click to apply.',
    'Action, subtract 2 from hp. Click to apply.',
    'Action, multiply hp by 2. Click to apply.',
    'Action, divide hp by 2. Click to apply.',
    'Action, set hp to 10. Click to apply.',
  ], 'each operator gets the sentence for its own arithmetic');
  // The tooltip carries the SAME sentence: both are built from one string, so a reader who hovers
  // and a reader who listens are never told different things. Compared against the phrase itself
  // rather than by stripping one from the other -- the aria puts a full stop after the phrase and
  // the title does not, and a sloppy strip compares "add 2 to hp." against "add 2 to hp".
  const PHRASES = ['add 2 to hp', 'subtract 2 from hp', 'multiply hp by 2', 'divide hp by 2', 'set hp to 10'];
  assert.deepEqual(pills.map(p => p.title), PHRASES.map(x => `Click to apply: ${x}`),
    'the tooltip is the same phrase the accessible name uses');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// ── the offline shell: service-worker behaviour ──────────────────────────────────────────────────
// Unlike every other check in this file these serve the real tree over HTTP, because file:// is not
// a secure context and cannot register a service worker at all. They exist because the SW is the
// one part of this repo where a source pin is worth almost nothing: the shipped handler LOOKED like
// a correct network-first-with-fallback and, on the connection it was written for, used its cache
// exactly never.
//
// TWO MEASUREMENT TRAPS ARE BAKED IN HERE, both of which produced confident wrong numbers first:
//   1. Chromium's page-level CDP throttling does NOT reach the service worker's target. Throttle
//      that way and the SW fetches at full speed while the report says "one bar", so every profile
//      returns the same time. Throttling has to happen at the wire, which is why this is a real
//      server that paces its own writes.
//   2. Timing alone cannot tell you WHICH copy was served. These assert on a build marker stamped
//      into the document instead, so "served from cache" is an identity, not an inference from a
//      stopwatch that a loaded CI box can invalidate.
// Keep the obsolete shared-slot / automatic rebind scenarios runnable for
// rollback and mutation checks. Every other origin serves the release build.
function swOrigin({ legacy = false } = {}) {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
  const CHUNK = 16 * 1024;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const state = { kbps: 0, marker: 'A', failShell: false, swSuffix: '' };
  const srv = createServer(async (req, res) => {
    const u = req.url.split('?')[0];
    const path = u === '/' ? '/index.html' : u;
    const isShell = path === '/index.html';
    if (isShell && state.failShell) { res.writeHead(503); res.end('no'); return; }
    let body;
    try { body = readFileSync(join(ROOT, path)); } catch { res.writeHead(404); res.end('nf'); return; }
    if (path === '/service-worker.js' && state.swSuffix) {
      // Shipping a NEW BUILD, which is the only way to reach the destructive path: an update whose
      // script is byte-identical installs nothing, so the old cache is never deleted and a check
      // built on it passes over the defect. Bumping CACHE_VERSION is what makes the update real.
      body = Buffer.from(String(body).replace(/(const CACHE_VERSION = '[^']+)'/, `$1-${state.swSuffix}'`));
    }
    const head = { 'cache-control': 'no-cache', 'content-type':
      isShell ? 'text/html' : path.endsWith('.js') ? 'application/javascript'
      : path.endsWith('.svg') ? 'image/svg+xml' : 'text/plain' };
    if (isShell) {
      if (legacy) body = Buffer.from(String(body).replace('const USE_DOCUMENT_REVISIONS = true;', 'const USE_DOCUMENT_REVISIONS = false;'));
      // The marker rides in a meta so a served page can be traced to its origin. It must survive
      // whatever the app does to document.title, which is why it is not the title.
      body = Buffer.from(String(body).replace('<head>', `<head><meta name="x-build" content="${state.marker}">`));
      body = gzipSync(body);                       // exactly what the real host does, and the reason
      head['content-encoding'] = 'gzip';           // the handler must not copy response headers
    }
    res.writeHead(200, head);
    if (!state.kbps) { res.end(body); return; }
    const per = (CHUNK * 8) / (state.kbps * 1024) * 1000;
    for (let i = 0; i < body.length; i += CHUNK) {
      if (!res.write(body.subarray(i, i + CHUNK))) await new Promise((r) => res.once('drain', r));
      await sleep(per);
    }
    res.end();
  });
  return {
    state,
    listen: () => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}/`))),
    close: () => new Promise((r) => srv.close(r)),
  };
}

// Load the app and wait until the SW has actually finished precaching, not merely registered.
async function swWarm(pg, url) {
  await pg.goto(url, { waitUntil: 'load', timeout: 120000 });
  await pg.waitForSelector('#outline', { timeout: 120000 });
  await pg.evaluate(() => navigator.serviceWorker.ready);
  for (let i = 0; i < 100; i++) {
    const n = await pg.evaluate(async () => {
      const k = await caches.keys();
      return k.length ? (await (await caches.open(k[0])).keys()).length : 0;
    });
    if (n >= 2) return true;
    await settle(pg);
  }
  return false;
}
const swBuildOf = (pg) => pg.evaluate(() => {
  const m = document.querySelector('meta[name=x-build]');
  return m ? m.content : '(none)';
});
const swCachePaths = (pg) => pg.evaluate(async () => {
  const out = [];
  for (const k of await caches.keys())
    for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname);
  return out.sort();
});

test('SW: a slow-but-alive link serves the CACHED app instead of waiting for the download', { skip: skip() }, async () => {
  // THE defect. The old handler was `fetch(req).catch(() => caches.match(...))`, and .catch() only
  // fires when the network REJECTS. A weak connection does not reject, it crawls — so the fallback
  // was unreachable and every open re-downloaded the whole ~3.4 MB app with a perfect copy sitting
  // unused on the device. Measured then: warm cache and no service worker at all took the same time.
  const origin = swOrigin();
  const url = await origin.listen();
  const ctx = await browser.newContext();
  try {
    const pg = await ctx.newPage();
    assert.ok(await swWarm(pg, url), 'the service worker must finish precaching before this means anything');
    // A NEW build is now live, and the link goes bad. Serving 'B' proves the cache answered;
    // serving 'C' proves it waited for the network, which is the bug.
    origin.state.marker = 'C';
    origin.state.kbps = 1200;                       // alive, just far too slow to be worth waiting for
    const slow = await ctx.newPage();
    const t0 = Date.now();
    await slow.goto(url, { waitUntil: 'commit', timeout: 180000 });
    await slow.waitForSelector('#outline', { timeout: 180000 });
    const elapsed = Date.now() - t0;
    assert.equal(await swBuildOf(slow), 'A',
      'a slow link must be answered from the cache (build A); build C means the handler waited for ' +
      'the network, which is the timeout failing to fire — most likely because the race is on ' +
      'fetch() (headers) rather than on the body');
    // Timing is the secondary check and deliberately loose: identity above is the real assertion,
    // and a loaded CI box must not be able to turn this red on its own.
    assert.ok(elapsed < 30000, `served from cache but took ${elapsed} ms, which is not a fallback at all`);
    assert.deepEqual(pageErrors, []);
  } finally { await ctx.close(); await origin.close(); }
});

test('SW: a healthy link still serves the LIVE build, so the timeout is not cache-first', { skip: skip() }, async () => {
  // The guarantee the timeout must not buy its speed with. service-worker.js promises an install
  // is never trapped on a stale build; a timeout that fires too eagerly (or a handler quietly
  // rewritten to cache-first) breaks exactly that, and would still pass the check above.
  const origin = swOrigin();
  const url = await origin.listen();
  const ctx = await browser.newContext();
  try {
    const pg = await ctx.newPage();
    assert.ok(await swWarm(pg, url), 'the service worker must finish precaching first');
    origin.state.marker = 'B';                      // a new build ships; the link is fine
    const fast = await ctx.newPage();
    await fast.goto(url, { waitUntil: 'commit', timeout: 60000 });
    await fast.waitForSelector('#outline', { timeout: 60000 });
    assert.equal(await swBuildOf(fast), 'B',
      'a healthy open must get the LIVE build; build A means the cache won a race it should lose, ' +
      'which is the stale-install trap the file header promises does not exist');
    assert.deepEqual(pageErrors, []);
  } finally { await ctx.close(); await origin.close(); }
});

test('SW: a precache that fails does not destroy the working offline copy', { skip: skip() }, async () => {
  // install used Promise.allSettled for every entry, so a precache in which every fetch failed
  // still RESOLVED. install reported success, activate deleted the previous cache, and the app was
  // left with no offline copy and nothing said so — strictly worse than before the update, and
  // silent until the next load on a good connection.
  //
  // THE VERSION BUMP BELOW IS THE WHOLE TEST. A first draft called update() against a byte-identical
  // script: the browser installs nothing, activate never runs, the cache is trivially untouched, and
  // the check passed cleanly against the very code it was written to catch. It only became a guard
  // once the served worker actually changed version.
  const origin = swOrigin();
  const url = await origin.listen();
  const ctx = await browser.newContext();
  try {
    const pg = await ctx.newPage();
    assert.ok(await swWarm(pg, url), 'the service worker must finish precaching first');
    const before = await swCachePaths(pg);
    assert.ok(before.includes('/index.html'), `the warm cache must hold the shell, got ${JSON.stringify(before)}`);

    // The shell now 503s while the service-worker script itself still serves: a flaky link during
    // an update, which is when this defect bites.
    origin.state.failShell = true;
    origin.state.swSuffix = 'next';       // a genuinely new version, or nothing installs at all
    await pg.evaluate(async () => {
      const r = await navigator.serviceWorker.getRegistration();
      try { await r.update(); } catch (_) { /* a failed install is the POINT */ }
      window.__swReg = r;
    });
    // The update has run its course once nothing is installing or waiting and any new worker has
    // finished activating: a failed install goes redundant, a wrongly "successful" one activates
    // (and its activate is what would delete the old cache), so both outcomes are settled here.
    await waitFn(pg, () => { const r = window.__swReg;
      return !r.installing && !r.waiting && (!r.active || r.active.state === 'activated'); }, null, 30000);
    assert.deepEqual(await swCachePaths(pg), before,
      'a failed precache must leave the previous cache untouched; losing /index.html here is the ' +
      'app silently losing the ability to open offline at all');

    origin.state.failShell = false;
    await ctx.setOffline(true);
    const off = await ctx.newPage();
    await off.goto(url, { waitUntil: 'load', timeout: 60000 });
    await off.waitForSelector('#outline', { timeout: 60000 });
    assert.equal(await swBuildOf(off), 'A', 'the offline open must be served the cached build');
    await ctx.setOffline(false);
  } finally { await ctx.close(); await origin.close(); }
});

test('SW: the shell is cached once, not under two spellings of the same URL', { skip: skip() }, async () => {
  // './' and './index.html' are different URLs holding identical bytes. Precaching both pulled the
  // whole ~3.4 MB document twice on top of the page load itself, on a file whose size is the reason
  // any of this matters. Asserted on the real cache rather than on the SHELL constant, because the
  // constant is what a source pin already covers and this is the part it cannot see.
  const origin = swOrigin();
  const url = await origin.listen();
  const ctx = await browser.newContext();
  try {
    const pg = await ctx.newPage();
    assert.ok(await swWarm(pg, url), 'the service worker must finish precaching first');
    const paths = await swCachePaths(pg);
    const html = paths.filter((p) => p === '/' || p.endsWith('.html'));
    assert.deepEqual(html, ['/index.html'],
      `exactly one copy of the document belongs in the cache, found ${JSON.stringify(html)}`);
    assert.deepEqual(pageErrors, []);
  } finally { await ctx.close(); await origin.close(); }
});

browserModules.register('connect-existing', registerConnectExistingTests, { skip, swOrigin, settle, newTestContext });

// ── #1464, the sibling: a nested dialog opened by CLICKING a builder row ─────────────────────────
// The builder reaches the dialog harness two ways. Enter on a row goes through applyBuilder, whose
// cancel runs inside openBuilder where the search box is in scope. A click (or focus entering
// the pane) goes through showNestedDialog, a top-level function, whose copy of the same line named
// `searchEl` from a scope it cannot see. Every Escape or Cancel from a clicked row threw, and focus
// fell to the point BEHIND the still-open modal -- #1464 exactly, on the path its fix did not reach.
// The existing #1464 check drives the Enter path only, which is why this one drives the click.
//
// The family is enumerated with builderPaneKind, the predicate loadPaneForCmd routes on (UXP-336
// took the direct inserts out of it: their rows preview and open no dialog), and every member is
// browsed in ONE builder session (click, leave, click the next), which is how the list is used.
// `var` is the measured exception: its dialog closes the builder outright and hands the caret back
// to the point, so nothing is stranded; it is pinned as that, not skipped.
test('#1464 leaving a dialog opened by clicking a builder row returns focus to the builder, on every member', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  const pointId = await pg.evaluate(() => pointEdit.id);
  await pg.keyboard.type('@', { delay: 25 }); await settle(pg);
  assert.equal(await pg.evaluate(() => document.activeElement.classList.contains('builder-search')), true,
    'precondition: @ at the start of a point opens the builder');
  const family = await pg.evaluate(() => [...new Map(builderCmdPool('@')
    .filter(c => builderPaneKind(c) === 'dialog')
    .map(c => [c.id, { id: c.id, label: c.label, desc: c.desc || '' }])).values()]);
  assert.ok(family.length >= 10, `the nested-dialog family should be most of the @ inserts, found ${family.length}`);

  const clickRow = async (m) => {
    await pg.fill('.builder-search', m.label); await settle(pg);
    const box = await pg.evaluate(({ label, desc }) => {
      const it = [...ioCard.querySelectorAll('.builder-item')].find(e =>
        e.querySelector('.cmd-label')?.textContent === label && e.querySelector('.cmd-desc')?.textContent === desc);
      if (!it) return null;
      it.scrollIntoView({ block: 'center' });
      const r = it.getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 };
    }, m);
    if (!box) return false;
    await pg.mouse.click(box.x, box.y); await settle(pg);
    return pg.evaluate(() => typeof dialogSession.form?.cancel === 'function' && !!dialogSession.form.pane);
  };
  const after = () => pg.evaluate(() => ({
    focus: document.activeElement.className || document.activeElement.tagName,
    builderOpen: !!ioCard.querySelector('.builder-search'),
  }));

  // The measured exception, taken first on a fresh builder: `var` closes the builder and returns the
  // caret to the point. (Before UXP-336, browsing Progress, Clock or footnote first changed this,
  // because a click on those rows inserted.)
  const v = family.find(m => m.id === 'var');
  assert.ok(v, 'var is in the family (it is the one member pinned as an exception)');
  assert.ok(await clickRow(v), 'var: clicking its row opens its dialog');
  await pg.evaluate(() => dialogSession.form.pane.querySelector('input,select,textarea,button')?.focus());
  await pg.keyboard.press('Escape'); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => ({ builderOpen: !!ioCard.querySelector('.builder-search'),
    inPoint: document.activeElement.classList.contains('node-content') ? document.activeElement.dataset.id : null })),
    { builderOpen: false, inPoint: pointId }, 'var: Escape closes the builder and hands the caret back to the point');

  // Every other member, browsed in one session.
  await blankWithCaret(pg);
  await pg.keyboard.type('@', { delay: 25 }); await settle(pg);
  const bad = [], cancelled = [];
  // Not Cite: with nothing to cite it opens no dialog and stays in the window, which has its own check (UXP-337).
  for (const m of family.filter(m => m.id !== 'var' && m.id !== 'cite')) {
    for (const how of ['Escape', 'Cancel']) {
      if (!await clickRow(m)) { bad.push(`${m.id}: clicking its row did not open its dialog in the pane`); break; }
      const e0 = pageErrors.length;
      if (how === 'Escape') {
        await pg.evaluate(() => dialogSession.form.pane.querySelector('input,select,textarea,button')?.focus());
        await pg.keyboard.press('Escape');
      } else {
        const has = await pg.evaluate(() => {
          const b = [...dialogSession.form.pane.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel');
          if (b) b.click(); return !!b;
        });
        if (!has) {   // no Cancel on this dialog: leave the way the Escape pass did (already checked) and move on
          await pg.evaluate(() => dialogSession.form.pane.querySelector('input,select,textarea,button')?.focus());
          await pg.keyboard.press('Escape'); await settle(pg); continue;
        }
        cancelled.push(m.id);
      }
      await settle(pg);
      const r = await after();
      const errs = pageErrors.slice(e0);
      if (!/builder-search/.test(r.focus) || !r.builderOpen || errs.length)
        bad.push(`${m.id} via ${how}: focus on ${JSON.stringify(r.focus)}, builder ${r.builderOpen ? 'open' : 'closed'}${errs.length ? ', ' + errs.join('; ') : ''}`);
    }
  }
  assert.deepEqual(bad, [], 'leaving a clicked row must hand focus back to the builder search, with no page error');
  assert.ok(cancelled.length > 0, 'at least one member has a Cancel button, so the onCancel door is driven and not only Escape');

  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// ── #1267: a dropped scaffold selects its first value, so the first keystroke replaces it ─────────
// Two doors, one promise, and neither kept it. Both called a `domSelectionForChars` that never
// existed, inside a try that swallowed the ReferenceError, so the placeholder was never selected and
// typing landed in FRONT of it: `{Q2d6}`, `sum(Qprop)`. The recipe door had a second fault behind the
// first: closeBuilder schedules the chrome-return a frame out, which took the caret back to the point
// the builder was opened from, so even a working selection landed on a point no longer in edit mode.
// Every member of each family is driven, enumerated from the app's own data.
test('#1267 every recipe drop selects its first value inside the pill, and typing replaces it', { skip: skip() }, async () => {
  const pg = await fresh();
  const recipes = await pg.evaluate(() => PATTERN_RECIPES.filter(r => r.sel)
    .map(r => ({ id: r.id, label: r.label, desc: r.desc, text: r.line || r.block.parent, sel: r.sel })));
  assert.ok(recipes.length >= 5, `the recipe family should be the whole Patterns set, found ${recipes.length}`);
  const bad = [], typed = {};
  for (const r of recipes) {
    await blankWithCaret(pg);
    await pg.keyboard.type('@', { delay: 25 }); await settle(pg);
    await pg.fill('.builder-search', r.label); await settle(pg);
    // label AND description: "Dice roll" is also the name of the @dice command, which ranks first
    const box = await pg.evaluate(({ label, desc }) => {
      const it = [...ioCard.querySelectorAll('.builder-item')].find(e =>
        e.querySelector('.cmd-label')?.textContent === label && e.querySelector('.cmd-desc')?.textContent === desc);
      if (!it) return null;
      it.scrollIntoView({ block: 'center' });
      const b = it.getBoundingClientRect(); return { x: b.x + 20, y: b.y + b.height / 2 };
    }, r);
    if (!box) { bad.push(`${r.id}: no builder row`); continue; }
    await pg.mouse.dblclick(box.x, box.y); await settle(pg);
    const got = await pg.evaluate(() => getSelection().toString());
    await pg.keyboard.type('Q'); await settle(pg);
    const after = typed[r.id] = await pg.evaluate(() => nodeById(pointEdit.id)?.text ?? null);
    const want = await pg.evaluate(({ text, sel }) => { const at = recipeSelRange(text, sel); return at && text.slice(0, at[0]) + 'Q' + text.slice(at[1]); }, r);
    if (got !== r.sel || after !== want)
      bad.push(`${r.id}: selected ${JSON.stringify(got)} (want ${JSON.stringify(r.sel)}), typing gave ${JSON.stringify(after)} (want ${JSON.stringify(want)})`);
  }
  assert.deepEqual(bad, [], 'a dropped recipe must select its first value and the first keystroke must replace it');
  // The case that needed the pill-aware search, as a literal rather than through the core: the
  // label keeps its word and the sum's property is what gets replaced.
  assert.equal(typed['pat-sum'], 'Party gold {= sum(Q)}', 'pat-sum: typing replaces the property in the sum, not the label');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1267 every { picker scaffold selects its placeholder, and typing replaces it', { skip: skip() }, async () => {
  const pg = await fresh();
  const forms = await pg.evaluate(() => [...new Map(builderCmdPool('{')
    .filter(c => c._brace && Array.isArray(c._brace.sel) && c._brace.sel[1] > c._brace.sel[0]
      && !BUILDER_FORMS[c.id] && !BUILDER_FORMS['@' + c.id])
    .map(c => [c.id, { id: c.id, label: c.label, insert: c._brace.insert, sel: c._brace.sel }])).values()]);
  assert.ok(forms.length >= 10, `the scaffold family should be most of the { picker, found ${forms.length}`);
  const bad = [];
  for (const f of forms) {
    await blankWithCaret(pg);
    // The real door: { opens the inline menu, whose last row hands off to the full picker.
    await pg.keyboard.type('Damage {', { delay: 25 }); await settle(pg);
    await pg.keyboard.press('ArrowUp'); await settle(pg);
    const browse = await pg.evaluate(() => braceState && braceState.matches[braceState.activeIdx]?.group);
    if (browse !== 'browse') { bad.push(`${f.id}: ArrowUp did not reach the Browse row (got ${browse})`); continue; }
    await pg.keyboard.press('Enter'); await settle(pg);
    await pg.fill('.builder-search', f.label); await settle(pg);
    for (let k = 0; k < 8; k++) {
      if (await pg.evaluate(l => document.querySelector('.builder-item.active .cmd-label')?.textContent === l, f.label)) break;
      await pg.keyboard.press('ArrowDown'); await settle(pg);
    }
    const onRow = await pg.evaluate(l => document.querySelector('.builder-item.active .cmd-label')?.textContent === l, f.label);
    if (!onRow) { bad.push(`${f.id}: could not make its row the active one`); await pg.keyboard.press('Escape'); continue; }
    await pg.evaluate(() => document.querySelector('.builder-search').focus());
    await pg.keyboard.press('Enter'); await settle(pg);
    const want = f.insert.slice(f.sel[0], f.sel[1]);
    const got = await pg.evaluate(() => getSelection().toString());
    await pg.keyboard.type('Q'); await settle(pg);
    const after = await pg.evaluate(() => root.children[0].text);
    const wantAfter = 'Damage ' + f.insert.slice(0, f.sel[0]) + 'Q' + f.insert.slice(f.sel[1]);
    if (got !== want || after !== wantAfter)
      bad.push(`${f.id}: selected ${JSON.stringify(got)} (want ${JSON.stringify(want)}), typing gave ${JSON.stringify(after)} (want ${JSON.stringify(wantAfter)})`);
  }
  assert.deepEqual(bad, [], 'a scaffold from the { picker must select its placeholder and the first keystroke must replace it');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// ── UXP-336: a direct-insert builder row previews on a click and inserts once when applied ───────
// progress, clock and footnote open no dialog: insertInlineArtifact IS their insert. The builder
// called it to PREVIEW a clicked row, so a click put the pill in the point, a double-click (click,
// then apply) put it in twice and garbled it (`[/]/]`, two footnotes minted), and Enter inserted but
// left the builder open with focus on the point behind it. @action had no branch at all and inserted
// nothing from any door. The family is every row builderPaneKind previews as a guide entry, and each
// member must say what it inserts: a new one fails here until someone decides.
test('UXP-336 a direct-insert builder row previews on click, and applying inserts it once, on every member', { skip: skip() }, async () => {
  const INSERTS = { progress: /^\[\/\]$/, clock: /^\[o 0\/6\]$/, action: /^\{hp -= 1d6\}$/, footnote: /^\[\^[a-z0-9]+\]$/ };
  const pg = await fresh();
  const family = await pg.evaluate(() => [...new Map(builderCmdPool('@')
    .filter(c => c.trigger === '@' && c.type === 'insert' && builderPaneKind(c) === 'guide')
    .map(c => [c.id, { id: c.id, label: c.label, desc: c.desc || '' }])).values()]);
  assert.deepEqual(family.map(m => m.id).filter(id => !(id in INSERTS)), [],
    'every direct-insert row states what it inserts (add it to INSERTS)');
  assert.ok(family.length >= 4, `found ${family.length} direct-insert rows`);
  const openOn = async (m) => {
    if (await pg.evaluate(() => ioCard.classList.contains('builder-open'))) { await pg.evaluate(() => closeBuilder()); await settle(pg); }   // no key reaches a point behind an open window
    await blankWithCaret(pg);
    await pg.keyboard.type('@', { delay: 25 }); await settle(pg);
    await pg.fill('.builder-search', m.label); await settle(pg);
    return pg.evaluate(({ label, desc }) => {
      const it = [...ioCard.querySelectorAll('.builder-item')].find(e =>
        e.querySelector('.cmd-label')?.textContent === label && e.querySelector('.cmd-desc')?.textContent === desc);
      if (!it) return null;
      it.scrollIntoView({ block: 'center' });
      const r = it.getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 };
    }, m);
  };
  const look = () => pg.evaluate(() => ({ text: root.children.map(n => n.text).join(' | '),
    builderOpen: !!ioCard.querySelector('.builder-search'), dialog: !!dialogSession.form,
    caret: document.activeElement.classList.contains('node-content') ? [getCaretOffset(document.activeElement), editableText(document.activeElement).length] : null }));
  const bad = [];
  for (const m of family) {
    // 1. a click previews: the point is untouched and the pane holds no dialog
    let box = await openOn(m);
    if (!box) { bad.push(`${m.id}: no builder row`); continue; }
    await pg.mouse.click(box.x, box.y); await settle(pg);
    let r = await look();
    if (r.text !== '@' || !r.builderOpen || r.dialog) bad.push(`${m.id} click: point ${JSON.stringify(r.text)}, builder ${r.builderOpen ? 'open' : 'closed'}${r.dialog ? ', a dialog in the pane' : ''}`);
    // 2. applying (double-click, and Enter) inserts exactly once and closes the builder
    for (const how of ['dblclick', 'Enter']) {
      box = await openOn(m);
      if (how === 'dblclick') await pg.mouse.dblclick(box.x, box.y);
      else {
        await pg.mouse.click(box.x, box.y); await settle(pg);   // make it the active row
        await pg.evaluate(() => document.querySelector('.builder-search').focus());
        await pg.keyboard.press('Enter');
      }
      await settle(pg);
      r = await look();
      if (!INSERTS[m.id].test(r.text) || r.builderOpen) bad.push(`${m.id} ${how}: point ${JSON.stringify(r.text)}, builder ${r.builderOpen ? 'open' : 'closed'}`);
      // the caret is in the point, after what was inserted (a footnote hands focus to its note instead)
      if (m.id !== 'footnote' && !(r.caret && r.caret[0] === r.caret[1] && r.caret[1] > 0)) bad.push(`${m.id} ${how}: caret ${JSON.stringify(r.caret)}, not after the insert`);
      await pg.keyboard.press('Escape'); await settle(pg);
    }
  }
  assert.deepEqual(bad, [], 'a click previews a direct-insert row; applying it inserts once and closes the builder');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('UXP-336 @action from the inline @ menu inserts a working action instead of nothing', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.evaluate(() => { verbosity = 'standard'; });   // the inline menu is the Standard tier's @ door
  await pg.keyboard.type('@action', { delay: 30 }); await settle(pg);
  assert.equal(await pg.evaluate(() => slashState && slashState.matches[slashState.activeIdx]?.id), 'action', 'the menu offers Action button first');
  await pg.keyboard.press('Enter'); await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[0].text), '{hp -= 1d6}');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1583 -- the refusal #1112 learned was never READ. Every save gate branched on hasFSA, which is
// presence, so in a profile that refuses the picker each Save reopened it, repeated the error and only
// then downloaded; the Save row and the "Reopen" status line kept offering it; and the UXP-119 backup
// nudge stayed off for exactly these users. The pickers are FORCED before the app loads (hasFSA is
// read at boot), and `window.__mode` picks how they answer, so one page can change it mid-check:
//   refuse   AbortError at once, the measured Chromium refusal
//   cancel   AbortError after 600ms, a person reaching for Cancel; must teach the app nothing
//   pending  stays open until the check settles it with window.__settle(); a picker on screen
//   active   NotAllowedError "File picker already active", Chromium's answer to a second picker
// What the app SAID is read through its own two channels.
async function pickerPage(mode) {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const ctx = await browser.newContext({ acceptDownloads: true });
  const pg = await ctx.newPage();
  pageErrors = [];
  pg.on('pageerror', e => pageErrors.push(String(e).split('\n')[0]));
  const downloads = [];
  pg.on('download', d => downloads.push(d.suggestedFilename()));
  await pg.addInitScript((m) => {
    window.__mode = m;
    window.__pickers = [];
    const abort = () => new DOMException('The user aborted a request.', 'AbortError');
    const picker = (name) => async () => {
      window.__pickers.push(name); window.__pickerAt = performance.now();
      if (window.__mode === 'pending') {
        return new Promise((res, rej) => { window.__settle = (v) => (v === 'cancel' ? rej(abort()) : res(v)); });
      }
      if (window.__mode === 'active') {
        throw new DOMException("Failed to execute 'showSaveFilePicker' on 'Window': File picker already active.", 'NotAllowedError');
      }
      if (window.__mode === 'cancel') await new Promise(r => setTimeout(r, 600));
      throw abort();
    };
    window.showOpenFilePicker = picker('open');
    window.showSaveFilePicker = picker('save');
    window.showDirectoryPicker = picker('folder');
  }, mode);
  await pg.goto(APP);
  await pg.waitForSelector('#outline', { timeout: 10000 });
  await settle(pg);
  await pg.keyboard.press('Escape'); await settle(pg);
  await pg.evaluate(() => {
    window.__said = [];
    const hint = flashHint, err = flashError;
    window.flashHint = (msg, replay) => { window.__said.push(['hint', msg]); return hint(msg, replay); };
    window.flashError = (msg) => { window.__said.push(['error', msg]); return err(msg); };
    // a named document past the backup nudge's threshold, with no file bound
    adoptDoc(mkRoot(), { fileName: 'Field notes.opml' });
    root.children = [];
    for (let i = 0; i < 60; i++) root.children.push(mkNode('Observation ' + i + ': the quick brown fox jumps over the lazy dog, twice.'));
    buildIndex(root, null); markDirty(); render();
  });
  await waitFn(pg, () => !_savePending, null, 15000);   // the debounced autosave the nudge rides on
  return { ctx, pg, downloads };
}
async function pressSave(pg) {
  await pg.evaluate(() => document.activeElement && document.activeElement.blur());
  await pg.keyboard.press('ControlOrMeta+s');
  // The picker answers on a promise (the cancel stub after 600 ms), which settle() cannot see.
  await waitFn(pg, () => !_pickerInFlight);
  await settle(pg);
}
const pickerErrors = async (pg) => (await pg.evaluate(() => window.__said)).filter(x => x[0] === 'error').map(x => x[1]);
const fileMenuState = (pg) => pg.evaluate(() => {
  openFileMenu();
  const s = {
    fsaOk, hasFSA,
    saveRow: document.getElementById('btn-save').style.display,
    status: document.getElementById('fm-status').textContent,
    key: fmtKey('S'),
    nudge: document.getElementById('storage-warn').classList.contains('on')
      ? document.getElementById('storage-warn-msg').textContent : null,
  };
  closeFileMenu();
  return s;
});

test('#1588 File-menu search: Enter announces empty results or activates the first result; Space types', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => openFileMenu());
  const search = pg.locator('#fm-search');
  await search.fill('zz-no-such-file-menu-action-zz');
  await pg.evaluate(() => {
    window.__spoken = [];
    const say = announce;
    window.announce = msg => { window.__spoken.push(msg); say(msg); };
    document.getElementById('fm-search').focus();
  });
  await pg.keyboard.press('Enter');
  const empty = await pg.evaluate(() => ({
    said: window.__spoken,
    visible: [...document.querySelectorAll('.cmd-item')].filter(e => e.offsetParent !== null).length,
  }));
  assert.equal(empty.visible, 0, 'the query has no visible actions');
  assert.ok(empty.said.some(s => /no matching action/i.test(s)), `Enter announces the empty result: ${JSON.stringify(empty.said)}`);

  await search.fill('Import points');
  await pg.evaluate(() => document.getElementById('fm-search').focus());
  await pg.keyboard.press('Space');
  assert.match(await search.inputValue(), /Import points $/, 'Space remains ordinary search text');
  await search.fill('Import points');
  await pg.evaluate(() => document.getElementById('fm-search').focus());
  await pg.keyboard.press('Enter');
  assert.equal(await pg.locator('#io-back').isVisible(), true, 'Enter activates the first filtered Import points action');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1588 import read errors and partial vault success use one truthful toast', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    window.__feedback = [];
    const hint = flashHint, error = flashError;
    window.flashHint = msg => { window.__feedback.push(['hint', msg]); hint(msg); };
    window.flashError = msg => { window.__feedback.push(['error', msg]); error(msg); };
    window.FileReader = class {
      readAsText(file) {
        setTimeout(() => {
          if (file.name === 'Unreadable.md') this.onerror?.({ target: this });
          else { this.result = file.name === 'Readable.md' ? '# Readable\n\nImported.' : '# Should not import'; this.onload?.({ target: this }); }
        }, 0);
      }
    };
    window.__pickImportFiles = files => {
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function() {
        if (this.type !== 'file') return click.call(this);
        Object.defineProperty(this, 'files', { configurable: true, value: files });
        this.dispatchEvent(new Event('change'));
      };
    };
  });
  await pg.evaluate(() => openImportDialog());
  await pg.evaluate(() => {
    __pickImportFiles([{ name: 'Unreadable.md' }]);
    document.querySelector('#io-back .io-btn').click();
  });
  await pg.waitForFunction(() => window.__feedback.some(x => x[0] === 'error'));
  const single = await pg.evaluate(() => ({
    feedback: window.__feedback.slice(),
    imported: root.children.some(n => n.text.includes('Should not import')),
  }));
  assert.ok(single.feedback.some(([kind, msg]) => kind === 'error' && /Unreadable\.md/.test(msg)), 'single-file read error names the failed file');
  assert.equal(single.imported, false, 'failed single-file read is not parsed or imported');

  await pg.evaluate(() => {
    window.__feedback = [];
    __pickImportFiles([{ name: 'Readable.md' }]);
    document.querySelector('#io-back .io-btn').click();
  });
  await pg.waitForFunction(() => window.__feedback.some(x => x[0] === 'hint'));
  const singleSuccess = await pg.evaluate(() => window.__feedback.slice());
  assert.equal(singleSuccess.filter(x => x[0] === 'hint').length, 1, 'single-file success keeps the shared append toast only');
  assert.match(singleSuccess.find(x => x[0] === 'hint')[1], /Undo removes it in one step/);

  await pg.evaluate(() => {
    window.__feedback = [];
    openImportDialog();
    __pickImportFiles([{ name: 'Readable.md' }, { name: 'Unreadable.md' }]);
    document.querySelector('#io-back .io-btn').click();
  });
  await pg.waitForFunction(() => root.children.some(n => n.text.includes('Readable')));
  const vault = await pg.evaluate(() => ({
    feedback: window.__feedback.slice(),
    readable: root.children.some(n => n.text.includes('Readable')),
    failed: root.children.some(n => n.text.includes('Should not import')),
  }));
  assert.equal(vault.readable, true, 'a readable vault member imports');
  assert.equal(vault.failed, false, 'the failed member is never parsed as empty Markdown');
  assert.equal(vault.feedback.length, 1, 'partial vault import emits exactly one result toast');
  assert.equal(vault.feedback[0][0], 'error', 'partial success is error feedback, not a neutral hint');
  assert.match(vault.feedback[0][1], /Imported 1 Markdown file/, 'the message confirms the readable import');
  assert.match(vault.feedback[0][1], /Undo removes it in one step/);
  assert.match(vault.feedback[0][1], /Unreadable\.md/, 'partial success names the failed file');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('#1583 a refused picker is asked once: Save then downloads, the menu stops offering it, and a cancel teaches nothing', { skip: skip() }, async () => {
  // REFUSED: one picker, one explanation, then the download every time
  {
    const { ctx, pg, downloads } = await pickerPage('refuse');
    try {
      const before = await fileMenuState(pg);
      assert.equal(before.hasFSA, true, 'precondition: the API is present, which is the whole trap');
      assert.equal(before.nudge, null, 'precondition: the picker tier is not nudged before anything is refused');
      for (let i = 0; i < 3; i++) await pressSave(pg);
      assert.deepEqual(await pg.evaluate(() => window.__pickers), ['save'],
        'the refused picker is asked ONCE; every later Save goes straight to the download');
      const errors = await pickerErrors(pg);
      assert.equal(errors.length, 1, `one explanation, not one per press: ${JSON.stringify(errors)}`);
      assert.match(errors[0], /would not open the file picker for saving\. Downloading a copy instead, and Save will keep downloading until you reload\./);
      assert.equal(downloads.length, 3, 'and every press still saved a copy');
      await pg.evaluate(() => { root.children[0].text += ' (revised)'; markDirty(); render(); });
      await waitFn(pg, () => !_savePending, null, 15000);   // the debounced autosave
      const after = await fileMenuState(pg);
      assert.equal(after.fsaOk, false);
      assert.equal(after.saveRow, 'none', 'the Save row stops offering the picker, as on the no-API tier');
      assert.equal(after.status, 'Unsaved changes. ' + after.key + ' downloads a copy',
        'the status line says what Save will do, and no longer says Reopen');
      assert.match(after.nudge || '', /Your document lives in this browser only/,
        'the backup nudge treats a refused profile as the weakest durability tier it is');
      assert.deepEqual(pageErrors, []);
    } finally { await ctx.close(); }
  }

  // CANCEL: a person dismissing the dialog changes nothing
  {
    const { ctx, pg, downloads } = await pickerPage('cancel');
    try {
      for (let i = 0; i < 2; i++) await pressSave(pg);
      assert.deepEqual(await pg.evaluate(() => window.__pickers), ['save', 'save'], 'a cancel never stops the picker being offered');
      assert.deepEqual(await pickerErrors(pg), [], 'and a cancel is silent');
      assert.equal(downloads.length, 0, 'and downloads nothing');
      const s = await fileMenuState(pg);
      assert.equal(s.fsaOk, true);
      assert.equal(s.saveRow, '', 'the Save row stays');
      assert.match(s.status, /^Autosaved in this browser\. Reopen “Field notes” to save back to it$/);
      assert.equal(s.nudge, null);
      assert.deepEqual(pageErrors, []);
    } finally { await ctx.close(); }
  }
});

// #1583, the regression the fix itself opened: a second picker while one is open. Chromium rejects it
// with NotAllowedError "File picker already active", which pickerOutcome reads as a refusal, so once a
// refusal governs Save a fast double ⌘S would have turned Save into a download until reload.
test('#1583 a second Save while the picker is open is busy, not a refusal', { skip: skip() }, async () => {
  // THE GUARD: two Saves back to back, the first picker still on screen
  {
    const { ctx, pg, downloads } = await pickerPage('pending');
    try {
      const r = await pg.evaluate(async () => {
        saveFile();                               // opens the picker, which stays open
        const second = saveFile();                // the second press, while it is showing
        // bounded: without the guard the second call opens a picker that never settles either
        const settled = await Promise.race([second.then(() => true), new Promise(res => setTimeout(() => res(false), 500))]);
        return { pickers: window.__pickers.slice(), fsaOk, settled };
      });
      assert.equal(r.settled, true, 'the second Save returns at once, without waiting on a picker');
      assert.deepEqual(r.pickers, ['save'], 'the second Save never reached the browser');
      assert.equal(r.fsaOk, true, 'and taught the app nothing');
      assert.deepEqual(await pickerErrors(pg), [], 'no refusal message');
      assert.equal(downloads.length, 0, 'no download');
      // "after a while" is the app's own line between a refusal and a cancel, not a guessed sleep
      await waitFn(pg, () => performance.now() - window.__pickerAt > PICKER_REFUSAL_MS);
      await pg.evaluate(() => window.__settle('cancel'));   // the person dismisses the open picker
      await settle(pg);
      assert.equal(await pg.evaluate(() => fsaOk), true, 'a dismissal after a while is a cancel');
      // and the slot is free: the refusal path still works, and still flips the capability
      await pg.evaluate(() => { window.__mode = 'refuse'; });
      await pressSave(pg);
      assert.deepEqual(await pg.evaluate(() => window.__pickers), ['save', 'save']);
      assert.equal(await pg.evaluate(() => fsaOk), false, 'a real refusal is still learned');
      assert.equal((await pickerErrors(pg)).length, 1, 'and still explained once');
      assert.equal(downloads.length, 1, 'and still downloads');
      assert.deepEqual(pageErrors, []);
    } finally { await ctx.close(); }
  }

  // THE SECOND LINE: Chromium's own "already active" answer, reaching runPicker anyway
  {
    const { ctx, pg, downloads } = await pickerPage('active');
    try {
      await pressSave(pg);
      assert.deepEqual(await pg.evaluate(() => window.__pickers), ['save']);
      assert.equal(await pg.evaluate(() => fsaOk), true, '"File picker already active" is busy, not a refusal');
      assert.deepEqual(await pickerErrors(pg), [], 'so it says nothing');
      assert.equal(downloads.length, 0, 'and downloads nothing');
      assert.deepEqual(pageErrors, []);
    } finally { await ctx.close(); }
  }
});

// #1586 A11Y-1: every insert-dialog chip (`.io-chip`, built by `buildChipRow`) acted on `mousedown`
// only. A <button> fires `click` on Enter/Space and never `mousedown`, so each chip was a Tab stop
// that did nothing: the #1021 shape, in about fourteen dialogs at once. The check is an EQUIVALENCE
// over the whole chip set of each consumer, not one hand-picked chip: from the same field state, the
// keyboard must leave exactly what the mouse leaves (value, selection, where focus is). Three
// dialogs, because they are the three shapes the helper serves: an ACT chip on an <input> (dice), an
// ACT chip that selects a placeholder in a <textarea> (Markov), and a TEACH string chip in the one
// dialog that calls buildChipRow by hand (Variable).
test('#1586 an insert-dialog chip does from Enter and Space exactly what it does from the mouse', { skip: skip() }, async () => {
  const pg = await fresh();
  const DIALOGS = [
    ['dice',     () => openDiceDialog({ title: 'Dice', onResult() {} }),                 '2d6'],
    ['markov',   () => openMarkovDialog({ title: 'Markov', onResult() {} }),             'A -> B 1'],
    ['variable', () => openVarDialog({ title: 'Variable', onResult() {} }),              '2*'],
  ];
  for (const [label, open, seed] of DIALOGS) {
    await pg.evaluate(open);
    await settle(pg);
    const n = await pg.evaluate(() => document.querySelectorAll('#io-card .io-chip').length);
    assert.ok(n >= 2, `${label}: precondition, the dialog renders its chip row (${n})`);
    // One chip's field, read back the way a user would meet it.
    const read = () => pg.evaluate(() => {
      const f = document.activeElement;
      const fld = window.__fld;
      return { value: fld.value, sel: [fld.selectionStart, fld.selectionEnd],
        onField: f === fld, open: ioBack.classList.contains('on') };
    });
    const reset = (i) => pg.evaluate(([i, seed]) => {
      const chip = document.querySelectorAll('#io-card .io-chip')[i];
      const fld = chip.closest('.io-field').querySelector('input, textarea');
      window.__fld = fld;
      fld.focus(); fld.value = seed; fld.setSelectionRange(seed.length, seed.length);
      return { label: chip.textContent, role: chip.getAttribute('role') || chip.tagName, name: chip.textContent.trim() };
    }, [i, seed]);
    for (let i = 0; i < n; i++) {
      // the mouse, which always worked: mousedown with the caret held in the field
      const chip = await reset(i);
      assert.equal(chip.role, 'BUTTON', `${label} "${chip.label}": a native button, so its role is exposed`);
      assert.ok(chip.name, `${label} chip ${i}: and it has an accessible name`);
      await pg.evaluate((i) => document.querySelectorAll('#io-card .io-chip')[i]
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })), i);
      await settle(pg);
      const mouse = await read();
      assert.notEqual(mouse.value, seed, `${label} "${chip.label}": precondition, the mouse changes the field`);
      // the keyboard, from the same state: Tab stop on the chip, then the key
      for (const key of ['Enter', 'Space']) {
        await reset(i);
        await pg.evaluate((i) => document.querySelectorAll('#io-card .io-chip')[i].focus(), i);
        const onChip = await pg.evaluate((i) => document.activeElement === document.querySelectorAll('#io-card .io-chip')[i], i);
        assert.equal(onChip, true, `${label} "${chip.label}": precondition, the chip takes focus`);
        await pg.keyboard.press(key);
        await settle(pg);
        const kb = await read();
        assert.deepEqual(kb, mouse, `${label} "${chip.label}": ${key} must leave what the mouse leaves`);
      }
    }
    // and Tab really does reach the row from the field: the chip is a stop, not only script-focusable
    await reset(0);
    await pg.keyboard.press('Tab');
    const tabbed = await pg.evaluate(() => document.activeElement === document.querySelectorAll('#io-card .io-chip')[0]);
    assert.equal(tabbed, true, `${label}: Tab from the field lands on its first chip, a real stop`);
    await pg.evaluate(() => closeIo());
    await settle(pg);
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1586 A11Y-3: the Variable dialog's "Known variables" cards were click-only <div>s: no tabindex,
// no role, no name, and the selected one said so by colour alone. Driven, because a handler on an
// unfocusable element passes any source pin (#1021). The cards are ONE roving Tab stop (a document
// can declare dozens of variables, which as Tab stops would stand between the user and the Name
// field), with the arrows moving inside it: the standing roveIndex pattern.
test('#1586 the Known variables cards are one Tab stop, arrows move, and Enter or Space picks like a click', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => {
    root.children = [];
    for (const t of ['{hp := 10}', '{dmg := 2*3}', '{mood := "calm"}']) {
      const n = mkNode(t); n.type = 'ul'; root.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, root);
    }
    promoteLoadedShorthand(root); buildIndex(root, null); markDirty(); render();
  });
  await settle(pg);
  const docBefore = await pg.evaluate(() => JSON.stringify(root.children.map(c => c.text)));
  await pg.evaluate(() => openVarDialog({ title: 'Variable', onResult() {} }));
  await settle(pg);
  const state = () => pg.evaluate(() => {
    const cards = [...document.querySelectorAll('.var-pick-card')];
    const [nameInp, exprInp] = document.querySelectorAll('#io-card input[type=text]');
    const a = document.activeElement;
    return {
      ae: cards.indexOf(a) >= 0 ? 'card' + cards.indexOf(a) : (a === nameInp ? 'name' : a.tagName + '.' + a.className),
      name: nameInp.value, expr: exprInp.value,
      mode: document.querySelector('.io-seg-btn.on')?.textContent,
      pressed: cards.map(c => c.getAttribute('aria-pressed')),
      stops: cards.map(c => c.getAttribute('tabindex')),
      open: ioBack.classList.contains('on'),
    };
  });
  const cards = await pg.evaluate(() => [...document.querySelectorAll('.var-pick-card')].map(c => ({
    role: c.getAttribute('role'), label: c.getAttribute('aria-label'), name: c.querySelector('.var-pick-name').textContent.slice(1),
  })));
  assert.equal(cards.length, 3, 'precondition: one card per declared variable');
  for (const c of cards) {
    assert.equal(c.role, 'button', `card ${c.name}: announced as a button`);
    assert.match(c.label || '', new RegExp(`\\b${c.name}\\b`), `card ${c.name}: and named for the variable it fills in`);
  }
  const s0 = await state();
  assert.equal(s0.ae, 'name', 'precondition: the dialog opens on the Name field');
  assert.deepEqual(s0.stops.filter(t => t === '0').length, 1, 'exactly one card is the group’s Tab stop');
  assert.deepEqual(s0.pressed, ['false', 'false', 'false'], 'and none is pressed before a pick');

  // Shift+Tab from Name lands on the group, and Enter picks that card
  await pg.keyboard.press('Shift+Tab');
  const s1 = await state();
  assert.equal(s1.ae, 'card0', 'Shift+Tab from Name reaches the cards');
  await pg.keyboard.press('Enter');
  await settle(pg);
  const s2 = await state();
  assert.equal(s2.name, cards[0].name, 'Enter fills in the name');
  assert.notEqual(s2.expr, '', 'and the value');
  assert.deepEqual(s2.pressed, ['true', 'false', 'false'], 'the pick is announced as pressed, not shown by colour alone');
  assert.equal(s2.ae, 'card0', 'focus stays on the card, where a click leaves it');
  assert.equal(s2.open, true, 'and Enter picked a card, it did not submit or close the dialog');

  // an arrow moves within the group and carries the Tab stop with it; Space picks there
  await pg.keyboard.press('ArrowRight');
  const s3 = await state();
  assert.equal(s3.ae, 'card1', 'ArrowRight moves to the next card');
  assert.deepEqual(s3.stops, ['-1', '0', '-1'], 'and the single Tab stop follows focus');
  assert.equal(s3.name, cards[0].name, 'moving does not pick');
  await pg.keyboard.press('Space');
  await settle(pg);
  const s4 = await state();
  assert.equal(s4.name, cards[1].name, 'Space picks the focused card');
  assert.deepEqual(s4.pressed, ['false', 'true', 'false'], 'and the pressed state moves with the pick');
  await pg.keyboard.press('End');
  assert.equal((await state()).ae, 'card2', 'End reaches the last card');
  await pg.keyboard.press('Home');
  assert.equal((await state()).ae, 'card0', 'Home the first');
  await pg.keyboard.press('ArrowLeft');
  assert.equal((await state()).ae, 'card0', 'and the ends clamp rather than wrap (roveIndex)');

  // ONE Tab stop: Tab leaves the group for the Name field instead of walking the cards
  await pg.keyboard.press('Tab');
  assert.equal((await state()).ae, 'name', 'Tab leaves the whole group in one press');

  // the keyboard pick is the click pick: same form state from the same start
  await pg.evaluate(() => document.querySelectorAll('.var-pick-card')[2].click());
  await settle(pg);
  const byMouse = await state();
  await pg.evaluate(() => document.querySelectorAll('.var-pick-card')[0].click());
  await settle(pg);
  await pg.evaluate(() => document.querySelectorAll('.var-pick-card')[2].focus());
  await pg.keyboard.press('Enter');
  await settle(pg);
  const byKey = await state();
  for (const k of ['name', 'expr', 'mode', 'pressed']) {
    assert.deepEqual(byKey[k], byMouse[k], `Enter and a click leave the same ${k}`);
  }
  assert.equal(byKey.mode, 'Random pick', 'a text variable switches the value type, by either door');
  assert.equal(await pg.evaluate(() => JSON.stringify(root.children.map(c => c.text))), docBefore,
    'no key reached the document behind the dialog');
  await pg.evaluate(() => closeIo());
  await settle(pg);

  // edit mode: the card for the variable being edited is the pressed one, and holds the Tab stop
  await pg.evaluate(() => openVarDialog({ title: 'Variable', name: 'dmg', expr: '2*3', onResult() {} }));
  await settle(pg);
  const ed = await state();
  const di = cards.findIndex(c => c.name === 'dmg');
  assert.equal(ed.pressed[di], 'true', 'editing dmg presses its card');
  assert.equal(ed.stops[di], '0', 'and Shift+Tab from Name lands on it, not on the first card');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('a surface you finish by tapping opens without the keyboard on touch, and one you type in still has it', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.evaluate(() => {
    root.children = [mkNode('One'), Object.assign(mkNode('Two'), { props: [{ key: 'start', val: '2027-01-04' }, { key: 'due', val: '2027-01-08' }] })];
    buildIndex(root, null); markDirty(); render();
  });
  const at = () => pg.evaluate(() => { const a = document.activeElement;
    return { typing: a.matches('input, textarea, [data-editing]'), ringed: a.matches('#io-card, #file-menu') && getComputedStyle(a).outlineStyle !== 'none', inside: !!a.closest('#io-card, #file-menu'), day: a.dataset.ep ? formatEpochDays(+a.dataset.ep) : null }; });
  const doors = { 'File menu': () => openFileMenu(), 'the guide': () => openGuide(), 'All commands': () => launchBuilder(),
    'Refile': () => openRefileDialog(root.children[0].id), 'Tags': () => openTagBrowser(), 'Schedule': () => openDueDateDialog(root.children[1].id),
    'Dice': () => openDiceDialog({ title: 'Dice', onResult() {} }), 'Oracle': () => openOracleDialog({ onResult() {} }),
    'Distribution': () => { const n = root.children[0], r = makeDiceRoll('2d6'); n.dice = [r]; openDistributionPanel(n, 'dice', r.key); } };
  for (const [name, open] of Object.entries(doors)) {
    await pg.evaluate(open); await settle(pg);
    const f = await at();
    assert.deepEqual([f.typing, f.inside, f.ringed], [false, true, false], `${name}: focus is inside it, not in a text field, and draws no ring round the panel`);
    await pg.keyboard.press('Escape'); await settle(pg);
    if (name === 'Schedule') { assert.equal((await at()).typing, true, 'Escape steps from the calendar to its field, as before'); await pg.keyboard.press('Escape'); await settle(pg); }
    assert.equal(await pg.evaluate(() => ioBack.classList.contains('on')), false, `${name}: Escape still closes it`);
  }
  // Schedule, by tapping alone: the calendar is open on the due date, and a picked day lands in the field.
  await pg.evaluate(() => openDueDateDialog(root.children[1].id)); await settle(pg);
  assert.equal((await at()).day, '2027-01-08', 'the calendar is open on its date');
  await pg.locator('.cal-open .cal-day', { hasText: /^15$/ }).tap(); await settle(pg);
  assert.deepEqual(await at(), { typing: false, ringed: false, inside: true, day: '2027-01-15' }, 'picking a day does not raise it either');
  await pg.locator('#io-card .io-btn.primary').tap(); await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[1].props.find(p => p.key === 'due').val), '2027-01-15');
  // Dice and Oracle are finished on their chips, from the bullet-free All commands door too; tapping the field asks for the keyboard.
  await pg.evaluate(() => { window.got = []; openDiceDialog({ title: 'Dice', onResult: r => got.push(r.expr) }); }); await settle(pg);
  for (const chip of ['d6', 'd6', '+1']) await pg.locator('#io-card .io-chip', { hasText: chip === '+1' ? '+1' : /^d6$/ }).tap();
  assert.equal((await at()).typing, false, 'nor do the chips');
  await pg.locator('#io-card .io-btn.primary').tap(); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => got), ['2d6+1'], 'and they build the roll');
  await pg.evaluate(() => { setVerbosity('guided'); focusNodeAtOffset(root.children[0].id, 3); document.activeElement.blur(); launchBuilder(); }); await settle(pg);
  await pg.evaluate(() => [...ioCard.querySelectorAll('.builder-item')].find(r => r.querySelector('.cmd-label').textContent === 'Oracle (yes/no)').click()); await settle(pg);
  assert.equal((await at()).typing, false, 'a form shown inside All commands');
  await pg.locator('.builder-pane .io-chip', { hasText: /^Likely$/ }).tap();
  assert.deepEqual([(await at()).typing, await pg.locator('.builder-pane input').first().inputValue()], [false, 'Yes 3 | No 1']);
  await pg.locator('.builder-pane input').first().tap();
  assert.equal((await at()).typing, true, 'tapping the field still types in it');
  await pg.evaluate(() => { closeIo(); document.activeElement?.blur(); }); await settle(pg);
  // The negative case: here typing is the only way on.
  for (const [name, open] of [['repeat', () => openDueDateDialog(root.children[1].id, null, REPEAT_KEY)], ['math', () => openMathDialog({ title: 'Math', submitLabel: 'Insert', onResult() {} })]]) {
    await pg.evaluate(open); await settle(pg);
    assert.equal((await at()).typing, true, `${name}: its field is ready to type in`);
    await pg.evaluate(() => closeIo()); await settle(pg);
  }
  await pg.evaluate(() => openCaptureDialog()); await waitFn(pg, () => document.activeElement.id === 'cap-input');
  assert.deepEqual(pageErrors, []);
  await touchCtx.close();
});

test('the line being edited clears the keyboard and the edit bar when the keyboard arrives', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.setViewportSize({ width: 360, height: 640 });
  const r = await pg.evaluate(async () => {
    const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const real = window.visualViewport; let kb = 0, scale = 1;
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: { offsetTop: 0, get scale() { return scale; }, get height() { return innerHeight - kb; }, addEventListener() {}, removeEventListener() {} } });
    const resize = async (h, s = 1) => { kb = h; scale = s; real.dispatchEvent(new Event('resize')); await frames(); };
    root.children = Array.from({ length: 40 }, (_, i) => mkNode('Point ' + i)); buildIndex(root, null); markDirty(); render(); window.scrollTo(0, 0); await frames();
    const row = [...document.querySelectorAll('#outline .node-content')].find(e => e.getBoundingClientRect().top > 420);
    focusNode(row.dataset.id); await new Promise(r => setTimeout(r, 120)); await resize(0);
    const out = { before: caretRectIn(document.activeElement).bottom, still: scrollY };
    await resize(270); const c = caretRectIn(document.activeElement), bar = editBar.getBoundingClientRect();
    Object.assign(out, { clear: bar.top - c.bottom, top: c.top });
    window.scrollTo(0, 0); await resize(270); out.browsing = scrollY;   // the same keyboard, scrolled away from the line on purpose
    window.scrollTo(0, 0); await frames();
    focusNode([...document.querySelectorAll('#outline .node-content')].filter(e => e.getBoundingClientRect().top < bar.top - 20).at(-1).dataset.id); await frames();
    for (let i = 0; i < 3; i++) insertSiblingAfter(document.activeElement.dataset.id);   // Enter, on the last line above the bar
    await frames(); out.next = editBar.getBoundingClientRect().top - caretRectIn(document.activeElement).bottom;
    await resize(0); window.scrollTo(0, 0); await resize(270, 2); out.zoomed = scrollY;   // a pinch shrinks the view as well
    return out;
  });
  assert.ok(r.before > 370 && r.still === 0, `precondition: the line is where the keyboard will be (${r.before})`);
  assert.ok(r.clear >= 0 && r.top > 0, `it is above the edit bar (${r.clear}px)`);
  assert.ok(r.next >= 0, `a new line made with the keyboard up is above it too (${r.next}px)`);
  assert.deepEqual([r.browsing, r.zoomed], [0, 0], 'and nothing pulls the page back afterwards');
  assert.deepEqual(pageErrors, []);
  await touchCtx.close();
});

// Chromium, not Safari: simulate only the viewport readings and events. Use the real
// input handler and measure the collapsed selection, never the whole point as a fallback.
test('typing in the first and a tall point keeps the caret above the edit bar in a shifted viewport', { skip: skip() }, async () => {
  const pg = await touchPage();
  const lines = Array.from({ length: 55 }, (_, i) => 'Line ' + (i + 1));
  await pg.evaluate(lines => {
    const doc = mkRoot();
    doc.children = [mkNode('First point'), mkNode(lines.join('\n'))];
    adoptDoc(doc);
    focusNodeAtOffset(root.children[0].id, 11);
  }, lines);
  await settle(pg);
  const pan = async (offsetTop, event) => {
    await pg.evaluate(([offsetTop, event]) => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 340 });
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: offsetTop });
      // Chromium keeps client rects layout-relative. Include the simulated pan in
      // pageTop and follow document scrolling through both caret corrections.
      Object.defineProperty(visualViewport, 'pageTop', { configurable: true, get: () => scrollY + offsetTop });
      visualViewport.dispatchEvent(new Event(event));
    }, [offsetTop, event]);
    await settle(pg);
  };
  const measure = index => pg.evaluate(index => {
    const row = document.querySelectorAll('#outline .node-content')[index], sel = getSelection();
    if (document.activeElement !== row || !sel.isCollapsed || !row.contains(sel.focusNode))
      throw Error('Lost the caret in point ' + index);
    const caret = sel.getRangeAt(0).getBoundingClientRect();
    const bar = document.getElementById('edit-bar').getBoundingClientRect();
    const { offsetTop, height } = visualViewport;
    return { text: root.children[index].text, y: scrollY, height: caret.height,
      above: caret.top - Math.max(offsetTop, document.getElementById('toolbar').getBoundingClientRect().bottom),
      below: bar.top - caret.bottom, barHeight: bar.height, dock: bar.bottom - (offsetTop + height) };
  }, index);
  const type = async (index, expected) => {
    await pg.keyboard.type('x');
    await settle(pg);
    const r = await measure(index);
    assert.equal(r.text, expected);
    assert.ok(r.barHeight > 0 && Math.abs(r.dock) <= 1, `bar height ${r.barHeight}, docking error ${r.dock}`);
    assert.ok(r.height > 0 && r.above >= 0 && r.below >= 0,
      `point ${index}: caret height ${r.height}, clearance above ${r.above}, below ${r.below}`);
    return r;
  };

  await pan(32, 'resize');
  assert.equal((await type(0, 'First pointx')).y, 0, 'no jump at the start of the document');

  await pg.evaluate(offset => focusNodeAtOffset(root.children[1].id, offset), lines.slice(0, 28).join('\n').length);
  await settle(pg);
  await pan(96, 'scroll');
  // Browse until the middle line is behind the bar but still inside the layout viewport.
  const before = await measure(1);
  await pg.evaluate(dy => window.scrollBy(0, dy), -before.below - before.barHeight / 2);
  await settle(pg);
  const covered = await measure(1);
  assert.ok(covered.below < 0 && covered.below > -covered.barHeight, 'caret bottom starts inside the edit bar');
  lines[27] += 'x';
  const after = await type(1, lines.join('\n'));
  assert.ok(Math.abs(after.below - 48) <= 1, `48px caret margin above the bar, got ${after.below}`);
  assert.deepEqual(pageErrors, []);
  await touchCtx.close();
});

test('choosing Cite with nothing to cite says so and stays usable', { skip: skip() }, async () => {
  const pg = await fresh();
  for (const door of ['Enter', 'click', 'All commands']) {
    await pg.evaluate(() => { setVerbosity('guided'); document.activeElement?.blur(); root.footnotes = []; const n = mkNode('Buy more milk'); window.nid = n.id;
      root.children = [n]; buildIndex(root); markDirty(); render(); focusNodeAtOffset(n.id, 4); });
    await settle(pg);
    if (door === 'All commands') { await pg.keyboard.press('ControlOrMeta+k'); await settle(pg); await pg.locator('.builder-search').fill('cite'); }
    else await pg.keyboard.type('@cite', { delay: 5 });
    await settle(pg);
    if (door === 'click') await pg.locator('.builder-item', { hasText: 'Cite footnote' }).first().click(); else await pg.keyboard.press('Enter');
    await settle(pg);
    const s = await pg.evaluate(() => ({ hint: document.getElementById('flash-hint')?.textContent, inside: !!document.activeElement.closest('#io-card'), pane: !!ioCard.querySelector('.builder-pane .guide-entry-title') }));
    assert.match(s.hint || '', /^No footnotes to cite yet/, door);
    assert.deepEqual([s.inside, s.pane], [true, true], `${door}: focus stays in the window, which still shows what Cite does`);
    await pg.keyboard.press('Escape'); await settle(pg);
    await pg.keyboard.type('X'); await settle(pg);
    const got = await pg.evaluate(() => { const open = ioBack.classList.contains('on'); commitActiveEdit(); return [open, nodeById(nid).text]; });
    assert.deepEqual(got, [false, door === 'All commands' ? 'Buy more milkciteX' : 'Buy @citeXmore milk'], `${door}: one Escape closes it and typing goes on where it stopped`);
  }
  await pg.close();
});

test('All commands: on a phone the search box holds its own hint, under the title and the close button', { skip: skip() }, async () => {
  const pg = await touchPage();
  for (const w of [320, 360, 390, 560]) {
    await pg.setViewportSize({ width: w, height: 664 });
    await pg.evaluate(() => launchBuilder()); await settle(pg);
    const m = await pg.evaluate(() => {
      const box = s => ioCard.querySelector(s).getBoundingClientRect(), i = ioCard.querySelector('.builder-search'), cs = getComputedStyle(i);
      const x = document.createElement('canvas').getContext('2d'); x.font = cs.font;
      const [t, c, s, b, h] = ['.builder-title', '.guide-close', '.builder-search', '.builder-insert-btn', '.builder-header'].map(box);
      return { spare: i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - x.measureText(i.placeholder).width,
        rows: t.right <= c.left && t.bottom <= s.top && s.right <= b.left && Math.abs(s.top - b.top) < 6, inside: Math.max(c.right, b.right) <= h.right && b.bottom <= h.bottom };
    });
    assert.ok(m.spare >= 0, `${w}: the hint fits its box (${Math.round(m.spare)}px to spare)`);
    assert.deepEqual([m.rows, m.inside], [true, true], `${w}: title and close, then search and Insert, all inside the header`);
    await pg.evaluate(() => closeBuilderWindow()); await settle(pg);
  }
  assert.deepEqual(pageErrors, []);
  await touchCtx.close();
});

test('an estimate draws its curve in the line, redraws it on a re-sample, and drops it on a phone', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { const n = mkNode('Days: {8 to 14} left'); root.children = [n]; promoteInlineShorthand(n); buildIndex(root, null); markDirty(); render(); document.activeElement?.blur(); });
  await settle(pg);
  const look = () => pg.evaluate(() => { const p = document.querySelector('.est-pill'), s = p.querySelector('.est-curve'), b = s.getBoundingClientRect(), r = p.getBoundingClientRect();
    return { w: Math.round(b.width), h: Math.round(b.height), inside: b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom, row: p.closest('.node-row').offsetHeight, shape: s.innerHTML, blocks: /[▁▂▃▄▅▆▇█]/.test(p.textContent) }; });
  const a = await look();
  assert.ok(a.w > 25 && a.h > 8 && a.inside && !a.blocks, 'the curve is drawn inside its pill: ' + JSON.stringify({ ...a, shape: '' }));
  assert.equal(await pg.evaluate(() => { document.querySelector('.est-curve').remove(); return document.querySelector('.node-row').offsetHeight; }), a.row, 'and does not make the row taller');
  await pg.evaluate(() => { markDirty(); render(); }); await settle(pg);
  await pg.click('.est-pill .est-summary');
  await waitFn(pg, was => { const s = document.querySelector('.est-curve'); return s && s.innerHTML !== was; }, a.shape);
  await pg.setViewportSize({ width: 390, height: 700 }); await settle(pg);
  assert.equal((await look()).w, 0, 'a phone shows the numbers alone');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1777: an edit door lands on the VALUE it was opened to change, and an Enter that cannot save says
// why on the field it is about. Driven because focus is exactly what a source pin cannot see.
test('#1777 Edit variable opens on the value; a bad-name Enter refuses out loud; chips open on their field', { skip: skip() }, async () => {
  const pg = await fresh();
  await blankWithCaret(pg);
  await pg.keyboard.type('{chaos := 5}', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  await settle(pg);
  const at = () => pg.evaluate(() => ({ value: document.activeElement.value,
    label: document.activeElement.closest('.io-field')?.querySelector('label')?.textContent || document.activeElement.getAttribute('aria-label'),
    invalid: document.activeElement.getAttribute('aria-invalid'), open: ioBack.classList.contains('on') }));
  await pg.evaluate(() => { const n = root.children[0]; editVar(n, n.vars[0].key); });
  await settle(pg);
  assert.deepEqual(await at(), { value: '5', label: 'Value (optional)', invalid: null, open: true }, 'the pencil opens on the value');
  await pg.keyboard.press('Control+a'); await pg.keyboard.type('7'); await pg.keyboard.press('Enter');
  await settle(pg);
  assert.equal(await pg.evaluate(() => root.children[0].vars[0].expr), '7', 'typing a new value changes the value, not the name');

  // a bad name: Enter refuses, says why, and lands on the name, marked
  await pg.evaluate(() => { const n = root.children[0]; editVar(n, n.vars[0].key);
    window.__said = []; const oa = window.announce; window.announce = m => { window.__said.push(m); return oa(m); }; });
  await settle(pg);
  await pg.evaluate(() => { const nm = [...ioCard.querySelectorAll('.io-field')].find(f => f.querySelector('label')?.textContent === 'Name').querySelector('input');
    nm.value = '7'; nm.dispatchEvent(new Event('input')); nm.focus(); });
  await pg.keyboard.press('Enter');
  await settle(pg);
  assert.deepEqual(await at(), { value: '7', label: 'Name', invalid: 'true', open: true }, 'the refusal lands on the name and marks it');
  // filtered: the deferred debut hint for the new pill replays on its own schedule, unrelated to this
  assert.deepEqual(await pg.evaluate(() => window.__said.filter(m => m.startsWith('Not saved'))),
    ['Not saved. "7" is not a variable name. Use letters, digits and _, starting with a letter or _.'], 'and says why, once');
  assert.equal(await pg.evaluate(() => root.children[0].vars[0].name), 'chaos', 'nothing was renamed');
  await pg.keyboard.type('x');
  assert.equal((await at()).invalid, null, 'the mark clears on the next edit');
  await pg.evaluate(() => closeIo());
  await settle(pg);

  // siblings: a property chip opens on ITS value, a start chip on Start
  await pg.evaluate(() => { const n = root.children[0];
    n.props = [{ key: 'hp', val: '10' }, { key: 'Mood', val: 'calm' }, { key: 'start', val: '2026-01-02' }, { key: 'due', val: '2026-02-03' }];
    markDirty(); render(); });
  await settle(pg);
  const chip = k => pg.evaluate(k => openPropChip(document.querySelector(`.prop-chip[data-prop-key="${k}"]`)), k);
  await chip('mood'); await settle(pg);
  assert.deepEqual(await at(), { value: 'calm', label: 'Property value', invalid: null, open: true }, 'Mood\'s chip opens on calm, not on hp\'s key');
  await pg.evaluate(() => closeIo()); await settle(pg);
  await chip('start'); await settle(pg);
  assert.equal((await at()).value, '2026-01-02', 'the start chip opens on Start');
  await pg.evaluate(() => closeIo()); await settle(pg);
  await chip('due'); await settle(pg);
  assert.equal((await at()).value, '2026-02-03', 'and the due chip still on Due');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// #1584: three live paths whose tested twin was a function nothing called. Each is driven here
// because the twin's tests are what used to stand in for it, and presence in the source is not proof.

// The self-contained export's READER is the browser's HTML parser (restoreEmbeddedDoc takes the
// island's textContent); a regex model of it used to be tested as "the inverse" while nothing called
// it. This is the real round trip: the exact file the export writes, opened as a page.
test('#1584 a self-contained export opens as the document it was saved from', { skip: skip() }, async () => {
  const pg = await fresh();
  const TEXTS = ['Island test', 'danger </script> <SCRIPT>x</SCRIPT> & <!-- kept --> "quotes"', 'Last point'];
  const html = await pg.evaluate((texts) => {
    root.children = texts.map(t => mkNode(t));
    const excluded = mkNode('PRIVATE-CRUMB-1584');
    excluded.noexport = true;
    root.children.push(excluded);
    root.children.forEach(n => { n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, root); });
    buildIndex(root, null); markDirty(); render();
    zoomTo(excluded.id);
    if (!document.getElementById('breadcrumb-row').textContent.includes(excluded.text)) throw Error('missing private breadcrumb');
    document.title = 'PRIVATE-WORKSPACE-1584';
    let out = null;
    const real = downloadText;
    downloadText = (content) => { out = content; return 'snapshot.html'; };   // the bytes, not a download
    try { exportSelfContainedHtml(); } finally { downloadText = real; }
    return out;
  }, TEXTS);
  assert.ok(html && html.includes('id="pl-embedded-doc">'), 'precondition: the export wrote a page with the island');
  assert.ok(!html.includes('PRIVATE-CRUMB-1584'), 'excluded title must be absent from the entire file, not just the island');
  assert.ok(!html.includes('PRIVATE-WORKSPACE-1584'), 'live workspace chrome must not travel with the document');
  await pg.close();
  const dir = mkdtempSync(join(tmpdir(), 'pl-1584-'));
  try {
    const file = join(dir, 'snapshot.html');
    writeFileSync(file, html);
    const opened = await browser.newPage();
    const errs = [];
    opened.on('pageerror', e => errs.push(String(e).split('\n')[0]));
    await opened.goto('file://' + file);
    await opened.waitForSelector('#outline', { timeout: 10000 });
    await settle(opened);
    const r = await opened.evaluate(() => ({ embed: loadedFromEmbed, failed: embedRestoreFailed,
      texts: root.children.map(n => n.text), rows: document.querySelectorAll('.node-content[data-id]').length }));
    assert.equal(r.failed, false, 'the island parsed');
    assert.equal(r.embed, true, 'the page booted from its island, not from an autosave or the welcome doc');
    assert.deepEqual(r.texts, TEXTS, 'every point came back byte for byte, a literal </script> included');
    assert.equal(r.rows, TEXTS.length, 'and each one is on the page');
    assert.deepEqual(errs, []);
    await opened.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// handlePaste asks parseLinkToken whether the paste IS one link token, and steps the caret back into
// its caption slot when it is a same-doc, piped one. The caret is the behaviour, so it is driven.
test('#1584 a pasted lone link token leaves the caret in its caption slot', { skip: skip() }, async () => {
  const pg = await fresh();
  const pasteInto = async (text) => {
    await blankWithCaret(pg);
    return pg.evaluate((t) => {
      const el = document.querySelector('.node-content[data-editing]');
      const dt = new DataTransfer();
      dt.setData('text/plain', t);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return { text: root.children[0].text, caret: getCaretOffset(el) };
    }, text);
  };
  const piped = await pasteInto('[[#abc12|Cap]]');
  assert.equal(piped.text, '[[#abc12|Cap]]', 'precondition: the token landed as typed text');
  assert.equal(piped.caret, '[[#abc12|'.length, 'the caret steps back to just after the pipe, ready to retitle');
  const empty = await pasteInto('[[#abc12|]]');
  assert.equal(empty.caret, '[[#abc12|'.length, 'an empty caption slot too');
  // the negative cases: the question is "one same-doc token with a pipe", and nothing wider
  const bare = await pasteInto('[[#abc12]]');
  assert.equal(bare.caret, '[[#abc12]]'.length, 'no pipe, no slot: the caret stays at the end');
  const cross = await pasteInto('[[docb#abc12|Cap]]');
  assert.equal(cross.caret, '[[docb#abc12|Cap]]'.length, 'a cross-doc token keeps the caret at the end, exactly as before');
  const prose = await pasteInto('see [[#abc12|Cap]]');
  assert.equal(prose.caret, 'see [[#abc12|Cap]]'.length, 'a token inside prose is not a lone token');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('bare same- and cross-document links leave the caret after the token', { skip: skip() }, async () => {
  const pg = await fresh();
  const pasteInto = async text => {
    await blankWithCaret(pg);
    return pg.evaluate(t => {
      const el = document.querySelector('.node-content[data-editing]');
      const dt = new DataTransfer(); dt.setData('text/plain', t);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return { text: root.children[0].text, caret: getCaretOffset(el) };
    }, text);
  };
  const same = await pasteInto('[[#abc12]]');
  const cross = await pasteInto('[[docb#abc12]]');
  assert.equal(same.text, '[[#abc12]]');
  assert.equal(cross.text, '[[docb#abc12]]');
  assert.equal(same.caret, same.text.length, 'a same-document bare reference has no caption slot');
  assert.equal(cross.caret, cross.text.length, 'a cross-document bare reference has no caption slot');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// The decimals tip (#1333) used to fire from inside renderMathPill, so the formula dialog's live
// preview, the exports and the guide all spent it on a pill that was not on the page. Now the renderer
// notes the decimal and the paint that shows the pill says it.
test('#1584 the decimals tip is said by the page, never by the formula preview', { skip: skip() }, async () => {
  const pg = await fresh();   // fresh context = empty localStorage = the tip is unspent
  assert.equal(await pg.evaluate(() => isGuided() && !nudgeSeen('decimals')), true,
    'precondition: Guided verbosity with the once-ever decimals tip unspent');
  await pg.evaluate(() => {
    window.__said = [];
    const live = document.getElementById('a11y-live');
    new MutationObserver(() => window.__said.push(live.textContent)).observe(live, { childList: true, characterData: true, subtree: true });
    openMathDialog({ title: 'Math', onResult() {} });
  });
  await settle(pg);
  await pg.locator('#io-card').getByLabel('Expression', { exact: true }).fill('10/3');
  await pg.waitForTimeout(2200);   // past the tip's 1.5s yield
  const inDialog = await pg.evaluate(() => ({ preview: (document.querySelector('#io-card .math-roll') || {}).textContent || '',
    seen: nudgeSeen('decimals'), said: window.__said.filter(Boolean) }));
  assert.match(inDialog.preview, /3\.3333/, 'precondition: the preview really shows the long decimal');
  assert.equal(inDialog.seen, false, 'a preview is not a pill on the page, so the once-ever tip is not spent on it');
  assert.deepEqual(inDialog.said.filter(s => /Tip: to round/.test(s)), [], 'and nothing says it');
  await pg.evaluate(() => closeIo());
  await settle(pg);
  await blankWithCaret(pg);
  await pg.keyboard.type('Share {= 10/3}', { delay: 5 });
  await settle(pg);
  await pg.keyboard.press('Escape');
  // #1825: a tip waits its turn behind any tip already speaking (here, the first-pill welcome), so wait for it
  await waitFn(pg, () => window.__said.some(s => /Tip: to round/.test(s || '')), null, 15000).catch(() => {});
  const onPage = await pg.evaluate(() => ({ pill: (document.querySelector('.node-content .math-roll') || {}).textContent || '',
    seen: nudgeSeen('decimals'), said: window.__said.filter(s => /Tip: to round/.test(s || '')) }));
  assert.match(onPage.pill, /3\.3333/, 'precondition: the pill shows the long decimal on the page');
  assert.equal(onPage.seen, true, 'the row paint that shows it spends the tip');
  assert.equal(onPage.said.length, 1, 'and says it, once');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// ── UXP-339: a caret restore never re-enters an edit you just left ───────────────────────────────
// Typing a closing `}` re-renders the edit buffer (checkInlineHighlight) and restores the caret in
// the next frame with content.focus(). That restore only checked that no newer input had arrived,
// never that the edit was still going: leave the point (Escape, Tab, a click) inside that one frame
// and the stale restore focused it again, re-entering edit mode and undoing the commit. No cue on a
// broken form, no pill from a valid one, and the caret yanked back. This is what the #1501 check
// kept catching in CI: its own diagnosis printed edit-off, then focusin from that line, then
// edit-on. Deterministic here: the `}` and the leave happen in ONE task, so the frame can only run
// after the commit, on any machine.
test('UXP-339 leaving a point right after typing a closing brace stays left, and the commit stands', { skip: skip() }, async () => {
  const pg = await fresh();
  const CASES = [
    { label: 'a broken form', typed: 'M2 {3x {a|b}', last: '}', want: (r) => r.cue && r.text === 'M2 {3x {a|b}}' },
    { label: 'a valid pill',  typed: 'Roll {2d6',    last: '}', want: (r) => /^Roll \[\[dice:[a-z0-9]+\]\]$/.test(r.text) },
    { label: 'plain text (control)', typed: 'just words', last: '!', want: (r) => r.text === 'just words!' },
  ];
  const bad = [];
  for (const k of CASES) {
    await pg.evaluate(() => { root.children = [mkNode(''), mkNode('another point')]; buildIndex(root); markDirty(); render(); });
    await settle(pg);
    await pg.evaluate(() => { const c = document.querySelector('.node-content[data-id]'); const n = nodeById(c.dataset.id); enterEdit(c, n); c.focus(); });
    await pg.keyboard.type(k.typed, { delay: 10 }); await settle(pg);
    const r = await pg.evaluate(async (last) => {
      const c = document.querySelector('.node-content[data-editing]');
      document.execCommand('insertText', false, last);   // the input that schedules the restore
      c.blur();                                            // what Escape, Tab and a click all do
      await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
      await new Promise(res => setTimeout(res, 250));
      return { editing: !!c.dataset.editing, focusInPoint: !!document.activeElement.closest?.('.node-content'),
        cue: !!document.querySelector('.brace-attempt'), text: root.children[0].text };
    }, k.last);
    if (r.editing || r.focusInPoint || !k.want(r)) bad.push(`${k.label}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(bad, [], 'a point left in the same frame as its closing brace stays left, and what it committed stands');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

// Opening a file must not change the save target until its bytes have been read and parsed.
// Fake only the picker and disk handles; Open, parsing, adoption and Save are the real paths.
test('Open selects the correct document and Save target after success or failure', { skip: skip() }, async (t) => {
  for (const scenario of ['success', 'read failure', 'parse failure']) {
    await t.test(scenario, async () => {
      if (!browser) assert.fail(launchErr || 'no browser was launched');
      const pg = await browser.newPage();
      const errors = [];
      pg.on('pageerror', e => errors.push(String(e).split('\n')[0]));
      await pg.addInitScript(() => { window.showOpenFilePicker = async () => [window.__picked]; });
      try {
        await pg.goto(APP);
        await pg.waitForSelector('#outline', { timeout: 10000 });
        await settle(pg);
        await pg.keyboard.press('Escape');
        await settle(pg);
        await pg.evaluate((mode) => {
          const opml = text => `<opml version="2.0"><head></head><body><outline text="${text}"/></body></opml>`;
          window.__writes = { old: [], next: [] };
          const handle = (key, name, contents) => ({ name, kind: 'file',
            async getFile() {
              if (key === 'next' && mode === 'read failure') throw new Error('read failed');
              return new File([contents], name, { type: 'text/x-opml' });
            },
            async createWritable() {
              let bytes = '';
              return { async write(data) { bytes += data; }, async close() { window.__writes[key].push(bytes); } };
            },
            async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; },
          });
          window.__old = handle('old', 'old.opml', opml('Old document'));
          window.__next = handle('next', 'next.opml', mode === 'parse failure' ? '<opml><broken>' : opml('New document'));
          window.__messages = [];
          const reportError = flashError;
          window.flashError = msg => { window.__messages.push(msg); return reportError(msg); };
          window.__picked = window.__old;
          markClean();
        }, scenario);
        await pg.evaluate(() => openFile());
        assert.deepEqual(await pg.evaluate(() => ({ text: root.children[0].text, name: docLocation.name, old: fileBinding.handle === window.__old })),
          { text: 'Old document', name: 'old.opml', old: true }, 'precondition: Open bound the original document');
        await pg.evaluate(() => { markClean(); window.__picked = window.__next; });
        await pg.evaluate(() => openFile());
        const state = await pg.evaluate(() => ({ text: root.children[0].text, name: docLocation.name,
          old: fileBinding.handle === window.__old, next: fileBinding.handle === window.__next, messages: window.__messages }));
        if (scenario === 'success') {
          assert.deepEqual(state, { text: 'New document', name: 'next.opml', old: false, next: true, messages: [] });
        } else {
          assert.deepEqual({ text: state.text, name: state.name, old: state.old, next: state.next },
            { text: 'Old document', name: 'old.opml', old: true, next: false }, 'failed Open preserves document and handle');
          assert.match(state.messages.join(' '), scenario === 'read failure' ? /Could not open: read failed/ : /Could not open: Invalid OPML/);
        }
        await pg.evaluate(() => saveFile());
        const writes = await pg.evaluate(() => window.__writes);
        const target = scenario === 'success' ? 'next' : 'old';
        const other = target === 'old' ? 'next' : 'old';
        assert.equal(writes[target].length, 1, 'Save writes the expected handle');
        assert.equal(writes[other].length, 0, 'Save never writes the other handle');
        assert.match(writes[target][0], scenario === 'success' ? /New document/ : /Old document/);
        assert.deepEqual(errors, []);
      } finally { await pg.close(); }
    });
  }
});

// #1889: fromOpml stopped searching the whole tree for <parsererror> and looks where the engine puts
// it. Where that is was measured in Chromium, so it is checked here, in Chromium, for every shape:
// nothing parsed (html > body > error), an error mid-file (the root's first child), and a valid file
// whose attributes, read once into a Map, must all still arrive.
test('#1889 fromOpml rejects every malformed shape and still reads a valid file whole', { skip: skip() }, async () => {
  const pg = await fresh();
  const out = await pg.evaluate(() => {
    const bad = ['', 'not xml', '<opml><body>', '<opml><body><outline text="a"></body></opml>', '<opml/>trailing'];
    const threw = bad.map(x => { try { fromOpml(x); return false; } catch (e) { return e.message; } });
    const r = fromOpml('<opml version="2.0"><head><title>T</title></head><body>' +
      '<outline text="- [x] done" _id="a1" _note="n" _collapsed="true" _dice=\'[{"key":"k","expr":"2d6"}]\' _future="v">' +
      '<outline text="child"/></outline></body></opml>');
    const n = r.children[0];
    return { threw, n: { id: n.id, text: n.text, note: n.note, type: n.type, checked: n.checked, collapsed: n.collapsed,
      dice: n.dice, math: n.math, xattrs: n.xattrs, kids: n.children.map(c => c.text) } };
  });
  assert.deepEqual(out.threw, Array(5).fill('Invalid OPML'));
  assert.deepEqual(out.n, { id: 'a1', text: '- [x] done', note: 'n', type: 'todo', checked: true, collapsed: true,
    dice: [{ key: 'k', expr: '2d6' }], math: [], xattrs: { _future: 'v' }, kids: ['child'] });
});

// #1592: the toolbar chooser's drag dropped a row BEFORE its target and then corrected for the
// removal anyway, so a drop on the next row down did nothing and no row could reach the last slot.
// Driven with the real pointer through the grip, because the drop resolves its target from the
// pointer's clientY: the unit pin proves the index math is wired, only this proves the gesture lands.
test('#1592 dragging a toolbar chooser row moves it one down into the last slot, and up still works', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await pg.evaluate(() => openFileMenu());
    const order = () => pg.evaluate(() => ({
      dom: [...document.querySelectorAll('#fm-toolbar-opts .cmd-item')].map(r => r.dataset.fid),
      saved: TOOLBAR_FEATURES.map(f => f.id),
    }));
    const drag = async (from, to) => {
      const rows = pg.locator('#fm-toolbar-opts .cmd-item');
      await rows.nth(to).scrollIntoViewIfNeeded();
      await rows.nth(from).scrollIntoViewIfNeeded();
      const g = await rows.nth(from).locator('.tfr-grip').boundingBox();
      const t = await rows.nth(to).boundingBox();
      await pg.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await pg.mouse.down();
      await pg.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 5 });
      await pg.mouse.up();
      await settle(pg);
    };
    const before = (await order()).dom;
    const n = before.length;
    assert.ok(n >= 3, 'precondition: the chooser lists at least three toolbar features');
    const first = pg.locator('#fm-toolbar-opts .fm-toggle').first();
    const checked = await first.getAttribute('aria-checked');
    await first.locator('.tfr-grip').click();
    assert.equal(await first.getAttribute('aria-checked'), checked, 'the grip only reorders');
    await first.locator('.fm-choice-name').click();
    assert.notEqual(await first.getAttribute('aria-checked'), checked);
    await first.locator('.fm-choice-mark').click();
    assert.equal(await first.getAttribute('aria-checked'), checked);
    await pg.mouse.move(0, 0);
    await settle(pg);
    assert.ok(await first.evaluate(row => {
      const css = getComputedStyle(row);
      return css.backgroundColor === 'rgba(0, 0, 0, 0)' &&
        getComputedStyle(row.querySelector('.fm-choice-name')).color === css.color;
    }), 'a checked option is not a selected row');
    await drag(n - 2, n - 1);
    const down = before.slice(0, n - 2).concat(before[n - 1], before[n - 2]);
    assert.deepEqual(await order(), { dom: down, saved: down }, 'one place down, into the last slot, and saved');
    await drag(2, 0);
    const up = [down[2], down[0], down[1], ...down.slice(3)];
    assert.deepEqual(await order(), { dom: up, saved: up }, 'dragging upward still lands on the target slot');
    assert.deepEqual(pageErrors, []);
  } finally { await pg.close(); }
});

// #1661: Ctrl+P printed the app (toolbar, help button, tip toast, "+ Add", "New point", the open
// point's edit tint and its raw {…} source). Headless Chromium cannot open a print dialog, so this
// fires the browser's own beforeprint and then renders with print media, which is what the dialog
// does. Identity, not existence: the ONLY top-level element left showing is the outline.
test('#1661 printing shows only the outline, with no doors and the open point committed to values', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await pg.evaluate(() => adoptDoc(fromOpml(STARTERS[0].opml), { fileName: 'unsaved' }));
    await settle(pg);
    const id = await pg.evaluate(() => [...document.querySelectorAll('.node-content[data-id]')]
      .find(c => nodeById(c.dataset.id)?.text.startsWith('Open tasks left')).dataset.id);
    await pg.click(`.node-content[data-id="${id}"]`);
    await settle(pg);
    assert.ok(await pg.evaluate(i => document.querySelector(`.node-content[data-id="${i}"]`).dataset.editing, id),
      'precondition: the pill point is open, showing its source');
    await pg.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await pg.emulateMedia({ media: 'print' });
    const r = await pg.evaluate(i => {
      const shown = el => getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
      const all = sel => [...document.querySelectorAll(sel)];
      return {
        top: [...document.body.children].filter(e => e.tagName !== 'SCRIPT' && shown(e) && e.getBoundingClientRect().height > 0).map(e => '#' + e.id),
        doors: nonEmptyList(all('#outline .addrow-affordance, #outline .ghost-row, #outline .has-children>.node-row>.collapse-btn')).filter(shown).length,
        editing: all('[data-editing]').length,
        text: document.querySelector(`.node-content[data-id="${i}"]`).textContent,
      };
      function nonEmptyList(l) { if (!l.length) throw new Error('no doors rendered: the check would be vacuous'); return l; }
    }, id);
    assert.deepEqual(r.top, ['#outline'], 'only the document prints');
    assert.equal(r.doors, 0, 'no + Add, New point or fold arrow on paper');
    assert.equal(r.editing, 0, 'beforeprint committed the open point');
    assert.ok(!r.text.includes('{') && /\d/.test(r.text), `the pill prints its value, got ${JSON.stringify(r.text)}`);
    await pg.emulateMedia({ media: 'screen' });
    assert.ok(await pg.evaluate(() => getComputedStyle(document.getElementById('toolbar')).display !== 'none'), 'the screen still has its toolbar');
    assert.deepEqual(pageErrors, []);
  } finally { await pg.close(); }
});

// The outline mounts only the rows near the window, so paper got those rows and blank pages after
// them: 39 of 300 points. A dark theme also printed its pale ink on white. Fires the browser's own
// print events, as the check above does.
test('printing mounts every point in light ink, and the screen comes back as it was', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await pg.evaluate(() => {
      root.children = Array.from({ length: 200 }, (_, i) => mkNode('Printed point ' + (i + 1)));
      buildIndex(root, null); forcedTheme = 'dark'; applyTheme(); markDirty(); render();
    });
    await settle(pg);
    const read = () => pg.evaluate(() => ({
      rows: document.querySelectorAll('#outline .node[data-id]').length,
      last: document.getElementById('outline').textContent.includes('Printed point 200'),
      ink: getComputedStyle(document.querySelector('#outline .node-content')).color,
      forced: forcedTheme,
    }));
    const screen = await read();
    assert.ok(screen.rows < 200 && !screen.last, 'precondition: the screen mounts a window of rows');
    await pg.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await pg.emulateMedia({ media: 'print' });
    await settle(pg);
    assert.deepEqual(await read(), { rows: 200, last: true, ink: 'rgb(31, 29, 26)', forced: 'dark' },
      'every point prints, in the light ink, without changing the chosen theme');
    const paint = await pg.evaluate(() => ({
      dot: (cs => cs.printColorAdjust ?? cs.webkitPrintColorAdjust)(getComputedStyle(document.querySelector('#outline .bullet-dot'))),   // older Chromium has only the prefixed name
      cursor: [...document.querySelectorAll('#outline .node-row')].filter(r => getComputedStyle(r).outlineStyle !== 'none').length,
    }));
    assert.deepEqual(paint, { dot: 'exact', cursor: 0 }, 'bullets print, the row cursor does not');
    await pg.emulateMedia({ media: 'screen' });
    await pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await settle(pg);
    const back = await read();
    assert.ok(Math.abs(back.rows - screen.rows) <= 3, `a window of rows again, not all 200: ${back.rows}`);   // measured heights can fit one more or less
    assert.deepEqual({ ...back, rows: 0 }, { ...screen, rows: 0 }, 'and the dark theme is back');
    assert.deepEqual(pageErrors, []);
  } finally { await pg.close(); }
});

// #1542: five of the selection toolbar's nine actions (code, strikethrough, highlight, link,
// footnote) had no keyboard path: its icons act on mousedown and nothing moved focus to them.
// Alt+F10 from the caret now roves the toolbar while focus and the selection stay in the point.
test('#1542 Alt+F10 reaches the selection toolbar, and Enter, Space and Escape do what they say', { skip: skip() }, async () => {
  const pg = await fresh();
  try {
    await blankWithCaret(pg);
    await pg.keyboard.type('Buy milk now', { delay: 12 });
    const select = async () => {
      await pg.keyboard.press('End');
      for (let i = 0; i < 3; i++) await pg.keyboard.press('Shift+ArrowLeft');
      await settle(pg);
      assert.ok(await pg.evaluate(() => document.getElementById('sel-tb').classList.contains('on')),
        'precondition: an intentional selection shows the toolbar');
    };
    const state = () => pg.evaluate(() => {
      const c = document.activeElement, id = c?.getAttribute('aria-activedescendant');
      return { inPoint: !!c?.matches('.node-content[data-editing]'), label: id ? document.getElementById(id)?.getAttribute('aria-label') : null,
        painted: [...document.querySelectorAll('#sel-tb .kb-active')].map(el => el.getAttribute('aria-label')),
        sel: String(window.getSelection()), text: root.children[0].text };
    });
    // rove to the icon named `label` with ArrowRight, as a user reading the announcements would
    const roveTo = async label => {
      for (let i = 0; i < 12 && (await state()).label !== label; i++) await pg.keyboard.press('ArrowRight');
      assert.equal((await state()).label, label, `ArrowRight reaches ${label}`);
    };

    await select();
    await pg.keyboard.press('Alt+F10');
    let s = await state();
    assert.equal(s.inPoint, true, 'focus stays in the point, so the selection survives the excursion');
    assert.equal(s.label, 'Bold', 'Alt+F10 lands on the first action');
    assert.deepEqual(s.painted, ['Bold'], 'exactly the active icon is painted');
    await pg.keyboard.press('ArrowLeft');
    s = await state();
    assert.deepEqual([s.label, s.sel], ['Bold', 'now'], 'ArrowLeft at the first icon holds and keeps the selection');
    await roveTo('Strikethrough');
    assert.equal((await state()).sel, 'now', 'roving moves no caret and drops no selection');
    await pg.keyboard.press('Enter'); await settle(pg);
    s = await state();
    assert.equal(s.text, 'Buy milk ~~now~~', 'Enter runs the active action, the same wrap the mouse gets');
    assert.equal(s.label, null, 'and leaves the toolbar');

    await pg.evaluate(() => { root.children[0].text = 'Buy milk now';
      const c = document.querySelector('.node-content[data-editing]'); c.innerHTML = editModeHTML(root.children[0]); setCaretByOffset(c, 0); });
    await select();
    await pg.keyboard.press('Alt+F10'); await roveTo('Highlight');
    await pg.keyboard.press(' '); await settle(pg);
    assert.equal((await state()).text, 'Buy milk ==now==', 'Space runs it too');

    await pg.evaluate(() => { root.children[0].text = 'Buy milk now';
      const c = document.querySelector('.node-content[data-editing]'); c.innerHTML = editModeHTML(root.children[0]); setCaretByOffset(c, 0); });
    await select();
    await pg.keyboard.press('Alt+F10'); await pg.keyboard.press('Escape'); await settle(pg);
    s = await state();
    assert.deepEqual([s.inPoint, s.label, s.painted, s.sel, s.text], [true, null, [], 'now', 'Buy milk now'],
      'Escape backs out of the toolbar only: still editing, selection kept, nothing applied');
    assert.deepEqual(pageErrors, []);
  } finally { await pg.close(); }
});

browserModules.register('table-view', registerTableViewTests, { skip, fresh, blankWithCaret, settle, pageErrors: () => pageErrors });

// ── doc-swap data safety: three ways a browser-only document was destroyed by a swap ──────────
// A default-mode document lives only in this browser (AUTOSAVE_KEY + the OPFS copy), so every path
// that replaces it, or writes over its slot, is the only thing standing between the user and loss.
// Driven, because each one is an ordering of storage writes that no source pin can watch happen.

// A condition wait that survives the app's CSP. playwright's waitForFunction evaluates its predicate
// inside the page on the version CI pins, and the app ships no 'unsafe-eval', so it throws EvalError
// there while passing on a newer local install. page.evaluate goes through the protocol instead.
async function waitFn(pg, fn, arg = null, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await pg.evaluate(fn, arg)) return;
    if (Date.now() > end) throw new Error(`waitFn: not true after ${timeout} ms: ${String(fn).slice(0, 160)}`);
    await pg.waitForTimeout(50);
  }
}

// Boot the app in `ctx` and wait on state, not the clock: the OPFS reconcile has run (autosave is
// live) and the first-run chooser, when it opened, is dismissed through its own exit.
async function resumeOnlyDraft(pg) {
  await waitFn(pg, () => _opfsReconciled);
  if (!await pg.evaluate(() => USE_DOCUMENT_REVISIONS)) return;
  await pg.locator('.browser-copy summary').first().click({ timeout: 5000 });
  await pg.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 5000 });
  await waitFn(pg, () => !_welcomeOpen);
}

async function bootIn(ctx, url = APP, init = null) {
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
  if (init) await pg.addInitScript(init);
  await pg.goto(url);
  await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled === true);
  await pg.evaluate(() => { if (_welcomeOpen) dismissWelcome(); });
  pg.__errs = errs;
  return pg;
}
const slotHas = (pg, text) => waitFn(pg, async t => {
  if (!USE_DOCUMENT_REVISIONS) return (localStorage.getItem('pointliner_autosave') || '').includes(t);
  return (await readBrowserCopies()).candidates.some(c => c.docId === root.docId &&
    c.sources.some(s => s.kind === 'live') && c.raw.includes(t));
}, text);
// A document typed in default mode, and its autosave landed.
async function seedBrowserDoc(pg, text) {
  await pg.evaluate(t => { root.children = [mkNode(t)]; buildIndex(root, null); markDirty(); render(); }, text);
  await slotHas(pg, text);
}
browserModules.register('document-swap', registerDocumentSwapTests, { skip, bootIn, APP, seedBrowserDoc, waitFn, slotHas, newTestContext });

// #1893: a link's ?append= text waits on a confirm; answer it the way a person does, by its button.
async function answerAppend(pg, label) {
  await waitFn(pg, () => ioBack.classList.contains('on') && ioCard.getAttribute('aria-label') === 'Add this point from a link?');
  await pg.getByRole('button', { name: label, exact: true }).click();
}

test('url-append: ?append= survives the OPFS boot reconcile, is capped, and one Ctrl+Z removes it', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const origin = swOrigin();
  const url = await origin.listen();        // hosted: handleUrlAppend is inert on file://
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const first = await bootIn(ctx, url);
    await seedBrowserDoc(first, 'Mine');
    await waitFn(first, () => autosaveTimer === null && !_savePending);
    await first.close();
    // The OPFS copy now matches localStorage, so the reconcile swaps it in: an append made before
    // that swap was erased while the toast still said "Captured".
    const pg = await bootIn(ctx, url + '?append=' + encodeURIComponent('Shared ' + 'x'.repeat(12000)));
    await answerAppend(pg, 'Add point');
    await waitFn(pg, () => root.children.length === 2);
    const got = await pg.evaluate(() => ({ len: root.children[1].text.length, head: root.children[1].text.slice(0, 7),
      hint: document.getElementById('flash-hint')?.textContent || '', search: location.search }));
    assert.deepEqual([got.len, got.head, got.search], [10000, 'Shared ', ''], 'one capped point lands and the param is stripped');
    assert.match(got.hint, /^✓ Captured to top level \(first 10,000 characters\): Shared x+\. (Ctrl|⌘)\+Z to undo$/);
    await slotHas(pg, 'Shared xxx');
    await pg.evaluate(() => document.activeElement?.blur?.());
    await pg.keyboard.press('Control+z');
    assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), ['Mine'], 'one undo removes the captured point');
    assert.deepEqual(pg.__errs, []);
  } finally { await ctx.close(); await origin.close(); }
});

test('url-append: a capture on a first-run install closes the Welcome chooser and survives a reload (#1791)', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const origin = swOrigin();
  const url = await origin.listen();
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const CAP = 'Shared page: shared body';
  try {
    // Raw boot, NOT bootIn: bootIn dismisses the chooser itself, which is how this loss stayed hidden.
    const pg = await ctx.newPage();
    const errs = []; pg.on('pageerror', e => errs.push(String(e).split('\n')[0]));
    await pg.goto(url + '?title=Shared%20page&append=shared%20body');
    await answerAppend(pg, 'Add point');
    await waitFn(pg, t => root.children.some(n => n.text === t), CAP);
    assert.equal(await pg.evaluate(() => _welcomeOpen), false, 'the capture ends the first-run chooser, as a pick does');
    await slotHas(pg, CAP);
    await pg.reload();
    await waitFn(pg, () => typeof _opfsReconciled !== 'undefined' && _opfsReconciled === true);
    await resumeOnlyDraft(pg);
    assert.deepEqual(await pg.evaluate(t => [_welcomeOpen, root.children.some(n => n.text === t)], CAP), [false, true],
      'after a reload the captured point is still there and the Welcome chooser does not come back');
    assert.deepEqual(errs, []);
  } finally { await ctx.close(); await origin.close(); }
});

test('url-append: a link cannot write without the user, and Discard leaves the document untouched (#1893)', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const origin = swOrigin();
  const url = await origin.listen();
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const first = await bootIn(ctx, url);
    await seedBrowserDoc(first, 'Mine');
    await first.close();
    const pg = await bootIn(ctx, url + '?append=' + encodeURIComponent('Planted by a website'));
    await waitFn(pg, () => ioBack.classList.contains('on'));
    const shown = await pg.evaluate(() => ({ kids: root.children.map(n => n.text), msg: ioCard.querySelector('p')?.textContent || '',
      focus: document.activeElement?.textContent, search: location.search }));
    assert.deepEqual(shown.kids, ['Mine'], 'nothing is written while the question is open');
    assert.match(shown.msg, /"Planted by a website"/, 'the dialog shows the exact text the link would add');
    assert.equal(shown.focus, 'Discard', 'focus starts on Discard, so a stray Enter adds nothing');
    assert.equal(shown.search, '', 'the param is already gone, so a reload never asks again');
    await pg.keyboard.press('Enter');
    await waitFn(pg, () => !ioBack.classList.contains('on'));
    const after = await pg.evaluate(() => ({ kids: root.children.map(n => n.text), hint: document.getElementById('flash-hint')?.textContent || '' }));
    assert.deepEqual(after, { kids: ['Mine'], hint: 'Discarded. Nothing was added to your document.' });
    assert.deepEqual(pg.__errs, []);
  } finally { await ctx.close(); await origin.close(); }
});

test('Welcome expense: typing the published example changes both amounts and one undo restores them', { skip: skip() }, async () => {
  for (const touch of [false, true]) {
    const pg = await browser.newPage(touch ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {});
    await pg.goto(APP);
    await pg.click('[aria-label="Open the Welcome tour as a live example"]');
    await settle(pg);
    const line = text => pg.locator('#outline .node-content', { hasText: text });
    const totals = () => line('The plan').locator('.math-result').allTextContents();
    const example = await line('Add your own expense').locator('code').allTextContents();
    assert.deepEqual(example, ['Taxi {prop cost: 20}'], 'the tutorial shows literal input, not an already promoted property');
    assert.deepEqual(await totals(), ['390', '10']);
    await line('Food, plus one dinner').click();
    await pg.keyboard.press('End');
    await pg.keyboard.press('Enter');
    await settle(pg);
    await pg.keyboard.type(example[0]);
    if (touch) await pg.tap('#eb-done');
    else await pg.keyboard.press('Escape');
    await settle(pg);
    assert.deepEqual(await totals(), ['410', '-10']);
    await pg.keyboard.press('Control+z');
    await settle(pg);
    assert.deepEqual(await totals(), ['390', '10']);
    await pg.close();
  }
});

test('Welcome dismissal waives the blank invitation for this session, not examples or warnings', { skip: skip() }, async () => {
  for (const exit of ['Escape', 'Close', 'backdrop']) {
    const pg = await browser.newPage();
    await pg.goto(APP);
    await waitFn(pg, () => _opfsReconciled && _welcomeOpen && ioCard.contains(document.activeElement));
    await settle(pg);
    if (exit === 'Escape') await pg.keyboard.press('Escape');
    else if (exit === 'Close') await pg.click('#io-card .io-foot .io-btn');
    else await pg.click('#io-back', { position: { x: 2, y: 2 } });
    await settle(pg);
    assert.deepEqual(await pg.evaluate(() => [
      _welcomeOpen, docIsBlank(root), storageWarn.classList.contains('on'), document.activeElement.matches('.node-content'),
    ]), [false, true, false, true], exit);
    await pg.click('#logo-btn');
    await pg.click('#btn-starters');
    await pg.waitForSelector('#io-card .tpl-pick');
    await pg.keyboard.press('Escape');
    await settle(pg);
    await pg.evaluate(() => render());
    assert.equal(await pg.locator('#storage-warn').isVisible(), false, 'a repaint must not ask again');
    if (exit === 'Escape') {
      await pg.evaluate(() => { showStorageWarn('hard', 'Save a copy'); render(); });
      assert.equal(await pg.locator('#storage-warn.on #storage-warn-msg').innerText(), 'Save a copy');
      await pg.reload();
      await waitFn(pg, () => _opfsReconciled);
      assert.equal(await pg.evaluate(() => _blankInviteDismissed), false, 'a fresh page starts a fresh session');
    }
    await pg.close();
  }
});

test('Explicit blank choices waive the invite but keep examples available', { skip: skip() }, async () => {
  for (const tour of [false, true]) {
    const ctx = await browser.newContext();
    try {
      const pg = await ctx.newPage();
      await pg.goto(APP);
      await waitFn(pg, () => _welcomeOpen, null, 10000);
      if (tour) {
        await pg.click('[aria-label="Open the Welcome tour as a live example"]');
        await pg.click('#storage-warn-save');
      } else await pg.click('[aria-label="Start with a blank document"]');
      await settle(pg);
      assert.deepEqual(await pg.evaluate(() => {
        render();
        return [docIsBlank(root), _showingExamples, _warnAction === 'blankexamples'];
      }), [true, false, false], tour ? 'tour' : 'welcome');
      await pg.evaluate(() => openStarterGallery());
      assert.ok(await pg.locator('#io-card .tpl-pick').count() > 0);
      await pg.evaluate(() => {
        closeIo(); autosaveDisabled = true; opfsOk = false;
        openStarterGallery({ welcome: true });
      });
      assert.match(await pg.innerText('#io-card .io-lede'), /Browser saving is unavailable/);
    } finally { await ctx.close(); }
  }
});

// #1874: the two structural doors (blank, tour) sat below every template group, past the bottom of
// the card on common laptop screens. Measured where they land, unscrolled, at three real sizes.
test('#1874 the Welcome card shows Start blank and the tour without scrolling', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  for (const [width, height] of [[1366, 768], [1280, 800], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    const pg = await ctx.newPage();
    await pg.goto(APP);
    await waitFn(pg, () => _welcomeOpen && document.getElementById('io-card').contains(document.activeElement), null, 10000);
    const r = await pg.evaluate(() => {
      const card = document.getElementById('io-card').getBoundingClientRect();
      const bottom = Math.min(card.bottom, innerHeight);
      return ['Start with a blank document', 'Open the Welcome tour as a live example'].map(label => {
        const doors = [...document.querySelectorAll('#io-card .tpl-pick')].filter(b => b.getAttribute('aria-label') === label);
        const b = doors.length === 1 && doors[0].getBoundingClientRect();
        return { label, found: doors.length, visible: !!b && b.top >= card.top && b.bottom <= bottom };
      });
    });
    for (const d of r) {
      assert.equal(d.found, 1, `${width}x${height}: exactly one "${d.label}" door`);
      assert.ok(d.visible, `${width}x${height}: "${d.label}" is inside the card's visible box without scrolling`);
    }
    await ctx.close();
  }
});

// #1875: picking a starter from the Welcome card left the fresh document's empty point above it,
//     opened the title as raw `# ` source, and toasted it as a demo to delete.
test('#1875 a Welcome starter replaces the empty point and lands on its rendered title', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const ctx = await browser.newContext();
  const pg = await ctx.newPage();
  await pg.goto(APP);
  await waitFn(pg, () => _welcomeOpen && document.getElementById('io-card').contains(document.activeElement), null, 10000);
  assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), [''], 'precondition: a fresh document is one empty point');
  await pg.locator('#io-card .tpl-pick[aria-label="Insert the Weekly meal planner example"]').click();
  await waitFn(pg, () => !_welcomeOpen && root.children.some(n => n.text === '# Weekly meal planner'), null, 10000);
  await settle(pg);
  const r = await pg.evaluate(() => ({
    tops: root.children.map(n => n.text),
    editing: document.querySelectorAll('.node-content[data-editing]').length,
    cursor: document.querySelector('.node.node-cursor')?.dataset.id === root.children[0].id,
    toast: document.getElementById('flash-hint')?.textContent || '',
  }));
  assert.deepEqual(r.tops, ['# Weekly meal planner'], 'the starter is the document, no stray empty point above it');
  assert.equal(r.editing, 0, 'the title shows rendered, not as raw source in edit');
  assert.equal(r.cursor, true, 'the row cursor stands on the title');
  assert.match(r.toast, /"Weekly meal planner" is ready/);
  assert.doesNotMatch(r.toast, /done exploring/);
  await ctx.close();
});

test('web images: protocol-relative, backslash and slashless spellings stay blocked until the opt-in (#1792)', { skip: skip() }, async () => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const origin = swOrigin();
  const url = await origin.listen();        // hosted: here //host and \\host resolve to a web host
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const hits = [];
  await ctx.route(/\.example\//, r => { hits.push(new URL(r.request().url()).host); r.fulfill({ status: 204 }); });
  try {
    // The cross-site door: any link can ?append= a point, so it must not plant a beacon either.
    const pg = await bootIn(ctx, url + '?append=' + encodeURIComponent('hello ![a](//pr-rel.example/a.png)'));
    await answerAppend(pg, 'Add point');
    await waitFn(pg, () => root.children.some(n => n.text.startsWith('hello ')));
    await pg.evaluate(() => {
      root.children.push(mkNode('![b](\\\\bs.example/b.png)'), mkNode('![c](https:noslash.example/c.png)'), mkNode('![d](/\\mix.example/d.png)'));
      buildIndex(root, null); markDirty(); render(); document.activeElement?.blur?.();
    });
    const off = await pg.evaluate(() => ({ allowed: !!root.allowWebImages, imgs: document.querySelectorAll('#outline img.md-img').length,
      blocked: [...document.querySelectorAll('#outline .web-img-blocked')].map(e => urlHost(e.dataset.webimg)).sort() }));
    assert.deepEqual(off, { allowed: false, imgs: 0, blocked: ['bs.example', 'mix.example', 'noslash.example', 'pr-rel.example'] },
      'every spelling renders the consent placeholder naming its real host, never an <img>');
    await settle(pg);
    assert.deepEqual(hits, [], 'and nothing reached the network while the document is private');
    // Control, once the document opts in: the browser resolves every spelling to a web host (so each was
    // remote), and a request does go out, so the empty list above is not a dead listener. Only the https
    // one is fetched here: this test server is http, so //host resolves to http:, which the CSP refuses.
    await pg.evaluate(() => { root.allowWebImages = true; markDirty(); render(); });
    await waitFn(pg, () => document.querySelectorAll('#outline img.md-img').length === 4);
    assert.deepEqual(await pg.evaluate(() => [...document.querySelectorAll('#outline img.md-img')].map(i => new URL(i.src).host).sort()),
      ['bs.example', 'mix.example', 'noslash.example', 'pr-rel.example']);
    for (let i = 0; i < 100 && !hits.includes('noslash.example'); i++) await pg.waitForTimeout(50);
    assert.ok(hits.includes('noslash.example'), 'the opted-in https image is requested');
    assert.deepEqual(pg.__errs, []);
  } finally { await ctx.close(); await origin.close(); }
});

browserModules.register('storage-failures', registerStorageFailuresTests, { skip, bootIn, APP, seedBrowserDoc, slotHas, waitFn, swOrigin, fresh, newTestContext, getPageErrors });
browserModules.register('journal-files', registerJournalFilesTests, { skip, fresh, swOrigin, bootIn, newTestContext, waitFn });

test('opening a point: its line becomes the title, and stays still when it should', { skip: skip() }, async () => {
  const pg = await fresh();
  // Opens the point `pick` names, holds the motion at its first frame, and reports where the title starts.
  const open = pick => pg.evaluate(async pick => {
    root.children = Array.from({ length: 60 }, (_, i) => mkNode('Point ' + i));
    root.children[2].children = [mkNode('Inside')];
    buildIndex(root); markDirty(); zoomTo(null); window.scrollTo(0, 0);
    await new Promise(requestAnimationFrame);
    const rows = [...document.querySelectorAll('#outline .node-content')];
    const row = pick === 'below' ? rows.find(r => r.getBoundingClientRect().top > innerHeight + 5) : rows[2];
    if (!row) return null;
    const mark = el => { const t = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 1); const b = r.getBoundingClientRect(); return [b.left, b.top, b.height]; };
    const line = mark(row);
    zoomInto(row.dataset.id);
    const te = document.querySelector('.zoom-title'), runs = te.getAnimations();
    runs.forEach(a => { a.pause(); a.currentTime = 0; });
    const off = mark(te).map((v, i) => Math.abs(v - line[i]));
    const focus = document.activeElement.textContent;
    runs.forEach(a => a.finish());
    return { moves: runs.length, off: Math.max(...off), focus, rest: getComputedStyle(te).transform };
  }, pick);
  const seen = await open('shown');
  assert.equal(seen.moves, 1);
  assert.ok(seen.off < 1, `the title starts on its line, ${seen.off}px off`);
  assert.equal(seen.focus, 'Inside', 'focus is already in the opened point');
  assert.equal(seen.rest, 'none', 'and the title ends in its own place');
  assert.equal((await open('below'))?.moves, 0, 'a line below the window has nowhere to come from');
  await pg.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal((await open('shown')).moves, 0, 'reduced motion: none at all');
  await pg.emulateMedia({ reducedMotion: null });
});

test('returning to an ancestor: the title lands on its own line without moving the editor', { skip: skip() }, async () => {
  const pg = await fresh();
  const back = mode => pg.evaluate(async mode => {
    const parent = mkNode('Parent'), point = mkNode('Point'), child = mkNode('Inside');
    root.children = [mkNode('Before'), parent];
    parent.children = [mkNode('Sibling'), point]; point.children = [child];
    parent.collapsed = mode === 'hidden';
    if (mode === 'below') root.children.unshift(...Array.from({ length: 60 }, () => mkNode('Above')));
    buildIndex(root); markDirty(); zoomTo(point.id); focusNode(child.id);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const title = firstCharRect(document.querySelector('.zoom-title'));
    if (mode === 'escape') document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else document.querySelector('#breadcrumb-row .crumb').click();
    if (mode === 'interrupt') zoomTo(point.id);
    await new Promise(requestAnimationFrame);
    const copy = document.querySelector('.zoom-return');
    if (!copy) return null;
    const row = document.querySelector(`.node-content[data-id="${point.id}"]`);
    const [motion] = copy.getAnimations();
    const offset = (time, dest) => {
      motion.pause(); motion.currentTime = time;
      const rect = firstCharRect(copy);
      return Math.max(...['left', 'top', 'height'].map(k => Math.abs(rect[k] - dest[k])));
    };
    const start = offset(0, title), end = offset(motion.effect.getTiming().duration, firstCharRect(row));
    const focus = document.activeElement.dataset.id === child.id;
    motion.finish();
    return { start, end, focus, inert: copy.inert, correctRoot: zoomRoot.id === (mode === 'escape' ? parent.id : null) };
  }, mode);
  for (const mode of ['escape', 'home']) {
    const result = await back(mode);
    assert.ok(result?.correctRoot && result.inert, mode);
    assert.ok(result.start < 1 && result.end < 1, JSON.stringify(result));
    if (mode === 'escape') assert.ok(result.focus);
    await pg.waitForSelector('.zoom-return,.zoom-landing', { state: 'detached', timeout: 2000 });
  }
  await pg.setViewportSize({ width: 390, height: 844 });
  await settle(pg);
  const narrow = await back('home');
  assert.ok(narrow && narrow.start < 1 && narrow.end < 1, JSON.stringify(narrow));
  assert.equal(await back('below'), null);
  assert.equal(await back('hidden'), null);
  assert.equal(await back('interrupt'), null);
  await pg.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await back('home'), null);
});

test('browser copy export reopens offline without borrowing the active document or losing sidecars', { skip: skip() }, async () => {
  const pg = await fresh();
  const raw = await pg.evaluate(() => {
    const doc = mkRoot(), item = mkNode('Hidden [[math:m]] [^ref]');
    doc.docId = 'slot'; doc.text = 'Older'; doc.footnotes = [{ id: 'ref', text: 'Footnote' }];
    doc.savedSearches = ['#recovery']; doc.seed = 42;
    item.id = 'old'; item.noexport = true; item.note = 'Keep me';
    item.math = [{ key: 'm', expr: '2+3', result: '5' }];
    item.props = [{ key: 'cost', val: '5' }]; doc.children = [item];
    return JSON.stringify({ root: doc, fileName: 'private.opml', standaloneKey: 'handle', replacedDocId: 'original' });
  });
  await pg.keyboard.type('Unsaved active text');
  const download = async (text, backup = false) => {
    const [file, result] = await Promise.all([pg.waitForEvent('download'),
      pg.evaluate(([text, backup]) => {
        const doc = root, editor = document.activeElement, slot = localStorage.getItem(AUTOSAVE_KEY);
        const name = backup ? exportBrowserBackup(text) : exportBrowserCopy(text);
        return { name, unchanged: doc === root && editor === document.activeElement && slot === localStorage.getItem(AUTOSAVE_KEY) };
      }, [text, backup])]);
    assert.ok(result.unchanged);
    assert.equal(file.suggestedFilename(), result.name);
    return { name: result.name, text: readFileSync(await file.path(), 'utf8') };
  };
  const copy = await download(raw);
  assert.match(copy.name, /[.]opml$/);
  assert.ok(await pg.evaluate(() => document.activeElement.innerText.includes('Unsaved active text')));
  assert.doesNotMatch(copy.text, /Unsaved active text|private[.]opml|handle/);
  const other = await browser.newPage({ offline: true });
  await other.goto(APP); await dismissWelcomeByKey(other);
  const reopened = await other.evaluate(xml => {
    adoptDoc(fromOpml(xml));
    const n = root.children[0];
    return [root.docId, root.text, root.footnotes, root.savedSearches, root.seed, n.id, n.noexport, n.text, n.note, n.math, n.props];
  }, copy.text);
  const { root: doc } = JSON.parse(raw), [item] = doc.children;
  assert.ok(reopened[0] && !['slot', 'original'].includes(reopened[0]));
  assert.deepEqual(reopened.slice(1), [doc.text, doc.footnotes, doc.savedSearches, doc.seed, item.id, item.noexport, item.text, item.note, item.math, item.props]);
  const live = await pg.evaluate(() => recoveryPayload(root, 'live'));
  const activeCopy = await download(live);
  assert.match(activeCopy.name, /[.]opml$/);
  assert.match(activeCopy.text, /Unsaved active text/);
  const legacy = JSON.parse(raw);
  legacy.root.children[0].footnotes.push({ id: 'legacy', text: 'Not yet migrated' });
  for (const source of [raw, '{broken', JSON.stringify(legacy), raw.replace('Hidden', 'Hidden\\u0001'), raw.replace('"noexport"', '"future":[1],"noexport"')]) {
    const backup = await download(source, source === raw);
    assert.match(backup.name, /[.]json$/);
    assert.equal(backup.text, source);
  }
  assert.deepEqual(pageErrors, []);
});

test('standalone distribution: index.html alone computes and reloads offline', { skip: skip() }, async t => {
  if (!browser) assert.fail(launchErr || 'no browser was launched');
  const dir = mkdtempSync(join(tmpdir(), 'pl-standalone-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'index.html');
  writeFileSync(file, readFileSync(new URL('../index.html', import.meta.url)));
  const pg = await browser.newPage({ offline: true });
  const errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(pathToFileURL(file).href);
  await dismissWelcomeByKey(pg);
  await waitFn(pg, () => document.activeElement.matches('.node-content'));
  await pg.keyboard.type('Offline test {= 2 * 19}', { delay: 5 });
  await pg.keyboard.press('Escape');
  const result = pg.locator('#outline').getByText('38', { exact: true });
  await result.waitFor({ timeout: 10000 });
  await slotHas(pg, 'Offline test');
  await pg.reload();
  await resumeOnlyDraft(pg);
  await result.waitFor({ timeout: 10000 });
  assert.match(await pg.innerText('#outline'), /Offline test/);
  assert.deepEqual(errors, []);
});

// The three docked strips on a phone, measured by hit-testing: a box says nothing about who takes the
// tap. An overlay can fall short of the finger, or reach over the field beside it.
const STRIP_DAY = 20726;   // Wednesday, September 30, 2026: the longest Gregorian label
const seedStrips = pg => pg.evaluate(day => {
  const long = 'A destination with a name far too long for any phone toolbar to show';
  document.activeElement?.blur();
  root.children = [mkNode(long), mkNode(long + ' again'), mkNode('Chronicle')];
  root.gamelog = { targetId: root.children[2].id, cursor: day };
  buildIndex(root, null);
  setInboxSlot(1, root.children[0].id); setInboxSlot(2, root.children[1].id);
  captureDue = day;
  markDirty(); render();
}, STRIP_DAY);
const STRIPS = [
  { id: 'capture-strip', open: () => { openCaptureDialog(1); captureManage = true; renderCaptureStrip(); },
    controls: ['.cap-due-chip', '.cap-dest-name-btn', '.cap-dest-jump', '.cap-go', '.cap-chip-pick', '.cap-chip-jump', '.cap-chip-rm', '.cap-add'] },
  { id: 'journal-strip', open: () => openJournalStrip(), controls: ['.cap-chip-pick', '.cap-go'] },
  { id: 'chronicle-strip', open: () => openChronicleStrip(), controls: ['.cap-cursor-nudge', '.cap-cursor-date', '.cap-go'] },
];
const closeStrips = pg => pg.evaluate(() => { closeCapture(); closeJournalStrip(); closeChronicleStrip(); });
// Every match of `sel`, with the pixels it owns down and across its middle.
const stripTargets = (pg, sel) => pg.evaluate(sel => [...document.querySelectorAll(sel)].map(e => {
  const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const own = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && e.contains(t); };
  let h = 0, w = 0;
  for (let y = Math.floor(r.top) - 12; y <= r.bottom + 12; y++) if (own(cx, y + 0.5)) h++;
  for (let x = Math.floor(r.left) - 12; x <= r.right + 12; x++) if (own(x + 0.5, cy)) w++;
  return { name: e.getAttribute('aria-label') || e.textContent, h, w, left: r.left, right: r.right, top: r.top, bottom: r.bottom, cx };
}), sel);

test('phone strips: every control owns a finger-sized target and the field keeps its own edges', { skip: skip() }, async () => {
  const pg = await touchPage();
  for (const width of [320, 390]) {
    await pg.setViewportSize({ width, height: 640 });
    for (const { id, open, controls } of STRIPS) {
      await seedStrips(pg); await pg.evaluate(open); await settle(pg);
      for (const sel of controls) {
        const found = await stripTargets(pg, `#${id} ${sel}`);
        assert.ok(found.length > 0, `precondition: ${id} shows ${sel}`);
        for (const t of found) assert.ok(t.h >= 42 && t.w >= 36, `${width}px ${id} "${t.name}" owns ${t.w}x${t.h}px`);
      }
      const lost = await pg.evaluate(id => {
        const input = document.querySelector(`#${id} .cap-input`), r = input.getBoundingClientRect(), out = [];
        for (const x of [r.left + 8, r.left + r.width / 2, r.right - 8]) for (const y of [r.top + 1.5, r.bottom - 1.5]) {
          const t = document.elementFromPoint(x, y);
          if (t !== input) out.push([Math.round(x), Math.round(y), t?.className]);
        }
        return out;
      }, id);
      assert.deepEqual(lost, [], `${width}px ${id}: a tap on the field's edge lands in the field`);
      await closeStrips(pg);
    }
  }
  assert.deepEqual(pageErrors, []);
});

test('phone strips: a long destination or date leaves the field and the action on screen', { skip: skip() }, async () => {
  const pg = await touchPage();
  for (const width of [320, 390]) {
    await pg.setViewportSize({ width, height: 640 });
    for (const { id, open } of STRIPS) {
      await seedStrips(pg); await pg.evaluate(open); await settle(pg);
      const r = await pg.evaluate(id => {
        const el = document.getElementById(id);
        const box = e => { const { left, right, top, bottom, width } = e.getBoundingClientRect(); return { left, right, top, bottom, width }; };
        const date = el.querySelector('.cap-cursor-date'), words = document.createRange();
        if (date) words.selectNodeContents(date);
        return { page: document.documentElement.scrollWidth,
          input: box(el.querySelector('.cap-input')), go: box(el.querySelector('.cap-go')),
          beside: box(el.querySelector('.cap-row > :is(.cap-dest-btn, .cap-cursor, .cap-chip)')),
          date: date && { text: date.textContent, box: box(date), words: box(words) },
          out: [...el.querySelectorAll('button, textarea')].filter(b => { const q = box(b); return q.left < 0 || q.right > innerWidth || q.bottom > innerHeight; }).map(b => b.className) };
      }, id);
      const at = `${width}px ${id}: `;
      assert.ok(r.page <= width, at + `the page is ${r.page}px wide`);
      assert.deepEqual(r.out, [], at + 'every control is on screen');
      assert.ok(r.input.width >= width - 40, at + `the field has the full row (${r.input.width}px)`);
      assert.ok(r.go.width >= 71 && Math.abs(r.go.top - r.beside.top) < 1 && r.go.left >= r.beside.right,
        at + 'the action sits beside the destination: ' + JSON.stringify(r));
      if (id !== 'chronicle-strip') { await closeStrips(pg); continue; }
      assert.equal(r.date.text, 'Wednesday, September 30, 2026', 'precondition: the longest label');
      const { box, words } = r.date;
      assert.ok(words.left >= box.left && words.right <= box.right && words.top >= box.top && words.bottom <= box.bottom,
        at + 'the whole date is readable: ' + JSON.stringify(r.date));
      await closeStrips(pg);
    }
  }
  assert.deepEqual(pageErrors, []);
});

test('phone strips: quick Capture focuses during the opening tap', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.setViewportSize({ width: 390, height: 844 });
  await seedStrips(pg); await settle(pg);
  // A later animation frame can focus the field without opening the iOS keyboard.
  await pg.evaluate(() => {
    const button = document.getElementById('qb-capture');
    button.addEventListener('click', e => {
      button.dataset.tapFocus = e.isTrusted ? document.activeElement.id : 'untrusted';
    }, { once: true });
  });
  await pg.locator('#qb-capture').tap();
  assert.equal(await pg.locator('#qb-capture').getAttribute('data-tap-focus'), 'cap-input');
  assert.deepEqual(pageErrors, []);
});

test('phone strips: a multiline Capture from an edit returns the caret and undoes in one tap', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.setViewportSize({ width: 320, height: 640 });
  await seedStrips(pg); await settle(pg);
  await pg.locator('#outline .node-content').nth(2).tap();
  await waitFn(pg, () => document.activeElement.matches('.node-content[data-editing]'));
  await pg.keyboard.insertText('draft');
  const edit = () => pg.evaluate(() => {
    const el = document.activeElement;
    return el.matches('.node-content[data-editing]') && [el.dataset.id, editableText(el), getCaretOffset(el)];
  });
  // A focus-at-end fallback must not pass for a restored mid-text caret.
  await pg.keyboard.press('ArrowLeft');
  await pg.keyboard.press('ArrowLeft');
  const before = await edit();
  assert.ok(before && before[1].includes('draft'), 'the interrupted point has an edit to keep');
  assert.ok(before[2] > 0 && before[2] < before[1].length, 'start inside the interrupted text');
  // On touch Capture folds first. Exercise its actual open and close doors, not the strip helpers.
  const toggle = async () => {
    await pg.locator('#btn-more').tap();
    await pg.locator('#mt-colpanel .mt-col-item', { hasText: 'Capture' }).tap();
    await settle(pg);
  };
  await toggle();
  await waitFn(pg, () => document.activeElement.id === 'cap-input');
  const outline = () => pg.evaluate(() => ({
    history: undoStack.length, points: root.children.map(n => n.text),
    inbox: root.children[0].children.map(n => n.text),
  }));
  const prior = await outline();
  assert.equal(prior.points[2], before[1]);
  const note = 'First line\nSecond line';
  await pg.keyboard.insertText(note);
  await pg.locator('#capture-strip .cap-go').tap(); await settle(pg);
  assert.deepEqual(await outline(), { ...prior, history: prior.history + 1, inbox: [note] });
  assert.deepEqual(await pg.evaluate(() => [document.activeElement.id, captureDraft]), ['cap-input', '']);
  await toggle();
  await waitFn(pg, () => !captureOpen && document.activeElement.matches('.node-content[data-editing]'));
  assert.deepEqual(await edit(), before, 'the interrupted edit and its caret survive the capture redraw');
  await pg.locator('#eb-undo').tap(); await settle(pg);
  assert.deepEqual(await outline(), prior, 'touch undo removes the capture, not the interrupted edit');
  assert.deepEqual(pageErrors, []);
});

test('phone strips: edge taps move the date, clear the due date and close the inboxes', { skip: skip() }, async () => {
  const pg = await touchPage();
  await pg.setViewportSize({ width: 320, height: 640 });
  const open = async id => { await seedStrips(pg); await pg.evaluate(STRIPS.find(s => s.id === id).open); await settle(pg); };
  const target = async sel => (await stripTargets(pg, sel))[0];
  const day = () => pg.evaluate(() => root.gamelog.cursor);
  await open('chronicle-strip');
  const next = await target('#chronicle-strip [aria-label="Next day"]');
  for (let i = 1; i <= 5; i++) {   // the same spot each time: the label's width changes, the arrow must not move
    await pg.touchscreen.tap(next.left + 2, next.top - 2); await settle(pg);
    assert.equal(await day(), STRIP_DAY + i, `tap ${i} above the arrow's box moved one day`);
  }
  const prev = await target('#chronicle-strip [aria-label="Previous day"]');
  await pg.touchscreen.tap(prev.left + 2, prev.bottom + 2); await settle(pg);
  assert.equal(await day(), STRIP_DAY + 4, 'a tap under the other arrow moved back');
  await closeStrips(pg);
  await open('capture-strip');
  const due = await target('#capture-strip .cap-due-chip');
  await pg.touchscreen.tap(due.right - 3, due.bottom + 2); await settle(pg);
  assert.deepEqual(await pg.evaluate(() => [captureDue, document.querySelectorAll('.cap-due-chip').length]), [null, 0], 'a tap on the chip edge removed the due date');
  const dest = await target('#capture-strip .cap-dest-name-btn');
  await pg.touchscreen.tap(dest.cx, dest.top - 2); await settle(pg);
  assert.equal(await pg.evaluate(() => captureManage), false, 'a tap above the destination toggled the inboxes');
  assert.deepEqual(pageErrors, []);
});

test('desktop strips keep their compact single row', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.setViewportSize({ width: 1280, height: 800 });
  for (const { id, open } of STRIPS) {
    await seedStrips(pg); await pg.evaluate(open); await settle(pg);
    const r = await pg.evaluate(id => {
      const row = document.querySelector(`#${id} .cap-row`), box = e => e.getBoundingClientRect();
      const mid = [...row.children].map(e => (box(e).top + box(e).bottom) / 2);
      return { heights: [...row.querySelectorAll('.cap-input, .cap-dest-btn, .cap-due-chip, .cap-chip, .cap-go')].map(e => box(e).height),
        arrows: [...row.querySelectorAll('.cap-cursor-nudge')].map(e => box(e).height),
        gap: getComputedStyle(row).columnGap, spread: Math.max(...mid) - Math.min(...mid) };
    }, id);
    const seen = id + ': ' + JSON.stringify(r);
    assert.ok(r.heights.length >= 2 && r.heights.every(h => Math.abs(h - 22) < 0.5), seen);
    if (id === 'chronicle-strip') {
      const clipped = await pg.locator('#chronicle-strip .cap-cursor-date').evaluate(e => e.scrollWidth - e.clientWidth);
      assert.equal(clipped, 0, 'the full weekday, month, day and year fit on desktop');
    }
    if (id === 'capture-strip') {
      const chip = pg.locator('#capture-strip .cap-chip-pick').first();
      assert.deepEqual(await chip.evaluate(e => {
        const css = getComputedStyle(e);
        return [e.scrollWidth > e.clientWidth, css.display, css.textOverflow, css.overflowX];
      }), [true, 'block', 'ellipsis', 'clip'], 'a long inbox label ends before the jump button');
    }
    assert.equal(r.arrows.length, id === 'chronicle-strip' ? 2 : 0, seen);
    assert.ok(r.arrows.every(h => Math.abs(h - 24) < 0.5) && r.gap === '4px' && r.spread < 1.5, seen);
    await closeStrips(pg);
  }
  assert.deepEqual(pageErrors, []);
});

test('the selection type menu draws no divider under its only row', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    commitActiveEdit(); document.activeElement?.blur();
    root.children = [mkNode('One'), mkNode('Two')]; buildIndex(root, null); markDirty(); render();
    const el = document.querySelector('.node-content'), n = root.children[0];
    const row = () => { const t = bpop.querySelector('.bpop-types'), css = getComputedStyle(t);
      return { shown: t.offsetHeight > 0, last: t === bpop.lastElementChild, line: css.borderBottomWidth, gap: css.marginBottom }; };
    for (const p of root.children) pointSelection.toggle(p.id);
    showSelTypeMenu(el); const selection = row(); hideBpop();
    showBulletPopup(n.id, el, { keyboard: true }); const point = row(); hideBpop();
    return { selection, point };
  });
  assert.deepEqual(r.selection, { shown: true, last: true, line: '0px', gap: '0px' });
  assert.deepEqual(r.point, { shown: true, last: false, line: '1px', gap: '4px' }, 'the point menu keeps its divider');
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('All commands on a phone shows six commands and keeps the detail reachable', { skip: skip() }, async () => {
  const pg = await touchPage();
  try {
    await pg.evaluate(() => launchBuilder());
    await settle(pg);
    const look = () => pg.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const nav = box('.builder-nav'), pane = box('.builder-pane');
      const whole = [...document.querySelectorAll('.builder-item')].filter(e => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= nav.top && r.bottom <= nav.bottom; });
      const hit = document.elementFromPoint(pane.left + pane.width / 2, pane.top + pane.height / 2);
      return { whole: whole.length, detail: Math.round(pane.height), stacked: nav.bottom <= pane.top + 1,
        fits: pane.bottom <= innerHeight, hit: !!hit?.closest('.builder-pane') };
    });
    const r = await look();
    assert.ok(r.whole >= 6, 'whole commands in view: ' + JSON.stringify(r));
    assert.ok(r.detail >= 190 && r.stacked && r.fits && r.hit, 'the detail stays on screen: ' + JSON.stringify(r));
    // the detail follows a tap, and its end can be scrolled to
    await pg.locator('.builder-item').nth(4).tap();
    await settle(pg);
    const end = await pg.locator('.builder-pane').evaluate(e => { e.scrollTop = e.scrollHeight;
      return [e.innerText.trim().length > 0, Math.abs(e.scrollHeight - e.clientHeight - e.scrollTop) <= 1]; });
    assert.deepEqual(end, [true, true]);
    // few results: the list shrinks to them instead of holding a blank block
    await pg.locator('.builder-search').fill('numbered');
    await settle(pg);
    const few = await pg.locator('.builder-nav').evaluate(e => [e.querySelectorAll('.builder-item').length, e.scrollHeight - e.clientHeight, e.getBoundingClientRect().height]);
    assert.ok(few[0] >= 1 && few[0] < 6 && few[1] <= 1 && few[2] < 480, JSON.stringify(few));
    assert.deepEqual(pageErrors, []);
  } finally { await touchCtx.close(); }
});

test('the save status takes the same focus ring as its toolbar neighbours', { skip: skip() }, async () => {
  const pg = await fresh();
  await pg.evaluate(() => { commitActiveEdit(); document.activeElement?.blur(); root.children[0].text = 'A draft'; markDirty(); });
  const ring = async sel => {
    await pg.keyboard.press('Tab');   // a key press, so a scripted focus counts as keyboard focus
    return pg.evaluate(s => { const e = [...document.querySelectorAll(s)].find(e => e.offsetWidth); e.focus();
      const c = getComputedStyle(e); return [document.activeElement === e, e.matches(':focus-visible'), c.outlineStyle, c.outlineWidth, c.outlineOffset, c.outlineColor]; }, sel);
  };
  const chip = await ring('#save-status'), neighbour = await ring('#toolbar-row .tbtn-toggle:enabled');
  assert.deepEqual(chip.slice(0, 5), [true, true, 'solid', '2px', '2px']);
  assert.deepEqual(chip, neighbour);
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

test('Board and Calendar stay readable at 4.5:1 while the base has no column for them', { skip: skip() }, async () => {
  const pg = await fresh();
  const r = await pg.evaluate(() => {
    commitActiveEdit(); document.activeElement?.blur();
    const b = Object.assign(mkNode('| Name | Qty |\n| --- | --- |\n| Rope | 2 |'), { type: 'base' });
    root.children = [b]; buildIndex(root, null); mtRecompute(b); markDirty(); render();
    const still = document.createElement('style'); still.textContent = '*{transition:none!important}'; document.head.appendChild(still);
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = s => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data]; };
    const lum = c => c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const out = [];
    for (const theme of ['light', 'dark']) {
      forcedTheme = theme; applyTheme();
      for (const e of document.querySelectorAll('.mt-view-btn[aria-disabled="true"]')) {
        let bg = null, fade = 1;
        for (let p = e; p; p = p.parentElement) { const c = getComputedStyle(p); fade *= +c.opacity;
          if (!bg && rgba(c.backgroundColor)[3] === 255) bg = rgba(c.backgroundColor); }
        // opacity counts: it is what faded these, and the computed color never shows it
        const ink = rgba(getComputedStyle(e).color).map((v, i) => v * fade + bg[i] * (1 - fade));
        const [x, y] = [lum(ink), lum(bg)].sort((p, q) => q - p);
        out.push({ theme, view: e.dataset.view, ratio: +((x + 0.05) / (y + 0.05)).toFixed(2), edge: getComputedStyle(e).borderTopStyle });
      }
    }
    const open = document.querySelector('.mt-view-btn[data-view="cards"]');
    return { out, open: getComputedStyle(open).borderTopStyle };
  });
  assert.deepEqual(r.out.map(o => o.theme + ' ' + o.view), ['light board', 'light calendar', 'dark board', 'dark calendar']);
  assert.ok(r.out.every(o => o.ratio >= 4.5), JSON.stringify(r.out));
  assert.ok(r.out.every(o => o.edge === 'dashed') && r.open === 'solid', 'the dashed edge, not faintness, says unavailable');
  for (const [view, word] of [['board', /Status/], ['calendar', /Date/]]) {
    await pg.locator('.mt-view-btn[data-view="' + view + '"]').click({ force: true });   // aria-disabled, yet it answers
    assert.match(await pg.evaluate(() => document.getElementById('flash-hint')?.textContent || ''), word, view + ' still explains itself');
  }
  assert.deepEqual(pageErrors, []);
  await pg.close();
});

browserModules.register('dialog-lifecycle', registerDialogLifecycleTests, { skip, fresh, waitFn, seedOverlays, drivers: OVERLAY_DRIVERS });
browserModules.register('builder-routing', registerBuilderRoutingTests, { skip, fresh, settle });
browserModules.register('edit-boundaries', registerEditBoundaryTests, { skip, fresh });
browserModules.register('selection', registerSelectionTests, { skip, fresh, waitFn });
browserModules.register('click-with-points-picked', registerClickWithPointsPickedTests, { skip, fresh, waitFn, slotHas, resumeOnlyDraft });
browserModules.register('file-binding', registerFileBindingTests, { skip, newContext: o => browser.newContext(o), swOrigin, bootIn, waitFn, slotHas, settle });
browserModules.register('document-updates', registerDocumentUpdateTests, { skip, fresh, resumeOnlyDraft, newContext: o => browser.newContext(o), app: APP, waitFn, settle, slotHas, swOrigin, bootIn });
browserModules.finish();
