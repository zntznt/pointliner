
// ── meter pills: {meter: value/max} → a segmented bar of a numeric property ──────
// LegendKeeper's Meter Block, for HP / spell slots / stress. A COMPUTED display (like the
// [/] cookie): it reads the render node's properties live, holds no state, is not clickable,
// and renders as a unicode-block bar string — export-safe, DOM-free, pure. The token stays
// verbatim in node.text (no sidecar) and recomputes every render against cookieNode. #648
const METER_FILL = '█', METER_EMPTY = '░', METER_CELLS = 10, METER_POOL_CAP = 10;
// The icon-pool styles: a style word after the ratio draws one FA glyph per unit (filled vs
// dimmed) instead of a bar. `dots`/`boxes` reuse the outline-capable circle/square; the
// thematic words use the solid glyph dimmed for empty (FA Free has no outline for skull etc).
// Capped at METER_POOL_CAP units — a bigger max falls back to the bar so the pool never blows
// out the line (a hp/500 hearts renders the bar, not 500 hearts). #648
const METER_POOL_STYLES = {
  dots: 'fa-circle', boxes: 'fa-square', hearts: 'fa-heart', skulls: 'fa-skull',
  stars: 'fa-star', shields: 'fa-shield', droplets: 'fa-droplet',
};
// Parse a {meter: …} body → {value, max, style} or null. style is 'bar' (default) or a pool
// style keyword. Forms: "hp/hpmax", "hp/20", "8/12", "hp" (→ /100), optionally "hp/5 hearts".
function parseMeter(body) {
  const m = /^meter\s*:\s*(.+)$/is.exec(String(body || '').trim());
  if (!m) return null;
  let spec = m[1].trim(), style = 'bar';
  // an optional trailing style word (space-separated): "hp/5 hearts"
  const sw = /\s+([A-Za-z]+)$/.exec(spec);
  if (sw && Object.prototype.hasOwnProperty.call(METER_POOL_STYLES, sw[1].toLowerCase())) {
    style = sw[1].toLowerCase();
    spec = spec.slice(0, sw.index).trim();
  }
  const ref = (t) => {
    t = t.trim();
    if (t === '') return null;
    if (/^-?\d+(\.\d+)?$/.test(t)) return { kind: 'lit', v: Number(t) };
    if (/^[A-Za-z][\w-]*$/.test(t)) return { kind: 'prop', v: t };
    const vm = t.match(/^\{([A-Za-z][\w.]*)\}$/);
    if (vm) return { kind: 'var', v: vm[1] };
    // #H: a math expression (a function-call shape) is a live value — a writing goal
    // {meter: words(subtree)/1000}, a burn-down {meter: count(is:todo -is:done)/count(…)}, etc.
    // Resolved via evalMath + the aggregate engine in resolveMeter (reuse, no new syntax). The
    // function-call gate keeps hp/{goal}/1000 in their own kinds and leaves prose (no parens) null.
    if (/[A-Za-z_]\w*\s*\(/.test(t)) return { kind: 'expr', v: t };
    return null;
  };
  const slash = spec.indexOf('/');
  if (slash < 0) { const v = ref(spec); return v ? { value: v, max: { kind: 'lit', v: 100 }, style } : null; }
  const value = ref(spec.slice(0, slash)), max = ref(spec.slice(slash + 1));
  return value && max ? { value, max, style } : null;
}
// A pool's fill counts, or null if it should NOT be a pool (max over the cap, or a non-integer/
// non-positive max) — the caller then draws the bar. Pure. The cap is the UI-safety guard: a
// pool never renders more than METER_POOL_CAP icons.
function meterPool(value, max, cap = METER_POOL_CAP) {
  if (!Number.isInteger(max) || max < 1 || max > cap) return null;   // → bar fallback
  const filled = Math.max(0, Math.min(max, Math.round(value)));
  return { filled, empty: max - filled };
}
// Resolve a parsed meter's refs against a node (props read via childPropNumber). Returns
// {value, max} numbers, or null if either side can't resolve to a finite number or max<=0.
function resolveMeter(node, parsed, vars = null) {
  if (!parsed) return null;
  const vmap = () => (vars ??= collectVars());   // optional param so this is Node-testable (like collectVars)
  // collectVars is a flat name → RESOLVED VALUE map (a number for a formula, pick or dice var,
  // a string for a text pick) — NOT a map of records. Reading `.value` / `.rolled` off a number yields
  // undefined (#1451). A text value still yields NaN, which is
  // the correct refusal rather than a wrong bar.
  const varNum = (name) => { const v = vmap()[name]; return v == null ? NaN : Number(v); };
  const val = (r) => {
    if (r.kind === 'lit') return r.v;
    // A bare name is a PROPERTY first — that is what {meter: hp/hpmax} means on a point carrying hp —
    // but it falls back to a VARIABLE of the same name. `{hp := 4}` then `{meter: hp/100}` is what
    // a reader of the guide actually writes (#1451). Property still
    // wins, so a point carrying its own hp is unaffected.
    if (r.kind === 'prop') { const p = childPropNumber(node, r.v); return Number.isFinite(p) ? p : varNum(r.v); }
    if (r.kind === 'var') return varNum(r.v);
    if (r.kind === 'expr') {
      // A live math expression against THIS point's scope: the same aggregate path a {= words(subtree)}
      // pill uses. Guarded so a bad expr or a bare preview node degrades to NaN (→ the {meter?} marker),
      // never a throw.
      try {
        const vrs = vmap();
        const n = evalMath(expandAggExpr(r.v, node, vrs), resolveNodeScope(node, ancestorsOf(node), vrs));
        return n == null ? NaN : n;
      } catch (_) { return NaN; }
    }
    return null;
  };
  const value = val(parsed.value), max = val(parsed.max);
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return null;
  return { value, max };
}
// The bar string: `cells` glyphs, filled = round(value/max * cells) clamped to [0,cells]
// (a value over max clamps to full, a negative to empty). Pure.
function meterBar(value, max, cells = METER_CELLS) {
  if (!(max > 0)) return METER_EMPTY.repeat(cells);
  const filled = Math.max(0, Math.min(cells, Math.round(value / max * cells)));
  return METER_FILL.repeat(filled) + METER_EMPTY.repeat(cells - filled);
}
// The display / export string: bar + the exact count, e.g. "██████░░░░ 8/12". Same string
// in the pill and in flattenArtifacts. Numbers formatted through the math formatter so a
// 8.5/12 reads cleanly and a whole number stays whole.
function formatMeter(value, max) {
  return meterBar(value, max) + ' ' + formatMathResult(value) + '/' + formatMathResult(max);
}
// ── action pills: {HP -= damage} → click-to-apply a mutation to a named stat ──
// The generative/compute engines READ; an action pill WRITES. Unlike a declaration
// ({name := expr}, re-rolled on click) an action MUTATES an existing stat: click
// evaluates the right side against the live scope and writes `target OP rhs` back to
// the stat (a numeric property on this point / an ancestor, else a declared variable).
// A text-recipe pill like {meter: …} — the {…} stays literal in node.text, rendered
// and run live; nothing is frozen. Pure parse; null = not an action body.
//   {HP -= damage} · {gold += 50} · {ammo -= 1} · {HP = HPmax}
const ACTION_RE = /^([A-Za-z_][\w-]*)\s*(\+=|-=|\*=|\/=|=)\s*(\S[\s\S]*)$/;
// One sentence per operator, because they are not one operation (#1573). A single additive
// template reads `{hp *= 2}` as
// "change hp by * 2" and `{hp /= 2}` "change hp by / 2": the word "by" says addition while the sign
// says multiply, and that sentence is the accessible name AND the hover tooltip, in every verbosity
// tier.
// Keyed off ACTION_RE's own operator list; a test ratchets the two together so a sixth operator
// cannot ship reading as arithmetic it does not do.
const ACTION_PHRASE = {
  '=':  (t, v) => `set ${t} to ${v}`,
  '+=': (t, v) => `add ${v} to ${t}`,
  '-=': (t, v) => `subtract ${v} from ${t}`,
  '*=': (t, v) => `multiply ${t} by ${v}`,
  '/=': (t, v) => `divide ${t} by ${v}`,
};
function actionPillDesc(op, target, rhs) {
  const phrase = ACTION_PHRASE[op];
  return phrase ? phrase(target, rhs) : `change ${target} by ${op} ${rhs}`;
}
function parseActionPill(body) {
  const m = ACTION_RE.exec(String(body == null ? '' : body).trim());
  if (!m) return null;
  const [, target, op, rhs] = m;
  // a bare `=` that is really the head of `==` is a comparison, never an assignment.
  if (op === '=' && rhs[0] === '=') return null;
  const r = rhs.trim();
  if (!r) return null;
  // #1359: a TOP-LEVEL `:` in the amount is a conditional's
  // answers, not an amount. `{danger = 5: yes | no}` is a mistyped test (`==` meant), and reading it
  // as an action would produce a live, clickable pill promising "Click to apply: set danger to 5: yes |
  // no" — a typo that MUTATES a variable, which is the worst outcome available to a misread body.
  // Brace-depth-aware, so an amount that legitimately embeds a colon inside a brace is untouched:
  // `{hp -= {roll: #trap}}` still parses. Refusing here covers all three parseActionPill callers.
  if (splitTopLevel(r, ':').length > 1) return null;
  // the amount may embed balanced {…} (a roll, a pick, a query) that resolves at click, like the
  // rest of the engine composes. Reject only an UNBALANCED brace (a stray { or }), so a half-typed
  // amount never renders a live button. // ponytail: depth counter, not a full parser.
  let depth = 0;
  for (const ch of r) { if (ch === '{') depth++; else if (ch === '}' && --depth < 0) return null; }
  if (depth !== 0) return null;
  return { target, op, rhs: r };
}
// The right side of an action, as a number, rolling the GENERATIVE engine when it's there so
// {HP -= 1d6} rolls fresh on every click (engine-1 feeding engine-2, the contest/pick model). A
// dice expression (parseDice, incl. modifiers and variable terms like 1d6+str) or a top-level
// alternation ({gold += 2|4|6}) rolls through rollPickSource; anything else is plain arithmetic
// over props/vars via evalMath + the aggregate pre-pass. Returns a finite number or null.
function actionRhsValue(rhs, node, scope) {
  let expr = rhs;
  // resolve any embedded {…} first (a roll, a pick, a query, a {var} ref) → a brace-free expression,
  // the way {meter: {done}/{goal}} and template glue compose. Rolls happen here, once per click.
  if (expr.includes('{')) expr = expandTemplate(expr, { rules: collectRules(), vars: scope, depth: 0, stack: [] });
  if (parseDice(expr, scope) || splitTopLevel(expr, '|').length > 1) {
    const rolled = Number(rollPickSource(expr, collectRules(), scope));   // one fresh roll of the source
    return Number.isFinite(rolled) ? rolled : null;
  }
  let v = evalMath(expandAggExpr(expr, node, scope), scope);
  // #1862: dice inside arithmetic ({hp -= 2d6*2}) rolls as {= 2d6*2} does, in evalMathLikePill's order
  if (v === null && mathHasDice(expr)) v = evalMath(expandAggExpr(freezeDiceInExpr(expr), node, scope), scope);
  return (v === null || !Number.isFinite(v)) ? null : v;
}
// The value an action pill writes: `current OP rhs`, with the right side resolved through
// actionRhsValue (so a dice/pick rhs rolls). Returns a finite number, or null on an
// unresolvable/invalid input (missing stat, non-numeric, divide-by-zero) so the caller flashes
// WHY (P4). Reuses the exact roll + evalMath + aggregate machinery every other pill uses.
function actionNewValue(act, node, scope) {
  if (!act) return null;
  const rhsVal = actionRhsValue(act.rhs, node, scope);
  if (rhsVal === null || !Number.isFinite(rhsVal)) return null;
  if (act.op === '=') return rhsVal;
  // the stat's current value, read from scope BY KEY: evalMath('hit-points') is a subtraction (#1862)
  const k = act.target.toLowerCase();
  const cur = typeof scope?.[k] === 'number' ? scope[k] : evalMath(act.target, scope);
  if (cur === null || !Number.isFinite(cur)) return null;
  if (act.op === '+=') return cur + rhsVal;
  if (act.op === '-=') return cur - rhsVal;
  if (act.op === '*=') return cur * rhsVal;
  if (act.op === '/=') return rhsVal === 0 ? null : cur / rhsVal;
  return null;
}
// A mutated stat should read cleanly: a whole result stays whole (14, not 14.0000000),
// a fraction collapses float dust (0.3, not 0.30000000000000004). Reused for a property write
// and a variable-expr rewrite alike. Pure.
function formatStatValue(n) {
  return formatCellValue(Number(n));   // #1861: 15 s.f., so gold 12345678901 + 1 is not cut to 12345678900
}
// #1789: a stat property's new value in the shape its old one was typed, the shapes readNumber reads
// (#1733): h:mm stays h:mm, a currency sign, thousands grouping and a trailing % carry over. Pure.
function formatStatLike(raw, n) {
  const s = String(raw ?? '').trim();
  if (parseDuration(s) !== null) return formatDuration(n);
  const v = formatStatValue(n), neg = v.startsWith('-'), cur = (/^[-+]?([$€£¥])/.exec(s) || [])[1] || '';
  const abs = /\d,\d{3}/.test(s) ? (neg ? v.slice(1) : v).replace(/^\d+/, d => d.replace(/\B(?=(\d{3})+$)/g, ',')) : (neg ? v.slice(1) : v);
  return (neg ? '-' : '') + cur + abs + (/%$/.test(s) ? '%' : '');
}
