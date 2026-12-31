// Display hints, not a parser. asdate matches a prefix; moonphase and convert require a closing parenthesis at the end.
function isDateExpr(expr) { return /^\s*asdate\s*\(/i.test(expr || ''); }
function isChooserExpr(expr) {
  const e = String(expr || '');
  return e.includes('?') || /\bif\s*\(/i.test(e);
}
function isMoonExpr(expr) { return /^\s*moonphase\s*\(.*\)\s*$/i.test(expr || ''); }
function isConvertExpr(expr) { return /^\s*convert\s*\(.*\)\s*$/i.test(expr || ''); }
// A chooser returns a quantity even when its condition contains a comparison and it picks 0 or 1.
function isBooleanResult(value, expr) {
  return (value === 0 || value === 1) && !isChooserExpr(expr) && !isMoonExpr(expr) && !isDateExpr(expr)
    && (/(?:[<>]=?|[=!]=)/.test(expr) || /\b(?:and|or|not|xor)\s*\(/i.test(expr));
}
export { isDateExpr, isChooserExpr, isMoonExpr, isConvertExpr, isBooleanResult };
