
function formatEpochDays(n, cal = activeCalendar()) {
  if (!isFinite(n)) return formatMathResult(n);
  const ep = Math.round(n);
  if (cal) {                                     // #527: fictional calendar → its own y-m-d label
    const d = epochToCal(ep, cal);
    if (d) {                                     // (null only on a non-integer, already excluded by round)
      const y = cal.eras.length ? calEraYear(d.year, cal) : d.year;
      return `${y}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
  }
  const d = new Date(ep * 86400000);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${m}-${day}`;
}
function isDateExpr(expr) { return /^\s*asdate\s*\(/i.test(expr || ''); }
// #649: a bare moonphase(…) pill displays its 0..1 result as a moon glyph (like asdate → an ISO
// date). Eight phases; 0 and 1 both land on new. Compose it in a bigger expression to get the number.
const MOON_GLYPHS = ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'];   // new → waxing → full → waning
function moonGlyph(phase) {
  if (!isFinite(phase)) return '#ERR';
  const p = ((phase % 1) + 1) % 1;                                   // normalize to [0, 1)
  return MOON_GLYPHS[Math.round(p * 8) % 8];
}
// Glyph-format only a BARE moonphase call (the whole expression), so composing it for the raw number
// works: moonphase(d, 28, 0) → 🌒, but moonphase(d, 28, 0) * 8 or floor(moonphase(…) * 8) → a number.
// #1572: does this expression CHOOSE a value rather than test one? A ternary or if() answers with
// the branch it picked, so its result is a quantity even when that quantity happens to be 0 or 1 --
// and 0 is the standard "else". Pure and DOM-free so the rule is testable on its own; renderMathPill
// reads it to decide whether a 0/1 may be drawn as a pass/fail glyph.
function isChooserExpr(expr) {
  const e = String(expr || '');
  return e.includes('?') || /\bif\s*\(/i.test(e);
}
function isMoonExpr(expr) { return /^\s*moonphase\s*\(.*\)\s*$/i.test(expr || ''); }
// #983: a BARE convert (the whole expression) rounds for display. Same rule as isMoonExpr above and
// for the same reason: replaceConvert substitutes the converted number back into the expression as
// TEXT before evalMath runs, and the guide promises convert() composes
// ({= convert(weight, kg, lb) * price}) — so rounding anything but a bare call would corrupt the
// arithmetic that follows. A composed expression keeps full precision.
function isConvertExpr(expr) { return /^\s*convert\s*\(.*\)\s*$/i.test(expr || ''); }

// 4 significant figures, not N decimal places. Two decimals reads fine at 289.68 and destroys
// `1 in -> m`, printing 0.03 for 0.0254. Significant
// figures are scale-independent, so a small conversion survives.
//
// Two escapes, both toward MORE precision, never less:
//   * a whole number is already exact and prints plainly (1000 m -> km is `1`, not `1.000`);
//   * a magnitude outside fixed notation would come back as `1.609e+5`, so it falls through to the
//     full-precision formatter rather than rounding away integer digits.
function formatConvertResult(n) {
  if (typeof n !== 'number' || !isFinite(n)) return formatMathResult(n);
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = n.toPrecision(4);
  return /e/i.test(s) ? formatMathResult(n) : s;
}

function formatMathDisplay(v, expr, fmt) {
  // #946: a plain-number result groups thousands (and honors a per-pill fmt); dates/moon are their
  // own display forms and never group.
  return isMoonExpr(expr) ? moonGlyph(v)
    : isDateExpr(expr) ? formatEpochDays(v)
    // #983: the conversion default yields to an explicit per-pill decimals (#946) — that is the user
    // stating a precision. A fmt carrying only a prefix/suffix is not a precision, so it still gets
    // the default, and keeps its affixes.
    // #1175: an explicit SIGFIGS is equally the user stating a precision, so it yields to that too.
    // E.g. convert(12.4, mg, g) defaults to 0.01240 (exactly 4 s.f.) and an
    // author who says 3 s.f. gets 0.0124.
    : (isConvertExpr(expr) && !(fmt && (Number.isInteger(fmt.decimals) || Number.isInteger(fmt.sigfigs) || fmt.time)))
      ? (fmt?.prefix || '') + groupThousands(formatConvertResult(v)) + (fmt?.suffix || '')
    : formatNumDisplay(v, fmt);
}

// #1694: float noise is snapped where it is MADE, relative to the operands that made it, never by
// absolute size at display (that printed Planck's 6.626e-34 as 0). A result under 1e-12 of its
// operands' scale is cancellation dust (0.1+0.2-0.3, sin(pi)); 1e-12 is the 12 s.f. the comparison
// snap in evalMath uses, so a pill and a comparison agree on what is zero.
function noiseSnap(r, scale) {
  return isFinite(scale) && Math.abs(r) <= 1e-12 * Math.abs(scale) ? 0 : r;
}
function snappedSum(vals) {
  return noiseSnap(vals.reduce((a, b) => a + b, 0), vals.reduce((a, b) => a + Math.abs(b), 0));
}

import { formatMathResult, formatCellValue } from '../../core/format.mjs';

// #946: DISPLAY-only number formatting — thousands separators by default, plus an optional
// per-pill format (fixed decimals / prefix / suffix). It is NEVER the value written back into
// node.text: formatMathResult stays the canonical, separator-free formatter that table recompute
// serializes (a grouped "840,000" persisted into a cell would stop re-parsing as a number). Used
// only at the render sinks — math + variable pills and base number cells — so a big number reads
// "840,000", a money model "$1,200.00", a mass "12 kg". `fmt` = { decimals?, prefix?, suffix? }.
function groupThousands(s) {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s);
  if (!m) return s;   // ∞ / NaN / already-formatted → untouched
  return m[1] + m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (m[3] || '');
}
function formatNumDisplay(n, fmt) {
  if (typeof n !== 'number' || !isFinite(n)) return formatMathResult(n);   // ∞ / NaN / non-number
  // #1666: an h:mm display is a different shape, not a precision, so it wins over decimals/sigfigs
  if (fmt?.time) return (fmt.prefix || '') + formatDuration(n) + (fmt.suffix || '');
  let body;
  if (fmt && Number.isInteger(fmt.decimals) && fmt.decimals >= 0 && Math.abs(n) < 1e15) {
    // #1868: round as roundto does (snapped, half away from zero), not toFixed's binary value, so 2.675
    // at 2 decimals shows 2.68 like roundto(2.675, 0.01), and -0.4 at 0 shows 0, not -0. Past 15 digits
    // the snap would itself cut a digit, so toFixed keeps those.
    const d = Math.min(fmt.decimals, 20), p = 10 ** d, s = n * p;
    body = (Math.abs(s) < 1e15 ? roundHalfAway(snap15(s)) / p : n).toFixed(d);
  } else if (fmt && Number.isInteger(fmt.sigfigs)) {
    // #1175: SIGNIFICANT figures, the scale-independent sibling of decimals. Trailing zeros are KEPT
    // (2.5 at 3 s.f. is "2.50") for the same reason an explicit decimals keeps them: the author asked
    // for exactly that many, and in significant figures a trailing zero IS the precision claim.
    body = fmt.sigfigs >= 1 && fmt.sigfigs <= 100 ? n.toPrecision(fmt.sigfigs) : formatMathResult(n);   // a file's fmt record is unchecked; toPrecision throws outside 1..100
    if (/e/i.test(body)) body = formatMathResult(n);   // an exponent is never shown to the user
  } else {
    body = formatMathResult(n);
  }
  return (fmt?.prefix || '') + groupThousands(body) + (fmt?.suffix || '');
}
// Pure: build a lean fmt record from the math dialog's three text fields (or null when all blank),
// so an ordinary math pill carries no fmt. Decimals must be a non-negative integer 0-20.
// #1175: `sigfigs` is a 4th POSITIONAL param so the three existing 3-arg call shapes keep working
// byte-identically. Significant figures and decimal places are alternatives, never a pair: the
// dialogs blank one when the other is typed (`exclusiveWith`), so a record carries at most one.
// If both somehow arrive, DECIMALS WINS and sigfigs is dropped, which preserves every record that
// exists today. That branch is unreachable through the UI; it is belt-and-braces for an imported or
// hand-edited OPML.
// #1666: `time` (the h:mm checkbox) is a 5th positional param for the same reason.
function parseNumFmt(decimals, prefix, suffix, sigfigs, time) {
  const fmt = {};
  const d = String(decimals ?? '').trim();
  if (d !== '') { const n = Number(d); if (Number.isInteger(n) && n >= 0 && n <= 20) fmt.decimals = n; }
  const sf = String(sigfigs ?? '').trim();
  // 1..15: toPrecision accepts 1..100, but past ~15 digits a double is only reporting float noise.
  if (sf !== '' && !Number.isInteger(fmt.decimals)) {
    const n = Number(sf); if (Number.isInteger(n) && n >= 1 && n <= 15) fmt.sigfigs = n;
  }
  const p = String(prefix ?? ''); if (p) fmt.prefix = p;
  const s = String(suffix ?? ''); if (s) fmt.suffix = s;
  if (time === true || time === 'true') fmt.time = true;
  return Object.keys(fmt).length ? fmt : null;
}

// A resolved variable value is a number (formula var) or a string (random pick).
// Use this — not formatMathResult directly — anywhere a varMap value is displayed,
// or a pick's text value renders as "NaN".
function formatVarValue(v) { return typeof v === 'string' ? v : formatNumDisplay(v); }   // #946: group thousands

function mathKey() { return 'x' + Math.random().toString(36).slice(2, 9); }
