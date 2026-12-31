// node tools/ios-keyboard/run.mjs — disposable, existing Mac simulator runtime only.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { project } from './project.mjs';

async function probe() {
  const send = async data => {
    const response = await fetch('/report' + location.search, {
      method: 'POST', body: JSON.stringify(data)
    });
    if (!response.ok) throw Error('Report rejected');
  };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    await bootReconciled;
    const doc = mkRoot();
    doc.children = [mkNode('First point'), mkNode(Array.from({ length: 65 },
      (_, i) => 'Line ' + (i + 1) + ' edit here').join('\n'))];
    adoptDoc(doc);
    const rows = () => [...document.querySelectorAll('#outline .node-content')];
    document.addEventListener('visibilitychange', () => {
      void send({ trace: 'visibility', hidden: document.hidden });
    });
    const vv = visualViewport;
    // Convert the visible document origin to the client coordinate system
    // used by both pointer events and DOMRects, even during Safari panning.
    const clientTop = () => vv.pageTop + document.documentElement.getBoundingClientRect().top;
    const box = el => {
      const { top, bottom, height } = el.getBoundingClientRect();
      return { top, bottom, height };
    };
    const toolbar = document.getElementById('toolbar');
    const bar = document.getElementById('edit-bar');
    async function calibrate(name, preserveFocus) {
      // Safari's accessibility frames can span chrome and page alike. Measure
      // the content origin with a neutral tap, keeping the current editor active.
      const shield = document.createElement('div');
      shield.style.cssText = 'position:fixed;inset:0;z-index:2147483647;touch-action:none;pointer-events:auto';
      const activeBefore = document.activeElement;
      const calibration = await new Promise(resolve => {
        let sample;
        const block = e => { e.preventDefault(); e.stopImmediatePropagation(); };
        shield.addEventListener('touchstart', block, { passive: false });
        shield.addEventListener('click', block);
        shield.addEventListener('pointerdown', e => {
          block(e);
          if (e.isTrusted && e.pointerType === 'touch')
            sample = { id: e.pointerId, clientX: e.clientX, clientY: e.clientY,
              left: vv.offsetLeft, top: clientTop(), width: vv.width, height: vv.height };
        });
        shield.addEventListener('pointerup', e => {
          block(e);
          if (e.isTrusted && sample?.id === e.pointerId) resolve(sample);
        });
        document.body.append(shield);
        void send({ trace: 'calibrate-' + name, width: vv.width, height: vv.height, hidden: document.hidden });
      });
      await delay(250);
      shield.remove();
      await send({ trace: 'sample', name, calibration });
      if ((preserveFocus && document.activeElement !== activeBefore) || vv.width !== calibration.width ||
          vv.height !== calibration.height) throw Error('Calibration changed focus or viewport: ' + name);
      return calibration;
    }
    for (const [index, name, letter] of [[0, 'first', 'a'], [1, 'tall', 'x']]) {
      await delay(500);
      const row = rows()[index];
      const line = parseFloat(getComputedStyle(row).lineHeight);
      if (!(line > 0)) throw Error('Missing line height');
      const y = () => box(row).top + line * (index ? 49.5 : 0.5);
      if (index) {
        // Stage the deep tap only. Never scroll or set selection after the tap.
        window.scrollBy(0, y() - (box(bar).top - 1.5 * line));
        await delay(600);
      }
      const calibration = await calibrate(name, index !== 0);
      const x = row.getBoundingClientRect().left + 55;
      if (document.elementFromPoint(x, y())?.closest('.node-content') !== row)
        throw Error('Obstructed tap: ' + name);
      await new Promise(resolve => {
        let touched = false;
        function touch(e) {
          touched = e.isTrusted && e.pointerType === 'touch' &&
            e.target.closest('.node-content') === rows()[index];
          void send({ trace: 'touch', name, touched, x: e.clientX, y: e.clientY });
        }
        function edit(e) {
          void send({ trace: 'edit', touched, trusted: e.isTrusted, type: e.inputType, match: e.data?.toLowerCase() === letter, row: e.target === rows()[index] });
          if (!touched || !e.isTrusted || e.inputType !== 'insertText' ||
              e.data?.toLowerCase() !== letter || e.target !== rows()[index] ||
              e.target !== document.activeElement) return;
          document.removeEventListener('pointerup', touch, true);
          document.removeEventListener('input', edit, true);
          resolve();
        }
        document.addEventListener('pointerup', touch, true);
        document.addEventListener('input', edit, true);
        // Deliver visual-viewport coordinates, not document or screen coordinates.
        void send({ trace: name, x: x - vv.offsetLeft, y: y() - clientTop(),
          sampleX: calibration.clientX - calibration.left, sampleY: calibration.clientY - calibration.top,
          width: vv.width, height: vv.height, scrollY, offset: vv.offsetTop, pageTop: vv.pageTop, clientTop: clientTop(),
          bar: box(bar), hidden: document.hidden });
      });
      function measure(index, name, letter) {
        const active = rows()[index], sel = getSelection();
        if (document.hidden || active !== document.activeElement || !sel.rangeCount ||
            !sel.isCollapsed || !active.contains(sel.focusNode) ||
            !bar.classList.contains('on') || !box(bar).height || !box(toolbar).height)
          throw Error('Missing active selection or bars: ' + name);
        const range = sel.getRangeAt(0);
        const caret = [...range.getClientRects()].find(r => r.height) || range.getBoundingClientRect();
        const point = box(active);
        if (!caret.height || caret.height > line * 2 || (index === 1 &&
            (point.height <= innerHeight || caret.top - point.top < 35 * line)))
          throw Error('Missing caret or deep tall-point edit: ' + name);
        const top = clientTop(), bottom = top + vv.height;
        return { name, letter, point, caret: { top: caret.top, bottom: caret.bottom },
          viewport: { top, bottom, width: vv.width, offset: vv.offsetTop, pageTop: vv.pageTop, scrollY }, toolbar: box(toolbar), editBar: box(bar),
          gaps: { viewportTop: caret.top - top, viewportBottom: bottom - caret.bottom,
            toolbar: caret.top - box(toolbar).bottom, editBar: box(bar).top - caret.bottom } };
      }
      async function settled(i, phase, key) {
        await delay(850);
        const before = measure(i, phase, key);
        await delay(300);
        const after = measure(i, phase, key);
        if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('Unsettled ' + phase);
        await send(after);
      }
      await settled(index, name, letter);
      if (index !== 1) continue;

      // Only the native keyboard drives the split and subsequent edit. Do not
      // tap, move the selection or scroll to help Safari reveal the new point.
      if (rows().length !== 2 || root.children.length !== 2)
        throw Error('Unexpected outline before Return');
      await new Promise(resolve => {
        function onReturn(e) {
          if (!e.isTrusted || e.target !== rows()[1] || e.target !== document.activeElement) return;
          if (e.key !== 'Enter' && !['insertParagraph', 'insertLineBreak'].includes(e.inputType)) return;
          document.removeEventListener('keydown', onReturn, true);
          document.removeEventListener('beforeinput', onReturn, true);
          void send({ trace: 'trusted-return', event: e.type });
          resolve();
        }
        document.addEventListener('keydown', onReturn, true);
        document.addEventListener('beforeinput', onReturn, true);
        void send({ trace: 'return' });
      });
      await settled(2, 'split', 'Return');
      if (rows().length !== 3 || root.children.length !== 3 ||
          !root.children[2].text.includes('Line 65 edit here'))
        throw Error('Return did not split off the tall point suffix');
      const splitId = root.children[2].id;
      await new Promise(resolve => {
        function onLetter(e) {
          if (!e.isTrusted || e.inputType !== 'insertText' || e.data?.toLowerCase() !== 'b' ||
              e.target !== rows()[2] || e.target !== document.activeElement) return;
          document.removeEventListener('input', onLetter, true);
          resolve();
        }
        document.addEventListener('input', onLetter, true);
        void send({ trace: 'next-letter' });
      });
      await settled(2, 'continued', 'b');
      if (rows().length !== 3 || root.children.length !== 3 || root.children[2].id !== splitId)
        throw Error('Typing did not stay on the new point');
      // A portrait keyboard can make the visible viewport wider than tall.
      // Require a real width change, then a return to the original width.
      const portraitWidth = vv.width;
      for (const phase of ['landscape', 'portrait']) {
        const rotated = () => phase === 'landscape' ? vv.width > portraitWidth : vv.width === portraitWidth;
        await send({ trace: 'rotate-' + phase });
        for (let n = 0; n < 100 && !rotated(); n++) await delay(100);
        if (!rotated()) throw Error('No viewport change: ' + phase);
        await settled(2, phase, null);
        if (!rotated() || root.children[2]?.id !== splitId)
          throw Error('Lost rotation or split point: ' + phase);
      }
      // Require the actual edit-bar touch as well as native keyboard disappearance.
      const typingHeight = vv.height;
      const done = document.getElementById('eb-done');
      await new Promise(resolve => {
        done.addEventListener('pointerup', e => {
          if (e.isTrusted && e.pointerType === 'touch') resolve();
        }, { once: true });
        void send({ trace: 'dismiss' });
      });
      // Safari may hide the editing UI before it returns the keyboard's space.
      // Publish calibration only after the portrait viewport has expanded and settled.
      let stable = 0, previous = 0;
      for (let n = 0; n < 50 && stable < 3; n++) {
        await delay(100);
        const height = vv.height;
        stable = vv.width === portraitWidth && height > typingHeight + 100 && height === previous
          ? stable + 1 : 0;
        previous = height;
      }
      if (stable < 3) throw Error('Viewport did not settle after Done: ' + typingHeight + ' -> ' + vv.height);
      if (document.hidden || document.activeElement?.matches('.node-content') ||
          bar.classList.contains('on') || bar.getAttribute('aria-hidden') !== 'true')
        throw Error('Done editing did not exit point editing');
      const original = root.children.map(({ id, text }) => ({ id, text }));
      if (original.length !== 3 || root.children.some(n => n.children.length))
        throw Error('Unexpected outline before Capture');
      setInboxSlot(1, original[0].id);
      const history = undoStack.length;
      // Arm the exact control before publishing each target. Leave focus and
      // keyboard presentation entirely to the app and Safari.
      async function nativeAction(target, control, type) {
        const event = new Promise(resolve => {
          function trusted(e) {
            if (!e.isTrusted || (type === 'input' && document.activeElement !== control)) return;
            control.removeEventListener(type, trusted, true);
            resolve(e);
          }
          control.addEventListener(type, trusted, true);
        });
        await send(target);
        const e = await event;
        await delay(0); // Let the app's own event handlers finish.
        return e;
      }
      await send({ trace: 'done' });
      const opener = document.getElementById('qb-capture');
      const sample = await calibrate('capture', false);
      const rect = opener.getBoundingClientRect();
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      if (document.elementFromPoint(cx, cy)?.closest('button') !== opener)
        throw Error('Obstructed quick-bar Capture: ' + JSON.stringify(rect));
      await nativeAction({ trace: 'capture', x: cx - vv.offsetLeft, y: cy - clientTop(),
        sampleX: sample.clientX - sample.left, sampleY: sample.clientY - sample.top,
        width: vv.width, height: vv.height }, opener, 'click');
      const strip = document.getElementById('capture-strip');
      const input = strip.querySelector('#cap-input'), submit = strip.querySelector('.cap-go');
      if (!strip.classList.contains('on') || !input || !submit || input.value || captureDraft ||
          captureDest() !== root.children[0]) throw Error('Capture did not open on the first inbox');
      await delay(850);
      const typed = await nativeAction({ trace: 'capture-type', focus: document.activeElement?.id, height: vv.height }, input, 'input');
      if (typed.inputType !== 'insertText' || typed.data?.toLowerCase() !== 'a')
        throw Error('Expected native Capture letter a');

      function captureGeometry() {
        if (document.hidden || document.activeElement !== input || submit.disabled ||
            input.value !== typed.data || captureDraft !== typed.data)
          throw Error('Capture lost focus or draft');
        const top = clientTop(), left = vv.offsetLeft;
        function visible(el) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || r.top < top || r.bottom > top + vv.height ||
              r.left < left || r.right > left + vv.width ||
              document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== el)
            throw Error('Obstructed Capture control: ' + (el.id || el.className));
          return { ...box(el), left: r.left, right: r.right };
        }
        return { viewport: { top, left, width: vv.width, height: vv.height },
          input: visible(input), submit: visible(submit) };
      }
      await delay(850);
      const geometry = captureGeometry();
      await delay(300);
      if (JSON.stringify(geometry) !== JSON.stringify(captureGeometry()))
        throw Error('Unsettled Capture controls');
      if (undoStack.length !== history || root.children.some(n => n.children.length))
        throw Error('Premature Capture');
      await nativeAction({ trace: 'capture-submit', ...geometry }, submit, 'click');
      const inbox = root.children[0];
      if (root.children.length !== original.length || root.children.some((n, i) =>
          n.id !== original[i].id || n.text !== original[i].text || n.children.length !== (i ? 0 : 1)) ||
          inbox.children[0].text !== typed.data || inbox.children[0].children.length ||
          captureDraft !== '' || strip.querySelector('#cap-input')?.value !== '' ||
          undoStack.length !== history + 1)
        throw Error('Expected one inbox capture, unchanged rows, cleared draft and one undo step');
      await send({ trace: 'captured', historyDelta: undoStack.length - history });
    }
  } catch (e) { await send({ error: String(e) }); }
}

assert(process.platform === 'darwin' && process.argv.length === 2, 'Mac only; no arguments');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  .replace("connect-src 'none'; object-src", "connect-src 'self'; object-src")
  .replace(/<\/body>\s*<\/html>\s*$/, () => '<script>(' + probe + ')()</script></body></html>');
assert(html.includes(probe.toString()) && html.includes("connect-src 'self'; object-src"));
const run = randomUUID(), reports = [];
const captureStages = ['done', 'calibrate-capture', 'capture', 'capture-type', 'capture-submit', 'captured'];
const captureTraces = [];
let warm = false, origin, loaded = false, ready = false, target, hidden = true;
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if ('http://' + req.headers.host === origin) {
    if (req.method === 'GET' && req.url === '/ready?' + run) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(`<script>
        async function signal() {
          if (document.hidden) return;
          document.removeEventListener('visibilitychange', signal);
          const response = await fetch('/report' + location.search,
            {method:'POST',body:JSON.stringify({trace:'warm'})});
          if (response.ok) location.replace('/index.html' + location.search);
        }
        document.addEventListener('visibilitychange',signal); signal();
      </script>`);
    }
    if (req.method === 'GET' && req.url === '/target?' + run) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(hidden || !target ? { trace: 'wait' } : target));
    }
    if (req.method === 'GET' && req.url === '/index.html?' + run && !loaded) {
      console.log('Safari requested app'); loaded = true;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (req.method === 'POST' && req.url === '/report?' + run && req.headers.origin === origin) {
      try {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          assert(body.length < 4096);
        }
        const record = JSON.parse(body);
        console.log(JSON.stringify(record));
        if (record.trace === 'warm') {
          if (warm) { res.writeHead(409); return res.end(); }
          warm = true;
        }
        if (typeof record.hidden === 'boolean') hidden = record.hidden;
        if (captureStages.includes(record.trace)) captureTraces.push(record.trace);
        if (['calibrate-first', 'calibrate-tall', 'first', 'tall', 'return', 'next-letter', 'rotate-landscape', 'rotate-portrait', 'dismiss', ...captureStages].includes(record.trace)) target = record;
        if (record.trace === 'calibrate-first') ready = true;
        if (!record.trace) reports.push(record);
        res.writeHead(204);
        return res.end();
      } catch { res.writeHead(400); return res.end(); }
    }
  }
  res.writeHead(404);
  res.end();
});

const sim = (...args) => execFileSync('xcrun', ['simctl', ...args],
  { encoding: 'utf8', timeout: args[0] === 'bootstatus' ? 240000 : 60000,
    maxBuffer: 8 * 1024 * 1024 }).trim();
const inventory = () => JSON.parse(sim('list', 'devices', '-j')).devices;
const devices = inventory();
const choices = Object.entries(devices).filter(([key]) => key.includes('.iOS-'))
  .sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }))
  .flatMap(([runtime, list]) => list.filter(d => d.isAvailable && d.deviceTypeIdentifier?.includes('.iPhone-'))
    .map(d => ({ runtime, type: d.deviceTypeIdentifier })));
assert(choices.length, 'Need an existing iPhone simulator type/runtime pair');
const { type, runtime } = choices.find(c => c.type.endsWith('.iPhone-17')) || choices[0];
const dir = mkdtempSync(tmpdir() + '/PLKeyboard-');
let id, child, interrupted;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {
  interrupted = signal;
  child?.kill('SIGTERM');
});
try {
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  origin = 'http://127.0.0.1:' + server.address().port;
  const path = project(dir, origin + '/target?' + run);
  const name = 'PLKeyboard-' + run;
  console.log('Creating disposable simulator:', name, 'Temporary directory:', dir);
  const created = sim('create', name, type, runtime);
  assert.match(created, /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i);
  assert(!Object.values(devices).flat().some(d => d.udid.toUpperCase() === created.toUpperCase()));
  assert(inventory()[runtime]?.some(d => d.udid === created && d.name === name &&
    d.deviceTypeIdentifier === type), 'Cannot verify new simulator ownership; inspect manually');
  id = created;
  console.log('Disposable simulator:', id, type, runtime);
  sim('bootstatus', id, '-b');
  const pause = async ms => {
    await new Promise(resolve => setTimeout(resolve, ms));
    assert(!interrupted, 'Interrupted: ' + interrupted);
  };
  sim('launch', id, 'com.apple.mobilesafari');
  await pause(7000);
  for (let i = 0; !warm && i < 3; i++) {
    sim('openurl', id, origin + '/ready?' + run);
    for (let t = 0; !warm && t < 40; t++) await pause(500);
  }
  assert(warm, 'Fresh Safari did not become visible');
  // Navigate the visible warm-up tab itself, not a second simulator URL.
  for (let t = 0; !loaded && t < 30; t++) await pause(500);
  assert(loaded, 'Safari did not request the app');
  for (let t = 0; !reports.length && !ready && t < 60; t++) await pause(500);
  assert(ready, 'No first touch target in Safari');
  await new Promise((ok, fail) => {
    child = spawn('xcodebuild', ['test', '-project', path, '-scheme', 'Probe',
      '-destination', 'platform=iOS Simulator,id=' + id, '-derivedDataPath', dir + '/Derived',
      '-parallel-testing-enabled', 'NO', '-disableAutomaticPackageResolution',
      'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO'],
      { stdio: 'inherit', timeout: 360000 });
    child.once('error', fail);
    child.once('close', (code, signal) => code === 0 ? ok() :
      fail(Error('XCUITest failed or unavailable: ' + (signal || code))));
  });
  assert(!interrupted && !child.killed, 'Interrupted');
  assert.deepEqual(reports.map(r => r.name), ['first', 'tall', 'split', 'continued', 'landscape', 'portrait'], 'Missing keyboard evidence');
  for (const r of reports) {
    for (const gap of ['viewportTop', 'viewportBottom', 'toolbar', 'editBar']) {
      assert(Number.isFinite(r.gaps[gap]) && r.gaps[gap] >= 0, r.name + ': invalid clearance ' + gap);
    }
  }
  assert.deepEqual(captureTraces, captureStages, 'Missing or out-of-order Done/Capture evidence');
  assert.equal(target?.trace, 'captured', 'Missing final Capture evidence');
} finally {
  server.close();
  server.closeAllConnections();
  try {
    if (id) {
      try { sim('shutdown', id); } finally { sim('delete', id); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
console.log('No overlap at first, tall, Return, continued typing or either rotation; Done dismissed the software keyboard; Capture added one inbox point.');
