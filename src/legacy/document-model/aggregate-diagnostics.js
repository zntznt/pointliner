
// #889: did the expandAggExpr pre-pass INTRODUCE a deterministic #ERR into an expression that
// did not already carry the sentinel? That happens when a cross-dimension convert() (a length
// to a mass) has no answer, so replaceConvert substitutes #ERR. This is the signal that a
// {= …} is a REAL calculation that errors — it should promote to a loud #ERR pill on every
// path (the doc-promised behavior), distinct from prose that merely is not math (stays literal).
// The `!raw.includes('#ERR')` guard keeps a body that literally typed the sentinel out of the pill
// path. Pure; classifyBraceBody + makeMathResult call it so classify and promote agree (lockstep).
function mathPrepassErrs(expr) {
  const raw = String(expr || '');
  if (!raw || raw.includes('#ERR')) return false;
  const pre = expandAggExpr(raw, null);
  return typeof pre === 'string' && pre.includes('#ERR');
}

// #557: the prop name of the FIRST rollup in `expr` whose scope matched ZERO values, or null. A
// sum/avg of nothing is 0, pixel-identical to a genuine computed 0, so a pill pointed at the wrong
// subtree (or a typo'd prop) shows a confident wrong number. count() stays excluded in both modes:
// 0 IS its honest answer.
//
// `opts.extrema` (#1171) additionally matches min/max, and exists because the two callers want
// different answers:
//   - DISPLAY (the math pill's cue) opts IN: ±∞ ("Top mark -∞") is visibly odd but tells the
//     reader nothing to DO, while the cue names both causes. Visible is not the
//     same as actionable.
//   - CHECKS keep the default (false), so min/max over an empty scope stay VACUOUSLY TRUE, which is
//     the standard convention and the recorded intent. Widening this for checks would silently turn
//     `max(score) <= 100` from a pass into an error state, which is a semantic change, not a cue.
// Pure; mirrors the parse in expandAggExpr so detection and computation agree on scope/depth.
function firstEmptyRollup(expr, node, opts = {}) {
  const fns = opts.extrema ? 'sum|avg|min|max' : 'sum|avg';
  expr = foldAggCase(expr);
  if (!expr || !new RegExp(`\\b(?:${fns})\\s*\\(`).test(expr)) return null;
  const re = new RegExp(`\\b(?:${fns})\\s*\\(\\s*([A-Za-z_]\\w*)\\s*(?:,\\s*(self|children|subtree|\\d+)\\s*)?\\)`, 'g');
  let m;
  while ((m = re.exec(String(expr)))) {
    // min(price, 2) compares two scalars; only a word can scope an extremum.
    if (/^(?:min|max)/.test(m[0]) && /^\d+$/.test(m[2])) continue;
    const prop = m[1];
    const depth = m[2] === undefined ? 1 : resolveScopeDepth(m[2]);
    if (depth === null) continue;   // a bad scope is an #ERR concern, not an empty-match one
    // #1656: a column whose values are all PRESENT but unreadable is not empty; that is a partial
    // total ("N not counted"), and "No cost below this point" would be false.
    const any = collectScoped(node || {}, depth).some(c => (c.props || []).some(x =>
      (x.key || '').trim().toLowerCase() === prop.toLowerCase() && String(x.val ?? '').trim() !== ''));
    if (!any) return prop;
  }
  return null;
}

// min/max over a QUOTED SEARCH that matched nothing (#1449). expandAggExpr collapses such a reducer
// to the extremal identity (max → -Infinity, min → +Infinity) exactly as the BARE form does, but
// firstEmptyRollup's regex only matches a bare identifier, so this gives `max("due:overdue", cost)`
// the same "nothing matched" cue its sibling `max(cost)` gets instead of a divide-by-zero message:
// ±Infinity is the identity element here, not n/0.
//
// Keyed on the SIGN, which is what makes this safe: an empty max can only be -Infinity and an empty
// min only +Infinity, so a genuine n/0 of the opposite sign is not claimed. Returns the rolled-up
// property so the existing cue can name it, or null. Pure + Node-testable.
function emptyExtremalProp(expr, value) {
  if (value !== Infinity && value !== -Infinity) return null;
  const fn = value === -Infinity ? 'max' : 'min';
  const m = new RegExp('\\b' + fn + '\\s*\\(\\s*"[^"]*"\\s*,\\s*([A-Za-z_]\\w*)\\s*(?:,[^)]*)?\\)').exec(foldAggCase(expr));
  return m ? m[1] : null;
}

// The min/max DEPTH GAP, made actionable rather than closed. `sum(cost, 2)` reaches two levels down;
// `min(cost, 2)` cannot mean that, because `min(a, b)` is evalMath's numeric variadic and that
// spelling is already taken (#448). So min/max accept WORD scopes only, and someone who writes
// min(cost, 2) expecting a depth gets a bare #ERR with nothing to go on: the numeric reading failed
// because `cost` is a child PROPERTY, not a number in scope, and nothing said so.
//
// This detects exactly that state so the error can name the trap and the door. It fires only when
// the numeric reading ALREADY failed and the depth reading is the plausible one (something below
// really does carry the property), so a working `min(hp, 10)` never reaches it.
//
// DELIBERATELY NOT CLOSED by making the numeric argument mean depth when the identifier does not
// resolve. That rule is available and looks free -- it changes only expressions that are errors
// today -- but it makes the meaning depend on what happens to be declared: a working min(cost, 2)
// depth rollup would flip silently to the two-value min the day someone adds `{cost := 7}` to that
// point. A missing capability is better than a formula that changes answer behind you (P1).
// Returns the property name, or null. Pure.
function depthExtremalProp(expr, node, scope = null) {
  const m = /\b(?:min|max)\s*\(\s*([A-Za-z_]\w*)\s*,\s*(\d+)\s*\)/.exec(foldAggCase(expr));
  if (!m) return null;
  if (resolveScopeDepth(m[2]) === null) return null;     // 0 is not a depth; `self` spells that
  const prop = m[1];
  const v = scope ? scope[prop] : undefined;             // the numeric reading computes -> not this trap
  if (typeof v === 'number' && isFinite(v)) return null;
  // Look at the WHOLE subtree, not the depth that was typed: props sitting deeper than the number
  // asked for are the same mistake, and the tip points at `subtree` either way.
  return collectScoped(node || {}, Infinity).some(c => childPropNumber(c, prop) !== null) ? prop : null;
}

// #1200: an empty rollup ({= sum(fee)} that matched no `fee` property) has two distinguishable
// causes, and only one is a typo. "No child has a `fee` property" is a name/scope mistake. But if the
// children COMPUTE their values with pills (a `{= words * rate}` on each row) and simply never stored
// a `fee` PROPERTY, the cause is that a rollup reads stored properties, not pill results — a real
// dead-end after the engine just did the per-row work. Detect that second state so the cue can name
// it: EVERY scoped child computes a pill (math / declared var / estimate) AND none carries the
// rolled-up property. Every, not some (#1879): one computed Total among plain rows is not "the points
// below compute their values". Pure; same collectScoped scope as firstEmptyRollup so they agree.
function childrenComputePillsNotProp(node, prop, depth = 1) {
  const kids = collectScoped(node || {}, depth);
  if (!kids.length) return false;
  const computes = c => (c.math?.length) || (c.vars?.length) || (c.est?.length);
  if (!kids.every(computes) || !kids.every(c => childPropNumber(c, prop) === null)) return false;
  // #1709: the prop stored DEEPER means those pills are subtotals, and widening the scope is the fix
  return !collectScoped(node || {}, Infinity).some(c => childPropNumber(c, prop) !== null);
}

// #914: a QUOTED query reducer ({= count("q")} / {= sum("q", prop)}) that is subtree-scoped (no
// `, folder` / `, document` widener) on a point with NO descendants can only ever return the
// identity, because there is nothing below it to search — almost always a "dashboard" pill dropped
// on a leaf. That STRUCTURAL emptiness (zero candidate points in scope) is a different fact from
// "candidates exist, none matched" (a legitimate dynamic 0, which deliberately stays silent), so it
// earns a quiet P4 cue instead of a number that reads as broken. Pure (explicit node).
function queryReducerLeaf(expr, node) {
  if (!expr || !node) return false;
  const s = foldAggCase(expr);
  if (!/\b(?:count|sum|avg|min|max)\s*\(\s*"/.test(s)) return false;   // a quoted reducer is present…
  if (/,\s*(?:folder|document|doc)\s*\)/.test(s)) return false;         // …but not one already widened past the subtree
  return collectScoped(node, Infinity).length === 0;                    // …and the node has nothing below it
}

// #950: a words(subtree)/words(children) count on a childless HEADING can only ever count the
// heading's own words — almost always a writer who put the pill on a heading while the prose sits
// in a SIBLING (an outliner mental model a Scrivener refugee won't guess), so the small number reads
// as correct. words(self) is legitimately just this line, so it is excluded. Pure (explicit node).
// Gated to headings: on a childless PARAGRAPH, words(subtree) === words(self) and
// legitimately counts that point's own prose, so firing "nothing below" beside a real, non-zero
// count (e.g. `= 17 nothing below`) would contradict itself.
function wordsScopeLeaf(expr, node) {
  if (!expr || !node) return false;
  if (!/^h[1-6]$/.test(node.type || '')) return false;   // only a heading; prose points self-count
  if (!/\bwords\s*\(\s*(?:subtree|children)\b/i.test(String(expr))) return false;
  return (node.children || []).length === 0;
}

// Pure: an estimate-grade word count of prose — block + inline markdown, artifact tokens,
// links and footnote refs stripped so only readable words count (a link's label counts,
// its token/url does not). A "word" is a run of letters/digits (apostrophes/hyphens
// internal). Node-testable.
function countWords(text) {
  const s = String(text || '')
    .replace(/^[ \t]*(?:#{1,6}|>|\d+\.|[-*+])[ \t]+(?:\[[ xX]\][ \t]*)?/gm, ' ') // heading/quote/list/task markers
    .replace(/\[\[[^\]\n]*?\|([^\]\n]*)\]\]/g, ' $1 ')   // [[…|label]] / [[#id|label]] → keep the label
    .replace(/\[\[[^\]\n]*\]\]/g, ' ')                   // [[type:key]] artifact tokens / bare [[#id]] → drop
    .replace(/\[\^[^\]\n]+\]/g, ' ')                     // [^footnote] refs → drop
    .replace(/!?\[([^\]]*)\]\([^)\n]*\)/g, ' $1 ');      // [text](url) / ![alt](url) → text/alt (drops the url)
  const m = s.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu);
  return m ? m.length : 0;
}

// Pure: word count over a SCOPE of `node`. The scope is the shared depth vocabulary (UXP-159):
//   self     → node's own text only
//   children → direct children only, NOT self (the legacy count-the-parts keyword)
//   subtree  → node's own words PLUS every descendant's (self-inclusive)
//   N (a depth) → node's own words plus descendants down to N levels (self-inclusive)
// The keyword `children` keeps its historical NO-self meaning; a numeric depth is self-inclusive (a
// number reads as "me plus N levels down"), so words(children) and words(1) intentionally differ.
// Per-point notes are EXCLUDED by default (#827 owner decision: a note is annotation about the
// prose, not the prose a writing target measures); `withNotes` opts them back in, spelled
// `words(scope, notes)` at the expr layer. `scope` may be a keyword or a number. Node-testable.
function subtreeWords(node, scope, withNotes = false) {
  if (!node) return 0;
  const own = n => countWords(n.text) + (withNotes ? countWords(n.note) : 0);
  const t = String(scope == null ? '' : scope).trim().toLowerCase();
  if (t === 'self') return own(node);
  if (t === 'children') return (node.children || []).reduce((a, c) => a + own(c), 0);  // legacy: no self
  const depth = resolveScopeDepth(t);
  if (depth === null) return 0;                          // unknown → 0
  return collectScoped(node, depth).reduce((a, c) => a + own(c), own(node));  // subtree / N: self-inclusive
}
