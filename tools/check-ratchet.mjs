// Run from a trusted checkout. PR files are Git blobs, never imports or executables.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { inlineScripts } from './check-undefined-names.mjs';
import { snapshot, compareSnapshots } from './dependency-ratchet.mjs';
import { authorize } from './ratchet-authorization.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (cmd, ...args) => execFileSync(cmd, args, {
  cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
});
const git = (...args) => run('git', ...args);
const ledger = 'guidance/architecture-decisions.json';
// The frozen pre-install tree alone predates the ledger. Missing data on
// every subsequent revision is an error, including a proposed deletion.
const bootstrap = 'e6a7f881792efd66e7c599ee5686766789bec0a9';
const decisions = ref => ref === bootstrap ? [] : JSON.parse(blob(ref, ledger));
const sha = s => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);

export function application(html) {
  const scripts = inlineScripts(html, { strict: true });
  assert(scripts.length === 1 && !scripts[0].module && scripts[0].code.trim(),
    'Expected one non-empty classic application script');
  return scripts[0].code;
}

export function protectedPath(path) {
  if (['.npmrc', 'package.json', 'tools/package.json', 'tools/.npmrc',
       'guidance/dependency-ratchet.md', 'tools/ci', '.github/workflows'].includes(path)) return true;
  return /^(?:\.github\/workflows\/|tools\/(?:ci\/|ratchet-|dependency-ratchet|check-ratchet|architecture-map|check-undefined-names|core-boundaries|build\.|check-execution))/.test(path);
}

function blob(ref, path) {
  assert(sha(ref), 'Expected full commit SHA');
  const entry = git('ls-tree', ref, '--', path);
  assert(/^100644 blob /.test(entry), 'Missing or non-regular ' + path + ' at ' + ref);
  return git('cat-file', 'blob', ref + ':' + path);
}

export const measure = ref => snapshot(application(blob(ref, 'index.html')));

export function compareCommits(base, head) {
  assert(sha(base) && sha(head), 'Expected full base and head SHAs');
  git('merge-base', '--is-ancestor', base, head);
  const changes = git('diff', '--no-renames', '--name-only', '-z', base, head).split('\0');
  const before = measure(base);
  const after = changes.includes('index.html') ? measure(head) : before;
  return {
    ...compareSnapshots(before, after),
    protectedFiles: changes.filter(protectedPath).sort(),
    previous: decisions(base),
    proposed: decisions(head)
  };
}

// Keep chronological page order without relying on gh's newer --slurp.
// Encode each record separately so line breaks inside a review stay escaped.
export function readReviews(path, invoke = run) {
  const rows = invoke('gh', 'api', '--paginate', path + '/reviews?per_page=100', '--jq', '.[] | @json').trim();
  if (!rows) return [];
  return rows.split('\n').map(line => {
    const review = JSON.parse(line);
    assert(typeof review?.state === 'string', 'Malformed GitHub review response');
    return review;
  });
}

// Resolve live review evidence outside the proposed tree. An API failure is not approval.
function evidence(base, head, number) {
  assert(/^[1-9]\d*$/.test(number) && git('rev-parse', 'HEAD').trim() === base,
    'CI requires a PR number and a trusted checkout of its base');
  const path = 'repos/{owner}/{repo}/pulls/' + number;
  const pr = JSON.parse(run('gh', 'api', path));
  assert(pr.state === 'open' && pr.base.ref === 'main' && pr.base.sha === base && pr.head.sha === head,
    'PR changed; rerun on current main and head');
  return { author: pr.user.login, reviews: readReviews(path) };
}

// Presentation only: the original finding order is part of exact decisions.
// Never let a large migration displace a new writer from the short report.
export function findingSummary(findings) {
  if (!findings.length) return [];
  const groups = new Map();
  const counts = { writer: 0, edge: 0, references: 0, surface: 0 };
  for (const item of findings) {
    const pair = JSON.stringify(item.source) + ' -> ' + JSON.stringify(item.owner);
    if (!groups.has(pair)) groups.set(pair, []);
    groups.get(pair).push(item);
    counts[item.kind]++;
  }
  const lines = [`New writers: ${counts.writer}; new edges: ${counts.edge}; pairs with more references: ${counts.references}; pairs with wider surface: ${counts.surface}`];
  const ordered = [...groups.keys()].sort();
  for (const pair of ordered) {
    const writers = groups.get(pair).filter(f => f.kind === 'writer');
    if (!writers.length) continue;
    lines.push('Writers: ' + pair);
    for (const writer of writers) lines.push('  ' + JSON.stringify(writer));
  }
  let remaining = 30;
  for (const pair of ordered) {
    const other = groups.get(pair).filter(f => f.kind !== 'writer');
    if (!other.length) continue;
    lines.push('Review: ' + pair + ' (' + other.length + ')');
    for (const item of other.slice(0, remaining)) {
      const { source, owner, details, ...change } = item;
      if (details) {
        change.examples = details.slice(0, 3);
        change.more = details.length - change.examples.length;
      }
      lines.push('  ' + JSON.stringify(change));
      remaining--;
    }
  }
  return lines;
}

function main([base, head, mode, ...extra]) {
  assert(!extra.length && [undefined, '--json', '--ci'].includes(mode),
    'Usage: node tools/check-ratchet.mjs BASE_SHA HEAD_SHA [--json|--ci]');
  const report = compareCommits(base, head);
  const { findings, warnings, newWarnings, metrics, protectedFiles } = report;
  if (mode === '--json') {
    console.log(JSON.stringify({ base, head, findings, warnings, newWarnings, metrics, protectedFiles }, null, 2));
  } else {
    console.log('Changes (candidate minus base):', JSON.stringify(metrics.delta));
    console.log('Potential or unresolved effects:', warnings.length, 'including', newWarnings.length, 'new');
    for (const item of newWarnings.slice(0, 5)) console.log('Inspect:', JSON.stringify(item));
    console.log('Local investigation: guidance/dependency-ratchet.md');
    if (protectedFiles.length) console.log('Governance changes:', JSON.stringify(protectedFiles));
    for (const line of findingSummary(findings)) console.log(line);
    if (findings.length) console.log('Inspect all', findings.length, 'findings: node tools/check-ratchet.mjs', base, head, '--json');
  }
  const proof = mode === '--ci' ? evidence(base, head, process.env.PR_NUMBER) : {};
  const notes = authorize({ ...report, base, head, ...proof, today: new Date().toISOString().slice(0, 10) });
  for (const note of notes) console.error('Decision:', JSON.stringify(note));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error('Dependency ratchet:', JSON.stringify(error.message)); process.exitCode = 1; }
}
