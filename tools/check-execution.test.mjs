import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { anchoredRecord, scopeAnchor, validateAnchor, checkEvidence, compareScope, parseRecord, pending, preflight, readRatchet, workflowBlob } from './check-execution.mjs';

const base = {
  id: 'sample', issue: 1, pr: 42, branch: 'fix/sample', base: 'a'.repeat(40),
  objective: 'Preserve results', exclusions: ['No new UI'], blockers: [], reviews: ['logic', 'storage'],
  next: 'Test persistence',
  items: [
    { id: 'A', owner: 'writer', requires: [], accept: 'Keeps precision', evidence: ['a.mjs: exact'] },
    { id: 'B', owner: 'editor', requires: ['A'], accept: 'Reopens', evidence: [] }
  ]
};
const parse = r => parseRecord('```json\n' + JSON.stringify(r) + '\n```', r.id);
const complete = structuredClone(base);
complete.items[1].evidence.push('b.mjs: reloaded');
const head = 'b'.repeat(40);
const ordinary = ['node-tests', 'drift-guards', 'mutation', 'browser-smoke', 'mutation-browser',
  'ux-conformance', 'commit-hygiene', 'undefined-names'];
const receipts = base.reviews.map(role => ({
  role, reviewer: role + '-reader', evidence: 'verified saved value', head, base: base.base, verdict: 'pass'
}));

function fixture(publishing = false) {
  const url = 'https://github.com/zntznt/pointliner/actions/runs/123';
  const pr = { number: 42, base: { sha: base.base, ref: 'main' }, head: { sha: head } };
  const run = {
    repository: { full_name: 'zntznt/pointliner' }, event: 'pull_request_target',
    path: '.github/workflows/dependency-ratchet.yml', id: 123, head_sha: head, run_attempt: 1,
    status: 'completed', conclusion: 'success', pull_requests: [pr]
  };
  const steps = ['shadow', 'publishing'].map(mode => ({
    name: `Ratchet ${mode} PR 42 ${base.base} ${head} attempt 1`, status: 'completed',
    conclusion: (mode === 'publishing') === publishing ? 'success' : 'skipped'
  }));
  const jobs = ['compare', 'publish'].map((name, i) => ({
    name, id: 456 + i, run_id: 123, run_attempt: 1, html_url: url + '/job/' + (456 + i),
    status: 'completed', conclusion: i && !publishing ? 'skipped' : 'success', steps: i ? [] : steps
  }));
  const check = name => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'SUCCESS' });
  const [compare, publish] = jobs.map(job => ({
    ...check(job.name), conclusion: job.conclusion.toUpperCase(),
    workflowName: 'Trusted dependency ratchet', detailsUrl: job.html_url
  }));
  const checks = [...ordinary.map(check), compare, publish];
  const statuses = [];
  if (publishing) {
    checks.push({ __typename: 'StatusContext', context: 'dependency-ratchet', state: 'SUCCESS' });
    statuses.push({ context: 'dependency-ratchet', state: 'success', target_url: url + '/attempts/1',
      creator: { login: 'github-actions[bot]' } });
  }
  const live = {
    number: 42, state: 'OPEN', isDraft: false, baseRefName: 'main', headRefName: base.branch,
    baseRefOid: base.base, headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: checks
  };
  const proof = { run, jobs, statuses, workflowBlob };
  return { live, proof, run, pr, checks, compare, publish, jobs, steps, statuses };
}

function blocked(changes, publishing = false) {
  for (const change of changes) {
    const f = fixture(publishing);
    change(f);
    assert.throws(() => preflight(complete, f.live, receipts, base.base, f.proof), String(change));
  }
}

test('#2077 replay: ordinary checks passed but compare failed and publish skipped', () => {
  const { live, proof, compare, jobs, run } = fixture();
  compare.conclusion = 'FAILURE';
  jobs[0].conclusion = run.conclusion = 'failure';
  jobs[0].steps = []; // The original workflow had no mode markers.
  assert.throws(() => preflight(complete, live, receipts, base.base, proof));
});

test('the trusted workflow pin matches the checked-in mode and publication contract', () => {
  assert.equal(workflowBlob, execFileSync('git', ['hash-object', '.github/workflows/dependency-ratchet.yml'],
    { encoding: 'utf8', cwd: new URL('../', import.meta.url) }).trim());
});

test('the actual pilot cannot ship precision alone, even with passing CI', () => {
  const { live, proof } = fixture();
  const file = new URL('../guidance/execution/math-engine.md', import.meta.url);
  const pilot = parseRecord(readFileSync(file, 'utf8'), 'math-engine');
  for (const i of pilot.items) if (i.id !== 'P') i.evidence = [];
  assert.deepEqual(pending(pilot).filter(id => /^[A-E]$/.test(id)).sort(), ['A', 'B', 'C', 'D', 'E']);
  assert.throws(() => preflight(pilot, { ...live, number: pilot.pr, headRefName: pilot.branch }, receipts, base.base, proof), /unfinished/);
});

test('progress can be partial without blocking an unrelated fix', () => {
  compareScope([base], [parse(base)], 10);
  assert.throws(() => compareScope([base], [complete], 10), /progress belongs/);
  assert.throws(() => compareScope([base], [base], 42), /unfinished/);
  compareScope([base], [parse(complete)], 42);
  checkEvidence(complete, new Set(['a.mjs', 'b.mjs']));
  assert.throws(() => checkEvidence(complete, new Set(['a.mjs'])), /tracked file/);
});

test('dropping a record, shrinking scope or changing acceptance cannot produce a pass', () => {
  assert.throws(() => compareScope([base], [], 42), /removed/);
  for (const alter of [r => r.items.pop(), r => r.items[0].accept = 'Different', r => r.reviews.pop()]) {
    const r = structuredClone(complete);
    alter(r);
    assert.throws(() => compareScope([base], [r], 42), /scope changed/);
  }
});

test('reject ambiguous records, invalid dependencies and missing owners', () => {
  assert.throws(() => parseRecord('', 'sample'), /JSON block/);
  for (const alter of [
    r => r.items[0].requires.push('B'), r => r.items[1].requires.push('unknown'),
    r => r.items[0].evidence.pop(), r => r.items[1].id = 'A', r => r.items[0].owner = '',
    r => r.next = 'TBD', r => r.status = 'complete'
  ]) {
    const r = structuredClone(complete);
    alter(r);
    assert.throws(() => parse(r));
  }
});

test('release requires clean current checks and separate, current reviews', () => {
  const { live, proof } = fixture();
  preflight(complete, live, receipts, base.base, proof);
  assert.throws(() => preflight(complete, live, receipts, 'd'.repeat(40), proof));
  assert.throws(() => preflight({ ...complete, blockers: ['open finding'] }, live, receipts, base.base, proof), /unfinished/);
  for (const change of [{ headRefOid: 'c'.repeat(40) }, { state: 'MERGED' }, { isDraft: true },
    { statusCheckRollup: live.statusCheckRollup.slice(0, -1) },
    { statusCheckRollup: [...live.statusCheckRollup, { name: 'extra', status: 'QUEUED' }] },
    { statusCheckRollup: [...live.statusCheckRollup, { name: 'extra', status: 'COMPLETED', conclusion: 'FAILURE' }] }]) {
    assert.throws(() => preflight(complete, { ...live, ...change }, receipts, base.base, proof));
  }
  for (const review of [[], receipts.slice(1), ...[{ reviewer: 'writer' }, { reviewer: receipts[1].reviewer },
    { verdict: 'fail' }, { evidence: '' }, { base: head }, { head: base.base }].map(diff => [{ ...receipts[0], ...diff }, receipts[1]])]) {
    assert.throws(() => preflight(complete, live, review, base.base, proof));
  }
});

test('one unedited owner pin binds planning scope to the PR and branch', () => {
  const pin = { author_association: 'OWNER', created_at: 't1', updated_at: 't1',
    body: 'Pointliner scope: sample #42 ' + 'c'.repeat(40) + '\n\nScope review passed.' };
  const anchor = scopeAnchor([pin], 42);
  assert.deepEqual(anchor, { id: 'sample', sha: 'c'.repeat(40) });
  assert.equal(scopeAnchor([], 42), null);
  assert.equal(scopeAnchor([{ ...pin, author_association: 'CONTRIBUTOR' }], 42), null);
  assert.throws(() => scopeAnchor([pin, pin], 42), /ambiguous/);
  assert.throws(() => scopeAnchor([{ ...pin, updated_at: 't2' }], 42), /edited/);
  assert.throws(() => scopeAnchor([pin], 43), /foreign/);
  assert.equal(anchoredRecord([], [], null), null);
  assert.throws(() => anchoredRecord([], [complete], null), /missing external/);
  assert.throws(() => anchoredRecord([], [], anchor), /missing or unexpected/);
  assert.throws(() => anchoredRecord([base], [complete], anchor), /cannot be replaced/);
  assert.equal(anchoredRecord([], [complete], anchor), complete);
  const plan = structuredClone(base);
  plan.items[0].evidence = [];
  const files = ['guidance/execution/sample.md', 'guidance/plans/sample.md', 'guidance/execution.md'];
  validateAnchor(anchor, plan, 42, plan.branch, files);
  assert.throws(() => validateAnchor(anchor, plan, 42, 'other', files), /match/);
  assert.throws(() => validateAnchor(anchor, complete, 42, plan.branch, files), /evidence/);
  assert.throws(() => validateAnchor(anchor, plan, 42, plan.branch, [...files, 'index.html']), /documentation/);
});

test('only the verified shadow publisher can skip; ordinary checks remain mandatory', () => {
  for (const name of ordinary) {
    const { live, proof, checks } = fixture();
    live.statusCheckRollup = checks.filter(c => c.name !== name);
    assert.throws(() => preflight(complete, live, receipts, base.base, proof), name);
  }
  blocked([
    f => f.checks[0].conclusion = 'SKIPPED',
    f => f.checks[1].conclusion = 'FAILURE',
    f => f.checks.push({ ...f.checks[0], name: 'extra', conclusion: 'SKIPPED' }),
    f => f.compare.conclusion = 'FAILURE',
    f => f.publish.conclusion = 'CANCELLED',
    f => f.jobs[0].conclusion = 'failure',
    f => f.jobs[1].conclusion = 'success',
    f => f.checks.push({ __typename: 'StatusContext', context: 'dependency-ratchet', state: 'SUCCESS' }),
    f => f.statuses.push({ context: 'dependency-ratchet', state: 'success' }),
    f => f.run.status = 'in_progress',
    f => f.run.conclusion = 'cancelled'
  ]);
});

test('require one trusted run for this PR, workflow, base and head', () => {
  blocked([
    f => f.proof = undefined,
    f => f.proof.workflowBlob = head,
    f => f.run.repository.full_name = 'other/pointliner',
    f => f.run.event = 'pull_request',
    f => f.run.path = '.github/workflows/other.yml',
    f => f.run.head_sha = base.base,
    f => f.run.pull_requests = [],
    f => f.run.pull_requests.push(f.pr),
    f => f.pr.number++,
    f => f.pr.base.ref = 'other',
    f => f.pr.base.sha = head,
    f => f.pr.head.sha = base.base,
    f => f.compare.workflowName = 'Other',
    f => f.publish.detailsUrl = f.publish.detailsUrl.replace('/123/', '/124/'),
    f => f.checks.push(f.compare),
    f => f.checks.push(f.publish),
    f => f.jobs.pop(),
    f => f.jobs.push(f.jobs[0]),
    f => f.jobs[0].run_id++,
    f => f.jobs[1].run_attempt++,
    f => f.jobs[1].id++,
    f => f.run.run_attempt++
  ]);
});

test('missing, ambiguous or stale mode markers cannot explain a skipped publisher', () => {
  blocked([
    f => f.steps.length = 0,
    f => f.steps.pop(),
    f => f.steps.push(f.steps[0]),
    f => f.steps[0].conclusion = 'skipped',
    f => f.steps[1].conclusion = 'success',
    f => f.steps[0].status = 'in_progress',
    f => f.steps[0].name = f.steps[0].name.replace('42', '43'),
    f => f.steps[0].name = f.steps[0].name.replace(base.base, head),
    f => f.steps[0].name = f.steps[0].name.replace(head, base.base),
    f => f.steps[0].name = f.steps[0].name.replace('attempt 1', 'attempt 2'),
    f => { f.steps[0].conclusion = 'skipped'; f.steps[1].conclusion = 'success'; }
  ]);
});

test('publishing requires successful jobs and the latest trusted success for this attempt', () => {
  const { live, proof } = fixture(true);
  preflight(complete, live, receipts, base.base, proof);
  blocked([
    f => f.publish.conclusion = 'FAILURE',
    f => f.jobs[1].conclusion = 'failure',
    f => { f.publish.conclusion = 'SKIPPED'; f.jobs[1].conclusion = 'skipped'; },
    f => f.checks.pop(),
    f => f.checks.push(f.checks.at(-1)),
    f => f.checks.at(-1).state = 'FAILURE',
    f => f.checks.at(-1).state = 'PENDING',
    f => f.checks.at(-1).context = 'other',
    f => f.statuses.pop(),
    f => f.statuses[0].context = 'other',
    f => f.statuses[0].creator.login = 'other',
    f => f.statuses[0].target_url = f.statuses[0].target_url.replace('/123/', '/124/'),
    f => f.statuses[0].target_url = f.statuses[0].target_url.replace('attempts/1', 'attempts/2'),
    f => f.statuses.unshift({ ...f.statuses[0], state: 'failure' })
  ], true);
});

test('a fresh rerun supersedes the previous attempt only after it publishes', () => {
  const { live, proof, run, jobs, steps, statuses } = fixture(true);
  run.run_attempt = 2;
  for (const job of jobs) job.run_attempt = 2;
  for (const step of steps) step.name = step.name.replace('attempt 1', 'attempt 2');
  assert.throws(() => preflight(complete, live, receipts, base.base, proof));
  statuses.unshift({ ...statuses[0], target_url: statuses[0].target_url.replace('attempts/1', 'attempts/2') });
  preflight(complete, live, receipts, base.base, proof);
});

test('read the trusted base and full attempt; reject a rerun during collection', () => {
  const { live, run, jobs, statuses, proof } = fixture(true);
  function collect(change) {
    const calls = [
      [['git', 'rev-parse', base.base + ':.github/workflows/dependency-ratchet.yml'], workflowBlob],
      [['actions/workflows/dependency-ratchet.yml/runs?event=pull_request_target&head_sha=' + head + '&per_page=1'],
        JSON.stringify({ workflow_runs: [run] })],
      [['actions/runs/123/attempts/1/jobs'], JSON.stringify({ jobs })],
      [['commits/' + head + '/statuses?per_page=100', '--paginate', '--jq',
        '.[] | select(.context=="dependency-ratchet") | @json'], JSON.stringify(statuses[0])]
    ];
    calls.push([calls[1][0], JSON.stringify({ workflow_runs: [{ ...run, ...change }] })]);
    const result = readRatchet(live, base.base, (...args) => {
      const [[path, ...rest], output] = calls.shift();
      assert.deepEqual(args, path === 'git' ? [path, ...rest] :
        ['gh', 'api', 'repos/zntznt/pointliner/' + path, ...rest]);
      return output;
    });
    assert.equal(calls.length, 0);
    return result;
  }
  assert.deepEqual(collect({}), proof);
  for (const patch of [{ run_attempt: 2 }, { id: 124 }, { conclusion: null }])
    assert.throws(() => collect(patch), /run changed/);
});
