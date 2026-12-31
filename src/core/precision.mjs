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
export { noiseSnap, snappedSum };
