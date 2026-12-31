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

function moonGlyph(phase) {
  if (!isFinite(phase)) return '#ERR';
  const p = ((phase % 1) + 1) % 1;                                   // normalize to [0, 1)
  return ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'][Math.round(p * 8) % 8];
}

// Four significant figures preserve small conversions. Keep whole numbers exact and avoid forcing an exponent.
function formatConvertResult(n) {
  if (typeof n !== 'number' || !isFinite(n)) return formatMathResult(n);
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = n.toPrecision(4);
  return /e/i.test(s) ? formatMathResult(n) : s;
}
function groupThousands(s) {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s);
  if (!m) return s;   // ∞ / NaN / already-formatted → untouched
  return m[1] + m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (m[3] || '');
}

// Display only. Affixes keep the conversion default; explicit precision or duration replaces it.
function formatNumericValue(n, fmt, roundHalfAway, snap15, formatDuration, bareConvert = false) {
  if (bareConvert && !(fmt && (Number.isInteger(fmt.decimals) || Number.isInteger(fmt.sigfigs) || fmt.time)))
    return (fmt?.prefix || '') + groupThousands(formatConvertResult(n)) + (fmt?.suffix || '');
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
    if (/e/i.test(body)) body = formatMathResult(n);   // fall back to the normal display for exponents
  } else {
    body = formatMathResult(n);
  }
  return (fmt?.prefix || '') + groupThousands(body) + (fmt?.suffix || '');
}

// Decimals take priority if both precisions arrive. Blank fields leave no format record.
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

// Random picks are text even when they look numeric.
function formatVarValue(v) { return typeof v === 'string' ? v : groupThousands(formatMathResult(v)); }
export { formatMathResult, formatCellValue, moonGlyph, formatConvertResult, groupThousands, formatNumericValue, parseNumFmt, formatVarValue };
