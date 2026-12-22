function formatMathResult(n) {
  if (!isFinite(n)) return n > 0 ? '∞' : n < 0 ? '-∞' : 'NaN';
  // An exact integer prints in full — never round-trip it through toPrecision(10),
  // which truncates the low digits of an integer with >10 significant figures
  // (123456789012 → 123456789000).
  // #1869: exact up to 2^53; past it the low digits are not held, so 15 s.f. (8 s.f. invented digits)
  if (Number.isInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER) return String(n);
  if (Math.abs(n) >= 1e15) return String(parseFloat(n.toPrecision(15)));
  // Round to 10 significant figures to wash out floating-point noise
  const r = parseFloat(n.toPrecision(10));
  if (Number.isInteger(r) && Math.abs(r) < 1e15) return String(r);
  return parseFloat(n.toPrecision(8)).toString();
}
// The value a table formula WRITES into node.text (#1694). formatMathResult's 8 s.f. is a display
// default (#1333) and would cut a saved 1234567.89 to 1234567.9; 15 s.f. is every digit a double holds
// reliably, so any decimal a user can type survives while 0.1+0.2 still saves as 0.3.
function formatCellValue(n) {
  if (!isFinite(n)) return formatMathResult(n);
  return Number.isInteger(n) && Math.abs(n) < 1e15 ? String(n) : String(parseFloat(n.toPrecision(15)));
}
export { formatMathResult, formatCellValue };
