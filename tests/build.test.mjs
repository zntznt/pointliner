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
const body = ['<style>\r\n', '/* café */</style>\n', 'go()'];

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

test('core declarations retain their position and bytes; a changed module makes the build stale', t => {
  const { src, output, run } = fixture(t);
  mkdirSync(join(src, 'core'));
  const module = join(src, 'core', 'values.mjs');
  const declaration = "function value() { return '✓ $& $1'; }\n";
  const end = 'export { value };\n';
  writeFileSync(module, declaration + end);
  writeFileSync(join(src, parts[2]), "before();\nimport { value } from '../core/values.mjs';\nafter();\n");
  run(true);
  run(true, '--check');
  const expected = body.slice(0, 2).join('') + 'before();\n' + declaration + 'after();\n';
  assert.equal(readFileSync(output, 'utf8'), expected);
  writeFileSync(module, declaration.replace('✓', '✗') + end);
  run(false, '--check');
  assert.equal(readFileSync(output, 'utf8'), expected);
  run(true);
  assert.equal(readFileSync(output, 'utf8'), expected.replace('✓', '✗'));
});

test('incomplete or unsupported module wiring leaves the last good build intact', t => {
  const { src, output, run } = fixture(t);
  run(true);
  const legacy = join(src, parts[2]);
  const use = "import { value } from '../core/values.mjs';\n";
  writeFileSync(legacy, use);
  run(false); // missing
  mkdirSync(join(src, 'core'));
  const module = join(src, 'core', 'values.mjs');
  writeFileSync(module, 'const value = 1;\nexport { value };\n');
  for (const invalid of ['', use + use, use.replace('value ', 'other '),
    use.replace('value ', 'value as other '), use.replace('core/', 'core/../core/')]) {
    writeFileSync(legacy, invalid);
    run(false);
  }
  writeFileSync(legacy, use);
  for (const invalid of ['const value = 1;', 'const value = 1;\nexport { other };\n',
    "import './other.mjs';\nconst value = 1;\nexport { value };\n"]) {
    writeFileSync(module, invalid);
    run(false);
  }
  assert.equal(readFileSync(output, 'utf8'), body.join(''));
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

test('domain parts assemble in manifest order and resolve cores only at the correct depth', t => {
  const { src, output, manifest, run } = fixture(t);
  const first = 'legacy/editor/z-start.js', second = 'legacy/editor/a-end.js';
  mkdirSync(join(src, 'legacy/editor'));
  mkdirSync(join(src, 'core'));
  const leaf = 'function value() { return 42; }\n';
  const use = "\nimport { value } from '../../core/value.mjs';\n";
  writeFileSync(join(src, 'core/value.mjs'), leaf + 'export { value };\n');
  writeFileSync(join(src, first), use);
  writeFileSync(join(src, second), 'use(value());\n');
  manifest([...parts, first, second]);
  run(true);
  const expected = body.join('') + '\n' + leaf + 'use(value());\n';
  assert.equal(readFileSync(output, 'utf8'), expected);
  manifest([...parts, first]);
  run(false); // an unlisted feature is never silently dropped
  manifest([...parts, first, second, first]);
  run(false);
  manifest([...parts, first, second]);
  for (const wrong of ['../', '../../../', '../../legacy/../']) {
    writeFileSync(join(src, first), use.replace('../../', wrong));
    run(false);
  }
  writeFileSync(join(src, first), '');
  writeFileSync(join(src, parts[2]), use);
  run(false);
  writeFileSync(join(src, parts[2]), body[2]);
  writeFileSync(join(src, first), use);
  for (const path of ['legacy/editor/sub/file.js', 'legacy/editor/test.css', 'legacy/Bad/file.js', 'shell/sub/file.js']) {
    mkdirSync(join(src, path, '..'), { recursive: true });
    writeFileSync(join(src, path), 'extra();');
    manifest([...parts, first, second, path]);
    run(false);
    rmSync(join(src, path));
  }
  assert.equal(readFileSync(output, 'utf8'), expected);
});
