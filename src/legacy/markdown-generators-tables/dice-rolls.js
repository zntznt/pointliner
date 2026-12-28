
// ─── dice rolls ──────────────────────────────────────────────────────────────
// A node carries a `dice` array of {key, expr, total, parts}; the text holds
// [[dice:KEY]] tokens. mdInline reads from diceRenderList (set per-node render).

import { DICE_TERM_SRC, parseDice } from '../../core/dice.mjs';

// #1243 (deferred): the document session RNG. When a doc carries a seed, the FROZEN/on-action draws
// (dice, deck shuffles, a roll's pick) come from a mulberry32 stream seeded by root.seed, so opening a
// shared doc with the same seed reproduces the same session. `srand` falls back to Math.random when no
// seed is set, so default docs behave exactly as before and the test harness's Math.random hook still
// works. It is NOT used for keys/ids (those must stay unique). #1864: every generator pick routes
// through it (dice, alternations, Markov steps, nested sequences and shuffles), so the seed dialog's
// promise covers oracle answers and table rolls, not only dice.
let _sessionRng = null;
function srand() { return _sessionRng ? _sessionRng() : Math.random(); }
// (Re)seed the session RNG from the current doc. Called on every doc load and whenever the seed is
// set, so a fresh session (of on-action re-rolls) starts from the doc's seed and is reproducible.
function applyDocSeed() { _sessionRng = (typeof root !== 'undefined' && root && root.seed != null) ? rngFromSeed(root.seed) : null; }
// Set or clear the document session seed and re-seed the RNG. A number activates reproducible draws;
// null returns the doc to fresh Math.random randomness. Dirties for autosave/round-trip.
function setDocSeed(seed) { root.seed = (seed == null) ? null : (Number(seed) >>> 0); applyDocSeed(); markDirty(); }

function rnd(sides) { return 1 + Math.floor(srand() * sides); }

// Roll a parsed term list into {total, parts} — parts keep individual roll chains.
function rollParsed(terms) {
  let total = 0;
  const parts = terms.map(t => {
    if (t.kind === 'mod') { total += t.sign * t.value; return { sign: t.sign, kind: 'mod', value: t.value }; }
    const { count, sides, exploding, reroll, keepMode, keepCount } = t;
    // Build roll chains: each element is an array (length>1 when exploding).
    // rerolledFrom[i] holds a die's original value when reroll (rK) replaced it.
    const rolls = [];
    const rerolledFrom = [];
    for (let i = 0; i < count; i++) {
      if (sides === 'F') {
        rolls.push([Math.floor(srand() * 3) - 1]); rerolledFrom.push(null);  // Fate: −1 / 0 / +1 (session-seeded)
      } else if (exploding) {
        const chain = [rnd(sides)];
        while (chain[chain.length - 1] === sides && chain.length < 100) chain.push(rnd(sides));
        rolls.push(chain); rerolledFrom.push(null);
      } else {
        let v = rnd(sides);
        // reroll-once: a die at or below the threshold is rerolled a single time
        if (reroll !== undefined && v <= reroll) { rerolledFrom.push(v); v = rnd(sides); }
        else rerolledFrom.push(null);
        rolls.push([v]);
      }
    }
    const dieVals = rolls.map(c => c.reduce((a, b) => a + b, 0));
    // success-counting pool: count the dice that satisfy the comparison; the
    // result is the NUMBER of successes, not the pip sum (e.g. 6d6<=4 over
    // 1,2,3,4,5,6 → 4 successes). Disallowed with keep/drop, so all dice count.
    if (t.success) {
      const { op, target } = t.success;
      const ok = (v) => op === '>=' ? v >= target : op === '<=' ? v <= target
        : op === '>' ? v > target : op === '<' ? v < target : v === target;
      // In a pool each rolled face is its own die — including faces produced by
      // exploding — so test every face in every chain independently and count all
      // hits (e.g. 6d6!>=5 where one die rolls 6→5 yields TWO successes). hits is
      // nested parallel to rolls so the display can mark each face.
      const hits = rolls.map(chain => chain.map(ok));
      const successes = hits.reduce((n, ch) => n + ch.filter(Boolean).length, 0);
      total += t.sign * successes;
      return { sign: t.sign, kind: 'dice', count, sides, exploding, success: t.success, rolls, hits, successes };
    }
    // Determine which dice are kept
    let kept;
    if (keepMode) {
      const indexed = dieVals.map((v, i) => ({ v, i }))
        .sort((a, b) => keepMode === 'kh' ? b.v - a.v : a.v - b.v);
      const keptSet = new Set(indexed.slice(0, keepCount).map(x => x.i));
      kept = dieVals.map((_, i) => keptSet.has(i));
    } else {
      kept = dieVals.map(() => true);
    }
    const sum = dieVals.reduce((acc, v, i) => kept[i] ? acc + v : acc, 0);
    total += t.sign * sum;
    return { sign: t.sign, kind: 'dice', count, sides, exploding, reroll, keepMode, keepCount, rolls, rerolledFrom, kept, sum };
  });
  return { total, parts };
}

function diceKey() { return 'r' + Math.random().toString(36).slice(2, 9); }

// G5: the faces of a rollParsed result, one per die in the order rolled. An exploding die is one
// die, its chain added up; a dropped die (4d6kh3) is still a face. What face(c, n) reads. Pure.
function diceFaces(result) {
  return (result?.parts || []).filter(p => p.kind === 'dice').flatMap(p => p.rolls.map(c => c.reduce((a, b) => a + b, 0)));
}
// G5: face n (counted from 1) of a captured roll's faces, or null when there is no such die. A face
// read from a hand-edited file that is not a number is no die either: it is substituted into math. Pure.
function faceAt(faces, n) {
  const f = Array.isArray(faces) && Number.isInteger(n) && n >= 1 && n <= faces.length ? faces[n - 1] : null;
  return typeof f === 'number' && Number.isFinite(f) ? f : null;
}

// #1779: the faces a captured roll ({fate := 2d10}) shows beside its total, so a result computed with
// face() can be checked by eye. Null for one die (its face is the total) or a record with a bad face. Pure.
function capturedRollFaces(v) {
  const f = v && Array.isArray(v.faces) ? v.faces : null;
  return f && f.length > 1 && f.every(n => typeof n === 'number' && Number.isFinite(n)) ? f : null;
}
