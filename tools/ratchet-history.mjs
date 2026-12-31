// Calibration, not authorization: evaluate original first-parent merge diffs
// with today's analyzer. Needs full Git history, no checkouts or execution.
import { execFileSync } from 'node:child_process';
import { measure } from './check-ratchet.mjs';
import { compareSnapshots } from './dependency-ratchet.mjs';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const samples = {
  2051: '3a6519ba', 2053: 'a1af71b7', 2054: 'eb632a72', 2060: 'c6054a87',
  2071: 'de9c0d65', 2072: 'a73e58c4', 2073: '3928d22b', 2074: 'e6a7f881',
};
const cache = new Map();
function read(ref) {
  const sha = git('rev-parse', '--verify', ref + '^{commit}');
  if (!cache.has(sha)) cache.set(sha, measure(sha));
  return cache.get(sha);
}
for (const [pr, merge] of Object.entries(samples)) {
  const base = read(merge + '^1'), head = read(merge);
  const row = { pr, merge };
  if (JSON.stringify(base.domains) !== JSON.stringify(head.domains)) {
    row.removed = base.domains.filter(d => !head.domains.includes(d));
    row.added = head.domains.filter(d => !base.domains.includes(d));
    row.blocked = 'domain set changed';
  } else {
    const { findings, metrics } = compareSnapshots(base, head);
    row.delta = metrics.delta;
    row.counts = Object.fromEntries(['references','surface','edge','writer']
      .map(kind => [kind, findings.filter(f => f.kind === kind).length]));
    if (process.argv.includes('--details')) row.findings = findings;
  }
  console.log(JSON.stringify(row));
}
