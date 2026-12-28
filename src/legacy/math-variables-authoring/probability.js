
// ─── distribution readout (the 2026-08 panel: "run this pill N times, show the odds") ───
// Extends the estimate lane's Monte-Carlo idea to the categorical/discrete generators (dice pool, deck,
// grammar, roll). distReadout is the pure, deterministic reducer the peek renders and the tests pin:
// N sampled outcomes → a NUMERIC histogram (per-value bars, or bucket via sparkline when wide) or a
// CATEGORICAL frequency table. sampleGenerator re-runs the SAME cores the live pill rolls with, never
// mutating it. Inclusive chance helpers (>= / <=) power "P(2+ successes)". Pure / DOM-free.
const DIST_BAR_MAX = 24;   // discrete numeric rows (or top categorical rows) before bucketing / capping
function distReadout(outcomes) {
  const arr = Array.isArray(outcomes) ? outcomes : [];
  const n = arr.length;
  if (!n) return { kind: 'empty', n: 0 };
  const nums = arr.filter(x => typeof x === 'number' && Number.isFinite(x));
  if (nums.length === n) {                                  // NUMERIC (dice sum / success count)
    const sm = distSummary(nums);
    const distinct = new Set(nums);
    let bars = null, discrete = false;
    if (distinct.size <= DIST_BAR_MAX) {                    // one row per value, ascending
      const counts = new Map();
      for (const v of nums) counts.set(v, (counts.get(v) || 0) + 1);
      bars = [...counts.keys()].sort((a, b) => a - b).map(v => ({ value: v, count: counts.get(v), pct: counts.get(v) / n * 100 }));
      discrete = true;
    }                                                       // else: caller falls back to sparkline(nums, 11)
    return { kind: 'numeric', n, mean: sm.mean, min: Math.min(...nums), max: Math.max(...nums),
             p5: sm.p5, p50: sm.p50, p95: sm.p95, discrete, bars };
  }
  const counts = new Map();                                 // CATEGORICAL (deck / grammar / roll)
  for (const x of arr) { const k = String(x); counts.set(k, (counts.get(k) || 0) + 1); }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const rows = sorted.slice(0, DIST_BAR_MAX).map(([outcome, count]) => ({ outcome, count, pct: count / n * 100 }));
  return { kind: 'categorical', n, distinct: sorted.length, rows, moreKinds: sorted.length - rows.length };
}
// Inclusive tail probabilities as a PERCENTAGE (0..100), for the peek's "chance >= N" / "<= N" field.
// Inclusive (not the estimate lane's strict distChanceOver) because a game question is "2 OR MORE".
function distChanceAtLeast(outcomes, t) {
  const xs = (outcomes || []).filter(x => typeof x === 'number' && Number.isFinite(x));
  if (!xs.length || !Number.isFinite(Number(t))) return null;
  let n = 0; for (const x of xs) if (x >= t) n++;
  return n / xs.length * 100;
}
function distChanceAtMost(outcomes, t) {
  const xs = (outcomes || []).filter(x => typeof x === 'number' && Number.isFinite(x));
  if (!xs.length || !Number.isFinite(Number(t))) return null;
  let n = 0; for (const x of xs) if (x <= t) n++;
  return n / xs.length * 100;
}

// ─── #1298: combinatorial probability + Monte-Carlo, as COMPOSABLE evalMath scalars ───
// The engine's dice probability is uniform (WITH replacement), but many real questions are
// draw-WITHOUT-replacement (a land count by turn N) or simulate-a-condition. Both are pure and slot into {= …} beside chanceover as a number you keep in
// the text and compute with (engine-2); simulate reuses the generative dice engine (engine-1).

// Natural log of Γ(x) via the Lanczos approximation (g=7). Overflow-safe: hypergeom over a 60-card
// deck already needs C(60,10) ≈ 7.5e10, and larger populations overflow a direct factorial, so the
// probabilities are summed in log space. Accurate to ~1e-13 for x > 0, all hypergeomAtLeast needs.
function lgamma(x) {
  const g = 7, c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);  // reflection
  x -= 1;
  let a = c[0]; const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
// ln C(n, k) in log space; -Infinity (→ exp = 0, an impossible term) when k is out of [0, n].
function lnChoose(n, k) { return (k < 0 || k > n) ? -Infinity : lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1); }

// P(X >= atleast) as a PERCENTAGE (0..100) for X ~ Hypergeometric(pop, successes, draws): the odds of
// drawing AT LEAST `atleast` of the `successes` good items when you take `draws` from a `pop` without
// replacement (lands by turn N, the antidote before the poison). Args rounded to ints and validated;
// null on nonsense (K>N, negatives, draws>pop) so the call stays literal → #ERR, never a confidently
// wrong number (P4). PERCENTAGE to match chanceover, so the two odds functions read the same way.
function hypergeomAtLeast(pop, successes, draws, atleast) {
  const N = Math.round(pop), K = Math.round(successes), n = Math.round(draws), k0 = Math.round(atleast);
  if (![N, K, n, k0].every(Number.isFinite)) return null;
  if (N < 0 || K < 0 || n < 0 || K > N || n > N) return null;         // impossible draw
  const lo = Math.max(k0, 0, n - (N - K));                            // smallest achievable count >= atleast
  const hi = Math.min(K, n);                                          // largest achievable count
  if (lo > hi) return 0;                                              // atleast beyond the max achievable
  if (k0 <= Math.max(0, n - (N - K))) return 100;                     // #1869: certain; the sum drifts to 99.999…
  const lnDen = lnChoose(N, n);
  let p = 0;
  for (let k = lo; k <= hi; k++) p += Math.exp(lnChoose(K, k) + lnChoose(N - K, n - k) - lnDen);
  return Math.min(100, Math.max(0, p * 100));
}

// #1311: a Wilson score confidence-interval bound for an empirical proportion wins/games, as a
// PERCENTAGE at 95% confidence — so a matchup win rate reads "55% (39-78%)" instead of a bare
// percentage that can't tell a real edge from noise at small n. Closed form,
// the trustworthy small-sample interval (unlike the naive Wald, it never runs past 0 or 100 and
// behaves at k=0/k=n). NaN on nonsense (n<=0, k out of [0,n]) so evalMath surfaces #ERR, not a wrong
// number. `hi` picks the upper bound. Wired as the FN2 pair wilsonlow(k,n)/wilsonhigh(k,n).
function wilsonBound(k, n, hi) {
  const wins = Math.round(k), games = Math.round(n);
  if (!Number.isFinite(wins) || !Number.isFinite(games) || games <= 0 || wins < 0 || wins > games) return NaN;
  const z = 1.959963984540054;                                         // two-sided 95%
  const p = wins / games, z2 = z * z, denom = 1 + z2 / games;
  const center = (p + z2 / (2 * games)) / denom;
  const margin = (z / denom) * Math.sqrt(p * (1 - p) / games + z2 / (4 * games * games));
  return Math.min(100, Math.max(0, (hi ? center + margin : center - margin) * 100));
}

// The share of a Monte-Carlo outcome array satisfying `value <op> t`, as a PERCENTAGE — the reducer
// behind simulate(). General over the six comparators (the same set the dice-pool success test uses),
// so a simulate can ask any of them; non-finite outcomes dropped, null on an empty sample / bad t.
function simulateChance(outcomes, op, t) {
  const xs = (outcomes || []).filter(x => typeof x === 'number' && Number.isFinite(x));
  const th = Number(t);
  if (!xs.length || !Number.isFinite(th)) return null;
  const test = op === '>=' ? v => v >= th : op === '>' ? v => v > th
             : op === '<=' ? v => v <= th : op === '<' ? v => v < th
             : op === '!=' ? v => v !== th : v => v === th;          // '==' and '=' → equality
  let n = 0; for (const x of xs) if (test(x)) n++;
  return n / xs.length * 100;
}
const SIM_MAX = 20000;   // Monte-Carlo trials cap: ~±0.35% std error at p=.5.
// Work cap for one simulate(): trials x dice rolled per trial. rollParsed costs ~1 us a die, so
// one evaluation stays near half a second at the top (20000 trials of 25d6), paid once per input since
// _simMemo holds the result; above it the call is #ERR (999d6! x 20000 froze the tab for 26 s).
const SIM_WORK_MAX = 500000;
// Expected dice rolled per trial: an exploding dN rolls N/(N-1) on average (parseDice refuses an exploding d1).
function simDiceCost(terms) {
  let n = 0;
  for (const t of terms) if (t.kind === 'dice') n += t.count * (t.exploding ? Math.min(100, t.sides / (t.sides - 1)) : 1);
  return n;
}
// simulate() results by call text + resolved terms: a pure function of its key, so no doc reset.
const _simMemo = new Map();
// FNV-1a of a string → uint32, to seed a simulate() from its own call text so the answer is STABLE
// across renders (a probability in your doc must not flicker) and decorrelated per distinct call.
function hashSeedStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// Sample a generator N times → an outcome array (numbers for dice, strings otherwise). Uses the same
// pure cores the live pill rolls with, but never touches its state: dice/grammar re-run purely; a deck
// samples a THROWAWAY fresh record per trial (never the live pill's bag); roll picks from a cached pool.
function sampleGenerator(kind, def, N, ctx = {}) {
  const n = (N | 0) || EST_N;
  const out = new Array(n);
  if (kind === 'dice') {
    const terms = parseDice(def.expr, ctx.vars || {});
    if (!terms) return null;
    for (let i = 0; i < n; i++) out[i] = rollParsed(terms).total;
    return out;
  }
  if (kind === 'grammar') {
    for (let i = 0; i < n; i++) { const s = runGrammar(def.def, def.origin, ctx.rules || null, ctx.vars || null); if (s == null) return null; out[i] = s; }
    return out;
  }
  if (kind === 'deck') {
    for (let i = 0; i < n; i++) { const rec = makeSeqGen(def.mode, def.items, undefined, def.count); out[i] = rec ? rec.result : ''; }
    if (out[0] == null) return null;
    return out;
  }
  if (kind === 'roll') {
    const hits = ctx.hits || (ctx.root ? queryHits(def.expr, ctx.root, def.hostId) : null);
    if (!hits) return null;
    if (!hits.length) return [];
    for (let i = 0; i < n; i++) out[i] = pickOneHit(hits);
    return out;
  }
  return null;
}
