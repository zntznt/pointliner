

// ═════════════ DOMAIN: Units, lint, appearance, dates & journal ═════════════
// ── units: a declarable conversion table (SR-6 / #875) ────────────────────────
// The calendars/sequences substrate pattern applied to "what is a quantity": a built-in
// ratio table + the doc's own declared units, converted by one evalMath-family primitive
// `convert(x, from, to)`. Multiplicative units only — temperature stays on the affine
// c2f/f2c FNs (an OFFSET conversion a ratio table can't express). No unit-suffix literals
// (`3mi`): that is a new sigil, out by P5; the function form is the in-bounds generalization.
// Each entry: { dim, ratio } to that dimension's base (ratio 1). Names lowercased; the
// value stays a NUMBER end-to-end (convert composes with all math/rollups). Pure.
const BUILTIN_UNITS = {
  // length (base: meter) — factors exact
  m:{dim:'length',ratio:1}, meter:{dim:'length',ratio:1}, meters:{dim:'length',ratio:1},
  km:{dim:'length',ratio:1000}, cm:{dim:'length',ratio:0.01}, mm:{dim:'length',ratio:0.001},
  mi:{dim:'length',ratio:1609.344}, mile:{dim:'length',ratio:1609.344}, miles:{dim:'length',ratio:1609.344},
  yd:{dim:'length',ratio:0.9144}, yard:{dim:'length',ratio:0.9144}, yards:{dim:'length',ratio:0.9144},
  ft:{dim:'length',ratio:0.3048}, foot:{dim:'length',ratio:0.3048}, feet:{dim:'length',ratio:0.3048},
  in:{dim:'length',ratio:0.0254}, inch:{dim:'length',ratio:0.0254}, inches:{dim:'length',ratio:0.0254},
  // area (base: square meter), #1656: acreage, floor plans and plots are everyday quantities
  m2:{dim:'area',ratio:1}, sqm:{dim:'area',ratio:1}, km2:{dim:'area',ratio:1e6}, cm2:{dim:'area',ratio:1e-4},
  ha:{dim:'area',ratio:1e4}, hectare:{dim:'area',ratio:1e4}, hectares:{dim:'area',ratio:1e4},
  ft2:{dim:'area',ratio:0.09290304}, sqft:{dim:'area',ratio:0.09290304}, in2:{dim:'area',ratio:0.00064516},
  yd2:{dim:'area',ratio:0.83612736}, mi2:{dim:'area',ratio:2589988.110336},
  acre:{dim:'area',ratio:4046.8564224}, acres:{dim:'area',ratio:4046.8564224},
  // mass (base: kilogram)
  kg:{dim:'mass',ratio:1}, g:{dim:'mass',ratio:0.001}, mg:{dim:'mass',ratio:1e-6},
  lb:{dim:'mass',ratio:0.45359237}, lbs:{dim:'mass',ratio:0.45359237}, pound:{dim:'mass',ratio:0.45359237}, pounds:{dim:'mass',ratio:0.45359237},
  oz:{dim:'mass',ratio:0.028349523125}, stone:{dim:'mass',ratio:6.35029318},
  // volume (base: liter, US)
  l:{dim:'volume',ratio:1}, liter:{dim:'volume',ratio:1}, liters:{dim:'volume',ratio:1},
  ml:{dim:'volume',ratio:0.001}, gal:{dim:'volume',ratio:3.785411784}, gallon:{dim:'volume',ratio:3.785411784}, gallons:{dim:'volume',ratio:3.785411784},
  qt:{dim:'volume',ratio:0.946352946}, pt:{dim:'volume',ratio:0.473176473}, cup:{dim:'volume',ratio:0.2365882365}, cups:{dim:'volume',ratio:0.2365882365},
  // time (base: second) — only fixed-length units; month/year vary, so excluded
  s:{dim:'time',ratio:1}, sec:{dim:'time',ratio:1}, second:{dim:'time',ratio:1}, seconds:{dim:'time',ratio:1},
  min:{dim:'time',ratio:60}, minute:{dim:'time',ratio:60}, minutes:{dim:'time',ratio:60},
  hr:{dim:'time',ratio:3600}, hour:{dim:'time',ratio:3600}, hours:{dim:'time',ratio:3600},
  day:{dim:'time',ratio:86400}, days:{dim:'time',ratio:86400}, week:{dim:'time',ratio:604800}, weeks:{dim:'time',ratio:604800},
};
// Parse the units-declaration text into a resolved table (the dialog's core). Each non-empty
// line is one of:  "name" → a NEW base unit (ratio 1, its own new dimension named after it);
// "name = N ref" → 1 name = N of ref, so ratio = N·ratio[ref] and dim = dim[ref] (ref must
// already resolve — a built-in or an earlier line, so leagues extend built-in length, gp/sp/cp
// chain from a bare base). Case-insensitive; `#` comments and blanks skipped; a malformed line
// is skipped with a warning (P4), never a throw. Pure (builtins injected). Returns
// { value: {name:{dim,ratio}}, warnings:[…] }.
function parseUnitDecls(text, builtins = BUILTIN_UNITS) {
  const table = Object.create(null), warnings = [];
  const look = n => table[n] || builtins[n] || null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const m = line.match(/^([A-Za-z][\w]*)\s*(?:=\s*(.+))?$/);
    if (!m) { warnings.push('Skipped (not a unit line): ' + line); continue; }
    const name = m[1].toLowerCase();
    if (m[2] === undefined) { table[name] = { dim: name, ratio: 1 }; continue; }  // bare → new base
    const rhs = m[2].trim().match(/^(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s+([A-Za-z][\w]*)$/i);
    if (!rhs) { warnings.push('"' + line + '": use "name = number unit", like "gp = 10 sp"'); continue; }
    const n = parseFloat(rhs[1]), ref = look(rhs[2].toLowerCase());
    if (!(n > 0)) { warnings.push('"' + line + '": the multiple must be a positive number'); continue; }
    if (!ref) { warnings.push('"' + line + '": unknown unit "' + rhs[2] + '" (define it above, or use a built-in)'); continue; }
    const ratio = n * ref.ratio;
    if (!(Number.isFinite(ratio) && ratio > 0)) { warnings.push('"' + line + '": the multiple is too large or too small to convert with'); continue; }
    table[name] = { dim: ref.dim, ratio };
  }
  return { value: table, warnings };
}
// The doc's live table: built-ins + declared units (a doc name wins on a tie — the packVars
// precedent). normalizeUnits re-validates a loaded/tampered root.units so a hostile <_units>
// can never inject a NaN/negative ratio.
function unitTable(rootNode = (typeof root !== 'undefined' ? root : null)) {
  const u = rootNode && rootNode.units;
  return (u && typeof u === 'object') ? { ...BUILTIN_UNITS, ...u } : { ...BUILTIN_UNITS };
}
function normalizeUnits(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of Object.keys(raw)) {
    const e = raw[k];
    if (e && typeof e === 'object' && typeof e.dim === 'string' && Number.isFinite(e.ratio) && e.ratio > 0)
      out[String(k).toLowerCase()] = { dim: e.dim, ratio: e.ratio };
  }
  return Object.keys(out).length ? out : null;
}
// The built-in base unit of each built-in dimension (the ratio-1 anchor), so unitsToText can
// name a reconstructed derived unit against the right base. Custom dimensions carry their own
// ratio-1 base in root.units.
const UNIT_DIM_BASE = { length: 'm', area: 'm2', mass: 'kg', volume: 'l', time: 's' };
// Reconstruct editable declaration text from a resolved table (the dialog's round-trip, the
// calendarToText precedent — canonical, not byte-identical: a chain gp=10 sp reads back as
// gp = 100 cp, mathematically identical). A ratio-1 unit in a NEW dimension is a bare base
// line; everything else is "name = ratio base". Insertion order (bases first) is preserved.
function unitsToText(units) {
  if (!units || typeof units !== 'object') return '';
  const customBase = {};
  for (const [name, e] of Object.entries(units)) if (e.ratio === 1 && !customBase[e.dim]) customBase[e.dim] = name;
  const lines = [];
  for (const [name, e] of Object.entries(units)) {
    const base = UNIT_DIM_BASE[e.dim] || customBase[e.dim];
    if (e.ratio === 1 && !UNIT_DIM_BASE[e.dim] && customBase[e.dim] === name) lines.push(name);   // a new base
    else if (base && base !== name) lines.push(name + ' = ' + e.ratio + ' ' + base);
    else lines.push(name);
  }
  return lines.join('\n');
}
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
