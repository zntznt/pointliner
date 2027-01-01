// Offline by default. PR scope verification and release preflight read GitHub.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = 'guidance/execution';
const read = path => readFileSync(resolve(root, path), 'utf8');
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim();
const git = (...args) => run('git', ...args);
const text = s => typeof s === 'string' && s.trim() && !/^(todo|tbd|pending|n\/a)$/i.test(s.trim());
const list = a => Array.isArray(a) && a.every(text) && new Set(a).size === a.length;
const sha = s => /^[0-9a-f]{40}$/.test(s);
function fields(obj, keys) {
  assert.deepEqual(Object.keys(obj).sort(), keys.split(' ').sort(), 'expected fields: ' + keys);
}

export function parseRecord(markdown, id) {
  const blocks = [...markdown.matchAll(/^```json\r?\n([\s\S]*?)^```\r?$/gm)];
  assert.equal(blocks.length, 1, id + ': expected one JSON block');
  const r = JSON.parse(blocks[0][1]);
  fields(r, 'id issue pr branch base objective exclusions reviews blockers next items');
  assert(r.id === id && /^[a-z0-9-]+$/.test(id), 'invalid record ID');
  for (const n of [r.issue, r.pr]) assert(Number.isSafeInteger(n) && n > 0, 'invalid issue or PR');
  assert(sha(r.base) && text(r.branch) && text(r.objective) && text(r.next), 'missing base, branch, objective or next action');
  assert(list(r.blockers) && list(r.exclusions) && r.exclusions.length, 'invalid blockers or exclusions');
  assert(list(r.reviews) && r.reviews.length, 'missing review roles');
  assert(Array.isArray(r.items) && r.items.length, 'no deliverables');
  const remaining = new Map();
  for (const item of r.items) {
    fields(item, 'id owner requires accept evidence');
    assert(text(item.id) && !remaining.has(item.id), 'missing or duplicate deliverable');
    assert(text(item.owner) && text(item.accept), item.id + ': missing owner or acceptance check');
    assert(list(item.requires) && list(item.evidence), item.id + ': invalid dependencies or evidence');
    remaining.set(item.id, item);
  }
  const done = new Set();
  while (remaining.size) {
    const item = [...remaining.values()].find(i => i.requires.every(d => done.has(d)));
    assert(item, 'cyclic or missing dependency: ' + [...remaining.keys()]);
    if (item.evidence.length) {
      assert(item.requires.every(d => r.items.find(i => i.id === d).evidence.length), item.id + ': prerequisite unfinished');
    }
    done.add(item.id);
    remaining.delete(item.id);
  }
  return r;
}

export function pending(r) {
  return [...r.items.filter(i => !i.evidence.length).map(i => i.id), ...r.blockers];
}

export function checkEvidence(record, paths) {
  for (const item of record.items) {
    for (const entry of item.evidence) {
      const match = /^([^:]+): (.+)$/.exec(entry);
      assert(match && paths.has(match[1]) && text(match[2]), item.id + ': cite a tracked file and an observed result');
    }
  }
}

export function compareScope(base, current, pr) {
  for (const old of base) {
    const candidate = current.find(r => r.id === old.id);
    assert(candidate, 'removed execution record: ' + old.id);
    const scope = ({ blockers, next, items, ...rest }) => ({
      ...rest, items: items.map(({ evidence, owner, ...item }) => item)
    });
    assert.deepEqual(scope(candidate), scope(old), old.id + ': agreed scope changed');
    if (pr !== old.pr) assert.deepEqual(candidate, old, 'progress belongs on PR #' + old.pr);
    else assert.equal(pending(candidate).length, 0, 'unfinished: ' + pending(candidate).join(', '));
  }
}

// Only this reviewed workflow emits the two mutually exclusive mode steps.
// Check the PR BASE blob, never the candidate's copy of its own workflow.
const repository = 'zntznt/pointliner';
const workflow = '.github/workflows/dependency-ratchet.yml';
export const workflowBlob = 'd1322777fce71a99bdcbe0c859e2ed3addb9937d';
const context = 'dependency-ratchet';

function only(items, test, label) {
  const matches = items.filter(test);
  assert.equal(matches.length, 1, 'missing or ambiguous ' + label);
  return matches[0];
}

function verifyRatchet(live, base, proof) {
  assert(proof && proof.workflowBlob === workflowBlob, 'unverified base workflow; no trusted publication mode');
  const { run: w, jobs, statuses } = proof;
  const checks = live.statusCheckRollup;
  assert(w.repository.full_name === repository && w.path === workflow && w.event === 'pull_request_target' &&
    w.status === 'completed' && w.conclusion === 'success' && w.head_sha === live.headRefOid &&
    Number.isSafeInteger(w.id) && w.id > 0 && Number.isSafeInteger(w.run_attempt) && w.run_attempt > 0,
    'untrusted or unsuccessful ratchet run');
  const [pr] = w.pull_requests;
  assert(w.pull_requests.length === 1 && pr.number === live.number && pr.base.ref === 'main' &&
    pr.base.sha === base && pr.head.sha === live.headRefOid, 'ambiguous or stale ratchet PR');
  const url = 'https://github.com/' + repository + '/actions/runs/' + w.id;
  assert.equal(jobs.length, 2, 'unexpected ratchet jobs');
  function job(name, result) {
    const j = only(jobs, x => x.name === name, name);
    const c = only(checks, x => x.name === name, name + ' check');
    assert(j.run_id === w.id && j.run_attempt === w.run_attempt && Number.isSafeInteger(j.id) && j.id > 0 &&
      j.html_url === url + '/job/' + j.id && j.status === 'completed' && j.conclusion === result &&
      c.__typename === 'CheckRun' && c.workflowName === 'Trusted dependency ratchet' &&
      c.detailsUrl === j.html_url && c.status === 'COMPLETED' && c.conclusion === result.toUpperCase(),
      'unverified ratchet job: ' + name);
    return { j, c };
  }
  const { j: compare } = job('compare', 'success');
  // PR associations can reflect later changes. Bind the immutable event pair too.
  const suffix = ' PR ' + live.number + ' ' + base + ' ' + live.headRefOid + ' attempt ' + w.run_attempt;
  const markers = compare.steps.filter(s => s.name.startsWith('Ratchet '));
  assert.equal(markers.length, 2, 'missing or ambiguous mode markers');
  function marker(mode) {
    const step = only(markers, s => s.name === 'Ratchet ' + mode + suffix, mode + ' marker');
    assert.equal(step.status, 'completed', 'unfinished mode marker');
    return step.conclusion;
  }
  const shadow = marker('shadow');
  const publishing = marker('publishing');
  assert((shadow === 'success' && publishing === 'skipped') ||
    (shadow === 'skipped' && publishing === 'success'), 'unknown publication mode');
  const disabled = shadow === 'success';
  const publisher = job('publish', disabled ? 'skipped' : 'success');
  assert.notEqual(compare.id, publisher.j.id, 'duplicate job identity');
  const reported = checks.filter(c => c.context === context);
  const latest = statuses.find(s => s.context === context);
  if (disabled) {
    assert(!reported.length && !latest, 'unexpected status in shadow mode');
    return publisher.c;
  }
  assert(reported.length === 1 && reported[0].__typename === 'StatusContext' && reported[0].state === 'SUCCESS' &&
    latest?.state === 'success' && latest.creator?.login === 'github-actions[bot]' &&
    latest.target_url === url + '/attempts/' + w.run_attempt, 'missing or stale publication');
  return null;
}

export function readRatchet(live, base, execute = run) {
  const blob = execute('git', 'rev-parse', base + ':' + workflow);
  assert.equal(blob, workflowBlob, 'unverified base workflow; no trusted publication mode');
  const api = path => JSON.parse(execute('gh', 'api', 'repos/' + repository + '/' + path));
  const head = live.headRefOid;
  const latest = () => api('actions/workflows/dependency-ratchet.yml/runs?event=pull_request_target&head_sha=' +
    head + '&per_page=1').workflow_runs[0];
  const w = latest();
  assert(w && Number.isSafeInteger(w.id) && Number.isSafeInteger(w.run_attempt), 'missing ratchet run');
  const { jobs } = api('actions/runs/' + w.id + '/attempts/' + w.run_attempt + '/jobs');
  const lines = execute('gh', 'api', 'repos/' + repository + '/commits/' + head + '/statuses?per_page=100',
    '--paginate', '--jq', '.[] | select(.context=="dependency-ratchet") | @json');
  const statuses = lines ? lines.split('\n').map(line => JSON.parse(line)) : [];
  const fresh = latest();
  assert(fresh?.id === w.id && fresh.run_attempt === w.run_attempt && fresh.conclusion === 'success',
    'ratchet run changed or unsuccessful');
  return { run: w, jobs, statuses, workflowBlob: blob };
}

// A receipt is an attestation to examine, not proof of who performed a review.
export function preflight(r, live, reviews, base, proof) {
  assert.equal(pending(r).length, 0, 'unfinished: ' + pending(r).join(', '));
  assert(live.number === r.pr && live.state === 'OPEN' && live.baseRefName === 'main' &&
    live.headRefName === r.branch && live.mergeStateStatus === 'CLEAN' && !live.isDraft,
    'wrong PR, draft, or not clean');
  assert(sha(live.headRefOid) && sha(base), 'missing head or base');
  const checks = live.statusCheckRollup;
  for (const name of ['drift-guards', 'node-tests', 'mutation', 'browser-smoke', 'mutation-browser',
    'ux-conformance', 'commit-hygiene', 'undefined-names']) {
    assert(checks.some(c => c.name === name), 'missing check: ' + name);
  }
  const allowedSkip = verifyRatchet(live, base, proof);
  for (const c of checks) {
    if (c === allowedSkip) continue;
    if (c.__typename === 'StatusContext' && c.context === 'dependency-ratchet') {
      assert.equal(c.state, 'SUCCESS', 'not green: dependency-ratchet');
      continue;
    }
    assert(c.status === 'COMPLETED' && c.conclusion === 'SUCCESS', 'not green: ' + c.name);
  }
  assert(Array.isArray(reviews) && reviews.length === r.reviews.length, 'missing or extra reviews');
  const seen = new Set();
  for (const role of r.reviews) {
    const v = reviews.find(x => x.role === role);
    assert(v && v.head === live.headRefOid && v.base === base && v.verdict === 'pass' && text(v.evidence), 'missing, stale or failed review: ' + role);
    assert(text(v.reviewer) && !seen.has(v.reviewer) && !r.items.some(i => i.owner === v.reviewer), 'independent reviewer required');
    seen.add(v.reviewer);
  }
}

function records(ref) {
  const paths = ref ? git('ls-tree', '-r', '--name-only', ref, '--', dir).split('\n').filter(Boolean)
    : readdirSync(resolve(root, dir)).map(f => dir + '/' + f);
  return paths.filter(p => p.endsWith('.md')).map(p =>
    parseRecord(ref ? git('show', ref + ':' + p) : read(p), p.slice(dir.length + 1, -3)));
}

// For newly governed work the owner pins a reviewed, plan-only ancestor
// outside the candidate. A record already on main always takes precedence.
export function scopeAnchor(comments, pr) {
  const pins = comments.filter(c => c.author_association === 'OWNER' && c.body.startsWith('Pointliner scope:'));
  if (!pins.length) return null;
  assert.equal(pins.length, 1, 'ambiguous scope anchors');
  const [pin] = pins;
  assert(pin.created_at && pin.updated_at === pin.created_at, 'edited scope anchor');
  const match = /^Pointliner scope: ([a-z0-9-]+) #([1-9]\d*) ([0-9a-f]{40})$/.exec(pin.body.split(/\r?\n/)[0]);
  assert(match && Number(match[2]) === pr, 'invalid or foreign scope anchor');
  return { id: match[1], sha: match[3] };
}

export function validateAnchor(anchor, original, pr, branch, changes) {
  assert(original && original.id === anchor.id && original.pr === pr &&
    original.branch === branch, 'anchor does not match the PR');
  assert(original.items.every(i => !i.evidence.length), 'scope already claims evidence');
  assert(changes.includes(dir + '/' + anchor.id + '.md') && changes.every(path => path === dir + '/' + anchor.id + '.md' ||
    path === 'guidance/execution.md' || path === 'guidance/plans/' + anchor.id + '.md'),
    'scope commit must be documentation only');
}

export function anchoredRecord(previous, additions, anchor) {
  if (!anchor) {
    assert(!additions.length, 'missing external scope anchor');
    return null;
  }
  assert(!previous.some(old => old.id === anchor.id), 'existing scope cannot be replaced');
  assert(additions.length === 1 && additions[0].id === anchor.id, 'missing or unexpected execution record');
  return additions[0];
}

function registeredScope(base, current, pr, head, branch) {
  const previous = records(base);
  const additions = current.filter(r => !previous.some(old => old.id === r.id));
  if (previous.some(r => r.pr === pr)) {
    assert(!additions.length, 'unexpected additional scope');
    return previous;
  }
  const lines = run('gh', 'api', 'repos/{owner}/{repo}/issues/' + pr + '/comments?per_page=100',
    '--paginate', '--jq', '.[] | select(.author_association=="OWNER" and (.body | startswith("Pointliner scope:"))) | @json');
  const anchor = scopeAnchor(lines ? lines.split('\n').map(line => JSON.parse(line)) : [], pr);
  if (!anchoredRecord(previous, additions, anchor)) return previous;
  git('merge-base', '--is-ancestor', anchor.sha, head);
  const original = records(anchor.sha).find(r => r.id === anchor.id);
  assert(original, 'no record at the pinned commit');
  git('merge-base', '--is-ancestor', original.base, base);
  git('merge-base', '--is-ancestor', original.base, anchor.sha);
  const changes = git('diff', '--no-renames', '--name-only', original.base, anchor.sha).split('\n');
  validateAnchor(anchor, original, pr, branch, changes);
  return [...previous, original];
}

function main(args) {
  const current = records();
  assert(current.length && new Set(current.map(r => r.pr)).size === current.length, 'missing records or duplicate PR');
  for (const doc of ['AGENTS.md', 'CLAUDE.md', 'guidance/roadmap.md']) {
    assert(read(doc).includes('guidance/execution.md') || read(doc).includes('](execution.md)'), doc + ': missing handoff');
  }
  assert(read('CLAUDE.md').includes('AGENTS.md'), 'missing shared rules');
  for (const r of current) {
    assert(read('guidance/execution.md').includes('](execution/' + r.id + '.md)'), 'missing index entry: ' + r.id);
    console.log(r.id + ' #' + r.pr + ' | outstanding: ' + (pending(r).join(', ') || 'none recorded') + ' | next: ' + r.next);
  }
  if (!args.length) return;
  const [mode, id, file] = args;
  assert(args.length === 3, 'expected --base SHA PR or --release ID REVIEWS.json');
  if (mode === '--base') {
    assert(sha(id) && /^[1-9]\d*$/.test(file), 'invalid PR base');
    const head = process.env.EXECUTION_HEAD || git('rev-parse', 'HEAD');
    assert(sha(head), 'invalid PR head');
    const branch = process.env.EXECUTION_BRANCH || git('branch', '--show-current');
    const base = registeredScope(id, current, Number(file), head, branch);
    compareScope(base, current, Number(file));
    const governed = base.find(r => r.pr === Number(file));
    if (governed) checkEvidence(current.find(r => r.id === governed.id),
      new Set(git('ls-tree', '-r', '--name-only', 'HEAD').split('\n')));
    return;
  }
  assert.equal(mode, '--release');
  const r = current.find(x => x.id === id);
  assert(r, 'unknown execution record');
  assert(!pending(r).length, 'unfinished: ' + pending(r).join(', '));
  const live = JSON.parse(run('gh', 'pr', 'view', String(r.pr), '--json',
    'number,state,isDraft,baseRefName,headRefName,headRefOid,mergeStateStatus,statusCheckRollup'));
  assert.equal(git('rev-parse', 'HEAD'), live.headRefOid, 'not the PR head');
  assert(!git('status', '--porcelain', '--untracked-files=no'), 'uncommitted tracked edits');
  const base = git('ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0];
  assert(sha(base), 'main unavailable');
  git('merge-base', '--is-ancestor', base, 'HEAD');
  const committed = records('HEAD');
  const original = registeredScope(base, committed, r.pr, live.headRefOid, live.headRefName);
  compareScope(original, committed, r.pr);
  assert.deepEqual(r, committed.find(x => x.id === id), 'record differs from the published head');
  checkEvidence(r, new Set(git('ls-tree', '-r', '--name-only', 'HEAD').split('\n')));
  preflight(r, live, JSON.parse(readFileSync(file, 'utf8')), base, readRatchet(live, base));
  console.log('Preflight passed for ' + live.headRefOid + '; not authorization to merge.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
