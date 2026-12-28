
// ─── hashtag index ───────────────────────────────────────────────────────────
// Document-wide tag list for the # autocomplete (UXP-10): every #word the hashtag
// renderer (mdInline) would produce, counted across the tree — same sigil rule,
// `#` not preceded by a letter/digit. [[…]] tokens are stripped first so link
// targets ([[#id|…]]) and artifact tokens never read as tags; status keywords
// (#TODO) count deliberately — completing them is useful. Sorted most-used first.
// Blank [[…]] tokens (link/artifact targets) AND the leading org priority marker `[#A]`
// (UXP-109) — the shared pre-pass for every hashtag scan (collectTags index, #tag search,
// has:tag), keeping the three-place lockstep structural rather than by-hand. Length-
// preserving on the priority strip (offset-safe); a bare `.test()` consumer is unaffected.
function tagScanText(text) {
  let t = (text || '').replace(/\[\[[^\]]*\]\]/g, ' ');
  // A #tag inside a {…} body — {count: #tag}, {roll: #tag}, a rule — is a query argument or generator
  // content, never a tag ON the point. Blank braces (innermost-out) so it is not scanned as one. This
  // also closes a LOAD-TIME race: before a {count: #tag} / {roll: #tag} line is tokenised, its literal
  // #tag would make that meta line a member of #tag, so a {roll: #tag} promoting first could draw it.
  let prev; do { prev = t; t = t.replace(/\{[^{}]*\}/g, ' '); } while (t !== prev);
  return t.replace(/^(\s*#\w+\s+)?\[#[A-Za-z]\]/, m => ' '.repeat(m.length));
}
// Does `text` carry `value` as a hashtag? Lifted verbatim out of termMatchesNode's tag branch so
// the rule is pinned on its own before tag inheritance layers on top of it.
//   mirror collectTags: hashtags live in node.text with [[…]] tokens blanked (so link targets never
//   read as tags); word-anchored both sides so #todo never matches #todos. Nested tags are
//   hierarchical: a query for #thread matches #thread AND #thread/torn-letter (the trailing boundary
//   allows a / continuation but not another [\w-] char). `value` may contain / and -, so escape it.
const _tagReCache = new Map();
function tagHit(value, text) {
  // Memoised per tag in a small Map, not a single slot: a query with two tag terms (#a #b)
  // alternates values every node and would thrash one slot straight back to per-node RegExp
  // construction — the exact cost this cache exists to remove (measured 21.9 -> 81.3 ms at 50k
  // before caching). Not /g, so there is no lastIndex to carry between .test calls.
  const key = String(value ?? '');
  let re = _tagReCache.get(key);
  if (!re) {
    if (_tagReCache.size > 32) _tagReCache.clear();   // bound it; 32 distinct tags per epoch is plenty
    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp('(?<![a-zA-Z0-9])#' + esc + '(?![\\w-])', 'i');
    _tagReCache.set(key, re);
  }
  return re.test(text || '');
}
/* Tag inheritance: a tag on a point is in effect for its whole
   subtree, so filing work under a #campaign heading and searching #campaign finds the work, not
   just the heading. On by default — there is no opt-in sigil, because `#tag` gains REACH, not
   notation (P5).

   STATE KEYWORDS NEVER INHERIT. collectTags deliberately counts #TODO/#WAITING as tags (that is how
   #waiting filters by state), but a state describes the point, not the subtree: an inheriting
   #WAITING would drop a whole project into `is:held` and the agenda's held band while none of the
   work is actually blocked. A point's OWN state still matches exactly as before — only an
   ancestor's is stripped, which is why this runs over ancestor text and never over own text. */
let _stateReKey = null, _stateRe = null;
function stripStateTags(text, states) {
  const list = [...(states || [])].filter(Boolean);
  if (!list.length) return text || '';
  // Memoised on the state list. This runs once per node on every tag query, so building the RegExp
  // each time cost 50k constructions per query — measured at 21.9 -> 81.3 ms at 50k before this
  // cache. A /g regex resets lastIndex on .replace, so sharing one instance is safe.
  const key = list.join('\u0000');
  if (key !== _stateReKey) {
    const esc = list.map(s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    _stateRe = new RegExp('(?<![a-zA-Z0-9])#(?:' + esc + ')(?![\\w-])', 'gi');
    _stateReKey = key;
  }
  return (text || '').replace(_stateRe, ' ');
}
// Extend an accumulated ancestor-tag string by ONE level — the walkers' per-descent step.
// The fast paths here are the whole cost model of tag inheritance:
//   - tagScanText/stripStateTags only ever BLANK characters, so a text without '#' cannot
//     contribute; most points carry no tag, and they skip both regex replaces entirely.
//   - when nothing survives the strip (state-only, or '#' only inside a [[link]]), the SAME
//     string reference is returned, so the chain is identical down untagged spines instead of
//     reallocating per node.
function extendAncTagText(anc, text, states) {
  if (!text || text.indexOf('#') === -1) return anc;
  const t = stripStateTags(tagScanText(text), states);
  return t.indexOf('#') === -1 ? anc : anc + ' ' + t;
}
// The tag text an ancestor chain contributes: each ancestor's scan text, states stripped.
function ancestorTagText(ancestors, states) {
  let out = '';
  for (const a of ancestors || []) out += ' ' + stripStateTags(tagScanText(a && a.text), states);
  return out;
}
// Pure over rootNode (tests); no-arg = the live document, cached on _varsVer.
// doc-cache: collectTags (see DOC_CACHES), built by makeDocCache; the hoisted wrapper keeps earlier callers and load-cores harvesting unchanged.
function collectTags(rootNode) { return _tagsCache(rootNode); }
const _tagsCache = makeDocCache('collectTags', (rootNode) => {
  const counts = new Map();
  // mirror mdInline's hashtag rule (nested tags via /; #827 item 3: the first segment
  // needs a letter, so a bare "#1" is never indexed as a tag)
  const TAG_RE = /(?<![a-zA-Z0-9])#((?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*)/g;
  function walk(n) {
    // Blank [[…]] tokens (link/artifact targets) AND the leading org priority marker
    // `[#A]` (UXP-109), so neither the `#id` inside a link nor the `#A` inside a priority
    // marker leaks a phantom tag. The render side already strips the priority marker
    // (renderContentHTML splits it off before mdInline), so this keeps collectTags in
    // lockstep with mdInline. #KEYWORD status words are left to count deliberately.
    const text = tagScanText(n.text);
    let m; TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(text)) !== null) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    for (const c of n.children || []) walk(c);
  }
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  const result = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return result;
});

// doc-cache: collectPropKeys (see DOC_CACHES) — the living makeDocCache tenant: the factory owns
// the dual-mode idiom (explicit rootNode bypasses; no-arg cached per generation) and the registry
// entry, so this cache is auto-covered by the derived protocol test. The hoisted function wrapper
// stays so callers above this line and load-cores harvesting are unaffected (a bare const would
// put every earlier caller a TDZ away from breaking).
// Distinct property keys across the whole document, sorted — the vocabulary behind
// has:/key: search completion. Mirrors collectTags: walk children, gather node.props
// keys (lowercased + deduped). Includes reserved keys (due/start/check) — has:due is a valid filter.
function collectPropKeys(rootNode) { return _collectPropKeysCache(rootNode); }
const _collectPropKeysCache = makeDocCache('collectPropKeys', (rootNode) => {
  const keys = new Set();
  function walk(n) {
    for (const p of n.props || []) { const k = (p.key || '').trim().toLowerCase(); if (k) keys.add(k); }
    for (const c of n.children || []) walk(c);
  }
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  return [...keys].sort();
});
