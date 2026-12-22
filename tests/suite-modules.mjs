// The runners decide order. The directory inventory independently detects forgotten registrations
// and gives the self-scanning guards exactly the same set of files as the runners.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

export function suiteFiles(kind) {
  assert.ok(kind === 'unit' || kind === 'browser', 'Unknown test suite: ' + kind);
  const entry = kind === 'unit' ? 'test.mjs' : 'browser.mjs';
  const files = readdirSync(new URL(kind + '/', import.meta.url), { withFileTypes: true });
  const modules = files.map(file => {
    assert.ok(file.isFile() && /^[a-z0-9]+(?:-[a-z0-9]+)*\.mjs$/.test(file.name),
      'Expected a flat suite module: ' + kind + '/' + file.name);
    return kind + '/' + file.name;
  });
  return [entry, ...modules.sort()];
}

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
export const suiteSource = kind => suiteFiles(kind).map(read).join('\n');

// The fixture scope inside a synchronous registrar is the equivalent of the entry file's
// top level. Expose it to the late-binding census without shifting the source line numbers.
export function fixtureScope(file, source) {
  if (!file.includes('/')) return source;
  const signature = /^export function register\w+Tests\([^\n]*\) \{$/m;
  assert.match(source, signature, file);
  assert.match(source, /\n\}\s*$/, file);
  return source.replace(signature, '').replace(/\n\}\s*$/, '\n');
}

export function suiteModules(kind, test) {
  const pending = new Set(suiteFiles(kind).slice(1));
  return {
    register(name, register, helpers) {
      const file = kind + '/' + name + '.mjs';
      assert.ok(pending.delete(file), 'Unknown or duplicate test module: ' + file);
      const source = read(file);
      assert.ok(source.includes(register.toString()), file + ': wrong registrar');
      assert.doesNotMatch(source, /['"]node:test['"]/, file + ': use the injected runner');
      // Collect before sharding/filtering. A dormant branch must not satisfy a source census.
      const calls = [];
      const result = register({ ...helpers, test: (...args) => calls.push(args) });
      assert.equal(result, undefined, file + ': registration must be synchronous');
      const names = calls.map(args => args[0]);
      assert.ok(names.length && new Set(names).size === names.length, file + ': missing or duplicate tests');
      const declared = [...source.matchAll(/^  test\('((?:\\.|[^'\\])*)',/gm)].map(m => m[1].replace(/\\(['\\])/g, '$1'));
      assert.deepEqual(names, declared, file + ': register each literal test title once, in source order');
      const options = kind === 'browser' ? [{ skip: helpers.skip() }] : [];
      for (const args of calls) {
        assert.equal(typeof args.at(-1), 'function', file + ': missing test body');
        assert.deepEqual(args.slice(1, -1), options, file + ': unexpected skip, todo or runner options');
      }
      for (const args of calls) test(...args);
    },
    finish() {
      assert.deepEqual([...pending], [], 'Unregistered ' + kind + ' test modules');
    },
  };
}
