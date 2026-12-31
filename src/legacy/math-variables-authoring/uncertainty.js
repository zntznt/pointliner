
// ─── uncertainty fields (B2) ─────────────────────────────────────────────────
// A distribution can't ride evalMath (which ALWAYS returns a NUMBER — a load-bearing
// invariant), so the estimate artifact has its OWN tiny Monte-Carlo sampler. An
// estimate is authored as an uncertain expression — `lo to hi` (a 90% CI →
// lognormal), `normal(m,s)`, `uniform(lo,hi)`, scalars, + − × ÷, and (Phase 2)
// sum/avg(prop) over children's uncertain properties. The record is tiny —
// {key, expr, seed} — and reproducible: re-sampling from the same seed gives the
// same samples, so the pill is stable across renders, a shared C1 snapshot
// reproduces the exact estimate, and a click just picks a new seed. N≈1000 samples
// is sub-ms, so we never store the array. ALL cores below are pure + Node-testable.
const EST_N = 1000;
const SPARK_RAMP = '▁▂▃▄▅▆▇█';
const EST_Z95 = 1.6448536269514722;   // one-sided 95th-percentile z-score

// mulberry32 — a tiny seedable PRNG so sampling is deterministic per pill (NOT
// Math.random, which would re-shape the distribution on every render).
function rngFromSeed(seed) {
  let a = (seed >>> 0) || 1;
  const draw = function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  draw.preview = probe => {
    const saved = a;
    try { return probe(); }
    finally { a = saved; }
  };
  return draw;
}
function estNewSeed() { return (Math.random() * 0x100000000) >>> 0; }

// A standard-normal draw (Box–Muller: two uniforms → one gaussian).
function estGaussian(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function meanOfSamples(arr) {
  if (!arr || !arr.length) return 0;
  let s = 0; for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}
// `lo to hi` → a lognormal whose 5th/95th percentiles are lo/hi (positive bounds);
// degenerates to a normal with the same CI when a bound is ≤ 0 (log undefined).
function sampleLogNormalCI(lo, hi, n, rng) {
  const out = new Array(n);
  if (lo > hi) [lo, hi] = [hi, lo];   // #1869: {10 to 5} is the same range as {5 to 10}, so the same curve
  if (lo > 0 && hi > 0 && hi > lo) {
    const mu = (Math.log(lo) + Math.log(hi)) / 2;
    const sigma = (Math.log(hi) - Math.log(lo)) / (2 * EST_Z95);
    for (let i = 0; i < n; i++) out[i] = Math.exp(mu + sigma * estGaussian(rng));
  } else {
    const mean = (lo + hi) / 2;
    const sd = Math.abs(hi - lo) / (2 * EST_Z95);
    for (let i = 0; i < n; i++) out[i] = mean + sd * estGaussian(rng);
  }
  return out;
}

// Tokenize an uncertain expression, or null on an unknown char / malformed number.
function tokenizeUncertain(s) {
  const toks = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if ((c >= '0' && c <= '9') || c === '.') {
      let j = i + 1;
      while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j++;
      const num = s.slice(i, j);
      if (!/^\d+(\.\d+)?$|^\.\d+$/.test(num)) return null;
      toks.push({ t: 'num', v: parseFloat(num) });
      i = j; continue;
    }
    if (/[a-z_]/.test(c)) {
      let j = i + 1;
      while (j < s.length && /[a-z0-9_]/.test(s[j])) j++;
      toks.push({ t: 'word', v: s.slice(i, j) });
      i = j; continue;
    }
    if ('+-*/(),'.includes(c)) { toks.push({ t: c }); i++; continue; }
    return null;
  }
  return toks;
}

// Parse an uncertain expression into an AST, or null if malformed. Precedence,
// loosest first: `to` (CI constructor) < +,− < *,/ < unary − < atom. A bare word
// is valid ONLY as the keyword `to`, a constructor name, a sum/avg argument, or —
// when a `vars` map is supplied (SR-7 / #876) — a declared variable that resolves in
// it (a scalar broadcasts across the sample array at sample time). Unknown words still
// fail to null, so `{note to self}` never promotes and the #ERR gate is preserved.
function parseUncertain(expr, vars = null) {
  const s = String(expr == null ? '' : expr).toLowerCase()
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  if (!s.trim()) return null;
  const toks = tokenizeUncertain(s);
  if (!toks) return null;
  let pos = 0;
  const peek = () => toks[pos];
  const at = (k) => peek() && peek().t === k;
  const isWord = (w) => peek() && peek().t === 'word' && peek().v === w;

  function pTo() {
    const lo = pAdd();
    if (lo == null) return null;
    if (isWord('to')) { pos++; const hi = pAdd(); return hi == null ? null : { k: 'to', lo, hi }; }
    return lo;
  }
  function pAdd() {
    let left = pMul();
    if (left == null) return null;
    while (at('+') || at('-')) {
      const op = toks[pos++].t;
      const right = pMul();
      if (right == null) return null;
      left = { k: 'bin', op, left, right };
    }
    return left;
  }
  function pMul() {
    let left = pUnary();
    if (left == null) return null;
    while (at('*') || at('/')) {
      const op = toks[pos++].t;
      const right = pUnary();
      if (right == null) return null;
      left = { k: 'bin', op, left, right };
    }
    return left;
  }
  function pUnary() {
    if (at('-')) { pos++; const a = pUnary(); return a == null ? null : { k: 'neg', a }; }
    if (at('+')) { pos++; return pUnary(); }
    return pAtom();
  }
  function pAtom() {
    const tk = peek();
    if (!tk) return null;
    if (tk.t === 'num') { pos++; return { k: 'num', v: tk.v }; }
    if (tk.t === '(') { pos++; const e = pTo(); if (e == null || !at(')')) return null; pos++; return e; }
    if (tk.t === 'word') {
      if (toks[pos + 1] && toks[pos + 1].t === '(') {       // a function call
        const name = tk.v; pos += 2;
        if (name === 'normal' || name === 'uniform') {
          const a = pTo(); if (a == null || !at(',')) return null; pos++;
          const b = pTo(); if (b == null || !at(')')) return null; pos++;
          return { k: name, a, b };
        }
        if (name === 'sum' || name === 'avg') {
          if (!at('word')) return null;
          const prop = toks[pos++].v;
          let depth = 1;                                    // UXP-159: default = direct children
          if (at(',')) {                                    // optional depth scope: sum(cost, subtree) / sum(cost, 2)
            pos++;
            if (!at('word')) return null;
            depth = resolveScopeDepth(toks[pos++].v);
            if (depth === null) return null;                // bad scope → whole expr fails to parse (→ #ERR path)
          }
          if (!at(')')) return null; pos++;
          return { k: 'agg', fn: name, prop, depth };
        }
        return null;                                        // unknown function
      }
      // a bare word (incl. stray `to`): a declared variable when `vars` resolves it,
      // else null (unknown → the whole expr fails to parse, the #ERR/no-promote gate).
      // hasOwnProperty (not `in`) so a plain-object vars map never reads `constructor` etc.
      // off the prototype as a phantom variable.
      // #952: a DISTRIBUTION variable is not in the resolved map (it is not a number), so the
      // sibling lane is consulted too — otherwise {cost * 2} would fail to parse for the very
      // variable it was declared to serve.
      if (vars && (Object.prototype.hasOwnProperty.call(vars, tk.v) || varDistRec(vars, tk.v))) { pos++; return { k: 'var', name: tk.v }; }
      return null;
    }
    return null;
  }

  // Guard the recursive descent (#529): a pathologically nested body ({((((…1 to 2…))))} or
  // deep normal(normal(…))) overflows the stack; uncaught, the RangeError would propagate through
  // estParts → makeEstRoll → sampleUncertain and blank the whole render (and re-throw on every
  // reopen). Match evalMath's null-on-malformed contract so a bad est body fails visibly as #ERR / no-promote.
  try {
    const ast = pTo();
    return (ast != null && pos === toks.length) ? ast : null;
  } catch (_) { return null; }
}

// Read a child point's uncertain property value (the raw expression string), or
// null when absent — the B2 analogue of B1's childPropNumber (strings, not numbers).
function estChildPropExpr(node, prop) {
  const p = (node && node.props || []).find(x => (x.key || '').trim().toLowerCase() === String(prop).toLowerCase());
  if (!p) return null;
  const v = String(p.val == null ? '' : p.val).trim();
  return v || null;
}

// Sample an AST node → a length-n array. Distributions zip element-wise under
// + − × ÷; scalars broadcast. `node` is the point being rendered, so sum/avg
// aggregate over its direct children's uncertain properties (Monte-Carlo rollup).
// `vars` (SR-7 / #876) is the resolved doc variable map: a `var` node broadcasts its
// numeric value across the array (a scalar, like `num`); a non-numeric/text var fills
// NaN so the estimate reads #ERR — the same type-safety contract math variables follow.
const _distSampleStack = new Set();   // #952 cycle guard: distribution records currently expanding
function sampleUncAst(ast, n, rng, node, vars) {
  switch (ast.k) {
    case 'num': return new Array(n).fill(ast.v);
    case 'var': {
      // #952: a distribution variable expands to ITS OWN draw, derived from the declaration's
      // stored seed. That is the entire correlation mechanism: two readers of one declaration
      // build the identical array, so {cost} and {cost * 2} move together element-wise, while
      // two independent {5 to 10} pills keep their own seeds and stay uncorrelated.
      const rec = varDistRec(vars, ast.name);
      if (rec && rec.expr) {
        // A distribution may reference another (the natural use: {total := base to base * 2}),
        // so guard the descent — a self- or mutual reference fills NaN and reads #ERR rather
        // than recursing forever.
        if (_distSampleStack.has(rec)) return new Array(n).fill(NaN);
        _distSampleStack.add(rec);
        try {
          const sub = parseUncertain(rec.expr, vars);
          if (sub) return sampleUncAst(sub, n, rngFromSeed((rec.seed >>> 0) || 1), node, vars);
          return new Array(n).fill(NaN);
        } finally { _distSampleStack.delete(rec); }
      }
      const v = vars && vars[ast.name];
      const num = (typeof v === 'number' && Number.isFinite(v)) ? v : NaN;
      return new Array(n).fill(num);
    }
    case 'neg': return sampleUncAst(ast.a, n, rng, node, vars).map(x => -x);
    case 'bin': {
      const L = sampleUncAst(ast.left, n, rng, node, vars);
      const R = sampleUncAst(ast.right, n, rng, node, vars);
      const out = new Array(n);
      for (let i = 0; i < n; i++) {
        const a = L[i], b = R[i];
        out[i] = ast.op === '+' ? a + b : ast.op === '-' ? a - b : ast.op === '*' ? a * b : a / b;
      }
      return out;
    }
    case 'to':
      return sampleLogNormalCI(meanOfSamples(sampleUncAst(ast.lo, n, rng, node, vars)),
                               meanOfSamples(sampleUncAst(ast.hi, n, rng, node, vars)), n, rng);
    case 'normal': {
      const m = meanOfSamples(sampleUncAst(ast.a, n, rng, node, vars));
      const sd = meanOfSamples(sampleUncAst(ast.b, n, rng, node, vars));
      const out = new Array(n);
      for (let i = 0; i < n; i++) out[i] = m + sd * estGaussian(rng);
      return out;
    }
    case 'uniform': {
      const lo = meanOfSamples(sampleUncAst(ast.a, n, rng, node, vars));
      const hi = meanOfSamples(sampleUncAst(ast.b, n, rng, node, vars));
      const out = new Array(n);
      for (let i = 0; i < n; i++) out[i] = lo + (hi - lo) * rng();
      return out;
    }
    case 'agg': {
      // UXP-159: gather to the requested depth (default 1 = direct children) via the shared scope,
      // so the uncertain rollup reaches as deep as its plain-number sibling.
      const kids = collectScoped(node || {}, ast.depth == null ? 1 : ast.depth);
      const cols = [];
      for (const c of kids) {
        const raw = estChildPropExpr(c, ast.prop);
        if (raw == null) continue;
        const sub = parseUncertain(raw, vars);              // a child's uncertain prop may reference doc vars too
        if (!sub) continue;
        cols.push(sampleUncAst(sub, n, rng, c, vars));      // child as node → nested rollups resolve
      }
      const out = new Array(n).fill(0);
      for (const col of cols) for (let i = 0; i < n; i++) out[i] += col[i];
      if (ast.fn === 'avg' && cols.length) for (let i = 0; i < n; i++) out[i] /= cols.length;
      return out;
    }
  }
  return null;
}

// THE public sampler: an uncertain expression → a length-n sample array, or null
// if malformed. Deterministic given (expr, seed). node? supplies sum/avg children;
// vars? (SR-7 / #876) is the resolved doc variable map so the expression can reference
// declared variables (a scalar broadcasts across the array).
function sampleUncertain(expr, n, seed, node, vars = null) {
  const ast = parseUncertain(expr, vars);
  if (!ast) return null;
  const rng = rngFromSeed((seed >>> 0) || 1);
  return sampleUncAst(ast, (n | 0) || EST_N, rng, node || null, vars);
}

// Quantile interpolation over an ALREADY-SORTED finite array, `f` a fraction (0..1) (#1101).
// Linear interpolation between the bracketing order statistics. Split out so distSummary can sort
// once and ask three times without paying for three sorts on every pill render, while both entry
// points share one copy of the rule.
function quantileSorted(xs, f) {
  const idx = (xs.length - 1) * f;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? xs[lo] : xs[lo] + (xs[hi] - xs[lo]) * (idx - lo);
}
function distQuantile(samples, p) {
  if (!samples || !samples.length) return null;
  const f = Number(p);
  if (!Number.isFinite(f)) return null;
  const xs = Array.prototype.filter.call(samples, Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return null;
  return quantileSorted(xs, Math.min(1, Math.max(0, f)));
}

// The share of the distribution strictly above / below a threshold, as a PERCENTAGE (0..100) —
// matching pctof/pctchange, which also return percentages rather than fractions, so a reader never
// has to remember which convention this corner uses. Non-finite samples are dropped, like
// distSummary. Strict on both sides, so over + under + (mass exactly at t) == 100.
function distChanceOver(samples, t) {
  if (!samples || !samples.length || !Number.isFinite(Number(t))) return null;
  const xs = Array.prototype.filter.call(samples, Number.isFinite);
  if (!xs.length) return null;
  let n = 0; for (const x of xs) if (x > t) n++;
  return n / xs.length * 100;
}
function distChanceUnder(samples, t) {
  if (!samples || !samples.length || !Number.isFinite(Number(t))) return null;
  const xs = Array.prototype.filter.call(samples, Number.isFinite);
  if (!xs.length) return null;
  let n = 0; for (const x of xs) if (x < t) n++;
  return n / xs.length * 100;
}
