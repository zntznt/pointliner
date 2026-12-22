// Use real files in a scratch suite: these checks must catch a module nobody imported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

async function fixture(t, kind, register) {
  const root = mkdtempSync(join(tmpdir(), 'suite-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, kind));
  writeFileSync(join(root, kind, 'sample.mjs'), 'export ' + register.toString());
  const helper = join(root, 'suite-modules.mjs');
  copyFileSync(new URL('./suite-modules.mjs', import.meta.url), helper);
  const { suiteModules } = await import(pathToFileURL(helper).href);
  return run => suiteModules(kind, run);
}

function registerSampleTests({ test }) {
  test('first', () => {});
}

function registerConditionalTests({ test, enabled }) {
  test('first', () => {});
  if (!enabled) return;
  test('conditional', () => {});
}

function registerSkippedTests({ test }) {
  test('first', { skip: true }, () => {});
}

test('inventory requires exactly one registration per module', async t => {
  const make = await fixture(t, 'unit', registerSampleTests);
  const names = [];
  const suite = make(name => names.push(name));
  assert.throws(() => suite.finish(), /Unregistered/);
  suite.register('sample', registerSampleTests);
  assert.throws(() => suite.register('sample', registerSampleTests), /duplicate/);
  suite.finish();
  assert.deepEqual(names, ['first']);
});

test('a dormant test cannot satisfy the source census', async t => {
  const make = await fixture(t, 'unit', registerConditionalTests);
  assert.throws(() => make(assert.fail).register('sample', registerConditionalTests), /register each literal/);
});

test('browser modules cannot bypass the shared skip policy', async t => {
  const make = await fixture(t, 'browser', registerSkippedTests);
  assert.throws(() => make(assert.fail).register('sample', registerSkippedTests, { skip: () => false }), /runner options/);
});
