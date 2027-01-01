import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { application, protectedPath, readReviews, findingSummary } from './check-ratchet.mjs';

test('require one classic script; ignore inert payloads', () => {
  const app = '<script>let x;</script>';
  assert.equal(application('<script type="application/json">{}</script>' + app), 'let x;');
  assert.equal(application('İ' + app), 'let x;');
  for (const html of [app + '<script data-type="example">function (</script>',
    app + '<script data-src="example">function (</script>', app + '<script src="extra.js"></script>',
    app + '<!--<script>broken', '', app + app, app + '<script>bad(', app + '<script', app + '<script>x()</script',
    '<script type="module">x</script>', '<script>broken'])
    assert.throws(() => application(html));
});

test('policy, workflow, test and analyzer changes trigger independent review', () => {
  for (const path of ['.github/workflows/tests.yml', 'tools/ratchet-controls.test.mjs',
    'tools/check-execution.mjs', 'tools/ci/package-lock.json', 'tools/check-undefined-names.mjs',
    'tools/architecture-map.mjs', 'tools/dependency-ratchet.mjs', 'tools/check-ratchet.mjs'])
    assert(protectedPath(path), path);
  assert(!protectedPath('src/legacy/engines/grammar-runs.js'));
});

test('compare committed blobs with the trusted runner, never candidate modules or working files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ratchet-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  const write = (file, data) => writeFileSync(join(dir, file), data);
  function commit() {
    git('add', '-A');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgSign=false', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  const run = (base, head) => spawnSync(process.execPath,
    [fileURLToPath(new URL('./check-ratchet.mjs', import.meta.url)), base, head, '--json'],
    { encoding: 'utf8', env: { ...process.env, GIT_DIR: join(dir, '.git'), GIT_WORK_TREE: dir } });
  mkdirSync(join(dir, 'guidance'));
  mkdirSync(join(dir, 'tools'));
  const app = expr => '<script>\n// ═ DOMAIN: Model ═\nlet x=0;\n// ═ DOMAIN: View ═\nfunction show(){return ' + expr + '}\n</script>';
  write('guidance/architecture-decisions.json', '[]');
  write('index.html', app('x'));
  const base = commit();
  write('index.html', app('x+x'));
  const growth = commit();
  write('index.html', app('x'));
  const reduction = commit();
  write('tools/dependency-ratchet.mjs', 'throw Error("Candidate executed")');
  const policy = commit();
  write('guidance/architecture-decisions.json', 'invalid');
  const malformed = commit();
  write('index.html', 'uncommitted');
  assert.equal(run(base, base).status, 0);
  const result = run(base, growth);
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).findings[0].kind, 'references');
  assert.equal(run(growth, reduction).status, 0);
  const governance = run(reduction, policy);
  assert.equal(governance.status, 1);
  assert.match(governance.stderr, /Missing GitHub review/);
  assert.equal(run(policy, malformed).status, 1);
  assert.equal(run(policy, base).status, 1);
  assert.equal(run('0'.repeat(40), policy).status, 1);
});

test('trusted workflow isolates status publication from the read-only comparison', () => {
  const yaml = readFileSync(new URL('../.github/workflows/dependency-ratchet.yml', import.meta.url), 'utf8');
  const [analysis, publish] = yaml.split('\n  publish:');
  assert.match(analysis, /pull_request_target:/);
  assert.match(analysis, /ref: \$\{\{ github.event.pull_request.base.sha \}\}/);
  assert.match(analysis, /check-ratchet.mjs "\$BASE_SHA" "\$HEAD_SHA" --ci/);
  assert.doesNotMatch(analysis, /: write|git (switch|checkout|merge) /);
  assert.match(publish, /statuses: write/);
  assert.match(publish, /if: always\(\) && vars.POINTLINER_RATCHET_PUBLISH == 'true'/);
  assert.doesNotMatch(publish, /checkout|node |npm /);
});

test('paginated reviews retain chronological order and embedded line breaks on older gh', () => {
  const path = 'repos/{owner}/{repo}/pulls/10';
  const records = Array.from({ length: 101 }, (_, i) => ({
    id: i, state: i === 100 ? 'DISMISSED' : 'APPROVED', body: 'note\n"quoted"'
  }));
  assert.deepEqual(readReviews(path, (...args) => {
    assert.deepEqual(args, ['gh', 'api', '--paginate', path + '/reviews?per_page=100', '--jq', '.[] | @json']);
    return records.map(r => JSON.stringify(r)).join('\n') + '\n';
  }), records);
  assert.deepEqual(readReviews(path, () => ''), []);
  for (const bad of ['{', 'null', '[]', '{"state":"APPROVED"}\n{}'])
    assert.throws(() => readReviews(path, () => bad));
  assert.throws(() => readReviews(path, () => { throw Error('unavailable'); }), /unavailable/);
});

test('all writers precede capped detail, without reordering or shortening decision evidence', () => {
  const pair = { source: 'View', owner: 'Model' };
  const edges = Array.from({ length: 50 }, (_, i) => ({ ...pair, kind: 'edge', caller: 'edit' + i, target: 'root' }));
  const writers = edges.map(e => ({ ...e, kind: 'writer', operation: '=', path: '.name' }));
  const findings = [...edges, ...writers, { ...pair, kind: 'surface', details: edges }];
  const saved = JSON.stringify(findings);
  const lines = findingSummary(findings);
  assert.match(lines[0], /New writers: 50; new edges: 50; .*wider surface: 1/);
  assert.equal(lines.filter(l => l.includes('"kind":"edge"')).length, 30);
  assert.match(lines[1], /Writers: "View" -> "Model"/);
  assert.deepEqual(lines.slice(2, 52).map(s => JSON.parse(s)), writers);
  assert.equal(JSON.stringify(findings), saved);
  assert.deepEqual(findingSummary([]), []);
});
