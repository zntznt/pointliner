// ── #1814: BRACE_KINDS, the one ordered table every brace walk reads ───────────────────────────
// A {body} is asked four questions, by four walks that used to be four hand-ordered if-chains:
//   classify  what the edit surface and the cue say it is: 'artifact' | 'invalid' | 'literal'
//   promote   what leaving the point turns it into: a [[type:KEY]] token, '' (consumed) or null (stays text)
//   resolve   what it reads as nested inside a rule or a pick: a value, or a visible {…?} marker
//   reason    why an 'invalid' body did not become a pill
// Each walk kept its own order, so the same body could be sniffed as one kind by one walk and another
// kind by the next (#1798, #1591, #1359 were all that). Now there is ONE order, this array, and a body
// belongs to the first kind that claims it. A kind is
//   { id, sniff(body, env) -> parts | falsy,
//     classify(p, body, env), promote(p, node, body, env, say), resolve(p, body, ctx), reason(p, body, env) }
// A walk method returning undefined steps aside to the next kind (a sniff that matched but a builder
// that refused, or a reference that does not resolve where a later kind may still read it). A kind with
// no method for a walk is invisible to that walk. `attempt: true` is the keyword-commit shape: the body
// committed to a form its parser turned down, so it is 'invalid', it stays text, and nested it is a
// marker; BRACE_ATTEMPT below is that answer, written once. `reason` is never a walk of its own: it asks the
// classify walk which kind claimed the body and lets THAT kind explain, so the explanation can never
// describe a different kind from the one the cue was drawn for.
// env is { rules, vars }: the classifier's arguments, the nested walk's ctx, or the live document for
// promotion (read lazily, as the old chain did). A census in tests/test.mjs runs a row of every kind
// through all four walks and fails when they disagree.
const BRACE_ATTEMPT = {
  classify: () => 'invalid',
  promote: () => null,
  resolve: (p, body) => `{${body}?}`,
};
const braceMarker = (p, body) => `{${body}?}`;   // a top-level-only form nested inside an expansion
// Anonymous grammar wrapping `origin: <src>`: the record most promotions ride (unfold, refold, prune,
// export and re-roll all come from the grammar machinery). undefined when the def will not build, so
// the walk steps aside exactly as the old chain fell through.
function anonGrammarToken(node, src) {
  const roll = makeGrammarRoll(`origin: ${src}`, 'origin');
  if (!roll) return undefined;
  roll.anon = true;   // UXP-33: the synthetic `origin` stays out of the document namespace
  (node.grammar ||= []).push(roll);
  return `[[grammar:${roll.key}]]`;
}
function displayVarToken(node, name) {
  const rec = { key: varKey(), name, expr: '' };
  (node.vars ||= []).push(rec);
  return `[[var:${rec.key}]]`;
}
const ownKey = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
// A reference reads when a rule or a variable of that name exists. Dotted names check the dotted
// sub-rule or variable first, then the base (the A6 indirection).
function braceRefResolves(base, field, env) {
  const b = base.toLowerCase(), dotted = field == null ? null : `${b}.${field.toLowerCase()}`;
  return !!((dotted && (env.rules[dotted] || ownKey(env.vars, dotted))) || env.rules[b] || ownKey(env.vars, b));
}
// What a keyword-committed body that did not parse says about itself. One function for every keyword
// kind, in the order the old reason chain kept, so each keyword names its own form (#1505's rule).
function keywordReason(body, vars) {
  // A {rule …}: the keyword committed, so the tail is what went wrong. Name the shape rather than the
  // parser, and separate the two ways it fails. #1591: `[\s:]` so {rule: a | b} gets the first of them.
  if (/^rule[\s:]/i.test(body)) {
    const rm = /^rule\s+([^:]+?)\s*:(.*)$/i.exec(body);
    if (!rm || !rm[1].trim()) return 'A rule needs a name before the colon: try {rule tavern: The Rusty Flagon}.';
    const name = rm[1].trim();
    if (/\s/.test(name)) return 'A rule name has to be one word: try {rule ' + name.replace(/\s+/g, '') + ': option | option}.';
    if (!rm[2].trim()) return 'A rule named "' + name + '" needs something after the colon: try {rule ' + name + ': option | option}.';
    return 'This rule could not be read. A name, a colon, then the options: try {rule ' + name + ': option | option}.';
  }
  // A {seq …}. The separators are the whole difficulty here, so lead with them, and where the fix is
  // mechanical (commas) hand back the corrected line. States are separated by SPACES; `|` marks where
  // done begins. #1591: `[\s:]` so {seq: a | b} is asked for its name.
  if (/^seq[\s:]/i.test(body)) {
    const sm = /^seq\s+([^:]*?)\s*:(.*)$/i.exec(body);
    if (!sm || !sm[1].trim()) return 'A sequence needs a name before the colon: try {seq Flow: TODO | DONE}.';
    const name = sm[1].trim(), tail = (sm[2] || '').trim();
    if (/\s/.test(name)) return 'A sequence name has to be one word: try {seq ' + name.replace(/\s+/g, '') + ': ' + (tail || 'TODO | DONE') + '}.';
    if (!tail) return 'A sequence named "' + name + '" needs its states: try {seq ' + name + ': TODO | DONE}.';
    if (tail.indexOf(',') >= 0) {
      const fixed = tail.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      return 'States are separated by spaces, not commas: try {seq ' + name + ': ' + fixed + '}.';
    }
    if (tail.indexOf('|') < 0) return 'A sequence needs a | to mark where done begins: try {seq ' + name + ': ' + tail.replace(/\s+(\S+)$/, ' | $1') + '}.';
    return 'This sequence could not be read. States are separated by spaces and a | marks where done begins: try {seq ' + name + ': TODO | DONE}.';
  }
  // query/count/roll committed to their keyword but the tail is empty or unparseable.
  // #1814: with the count and folder a roll may carry ({roll 0: x}), the same prefix verbAttempt claims.
  const VERB = /^(query|count|roll)(?:\s+\d+)?(?:\s+folder)?\s*:/i;
  if (VERB.test(body)) {
    const verb = VERB.exec(body)[1].toLowerCase();
    const had = body.replace(VERB, '').trim() ? 'This ' + verb + ' could not be read. ' : '';
    if (verb === 'count') return had + 'A count needs a search after the colon: try {count: is:todo} or {count: #tag}.';
    if (verb === 'roll')  return had + 'A roll needs something to roll on: try {roll: #tag} to pick a random point with that tag.';
    return had + 'A query needs a search after the colon: try {query: is:todo}.';
  }
  // {prop …} with no key: value. #1591: and {prop: …}, the colon with no key.
  if (/^prop[\s:]/i.test(body)) {
    const key = /^prop\s+([^:]+?)\s*:/i.exec(body)?.[1]?.trim();
    if (key && /^(?:due|start)$/i.test(key)) return 'A date needs a date value: try {date ' + key.toLowerCase() + ': tomorrow}.';
    return 'A property needs a key and a value: try {prop hp: 12}.';
  }
  if (/^date\s*:/i.test(body)) return 'A date needs a key and a date value: try {date due: tomorrow}.';
  if (/^date\s+(?:due|start)\s*:/i.test(body)) {
    const key = /^date\s+(due|start)\s*:/i.exec(body)[1].toLowerCase();
    return 'A date needs a valid date value: try {date ' + key + ': tomorrow}.';
  }
  // {oracle: <bad band>}: the odds words are a closed set, so list them.
  if (/^oracle\s*:/i.test(body)) {
    const p = oracleParts(body);   // G2: a state-read oracle names why its odds will not read
    return (p?.dynamic && oracleOdds(p.expr, vars).error) || 'An oracle takes an odds word: certain, likely, even, unlikely or impossible. Try {oracle: likely}.';
  }
  if (/^meter\s*:/i.test(body)) return 'A meter reads a value over its max: try {meter: hp/hpmax} or {meter: 8/12}.';
  // {shuffle|cycle|once|stopping: <bad list>}. #1591: each mode in its own words (#1505's rule).
  const dsh = deckSearchHint(body);
  if (dsh) return dsh;
  const deckMode = /^(shuffle|cycle|once|stopping)(?:\s+\d{1,2})?\s*:/i.exec(body);
  if (deckMode) return EMPTY_STUB_FORM[deckMode[1].toLowerCase()];
  if (/^markov\s*:/i.test(body)) return 'A markov chain links states with arrows: try {markov: a→b, b→c}.';
  return undefined;
}
const keywordKindReason = (p, body, env) => keywordReason(body, env.vars);
// An attempted glue template ({{The} {Rusty|Gilded} {Flagon|Crown}}): the shape is right, so the fault
// is one of its parts. Name the first part that does not resolve, since "this template is invalid"
// would leave the user rereading three groups looking for the bad one.
function templateReason(p, body, env) {
  const ta = templateAttempt(body);
  const bad = ta && ta.bodies.find(b => classifyBraceBody(b, env.rules, env.vars) !== 'artifact');
  if (bad == null) return undefined;
  const one = bad.trim();
  const named = /^[a-z_][\w]*$/i.test(one)
    ? ' Type {rule ' + one.toLowerCase() + ': option | option} to make it one, or take the braces off it to keep it as plain words.'
    : ' Give it options like {a | b}, or take the braces off it to keep it as plain words.';
  return 'Every part of a template has to be a picker or a defined rule. "{' + one + '}" is neither.' + named;
}
// A generator keyword typed with no argument ({oracle}, {roll}, {shuffle}, {deck}) reads as a bare
// undefined name; point at the form it actually needs. Only reached when no rule/var owns the name.
const BARE_KEYWORD_REASON = {
  oracle:  'An oracle needs an odds word: try {oracle: likely} (or certain, even, unlikely, impossible).',
  roll:    'A roll needs something to roll on: try {roll: #tag} to pick a random point with that tag.',
  shuffle: 'A shuffle needs a list to deal from: try {shuffle: a | b | c}.',
  deck:    FAMILY_NAME_CUE.deck,   // #1538: one sentence for the word, bare or with a colon
  clock:   'A clock is not a brace pill. Type a bracket clock like [o 0/6], then click it to advance.',
};
// The long dotted reference a body names, when the longest dotted prefix is a real variable, or null.
function dottedVarReads(body, vars) { const dvp = dottedVarParts(body); return dvp && resolveDottedVar(dvp.segs, vars) != null ? dvp : null; }
const diceish = (body) => diceShaped(body) || DICE_ATTEMPT.test(body.replace(/\s/g, ''));   // {2d6}, {a+1d6}, or a faceless {2d}

const BRACE_KINDS = [
  { id: 'quoted',
    // {"text"} / {'text'} is fixed prose, not a rule/var lookup: the escape hatch for a bare word as a
    // string ({label := "hello"}). First, so quotes win over every sniff (#521): a quoted body holding
    // a top-level | ({"a | b"}) must never reach the alternation split. Nested, the inside still
    // interpolates (a literal text frame with live {…}).
    sniff: (body) => isQuotedLiteral(body),
    classify: () => 'literal',
    promote: () => null,
    resolve: (p, body, ctx) => expandTemplate(body.slice(1, -1), ctx),
  },
  { id: 'stub',
    // An EMPTY-bodied keyword pill (#1213), {roll: }, {= }, {count: }, {shuffle: }…, is an unfinished
    // pill. Left alone its braces leak into the rendered prose, so promotion consumes it to nothing,
    // the one "an empty pill vanishes" rule. Before every keyword parser (they all reject an empty
    // tail). The predicate lives in braceBodyIsEmptyStub so the ANNOUNCEMENT asks the same question
    // (#1505). Promotion only: the edit surface still calls it an attempt, which is what earns the cue.
    sniff: (body) => braceBodyIsEmptyStub(body),
    promote: () => '',
  },
  { id: 'math',
    sniff: (body) => body[0] === '=',
    classify(p, body, env) {
      const expr = body.slice(1).trim();
      if (!expr) return 'invalid';
      if (evalMath(expandAggExpr(expr, null), env.vars) !== null) return 'artifact';
      // a roll inside math ({= 1d6+2}) is a generative math pill: evalMath can't see the die, so freeze it
      // and validate the frozen numeric form. AFTER the normal path so simulate(N, 2d6, …) (whose dice is a
      // function ARGUMENT, resolved by expandAggExpr) is never mistaken for a raw roll.
      if (mathHasDice(expr) && evalMath(expandAggExpr(freezeDiceInExpr(expr), null), env.vars) !== null) return 'artifact';
      // #1319: a rollup/word aggregate returns 0 with the null node used here, so an expression that
      // COMBINES them ({= round(100*sum(a)/sum(b))}) can read as null AT CLASSIFY TIME while it computes
      // fine against the live node at render. Any node-dependent aggregate is a real compute pill.
      if (/\b(?:sum|avg|count|min|max|words)\s*\(/i.test(expr)) return 'artifact';
      // #889: a deterministic conversion error is a real calculation that errors: a loud #ERR pill.
      return mathPrepassErrs(expr) ? 'artifact' : 'invalid';
    },
    promote(p, node, body) {
      // validate against the node's inherited scope (#461) so a pill referencing an own/ancestor prop
      // promotes; falls back to doc vars for a node with no props / no ancestors.
      const roll = makeMathResult(body.slice(1).trim(), resolveNodeScope(node, ancestorsOf(node), collectVars()));
      if (!roll) return null;
      (node.math ||= []).push(roll);
      return `[[math:${roll.key}]]`;
    },
    resolve(p, body, ctx) {
      // #1798: math before anything splits it ({= 1 | 2} is a broken sum, not a pick). Inner braces
      // first ({= {2d6} + 1}), then the same pipeline as the top-level pill (#1790).
      const expr = body.includes('{') ? expandTemplate(body.slice(1), ctx) : body.slice(1);
      const r = evalMathLikePill(expr, cookieNode || null, ctx.vars);
      return r === null ? '?' : r;
    },
    reason(p, body, env) {
      const expr = body.slice(1).trim(), why = mathErrorReason(expr, env.vars);
      const phrase = mathHabitPhrase(expr, why) || mathReasonPhrase(why, expr, mathUnknownName(expr, env.vars));   // #1872
      return phrase ? 'This calculation uses ' + phrase + '.' : 'This calculation could not be evaluated. Check the formula.';
    },
  },
  { id: 'varDecl',
    // {name := expr}: a formula, a distribution or a random pick, frozen like the dialog's. Right after
    // {= } so `:=` can never reach the grammar rule parser. Top-level only: a config write has no
    // meaning inside an expansion, so nested it is a visible marker, never shredded ({x := a | b}).
    sniff: (body) => parseVarDecl(body),
    classify(decl, body, env) {
      // #952: lockstep with promotion through the shared varDeclKind: a formula (live, self-heals) and
      // a distribution (a seeded uncertain value) are both valid.
      if (varDeclKind(decl.expr, env.vars) !== 'pick') return 'artifact';
      // #1243: a contest source ("A vs B") is a valid pick when BOTH sides parse as dice, the exact
      // condition rollPickRecord promotes on.
      const vs = parseVersus(decl.expr);
      if (vs) return versusValid(vs.left, vs.right, env.vars) ? 'artifact' : 'invalid';
      // G1: a roll inside arithmetic is valid iff it rolls, so it never freezes as its own text.
      if (mathHasDice(decl.expr) && !parseDice(decl.expr, env.vars)) return diceMathRoll(decl.expr, env.vars) !== null ? 'artifact' : 'invalid';
      const c = classifyBraceBody(decl.expr, env.rules, env.vars);
      // A quoted-string RHS classifies 'literal' (a fixed text value): it IS a usable pick source (#522).
      return (c === 'artifact' || c === 'literal' || splitTopLevel(decl.expr, '|').length > 1) ? 'artifact' : 'invalid';
    },
    promote(decl, node) {
      // `typed: true` marks a declaration authored via {name := expr} (vs the dialog): only typed
      // declarations unfold back to editable text, safe because the name lives in the text.
      // #952: the distribution case is claimed before the pick branch: an estimate RHS reads as a pick
      // to varDeclIsPick, and the pick path would freeze it into a display STRING. The record stores a
      // SEED, never samples, so every reader re-derives the identical array (references correlate).
      const declKind = varDeclKind(decl.expr, collectVars());
      let rec = null;
      if (declKind === 'dist') rec = { key: varKey(), name: decl.name, kind: 'dist', expr: decl.expr, seed: estNewSeed(), typed: true };
      else if (declKind === 'formula') rec = { key: varKey(), name: decl.name, expr: decl.expr, kind: undefined, rolled: undefined, typed: true };
      else {
        const pr = rollPickRecord(decl.expr);
        if (pr === null) return null;   // RHS resolves as neither math nor a pick source: stays literal
        rec = { key: varKey(), name: decl.name, kind: 'pick', expr: decl.expr, rolled: pr.rolled, versus: pr.versus, faces: pr.faces, typed: true };
      }
      (node.vars ||= []).push(rec);
      // a later brace in this same promotion pass may read the fresh name ({r := 1d20} {r == 20: …})
      resetDocCaches();
      return `[[var:${rec.key}]]`;
    },
    resolve: braceMarker,
  },
  { id: 'versus',
    // #1243: a BARE contest {A vs B} is an anonymous comparison, valid iff both sides resolve to a
    // number. Before dice so `2d6 vs 2d6` never reads as one broken dice expression.
    sniff(body, env) { const vs = parseVersus(body); return vs && versusValid(vs.left, vs.right, env.vars) ? vs : null; },
    classify: () => 'artifact',
    promote(vs, node, body) {
      // The pick-var machinery with an EMPTY name: collectVars skips a nameless var (no namespace
      // pollution), renderVarPill drops the `$name =` prefix, and it re-rolls / unfolds like the named form.
      const pr = rollPickRecord(body);
      if (pr === null || !pr.versus) return undefined;
      const rec = { key: varKey(), name: '', kind: 'pick', expr: body.replace(/\s+/g, ' ').trim(), rolled: pr.rolled, versus: pr.versus, typed: true };
      (node.vars ||= []).push(rec);
      resetDocCaches();
      return `[[var:${rec.key}]]`;
    },
    resolve: (vs, body, ctx) => versusText(rollVersus(vs.left, vs.right, ctx.vars)),   // both totals and the verdict
  },
  { id: 'cond',
    // {cond: then | else}. Before alternation, since the else-branch carries a top-level `|`.
    sniff: (body) => condParts(body),
    classify: () => 'artifact',
    // Wrapped in a brace so the synthetic origin rule expands through resolveBrace (which resolves the
    // conditional) rather than the rule-level `|` split.
    promote: (cp, node, body) => anonGrammarToken(node, `{${body}}`),
    resolve(cp, body, ctx) {
      // A roll can drive the branch: {{2d6} > 3: hit | miss} rolls the test each time the conditional
      // rolls. Resolve an embedded {…} and freeze a BARE die before evaluating. A brace-free, die-free
      // test (danger > 3) is untouched.
      let cond = cp.cond;
      if (cond.indexOf('{') >= 0) cond = expandTemplate(cond, ctx);
      if (mathHasDice(cond)) cond = freezeDiceInExpr(cond);
      // #540: the string-equality arm first (a quoted side makes it a TEXT comparison); not applicable
      // → the numeric evalMath path. NaN = a string condition whose ref can't resolve.
      // A condition gets the SAME scope a `{= }` on this point gets, so one name means one thing on one
      // point (P1, #1356): resolveNodeScope layers own props over ancestors over doc vars, and
      // expandAggExpr pre-substitutes sum()/count("…") so evalMath's number-only contract is untouched.
      // A node-less caller keeps the document-only scope, which is what the dialog previews want.
      // NOTE, deliberately NOT claimed: nodePropVars keeps NUMERIC props only, so a TEXT property still
      // cannot drive a string condition.
      const _scope = cookieNode ? resolveNodeScope(cookieNode, ancestorsOf(cookieNode), ctx.vars) : ctx.vars;
      const sv = strCondVerdict(cond, _scope);
      const v = sv !== null ? (isNaN(sv) ? null : sv) : evalMath(expandAggExpr(cond, cookieNode, _scope), _scope);
      if (v === null) return `{${cp.cond}?}`;             // condition couldn't resolve → visible marker (P4)
      // The chosen BRANCH gets the same widened scope as the test, or `{hp > 1: {= hp * 2} left | none}`
      // takes the right branch and then renders `? left`. Same scope on both sides of the colon.
      return expandTemplate(v ? cp.then : cp.else, _scope === ctx.vars ? ctx : { ...ctx, vars: _scope });
    },
  },
  { id: 'deck',
    // {shuffle|cycle|once|stopping: a | b | c}: a deck/cycle pill (a grammar record carrying mode/items
    // + draw state). Before alternation since the items carry a top-level `|`.
    sniff: (body) => seqParts(body),
    classify: () => 'artifact',
    promote(sp, node) {
      const rec = makeSeqGen(sp.mode, sp.items, undefined, sp.count);
      if (!rec) return undefined;
      (node.grammar ||= []).push(rec);
      return `[[grammar:${rec.key}]]`;
    },
    resolve(sp, body, ctx) {
      // Nested, a deck has no per-instance record to hold state, so it degrades to a uniform random
      // draw from its items (the stateful behaviour lives only in the standalone pill).
      if (sp.count > 1) {
        // #542: a counted shuffle nested in a rule deals N DISTINCT items per expansion, capped at the
        // item count: a fresh stateless shuffle each time.
        const tbl = sp.mode === 'shuffle' ? deckTable(sp.items, ctx.rules) : null;   // G6: over a named table
        if (tbl) {
          const order = weightedOrder(tbl.map(a => altWeight(a, ctx.vars)), srand);
          if (order.length) return order.slice(0, sp.count).map(i => expandTemplate(tbl[i].template, ctx)).join(' ').trim();
        }
        return shuffledIndices(sp.items.length, srand).slice(0, Math.min(sp.count, sp.items.length))
          .map(i => expandTemplate(sp.items[i], ctx)).join(' ').trim();
      }
      return expandTemplate(sp.items[Math.floor(srand() * sp.items.length)], ctx);
    },
  },
  { id: 'markov',
    // {markov: a→b, b→c}: an anonymous, typed markov pill. A NAMED chain stays a dialog feature.
    sniff: (body) => markovParts(body),
    classify: () => 'artifact',
    promote(mk, node) {
      const roll = makeTypedMarkovRoll(mk.def);
      if (!roll) return undefined;
      (node.markov ||= []).push(roll);
      return `[[markov:${roll.key}]]`;
    },
    resolve(mk) { const roll = makeTypedMarkovRoll(mk.def); return roll ? roll.path.join(' → ') : `{markov?}`; },
  },
  { id: 'deckAttempt', attempt: true,
    // UXP-253: `shuffle:` is a keyword-commit, like `seq`/`rule`/`oracle`/`meter`/`date`: reaching here
    // means the keyword WAS typed and its body did not parse. #1659: a counted shuffle ({shuffle 3: …}),
    // and any deck whose list is one search, are attempts too.
    sniff: (body) => /^shuffle\s*:/i.test(body) || /^shuffle\s+\d{1,2}\s*:/i.test(body) || deckSearchHint(body),
    reason: keywordKindReason,
  },
  { id: 'markovAttempt', attempt: true,
    sniff: (body) => /^markov\s*:/i.test(body),
    reason: keywordKindReason,
  },
  { id: 'familyName', attempt: true,
    // #1538: a family name with a colon ({deck: a | b | c}) is an attempt at a deck, not a pick between
    // "deck: a" and "b". It stays text so the cue can teach the mode. (The empty {deck: } is a stub.)
    sniff: (body) => familyNameAttempt(body),
    reason: (fam) => FAMILY_NAME_CUE[fam],
  },
  { id: 'seqDecl',
    // {seq Flow: BACKLOG DOING | SHIPPED}: a named [[seq:KEY]] pill, the typed twin of the @ Sequence
    // dialog. KEYWORD-COMMIT: once a body opens with `seq `, a tail that will not parse is INVALID,
    // otherwise a broken tail WITH a pipe would reach alternation and freeze a nonsense pill.
    // #1591: unless it is a colon-less pick that only starts with the word ({seq of events | timeline}).
    // A sequence is named doc-wide config: the pill is ATOMIC, and nested it is a marker.
    sniff: (body) => /^seq\s/i.test(body) && !colonlessKeywordPick(body) && { sd: seqDeclParts(body) },
    classify: (p) => p.sd ? 'artifact' : 'invalid',
    promote(p, node) {
      if (!p.sd) return null;
      // SPREAD, do not enumerate (#1404): seqDeclParts already returns exactly the record's shape, so
      // this door and the dialog door agree by construction and carry any field the parser gains later.
      const rec = { key: seqKey(), ...p.sd };
      (node.seq ||= []).push(rec);
      return `[[seq:${rec.key}]]`;
    },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'ruleDecl',
    // {rule tavern: The {adj} {noun}}: a registered [[grammar:KEY]] pill callable as {tavern} anywhere.
    // KEYWORD-COMMIT (the oracle/meter shape): a tail that will not parse is INVALID, never prose. That
    // verdict earns the .brace-attempt cue and engages promoteInlineShorthand's anti-shred guard;
    // without it a broken {rule x: The {a} {b}} would have its inner braces promoted as orphan pills.
    // #1591: a colon-less pick that only starts with the word ({rule of thumb | rule of law}) is not one.
    sniff: (body) => /^rule\s/i.test(body) && !colonlessKeywordPick(body) && { rd: ruleDeclParts(body) },
    classify: (p) => p.rd ? 'artifact' : 'invalid',
    promote(p, node) {
      if (!p.rd) return null;
      const roll = makeGrammarRoll(`${p.rd.name}: ${p.rd.rhs}`, p.rd.name);
      if (!roll) return null;   // a well-formed keyword with an unrollable tail stays literal
      // `typed: true` (not `anon`): a DECLARED name is the point of this form, so collectRules and
      // collectCallables must see it; resetDocCaches so a later brace in this pass can call it.
      roll.typed = true;
      (node.grammar ||= []).push(roll);
      resetDocCaches();
      return `[[grammar:${roll.key}]]`;
    },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'prop',
    // LEAN FLOOR: {prop KEY: VALUE} writes a property and CONSUMES the brace (it shows as a chip). An
    // empty value clears the key. {prop …} with no `key: value` is an ATTEMPT, not prose (UXP-253),
    // except a colon-less pick that only starts with the word ({prop up | lean on}, #1591).
    sniff(body) {
      const pd = propDeclParts(body);
      return pd ? { pd } : (/^prop\s/i.test(body) && !colonlessKeywordPick(body) && { pd: null });
    },
    classify: (p) => p.pd ? 'artifact' : 'invalid',
    promote(p, node) { if (!p.pd) return null; setProp(node, p.pd.key, p.pd.val); return ''; },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'date',
    // LEAN FLOOR: {date due: VALUE} / {date start: VALUE}, the sidecar date. An empty value is valid (it
    // clears the date); an unparseable one stays literal on exit, so the edit surface says so LIVE (#407).
    sniff: (body) => dateDeclParts(body),
    classify: (dd) => (!dd.val || parseDueDate(dd.val) !== null) ? 'artifact' : 'invalid',
    promote(dd, node, body, env, say) {
      if (!dd.val) { setDateProp(node, dd.key, ''); return ''; }        // empty → clear
      if (parseDueDate(dd.val) === null) {                               // invalid → stays literal {date …}
        if (typeof say === 'function') say('Not a valid date: ' + dd.val + '. ' + dateFormsHint()); // P4 parity with /due:value (#407)
        return null;
      }
      setDateProp(node, dd.key, dd.val); return '';
    },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'query',
    // {query: is:todo | due:week}: a live [[query:KEY]] embedded search.
    sniff: (body) => queryParts(body),
    classify: () => 'artifact',
    promote(qp, node) {
      const rec = { key: queryKey(), expr: qp.expr };
      (node.query ||= []).push(rec);
      return `[[query:${rec.key}]]`;
    },
    // P1: a query/count is DOCUMENT-wide, nested or not, so these read `root` rather than
    // `cookieNode || root`; cookieNode stays the self-exclusion. {roll:} reads `root` too (#1107).
    resolve(qp) { const picked = pickFromQuery(qp.expr, root, cookieNode ? cookieNode.id : null); return picked || `{query: ${qp.expr}?}`; },
  },
  { id: 'count',
    // {count: <query>}: the SAME query sidecar with show:'count' (#541). Recomputed live each render.
    sniff: (body) => countParts(body),
    classify: () => 'artifact',
    promote(cnp, node) {
      const rec = { key: queryKey(), expr: cnp.expr, show: 'count' };
      (node.query ||= []).push(rec);
      return `[[query:${rec.key}]]`;
    },
    resolve: (cnp) => String(queryRows(cnp.expr, root, cookieNode ? cookieNode.id : null, 1).total),   // #541: 0 is a valid answer
  },
  { id: 'roll',
    // {roll: <search-query>}: pick a random point matching the query, DOCUMENT-wide (#1107), like its
    // siblings. Promotes to an anonymous grammar wrapping `origin: {roll: …}`, so it freezes and
    // re-rolls like any grammar pill. Before alternation: its query carries `|` for OR-clauses.
    sniff: (body) => rollParts(body),
    classify: () => 'artifact',
    promote(rlp, node, body) {
      // Freeze the first value with this brace's raw source hidden from its own query: while
      // `{roll: #tag}` is still in node.text, the host line MATCHES the tag it queries and could be
      // picked as its own first value. The token replaces the source right after promotion.
      const rawText = node.text;
      node.text = rawText.replace(`{${body}}`, '');
      let roll;
      try { roll = makeGrammarRoll(`origin: {${body}}`, 'origin'); }
      finally { node.text = rawText; }
      if (!roll) return undefined;
      roll.anon = true; (node.grammar ||= []).push(roll); return `[[grammar:${roll.key}]]`;
    },
    resolve(rlp) {
      // #899: `{roll folder: …}` draws from the whole reading set instead. hostId still excludes the
      // pill's own point on both paths, so a roll can never draw itself. A scope that changes with the
      // query's CONTENT is deliberately NOT offered (P1): `folder` stays the single opt-in widening.
      const hostId = cookieNode ? cookieNode.id : null;
      const picked = dealHits(rlp.folder ? queryHitsFolder(rlp.expr, hostId) : queryHits(rlp.expr, root, hostId, root), rlp.count);
      // The marker is inline TEXT, so it stays short; renderGrammarPill turns it into the tooltip
      // (UXP-232). It echoes the modifier so the marker reads back as the source that made it.
      return picked || `{roll${rlp.count > 1 ? ' ' + rlp.count : ''}${rlp.folder ? ' folder' : ''}: ${rlp.expr}?}`;
    },
  },
  { id: 'verbAttempt', attempt: true,
    // UXP-253 parity: query/count/roll committed to their keyword but the tail did not parse. Without
    // this `{count: }` / `{query:}` would fall through to 'literal' and leak its raw braces with no cue.
    sniff: (body) => /^(?:query|count|roll(?:\s+\d+)?(?:\s+folder)?)\s*:/i.test(body),
    reason: keywordKindReason,
  },
  { id: 'oracle',
    // {oracle: likely}: the band name is a closed set, so an unknown band is an ATTEMPT (#543). It
    // promotes to EXACTLY the anonymous Yes/No grammar the oracle dialog builds, and the BAND rides
    // the record so the pill round-trips its own words (#1499).
    sniff: (body, env) => /^oracle\s*:/i.test(body) && { orp: oracleParts(body) },
    classify: ({ orp }, body, env) => orp && (!orp.dynamic || !oracleOdds(orp.expr, env.vars).error) ? 'artifact' : 'invalid',
    promote({ orp }, node) {
      if (!orp) return null;
      // G2: a state-read oracle keeps its SOURCE as the rule, so every ask re-reads the variables. It
      // promotes only while its odds read; otherwise it stays literal with the attempt cue (P4).
      if (orp.dynamic) {
        if (oracleOdds(orp.expr, collectVars()).error) return null;
        const arg = orp.label + (orp.swing ? ' + swing' : '');
        const roll = makeGrammarRoll(`origin: {oracle: ${arg}}`, 'origin');
        if (!roll) return undefined;
        roll.anon = true; roll.oracle = arg; (node.grammar ||= []).push(roll); return `[[grammar:${roll.key}]]`;
      }
      const roll = makeGrammarRoll(`origin: ${orp.body}`, 'origin');
      if (!roll) return undefined;
      roll.anon = true;
      roll.oracle = orp.label.toLowerCase() + (orp.swing ? ' + swing' : '');   // rides _grammar with the rest of the record
      (node.grammar ||= []).push(roll); return `[[grammar:${roll.key}]]`;
    },
    resolve({ orp }, body, ctx) {
      if (!orp) return `{${body}?}`;
      if (!orp.dynamic) return expandTemplate(`{${orp.body}}`, ctx);   // #543: a Yes/No pick at the band's odds
      const o = oracleOdds(orp.expr, ctx.vars);   // G2: odds read at ask time; unreadable odds → marker (P4)
      return o.error ? `{${body}?}` : expandTemplate(`{${oracleOddsBody(o.pct, orp.swing)}}`, ctx);
    },
    reason: keywordKindReason,
  },
  { id: 'meter',
    // {meter: hp/hpmax}: a text-recipe pill (a live bar via resolveMeter, no sidecar, like {= sum()}).
    // The text IS the pill, so promotion leaves it as text; the keyword commits, so a malformed body
    // is an ATTEMPT. Top-level only: nested it is a marker.
    sniff: (body) => /^meter\s*:/i.test(body),
    classify: (p, body) => parseMeter(body) ? 'artifact' : 'invalid',
    promote: () => null,
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'action',
    // {HP -= damage}: an action pill, a text recipe like meter (run live on click). Before the
    // alternation/template kinds, since its rhs is a bare expression. Text, and top-level only.
    sniff: (body) => parseActionPill(body),
    classify: () => 'artifact',
    promote: () => null,
    resolve: braceMarker,
  },
  { id: 'repeat',
    // {3x: template}: emit the template N times. Promotes to an anonymous grammar wrapping the body.
    sniff: (body) => repeatParts(body),
    classify: () => 'artifact',
    promote: (rp, node, body) => anonGrammarToken(node, `{${body}}`),
    resolve(rp, body, ctx) {
      // Each expansion is independent (dice re-roll, rules re-pick), joined by a single space.
      // #545: a dice-shaped count ({2d4x: goblin}) rolls N fresh per expansion, clamped to [0, 99].
      let n = rp.n;
      if (rp.dice) {
        const terms = parseDice(rp.dice, ctx.vars);
        n = terms ? Math.max(0, Math.min(99, rollParsed(terms).total)) : 0;
      }
      const out = [];
      // stop the fan-out the moment the shared output budget is blown, so a nested {Nx:{Nx:…}} bomb
      // can't keep multiplying after the cap is hit (expandTemplate catches the depth; this the width).
      for (let i = 0; i < n; i++) {
        if (ctx && ctx.emitted !== undefined && ctx.emitted > GRAMMAR_OUTPUT_CAP) { out.push('…'); break; }
        out.push(expandTemplate(rp.template, ctx));
      }
      return out.join(' ').trim();
    },
  },
  { id: 'mod',
    // {beast.cap} / {3.ord}: a modified reference. A literal-integer base always resolves; an unknown
    // base is an attempt. Promotes through the grammar wrap (the load-bearing A1 decision: rule and var
    // bases both route through grammar, never the var-pill path).
    sniff: (body) => modParts(body),
    classify: (mp, body, env) => (/^\d+$/.test(mp.base) || braceRefResolves(mp.base, null, env)) ? 'artifact' : 'invalid',
    promote: (mp, node, body, env) => (/^\d+$/.test(mp.base) || env.rules[mp.base.toLowerCase()] || mp.base.toLowerCase() in env.vars)
      ? anonGrammarToken(node, `{${body}}`) : null,
    resolve(mp, body, ctx) {
      const low = mp.base.toLowerCase();
      let s;
      if (/^\d+$/.test(mp.base)) s = mp.base;             // literal integer base → apply mods to the digits
      else if (ctx.rules[low]) s = expandRule(low, ctx);
      else if (ownKey(ctx.vars, low)) s = formatVarValue(ctx.vars[low]);
      else return `{${mp.base}?}`;                         // undefined name → visible marker, mods not applied
      return applyMods(s, mp.mods);
    },
    // Name the fix, not just the miss.
    reason: (mp) => /^\d+$/.test(mp.base) ? undefined
      : 'No rule or variable named "' + mp.base + '" to build this from. Type {rule ' + mp.base + ': option | option} to define it as a rule.',
  },
  { id: 'field',
    // {weapon.damage}: a sub-rule field of a picked item (A6), or a dotted VARIABLE (a variable-base
    // projection like orc.hp). After mod so a modifier suffix wins the `.` overlap. An unresolved one
    // steps aside, so a long dotted variable can still claim it (dottedVar), and otherwise ends as
    // prose: {file.name} stays plain text at the top level, and nested, inside a generator, it is a
    // visible marker (P4).
    sniff: (body) => fieldParts(body),
    classify: (fp, body, env) => braceRefResolves(fp.base, fp.field, env) ? 'artifact' : undefined,
    promote(fp, node, body, env) {
      const b = fp.base.toLowerCase(), dotted = `${b}.${fp.field.toLowerCase()}`;
      // rules first; then a dotted VARIABLE promotes to a DISPLAY-ONLY var pill (a live value read,
      // like a bare {knownVar}); the A6 base var indirection keeps its grammar wrap last.
      if (env.rules[dotted] || env.rules[b]) { const t = anonGrammarToken(node, `{${body}}`); if (t) return t; }
      if (dotted in env.vars) return displayVarToken(node, body);
      if (b in env.vars) return anonGrammarToken(node, `{${body}}`);
      return undefined;
    },
    resolve(fp, body, ctx) {
      const s = resolveField(fp.base.toLowerCase(), fp.field.toLowerCase(), ctx);
      return s != null ? s : dottedVarReads(body, ctx.vars) ? undefined : `{${fp.base}.${fp.field}?}`;
    },
  },
  { id: 'fieldMod',
    // {weapon.damage.cap}: a field read shaped by modifiers (#545, A6 phase 2). Same verdicts as field:
    // unresolved, it steps aside, so the base variable {Orc.Name.s} of a base named Orc still reads.
    sniff: (body) => fieldModParts(body),
    classify: (fmp, body, env) => braceRefResolves(fmp.base, fmp.field, env) ? 'artifact' : undefined,
    promote(fmp, node, body, env) {
      const b = fmp.base.toLowerCase(), dotted = `${b}.${fmp.field.toLowerCase()}`;
      return (env.rules[dotted] || dotted in env.vars || env.rules[b] || b in env.vars) ? anonGrammarToken(node, `{${body}}`) : undefined;
    },
    resolve(fmp, body, ctx) {
      const s = resolveField(fmp.base.toLowerCase(), fmp.field.toLowerCase(), ctx);
      return s != null ? applyMods(s, fmp.mods) : dottedVarReads(body, ctx.vars) ? undefined : `{${body}?}`;
    },
  },
  { id: 'dottedVar',
    // {monsters.orc.hp[.mod…]}: a LONG dotted reference. Claims only when the longest dotted prefix is
    // a real variable (resolveDottedVar); otherwise later kinds read it, so an unrelated dotted phrase
    // stays literal text. Exact name → a display-only var pill; a modifier tail → the grammar wrap.
    sniff: (body, env) => dottedVarReads(body, env.vars),
    classify: () => 'artifact',
    promote: (dvp, node, body, env) => dvp.segs.join('.').toLowerCase() in env.vars
      ? displayVarToken(node, body) : anonGrammarToken(node, `{${body}}`),
    resolve: (dvp, body, ctx) => resolveDottedVar(dvp.segs, ctx.vars),
  },
  { id: 'dice',
    // {2d6}, {4d6kh3}, {2d6!}, {4dF}.
    sniff: (body, env) => diceish(body) && parseDice(body, env.vars),
    classify: () => 'artifact',
    promote(terms, node, body) {
      if (!diceShaped(body)) return undefined;
      const roll = makeDiceRoll(body);
      if (!roll) return undefined;
      (node.dice ||= []).push(roll); return `[[dice:${roll.key}]]`;
    },
    resolve: (terms, body) => diceShaped(body) ? String(rollParsed(terms).total) : undefined,
  },
  { id: 'diceTypo', attempt: true,
    // UXP-254: AFTER dice, because dice is the only pill form whose keyword is its SHAPE: placed earlier
    // it would condemn VALID Fate dice ({4dF}). The tail is a SINGLE letter on purpose: an existing pin
    // records that {2days} is prose.
    sniff: (body) => /^(\d+)d([a-z])$/i.exec(body),
    reason: (dm) => `Dice need a number of sides: try {${dm[1]}d6}. "${dm[2]}" is not a number.`,
  },
  { id: 'est',
    // {5 to 10}, {normal(8, 2)}: an uncertain estimate. SR-7: a constructor may reference variables.
    sniff: (body, env) => estParts(body, env.vars),   // the expr STRING (or null), not an object
    classify: () => 'artifact',
    promote(estE, node, body, env) {
      const rec = makeEstRoll(estE, env.vars);
      if (!rec) return undefined;
      (node.est ||= []).push(rec); return `[[est:${rec.key}]]`;
    },
    // A fresh seed per expansion, as the standalone pill does: a seed derived from the expression
    // string would give every nested estimate the same numbers (#952).
    resolve(ep, body, ctx) { const s = sampleUncertain(ep, 400, estNewSeed(), cookieNode || null, ctx.vars); return s ? formatDist(s) : `{est?}`; },
  },
  { id: 'condAttempt', attempt: true,
    // #1359: a body that reads as an attempted TEST is an attempt, not a two-way pick. Late, so every
    // legitimate colon form above has already claimed its body; nested it names the term it could
    // not read instead of a silent coin flip between "COND: THEN" and "ELSE".
    sniff: (body) => condAttempt(body),
    resolve: (p, body) => `{${splitCondTop(body, ':')[0].trim()}?}`,
    reason: (p, body) => condAttemptReason(body),
  },
  { id: 'keyword', attempt: true,
    // #1591: a keyword committed and nothing above accepted its tail, so it is an attempt, not a pick.
    // Without it {meter: a | b} would be announced as staying text and then frozen as "meter: a".
    sniff: (body) => keywordCommitted(body),
    reason: keywordKindReason,
  },
  { id: 'alternation',
    // {a | b 2 | c}: an anonymous grammar.
    sniff: (body) => { const alts = splitTopLevel(body, '|'); return alts.length > 1 && alts; },
    classify: () => 'artifact',
    promote: (alts, node, body) => anonGrammarToken(node, body),
    resolve: (alts, body, ctx) => expandTemplate(pickWeightedAlt(alts.map(parseAlt), ctx.vars).template, ctx),
  },
  { id: 'name',
    // {color} → a known rule/table; {strength} → a display-only variable pill. A stray {word} that
    // matches neither is an attempt at the top level and a marker nested.
    sniff: (body) => /^[a-z_][\w]*$/i.test(body),
    classify(p, body, env) {
      const low = body.toLowerCase();
      return (env.rules[low] || ownKey(env.vars, low) || varDistRec(env.vars, low)) ? 'artifact' : 'invalid';
    },
    promote(p, node, body, env) {
      const low = body.toLowerCase();
      if (env.rules[low]) { const t = anonGrammarToken(node, `{${body}}`); if (t) return t; }
      // #952: a distribution is not IN the resolved map (it is not a number), so the sibling lane is
      // consulted too, or {cost} stays raw prose for the very variable just declared.
      const cv = env.vars;
      if (low in cv || varDistRec(cv, low)) return displayVarToken(node, body);
      return null;
    },
    resolve(p, body, ctx) {
      const low = body.toLowerCase();
      if (ctx.rules[low]) return expandRule(low, ctx);
      if (ownKey(ctx.vars, low)) return formatVarValue(ctx.vars[low]);
      return `{${body}?}`;
    },
    reason: (p, body) => BARE_KEYWORD_REASON[body.toLowerCase()]
      || 'No rule or variable named "' + body + '" is defined. Type {rule ' + body + ': option | option} to make it a rule, {' + body + ' := 5} to make it a variable, or wrap it in backticks to keep it as text.',
  },
  { id: 'bracedMod',
    // {{a|b}.cap}: a modifier chain on an inline generator. Before template so a trailing .mod is a
    // modifier, not glued text. Valid iff the {…} base is a valid pill; promotes as one brace group so
    // the nested walk resolves the base and folds the modifiers.
    sniff: (body) => bracedModParts(body),
    classify: (bmc, body, env) => classifyBraceBody(bmc.inner.slice(1, -1), env.rules, env.vars) === 'artifact' ? 'artifact' : 'invalid',
    promote: (bmc, node, body, env) => classifyBraceBody(bmc.inner.slice(1, -1), env.rules, env.vars) === 'artifact'
      ? anonGrammarToken(node, `{${body}}`) : null,
    resolve: (bmc, body, ctx) => applyMods(expandTemplate(bmc.inner, ctx), bmc.mods),
    reason: templateReason,
  },
  { id: 'bracedDice',
    // {{a}d{b}} / {2d{sides}}: a parametrized die. Before template so it is a die, not glued text.
    // Params re-resolve each roll (a live pool size).
    sniff: (body) => bracedDiceParts(body),
    classify: () => 'artifact',
    promote: (p, node, body) => anonGrammarToken(node, `{${body}}`),
    resolve(p, body, ctx) {
      const terms = parseDice(expandTemplate(body, ctx), ctx.vars);
      return terms ? String(rollParsed(terms).total) : `{${body}?}`;   // params didn't make a valid die → marker (P4)
    },
  },
  { id: 'template',
    // {Ael|Bor}{ric|wyn} glue template (#916): ONE anonymous grammar whose single alternative is the
    // template. Template-SHAPED with a part that does not resolve is an ATTEMPT, so it earns the cue and
    // the anti-shred guard instead of being shredded into orphan pills; a bare-word chunk
    // ({see {color} sample}) fails templateAttempt and stays prose.
    sniff: (body) => templateAttempt(body),
    classify: (t, body, env) => t.bodies.every(b => classifyBraceBody(b, env.rules, env.vars) === 'artifact') ? 'artifact' : 'invalid',
    promote: (t, node, body, env) => t.bodies.every(b => classifyBraceBody(b, env.rules, env.vars) === 'artifact')
      ? anonGrammarToken(node, body) : null,
    resolve: (t, body, ctx) => t.bodies.every(b => classifyBraceBody(b, ctx.rules, ctx.vars) === 'artifact')
      ? expandTemplate(body, ctx) : `{${body}?}`,
    reason: templateReason,
  },
  { id: 'colonless', attempt: true,
    // #1501: a generate keyword one punctuation mark short ({shuffle {a|b}}). Only a nested brace can be
    // shredded, so only a nested brace triggers it. Not position-sensitive: it excludes any body
    // carrying its colon, so no valid form can reach it wherever it sits.
    sniff: (body) => colonlessGenerateKeyword(body),
    reason(ck) {
      // #1538: "needs a colon after deck" would send the reader to {deck: …}, which is the mistake.
      if (FAMILY_NAME_CUE[ck]) return FAMILY_NAME_CUE[ck];
      return `This needs a colon after ${ck}: try {` + (REPEAT_KEYWORD_RE.test(ck) ? `${ck}: {a|b}` : GENERATE_FORM_HINT[ck]) + '}.';
    },
  },
  { id: 'diceAttempt', attempt: true,
    // Dice-looking but unparseable: an attempted roll. Last, so every form above has had its chance.
    sniff: (body) => diceish(body),
    reason(p, body, env) {
      if (DICE_ATTEMPT.test(body.replace(/\s/g, ''))) return 'This looks like a dice roll but is missing its number of sides. Try a form like 2d6 or d20.';
      // #1776: dice that read, around a name with no value here. Name the value, as {= } does.
      const probe = diceArithProbe(body);
      const phrase = probe && mathReasonPhrase(mathErrorReason(probe, env.vars), probe);
      if (phrase) return 'This roll uses ' + phrase + '.';
      return 'This looks like a dice roll but could not be read. Try a form like 2d6 or d20+3.';
    },
  },
];
// The first kind that claims `body` for `walk`, and what it answered, or null when none does. Pure as
// far as the walk method is (promotion writes the node it is handed).
function braceClaim(walk, body, env, node, say) {
  for (const kind of BRACE_KINDS) {
    const fn = kind[walk] || (kind.attempt && BRACE_ATTEMPT[walk]);
    if (!fn) continue;
    const p = kind.sniff(body, env);
    if (!p) continue;
    const answer = walk === 'promote' ? fn(p, node, body, env, say) : fn(p, body, env);
    if (answer !== undefined) return { kind, p, answer };
  }
  return null;
}
// The id of the kind a body classifies as, or null for prose. Pure; the census reads it.
// test hook: the BRACE_KINDS census in tests/test.mjs is its only caller.
function braceKindOf(body, rules, vars) {
  return braceClaim('classify', String(body ?? '').trim(), { rules, vars })?.kind.id ?? null;
}
function classifyBraceBody(body, rules, vars) {
  body = (body || '').trim();
  if (!body) return 'literal';
  return braceClaim('classify', body, { rules, vars })?.answer ?? 'literal';
}
