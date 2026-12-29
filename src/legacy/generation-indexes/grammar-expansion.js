
// ─── generative grammar engine ───────────────────────────────────────────────
// A recursive-substitution engine (Tracery-style) that is the generative core:
// alternation {a|b|c}, named rule refs {name}, dice {2d6}, and expressions
// {= 2*r} all share one brace syntax and can nest. Rules are document-wide
// (see collectRules) so any grammar pill can reference rules declared anywhere.
// Pure: no DOM. Tested standalone in Node (see working notes).

const DICE_SNIFF = /^[+-]?\d*d[0-9Ff]/i;
// Does a body look like a roll? Dice first ({2d6+a}), OR a die inside a body that is otherwise
// arithmetic ({a+1d6}, {2*1d6+a}), so the operand order never decides (G1). Prose with a die in it
// ({roll a d6 later}) is not arithmetic, so it stays prose. A sniff only: parseDice still decides.
function diceShaped(body) {
  const s = String(body == null ? '' : body);
  if (DICE_SNIFF.test(s.replace(/\s/g, ''))) return true;
  return mathHasDice(s) && diceArithProbe(s) !== null;
}
// The body with every die read as 1, when what is left is arithmetic (any name reads as 1 too),
// else null. diceShaped's test, and the cue's way to ask what is wrong besides the dice (#1776).
function diceArithProbe(s) {
  const probe = String(s).replace(new RegExp(MATH_DICE_RE.source, 'gi'), '1');
  // two operands with only a space between them are words, not math (evalMath ignores the space)
  return !/[\w.)]\s+[\w.(]/.test(probe) && evalMath(probe, _VAR_PROBE) !== null ? probe : null;
}
// A die STARTED but missing its number of sides: {2d}, {2d+3}, {10d}. The `d` must be followed by
// end-of-body or a +/- modifier, so prose like {2days}/{2dogs} (a letter after d) stays literal and
// a valid/other-broken die ({2d6}, {2d6x}) is left to DICE_SNIFF. Used to flag the faceless attempt
// as an ATTEMPT (a .brace-attempt cue), not silent plain text.
const DICE_ATTEMPT = /^[+-]?\d+d(?=$|[+\-])/i;

import { splitTopLevel, braceDepthExceeds, matchBrace, codeFenceRanges, codeSpanRanges, inCodeSpan, parseAlt, parseRules, parseRulesLoose } from '../../core/grammar-syntax.mjs';

// Weighted random choice among [{...,weight}] entries.
// Weighted random pick. A weight may be a static number or a `{= expr}` resolved
// now against `vars` (A5). An unresolved expr → neutral weight 1 (the alt is not
// dropped); a numeric ≤ 0 → 0, so `{= cond ? 1 : 0}` can conditionally disable an
// alt. An all-zero total falls back to the last alt rather than dividing by zero.
function altWeight(a, vars = {}) {
  if (a.weightExpr != null) {
    const v = evalMath(a.weightExpr, vars);
    return v === null ? 1 : Math.max(0, v);
  }
  return a.weight;
}
function pickWeightedAlt(alts, vars = {}) {
  const ws = alts.map(a => altWeight(a, vars));
  const total = ws.reduce((s, w) => s + w, 0);
  if (total <= 0) return alts[alts.length - 1];
  let r = srand() * total;
  for (let i = 0; i < alts.length; i++) { r -= ws[i]; if (r < 0) return alts[i]; }
  return alts[alts.length - 1];
}

// Replace every {...} in a template via resolveBrace, recursively.
// A running output budget on the ctx catches the {Nx:} repeat
// bomb — {99x:{99x:{99x:{99x:a}}}} multiplies WIDTH inside a single depth increment, so expandRule's
// depth>200 / cycle (↻) guards never fire, and it OOM-crashes the tab (and re-detonates on every
// reopen, since the text persists). expandTemplate is the one chokepoint every character flows
// through, so budgeting HERE covers repeat, deep recursion, and any future blowup at one point. Past
// the cap, expansion stops and returns the existing `…` truncation marker (mirrors the ↻/… hatches).
const GRAMMAR_OUTPUT_CAP = 100000;   // chars — a legit expansion is tiny; this only trips a bomb
function expandTemplate(tpl, ctx) {
  if (ctx && ctx.emitted === undefined) ctx.emitted = 0;   // seed the shared budget on first entry
  let out = '', i = 0;
  while (i < tpl.length) {
    if (ctx && ctx.emitted + out.length > GRAMMAR_OUTPUT_CAP) return out + '…';   // budget blown → truncate
    if (tpl[i] === '{') {
      const j = matchBrace(tpl, i);
      if (j < 0) { out += tpl[i++]; continue; }
      out += resolveBrace(tpl.slice(i + 1, j), ctx);
      i = j + 1;
    } else out += tpl[i++];
  }
  if (ctx) ctx.emitted += out.length;   // account this frame's output against the shared budget
  return out;
}
