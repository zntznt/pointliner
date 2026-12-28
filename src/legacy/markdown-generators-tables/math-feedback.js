
// Bare-word evalMath atoms that are NOT document-variable references (they need no
// declaration). Used by mathErrorReason to avoid flagging them as bad refs.
const MATH_CONST_NAMES = new Set(['pi', 'e', 'tau', 'inf', 'infinity', 'today']);

// Classify *why* evalMath(expr, vars) returned null / non-finite, for the
// `#ERR (reason)` surface (UXP-8 table cells, UXP-34 math pills). Pure: inspects the
// value-position identifiers in `expr` against the resolved `vars` map and the set of
// cyclic names. Mirrors evalMath's own rule — an identifier directly followed by `(`
// is a function call, not a variable — so function names need no enumeration.
//   'estimate'    — the expression uses estimate-constructor syntax (lo to hi /
//                   normal( / uniform(), a separate engine that can't ride evalMath
//   'cycle'       — an identifier names a variable caught in a reference cycle
//   'non-numeric' — an identifier names a variable whose value is a string (e.g. a pick)
//   'bad ref'     — an identifier names nothing resolvable (deleted / never declared)
//   ''            — no offending identifier; a generic malformed expression
function mathErrorReason(expr, vars = {}, cycles = new Set(), globalVars = null) {
  const s = String(expr || '');
  // Estimate-constructor syntax (`lo to hi`, normal(…), uniform(…)) is a SEPARATE
  // engine — a distribution can't ride evalMath (number-only). Catch it first so
  // crossing the boundary reads as 'estimate', not 'bad ref' (the `to` looks like
  // an unknown name) or a bare syntax error. Same sniff as estParts.
  if ((/\bto\b/i.test(s) && /\d/.test(s)) || /\b(?:normal|uniform)\s*\(/i.test(s)) return 'estimate';
  // A #ERR sentinel survived the expandAggExpr pre-pass — a deterministic conversion failure
  // (cross-dimension convert(), #889). Name it precisely so the pill does not blame a missing
  // variable (km/kg read as unknown names). Checked before the identifier scan for that reason.
  // #1500: the unknown-unit sentinel is checked FIRST, because it also contains '#ERR' -- the
  // generic arm below would swallow it and report the mismatch wording for a unit that simply
  // is not in the table.
  if (s.includes('#ERR_UNIT')) return 'unknown unit';
  if (s.includes('#ERR_CONVARGS')) return 'convert parts';
  if (s.includes('#ERR_CONVAMT')) return 'convert amount';
  if (s.includes('#ERR')) return 'convert';
  // #1666: an h:mm duration typed inside a formula. evalMath cannot take one (its whitespace-free
  // `c?1:30` is a ternary), so name the door that does: a property value. No `?`, so never a ternary.
  if (!s.includes('?') && /(?:^|[^\w.])\d+:[0-5]\d\b/.test(s)) return 'duration';
  // A distribution reducer aimed at something that is not a distribution (#1101). The identifier
  // scan below would say NOTHING here (the name resolves, and it is a number, so no arm fires).
  // Deliberately scoped to a name that DOES resolve: an unknown name stays 'bad ref',
  // which is the more actionable answer when the real problem is a typo.
  const dre = /\b(?:percentile|chanceover|chanceunder)\s*\(\s*([A-Za-z_]\w*)\s*,/.exec(s);
  if (dre) {
    const id = dre[1].toLowerCase();
    const known = (id in vars) || !!(globalVars && id in globalVars);
    if (known && !varDistRec(vars, id) && !varDistRec(globalVars, id)) return 'not-uncertain';
  }
  // G5: face(c, n) left literal by the pre-pass. A known name with no dice is not a captured roll; a
  // captured roll with a resolvable n asked for a die it does not have. An unknown name or an
  // unresolvable n falls through to the scan below ('bad ref' names the typo).
  const fre = /\bface\s*\(\s*([A-Za-z_]\w*)\s*,\s*([^,()]+?)\s*\)/i.exec(s);
  if (fre) {
    const id = fre[1].toLowerCase();
    const faces = varRollFaces(vars, id) || varRollFaces(globalVars, id);
    if (!faces && ((id in vars) || !!(globalVars && id in globalVars) || varDistRec(vars, id) || varDistRec(globalVars, id))) return 'face-not-roll';
    const n = faces ? evalMath(fre[2], vars) : null;
    if (n !== null && faceAt(faces, n) === null) return 'face-range';
  }
  const re = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g;   // a dotted name (variable-base projection) is ONE identifier
  let m, sawNonNumeric = false, sawBadRef = false, sawLater = false, sawDist = false;
  while ((m = re.exec(s)) !== null) {
    if (/^\s*\(/.test(s.slice(re.lastIndex))) continue;  // followed by '(' → function call, not a var
    const id = m[0].toLowerCase();
    if (MATH_CONST_NAMES.has(id) && !(id in vars)) continue;   // #1695: a declared variable shadows the constant
    if (cycles.has(id)) return 'cycle';                  // cycle is the most specific reason
    if (id in vars) { if (typeof vars[id] === 'string') sawNonNumeric = true; }
    // A DISTRIBUTION variable is declared and correct, it just isn't a number, so it must not read
    // as 'bad ref' (a typo hunt). The boundary is real and stays fenced; only the explanation changes (#952).
    else if (varDistRec(vars, id) || varDistRec(globalVars, id)) sawDist = true;
    // A name absent from the positional scope but present doc-wide is a FORWARD reference (values
    // resolve top to bottom, Stage B), not a typo, so the pill says "declared later, move it up".
    // Only when the caller opts in by passing globalVars.
    else if (globalVars && (id in globalVars)) sawLater = true;
    else sawBadRef = true;
  }
  if (sawBadRef) return 'bad ref';                       // a truly-unknown name is the more actionable fix
  if (sawDist) return 'estimate';                        // #952: declared, but holds a distribution
  if (sawLater) return 'declared later';
  if (sawNonNumeric) return 'non-numeric';
  // LAST, so every more specific arm above still wins: a wrong name inside a wrong-arity call stays
  // 'bad ref', the more actionable fix (#1169).
  if (fnArityProblem(s)) return 'arity';
  return '';
}

// #1169: the argument counts a known math function accepts. FN1/FN2/FN3 are keyed BY arity and one
// name may live in several (log is 1-arg base-10 in FN1 and 2-arg log(x, base) in FN2), so the
// answer is a set, not a number. null = not a fixed-arity function: either an unknown name (that
// is a different mistake, and 'bad ref'/syntax error already covers it) or a variadic.
// The variadic exclusion is BELT-AND-BRACES today: min/max/avg/and/or are handled in the parser's
// own dispatch and are in none of FN1/FN2/FN3, so the `want.length` check below would already
// return null for them. It is kept because the arity dispatch makes exactly the same defensive
// guard (`&& !(name === 'min' || …)`), and because adding a fixed-arity `min` to a table later
// must not turn a legal variadic call into a reported error. The test asserts they are absent
// from the tables, so if that stops being true this line becomes load-bearing and you are told.
const MATH_VARIADIC_NAMES = new Set(['min', 'max', 'avg', 'and', 'or']);
function fnArities(name) {
  const n = String(name || '').toLowerCase();
  if (MATH_VARIADIC_NAMES.has(n)) return null;
  const want = [];
  if (n in FN1) want.push(1);
  if (n in FN2) want.push(2);
  if (n in FN3) want.push(3);
  return want.length ? want : null;
}

// A KNOWN function called with the wrong number of values (#1169). evalMath's arity dispatch
// throws a bare sentinel that cannot tell this from an invented name, hence this separate scan.
// Returns { name, got, want } for the first mismatch, else null. Pure and DOM-free.
function fnArityProblem(expr) {
  const s = String(expr || '');
  const re = /([A-Za-z_]\w*)\s*\(/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const want = fnArities(m[1]);
    if (!want) continue;
    // Count TOP-LEVEL commas inside this call's parens, so a nested call's commas don't inflate it.
    let depth = 0, commas = 0, sawContent = false, i = re.lastIndex - 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) break; }
      else if (c === ',' && depth === 1) commas++;
      else if (depth >= 1 && !/\s/.test(c)) sawContent = true;
    }
    if (i >= s.length) return null;          // unbalanced parens is a syntax error, not an arity one
    const got = sawContent ? commas + 1 : 0;
    if (!want.includes(got)) return { name: m[1].toLowerCase(), got, want };
  }
  return null;
}

// #1169: name the function and a shape that works, in the #1159 house style ("name the fix, not
// just the miss"). `expr` is optional so existing mathReasonPhrase callers keep working unchanged;
// without it the sentence stays true but cannot name the function. The `(a, b, c)` placeholders
// match what the { picker already shows for these names, so one shape convention, not two.
function arityPhrase(expr) {
  const p = expr ? fnArityProblem(expr) : null;
  if (!p) return 'a function given the wrong number of values; check how many each name needs';
  const shapes = p.want.map(n => `${p.name}(${['a', 'b', 'c'].slice(0, n).join(', ')})`).join(' or ');
  // A NOUN phrase, because every caller prefixes it: "This uses …", "This calculation uses …",
  // "Invalid expression: …", "can't evaluate · …". A sentence would read broken after all four.
  const desc = MATH_FN_DESC[p.name] ? ` It is ${MATH_FN_DESC[p.name]}, so write` : ' Write';
  return `${p.name} given ${p.got} value${p.got === 1 ? '' : 's'} where it takes ${p.want.join(' or ')}.${desc} it as ${shapes}`;
}

// A human phrase for a mathErrorReason code, so the math dialog, the check dialog,
// and #ERR pills explain a failure the SAME way (P1/P4 — legible, consistent). ''
// for a generic/unknown code (the caller supplies its own "syntax error" fallback).
// #1500: the unit name rides the sentinel, so the phrase can say which one it did not know.
function unknownUnitPhrase(expr) {
  const m = /#ERR_UNIT_([A-Za-z][\w]*)/.exec(String(expr || ''));
  return (m ? `a unit this document does not know, "${m[1]}"` : 'a unit this document does not know')
    + '. Built-in units cover length, area, mass, volume and time; define your own with /units (File then Custom units),'
    + ' one per line and the base first, like "cp" then "gp = 100 cp"';
}
function mathReasonPhrase(why, expr, name) {
  return why === 'arity' ? arityPhrase(expr)
       : why === 'face-not-roll' ? 'face() given a name that holds no dice. It reads one die of a roll captured in a variable, like c := 2d10, where face(c, 1) is the first die. A roll captured before face() existed needs one re-roll'
       : why === 'face-range' ? 'face() asking for a die the roll does not have. Dice count from 1, so face(c, 1) is the first die and the last is the number of dice it rolled'
       : why === 'not-uncertain' ? 'a plain number where an uncertain value was expected; percentile() and chanceover() only work on a variable declared as a range, like cost := 100 to 200'
       : why === 'estimate'    ? 'an estimate like 5 to 10 (or a variable holding one), which works on its own but not inside a math formula or check. Write it without the = to keep it an estimate, like {cost * 2}'
       : why === 'convert'     ? 'a conversion between two different kinds of units (like a length and a mass), which has no answer'
       // The other half of convert()'s two failures (#1500). The remedy names /units:
       // "cp" then "gp = 100 cp" makes convert(2, gp, cp) answer 200. Base first is the rule the
       // dialog itself enforces (parseUnitDecls: "define it above, or use a built-in").
       : why === 'unknown unit' ? unknownUnitPhrase(expr)
       // The other two convert() failures, each its own sentence: the dimension-mismatch wording is
       // nonsense for a call that never named two dimensions (#1500).
       : why === 'convert parts'  ? 'a convert() with the wrong number of parts: it takes three, the amount, the unit it is in and the unit you want, like convert(10, km, mi)'
       : why === 'convert amount' ? 'a convert() whose amount is not a number: the first part is the value being converted, so check that it resolves, like convert(10, km, mi) or convert(distance, km, mi)'
       : why === 'declared later' ? 'a variable declared later in the document; values resolve top to bottom, so move its declaration above this point'
       // Properties are read from the point itself and the points above it (nodePropVars via
       // resolveNodeScope), never sideways (guide/computing-numbers.md), so the message states that
       // rule with the two remedies that work; "add it as a property" is usually already done (#1159).
       : why === 'bad ref'     ? (name ? `"${name}", ` : '') + 'a name with no value here. A property is read from this point and the points above it, so a value on a sibling is out of scope: move it here or to a parent, or declare it as a variable like {cost := 40} to use it anywhere'
       : why === 'non-numeric' ? 'a value that is not a number (a word or random pick can\'t be used in math)'
       : why === 'cycle'       ? 'a loop where a value depends on itself'
       : why === 'duration'    ? 'a time written like 1:15, which a formula cannot read. Put it on a point as a property, like {prop t: 1:15}, and total it with {= sum(t)}, or write it in hours, like 1.25'
       : '';
}
// #1872: the spreadsheet habits a numerate newcomer brings. Each fails evalMath with no reason of its
// own ('' generic, or 'bad ref' for the x), so without this the cue said "check the formula" or
// lectured on property scope. Only asked about a formula that already failed, so a valid
// max(1,200) is never second-guessed. A noun phrase, like mathReasonPhrase. Pure.
function mathHabitPhrase(expr, why) {
  if (why !== '' && why !== 'bad ref') return null;
  const s = String(expr || '');
  if (/\d\s*[x×]\s*\d/i.test(s)) return 'an x between two numbers. Multiply with *, like 2 * 3';
  if (/[$€£¥]\s*\d/.test(s)) return 'a currency sign, which a formula cannot read. Leave it out, and to show one on the result, open the pill and set its Prefix';
  if (/\d,\d{3}(?!\d)/.test(s)) return 'a thousands comma, which a formula cannot read. Leave it out, like 1200 rather than 1,200';
  if (/\d\s*%(?!\s*[\w(.])/.test(s)) return 'a percent sign, which here means remainder. Write a percentage as a fraction, like 10/100 or 0.1';
  return null;
}
// #1872: the first name in a formula that resolves to nothing, as typed, so a 'bad ref' cue can
// quote it the way the bare-name cue does (No rule or variable named "foo"). The same skips as
// mathErrorReason's scan: a call, a built-in constant, a declared value or distribution. Pure.
function mathUnknownName(expr, vars = {}) {
  const s = String(expr || ''), re = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (/^\s*\(/.test(s.slice(re.lastIndex))) continue;
    const id = m[0].toLowerCase();
    if ((MATH_CONST_NAMES.has(id) && !(id in vars)) || (id in vars) || varDistRec(vars, id)) continue;
    return m[0];
  }
  return null;
}
