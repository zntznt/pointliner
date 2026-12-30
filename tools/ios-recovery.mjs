// Default: a Mac with the specified simulator runtime. --chromium is a local rehearsal only.
// The server binds loopback, the build gate changes in memory only, and
// the sole simulator touched is created by this invocation.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

async function probe() {
  const send = (stage, data = {}) => fetch('/report', { method: 'POST', keepalive: true,
    body: JSON.stringify({ stage, ...data }) });
  try {
    await send('probe-start', { visibility: document.visibilityState });
    await bootReconciled;
    const mode = new URL(location.href).searchParams.get('probe');
    if (!mode || sessionStorage.getItem('ran') === mode) return;
    sessionStorage.setItem('ran', mode);
    for (let i = 0; i < 100 && document.hidden; i++) await new Promise(r => setTimeout(r, 100));
    await send('opened', { mode, visibility: document.visibilityState, keys: localStorage.length });
    if (document.hidden) throw Error('Safari never became visible');
    const scan = async () => {
      const { candidates } = await readBrowserCopies();
      const found = {};
      for (const c of candidates) {
        const text = JSON.parse(c.raw).root.children[0]?.text;
        if (['acknowledged', 'pending'].includes(text)) found[text] = c.sources.map(s => s.store);
      }
      return found;
    };
    if (mode !== 'acknowledged') {
      const previous = mode === 'verify' ? 'pending' : 'acknowledged';
      const hidden = JSON.parse(localStorage.getItem('hidden-' + previous));
      if (!hidden || (previous === 'pending' && !hidden.buffered)) throw Error('missing background evidence: ' + previous);
      await send('hidden-' + previous, hidden);
    }
    if (mode === 'verify') {
      await send(mode, { found: await scan(), controlled: !!navigator.serviceWorker.controller,
        rows: document.querySelectorAll('.browser-copy').length });
      return;
    }
    // On relaunch Safari may restore a previous page before opening the URL.
    if (localStorage.getItem('probe-' + mode)) return;
    localStorage.setItem('probe-' + mode, 'started');
    await send('boot', { mode, sw: !!navigator.serviceWorker, locks: !!navigator.locks });
    await navigator.serviceWorker.ready;
    if (mode === 'pending') {
      await new Promise(ready => navigator.locks.request('pointliner-recovery-publish',
        () => new Promise(() => ready())));
    }
    const doc = mkRoot(); doc.docId = mode; doc.children = [mkNode('')];
    adoptDoc(doc);
    const el = document.querySelector('#outline .node-content');
    el.focus();
    if (!document.execCommand('insertText', false, mode)) throw Error('insertText failed');
    el.blur();
    if (root.children[0].text !== mode) throw Error('edit not committed');
    const background = event => {
      if (event.type === 'visibilitychange' && !document.hidden) return;
      const detail = { event: event.type, pending: _savePending, buffered: !!pendingRevision?.key };
      localStorage.setItem('hidden-' + mode, JSON.stringify(detail));
      navigator.sendBeacon('/report', JSON.stringify({ stage: 'background-' + mode, ...detail }));
    };
    document.addEventListener('visibilitychange', background);
    window.addEventListener('pagehide', background);
    if (mode === 'acknowledged') {
      for (let i = 0; i < 100 && _savePending; i++) await new Promise(r => setTimeout(r, 100));
      if (_savePending || !_lastSavedAt || !(await scan()).acknowledged) throw Error('no verified save');
    }
    await send(mode, { pending: _savePending, found: await scan() });
  } catch (e) { await send('error', { error: String(e).slice(0, 180) }); }
}

const source = readFileSync('index.html', 'utf8');
const gate = 'const USE_DOCUMENT_REVISIONS = false;';
assert.equal(source.split(gate).length, 2);
const html = source.replace(gate, 'const USE_DOCUMENT_REVISIONS = true;')
  // Allow diagnostics to this loopback server only, in this in-memory build.
  .replace("connect-src 'none'; object-src", "connect-src 'self'; object-src")
  .replace(/<\/body>\s*<\/html>\s*$/, () => '<script>(' + probe.toString() + ')()</script></body></html>');
assert.ok(html.includes(probe.toString()));
const events = new Map();
let offline = false, refused = 0;
const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/ready') {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><title>Pointliner test</title><script>
      if (!document.hidden) ready();
      else document.addEventListener('visibilitychange', () => { if (!document.hidden) ready(); });
      function ready() { fetch('/report', {method:'POST',body:JSON.stringify({stage:'ready'})}); }
    </script>`);
    return;
  }
  if (path === '/index.html') console.log('Shell request', offline ? 'blocked' : 'served');
  if (path === '/report' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const event = JSON.parse(body);
    console.log(JSON.stringify(event));
    events.set(event.stage, event);
    res.end('ok');
  } else if (path === '/' || path === '/index.html') {
    if (offline) { refused++; req.socket.destroy(); return; }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.on('finish', () => console.log('Shell delivered'));
    res.end(html);
  } else if (path === '/service-worker.js' || path === '/icon.svg') {
    res.setHeader('Content-Type', path.endsWith('js') ? 'text/javascript' : 'image/svg+xml');
    res.end(readFileSync(path.slice(1)));
  } else { res.writeHead(404); res.end(); }
});
async function wait(stage) {
  for (let i = 0; i < 180; i++) {
    if (events.has('error')) throw Error(events.get('error').error);
    if (events.has(stage)) return events.get(stage);
    await delay(300);
  }
  throw Error('Timed out waiting for ' + stage);
}
const simulate = !process.argv.includes('--chromium');
const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 120000 }).trim();
let ctx, id, profile;
try {
  if (simulate) {
    const { devices } = JSON.parse(sim('list', 'devices', 'available', '-j'));
    const candidates = Object.entries(devices).filter(([runtime]) => runtime.includes('.iOS-'))
      .sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }));
    const target = candidates.flatMap(([runtime, list]) => list
      .filter(d => d.deviceTypeIdentifier?.includes('.iPhone-'))
      .map(d => ({ runtime, type: d.deviceTypeIdentifier })));
    const chosen = target.find(d => d.type.endsWith('.iPhone-16') && d.runtime.endsWith('iOS-27-2')) ||
      target.find(d => d.type.endsWith('.iPhone-17')) || target[0];
    assert.ok(chosen, 'Install an iPhone simulator runtime');
    console.log('Safari simulator:', chosen);
    id = sim('create', 'Pointliner disposable recovery', chosen.type, chosen.runtime);
    assert.match(id, /^[0-9A-F-]{36}$/i);
    // Cold CI devices can spend several minutes migrating iOS on first boot.
    execFileSync('xcrun', ['simctl', 'bootstatus', id, '-b'], { timeout: 360000, stdio: 'inherit' });
    console.log('Simulator booted');
    sim('launch', id, 'com.apple.Preferences');
    await delay(6000);
  } else {
    const { mkdtemp } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    profile = await mkdtemp(join(tmpdir(), 'pl-mobile-'));
    console.log('Chromium mobile layout, process restart (not iOS)');
  }
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html?probe=';
  if (simulate) {
    // Verify the fresh Safari instance is running scripts before measuring app startup.
    sim('openurl', id, new URL('/ready', url).href);
    await wait('ready');
  }
  for (const mode of ['acknowledged', 'pending', 'verify']) {
    offline = mode === 'verify';
    let page;
    if (simulate) {
      sim('openurl', id, url + mode);
    } else {
      const { chromium } = await import('playwright');
      ctx = await chromium.launchPersistentContext(profile, { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
      page = ctx.pages()[0];
      await page.goto(url + mode);
    }
    const report = await wait(mode);
    if (offline) {
      assert.ok(refused && report.controlled && report.rows >= 2 && report.found.acknowledged && report.found.pending);
      console.log('PASS: both copies visible after relaunch with shell network blocked');
      break;
    }
    assert.equal(report.pending, mode === 'pending');
    if (mode === 'pending') assert.ok(report.found.acknowledged);
    if (simulate) {
      await delay(2000);
      console.log('Backgrounding Safari', mode);
      sim('launch', id, 'com.apple.Preferences');
      for (let tick = 0; tick < 20 && !events.has('background-' + mode); tick++) await delay(1000);
      await delay(2000);
      console.log('Terminating Safari', mode);
      sim('terminate', id, 'com.apple.mobilesafari');
    } else {
      await page.goto('about:blank');
      await ctx.close();
    }
  }
} finally {
  server.close();
  if (id && /^[0-9A-F-]{36}$/i.test(id)) {
    try { sim('shutdown', id); } finally { sim('delete', id); }
    console.log('Removed disposable simulator');
  }
  if (profile) {
    await ctx?.close();
    const { rm } = await import('node:fs/promises');
    await rm(profile, { recursive: true, force: true });
  }
}
