import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function registerCiShardsTests({ test, _wfTests, _browserSrc, _mutants, between, nonEmpty, nonEmptyIdx }) {
  // #1597: Node 23 changed `node --test`'s default reporter, the mutation tool parsed the old one, and
  // every verdict on current Node read BROKEN while CI, pinned to Node 22, stayed green. The tool now
  // names its reporter and proves its whole reading with --self-test. Two halves keep that honest, and
  // each is the #1133 vacuity on its own: the self-test must run on the NEWEST Node, where the next
  // change of default will land first, and the tool must refuse to judge until it has passed.
  test('#1597 the mutation verdicts are proved on the current Node, and proved before they are trusted', () => {
    const job = between(_wfTests, '\n  mutation-current-node:', '\n  browser-smoke-shard:');
    assert.match(job, /\n {10}node-version: current\n/,
      'the self-test job must run the newest Node release, not the pinned one the rest of CI uses');
    assert.match(job, /\n {6}- run: node tools\/mutation-check\.mjs --self-test\n/,
      'and it must run the self-test, which is what sees a child run being read wrongly');
    const tool = readFileSync(new URL('../../tools/mutation-check.mjs', import.meta.url), 'utf8');
    const main = tool.slice(nonEmptyIdx(tool, '// ── main ──'));
    const proved = nonEmptyIdx(main, '\nif (!selfTest()) process.exit(1);\n');
    assert.ok(proved < nonEmptyIdx(main, '\nfor (const m of selected) results.push(judge('),
      'every real run must pass the self-test before it judges a single mutant');
  });

  // #1801: the registry held 23 suite:"browser" mutants and the tool judged every mutant with
  // tests/test.mjs, so CI skipped them all and `--only <browser-id>` read SURVIVED by construction. A
  // census: every suite the registry uses must map to a suite FILE in the tool, the judge must run that
  // file, and some CI job must run the tool for that suite (browser with the no-skip fence on).
  test('#1801 every mutant suite in the registry is run by CI, against its own suite file', () => {
    const tool = readFileSync(new URL('../../tools/mutation-check.mjs', import.meta.url), 'utf8');
    const SUITES = new Function(`return ${/\nconst SUITES = (\{[^}]*\});\n/.exec(tool)[1]}`)();
    assert.deepEqual(SUITES, { unit: 'tests/test.mjs', browser: 'tests/browser.mjs' });
    const used = nonEmpty([...new Set(_mutants.map(m => m.suite))], 'suites the registry uses');
    assert.deepEqual(used.filter(s => !SUITES[s]), [], 'a mutant names a suite the tool cannot run');
    assert.match(tool, /results\.push\(judge\(m, \{ root: ROOT, suite: SUITES\[m\.suite\],/,
      'the judge must run the mutant\'s OWN suite file, or --only on a browser id runs the wrong file');
    const runs = { unit: /\n {6}- run: node tools\/mutation-check\.mjs\n/,
      browser: /\n {6}- run: node tools\/mutation-check\.mjs --suite browser --shard \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}\n {8}env:\n {10}POINTLINER_REQUIRE_BROWSER: '1'\n/ };
    assert.deepEqual(used.filter(s => !(runs[s] && runs[s].test(_wfTests))), [],
      'every suite in the registry needs a CI job that runs it, or its mutants are proved once and never again');
  });

  // The browser mutants run in shards. A split that drops one, or an empty shard, passes while proving
  // less, so CI's own shard list is put through the real tool and compared with the registry.
  test('the browser mutant shards CI runs judge every browser mutant exactly once', () => {
    const job = between(_wfTests, '\n  mutation-browser-shard:', '\n  mutation-browser:');
    const shards = /\n {8}shard: \[([\d, ]+)\]\n/.exec(job)[1].split(',').map(Number);
    assert.ok(shards.length > 1, 'the job is split');
    assert.deepEqual(shards, shards.map((_, i) => i + 1), 'the shards count up from 1; the total is how many there are');
    assert.match(job, /\n {6}fail-fast: false\n/, 'one failing shard does not cancel the others');
    const tool = fileURLToPath(new URL('../../tools/mutation-check.mjs', import.meta.url));
    const list = (...flags) => spawnSync(process.execPath, [tool, '--list', ...flags], { encoding: 'utf8' });
    const judged = shards.map(n => {
      const r = list('--suite', 'browser', '--shard', `${n}/${shards.length}`);
      assert.equal(r.status, 0, r.stderr);
      return nonEmpty(r.stdout.trim().split('\n').map(line => line.split(' ')[0]), `shard ${n}`);
    });
    const registered = nonEmpty(_mutants.filter(m => m.suite === 'browser').map(m => m.id), 'browser mutants');
    assert.deepEqual(judged.flat().sort(), registered.sort(), 'every browser mutant, once');
    const sizes = judged.map(ids => ids.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `even shards: ${sizes}`);
    // Anything that would judge nothing is refused, not reported as a pass.
    const past = registered.length + 1;
    for (const flags of [['--shard', '0/3'], ['--shard', '4/3'], ['--shard', '3'], ['--shard'],
      ['--suite', 'browser', '--shard', `${past}/${past}`], ['--only', 'no-such-mutant']])
      assert.equal(list(...flags).status, 2, `refuses ${flags.join(' ')}`);
  });

  function checkShardVerdict(name, next) {
    const shardJob = between(_wfTests, '\n  ' + name + '-shard:', '\n  ' + name + ':');
    const job = between(_wfTests, '\n  ' + name + ':', '\n  ' + next + ':');
    assert.ok(job.includes('\n    needs: ' + name + '-shard\n    if: ${{ always() }}\n'),
      'without always() a failed shard leaves the verdict skipped, which GitHub counts as passing');
    assert.doesNotMatch(shardJob + job, /continue-on-error/, 'a red shard stays red');
    const step = /\n {6}- run: (.+)\n {8}env:\n {10}RESULT: \$\{\{ needs\.([\w-]+)\.result \}\}\n/.exec(job);
    assert.ok(step, 'the verdict reads the result of the shards');
    assert.equal(step[2], name + '-shard');
    // Run the step itself against every result GitHub can hand it.
    const command = /^node -e "([^"$`\\]+)"$/.exec(step[1]);
    assert.ok(command, 'the verdict is a single inline Node command');
    for (const RESULT of ['success', 'failure', 'cancelled', 'skipped', '']) {
      const run = spawnSync(process.execPath, ['-e', command[1]], { env: { ...process.env, RESULT } });
      assert.equal(run.status, RESULT === 'success' ? 0 : 1, name + ': ' + RESULT);
    }
  }

  test('the browser mutant verdict passes only when every shard succeeded', () => {
    checkShardVerdict('mutation-browser', 'layout-sweep');
  });

  test('browser smoke CI runs both halves exactly once and requires both to pass', () => {
    const job = between(_wfTests, '\n  browser-smoke-shard:', '\n  browser-smoke:');
    assert.ok(job.includes('\n      fail-fast: false\n      matrix:\n        shard: [1, 2]\n'));
    assert.ok(job.includes("      - run: node --test tests/browser.mjs\n        env:\n          POINTLINER_REQUIRE_BROWSER: '1'\n" +
      "          POINTLINER_BROWSER_SHARD: ${{ matrix.shard }}/${{ strategy.job-total }}\n"));
    assert.ok(_browserSrc.includes('const SHARD = parseShard(process.env.POINTLINER_BROWSER_SHARD);'));
    checkShardVerdict('browser-smoke', 'mutation-browser-shard');
  });
}
