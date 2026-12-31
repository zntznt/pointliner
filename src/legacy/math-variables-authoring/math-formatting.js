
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

import { isDateExpr, isChooserExpr, isMoonExpr, isConvertExpr, isBooleanResult } from '../../core/expression-kind.mjs';
import { formatMathResult, formatCellValue, moonGlyph, formatConvertResult, groupThousands, formatNumericValue, parseNumFmt, formatVarValue } from '../../core/format.mjs';

function formatMathDisplay(v, expr, fmt) {
  return isMoonExpr(expr) ? moonGlyph(v)
    : isDateExpr(expr) ? formatEpochDays(v)
    : formatNumericValue(v, fmt, roundHalfAway, snap15, formatDuration, isConvertExpr(expr));
}

function formatNumDisplay(n, fmt) {
  return formatNumericValue(n, fmt, roundHalfAway, snap15, formatDuration);
}

function mathKey() { return 'x' + Math.random().toString(36).slice(2, 9); }
