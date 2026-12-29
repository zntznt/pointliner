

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
import { convertFailKind, convertUnitErrToken, convertUnits, splitArgsTopLevel, replaceConvert } from '../../core/unit-conversion.mjs';
