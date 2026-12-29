// WHICH of convert()'s two failures happened (#1500). convertUnits collapses them into one null,
// and by the time the message is chosen the call itself is gone (replaceConvert has substituted a
// sentinel), so only this can tell an unknown unit (`convert(10, blorp, kg)`) from a dimension
// mismatch (a length and a mass). Returns null when the units are fine
// (the failure was the VALUE argument, which is not this function's business). Pure.
function convertFailKind(from, to, table) {
  const t = table || {};
  const fn = String(from ?? '').trim().toLowerCase(), tn = String(to ?? '').trim().toLowerCase();
  if (!t[fn]) return { why: 'unit', unit: fn };
  if (!t[tn]) return { why: 'unit', unit: tn };   // the FIRST unknown one is the one to name
  return t[fn].dim === t[tn].dim ? null : { why: 'dim' };
}
// #1500: the sentinel replaceConvert leaves for an unknown unit. It keeps the `#ERR` prefix, so
// every `includes('#ERR')` test in the engine still fires, and carries the offending name so the
// message can say it. The name is fenced to the shape parseUnitDecls accepts, so nothing else a
// user typed can ride into a label; an unfenced one degrades to the bare marker.
function convertUnitErrToken(unit) {
  const u = String(unit || '');
  return /^[A-Za-z][\w]*$/.test(u) ? '#ERR_UNIT_' + u : '#ERR_UNIT';
}
// Same-dimension multiplicative convert; null on unknown unit / dimension mismatch / non-number.
function convertUnits(value, from, to, table) {
  const a = table[String(from).trim().toLowerCase()], b = table[String(to).trim().toLowerCase()];
  if (!a || !b || a.dim !== b.dim || !Number.isFinite(value)) return null;
  return value * a.ratio / b.ratio;
}
// Split on TOP-LEVEL commas only (commas inside nested parens stay). Pure helper for convert().
function splitArgsTopLevel(s) {
  const parts = []; let depth = 0, cur = '';
  for (const ch of String(s)) {
    if (ch === '(') { depth++; cur += ch; }
    else if (ch === ')') { depth--; cur += ch; }
    else if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; }
    else cur += ch;
  }
  parts.push(cur); return parts;
}
// Replace every convert(valueExpr, from, to) with its numeric result (innermost-first, so
// convert(convert(…),…) composes), evaluating the value arg via evalFn (injected → testable).
// A bad convert becomes #ERR so evalMath surfaces the failure (P4). Pure.
function replaceConvert(str, evalFn, table) {
  let s = String(str), guard = 0;
  while (guard++ < 64) {
    const start = s.search(/\bconvert\s*\(/i);
    if (start < 0) break;
    const open = s.indexOf('(', start);
    let depth = 0, close = -1;
    for (let i = open; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') { if (--depth === 0) { close = i; break; } }
    }
    if (close < 0) break;   // unbalanced → leave the rest untouched
    const inner = s.slice(open + 1, close);
    if (/\bconvert\s*\(/i.test(inner)) {   // nested convert in the value arg → resolve it first
      s = s.slice(0, open + 1) + replaceConvert(inner, evalFn, table) + s.slice(close);
      continue;
    }
    // #1500: convert() fails in four ways and reported the fourth for all of them. The marker says
    // which, while the call is still in hand -- once it is substituted the information is gone, and
    // that is exactly why every failure used to borrow the dimension-mismatch sentence. Each marker
    // keeps the `#ERR` prefix, so every `includes('#ERR')` test in the engine still fires.
    const parts = splitArgsTopLevel(inner);
    let repl = '#ERR';                                   // the true cross-dimension mismatch
    if (parts.length !== 3) repl = '#ERR_CONVARGS';      // not three parts
    else {
      const v = evalFn(parts[0].trim());
      if (!(typeof v === 'number' && Number.isFinite(v))) repl = '#ERR_CONVAMT';   // the amount is not a number
      else {
        const r = convertUnits(v, parts[1], parts[2], table);
        if (r !== null) repl = '(' + r + ')';
        else {
          const k = convertFailKind(parts[1], parts[2], table);
          if (k && k.why === 'unit') repl = convertUnitErrToken(k.unit);
        }
      }
    }
    s = s.slice(0, start) + repl + s.slice(close + 1);
  }
  return s;
}
export { convertFailKind, convertUnitErrToken, convertUnits, splitArgsTopLevel, replaceConvert };
