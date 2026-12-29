import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export function registerMutationRegistryTests({ test, _mutants, _src, _codeIndex, unitSource, _browserSrc, nonEmpty }) {
  // The kill-mutation registry (tests/mutants.json). tools/mutation-check.mjs applies each mutant and
  // proves the guard it names goes red; this is the FAST half, so a registry that has drifted from the
  // code fails in the normal suite instead of waiting for the mutation job.
  //
  // A mutant whose `find` string no longer matches applies NOTHING, the suite passes, and the runner
  // would report the guard as unprotected for a reason that has nothing to do with the guard. That is
  // the registry's own vacuity mode, and this is the guard against it.
  //
  // NOTE for anyone reading a mutation run: while a mutant is applied, THIS test fails too, because
  // the tree really is mutated. The runner's contract is that the NAMED guard is among the failures,
  // not that it is the only one, so a fail count above 1 is expected and not a problem.
  test('every kill-mutation still anchors to real code and a real guard', () => {
    const ms = nonEmpty(_mutants, 'kill-mutation registry');
    assert.ok(ms.length >= 5, `only ${ms.length} mutants registered; the existence-shaped guards need one each`);
    // The two sources already in memory. EVERY OTHER file is read from disk on demand, below.
    // This used to be a hand-maintained roster of every path a mutant touches, with a comment saying
    // "add one here or the anchor is unchecked" -- so the failure mode was: register a mutant against
    // a new file, forget the roster line, and the mutant's anchor silently stops being verified. That
    // is the same hardcoded-list-of-an-enumerable-family shape this suite keeps finding in the app,
    // living inside the guard that exists to catch drift. A path that cannot be read is reported as a
    // defect rather than skipped, so nothing goes unchecked by omission any more.
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const inMemory = { 'index.html': _src, 'guidance/code-index.md': _codeIndex };
    const readCache = new Map();
    const sourceFor = (file) => {
      if (file in inMemory) return inMemory[file];
      if (!readCache.has(file)) {
        // A mutant may only address a file INSIDE the repo; anything else is a registry defect.
        const abs = resolve(repoRoot, file);
        let text = null;
        if (abs.startsWith(repoRoot + sep)) { try { text = readFileSync(abs, 'utf8'); } catch { text = null; } }
        readCache.set(file, text);
      }
      return readCache.get(file);
    };
    const testNames = unitSource + '\n' + _browserSrc;
    // The quoted first argument of every test(...) call, per suite (a mutant is judged by its own file).
    const testNamesIn = (txt) => [...txt.matchAll(/\btest\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map(x => x[2]);
    assert.deepEqual(testNamesIn("test('a', f); test(\"b's\", f); test(`c`, f); nodeTest(...a);"), ['a', "b's", 'c'],
      'the name reader sees every quoting style and only test() calls');
    const namesBySuite = {
      unit: nonEmpty(testNamesIn(unitSource), 'unit test names'),
      browser: nonEmpty(testNamesIn(_browserSrc), 'browser test names'),
    };
    const bad = [];
    for (const m of ms) {
      for (const k of ['id', 'suite', 'why', 'file', 'find', 'replace', 'kills'])
        // `replace` may legitimately be EMPTY: deleting a line is a mutation, and often the most
        // honest one -- "the guard is gone" rather than "the guard says something else". Requiring a
        // truthy value forced deletion mutants to anchor on a neighbouring line instead, which makes
        // them brittle to edits that have nothing to do with what they test (#1559). The field must
        // still be DECLARED, so an omitted `replace` is still caught.
        if (k === 'replace' ? !(k in m) : !m[k]) bad.push(`${m.id || '(no id)'}: missing ${k}`);
      if (m.find === m.replace) bad.push(`${m.id}: find and replace are identical, so it mutates nothing`);
      const src = sourceFor(m.file);
      if (src == null) { bad.push(`${m.id}: cannot read ${m.file} — a mutant must name a file inside the repo`); continue; }
      const hits = src.split(m.find).length - 1;
      if (hits !== 1) bad.push(`${m.id}: its find string matches ${hits} times in ${m.file}, expected exactly 1`);
      // `kills` must name a guard that exists, or the runner is waiting for a failure that can never come
      if (!testNames.includes(m.kills)) bad.push(`${m.id}: no test name contains ${JSON.stringify(m.kills)}`);
      // #1897: and exactly ONE guard. The runner credits a kill to any failing test whose name contains
      // `kills`, so a string that names several lets a sibling earn the kill for a vacuous guard.
      const named = (namesBySuite[m.suite] || []).filter(n => n.includes(m.kills)).length;
      if (named !== 1) bad.push(`${m.id}: ${JSON.stringify(m.kills)} names ${named} ${m.suite} tests, expected exactly 1`);
    }
    assert.deepEqual(bad, [],
      'the kill-mutation registry has drifted from the code it mutates. A mutant that no longer ' +
      'applies makes its guard look protected when nothing tested it');

    // The field check above allows an empty `replace` (a deletion). Prove it still catches an
    // OMITTED one, or loosening it would have quietly turned the whole check off.
    const fieldsOf = m => ['id', 'suite', 'why', 'file', 'find', 'replace', 'kills']
      .filter(k => (k === 'replace' ? !(k in m) : !m[k]));
    assert.deepEqual(fieldsOf({ id: 'x', suite: 'unit', why: 'w', file: 'f', find: 'a', replace: '', kills: 'k' }), [],
      'an empty replace is a deletion mutant and must be accepted');
    assert.deepEqual(fieldsOf({ id: 'x', suite: 'unit', why: 'w', file: 'f', find: 'a', kills: 'k' }), ['replace'],
      'an OMITTED replace must still be caught');
    assert.deepEqual(fieldsOf({ id: 'x', suite: 'unit', why: 'w', file: 'f', find: '', replace: 'b', kills: 'k' }), ['find'],
      'an empty find is still a defect -- it would match everywhere');
  });
}
