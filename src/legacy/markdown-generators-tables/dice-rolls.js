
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

import { rollDiceTerms } from '../../core/dice-roll.mjs';

function rollParsed(terms) { return rollDiceTerms(terms, srand); }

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
