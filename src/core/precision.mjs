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

// #1741: a spreadsheet's ROUND (half away from zero), not Math.round's half toward +Infinity.
// round(-2.5) is -3 and round(-0.5) is -1; `+ 0` turns a negative zero into 0.
function roundHalfAway(x) { return (x < 0 ? -Math.round(-x) : Math.round(x)) + 0; }
// #1868: x snapped to 15 s.f. before a half-way test. 0.15 / 0.1 is 1.4999999999999998 and 2.675 * 100
// is 267.49999999999997, so a bare round lands a decimal half on the wrong side (roundto(0.15, 0.1) was
// 0.1, Excel's MROUND 0.2). 15 s.f. is every digit a double holds reliably, the cut formatCellValue uses.
function snap15(x) { return parseFloat(x.toPrecision(15)); }
function roundToStep(x, step) { return step === 0 ? x : roundHalfAway(snap15(x / step)) * step + 0; }

function compareMathNumbers(left, op, right) {
  // A NaN side is no verdict (→ the final isNaN gate → null), as and()/or() propagate it.
  if (Number.isNaN(+left) || Number.isNaN(+right)) return Number.NaN;
  // Compare what the pill shows: formatMathResult prints at most 10 s.f., so snap non-integers to 12
  // (never fewer than their integer digits) to wash out float dust; integers and ±Infinity stay exact.
  const snap = x => Number.isInteger(x) || !isFinite(x) ? x : parseFloat(x.toPrecision(Math.max(12, Math.ceil(Math.log10(Math.abs(x))))));
  left = snap(left); right = snap(right);
  if (op === '>')  return left > right  ? 1 : 0;
  if (op === '>=') return left >= right ? 1 : 0;
  if (op === '<')  return left < right  ? 1 : 0;
  if (op === '<=') return left <= right ? 1 : 0;
  if (op === '==' || op === '!=') return (left === right) === (op === '==') ? 1 : 0;
  throw 0;
}
export { noiseSnap, snappedSum, roundHalfAway, snap15, roundToStep, compareMathNumbers };
