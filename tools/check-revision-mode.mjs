// Rollback rehearsal: verify the previous writer still works on the same core workflows.
// Do not change the release artifact or the legacy-reader fixtures in this checkout.
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const html = readFileSync('index.html', 'utf8');
const gate = 'const USE_DOCUMENT_REVISIONS = true;';
assert.equal(html.split(gate).length, 2, 'expected one gated writer');
const cases = [
  'edit boundary:', 'standalone saves', 'failed Save As', '#1745 ', 'folder race:', '#839 ', '#1580 ',
  'file binding: (a late|delayed)', 'doc-swap:', 'folder tabs:', 'folder index:', '#1440 ',
  'a keystroke during', '#1888 ', 'cold Welcome', 'storage: navigator', '#1802 storage:', 'recovery banners',
];
const dir = mkdtempSync(join(tmpdir(), 'pointliner-revisions-'));
try {
  cpSync('tests', join(dir, 'tests'), { recursive: true });
  for (const file of ['tools', 'node_modules', 'src', 'service-worker.js', 'manifest.webmanifest',
    'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png']) {
    symlinkSync(resolve(file), join(dir, file));
  }
  writeFileSync(join(dir, 'index.html'), html.replace(gate, 'const USE_DOCUMENT_REVISIONS = false;'));
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=spec',
    '--test-name-pattern=^(' + cases.join('|') + ')', 'tests/browser.mjs'], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, POINTLINER_REQUIRE_BROWSER: '1', POINTLINER_BROWSER_SHARD: '' },
  });
  if (run.error) throw run.error;
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  assert.equal(run.status, 0, 'revision-mode checks failed');
  assert.match(run.stdout, /pass 49\b/, 'expected all 49 revision-mode browser checks');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
