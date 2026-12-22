// Exercise the actual CLI, never overwriting the checkout's index.html.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
  rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const parts = ['shell/head.html', 'styles/base.css', 'legacy/start.js'];
const body = ['<style>\r\n', '/* café */</style>\n', '<script>go()</script>'];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pointliner build '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = join(root, 'tools', 'build.mjs');
  const src = join(root, 'src');
  const output = join(root, 'index.html');
  const manifest = list => writeFileSync(join(src, 'manifest.json'), JSON.stringify(list));
  mkdirSync(join(root, 'tools'));
  copyFileSync(new URL('../tools/build.mjs', import.meta.url), cli);
  for (const dir of ['shell', 'styles', 'legacy']) mkdirSync(join(src, dir), { recursive: true });
  manifest(parts);
  parts.forEach((file, i) => writeFileSync(join(src, file), body[i]));

  function run(success, ...args) {
    const child = spawnSync(process.execPath, [cli, ...args], { cwd: src, encoding: 'utf8' });
    if (child.error) throw child.error;
    assert.equal(child.signal, null);
    assert.equal(child.status === 0, success, child.stderr || child.stdout);
  }
  return { root, src, output, manifest, run };
}

test('build from scratch in manifest order; --check never creates or repairs the artifact', t => {
  const { src, output, run } = fixture(t);
  run(false, '--check');
  assert.equal(existsSync(output), false);
  const bytes = Buffer.from(body.join(''));
  for (let i = 0; i < 2; i++) {
    run(true);
    assert.deepEqual(readFileSync(output), bytes);
  }
  utimesSync(output, 1, 1);
  const before = statSync(output).mtimeMs;
  run(true, '--check');
  run(false, '--check', '--check');
  writeFileSync(join(src, parts[1]), body[1].replace('é', 'à')); // same byte length
  run(false, '--check');
  assert.equal(statSync(output).mtimeMs, before);
  assert.deepEqual(readFileSync(output), bytes);
  run(true);
  run(true, '--check');
  assert.notDeepEqual(readFileSync(output), bytes);
});

test('refuse invalid arguments and incomplete or unsafe manifests without replacing the app', t => {
  const { src, output, manifest, run } = fixture(t);
  writeFileSync(output, 'previous');
  run(false, '--unknown');
  for (const list of [[], {}, [...parts, null], [...parts, parts[0]], parts.slice(1),
    [...parts, 'shell/missing.html'], [...parts, '../index.html'], [...parts, output]]) {
    manifest(list);
    run(false);
  }
  for (const path of ['shell/Bad.html', 'shell/document.bin']) {
    writeFileSync(join(src, path), 'extra');
    manifest([...parts, path]);
    run(false);
    rmSync(join(src, path));
  }
  assert.equal(readFileSync(output, 'utf8'), 'previous');
});

test('links cannot redirect the source, a part, the manifest or the output', t => {
  const { root, src, output, run } = fixture(t);
  writeFileSync(output, 'previous');
  for (const path of [join(src, parts[0]), join(src, 'shell'), join(src, 'manifest.json'), src, output]) {
    const saved = join(root, 'saved');
    renameSync(path, saved);
    try {
      symlinkSync(saved, path, statSync(saved).isDirectory() ? 'dir' : 'file');
    } catch (err) {
      if (process.platform === 'win32' && err.code === 'EPERM') return t.skip('symlink privilege unavailable');
      throw err;
    }
    run(false);
    rmSync(path);
    renameSync(saved, path);
    assert.equal(readFileSync(output, 'utf8'), 'previous');
  }
});
