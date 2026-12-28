
function evalMath(input, vars = {}, { requireSubtraction = false } = {}) {
  // Pre-process: collapse whitespace, lowercase, map Unicode math symbols
  const s = (input || '')
    .replace(/\s+/g, '')
    .toLowerCase()
    .replace(/π/g, 'pi')
    .replace(/τ/g, 'tau')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/≠/g, '!=');
  if (!s) return null;
  let pos = 0;
  let sawSubtraction = false;
  const peek = () => s[pos] || '';
  const eat  = () => s[pos++];
  const expect = ch => { if (s[pos] !== ch) throw 0; pos++; };

  function number() {
    let n = '';
    while (/[0-9]/.test(peek())) n += eat();
    if (peek() === '.') { n += eat(); while (/[0-9]/.test(peek())) n += eat(); }
    if (!n) throw 0;
    // scientific notation: only when 'e' is followed by digit or sign
    if (peek() === 'e' && /[0-9+\-]/.test(s[pos + 1] || '')) {
      n += eat();
      if (peek() === '+' || peek() === '-') n += eat();
      while (/[0-9]/.test(peek())) n += eat();
    }
    const v = parseFloat(n);
    if (isNaN(v)) throw 0;
    return v;
  }

  // `today` is the one dynamic constant — recomputed per call so a session left
  // open across midnight (or a doc opened the next day without reload) stays current.
  // The static tables (MATH_CONSTS/FN1/FN2/FN3) are hoisted to module scope above.
  const _today = dueDateToday();
  // if() and ?: share this: a NaN condition is no verdict (→ the final isNaN gate → null), as cmp()
  // and and()/or()/not() refuse a NaN operand, instead of silently taking the else branch (#1696).
  const pick = (cond, thenV, elseV) => isNaN(cond) ? NaN : cond ? thenV : elseV;

  function ident() {
    let name = '';
    while (/[a-z0-9_]/.test(peek())) name += eat();
    // Dotted names (variable-base projections: orc.hp, monsters.orc.hp): consume a `.` only
    // when an identifier char follows, so `3.5`, `.5` and a trailing `x.5` keep their
    // meaning (the dot stays unconsumed and the expression fails). A dotted name that is not
    // in `vars` throws → null.
    while (peek() === '.' && /[a-z_]/.test(s[pos + 1] || '')) {
      name += eat();
      while (/[a-z0-9_]/.test(peek())) name += eat();
    }
    // #1695: a declared variable wins over a constant of the same name, as it already does in dice.
    const isVar = peek() !== '(' && name in vars;
    if (!isVar && name === 'today') return _today;            // dynamic — stays current per call
    if (!isVar && name in MATH_CONSTS) return MATH_CONSTS[name];
    // When followed by '(' treat as a function call — don't let a document variable
    // named 'year'/'month'/'day'/etc. shadow a built-in function.
    if (peek() !== '(') {
      // Document variable (no parens). `vars` is the resolved plain null-proto map
      // ({name: number|string}) from collectVars/varMapAt — resolution already happened,
      // so there is no Proxy here. The `typeof v === 'number'` guard below is the real
      // type safety: a string-valued pick var and a missing name both fail to null
      // instead of going NaN downstream.
      if (name in vars) {
        const v = vars[name];
        if (typeof v === 'number') return v;
      }
      throw 0;
    }
    if (name === 'if') {
      // if(cond, then, else) — function form of ternary
      expect('(');
      const cond = ternary();
      expect(',');
      const thenV = ternary();
      expect(',');
      const elseV = ternary();
      expect(')');
      return pick(cond, thenV, elseV);
    }
    if (name in FN1 || name in FN2 || name in FN3 || name === 'min' || name === 'max' || name === 'avg' || name === 'and' || name === 'or') {
      expect('(');
      const args = [];
      if (peek() !== ')') {
        args.push(ternary());
        while (peek() === ',') { eat(); args.push(ternary()); }
      }
      expect(')');
      // #827: dispatch by ARITY, not first-table-wins — a name may be overloaded across tables
      // (log is 1-arg base-10 in FN1 AND 2-arg log(x, base) in FN2). Arg count picks the table;
      // a name present but at the wrong arity falls through to the throw below (still an error).
      if (args.length === 1 && name in FN1) return FN1[name](args[0]);
      if (args.length === 2 && name in FN2) return FN2[name](args[0], args[1]);
      if (args.length === 3 && name in FN3) return FN3[name](args[0], args[1], args[2]);
      if ((name in FN1 || name in FN2 || name in FN3) && !(name === 'min' || name === 'max' || name === 'avg')) throw 0;
      if (args.length < 2) throw 0;
      // #544: avg is a variadic mean beside min/max. Like them, it requires ≥2 args, so the single-
      // bare-identifier child rollup avg(prop) (substituted before evalMath by expandAggExpr) is
      // untouched — avg(2, 4) is the numeric mean, avg(cost) stays the aggregation.
      if (name === 'min' || name === 'max' || name === 'avg')
        return name === 'min' ? Math.min(...args) : name === 'max' ? Math.max(...args) : snappedSum(args) / args.length;
      // and/or — variadic like min/max, returning 0/1 over nonzero-is-true operands.
      // Eager on purpose: operands are pure numbers, there is nothing to short-circuit.
      // A NaN operand propagates (→ the final isNaN gate → null) so a failed
      // sub-expression fails the whole test instead of reading as false.
      if (args.some(a => isNaN(a))) return NaN;
      return (name === 'and' ? args.every(a => a !== 0) : args.some(a => a !== 0)) ? 1 : 0;
    }
    throw 0;
  }

  function atom() {
    if (peek() === '(') { eat(); const v = ternary(); expect(')'); return v; }
    if (/[0-9.]/.test(peek())) return number();
    if (/[a-z]/.test(peek())) return ident();
    throw 0;
  }
  // √ as unary prefix: √9 = 3, √(9+7) = 4
  function unary() {
    if (peek() === '-') { eat(); return -unary(); }
    if (peek() === '+') { eat(); return  unary(); }
    if (peek() === '√') { eat(); return Math.sqrt(unary()); }
    return atom();
  }
  function power() {
    const base = unary();
    if (peek() === '^') { eat(); return Math.pow(base, power()); } // right-assoc
    return base;
  }
  function mulDiv() {
    let v = power();
    for (;;) {
      const op = peek();
      if (op !== '*' && op !== '/' && op !== '%') break;
      eat();
      const r = power();
      v = op === '*' ? v * r : op === '/' ? v / r : ((v % r + r) % r);
    }
    return v;
  }
  function addSub() {
    let v = mulDiv();
    for (;;) {
      const op = peek();
      if (op !== '+' && op !== '-') break;
      eat();
      const w = mulDiv();
      sawSubtraction ||= op === '-';
      v = noiseSnap(op === '+' ? v + w : v - w, Math.max(Math.abs(v), Math.abs(w)));   // #1694
    }
    return v;
  }
  // Comparison: returns 1 (true) or 0 (false). Only one comparison per cmp()
  // call — chaining (a < b < c) is not supported; use ternary for that.
  function cmp() {
    let left = addSub();
    const ch = peek();
    let op = '';
    if ((ch === '>' || ch === '<') ) { op = eat(); if (peek() === '=') op += eat(); }
    else if (ch === '=' && s[pos + 1] === '=') { op = eat() + eat(); }
    else if (ch === '!' && s[pos + 1] === '=') { op = eat() + eat(); }
    if (!op) return left;
    let right = addSub();
    // A NaN side is no verdict (→ the final isNaN gate → null), as and()/or() propagate it.
    if (isNaN(left) || isNaN(right)) return NaN;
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
  // Ternary: cond ? then : else  (right-associative; else branch can itself be a ternary)
  function ternary() {
    const cond = cmp();
    if (peek() !== '?') return cond;
    eat(); // '?'
    const thenV = ternary();
    expect(':');
    const elseV = ternary();
    return pick(cond, thenV, elseV);
  }

  try {
    const result = ternary();
    if (pos !== s.length) return null;   // unconsumed trailing characters
    if (requireSubtraction && !sawSubtraction) return null;
    if (isNaN(result)) return null;
    return result;                        // Infinity/-Infinity are valid results
  } catch (_) { return null; }
}
