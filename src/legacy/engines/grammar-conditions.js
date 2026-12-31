
// Parse a conditional brace body `COND : THEN [| ELSE]` (Ink-style conditional
// text — emit THEN when COND holds, else ELSE). COND is an evalMath comparison;
// THEN/ELSE are grammar templates (ELSE optional → ''). Detection is purely
// SYNTACTIC — a top-level `:` whose left side is a single (no top-level `|`)
// comparison — so it never depends on whether a variable is defined yet, and a
// plain alternation `{a|b}` or rule definition never reads as a conditional. A
// leading `=` ({= expr}) is an expression, not a conditional. Returns the parts
// or null. THEN is the text before the first top-level `|`, ELSE is the rest;
// to alternate inside a branch, wrap it in braces (`{c>0: {a|b} | x}`).
function condParts(body) {
  body = (body || '').trim();
  if (!body || body[0] === '=') return null;
  // #1363: quote-aware for the two splits that decide what the CONDITION is, so a quoted query
  // carrying a `:` or a `|` (count("is:todo"), count("#a | #b")) reaches the test intact.
  const segs = splitCondTop(body, ':');
  if (segs.length < 2) return null;                               // no top-level `:`
  const cond = segs[0].trim();
  if (!cond || splitCondTop(cond, '|').length > 1) return null;   // a `|` before the `:` → alternation, not a conditional
  // A comparison, OR a bare FUNCTION CALL. #1365: the comparison requirement exists to keep detection
  // syntactic and to stay clear of the inline rule definition `{name: a | b}` — but that ambiguity is
  // only real for a BARE IDENTIFIER. A rule name cannot contain a paren, so `{here("is:done"): ✓ | ☐}`
  // and `{and(a, b): both | not both}` are unambiguous on their face and need no marker to disambiguate
  // them. Nonzero is true, the same truthiness and()/or()/not() already use, so a predicate or a count
  // reads as a test directly: `{count("is:todo"): still going | all done}` is the ∃ form without the
  // `> 0`. A call that will not evaluate still fails visibly through evalMath's null, as before.
  if (!/==|!=|<|>/.test(cond) && !/^[a-z_]\w*\s*\(/i.test(cond)) return null;
  const rest = body.slice(segs[0].length + 1);
  const alts = splitTopLevel(rest, '|');
  return { cond, then: alts[0].trim(), else: alts.length > 1 ? alts.slice(1).join('|').trim() : '' };
}

// splitCondTop(str, sep) — splitTopLevel plus QUOTE awareness, for the conditional only. #1363.
//
// splitTopLevel tracks brace depth alone, so a `:` inside a quoted search would split the
// conditional before its own separator:
//   splitTopLevel('count("is:todo") > 0: yes | no', ':') → ['count("is', 'todo") > 0', ' yes | no']
// The same applies to `|`: condParts rejects a condition carrying a top-level
// pipe (that is how it tells a conditional from an alternation), so `count("#a | #b") > 0` needs this.
//
// DELIBERATELY NOT a change to splitTopLevel itself. That function is shared by templates,
// alternations, decks and rule bodies, where a quote is ordinary prose and protecting it would
// change unrelated behaviour. Only the two splits that decide what the CONDITION is use this.
// The ARM split keeps splitTopLevel: arms are grammar templates, and `{c: he said "a | b" | none}`
// is genuinely ambiguous — a quote there is prose, not a delimiter.
function splitCondTop(str, sep) {
  const out = []; let depth = 0, q = '', cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (q) { cur += ch; if (ch === q) q = ''; continue; }   // inside a quoted run: nothing separates
    if (ch === '"' || ch === "'") { q = ch; cur += ch; }
    else if (ch === '{') { depth++; cur += ch; }
    else if (ch === '}') { depth = Math.max(0, depth - 1); cur += ch; }
    else if (ch === sep && depth === 0) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// condAttempt(body) — TRUE when a body reads as an attempted TEST that condParts refused.
//
// condParts requires a real comparison (`==`/`!=`/`<`/`>`) so detection stays syntactic. A
// body that misses that gate does not stay put: it falls through to the ALTERNATION branch, and
// `{COND: THEN | ELSE}` becomes a 50/50 coin flip between the literal strings "COND: THEN" and
// "ELSE", frozen, with an ordinary pill and a "Click to re-generate" tooltip (#1359).
//
// The remedy is the same KEYWORD-COMMIT shape `seq`/`rule`/`shuffle`/`markov`/`prop` already carry: once the
// text commits to being a test, a tail that will not parse is an ATTEMPT, never prose.
//
// The tells are a CLOSED SET, and every one of them is a character or word a rule NAME can never
// contain — so the inline rule-definition form `{name: a | b}` is untouched by construction, and no
// resolution lookup is involved (P1: meaning never depends on whether something happens to exist).
//   ≥ ≤ ≠   the typographic comparisons — evalMath maps them, condParts' sniff never listed them
//   || &&   the programmer's reflex for the connectives
//   = alone a single equals where == was meant
//   and/or/not, or any fn( — the logic functions, which DO evaluate; only the sniff blocked them
//
// DELIBERATELY OUT: a bare identifier on the left (`{done: finished | still going}`). That is
// genuinely ambiguous with the inline rule definition, and the record is explicit that ambiguity of
// this kind is settled by a reserved keyword rather than by inference. Closing it needs the
// truthiness FORM decided and signed off, so it stays a coin flip here and is filed, not fudged.
// Also out: a multi-word left side with no tell (`{mood is angry: yell | calm}`) — widening to "any
// left side that is not a valid name" would reclassify prose-ish bodies and is its own decision.
function condAttempt(body) {
  body = (body || '').trim();
  if (!body || body[0] === '=') return false;
  // #1363: read the boundary the quote-aware way, but fall back to the plain split when an
  // UNBALANCED quote means the quote-aware one never finds a boundary. Without that fallback a
  // half-typed `{count("is:todo) > 0: yes | no}` would stop being an attempt and become a
  // coin flip.
  const segs = splitCondTop(body, ':'), plain = splitTopLevel(body, ':');
  if (plain.length < 2) return false;                // no top-level `:` under either reading
  const left = (segs.length > 1 ? segs[0] : plain[0]).trim();
  if (!left) return false;
  if (condParts(body)) return false;                 // a real conditional, not an attempt
  if (/^[a-z_]\w*(\.[a-z_]\w*)*$/i.test(left)) return false;   // a valid rule NAME → the rule form
  if ((body.match(/"/g) || []).length % 2 === 1) return true;    // an unclosed quote is an attempt
  return /≥|≤|≠|\|\||&&|\band\b|\bor\b|\bnot\b|[a-z_]\w*\s*\(|(^|[^<>!=])=([^=]|$)/i.test(left);
}

// condAttemptReason(body): the P4 half of condAttempt. Name the fix, not just the miss.
// Each arm answers the tell that made it an attempt, and shows the
// working form, because a cue that is not followable is the defect it was written to close. Pure.
function condAttemptReason(body) {
  const left = splitCondTop((body || '').trim(), ':')[0] || '';
  // An unclosed quote lets a `:` inside the search split the test from its answers, so the test
  // loses its comparison. The marker shows the split
  // point (`{count("is?}`), which is the diagnosis; this sentence is what makes it readable.
  if ((left.match(/"/g) || []).length % 2 === 1)
    return 'A search inside a test cannot contain a colon, because the colon is what separates the test from its answers. Try a tag: {count("#todo") > 0: still going | all done}.';
  if (/≥|≤|≠/.test(left))
    return 'A test compares with >=, <= and != rather than the typed symbols. Try {score >= 70: pass | resit}.';
  if (/\|\||&&/.test(left))
    return 'A test joins conditions with or(…) and and(…) rather than || and &&. Try {or(hp < 5, cursed > 0): rest | press on}.';
  if (/(^|[^<>!=])=([^=]|$)/.test(left))
    return 'A test compares with == rather than a single =. Try {danger == 5: yes | no}.';
  return 'A test needs a comparison, so and(…), or(…) and not(…) take comparisons of their own. Try {and(cost > 30, qty < 5): both | not both}.';
}

// unresolvedRefs(result) / unresolvedNote(...) — the SAME courtesy #1361 gave a conditional, for a
// result that is only PARTLY unresolved.
//
// resolveBrace writes a `{name?}` marker wherever a name has no rule and no variable, and a record
// is expanded ONCE, at creation. So a rule declared above the rules it calls freezes its markers
// forever: `{rule tavern: The {adjective} {noun}}` written above `adjective` opens reading
// "The {adjective?} {noun?}" on every load. The empty-state branch below cannot see it, because
// it tests the WHOLE result (`^\{…\?\}$`) and this result is mostly real text.
//
// Nothing new is minted for the copy. A name that still does not resolve gets braceAttemptReason,
// the exact sentence plain text already gives for the same miss, so `{adjective}` is explained the
// same way whether it is loose in a point or frozen inside a pill (P1). A name that DOES resolve
// now is the #1361 case in a different tense: it is not missing, the pill is simply older than it.
const MARKER_KEYWORDS = new Set(['cond', 'markov', 'est', 'meter']);   // keyword sentinels, not name lookups
function unresolvedRefs(result) {
  const out = [];
  for (const m of String(result ?? '').matchAll(/\{([A-Za-z_][A-Za-z0-9_.]*)\?\}/g)) {
    const name = m[1];
    if (MARKER_KEYWORDS.has(name.toLowerCase())) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}
// `verb` is the pill's own re-run word (re-generate / re-roll / draw again), so the advice matches
// the gesture that pill actually offers. Returns '' for a clean result. Pure.
function unresolvedNote(result, rules, vars, verb) {
  const names = unresolvedRefs(result);
  if (!names.length) return '';
  const has = (n) => {
    const base = String(n).split('.')[0].toLowerCase();
    return !!((rules && rules[base]) || (vars && Object.prototype.hasOwnProperty.call(vars, base)));
  };
  // Report the one that is still MISSING first: that is the actionable half, and a click will not
  // fix it. Naming the first (rather than all) follows braceAttemptReason's template arm, which
  // names the first failing part so the reader is not left re-reading three groups.
  const missing = names.find(n => !has(n));
  if (missing) return braceAttemptReason(missing, rules || Object.create(null), vars || Object.create(null));
  return `“${names[0]}” has a value now, but this was generated before it did. Click to ${verb}`;
}

// condEmptyMessage(cond, vars) — what a conditional whose TEST could not be read should say.
//
// #1361. `resolveBrace` returns `{COND?}` when a condition will not resolve, and renderGrammarPill
// funnels every `{…?}` marker through one branch shared with `{roll:}` — the CSS comment says so
// ("a roll/cond that matched nothing"). For a roll the copy is right. For a conditional it is
// not: nothing is MATCHED (a name failed to resolve), and a conditional re-judges to the same
// answer on a click, so this names the term that actually failed.
//
// No new copy is minted here: the reason comes from mathReasonPhrase, the same phrase the #ERR pill
// and the /check dialog already speak, so a name that will not resolve is explained one way
// everywhere (P1). Returns { shown, cta }. Pure — vars are explicit.
function condEmptyMessage(cond, vars) {
  const c = String(cond || '').trim();
  const v = vars || {};
  // Which arm judged it decides how to explain it. strCondVerdict answers null when the condition is
  // not a text comparison at all, NaN when it is one whose reference will not resolve.
  const sv = strCondVerdict(c, v);
  const isText = sv !== null;
  // NB mathErrorReason returns '' (not null) for an expression it finds nothing wrong with, so this
  // is a FALSY test, not `=== null`.
  const reason = isText ? '' : mathErrorReason(c, v);
  const readsNow = isText ? !isNaN(sv) : !reason;
  // A conditional written ABOVE the variable it reads freezes unresolved on load (promotion walks
  // top-down) and ONE CLICK fixes it. Telling that user to "give the name a value" is wrong twice:
  // the value exists, and the fix is a click. Derived from whether the test reads NOW rather than
  // from the stale flag, because a pill that never resolved recorded no deps and so is never
  // "stale".
  if (readsNow)
    return { shown: 'can’t tell yet',
             cta: `“${c}” has a value now, but this was judged before it did. Click to re-judge` };
  if (isText)
    return { shown: 'can’t tell yet',
             cta: `Could not read the test “${c}”. A text test compares a name with a quoted word, so the name needs a value. Click to edit` };
  const phrase = mathReasonPhrase(reason, c);
  return {
    shown: 'can’t tell yet',
    cta: phrase ? `Could not read the test “${c}”: ${phrase}. Click to edit`
                : `Could not read the test “${c}”. Check the names it uses. Click to edit`,
  };
}

// String-equality conditional arm (#540). A conditional's test is normally an evalMath
// comparison — number-only, so a TEXT pick var ({mood := {angry|calm}}) could never drive
// a branch (#429 fixed the numeric half; this is the text half). A condition qualifies
// only when it is a single == / != with a QUOTED side ({mood == "angry"}) — the quote is
// the sniff anchor, reusing the inventory's existing text escape hatch, so detection
// stays syntactic and no numeric condition changes meaning. The unquoted side must be a
// bare identifier resolving through the VARS map (rules are re-rolled per evaluation, so
// comparing one would be a coin flip, not a test — deliberately out). Comparison is
// trimmed + case-insensitive, matching the engine's lowercased-identifier conventions.
// The conditional's own splits (the `:` boundary and the `|` check
// that tells a conditional from an alternation) are quote-aware (#1363), so `mood == "a:b"`
// and `count("is:todo") > 0` reach the test intact. The ARM split is deliberately still
// plain: a quote in a branch is prose, not a delimiter. evalMath never sees any of this — its number-only
// contract is untouched. Returns 1/0 (verdict), null (not a string condition — caller
// falls through to evalMath), or NaN (string condition, unresolvable ref → {cond?}).
function strCondVerdict(cond, vars) {
  const m = /^(.+?)\s*(==|!=)\s*(.+)$/s.exec((cond || '').trim());
  if (!m) return null;
  const lq = isQuotedLiteral(m[1]), rq = isQuotedLiteral(m[3]);
  if (!lq && !rq) return null;                          // no quoted side → numeric comparison
  const side = s => {
    s = s.trim();
    if (isQuotedLiteral(s)) return s.slice(1, -1);
    if (!/^[a-z_]\w*$/i.test(s)) return undefined;      // only a bare name can resolve as text
    const low = s.toLowerCase();
    if (vars && Object.prototype.hasOwnProperty.call(vars, low)) return String(formatVarValue(vars[low]));
    return undefined;
  };
  const a = side(m[1]), b = side(m[3]);
  if (a === undefined || b === undefined) return NaN;
  const eq = a.trim().toLowerCase() === b.trim().toLowerCase();
  return (m[2] === '==') === eq ? 1 : 0;
}
