
// A short, human reason a {body} that CLASSIFIES 'invalid' will not become a pill — the tooltip
// for the display-mode .brace-attempt cue (the render-side twin of the edit-mode gr-bad marker).
// Only ever called on bodies classifyBraceBody already ruled 'invalid', so it explains a known
// attempt, never prose. AP-style copy (no em dashes). Pure + Node-testable.
// #1353: what to SAY when a brace will not promote. The reason, plus the OUTCOME: a reason
// alone ("uses a value that is not a number") does not tell a listener what happened to their text.
// Kept separate from braceAttemptReason because the tooltip does NOT want the outcome clause: the
// dotted underline already shows the brace did not promote, and repeating it there is noise.
//
// No fallback branch. braceAttemptReason always returns a sentence — its own last resort is "This
// looks like a pill but could not be created…" — so a `why ? … : …` here would be a branch that can
// never run and therefore can never be pinned, which is the #1133 class this codebase keeps removing.
// Pure; no DOM.
// ── #1505: what a body that is about to be DELETED says about itself ────────────────────────────
// The #1213 stub guard consumes an empty-bodied keyword pill ({= }, {roll: }, {count: }…) rather
// than leaving its braces to leak into the rendered prose. What the app SAYS while you type one must
// match: classifyBraceBody does not know what promotion will do, so the announcement comes from here
// (a near-identical {= 1200 + } DOES stay, so the two cannot share a sentence).
//
// ONE keyword list, ONE regex, ONE sentence per keyword, so the deletion and the words about it
// cannot drift apart. The sentences are per-keyword because a shared reason path would advise
// {cycle: }, {once: } and {stopping: } about {shuffle: …}, a form they had not typed.
const EMPTY_STUB_KEYWORDS = ['roll', 'count', 'query', 'shuffle', 'cycle', 'once', 'stopping',
                             'markov', 'oracle', 'seq', 'rule', 'prop', 'date'];
// #1538: the family names join the PREDICATE (an empty {deck: } vanishes like {shuffle: } and says
// why) but not the keyword list, which the #1215 guard holds to the published reference.
const EMPTY_STUB_RE = new RegExp('^(?:=|(?:' + EMPTY_STUB_KEYWORDS.concat(Object.keys(FAMILY_NAME_CUE)).join('|') + ')\\s*:)\\s*$', 'i');
// Pure. The single source of truth for "promotion will consume this body to nothing"; promoteBraceBodyIn
// tests the same predicate, so there is one answer to that question rather than two.
function braceBodyIsEmptyStub(body) { return EMPTY_STUB_RE.test(String(body ?? '').trim()); }
// #1591: the keywords that take a NAME before their colon ({rule tavern: …}). Every keyword commits only
// on its colon: `kw:` for all of them, and `kw name:` for these three, where the name holds no `|` or
// brace, so the colon belongs to the keyword and not to some later alternative. No colon, no keyword
// syntax: {rule of thumb | rule of law} is a pick, exactly like {markov chain | random walk}.
const NAME_COMMIT_KEYWORDS = ['seq', 'rule', 'prop'];
// An EMPTY tail after a bare `kw:` is never matched: that body belongs to the stub guard above.
const KEYWORD_COMMIT_RE = new RegExp('^(?:(?:' + [...new Set([...EMPTY_STUB_KEYWORDS, ...COLON_COMMIT_KEYWORDS, ...NAME_COMMIT_KEYWORDS])].join('|')
  + ')\\s*:(?!=)\\s*\\S|(?:' + NAME_COMMIT_KEYWORDS.join('|') + ')\\s+[^:|{}]*:(?!=))', 'i');
// #1591: did this body COMMIT to a reserved keyword? Both walks ask it immediately before their
// alternation arm, so a body reaching it is one its keyword's own parser already turned down. Without
// it the two walks would disagree on {meter: a | b}: an attempt in one, a pill reading "meter: a" in the other.
// A test reads this family back from every list the source keeps and from the classifier's own
// keyword sniffs, so a keyword added to any of them cannot skip this question. Pure.
function keywordCommitted(body) { return KEYWORD_COMMIT_RE.test(String(body ?? '').trim()); }
// #1591: a colon-less body with a top-level `|` that merely STARTS with seq, rule or prop. It is an
// ordinary pick, so the space-commit arms of both walks step aside for it ({rule of thumb | rule of
// law}, {prop up | lean on}). Without a pipe they keep their verdict: {prop hp} is still an attempt, and
// {rule x {a|b}} still is too, which is what keeps its inner pick from being shredded. Pure.
function colonlessKeywordPick(body) {
  return !keywordCommitted(body) && splitTopLevel(String(body ?? '').trim(), '|').length > 1;
}
// Each keyword's own form, matching guide/pill-syntax-reference.md. `=` is keyed by its symbol
// because that is its keyword. A test asserts every keyword in the list above has an entry.
const EMPTY_STUB_FORM = {
  '=':      'A calculation needs an expression: try {= 2 + 2}.',
  roll:     'A roll needs something to roll on: try {roll: #tag}.',
  count:    'A count needs a search: try {count: is:todo}.',
  query:    'A query needs a search: try {query: is:todo}.',
  shuffle:  'A shuffle needs a list to deal from: try {shuffle: a | b | c}.',
  cycle:    'A cycle needs a list to step through: try {cycle: a | b | c}.',
  once:     'A once list needs options: try {once: a | b | c}.',
  stopping: 'A stopping list needs options: try {stopping: a | b | c}.',
  markov:   'A markov chain links states with arrows: try {markov: a→b, b→c}.',
  oracle:   'An oracle needs an odds word: try {oracle: likely}.',
  seq:      'A sequence needs a name and its states: try {seq status: active | done}.',
  rule:     'A rule needs a name and options: try {rule tavern: The Bell | The Anchor}.',
  prop:     'A property needs a key and a value: try {prop hp: 12}.',
  date:     'A date needs a key and a value: try {date due: tomorrow}.',
};
// The sentence for an empty stub, or null if this body is not one. Pure; no DOM.
function emptyStubAnnounce(body) {
  const b = String(body ?? '').trim();
  if (!braceBodyIsEmptyStub(b)) return null;
  const kw = b[0] === '=' ? '=' : b.slice(0, b.indexOf(':')).trim().toLowerCase();
  const form = EMPTY_STUB_FORM[kw] || FAMILY_NAME_CUE[kw];   // #1538: {deck: } teaches the mode
  // The OUTCOME clause is the whole point of #1505: it names what actually happens to the text,
  // and it says it while there is still time to fill the pill in.
  return (form ? form + ' ' : '') + 'This empty pill is removed when you leave the point.';
}

function braceAttemptAnnounce(body, rules, vars) {
  // #1505: outcome first, so an empty stub never claims "It stays plain text".
  const stub = emptyStubAnnounce(body);
  if (stub) return stub;
  return braceAttemptReason(body, rules, vars) + ' It stays plain text.';
}

function braceAttemptReason(body, rules, vars) {
  body = (body || '').trim();
  // #1814: the kind that classified the body explains it, so the reason and the cue cannot disagree.
  const env = { rules, vars }, hit = body ? braceClaim('classify', body, env) : null;
  return (hit && hit.kind.reason && hit.kind.reason(hit.p, body, env))
    || (!hit && keywordReason(body, vars))   // an unclaimed keyword-shaped body ({cycle:}) still names its form
    || 'This looks like a pill but could not be created. Check the syntax, or wrap it in backticks to keep it as text.';
}

// What pill type will a valid {body} become? Returns [pillType, detail|null].
// Mirrors classifyBraceBody's branch order (same signature) so callers can pair
// classify + label in one step without running the classification twice.
// pillType: 'dice' | 'math' | 'grammar' | 'var'; detail: extra context string or null.
function braceTypeLabel(body, rules, vars) {
  body = (body || '').trim();
  if (!body) return ['pill', null];
  if (body[0] === '=') return ['math', null];
  if (condParts(body)) return ['grammar', null];                       // {cond: a|b}
  if (seqParts(body)) return ['grammar', null];                        // {shuffle: a|b|c}
  if (markovParts(body)) return ['markov', null];                      // {markov: a→b, b→c}
  if (seqDeclParts(body)) return ['seq', null];                        // {seq Flow: A B | C}
  const rdl = ruleDeclParts(body);                                     // {rule tavern: The {adj} {noun}}
  if (rdl) return ['grammar', rdl.name];
  if (queryParts(body)) return ['query', null];                        // {query: is:todo}
  if (countParts(body)) return ['query', 'count'];                     // {count: is:todo} (#541)
  if (oracleParts(body)) return ['grammar', 'oracle'];                 // {oracle: likely} (#543)
  if (parseMeter(body)) return ['meter', null];                        // {meter: hp/hpmax} — a text-recipe pill, rendered live like {= sum()}
  if (parseActionPill(body)) return ['action', null];                  // {HP -= damage} — click-to-apply a mutation
  if (repeatParts(body)) return ['grammar', null];                     // {3x: template}
  if (bracedModParts(body)) return ['grammar', null];                  // {{a|b}.cap} — modified inline generator
  if (bracedDiceParts(body)) return ['dice', null];                    // {{a}d{b}} — parametrized die
  if (modParts(body)) return ['grammar', null];                        // {beast.cap}
  rules = rules || {}; vars = vars || {};
  const fp0 = fieldParts(body);                                        // {weapon.damage}
  if (fp0) {
    const b = fp0.base.toLowerCase(), dotted = `${b}.${fp0.field.toLowerCase()}`;
    // a dotted VARIABLE (variable-base projection) labels as a var with its live value,
    // like a bare {knownVar}; rules keep claiming the grammar label first.
    if (rules[dotted] || rules[b]) return ['grammar', body];
    if (Object.prototype.hasOwnProperty.call(vars, dotted)) {
      const val = vars[dotted];
      const display = typeof val === 'string' ? val : +Number(val).toPrecision(4);
      return ['var', body + ' = ' + display];
    }
    if (Object.prototype.hasOwnProperty.call(vars, b)) return ['grammar', body];
  }
  const fmp1 = fieldModParts(body);                                    // {weapon.damage.cap} (#545)
  if (fmp1) {
    const b = fmp1.base.toLowerCase(), dotted = `${b}.${fmp1.field.toLowerCase()}`;
    if (rules[dotted] || Object.prototype.hasOwnProperty.call(vars, dotted) || rules[b] || Object.prototype.hasOwnProperty.call(vars, b)) return ['grammar', body];
  }
  const dvp1 = dottedVarParts(body);                                   // {monsters.orc.hp[.mod…]}
  if (dvp1 && resolveDottedVar(dvp1.segs, vars) != null) {
    const bare = dvp1.segs.join('.').toLowerCase();
    // an exact dotted var with no modifier tail labels as a var; a modifier tail → grammar
    if (Object.prototype.hasOwnProperty.call(vars, bare)) {
      const val = vars[bare];
      const display = typeof val === 'string' ? val : +Number(val).toPrecision(4);
      return ['var', body + ' = ' + display];
    }
    return ['grammar', body];
  }
  if (diceShaped(body) && parseDice(body, vars)) return ['dice', null];
  if (estParts(body, vars)) return ['estimate', null];                 // {5 to 10} / {lo to hi}
  if (splitTopLevel(body, '|').length > 1) return ['grammar', null];
  if (/^[a-z_][\w]*$/i.test(body)) {
    const low = body.toLowerCase();
    if (rules[low]) return ['grammar', body];
    if (Object.prototype.hasOwnProperty.call(vars, low)) {
      const val = vars[low];
      const display = typeof val === 'string' ? val : +Number(val).toPrecision(4);
      return ['var', body + ' = ' + display];
    }
  }
  return ['pill', null];
}
