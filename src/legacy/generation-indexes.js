

// ═══════════════════ DOMAIN: Generation engines & indexes ═══════════════════
// ─── roll tables (legacy → grammar migration) ────────────────────────────────
// Roll tables collapsed into the grammar engine (June 2026): a named table IS a
// one-rule grammar (`loot: sword | shield 2`).
// The separate [[rolltable:KEY]] artifact, sidecar, and dialog
// are retired; legacy records migrate on load (migrateRolltables, called from
// migrateNodePrefixes) into grammar records with the frozen result preserved —
// a migration never re-rolls. parseRolltable survives ONLY to read the legacy
// definition format (one entry per line, optional trailing integer weight).

function parseRolltable(def) {
  const lines = (def || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const entries = [];
  for (const line of lines) {
    const wm = line.match(/^(.*?)\s+(\d+)\s*$/);
    const text = wm ? wm[1].trim() : line.trim();
    const weight = wm ? parseInt(wm[2], 10) : 1;
    if (!text || weight < 1) return null;
    entries.push({ text, weight });
  }
  return entries.length ? entries : null;
}

// Convert a legacy roll-table definition to a single grammar rule line:
// "sword\nshield 2" + name "loot" → "loot: sword | shield 2". Returns null if
// the def doesn't parse OR the produced line doesn't round-trip through
// parseRules to the same alternatives (an entry containing a top-level `|` or
// unbalanced braces would silently change meaning — refuse instead). Pure.
function rolltableDefToRules(def, name) {
  const entries = parseRolltable(def);
  if (!entries) return null;
  const ruleName = ((name || '').trim() || 'origin').toLowerCase();
  if (!/^[a-z_][\w]*$/.test(ruleName)) return null;
  const rhs = entries.map(e => e.weight === 1 ? e.text : `${e.text} ${e.weight}`).join(' | ');
  const line = `${ruleName}: ${rhs}`;
  const parsed = parseRules(line);
  const alts = parsed?.rules[ruleName];
  if (!alts || alts.length !== entries.length
      || !alts.every((a, i) => a.template === entries[i].text && a.weight === entries[i].weight)) return null;
  return line;
}

// Per-node legacy migration (called from migrateNodePrefixes, which recurses):
// every rolltable record becomes a grammar record (same key — the token charset
// is shared — frozen result preserved; unnamed tables get the synthetic `origin`
// rule + anon flag, the UXP-33 rule, so they never register doc-wide). Every
// [[rolltable:KEY]] token is rewritten to [[grammar:KEY]]; a record that can't
// convert is dropped, so its token renders the standard dead-record `?` pill.
// Safe to re-run (no-op without legacy data). Pure over the node.
function migrateRolltables(n) {
  if (n.rolltable?.length) {
    for (const rt of n.rolltable) {
      const nm = (rt.name || '').trim();
      const rules = rolltableDefToRules(rt.def, nm);
      if (rules) {
        const origin = (nm || 'origin').toLowerCase();
        const rec = { key: rt.key, def: rules, origin, result: rt.result ?? '' };
        if (!nm) rec.anon = true;
        (n.grammar ||= []).push(rec);
      }
    }
    n.text = n.text.replace(/\[\[rolltable:([a-z0-9]+)\]\]/gi, '[[grammar:$1]]');
  }
  delete n.rolltable;
}

// ─── generative grammar engine ───────────────────────────────────────────────
// A recursive-substitution engine (Tracery-style) that is the generative core:
// alternation {a|b|c}, named rule refs {name}, dice {2d6}, and expressions
// {= 2*r} all share one brace syntax and can nest. Rules are document-wide
// (see collectRules) so any grammar pill can reference rules declared anywhere.
// Pure: no DOM. Tested standalone in Node (see working notes).

const DICE_SNIFF = /^[+-]?\d*d[0-9Ff]/i;
// Does a body look like a roll? Dice first ({2d6+a}), OR a die inside a body that is otherwise
// arithmetic ({a+1d6}, {2*1d6+a}), so the operand order never decides (G1). Prose with a die in it
// ({roll a d6 later}) is not arithmetic, so it stays prose. A sniff only: parseDice still decides.
function diceShaped(body) {
  const s = String(body == null ? '' : body);
  if (DICE_SNIFF.test(s.replace(/\s/g, ''))) return true;
  return mathHasDice(s) && diceArithProbe(s) !== null;
}
// The body with every die read as 1, when what is left is arithmetic (any name reads as 1 too),
// else null. diceShaped's test, and the cue's way to ask what is wrong besides the dice (#1776).
function diceArithProbe(s) {
  const probe = String(s).replace(new RegExp(MATH_DICE_RE.source, 'gi'), '1');
  // two operands with only a space between them are words, not math (evalMath ignores the space)
  return !/[\w.)]\s+[\w.(]/.test(probe) && evalMath(probe, _VAR_PROBE) !== null ? probe : null;
}
// A die STARTED but missing its number of sides: {2d}, {2d+3}, {10d}. The `d` must be followed by
// end-of-body or a +/- modifier, so prose like {2days}/{2dogs} (a letter after d) stays literal and
// a valid/other-broken die ({2d6}, {2d6x}) is left to DICE_SNIFF. Used to flag the faceless attempt
// as an ATTEMPT (a .brace-attempt cue), not silent plain text.
const DICE_ATTEMPT = /^[+-]?\d+d(?=$|[+\-])/i;

// Split `str` on top-level `sep`, ignoring separators nested inside {...}.
function splitTopLevel(str, sep) {
  const out = []; let depth = 0, cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '{') { depth++; cur += ch; }
    else if (ch === '}') { depth = Math.max(0, depth - 1); cur += ch; }
    else if (ch === sep && depth === 0) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// The brace walks that call matchBrace from every `{` (mdInline's nested pass, promoteInlineShorthand)
// cost O(length x nesting depth), so a hostile `{{{…}}}` five thousand deep took over 20 s to render.
// Real pills nest a handful deep (4 is the deepest in the guide); past 32 the walks are skipped.
// A literal default, not a const: mdInline sits far above this line and may run before it does.
function braceDepthExceeds(s, max = 32) {
  let d = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') { if (++d > max) return true; }
    else if (s[i] === '}' && d) d--;
  }
  return false;
}

// Index of the `}` matching the `{` at `open`; -1 if unmatched.
function matchBrace(str, open) {
  let depth = 0;
  for (let i = open; i < str.length; i++) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// Inline backtick code spans are the escape hatch: `{2d6}` should stay LITERAL, not promote to a pill.
// mdInline already stashes `code` at render time, but promotion mutates node.text on exitEdit BEFORE any
// render, so the promoter must skip braces inside a code span itself or the backticks end up wrapping a
// pill. codeSpanRanges finds each span's [start, end] (inclusive of the backticks), matching mdInline's
// same-line `code` regex (/`([^`\n]+)`/g), so promotion and render agree on what "inside code" means.
// Pure. inCodeSpan(ranges, i) tests whether offset i falls inside any span.
function codeSpanRanges(text) {
  const ranges = [];
  const re = /`([^`\n]+)`/g;
  let m;
  while ((m = re.exec(text)) !== null) ranges.push([m.index, m.index + m[0].length - 1]);
  return ranges;
}
function inCodeSpan(ranges, i) {
  for (const [s, e] of ranges) if (i >= s && i <= e) return true;
  return false;
}

// One alternative "template 2" → {template, weight}; trailing integer = weight.
// Parse one alternation alt → { template, weight } or { template, weightExpr }.
// The trailing weight is a bare integer (`b 2`) OR a `{= expr}` brace (`b {= str}`
// — A5 dynamic odds: resolved at pick time against the doc vars, reusing the math
// form, no new sigil). A weight is taken only when a non-empty template precedes
// it, so a bare computed-value alt (`{= 2d6}`) stays content, not a zero-template
// weight. Same trailing-token convention as the numeric weight it extends.
function parseAlt(a) {
  // The weight EXPRESSION may not span a brace (#1354). A conditional or repeat is promoted as
  // `origin: {BODY}`, so the body's OWN closing `}` sits at the end of the string and a
  // brace-spanning capture would swallow everything from the first ` {=` to it:
  //   {cost > budget: OVER by {= cost - budget} | under}
  //     → template "{cost > budget: OVER by",  weightExpr "cost - budget} | under"
  // A weight is a math expression and evalMath is number-only by contract, so a legitimate weight
  // never contains a brace — [^{}] is the whole fence, and it is what lets ` {=` inside a branch
  // mean "a computed value here" instead of "a weight for this alternative".
  // templateAttempt carries the MIRROR of this pattern as a guard; the two move together.
  const em = a.match(/^([\s\S]*?\S)\s+\{=\s*([^{}]+?)\s*\}\s*$/);
  if (em) return { template: em[1].trim(), weightExpr: em[2].trim() };
  // The template must be NON-EMPTY, exactly as the `{= }` weight pattern above requires with its
  // `\S` (#1378). Without it a lone integer alternative ` 2 ` parses as "empty template, weight 2",
  // so `{damage := 1 | 2 | 3}` would roll empty. A weight needs something to weigh; an alternative
  // that is only a number is an ITEM.
  const wm = a.match(/^([\s\S]*?\S)\s+(\d+)\s*$/);
  return { template: (wm ? wm[1] : a).trim(), weight: wm ? parseInt(wm[2], 10) : 1 };
}

// Parse a multi-line definition into {rules:{name:[{template,weight}]}, order:[]}.
// "name: a | b 2 | c" per line; "//" lines are comments. null if malformed.
function parseRules(def) {
  const rules = Object.create(null); const order = [];  // null-proto: rules named `constructor`/`__proto__` must be real keys, not prototype hits
  for (const raw of (def || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const ci = line.indexOf(':');
    if (ci < 0) return null;
    const name = line.slice(0, ci).trim().toLowerCase();
    // Dotted names register a sub-rule field (A6 hierarchical items): `sword.damage: 1d8`
    // keys a rule `sword.damage`, read via {weapon.damage}. A stray/empty segment
    // (`.x`, `a..b`) is rejected, like a bare bad name.
    if (!/^[a-z_][\w]*(\.[a-z_][\w]*)*$/.test(name)) return null;
    const rhs = line.slice(ci + 1).trim();
    if (!rhs) return null;
    // Keep an alt with a non-empty template and either a static weight ≥ 1 OR a
    // dynamic {= expr} weight (which has no numeric `weight`, only `weightExpr`), so the
    // rule-level `a | b {= w}` and the inline `{a|b {= w}}` forms agree (P5).
    const alts = splitTopLevel(rhs, '|').map(parseAlt).filter(a => a.template !== '' && (a.weightExpr != null || a.weight >= 1));
    if (!alts.length) return null;
    if (!(name in rules)) order.push(name);
    rules[name] = alts;
  }
  return order.length ? { rules, order } : null;
}

// #582: the TOLERANT twin of parseRules, for DATA PACKS ONLY. The strict parseRules
// returns null on the first bad line — the right contract for a `[[grammar:]]` pill
// (an invalid body stays literal text, the documented escape hatch), but total silent
// data loss for a hand-authored pack (one fat-fingered colon, or a `#` section header,
// zeroes every rule). This keeps the good rules and reports what it dropped, so a big
// pack survives a typo. Per-line semantics are IDENTICAL to strict parsing because each
// line is fed through parseRules itself (no logic fork): a line parses here iff it would
// parse there. `#` comment lines are skipped, matching the existing `//` support and the
// tag-sigil convention used everywhere else. Pure; returns { rules, order, dropped:[…] }
// where dropped is the list of offending source lines (for a P4 count in the manager).
function parseRulesLoose(def) {
  const rules = Object.create(null); const order = []; const dropped = [];
  for (const raw of (def || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;   // blank / comment
    const one = parseRules(line);                                           // reuse the strict per-line parser
    if (!one) { dropped.push(line); continue; }                             // bad line: drop it, keep the rest
    for (const name of one.order) { if (!(name in rules)) order.push(name); rules[name] = one.rules[name]; }
  }
  return { rules, order, dropped };
}

// Weighted random choice among [{...,weight}] entries.
// Weighted random pick. A weight may be a static number or a `{= expr}` resolved
// now against `vars` (A5). An unresolved expr → neutral weight 1 (the alt is not
// dropped); a numeric ≤ 0 → 0, so `{= cond ? 1 : 0}` can conditionally disable an
// alt. An all-zero total falls back to the last alt rather than dividing by zero.
function altWeight(a, vars = {}) {
  if (a.weightExpr != null) {
    const v = evalMath(a.weightExpr, vars);
    return v === null ? 1 : Math.max(0, v);
  }
  return a.weight;
}
function pickWeightedAlt(alts, vars = {}) {
  const ws = alts.map(a => altWeight(a, vars));
  const total = ws.reduce((s, w) => s + w, 0);
  if (total <= 0) return alts[alts.length - 1];
  let r = srand() * total;
  for (let i = 0; i < alts.length; i++) { r -= ws[i]; if (r < 0) return alts[i]; }
  return alts[alts.length - 1];
}

// Replace every {...} in a template via resolveBrace, recursively.
// A running output budget on the ctx catches the {Nx:} repeat
// bomb — {99x:{99x:{99x:{99x:a}}}} multiplies WIDTH inside a single depth increment, so expandRule's
// depth>200 / cycle (↻) guards never fire, and it OOM-crashes the tab (and re-detonates on every
// reopen, since the text persists). expandTemplate is the one chokepoint every character flows
// through, so budgeting HERE covers repeat, deep recursion, and any future blowup at one point. Past
// the cap, expansion stops and returns the existing `…` truncation marker (mirrors the ↻/… hatches).
const GRAMMAR_OUTPUT_CAP = 100000;   // chars — a legit expansion is tiny; this only trips a bomb
function expandTemplate(tpl, ctx) {
  if (ctx && ctx.emitted === undefined) ctx.emitted = 0;   // seed the shared budget on first entry
  let out = '', i = 0;
  while (i < tpl.length) {
    if (ctx && ctx.emitted + out.length > GRAMMAR_OUTPUT_CAP) return out + '…';   // budget blown → truncate
    if (tpl[i] === '{') {
      const j = matchBrace(tpl, i);
      if (j < 0) { out += tpl[i++]; continue; }
      out += resolveBrace(tpl.slice(i + 1, j), ctx);
      i = j + 1;
    } else out += tpl[i++];
  }
  if (ctx) ctx.emitted += out.length;   // account this frame's output against the shared budget
  return out;
}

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

// ─── text modifiers (A1) ─────────────────────────────────────────────────────
// A `.mod` suffix on a rule/variable reference shapes its output: {beast.a} →
// "an ogre", {noun.s} → "foxes", {name.cap} → "Name", chainable {beast.a.cap} →
// "A dragon". A closed set of canonical tokens, one per function, NO aliases (grown
// via explicit sign-off only — .poss/.ing landed through #545). Detection is
// syntactic (modParts, like condParts); the base resolves through the existing
// rule/var machinery and applyMods folds the modifiers left-to-right. The only new
// lexical element is the `.mod` suffix — a recorded P5 decision (ux-discipline §2).

// Common-irregulars dictionaries for the word-shaping heuristics. Curated and CLOSED:
// the point is the words prose actually trips on (child→childs read as a typo), not a
// lexicon — anything absent falls through to the regular rules, the same documented-
// heuristic honesty as before. Lookup is lowercased; irregularLookup restores a leading
// capital ("Child" → "Children") so .cap-shaped bases survive the substitution.
const IRREGULAR_PLURALS = Object.assign(Object.create(null), {
  man: 'men', woman: 'women', child: 'children', person: 'people',
  foot: 'feet', tooth: 'teeth', goose: 'geese', mouse: 'mice', ox: 'oxen',
  die: 'dice', sheep: 'sheep', deer: 'deer', fish: 'fish',
});
const IRREGULAR_PAST = Object.assign(Object.create(null), {
  be: 'was', go: 'went', do: 'did', have: 'had', say: 'said', make: 'made',
  take: 'took', come: 'came', see: 'saw', know: 'knew', get: 'got', give: 'gave',
  find: 'found', think: 'thought', tell: 'told', become: 'became', leave: 'left',
  feel: 'felt', keep: 'kept', begin: 'began', bring: 'brought', buy: 'bought',
  catch: 'caught', choose: 'chose', cut: 'cut', deal: 'dealt', draw: 'drew',
  drink: 'drank', eat: 'ate', fall: 'fell', fight: 'fought', fly: 'flew',
  forget: 'forgot', hear: 'heard', hit: 'hit', hold: 'held', lead: 'led',
  lose: 'lost', meet: 'met', pay: 'paid', put: 'put', ride: 'rode', ring: 'rang',
  rise: 'rose', run: 'ran', sell: 'sold', send: 'sent', set: 'set', shake: 'shook',
  shoot: 'shot', sing: 'sang', sit: 'sat', sleep: 'slept', speak: 'spoke',
  stand: 'stood', steal: 'stole', strike: 'struck', swear: 'swore', swim: 'swam',
  swing: 'swung', teach: 'taught', throw: 'threw', wake: 'woke', wear: 'wore',
  win: 'won', write: 'wrote',
});
function irregularLookup(table, w) {
  const hit = table[String(w).toLowerCase()];
  if (hit === undefined) return null;
  return /^[A-Z]/.test(w) ? hit.charAt(0).toUpperCase() + hit.slice(1) : hit;
}

// English pluralizer: common irregulars first, then the regular heuristic. Order matters below: sibilant → +es;
// f/fe → ves; consonant+y → ies; else +s.
// #771: f/fe → ves is the EXCEPTION, not the rule — most -f/-fe nouns take plain -s
// (roof→roofs, chief→chiefs, belief→beliefs, safe→safes, chef→chefs, cafe→cafes). Restrict
// the -ves form to the known set (base forms; -ife words drop "fe", -f words drop "f"); every
// other f/fe word falls through to -s. Dual-plural words (dwarf, scarf, hoof, wharf) keep the
// -ves form, apt for this app's usage (dwarves/elves).
const F_TO_VES = new Set(['leaf','loaf','wolf','half','calf','knife','life','wife','shelf',
  'thief','self','elf','wharf','scarf','hoof','dwarf','sheaf']);
function pluralize(w) {
  const irr = irregularLookup(IRREGULAR_PLURALS, w);
  if (irr !== null) return irr;
  if (/(s|x|z|ch|sh)$/i.test(w)) return w + 'es';
  if (/(?:[^f]f|fe)$/i.test(w) && F_TO_VES.has(w.toLowerCase())) return w.replace(/fe?$/i, 'ves');
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ies';
  return w + 's';
}

// English past tense: common irregulars first (same pass), then the regular heuristic:
// consonant+y → …ied; trailing e → +d; else +ed.
function pastTense(w) {
  const irr = irregularLookup(IRREGULAR_PAST, w);
  if (irr !== null) return irr;
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ied';   // try → tried
  if (/e$/i.test(w)) return w + 'd';                          // love → loved
  // #770: the same naive CVC doubling presentParticiple uses (run → running), so the two
  // heuristics agree: stop → stopped, plan → planned (not stoped/planed). Same caveat — a
  // polysyllabic unstressed verb doubles wrongly (visit → visitted); w/x/y are excluded.
  if (/[^aeiou][aeiou][^aeiouwxy]$/i.test(w)) return w + w[w.length - 1] + 'ed'; // stop → stopped
  return w + 'ed';                                            // walk → walked, play → played
}

// Possessive (AP style; documented heuristic like pluralize): a word ending in s takes a
// bare apostrophe (foxes → foxes'), anything else takes 's (ogre → ogre's).
function possessive(w) {
  return /s$/i.test(w) ? w + "'" : w + "'s";
}

// Regular present participle (documented heuristic, same honesty as pastTense: irregular
// and stress-dependent verbs are out of scope — the CVC doubling rule is the naive one,
// so a polysyllabic verb with an unstressed last syllable doubles wrongly: visit →
// visitting, open → openning). Order matters: ie → ying; single trailing e dropped
// (ee kept: see → seeing); consonant-vowel-consonant doubles (run → running, not w/x/y).
function presentParticiple(w) {
  if (/ie$/i.test(w)) return w.slice(0, -2) + 'ying';                       // die → dying
  if (/[^e]e$/i.test(w)) return w.slice(0, -1) + 'ing';                     // love → loving
  if (/[^aeiou][aeiou][^aeiouwxy]$/i.test(w)) return w + w[w.length - 1] + 'ing'; // run → running
  return w + 'ing';                                                          // walk → walking
}

// English ordinal of an integer-valued string; non-integer input returned unchanged.
function ordinal(s) {
  const t = String(s).trim();
  const n = parseInt(t, 10);
  if (!Number.isFinite(n) || String(n) !== t) return s;
  const h = Math.abs(n) % 100, d = Math.abs(n) % 10;
  const suf = (h >= 11 && h <= 13) ? 'th' : d === 1 ? 'st' : d === 2 ? 'nd' : d === 3 ? 'rd' : 'th';
  return n + suf;
}

// #772: a/an by PRONUNCIATION, not the leading vowel LETTER. Silent-h words sound vowel-
// initial (an hour / honest / heir); many vowel-letter words have a consonant y/w onset (a
// unicorn / university / one). Explicit sets (checked on the first word, case-insensitively)
// override the naive letter test for the common cases; coverage is partial by nature, but it
// never introduces a NEW error — an unlisted word falls back to the original letter test.
const ARTICLE_AN = new Set(['hour','hours','hourly','honest','honestly','honesty','honor','honors',
  'honorable','honorary','honour','honours','honourable','heir','heirs','heiress','heirloom','homage']);
const ARTICLE_A = new Set(['one','once','ewe','ewes','euro','euros','europe','european','euphemism',
  'euphoria','eulogy','eucalyptus','unicorn','unicorns','uniform','uniforms','union','unions','unique',
  'unit','units','unite','unity','universal','universe','university','universities','use','used','useful',
  'useless','user','users','usual','usually','usurp','utensil','utility','utopia','ukulele','ubiquitous',
  'uranium','ufo']);
function indefiniteArticle(word) {
  // #1847: a number takes the article of how it is read aloud. Only "eight..." (8, 80-89, 800-899),
  // "eleven" and "eighteen" open on a vowel; the leading thousands group is the part said first.
  const num = String(word).trim().match(/^\d[\d,]*/)?.[0].replace(/,/g, '');
  if (num) { const lead = num.slice(0, num.length % 3 || 3); return lead[0] === '8' || lead === '11' || lead === '18' ? 'an' : 'a'; }
  const first = String(word).trim().toLowerCase().match(/^[a-z]+/)?.[0] || '';
  if (ARTICLE_AN.has(first)) return 'an';
  if (ARTICLE_A.has(first)) return 'a';
  return /^[aeiou]/i.test(String(word).trim()) ? 'an' : 'a';
}
// One canonical string→string fn per modifier (null-proto so `m in MODIFIERS` is safe).
const MODIFIERS = Object.assign(Object.create(null), {
  cap:   s => s.charAt(0).toUpperCase() + s.slice(1),
  title: s => s.split(/(\s+)/).map(w => w ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(''),
  upper: s => s.toUpperCase(),
  lower: s => s.toLowerCase(),
  a:     s => indefiniteArticle(s) + ' ' + s,
  s:     s => pluralize(s),
  ed:    s => pastTense(s),
  ord:   s => ordinal(s),
  poss:  s => possessive(s),
  ing:   s => presentParticiple(s),
});

// Detect a modified reference: a bare base identifier + ≥1 modifier suffix, EVERY
// suffix a known MODIFIERS key. Syntactic only (does not check the base is defined,
// like condParts). {file.txt} → null (txt ∉ MODIFIERS); {cap} (no dot) → null.
function modParts(body) {
  const segs = (body || '').trim().split('.');
  if (segs.length < 2) return null;
  // base: a bare identifier (a rule/var reference) OR a literal integer — {3.ord} → "3rd".
  // The literal-integer base is the only base that resolves to ITSELF (no rule/var lookup);
  // resolveBrace/classifyBraceBody/promoteBraceBody branch on /^\d+$/ to apply the mods
  // directly to the digits. `2d6` matches neither arm, so {2d6.cap} stays null (a dice body).
  if (!/^(\d+|[a-z_]\w*)$/i.test(segs[0])) return null;
  const mods = segs.slice(1);
  if (!mods.every(m => m in MODIFIERS)) return null;
  return { base: segs[0], mods };
}

// Fold the modifier functions over a string, left-to-right.
function applyMods(s, mods) {
  return mods.reduce((acc, m) => (m in MODIFIERS ? MODIFIERS[m](acc) : acc), s);
}

// {{a|b}.cap} — a modifier chain on an INLINE generator, not a named rule/var. Where modParts shapes
// a named base ({beast.cap}), this shapes the result of ANY balanced {…} base: a pick, a roll, a
// nested template ({{roll: #npc}.cap}, {{fire|ice}.a}). Parses only when a leading brace group is
// followed by .mod suffixes that are ALL known modifiers, so a plain {a.b} field ref and a glue
// template {{x}{y}} (no trailing .mod) are left untouched. Returns { inner (with its braces), mods }
// or null. Pure.
function bracedModParts(body) {
  body = (body || '').trim();
  if (body[0] !== '{') return null;
  const end = matchBrace(body, 0);
  if (end < 1 || body[end + 1] !== '.') return null;         // no closing brace, or no .mod suffix
  const mods = body.slice(end + 2).split('.');
  if (!mods.length || !mods.every(m => m in MODIFIERS)) return null;
  return { inner: body.slice(0, end + 1), mods };            // inner keeps its braces, ready for expandTemplate
}

// {{a}d{b}} / {2d{sides}} / {{n}d6} — a die whose COUNT and/or FACES come from a {…} (a variable or a
// calculation). Recognized by skeleton: replace each {…} with a digit and test the result against the
// dice grammar, so a real parametrized die matches but a glue name ({first}{last}) or prose ({c} bolt)
// does not. Requires at least one brace (a plain 2d6 stays on the normal dice path). Pure — resolution
// (expand the braces, then roll) happens in resolveBrace.
function bracedDiceParts(body) {
  body = (body || '').trim();
  if (body.indexOf('{') < 0) return null;
  const skeleton = body.replace(/\{[^{}]*\}/g, '2').replace(/\s/g, '');
  return (diceShaped(skeleton) && parseDice(skeleton)) ? body : null;
}

// ─── hierarchical / property items (A6) ──────────────────────────────────────
// `{base.field}` reads a *field* of a picked item: with `weapon: sword | axe` and
// `sword.damage: 1d8`, `{weapon.damage}` picks a weapon then reads its damage
// sub-rule. Detection mirrors modParts but is SYNTACTIC + disjoint from A1: exactly
// ONE suffix that is NOT a known modifier (a modifier suffix is A1's job, and
// modParts is checked first, so a field named `cap`/`s`/`ed`/… is shadowed by the
// modifier — documented: don't name fields after modifiers). v1 = a single field;
// `{w.damage.cap}` (field then modifier) is deferred (modParts→null, then this →
// null on the 3-segment body, so it shows the {…?} marker — acceptable).
function fieldParts(body) {
  const m = (body || '').trim().match(/^([a-z_]\w*)\.([a-z_]\w*)$/i);
  if (!m) return null;
  if (m[2].toLowerCase() in MODIFIERS) return null;   // a modifier suffix → A1's modParts, not a field
  return { base: m[1], field: m[2] };
}

// Field-then-modifier chain (#545): {w.damage.cap}, a
// base, ONE field, then ≥1 modifier suffixes. Disjoint by construction: modParts wins
// when EVERY suffix is a modifier (an all-modifier chain on a bare ref); fieldParts stays
// the plain 2-segment read; this form needs ≥3 segments whose SECOND is not a modifier
// (a field named after a modifier stays shadowed, the documented A6 rule) and whose tail
// is all modifiers. Multi-level field NESTING ({planet.country.town}) remains out (A6 v1
// scope): a non-modifier third segment is still null → the {…?} marker.
function fieldModParts(body) {
  const segs = (body || '').trim().split('.');
  if (segs.length < 3) return null;
  if (!segs.every(s => /^[a-z_]\w*$/i.test(s))) return null;
  if (segs[1].toLowerCase() in MODIFIERS) return null;
  const mods = segs.slice(2);
  if (!mods.every(m => m in MODIFIERS)) return null;
  return { base: segs[0], field: segs[1], mods };
}

// Detect a LONG dotted reference (≥3 identifier segments, e.g. a prefixed variable-base
// projection {monsters.orc.hp}, optionally with a trailing modifier chain). Syntactic only —
// like fieldModParts it does not check anything resolves. Checked AFTER fieldModParts, whose
// all-modifier-tail shape wins the overlap; here the tail may mix (the resolver splits the
// longest dotted name found in the vars map from any trailing modifiers). Returns the segment
// list or null.
function dottedVarParts(body) {
  const segs = (body || '').trim().split('.');
  if (segs.length < 3) return null;
  if (!segs.every(s => /^[a-z_]\w*$/i.test(s))) return null;
  return { segs };
}

// Resolve a long dotted reference against the vars map: the LONGEST dotted prefix (≥2
// segments) present in `vars` is the name; every remaining segment must be a modifier
// (applied left-to-right). Returns the string, or null when nothing resolves (the caller
// falls through, so an unrelated {a.b.c} body stays literal text — the escape hatch).
function resolveDottedVar(segs, vars) {
  if (!vars) return null;
  for (let cut = segs.length; cut >= 2; cut--) {
    const name = segs.slice(0, cut).join('.').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(vars, name)) continue;
    const mods = segs.slice(cut).map(m => m.toLowerCase());
    if (!mods.every(m => m in MODIFIERS)) return null;   // a non-modifier tail after a real name → not a ref
    return applyMods(formatVarValue(vars[name]), mods);
  }
  return null;
}

// Resolve a base.field read to its expanded string, or null when undefined (A6). The
// three resolutions, shared by the plain field branch and the modifier chain (#545):
// 1. a directly-named sub-rule ({sword.damage} → rule `sword.damage`);
// 2. resolve the base to an item KEY, then read THAT item's field: {weapon.damage} picks
//    weapon ("sword") → reads `sword.damage`; {w.damage} where pick-var w="sword" reads
//    the SAME item's field — the locked cross-reference-consistency path (a pick
//    variable, NOT a per-expansion bind / the reverted ctx.binds model);
// 3. neither → null (callers show the visible {…?} marker, P4).
function resolveField(base, field, ctx) {
  if (ctx.rules[`${base}.${field}`]) return expandRule(`${base}.${field}`, ctx);
  // Dotted VARIABLE (a variable-base projection: orc.hp): checked after the exact dotted
  // RULE (rules keep winning over vars, matching bare-ident precedence) and before the A6
  // pick-var indirection below. One hook covers both fieldParts and fieldModParts callers.
  if (ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, `${base}.${field}`)) return formatVarValue(ctx.vars[`${base}.${field}`]);
  let v;
  if (ctx.rules[base]) v = expandRule(base, ctx);
  else if (ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, base)) v = formatVarValue(ctx.vars[base]);
  if (v != null) {
    const key = `${String(v).trim().toLowerCase()}.${field}`;
    if (ctx.rules[key]) return expandRule(key, ctx);
  }
  return null;
}

// ─── stateful sequences (decks / cycles) ─────────────────────────────────────
// A {mode: a | b | c} brace whose leading `mode` keyword gives it MEMORY: a
// `shuffle` is a DECK (draw without replacement, reshuffle when the bag empties),
// `cycle` loops in fixed order, `once` emits each item once then nothing,
// `stopping` advances then sticks on the last. The state (a position or a
// remaining bag) lives on the pill record — a grammar record carrying
// `mode`/`items` + state — so it round-trips through OPML like any frozen roll.
// Detection is purely syntactic (a reserved mode keyword before
// a top-level `:`), so it is disjoint from conditionals (which carry a comparison
// before the `:`) and from plain alternation (which has no mode keyword).
const SEQ_MODES = ['shuffle', 'cycle', 'once', 'stopping'];
const DECK_SEARCH_RE = /^(?:#[\w-]|(?:is|has):)/i;   // #1659: a list item that is really a search

// Parse a {mode: a | b | c} body → {mode, items, count} or null. The FIRST top-level `:`
// splits the mode from the items (an item may itself contain a `:`); items split
// on top-level `|` (a nested {a|b} is protected and stays one item).
function seqParts(body) {
  body = (body || '').trim();
  const segs = splitTopLevel(body, ':');
  if (segs.length < 2) return null;
  const head = segs[0].trim().toLowerCase();
  // #542: an optional draw count after the mode keyword — {shuffle 3: …} deals 3 per
  // draw (distinct while the bag lasts). v1 scopes the count to shuffle: a counted
  // cycle/once/stopping has no agreed meaning yet, so there a count stays unparsed and
  // the body falls through (alternation / literal — the usual escape hatch). Range
  // 1–99 like {Nx:}; {shuffle 1: …} is exactly {shuffle: …}. NB this re-reads a body
  // like {shuffle 3: a|b} that previously fell through to alternation (pinned).
  const hm = /^([a-z]+)(?:\s+(\d{1,2}))?$/.exec(head);
  if (!hm || !SEQ_MODES.includes(hm[1])) return null;
  const mode = hm[1];
  const count = hm[2] ? parseInt(hm[2], 10) : 1;
  if (count < 1 || (count !== 1 && mode !== 'shuffle')) return null;
  const rest = body.slice(segs[0].length + 1);
  const items = splitTopLevel(rest, '|').map(s => s.trim()).filter(s => s !== '');
  if (items.length === 1 && DECK_SEARCH_RE.test(items[0])) return null;   // #1659: a search, see deckSearchHint
  return items.length ? { mode, items, count } : null;
}
// A deck whose whole list is ONE search ({shuffle 3: #history}) would deal the literal word
// "#history", a silent wrong success (#1659). A deck deals a list you type; a roll is
// the verb that reads your points. Returns the coaching sentence (naming the {roll N: …} that does it),
// or null when the body is not that shape. Pure.
function deckSearchHint(body) {
  const m = /^(shuffle|cycle|once|stopping)(?:\s+(\d{1,2}))?\s*:(.*)$/is.exec((body || '').trim());
  if (!m) return null;
  const q = m[3].trim();
  if (!DECK_SEARCH_RE.test(q) || splitTopLevel(q, '|').length > 1) return null;
  const n = m[2] && parseInt(m[2], 10) > 1 ? ' ' + parseInt(m[2], 10) : '';
  return 'A ' + m[1].toLowerCase() + ' deals from a list you type, not a search. To draw points that match, try {roll' + n + ': ' + q + '}.';
}

// G6: a deck whose whole list is ONE reference to a named table ({shuffle 3: {loot}}) deals that
// table's ENTRIES, one card each, instead of one card holding the whole table. Returns the rule's
// alternatives, or null for a typed list, an unknown name, or a markov chain. Pure.
function deckTable(items, rules) {
  const m = items && items.length === 1 && /^\{\s*([a-z_]\w*(?:\.[a-z_]\w*)*)\s*\}$/i.exec(items[0].trim());
  const alts = m && rules ? rules[m[1].toLowerCase()] : null;
  return Array.isArray(alts) ? alts : null;
}
// G6: a weighted order WITHOUT replacement over the indices whose weight is above 0 (Efraimidis and
// Spirakis: each index draws u^(1/w), highest first), so a table's weights shape a unique deal the
// way they shape a single pick. A weight of 0 is not a card. Pure given `rng`.
function weightedOrder(ws, rng = Math.random) {
  return ws.map((w, i) => [i, w > 0 ? Math.pow(rng(), 1 / w) : -1]).filter(p => p[1] >= 0)
    .sort((a, b) => b[1] - a[1]).map(p => p[0]);
}
// How many distinct cards a shuffle deck holds right now (a table's entries with weight above 0).
function deckSize(rec, rules, vars) {
  const t = rec.mode === 'shuffle' ? deckTable(rec.items, rules) : null;
  const live = t ? t.filter(a => altWeight(a, vars) > 0).length : 0;
  return { n: live || (rec.items ? rec.items.length : 0), table: live ? rec.items[0].trim().slice(1, -1).trim() : null };
}
// G6: a counted shuffle asked for more cards than the deck holds deals all of them; say so (P4)
// instead of quietly dealing fewer. null when the deal fits. Pure.
function deckShortNote(rec, rules, vars) {
  const want = rec.count || 1;
  if (rec.mode !== 'shuffle' || want < 2) return null;
  const { n, table } = deckSize(rec, rules, vars);
  if (!n || want <= n) return null;
  return `Asked for ${want}, ${table ? 'the ' + table + ' table' : 'the deck'} holds ${n}: dealt all ${n}.`;
}

// A fresh shuffled [0..n-1] (Fisher–Yates; routes through Math.random so tests can seed it). `rng`
// lets a caller route through the session RNG (srand) for reproducibility under a document seed.
function shuffledIndices(n, rng = Math.random) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// Advance a sequence record's state and return the index of the item to emit, or
// -1 when an exhausted `once` has nothing left. Pure except for the record it
// mutates (pos / bag) and Math.random for shuffle — no DOM, no document access.
function nextSeqIndex(rec, n = rec.items.length, fill = () => shuffledIndices(n, srand)) {
  if (n === 0) return -1;
  if (rec.mode === 'cycle') {
    const i = ((rec.pos || 0) % n + n) % n;
    rec.pos = (i + 1) % n;
    return i;
  }
  if (rec.mode === 'once') {
    const p = rec.pos || 0;
    if (p >= n) return -1;
    rec.pos = p + 1;
    return p;
  }
  if (rec.mode === 'stopping') {
    const p = rec.pos || 0;
    rec.pos = Math.min(p + 1, n);     // grows, then saturates at n
    return Math.min(p, n - 1);        // … and the emitted index sticks on the last
  }
  // shuffle: draw without replacement; refill (reshuffle) once the bag empties —
  // avoiding an immediate repeat across the boundary (the new bag's first draw is
  // never the item that just ended the previous round). `rec.last` round-trips on
  // the record like `pos`/`bag`.
  if (!Array.isArray(rec.bag) || rec.bag.length === 0) {
    rec.bag = fill();   // #1243: a stateful deck draw is on-action -> session-seeded (shuffledIndices(n, srand))
    if (rec.bag.length > 1 && rec.bag[0] === rec.last) {       // would repeat the last drawn item
      const j = 1 + Math.floor(srand() * (rec.bag.length - 1));
      const t = rec.bag[0]; rec.bag[0] = rec.bag[j]; rec.bag[j] = t;
    }
  }
  const idx = rec.bag.shift();
  rec.last = idx;
  return idx;
}

// Advance a sequence and return its emitted text — the chosen item expanded
// against the document grammar/vars, so an item may itself roll dice / call a
// rule ({shuffle: {2d6} gold | a {color} gem}). Pure when rules+vars are passed.
// #542: a counted shuffle (rec.count > 1) DEALS that many cards per advance, each
// through nextSeqIndex — so a deal spanning an empty bag reshuffles mid-deal and
// continues, like a real deck; draws are distinct while the bag lasts.
function advanceSeq(rec, rules = collectRules(), vars = collectVars()) {
  // G6: a shuffle over ONE named table deals the table's entries (weighted, distinct), not one card.
  // A table whose every weight is 0 holds no card: it stays one card that expands the table as before.
  let table = rec.mode === 'shuffle' ? deckTable(rec.items, rules) : null;
  const ws = table ? table.map(a => altWeight(a, vars)) : null;
  if (ws && !ws.some(w => w > 0)) table = null;
  const items = table ? table.map(a => a.template) : rec.items;
  const n = items ? items.length : 0;
  const fill = table ? () => weightedOrder(ws, srand) : undefined;
  // The bag holds indices into whatever the deck held last time: drop any the table no longer has.
  if (rec.mode === 'shuffle' && Array.isArray(rec.bag)) rec.bag = rec.bag.filter(i => i < n && (!table || ws[i] > 0));
  const size = table ? ws.filter(w => w > 0).length : n;
  // A shuffle deck draws WITHOUT replacement, so one deal can never exceed the deck size — else
  // the bag empties and reshuffles mid-deal, repeating a card (the nested-in-rule path caps it
  // the same way). cycle/once/stopping legitimately rotate and keep the requested count (once/
  // stopping self-limit via nextSeqIndex returning -1). (#763)
  const want = Math.max(1, rec.count || 1);
  const deal = rec.mode === 'shuffle' && size > 0 ? Math.min(want, size) : want;
  const out = [];
  const dealt = new Set();   // one shuffle deal never repeats a card, even when it spans a mid-deal reshuffle
  for (let i = 0; i < deal; i++) {
    let idx = nextSeqIndex(rec, n, fill);
    if (idx < 0) break;                    // an exhausted `once` ends the deal
    // A deal starting with fewer than `deal` cards in the bag reshuffles mid-deal; nextSeqIndex only
    // blocks an ADJACENT repeat, so skip a card already dealt THIS hand (deal <= n guarantees one exists).
    if (rec.mode === 'shuffle') {
      for (let g = 0; dealt.has(idx) && g < n; g++) idx = nextSeqIndex(rec, n, fill);
      dealt.add(idx);
    }
    out.push(expandTemplate(items[idx], { rules, vars, depth: 0, stack: [] }));
  }
  return out.join(' ').trim();
}

// Resolve one {...} body. Content-sniffed: a conditional `cond: a|b` (a comparison
// before a top-level `:`) → THEN/ELSE branch; top-level `|` → alternation; leading
// `=` → expression; dice pattern → roll; a bare identifier → a named rule (grammar
// rule or named roll table) if one exists, otherwise a document variable's value,
// otherwise an undefined-name marker.
function resolveBrace(body, ctx) {
  body = body.trim();
  if (body === '') return '';
  const hit = braceClaim('resolve', body, ctx);
  return hit ? hit.answer : body;   // prose nested in a rule reads as its own text
}

// Expand a named rule, guarding against cycles (↻) and runaway depth (…). A rule
// value is either a weighted-alternation array (grammar rule / named table) or a
// typed descriptor — currently {kind:'markov', …}, which runs a stateful walk
// and joins the path. Each visited state is itself expanded so a chain can emit
// composable text.
function expandRule(name, ctx) {
  const rule = ctx.rules[name];
  if (!rule) return `{${name}?}`;
  if (ctx.stack.includes(name)) return '↻';
  if (ctx.depth > 200) return '…';
  ctx.stack.push(name); ctx.depth++;
  let out;
  if (Array.isArray(rule)) {
    out = expandTemplate(pickWeightedAlt(rule, ctx.vars).template, ctx);
  } else if (rule.kind === 'markov') {
    out = walkMarkov(rule.parsed, rule.start, rule.steps).map(s => expandTemplate(s, ctx)).join(' → ');
  } else {
    out = '';
  }
  ctx.stack.pop(); ctx.depth--;
  return out;
}

// ─── input-dependency snapshot (#827 item 5) ─────────────────────────────────
// A grammar pill freezes its expansion by design (a document must not rewrite
// itself), but a frozen conditional ({r == 20: crit | miss}) reads variables —
// and when a referenced variable is later re-rolled, the pill keeps showing a
// branch its inputs no longer support. The fix is DISPLAY-LAYER only: record, at
// roll time, WHICH variables the taken expansion path actually consulted and the
// value each had, then compare that snapshot against the live map at render and
// whisper "Inputs changed" when they differ. Freeze semantics, click behavior,
// and export output are untouched.
//
// recordVarReads wraps the resolved vars map handed to an expansion in a Proxy
// that notes every consulted name into `deps` — {name: value} for a hit,
// {name: null} for a miss (a `{name?}` marker still DEPENDS on the name being
// undefined; declaring it later is an input change — deliberate). Every read
// site funnels through the map object itself — resolveBrace's hasOwnProperty +
// [name], evalMath's `name in vars` + vars[name], strCondVerdict, parseDice
// variable modifiers, pickWeightedAlt's {= expr} weights, resolveDottedVar — so
// the traps see the true dependency set with zero per-site instrumentation, and
// only the TAKEN path records (dice/randomness in the output never enter deps:
// the snapshot is about input VALUES, not whether a re-roll would differ).
// Resolved-map values are finite numbers or strings (resolveVarDefs), so `deps`
// is JSON-safe and rides the _grammar OPML attribute with the rest of the
// record. Rule names never reach the vars map (rules are checked first), so
// rule edits are deliberately out of scope for v1. Pure; Node-testable.
function recordVarReads(vars, deps) {
  const note = k => {
    if (typeof k !== 'string') return false;
    // #952: the distribution lane is not a variable read. Its key can never be a variable name
    // (VAR_NAME_RE has no '#'), and recording it would both pollute the dep set and make
    // depsChanged compare a record object on every re-roll check.
    if (k === VAR_DISTS_KEY) return Object.prototype.hasOwnProperty.call(vars, k);
    const has = Object.prototype.hasOwnProperty.call(vars, k);
    deps[k] = has ? vars[k] : null;
    return has;
  };
  return new Proxy(vars, {
    get: (t, k) => { note(k); return t[k]; },
    has: (t, k) => typeof k === 'string' ? note(k) : k in t,
    getOwnPropertyDescriptor: (t, k) => { note(k); return Object.getOwnPropertyDescriptor(t, k); },
  });
}

// Has any recorded input changed since the freeze? `deps` is the roll-time
// snapshot ({name: value|null}); `vars` is the live resolved map the NEXT
// re-roll would use (rerollGrammar → runGrammar → collectVars()), so the
// comparison target and the re-roll input are the same map by construction.
// A null snapshot entry means "was undefined at roll time" and changes by the
// name becoming defined. Values compare strictly — a number/string type flip is
// a real change (resolveVarDefs types follow the value). Records with no deps
// (pre-feature docs, purely random pills) never whisper. Pure; never throws on
// malformed deps (hostile OPML degrades to a harmless whisper, cleared by the
// next click).
function depsChanged(deps, vars) {
  if (!deps || typeof deps !== 'object' || !vars) return false;
  for (const name of Object.keys(deps)) {
    const then = deps[name];
    const has = Object.prototype.hasOwnProperty.call(vars, name);
    if (then === null) { if (has) return true; continue; }
    if (!has || vars[name] !== then) return true;
  }
  return false;
}

// Run a grammar definition, merged with document-wide rules. Local rules win.
// Returns the expanded string, or null if the definition is malformed / origin
// rule is missing. When `depsOut` (a plain object) is given, the vars map is
// wrapped in recordVarReads so the caller receives the expansion's input
// snapshot (#827 item 5) — omitted by previews, so recording
// costs nothing outside the freeze paths.
function runGrammar(def, origin, docRules = null, vars = null, depsOut = null) {
  const parsed = parseRules(def);
  if (!parsed) return null;
  const rules = Object.assign(Object.create(null), docRules || collectRules(), parsed.rules);  // null-proto merge: don't reintroduce Object.prototype keys
  const start = (origin && origin.toLowerCase()) || parsed.order[0];
  if (!rules[start]) return null;
  const baseVars = vars || collectVars();
  return expandRule(start, { rules, vars: depsOut ? recordVarReads(baseVars, depsOut) : baseVars, depth: 0, stack: [] });
}

// Expand a random-pick variable's source ONCE against the document namespace.
// The source is either a brace body — alternation (`dragon|wyrm 2|drake`), dice
// (`2d6`), or a bare rule/table/chain/variable name (`color`) — or a template
// with embedded braces (`{color} {beast}`). Runs only at declaration and on
// explicit re-roll; the result is frozen on the var record (see collectVars).
// Pure when rules+vars are passed; the no-arg form reads the live document.
// Returns the expanded string, or null for an empty source.
function rollPickSource(source, rules = collectRules(), vars = collectVars()) {
  source = (source || '').trim();
  if (!source) return null;
  // A glue-template VALUE arrives fully brace-wrapped ({hero := {{Ael|Bor}{ric|wyn}}}
  // stores `{{Ael|Bor}{ric|wyn}}`). expandTemplate would see the whole thing as ONE outer group and
  // hand resolveBrace a template-shaped body it can't expand, freezing the RAW grammar. Strip one
  // fully-enclosing wrapper when its inner is itself a template (contains `{…}`), so the inner glue
  // expands. A `{2d6}` / `{a|b}` / `{color}` inner has no brace and is left untouched.
  if (source[0] === '{' && matchBrace(source, 0) === source.length - 1) {
    const inner = source.slice(1, -1);
    if (inner.includes('{')) source = inner.trim();
  }
  const ctx = { rules, vars, depth: 0, stack: [] };
  // Top-level alternation and brace-free sources are brace *bodies* (resolveBrace
  // sniffs alternation / dice / bare names / a "quoted" literal); a brace-bearing
  // non-alternation is a template whose embedded {…} expand in place. A fully-quoted
  // source is a body too (the literal-string escape) even when it embeds {…} — so
  // resolveBrace's quote-strip handles `"say {hello}"` instead of leaving the quotes.
  const q = source[0], quoted = (q === '"' || q === "'") && source[source.length - 1] === q && source.length >= 2;
  // G1: dice inside arithmetic a dice pill cannot read ({c := (a+1d6)*2}) rolls through the
  // dice-in-math freeze path, so the var captures a number instead of its own formula text.
  if (!quoted && !source.includes('{') && mathHasDice(source) && !parseDice(source, vars)) {
    const v = diceMathRoll(source, vars);
    if (v !== null) return String(v);   // the raw total, like the dice arm of resolveBrace
  }
  const isBody = quoted || splitTopLevel(source, '|').length > 1 || !source.includes('{');
  return isBody ? resolveBrace(source, ctx) : expandTemplate(source, ctx);
}

// #1243: roll a pick var's source into its stored shape. A contest source ("A vs B") rolls both
// sides and freezes the MARGIN as `rolled` (so it feeds evalMath through the var channel like any
// captured die), plus a `versus` record for the two-sided display. Any other source rolls through
// rollPickSource unchanged. Returns { rolled, versus? } or null when the source cannot roll.
function rollPickRecord(source, rules = collectRules(), vars = collectVars()) {
  const vs = parseVersus(source);
  if (vs) {
    const r = rollVersus(vs.left, vs.right, vars);
    if (!r) return null;
    return { rolled: String(r.margin), versus: {
      left: r.left, right: r.right, leftTotal: r.leftTotal, rightTotal: r.rightTotal,
      margin: r.margin, leftKind: r.leftKind, rightKind: r.rightKind, mismatch: r.mismatch,
      leftFixed: r.leftFixed, rightFixed: r.rightFixed,   // #1243: which side is a fixed target (a DC / a variable), for the "beat by / short by" read
    } };
  }
  // G5: a plain dice source keeps its faces as well as its total, so face(c, n) can read one die.
  // The same roll rollPickSource's dice arm would make, so nothing else about the value changes.
  const src = String(source || '').trim();
  if (diceShaped(src)) {
    const terms = parseDice(src, vars);
    if (terms) { const r = rollParsed(terms); return { rolled: String(r.total), faces: diceFaces(r) }; }
  }
  const rolled = rollPickSource(source, rules, vars);
  return rolled === null ? null : { rolled: String(rolled) };
}

// Document-wide rule map: walk the whole tree and merge into one namespace
// (later declarations win) every grammar pill's named rules — a named roll
// table IS a one-rule grammar since the June 2026 collapse (migrateRolltables).
// This is what lets `{ruleName}` resolve from any grammar or shorthand anywhere.
// Cached per markDirty() generation, like collectVars(). Cycles are caught lazily
// at expansion time, so no eager resolution is needed here.
let _rulesCacheVer = -1, _rulesCached = {}; // doc-cache: collectRules (see DOC_CACHES)
regDocCache('collectRules', { read: () => collectRules() });
// ─── declarative data packs (plugins) ─────────────────────────────────────────
// A pack is PURE DATA merged into the generative namespace — never code (the locked
// plugins gate, guidance/plugins-direction.md §0–1). v1 carries grammar rules
// (parseRules text) and formula variables ({name, expr} → evalMath); both flow ONLY
// through the existing restricted engines, no eval/Function anywhere. Packs live
// doc-level on root.plugins, round-trip as the <_plugins> OPML head element, and
// merge at COLLECT time (collectRules/collectVars, cached on _varsVer) so a load
// reflects them immediately. Document-authored rules/vars OVERRIDE pack ones on a
// name collision (packs merge first; the existing last-wins rule does the rest).

// Shape guard: a pack is applied only if it's a plain object carrying a string id.
// Malformed rules/vars inside a valid pack are neutralized defensively at the use
// site (parseRules → null, evalMath → null, a non-array `vars` is skipped) — never
// thrown on. Also the headJSONArray validator at load.
function validPluginPack(p) {
  return !!p && typeof p === 'object' && !Array.isArray(p) && typeof p.id === 'string';
}
// A pack is ACTIVE unless it carries `enabled: false` (#487 manager toggle). Absent =
// active, so every existing / imported pack stays on by default (back-compatible — a pack
// authored without the field never silently vanishes). The collect-time merges skip an
// inactive pack, so disabling one drops its rules/vars on the next _varsVer bump.
function pluginPackActive(p) {
  return validPluginPack(p) && p.enabled !== false;
}

// Merge every valid pack's grammar rules into `target` (a null-proto rule map), in
// pack order (a later pack wins on a name collision). Mirrors collectRules' tree
// gather: parseRules each pack's text, skip on null, Object.assign the rules.
// Returns `target`. Pure; no DOM.
function mergePackRules(target, plugins) {
  for (const p of (plugins || [])) {
    if (!pluginPackActive(p) || typeof p.rules !== 'string') continue;  // #487: skip a disabled pack
    // #582: the TOLERANT parser: a `#` section header or one fat-fingered colon does not
    // zero the whole pack; the good rules merge, the bad lines are dropped
    // (the count is surfaced in the pack manager's preview, not here on the hot collect path).
    Object.assign(target, parseRulesLoose(p.rules).rules);
  }
  return target;
}

// Flatten every valid pack's variables to a resolvable [{name, ...}] list, in pack order.
// Two kinds (#585): a FORMULA var {name, expr:string} (evalMath), and a RANDOM PICK var
// {name, kind:'pick', expr:source, rolled:string} — a grammar value rolled ONCE at author/
// import time and frozen in the pack (never re-rolled on a collect pass, the pick-var
// contract), the same record collectVars already resolves for a document pick var. A pick
// missing its frozen `rolled` is dropped (not silently turned into a broken formula); a
// malformed entry is dropped defensively. Pure; no DOM.
function packVarDefs(plugins) {
  const out = [];
  for (const p of (plugins || [])) {
    if (!pluginPackActive(p) || !Array.isArray(p.vars)) continue;  // #487: skip a disabled pack
    for (const v of p.vars) {
      if (!v || typeof v.name !== 'string') continue;
      if (v.kind === 'pick') {                                     // a random pick: needs its frozen roll
        if (typeof v.rolled === 'string') out.push({ name: v.name, kind: 'pick', expr: typeof v.expr === 'string' ? v.expr : '', rolled: v.rolled });
      } else if (typeof v.expr === 'string') {                     // a formula (the v1 default)
        out.push({ name: v.name, expr: v.expr });
      }
    }
  }
  return out;
}

// #583: a pack may also carry reusable subtree TEMPLATES — the natural vehicle for pre-made
// content (a character sheet, an oracle laid out as points, a system's starting structure).
// Same { name, node } shape as root.templates; the `node` is inert data (a subtree of points),
// stamped by deep-clone with fresh ids like any template, so it stays inside the declarative-
// data gate (no execution). Each carries `_pack:true` so the picker can label it and hide the
// Forget button (a pack template isn't the user's to delete from there). Pure; no DOM.
function packTemplateDefs(plugins) {
  const out = [];
  for (const p of (plugins || [])) {
    if (!pluginPackActive(p) || !Array.isArray(p.templates)) continue;   // skip disabled / template-less packs
    for (const t of p.templates) {
      if (t && typeof t.name === 'string' && t.node && typeof t.node === 'object') out.push({ name: t.name, node: t.node, _pack: true });
    }
  }
  return out;
}

// ─── data-pack manager model (#487) — pure list ops over root.plugins ──────────
// A pack is { id, name?, rules?, vars?, enabled? }. `id` is the stable key; `name` is the
// display label (falls back to id). These are pure array transforms — the DOM manager calls
// them then markDirty()s so the _varsVer-cached collectRules/collectVars pick up the change.

// A short display label for a pack (a non-blank name, else id, else "(unnamed)").
function packLabel(p) {
  if (!p) return '(unnamed)';
  const nm = (p.name || '').trim();
  return nm || (p.id || '').trim() || '(unnamed)';
}

// A fresh empty pack with a unique id. `gen` injectable for tests.
function newPluginPack(name, gen = uid) {
  const nm = (name || '').trim();
  return { id: gen(), name: nm || 'pack', rules: '', vars: [], enabled: true };
}

// Return a NEW plugins array with pack `id` replaced by `patch` (shallow-merged), others
// untouched. No-op (returns the same-shaped copy) if the id is absent. Pure.
function updatePluginPack(plugins, id, patch) {
  return (plugins || []).map(p => (p && p.id === id) ? { ...p, ...patch } : p);
}
// Remove pack `id`. Pure — returns a new array.
function removePluginPack(plugins, id) {
  return (plugins || []).filter(p => !(p && p.id === id));
}
// Flip a pack's enabled state (absent → was active → becomes false). Pure.
function togglePluginPack(plugins, id) {
  return (plugins || []).map(p => (p && p.id === id) ? { ...p, enabled: p.enabled === false } : p);
}
// #518: append (or replace-by-name) a captured subtree template on pack `id`. The node is stored
// as-is (already deep-cloned by the caller with fresh ids), badged nothing here — packTemplateDefs
// stamps _pack at read time. Name collision UPDATES that template (mirrors upsertTemplate + the
// Save-as-template "saving over a name updates" contract). No-op if the id is absent. Pure.
function upsertPackTemplate(plugins, id, name, node) {
  const nm = (name || '').trim();
  if (!nm) return plugins || [];
  return (plugins || []).map(p => {
    if (!p || p.id !== id) return p;
    const templates = (p.templates || []).filter(t => (t.name || '').trim() !== nm);
    return { ...p, templates: [...templates, { name: nm, node }] };
  });
}
// #518: remove a template by name from pack `id`. Pure — returns a new array.
function removePackTemplate(plugins, id, name) {
  const nm = (name || '').trim();
  return (plugins || []).map(p => {
    if (!p || p.id !== id) return p;
    return { ...p, templates: (p.templates || []).filter(t => (t.name || '').trim() !== nm) };
  });
}

// Parse an imported packs payload (a JSON string or a parsed value) to a clean array of
// VALID packs, dropping anything malformed (validPluginPack guard — never throws, never
// executes). Accepts either a bare array of packs or a { plugins: [...] } wrapper (the
// export shape). Returns [] on any parse failure. Pure — the import trust boundary.
function parsePackImport(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { return []; }
  }
  const arr = Array.isArray(data) ? data : (data && Array.isArray(data.plugins) ? data.plugins : null);
  if (!arr) return [];
  return arr.filter(validPluginPack);
}

function collectRules(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache) rootNode = root;
  if (useCache && _rulesCacheVer === _varsVer) return _rulesCached;
  const merged = Object.create(null);  // null-proto: see parseRules
  mergePackRules(merged, rootNode?.plugins);  // pack rules first — document rules below override on a name collision
  function gather(node) {
    if (node.grammar?.length) {
      for (const g of node.grammar) {
        if (g.anon) continue;  // anonymous shorthand pill — its synthetic `origin` is not document-wide (UXP-33)
        if (!node.text.includes(`[[grammar:${g.key}]]`)) continue;
        const parsed = parseRules(g.def);
        if (parsed) Object.assign(merged, parsed.rules);
      }
    }
    if (node.markov?.length) {
      for (const mk of node.markov) {
        if (!mk.name || !node.text.includes(`[[markov:${mk.key}]]`)) continue;
        const parsed = parseMarkov(mk.def);
        if (parsed) merged[mk.name.toLowerCase()] = { kind: 'markov', parsed, start: mk.start, steps: mk.steps };
      }
    }
    for (const c of node.children) gather(c);
  }
  if (rootNode?.children) for (const c of rootNode.children) gather(c);
  if (useCache) { _rulesCacheVer = _varsVer; _rulesCached = merged; }
  return merged;
}

// Document-wide callable name index: variables (with resolved values), grammar
// rules (named roll tables ARE one-rule grammars since the collapse), and named
// markov chains — grouped for the brace autocomplete picker. Cached on _varsVer
// like collectVars/collectRules.
let _callablesCacheVer = -1, _callablesCached = []; // doc-cache: collectCallables (see DOC_CACHES)
regDocCache('collectCallables', { read: () => collectCallables() });
function collectCallables(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache && _callablesCacheVer === _varsVer) return _callablesCached;
  const vars = collectVars(rootNode);
  const varList = Object.keys(vars).sort().map(nm => ({ group: 'var', name: nm, val: vars[nm] }));
  const useRoot = useCache ? root : rootNode;
  const ruleSet = new Set(), chainSet = new Set();
  function gather(node) {
    for (const g of (node.grammar || [])) {
      if (g.anon) continue;  // anonymous shorthand pill — keep its `origin` out of the callable index (UXP-33)
      if (!node.text.includes(`[[grammar:${g.key}]]`)) continue;
      const p = parseRules(g.def);
      if (p) for (const nm of Object.keys(p.rules)) ruleSet.add(nm.toLowerCase());
    }
    for (const mk of (node.markov || [])) {
      if (mk.name && node.text.includes(`[[markov:${mk.key}]]`)) chainSet.add(mk.name.toLowerCase());
    }
    for (const c of node.children) gather(c);
  }
  if (useRoot?.children) for (const c of useRoot.children) gather(c);
  const ruleList  = [...ruleSet ].sort().map(n => ({ group: 'rule',  name: n }));
  const chainList = [...chainSet].sort().map(n => ({ group: 'chain', name: n }));
  const result = [...varList, ...ruleList, ...chainList];
  if (useCache) { _callablesCacheVer = _varsVer; _callablesCached = result; }
  return result;
}

// Filter a collectCallables() list by prefix (case-insensitive, anchored at start).
// Empty prefix returns the full list. Pure; no DOM access.
function filterBraceCandidates(callables, prefix) {
  if (!prefix) return callables;
  const lo = prefix.toLowerCase();
  return callables.filter(c => c.name.startsWith(lo));
}

// The generative FORMS the { picker offers alongside document names — the whole
// {…} surface, not just rules/vars (every content-sniffed
// brace form has an in-place front door, P2). Each `insert` is the *existing*
// shorthand the engine already promotes to a pill on exitEdit — so the picker mints
// ZERO new syntax (P5): it types what a user could already type, just teachably.
// `sel` is a [start,end) span within `insert` selected for type-to-replace (a
// caret when start===end). `keys` are extra prefixes the form matches on (so `{sum`
// surfaces the roll-up, `{shuffle` the deck). Order = teaching order (common first).
// `guide` names the concept-guide entry id the form's help mark opens (Guided + Standard); `desc`
// is the one-line gloss shown in Guided (verbose). Both are optional per form.
const BRACE_FORMS = [
  { label:'math',        keys:['math','calc'],                                        insert:'{= }',                 ph:null,  guide:'math',          desc:'calculate a value live' },
  { label:'roll-up',     keys:['rollup','sum','avg','min','max','count','total'],      insert:'{= sum(prop)}',        ph:'prop', guide:'rollups',       desc:"total a property over this point's children" },
  { label:'word count',  keys:['words','wordcount','readtime'],                        insert:'{= words(subtree)}',   ph:'subtree', guide:'rollups',       desc:'count words in this point and below' },
  { label:'dice',        keys:['dice','roll'],                                         insert:'{2d6}',                ph:'2d6',  guide:'dice',          desc:'roll dice, click to re-roll' },
  { label:'contest',     keys:['contest','opposed','versus','vs','margin','attack','defend'], insert:'{hit := 2d6 vs 2d6}', ph:'hit', guide:'contest',       desc:'pit two rolls, read the margin' },
  { label:'pick',        keys:['pick','alt','choice','weighted'],                      insert:'{a | b | c}',          ph:'a',  guide:'grammar',       desc:'pick one at random from a list' },
  { label:'conditional', keys:['cond','conditional','if'],                             insert:'{cond: then | else}',  ph:'cond',  guide:'gen-conditions',desc:'show one text or another by a test' },
  { label:'deck',        keys:['deck','shuffle','cycle','once','stopping','sequence'], insert:'{shuffle: a | b | c}', ph:'a | b | c',guide:'deck',          desc:'draw without repeats, or cycle in order' },
  { label:'repeat',      keys:['repeat','times'],                                      insert:'{2x: template}',       ph:'template', guide:'grammar',       desc:'repeat a template N times' },
  { label:'modifier',    keys:['modifier','mod','cap','title','upper','lower'],        insert:'{name.cap}',           ph:'name',  guide:'gen-modifiers', desc:'reshape output: capitalize, a/an, plural' },
  { label:'item field',  keys:['item','field'],                                        insert:'{item.field}',         ph:'item',  guide:'gen-rules',     desc:'read a field off a picked item' },
  { label:'estimate',    keys:['estimate','uncertain','normal','uniform'],             insert:'{5 to 10}',            ph:'5 to 10',  guide:'estimates',     desc:'an uncertain value with a range' },
  { label:'odds',        keys:['odds','hypergeom','draw','probability','chance'],       insert:'{= hypergeom(60, 24, 10, 3)}', ph:'60, 24, 10, 3', guide:'odds', desc:'odds of drawing at least N of something, no replacement' },
  { label:'simulate',    keys:['simulate','montecarlo','simulation','oddsroll'],       insert:'{= simulate(2000, 2d6, >= 8)}', ph:'2000, 2d6, >= 8', guide:'odds', desc:'the percent of N rolls that clear a bar' },
  { label:'query',       keys:['query','search','list','embed'],                       insert:'{query: is:todo}',     ph:'is:todo', guide:'query',         desc:'a live list of matching points' },
  { label:'count',       keys:['count','tally','number','howmany','tag'],              insert:'{count: is:todo}',     ph:'is:todo', guide:'query',         desc:'a live count of points matching a #tag or search' },
  { label:'roll',        keys:['roll','rollpick','outline','randompoint'],             insert:'{roll: is:todo}',      ph:'is:todo', guide:'roll-query',    desc:'pick one random matching point' },
  { label:'meter',       keys:['meter','gauge','bar','hp','hearts'],                   insert:'{meter: 10/100}',      ph:'10/100', guide:'meter',         desc:'a bar of a value against its max' },
  { label:'action',      keys:['action','apply','button','damage','spend','subtract','increment','decrement','roll'], insert:'{hp -= 1d6}', ph:'hp', guide:'action', desc:'a button that changes a stat when clicked (the amount can roll, {hp -= 1d6})' },
  { label:'markov',      keys:['markov','chain','walk'],                               insert:'{markov: a→b, b→c}',   ph:'a→b, b→c', guide:'markov',        desc:'generate text in a style you seed' },
  { label:'oracle',      keys:['oracle','yesno','yes','no'],                           insert:'{oracle: likely}',     ph:'likely', guide:'oracle',        desc:'a weighted yes/no answer' },
  { label:'sequence',    keys:['sequence','seq','state','workflow','status'],          insert:'{seq Flow: BACKLOG DOING | SHIPPED}', ph:'Flow', guide:'sequences', desc:'define a custom to-do workflow' },
  { label:'rule',        keys:['rule','name','named','table','grammar','define'],      insert:'{rule name: a | b | c}', ph:'name', guide:'gen-rules',   desc:'name a picker so you can reuse it anywhere' },
];
// Filter BRACE_FORMS by prefix (label or any key, anchored). Empty prefix = all.
// Returns fresh {group:'form', …} objects for the merged menu. The type-to-replace span
// is DERIVED from the row's `ph` placeholder string (ph:null = a collapsed caret before
// the closing brace, the {= } case), so it cannot desync from the scaffold (#736). Pure; no DOM.
// The mapped rows are CONSTANT — built once (sel derived from ph here), filtered by
// reference per call. The old per-keystroke .map() allocated 18 fresh objects on every
// input after a bare `{` (the forms menu is always non-empty since #715), for identical
// results (#736). Rows are read-only by contract (renderBraceMenu/braceApply only read).
const BRACE_FORM_ROWS = BRACE_FORMS.map(f => {
  const at = f.ph ? f.insert.indexOf(f.ph) : f.insert.length - 1;
  return { group:'form', name:f.label, insert:f.insert, sel: f.ph ? [at, at + f.ph.length] : [at, at], guide:f.guide, desc:f.desc };
});
function filterBraceForms(prefix) {
  const lo = (prefix || '').toLowerCase();
  if (!lo) return BRACE_FORM_ROWS;
  return BRACE_FORM_ROWS.filter((r, i) => r.name.startsWith(lo) || BRACE_FORMS[i].keys.some(k => k.startsWith(lo)));
}

// The DEFAULT (highlighted) candidate for the forms+names picker: row 0 — unless the
// typed prefix IS one of this doc's own callable names. A fully typed exact name is
// near-proof of intent: `{count` on a doc with a `count` rule must Enter-complete
// {count} again, not splice the count form's scaffold into the text (the P1
// muscle-memory inversion, #730). Only the SELECTION moves — the display order stays
// forms-first (discovery intact, no group headers jumping mid-keystroke) and the
// user's name sits one visible highlight down the same list. A prefix that exactly
// matches only a form label (`{dice` with no callable named dice) keeps the form:
// applying a scaffold is the discoverable action, and Escape covers the rare literal
// intent. Pure; callable names are lowercase by construction (collectVars/-Callables).
function defaultBraceChoice(matches, prefix) {
  if (!prefix) return 0;
  const exact = matches.findIndex(x => x.group !== 'form' && x.name === prefix);
  return exact === -1 ? 0 : exact;
}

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

// Ids of every point whose display title collides (case-insensitively) with at least one
// OTHER point's title — the data behind `is:duplicate-title` (#468). Built ONCE per search
// (a doc-cache keyed on _varsVer, mirroring collectTags), not per node, so the search loop
// stays O(n). Empty titles never collide. Titles are the prefix-stripped display text
// (textForDisplay), so `# Draft` and `Draft` collide but `## Draft` vs `# Draft` do not
// differ by prefix (both read "Draft"). Aliases are deliberately out — a title collision is
// the plain-title case; alias overlap is a separate, fuzzier notion.
let _dupTitleCacheVer = -1, _dupTitleCached = null; // doc-cache: duplicateTitleIds (see DOC_CACHES)
regDocCache('duplicateTitleIds', { read: () => duplicateTitleIds(), reset: () => { _dupTitleCached = null; } });
function duplicateTitleIds(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache) rootNode = root;
  if (useCache && _dupTitleCacheVer === _varsVer && _dupTitleCached) return _dupTitleCached;
  const byTitle = new Map();   // lowercased title -> [ids]
  function walk(n) {
    const t = (textForDisplay(n) || '').trim().toLowerCase();
    if (t) { const a = byTitle.get(t) || []; a.push(n.id); byTitle.set(t, a); }
    for (const c of n.children || []) walk(c);
  }
  // walk CHILDREN, not the root itself (a container point has no title) — mirrors collectTags.
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  const dup = new Set();
  for (const ids of byTitle.values()) if (ids.length > 1) for (const id of ids) dup.add(id);
  if (useCache) { _dupTitleCacheVer = _varsVer; _dupTitleCached = dup; }
  return dup;
}

// Resolve bare typed `[[Title]]` spans (no `#`) against the live document. The `[[` picker
// writes a canonical `[[#id]]` token; a user who types the target's name by hand instead is
// left with dead literal text (the link grammar only matches `#id` tokens). This turns the unambiguous
// case into the same token the picker would have inserted, at commit time.
//   - `[[#id]]` tokens are NEVER touched (the inner regex requires the first char to be non-`#`).
//   - Exactly one point (title OR alias, case-insensitive, excluding `selfId`) answers to the
//     name → rewrite that span to `[[#id]]` (round-trips through OPML like any link).
//   - Zero or many candidates → leave the text literal, report the title in `unresolved` so the
//     caller can point at the `[[` picker. A title/alias collision across two points is ambiguous
//     too (stricter than duplicateTitleIds, which is title-only) — better literal than wrong.
// Pure: no DOM, no cache. Early-returns before the tree walk when there is no `[[` to resolve.
function resolveTypedLinks(text, rootNode, selfId) {
  const src = String(text || '');
  if (!src.includes('[[')) return { text: src, unresolved: [], widths: new Map() };
  const byName = new Map();   // lowercased name -> Set(ids)
  function walk(n) {
    if (n.id !== selfId) {
      for (const name of nodeNames(n)) {
        const k = name.trim().toLowerCase();
        if (k) { let s = byName.get(k); if (!s) byName.set(k, s = new Set()); s.add(n.id); }
      }
    }
    for (const c of n.children || []) walk(c);
  }
  // walk CHILDREN, not the container root (which has no title) — mirrors duplicateTitleIds.
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  const unresolved = [], widths = new Map();   // widths: where each new token starts → how wide the typed span was
  let grown = 0;
  const out = src.replace(/\[\[([^#\]\n][^\]\n]*)\]\]/g, (whole, inner, i) => {
    const title = inner.trim();
    // Never treat a NON-title token as a hand-typed link. Two forms slip through the "first char
    // is not #" guard and must be left alone: a promoted pill's artifact token `[[type:key]]`
    // (e.g. `[[grammar:gszo7102]]`, `[[query:qy1axoqvd]]` — a lowercase type, a colon, an
    // alphanumeric key, no spaces) and a cross-doc link token `[[docId#id]]` (a `#` anywhere in
    // the inner). Without this, an ordinary oracle/query pill would fire a
    // "link to grammar:…" nudge that leaks the internal sidecar id.
    // A real title with a colon ("Act 1: Rising") has a space and never matches the token shape.
    if (title.includes('#') || /^[a-z][a-z0-9]*:[a-z0-9]+$/i.test(title)) return whole;
    const ids = byName.get(title.toLowerCase());
    if (ids && ids.size === 1) {
      const token = `[[#${[...ids][0]}]]`;
      widths.set(i + grown, whole.length);
      grown += token.length - whole.length;
      return token;
    }
    unresolved.push(title);
    return whole;
  });
  return { text: out, unresolved, widths };
}

// Filter a collectTags() list by prefix (case-insensitive, anchored at start).
// A lone match that IS the typed prefix offers nothing to complete → empty
// (the menu dismisses itself once the tag is fully typed). Pure.
function filterTagCandidates(tags, prefix) {
  const lo = (prefix || '').toLowerCase();
  const out = lo ? tags.filter(t => t.name.toLowerCase().startsWith(lo)) : tags;
  return (out.length === 1 && out[0].name.toLowerCase() === lo) ? [] : out;
}

// ─── node links (same-document) ──────────────────────────────────────────────
// A link is a [[#TARGETID|label]] token in node.text pointing at another node by id.
// `label` is only a fallback caption — display resolves the target's LIVE title.
// Pure over rootNode; cached on _varsVer for the live document (mirrors collectVars).
// doc-cache: collectLinks (see DOC_CACHES), built by makeDocCache; the hoisted wrapper keeps earlier callers and load-cores harvesting unchanged.
function collectLinks(rootNode) { return _linksCache(rootNode); }
const _linksCache = makeDocCache('collectLinks', (rootNode) => {
  const outgoing = {};   // sourceId -> [{ target, label, mirror }]  (every occurrence)
  const backlinks = {};  // targetId -> [sourceId]                   (each source once)
  const ids = new Set(); // every node id, to flag broken targets
  // Log entries carry a link back to the point that produced them, which would otherwise
  // make every logged result a backlink on that point and a node in the link graph. A machine-written
  // bookkeeping line is not authored intent, and a heavy user would drown the backlinks panel and the
  // graph in dated noise, so the log subtree is indexed for IDENTITY (ids, so links INTO it still
  // resolve and are not reported broken) but its own link tokens are not collected.
  const logHome = rollLogHome(rootNode);
  // #1584: the one link grammar, read whole and the cross-doc tokens skipped (those are the
  // workspace index's). A same-doc-only regex would find `[[#x]]` INSIDE the caption of
  // `[[d#n|[[#x]]`, a backlink to x that the renderer, which reads one cross-doc link, never draws.
  const re = linkTokenRe();
  function walk(n, inLog) {
    ids.add(n.id);
    if (inLog) { for (const c of n.children) walk(c, true); return; }
    const seen = new Set();
    let m; re.lastIndex = 0;
    while ((m = re.exec(n.text)) !== null) {
      if (m[1]) continue;   // [[docId#…]]: a cross-doc link, not this document's
      // m[3] distinguishes the two empty-caption forms that both collapse to label '':
      //   [[#id]]   → m[3] === undefined → a PLAIN link (renders the target's title)
      //   [[#id|]]  → m[3] === ''        → a MIRROR (the pipe-with-empty-label transclusion form)
      // A non-empty label ([[#id|text]]) is a fixed caption, never a mirror. `mirror` carries
      // the bit `?? ''` would otherwise lose, so the index can tell a transclusion from a plain ref.
      const target = m[2], label = m[3] ?? '', mirror = m[3] === '';
      (outgoing[n.id] ||= []).push({ target, label, mirror });
      if (!seen.has(target)) { seen.add(target); (backlinks[target] ||= []).push(n.id); }
    }
    for (const c of n.children) walk(c, false);
  }
  if (rootNode?.children) for (const c of rootNode.children) walk(c, c === logHome);
  const broken = Object.keys(backlinks).filter(t => !ids.has(t));
  const result = { outgoing, backlinks, broken };
  return result;
});

// ── relationship graph (#516: the browsable recognition surface) ──────────────
// The outline is recallable by QUERYING (search/tag/link); the graph is the
// RECOGNITION half — look at the web of links and find "that NPC we met" without
// naming it. Pure + Node-testable: consumes the collectLinks() index and a titleOf
// callback (the brokenLinksReport pattern), never touches the DOM.

// A clean label for a graph node: the point's identity, in the words it READS as.
//
// A caption-less link token is RESOLVED, not deleted (#1110): a point whose text is mostly links is
// exactly a point the graph exists to show, and deleting the tokens leaves the connective tissue
// of a sentence with every proper noun removed:
//
//     `[[#maren|]] and [[#josse|]]: not speaking since March`  ->  `and : not speaking since Ma…`
//
// The outline shows the resolved text, so the graph must too.
// The truncation to 28 chars, not deletion, is what keeps a label short.
//
// `resolveLink(id, docId)` -> the target's plain title, or null/'' when it cannot be resolved
// (a broken target already gets its own red node, so a bare hex id there would be noise). The
// resolver is INJECTED, the same seam `graphModel` uses for `titleOf`, because resolution needs
// `nodeById`/`workspaceIndex` and this stays a pure string->string function callable from Node.
// Recursion is impossible by construction rather than by a depth counter: a resolver resolves by
// calling graphNodeLabel WITHOUT a resolver, so a nested link inside a resolved title cannot
// re-enter. That is linkText's `depth > 0` rule, enforced structurally.
function graphNodeLabel(firstLine, resolveLink, resolveArtifact) {
  let t = String(firstLine || '');
  // #1140: artifact pills first, so a token becomes the value the point actually reads as (the
  // link rule below needs a `#`, so it never matches `[[est:key]]`).
  // Injected, like resolveLink, because flattenArtifacts needs a varMap and this stays a pure
  // string->string function callable from Node.
  if (resolveArtifact) t = resolveArtifact(t);
  // drop block prefixes the same way textForDisplay does (heading #, quote >, task/ol markers)
  t = t.replace(/^\s*(#{1,6}\s+|>\s+|-\s+\[[ xX]\]\s+|\d+\.\s+|[-*+]\s+)/, '');
  // a caption wins; otherwise the target's live title; otherwise (unresolvable) nothing
  t = t.replace(linkTokenRe(),
    (_, docId, id, cap) => cap || (resolveLink ? (resolveLink(id, docId || '') || '') : ''));
  // strip inline emphasis markers so a bolded title reads plain. Chained longest-first (triple
  // then double then single, like stripInlineMd) so the app's own combined ***bold-italic*** /
  // ___both___ syntax strips CLEANLY (a single outer-pair pass would leave `***x***` as `*x*`).
  t = t
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1').replace(/___([^_]+)___/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1').replace(/_([^_]+)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1').replace(/~~([^~]+)~~/g, '$1').replace(/\+\+([^+]+)\+\+/g, '$1')
    // #1140: image, link and highlight, so their markers never reach the canvas. Deliberately NOT delegated
    // to stripInlineMd: the two chains are COMPLEMENTARY, not nested - measured, stripInlineMd
    // leaves `___Ancient One___` as `_Ancient One_` (it has no single-underscore rule), and adding
    // one there would eat `snake_case` in backlink rows and the plain-text export.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')        // image -> alt
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')         // link -> its text (no URL on a 28-char label)
    .replace(/==([^=]+)==/g, '$1');
  // #1140: a footnote marker is an annotation on a word, not part of the name (the UXP-237 rule),
  // and hashtags are stripped as at every other caption sink (#943).
  t = stripCaptionTags(t.replace(/\s*\[\^[^\]]+\]/g, ''));
  return t.replace(/\s+/g, ' ').trim();
}

// Build the undirected graph from the link index: one node per point that
// PARTICIPATES in at least one internal link (isolated points are excluded so the
// view is a web, not a starfield), one edge per linked pair (A→B and B→A and a
// repeated A→B all collapse to a single undirected edge). Broken targets (a link to
// a deleted point) become their own nodes flagged `broken`, so a dangling reference
// is visible, not silently dropped. `deg` is the connection count, used to size a
// node (a hub reads bigger). Returns { nodes:[{id,title,deg,broken}], edges:[{a,b}] }.
function graphModel(links, titleOf, brokenSet) {
  const broken = brokenSet || new Set(links?.broken || []);
  const deg = new Map();               // id -> connection count
  const edgeSet = new Set();           // "a\x00b" (a<b) to dedup undirected pairs
  const edges = [];
  const bump = id => deg.set(id, (deg.get(id) || 0) + 1);
  for (const src of Object.keys(links?.outgoing || {})) {
    for (const { target } of links.outgoing[src]) {
      if (target === src) continue;                          // no self-loops in the view
      const [a, b] = src < target ? [src, target] : [target, src];
      const key = a + '\x00' + b;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ a, b });
      bump(src); bump(target);
    }
  }
  const nodes = [...deg.keys()].map(id => ({
    id,
    title: (broken.has(id) ? null : (titleOf(id) ?? null)) || '(untitled)',
    deg: deg.get(id),
    broken: broken.has(id),
  }));
  return { nodes, edges };
}

// Cap on unlinked edges the graph draws per open (graphUnlinkedEdges). Measured (synthetic docs,
// ~20% short "title" points, the rest longer prose with a ~1-in-3 chance of mentioning an earlier
// title, uncapped totals: 172/1099/5654/20070 matches at 500/2000/5000/10000 points): the DOMINANT
// cost is NOT the regex pass — it's graphLayout's existing O(N²)·iterations force simulation (the
// same cost docGraphModel's comment measured at 21s/2000 nodes for the folder graph), and unlike
// deliberate real links, unlinked matches can inflate the same-doc graph's node count far past what
// curation ever produced. Uncapped, layout alone hit ~4.9s at 2000 merged nodes and would keep
// growing quadratically; capped at 150 edges (worst case ~300 new nodes), layout stays under ~220ms
// at every measured size and the regex pass (which still scans every node once regardless of the
// cap, so it isn't shrunk by lowering this number) becomes the bottleneck: ~80ms/400ms/1.4s/3.1s
// total graph-open time at 500/2000/5000/10000 points. 3s at the doc's own stated ~10k comfort
// ceiling is an honest, bounded, one-time "open the graph" cost, not a hang — noted plainly rather
// than chasing an unrealistic sub-second target the layout step alone can't hit at that scale.
const GRAPH_UNLINKED_CAP = 150;

// The graph's UNLINKED half (product-identity.md §2c, "the scratchpad test"): a graph that only
// draws edges for deliberate [[#id]] links rewards curation effort, which is closer to the "second
// brain" pattern the doc steers away from. This surfaces the SAME textual-overlap signal
// collectUnlinkedRefs already shows per-point in the backlinks panel — points that mention each
// other's title/alias in plain prose with no explicit link — aggregated for the whole document in
// ONE pass, so the graph shows discovered overlap the user never had to build.
// Deliberately NOT collectUnlinkedRefs called once per node (that would be its own O(n) tree walk
// PER target, i.e. O(n²) overall): one tree walk collects every node's candidate names via
// matchableNodeNames, then ONE combined regex (built from every collected name, longest-first so a
// longer/more specific title wins over a shorter overlapping one at the same match position) is
// tested against each node's displayText in a second, walk-free pass. Excludes: a node's own name
// mentioning itself, and any pair already linked in EITHER direction (`links`, from collectLinks())
// — the graph never shows a dashed duplicate of a real edge. Two points that mention each other
// mutually dedup to ONE edge (canonical a<b pair, mirroring graphModel's own edgeSet).
// Cap, honestly (the mirrorSubtreeRows convention): `total` counts every match past the cap too, so
// `capped = total > edges.length` — never a silently-incomplete count. Overlap note: a node's OWN
// name is always one of the alternatives, and for a single-line point it spans the node's ENTIRE
// text — a plain non-overlapping scan would let that self-match swallow the whole string and hide
// a shorter OTHER name embedded inside it, so the match loop re-tries one character forward instead
// of past the full match whenever a match resolved to nothing but self (see the loop below). Pure
// over rootNode.
function graphUnlinkedEdges(rootNode, links, cap) {
  const scanned = [];   // { id, text, names }
  (function walk(n) {
    const text = displayText(n, { forMatch: true });
    const names = matchableNodeNames(n, text);
    if (names.length) scanned.push({ id: n.id, text, names });
    for (const c of n.children || []) walk(c);
  })(rootNode);
  if (scanned.length < 2) return { edges: [], total: 0, capped: false };

  const byName = new Map();   // lowercased name -> [nodeId, ...]
  for (const nd of scanned) for (const nm of nd.names) {
    const key = nm.toLowerCase();
    let ids = byName.get(key);
    if (!ids) byName.set(key, ids = []);
    ids.push(nd.id);
  }
  const allNames = [...byName.keys()].sort((a, b) => b.length - a.length);
  const alt = allNames.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(`(?<![a-zA-Z0-9])(?:${alt})(?![a-zA-Z0-9])`, 'gi');

  const already = new Set();  // canonical "a\x00b" pairs already real-linked, either direction
  for (const src of Object.keys(links?.outgoing || {})) {
    for (const { target } of links.outgoing[src]) {
      if (target === src) continue;
      const [a, b] = src < target ? [src, target] : [target, src];
      already.add(a + '\x00' + b);
    }
  }

  const edgeSet = new Set();
  const edges = [];
  let total = 0;
  for (const nd of scanned) {
    const matchedIds = new Set();
    // A node's OWN name is always one of the alternatives (matchableNodeNames includes the
    // node's own title), and for a single-line point the own-name match spans the ENTIRE text —
    // a plain non-overlapping .match(re) would let that self-match consume the whole string and
    // never reach a shorter OTHER name embedded inside it ("the dragon lord awakens" self-matches
    // whole, hiding the embedded "dragon lord"). So: advance past a match normally (by its length)
    // when it resolved to a name that ISN'T just this node's own, but advance by only 1 char when
    // it resolved to nothing but self — re-trying every position so an embedded other-name is
    // still found, without giving up the cheap normal-case advance.
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(nd.text)) !== null) {
      let addedNew = false;
      for (const id of byName.get(m[0].toLowerCase()) || []) if (id !== nd.id) { matchedIds.add(id); addedNew = true; }
      re.lastIndex = addedNew ? m.index + m[0].length : m.index + 1;
    }
    for (const otherId of matchedIds) {
      const [a, b] = nd.id < otherId ? [nd.id, otherId] : [otherId, nd.id];
      const key = a + '\x00' + b;
      if (already.has(key) || edgeSet.has(key)) continue;
      edgeSet.add(key);
      total++;
      if (edges.length < cap) edges.push({ a, b });
    }
  }
  return { edges, total, capped: total > edges.length };
}

// Merge graphUnlinkedEdges' output into a same-doc graphModel result. A node that has ONLY
// unlinked edges — never a real link — must still appear (graphModel excludes isolates, so it
// needs a fresh entry here, built via the same titleOf closure the caller already has). Node
// RADIUS stays driven by real `deg` only (see graphModel) — unlinked mentions never inflate size,
// a deliberate choice: size means "how much you deliberately connected," dashed edges show what
// you didn't. `unlinkedDeg` rides each node for the aria-label. Returns a NEW model object; never
// mutates the input (graphModel's return value is otherwise reused as-is by the caller).
function mergeUnlinkedEdges(model, edges, titleOf) {
  const unlinkedDeg = new Map();
  for (const { a, b } of edges) {
    unlinkedDeg.set(a, (unlinkedDeg.get(a) || 0) + 1);
    unlinkedDeg.set(b, (unlinkedDeg.get(b) || 0) + 1);
  }
  const byId = new Map();
  const nodes = model.nodes.map(n => {
    const c = { ...n, unlinkedDeg: unlinkedDeg.get(n.id) || 0 };
    byId.set(n.id, c);
    return c;
  });
  for (const { a, b } of edges) {
    for (const id of [a, b]) {
      if (!byId.has(id)) {
        const n = { id, title: titleOf(id) || '(untitled)', deg: 0, broken: false, unlinkedDeg: unlinkedDeg.get(id) || 0 };
        byId.set(id, n); nodes.push(n);
      }
    }
  }
  const outEdges = model.edges.concat(edges.map(e => ({ a: e.a, b: e.b, kind: 'unlinked' })));
  return { nodes, edges: outEdges };
}

// #898 (cross-document-direction.md §4b / §6 step 5): the NEIGHBORHOOD graph — the point you are on
// plus everything within N hops, across documents. Bounded by construction, which is the whole
// argument for it: the force layout is O(N^2)*iterations (21 s at 2,000 linked points), so an
// all-points folder graph is out, but a capped local walk never approaches that wall.
//
// Every id here is QUALIFIED — `docId + '#' + nodeId`, the key shape workspaceIndex.backlinks
// already uses. That is what makes the cross-doc version safe: the same-doc index speaks bare ids
// and the workspace index speaks doc-plus-node, and rather than carry both id spaces through a
// graph walk, everything is normalised at the door. There is only ever one kind of id in here.
const qid = (docId, nodeId) => (docId || '') + '#' + nodeId;
const unqid = q => { const i = String(q).indexOf('#'); return [String(q).slice(0, i), String(q).slice(i + 1)]; };

// The cap. 150 matches GRAPH_UNLINKED_CAP, and the reasoning is the same one: it is the LAYOUT that
// has to be kept bounded, not the walk. The walk is trivially cheap; graphLayout is the O(N^2) step.
const GRAPH_NEARBY_CAP = 150;
const GRAPH_NEARBY_HOPS = 2;

// Undirected adjacency over the whole link web. Undirected on purpose: "near this idea" includes
// what points AT you, not only what you point at, so each link contributes both directions.
//
// The current document's edges come from `links` (a LIVE collectLinks result) and never from
// wsOutgoing, whose copy of the open document is stale from the last disk write — §5.3 own-doc
// liveness, the rule every cross-doc read path has to honour. Entries in wsOutgoing whose source
// IS the current document are therefore skipped, not merged. Pure.
function nearbyAdjacency({ links, wsOutgoing, ownDocId }) {
  const own = ownDocId || '';
  const adj = new Map();
  const join = (a, b) => {
    if (a === b) return;                                   // a self-link is not a neighbour
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b); adj.get(b).add(a);
  };
  for (const src of Object.keys(links?.outgoing || {}))
    for (const { target } of links.outgoing[src] || []) join(qid(own, src), qid(own, target));
  for (const l of wsOutgoing || []) {
    if (!l || !l.srcNodeId || !l.dstNodeId) continue;
    if ((l.srcDocId || '') === own) continue;              // the live index above already has these
    join(qid(l.srcDocId, l.srcNodeId), qid(l.dstDocId, l.dstNodeId));
  }
  return adj;
}

// Breadth-first from the start point out to `hops`, capped at `cap` nodes. BFS order is the point
// of the cap: when a hub blows the budget, what gets dropped is the FURTHEST away, which is the
// only defensible thing to drop from a "what is near this" view.
//
// Returns graphModel's envelope so graphLayout and the SVG render are untouched (they read only
// id/a/b), plus `current` on the start node — which the folder scope's "you are here" ring already
// renders — and the counts the panel needs to report a cap honestly (P4). Pure.
function nearbyGraphModel(startQid, adj, meta, hops = GRAPH_NEARBY_HOPS, cap = GRAPH_NEARBY_CAP) {
  const titleOf = (meta && meta.titleOf) || (() => null);
  const seen = new Map();                                  // qid -> hop distance
  const order = [];                                        // BFS order, so truncation drops the far ones
  seen.set(startQid, 0); order.push(startQid);
  let total = 1;                                           // reachable within `hops`, BEFORE the cap
  let frontier = [startQid];
  for (let d = 1; d <= hops && frontier.length; d++) {
    const next = [];
    for (const q of frontier)
      for (const n of (adj.get(q) || [])) {
        if (seen.has(n)) continue;
        seen.set(n, d);
        total++;
        if (order.length < cap) order.push(n);
        next.push(n);                                      // keep walking past the cap so `total` is true
      }
    frontier = next;
  }
  const inView = new Set(order);
  const deg = new Map(order.map(q => [q, 0]));
  const edgeSet = new Set();
  const edges = [];
  for (const q of order)
    for (const n of (adj.get(q) || [])) {
      if (!inView.has(n)) continue;                        // an edge to a node the cap dropped is not drawn
      const [a, b] = q < n ? [q, n] : [n, q];
      const key = a + '\x00' + b;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ a, b });
      deg.set(a, deg.get(a) + 1); deg.set(b, deg.get(b) + 1);
    }
  const nodes = order.map(id => {
    const t = titleOf(id);
    return {
      id,
      title: t || '(untitled)',
      deg: deg.get(id) || 0,
      broken: t == null,                                   // no title anywhere → the point is gone (red dot)
      current: id === startQid,
      hop: seen.get(id),
    };
  });
  return { nodes, edges, total, capped: total > order.length, hops };
}

// 4b (cross-document-direction.md): the DOC-LEVEL folder graph — documents as nodes, one
// undirected edge per linked doc pair, weighted by how many cross-doc links join them.
// Deliberately doc-level: an all-points folder graph is rejected on measurement (the force
// layout is O(N²)·iterations — 21 s at 2,000 linked points), while 10–200 doc nodes are
// trivial. Only docs PARTICIPATING in at least one cross-doc link appear (graphModel's
// web-not-a-scatter rule); a link to a doc absent from the folder still shows, flagged
// broken (P4 — a dangling document is visible, not silently dropped). Same node/edge shape
// as graphModel so graphLayout runs unchanged; `weight` rides each edge for stroke width.
// nameGetter: docId -> file name (or undefined when missing) — Map.get-shaped. Pure.
function docGraphModel(outgoing, nameOf, currentDocId) {
  const weights = new Map();            // "a\x00b" (a<b) -> cross-doc link count
  const deg = new Map();                // docId -> total cross-doc links touching it
  for (const l of outgoing || []) {
    if (!l || !l.srcDocId || !l.dstDocId || l.srcDocId === l.dstDocId) continue;
    const [a, b] = l.srcDocId < l.dstDocId ? [l.srcDocId, l.dstDocId] : [l.dstDocId, l.srcDocId];
    const key = a + '\x00' + b;
    weights.set(key, (weights.get(key) || 0) + 1);
    deg.set(l.srcDocId, (deg.get(l.srcDocId) || 0) + 1);
    deg.set(l.dstDocId, (deg.get(l.dstDocId) || 0) + 1);
  }
  const edges = [...weights.entries()].map(([key, weight]) => {
    const [a, b] = key.split('\x00');
    return { a, b, weight };
  });
  const nodes = [...deg.keys()].map(id => {
    const name = nameOf(id);
    return {
      id,
      title: (name ? displayName(name) : '') || '(missing document)',
      deg: deg.get(id),
      current: id === currentDocId,
      broken: !name,                    // linked-to doc not in the folder → dangling
    };
  });
  return { nodes, edges };
}

// Deterministic force-directed layout (Fruchterman-Reingold, seeded). PURE: the same
// model always lays out to the same coordinates, because the initial placement is a
// hash of each node id (never Math.random, which is unavailable in the test realm and
// would break resume anyway), and the simulation runs a FIXED iteration count. Returns
// a Map(id -> {x,y}) inside [0,width]×[0,height] with a small margin. Node ids drive
// the seed, so adding a node shifts only local positions, not the whole board.
// Groups that share no link would only push each other into opposite corners, so each gets its own
// share of the canvas, by size, and is laid out inside it. Returns [{ nodes, edges }], largest first.
function graphComponents(model) {
  const up = new Map(model.nodes.map(n => [n.id, n.id]));
  const top = id => { while (up.get(id) !== id) id = up.get(id); return id; };
  for (const e of model.edges) if (up.has(e.a) && up.has(e.b)) up.set(top(e.a), top(e.b));
  const by = new Map();
  for (const n of model.nodes) { const t = top(n.id); if (!by.has(t)) by.set(t, { nodes: [], edges: [] }); by.get(t).nodes.push(n); }
  for (const e of model.edges) if (up.has(e.a) && up.has(e.b)) by.get(top(e.a)).edges.push(e);
  return [...by.values()].sort((a, b) => b.nodes.length - a.nodes.length);
}
// Cut a box into one cell per weight, always across its longer side. `weights` come largest first.
function splitBox(weights, box) {
  if (weights.length < 2) return [box];
  const total = weights.reduce((s, w) => s + w, 0);
  let n = 1, sum = weights[0];
  while (n < weights.length - 1 && sum + weights[n] <= total / 2) sum += weights[n++];
  const f = sum / total, wide = box.w >= box.h;
  const a = wide ? { ...box, w: box.w * f } : { ...box, h: box.h * f };
  const b = wide ? { ...box, x: box.x + a.w, w: box.w - a.w } : { ...box, y: box.y + a.h, h: box.h - a.h };
  return [...splitBox(weights.slice(0, n), a), ...splitBox(weights.slice(n), b)];
}
function graphLayout(model, opts = {}) {
  const width = opts.width || 800, height = opts.height || 600;
  const margin = opts.margin ?? 24;
  const iters = opts.iterations || 300;
  const nodes = model?.nodes || [], edges = model?.edges || [];
  const pos = new Map();
  if (!nodes.length) return pos;
  const groups = graphComponents(model);
  if (groups.length > 1) {
    const inner = { x: margin, y: margin, w: Math.max(width - 2 * margin, 1), h: Math.max(height - 2 * margin, 1) };
    splitBox(groups.map(g => g.nodes.length + 1), inner).forEach((c, i) => {
      const pad = Math.min(GRAPH_MIN_SEP, c.w / 4, c.h / 4);
      for (const [id, p] of graphLayout(groups[i], { ...opts, width: c.w, height: c.h, margin: pad })) pos.set(id, { x: c.x + p.x, y: c.y + p.y });
    });
    return relaxSeparation(pos, GRAPH_MIN_SEP, width, height, margin);
  }
  // seed: a stable hash of the id → an angle+radius on a spiral, so initial placement
  // is deterministic and spread out (not all stacked at one point).
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const cx = width / 2, cy = height / 2;
  nodes.forEach((n, i) => {
    const h = hash(n.id);
    const ang = (h % 1000) / 1000 * Math.PI * 2;
    const rad = (0.15 + ((h >>> 10) % 1000) / 1000 * 0.35) * Math.min(width, height);
    pos.set(n.id, { x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad });
  });
  if (nodes.length === 1) { pos.set(nodes[0].id, { x: cx, y: cy }); return clampPositions(pos, width, height, margin); }
  const area = width * height;
  const k = Math.sqrt(area / nodes.length) * 0.75;     // ideal edge length
  const k2 = k * k;
  let temp = Math.min(width, height) / 8;               // cooling schedule
  const cool = temp / (iters + 1);
  const disp = new Map(nodes.map(n => [n.id, { x: 0, y: 0 }]));
  for (let it = 0; it < iters; it++) {
    for (const n of nodes) disp.set(n.id, { x: 0, y: 0 });
    // repulsion (every pair pushes apart)
    for (let i = 0; i < nodes.length; i++) {
      const pi = pos.get(nodes[i].id);
      for (let j = i + 1; j < nodes.length; j++) {
        const pj = pos.get(nodes[j].id);
        let dx = pi.x - pj.x, dy = pi.y - pj.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = ((hash(nodes[i].id + nodes[j].id) % 100) - 50) / 100; dy = ((hash(nodes[j].id + nodes[i].id) % 100) - 50) / 100; d2 = dx * dx + dy * dy || 0.01; }
        const f = k2 / d2;                               // repulsive force ~ k^2 / d
        const di = disp.get(nodes[i].id), dj = disp.get(nodes[j].id);
        di.x += dx * f; di.y += dy * f;
        dj.x -= dx * f; dj.y -= dy * f;
      }
    }
    // attraction along edges (a spring pulls linked nodes together)
    for (const e of edges) {
      const pa = pos.get(e.a), pb = pos.get(e.b);
      if (!pa || !pb) continue;
      const dx = pa.x - pb.x, dy = pa.y - pb.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (dist * dist) / k;                       // attractive force ~ d^2 / k
      const ux = dx / dist, uy = dy / dist;
      const da = disp.get(e.a), db = disp.get(e.b);
      da.x -= ux * f; da.y -= uy * f;
      db.x += ux * f; db.y += uy * f;
    }
    // weak gravity toward center: without it, DISCONNECTED components (a doc with several
    // unlinked clusters) drift to opposite corners under pure repulsion and waste the canvas.
    // A gentle pull keeps every cluster on screen without collapsing the layout's shape.
    for (const n of nodes) {
      const p = pos.get(n.id), d = disp.get(n.id);
      d.x += (cx - p.x) * 0.04;
      d.y += (cy - p.y) * 0.04;
    }
    // integrate, capped by temperature, then cool
    for (const n of nodes) {
      const p = pos.get(n.id), d = disp.get(n.id);
      const dl = Math.sqrt(d.x * d.x + d.y * d.y) || 0.01;
      p.x += (d.x / dl) * Math.min(dl, temp);
      p.y += (d.y / dl) * Math.min(dl, temp);
    }
    temp = Math.max(temp - cool, 1);
  }
  // UXP-243: separation AFTER the fit, not before. clampPositions rescales every point to fill the
  // box, so any separation won before it would be squeezed straight back out by the rescale.
  return relaxSeparation(clampPositions(pos, width, height, margin), GRAPH_MIN_SEP, width, height, margin);
}

// UXP-243: the tap floor, and the separation the layout aims for so the floor actually fits.
// A node's hit area can only grow as far as its nearest neighbour allows, so the two are one fix.
const GRAPH_TAP_MIN = 24;                   // WCAG 2.2, ux-definition-of-done.md §3
const GRAPH_MIN_SEP = GRAPH_TAP_MIN + 2;    // +2 so two 24px targets clear with a gutter between

// id -> distance to the closest OTHER node. O(n²), the same order as the layout's own repulsion
// pass, and only ever run once per render.
function nearestDistances(pos) {
  const ids = [...pos.keys()];
  const out = new Map();
  for (let i = 0; i < ids.length; i++) {
    const p = pos.get(ids[i]);
    let best = Infinity;
    for (let j = 0; j < ids.length; j++) {
      if (i === j) continue;
      const q = pos.get(ids[j]);
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < best) best = d;
    }
    out.set(ids[i], best);
  }
  return out;
}

// Push apart any pair closer than minDist, a few bounded rounds, re-clamped into the box each time.
// Deterministic (no randomness — coincident points split on a fixed parity), so graphLayout stays
// seeded and its determinism pin keeps holding.
//
// BEST EFFORT by construction: a crowded canvas cannot separate every pair, and staying on screen
// matters more than winning the last pixel, so the box clamp is applied last and is allowed to undo
// a push. tapRadius is what keeps that honest — it clamps the hit area to the gap that ACTUALLY
// exists rather than the one this pass hoped for.
function relaxSeparation(pos, minDist, width, height, margin, rounds = 12) {
  const ids = [...pos.keys()];
  if (ids.length < 2 || !(minDist > 0)) return pos;
  const loX = margin, hiX = Math.max(margin, width - margin);
  const loY = margin, hiY = Math.max(margin, height - margin);
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = pos.get(ids[i]), b = pos.get(ids[j]);
        let dx = b.x - a.x, dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        if (d < 1e-6) { dx = (i + j) % 2 ? 1 : 0; dy = (i + j) % 2 ? 0 : 1; d = 1; }
        const push = (minDist - d) / 2, ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push;
        b.x += ux * push; b.y += uy * push;
        moved = true;
      }
    }
    for (const id of ids) {
      const p = pos.get(id);
      p.x = Math.min(hiX, Math.max(loX, p.x));
      p.y = Math.min(hiY, Math.max(loY, p.y));
    }
    if (!moved) break;
  }
  return pos;
}

// Where each graph label goes: eight slots around its dot, busiest dots first, the first slot that
// clears every dot, every placed label and the canvas edge, preferring one no edge runs through.
// null = no slot is free, so the label waits for hover or focus. `items` are { id, x, y, r, w } with w
// the measured text width; `edges` are { x1, y1, x2, y2 }. Pure.
function placeGraphLabels(items, edges, width, height, textH = 14, gap = 6) {
  const hits = (a, b) => Math.min(a.r, b.r) > Math.max(a.l, b.l) && Math.min(a.b, b.b) > Math.max(a.t, b.t);
  const crosses = (b, e) => {   // Liang-Barsky: does the segment enter the box
    const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-dx, e.x1 - b.l], [dx, b.r - e.x1], [-dy, e.y1 - b.t], [dy, b.b - e.y1]]) {
      if (!p) { if (q < 0) return false; continue; }
      if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
      if (t0 > t1) return false;
    }
    return true;
  };
  const dots = items.map(o => ({ id: o.id, l: o.x - o.r - 2, r: o.x + o.r + 2, t: o.y - o.r - 2, b: o.y + o.r + 2 }));
  const placed = [], out = new Map();
  for (const o of [...items].sort((a, b) => b.r - a.r || (a.id < b.id ? -1 : 1))) {
    const s = o.r + gap, v = s + textH / 2, d = o.r * .7 + gap;
    const slots = [['start', s, 0], ['end', -s, 0], ['middle', 0, v], ['middle', 0, -v],
      ['start', d, d + 3], ['start', d, -d - 3], ['end', -d, d + 3], ['end', -d, -d - 3]];
    let best = null;
    slots.forEach(([anchor, x, y], i) => {
      const l = o.x + x - (anchor === 'end' ? o.w : anchor === 'middle' ? o.w / 2 : 0);
      const box = { l: l - 2, r: l + o.w + 2, t: o.y + y - textH / 2, b: o.y + y + textH / 2 };
      if (box.l < 8 || box.r > width - 8 || box.t < 8 || box.b > height - 8) return;
      if (placed.some(q => hits(box, q)) || dots.some(q => q.id !== o.id && hits(box, q))) return;
      const cost = edges.filter(e => crosses(box, e)).length * 10 + i;
      if (!best || cost < best.cost) best = { cost, anchor, x, y, box };
    });
    if (best) placed.push(best.box);
    out.set(o.id, best && { anchor: best.anchor, x: best.x, y: best.y });
  }
  return out;
}

// The radius a node's invisible hit circle can take without stealing its neighbour's tap: the floor,
// clamped by half the real gap (less a 1px gutter), and never SMALLER than the dot you can already
// see — a crowded pair keeps the target it has rather than being made worse by the clamp.
function tapRadius(visualR, nearestDist, floor = GRAPH_TAP_MIN / 2) {
  const v = Number.isFinite(visualR) && visualR > 0 ? visualR : 0;
  if (!Number.isFinite(nearestDist)) return Math.max(v, floor);   // a lone node has no neighbour
  return Math.max(v, Math.min(floor, nearestDist / 2 - 1));
}

// ─── UXP-249: the tap-floor guard ─────────────────────────────────────────────────────────────
// Catches a NEW control under the 24px floor (UXP-248 fixed nine by name). The floor is properly checkable only by hit-testing the running app (the guardrail lets
// an invisible `::after` extend a target, so a bounding box lies in both directions), and CI here is
// plain `node --test` with no browser — putting Playwright in the repo would contradict CLAUDE.md's
// "verification artifacts stay out of the repo" and the whole dependency-free identity.
//
// So this is a STATIC PROXY, and its accuracy is measured rather than assumed: `cursor:pointer`
// catches 8 of the 9 classes UXP-248 found by driving (the miss is `.fm-title`, which is
// `cursor:text` — a click-to-rename field). It is deliberately blind to two things a hit-test sees:
// an overlay CLIPPED by an ancestor's overflow, and a target SHAVED by a neighbour's overlay. Both
// were real UXP-248 findings, so the hit-test driver stays the periodic audit — a green ratchet here
// means "nobody added a control with no touch treatment at all", not "the floor is met".
//
// Pure: CSS text in, class names out.
// test hook: the touch-floor census in tests/test.mjs is its only caller.
function tapFloorCandidates(cssText) {
  const src = String(cssText || '');
  // every class whose OWN rule declares cursor:pointer — the static stand-in for "tappable"
  const tappable = new Set();
  for (const m of src.matchAll(/\.([a-zA-Z][\w-]*)\{([^}]*)\}/g)) {
    if (m[2].includes('cursor:pointer')) tappable.add(m[1]);
  }
  // everything inside any @media(hover:none) block — where a touch treatment must live
  let touch = '';
  for (const m of src.matchAll(/@media\(hover:none\)\{/g)) {
    // walk braces from the block open so a nested rule cannot end the slice early
    let i = m.index + m[0].length, depth = 1;
    while (i < src.length && depth > 0) { const ch = src[i]; if (ch === '{') depth++; else if (ch === '}') depth--; i++; }
    touch += src.slice(m.index, i);
  }
  const covered = [], uncovered = [];
  for (const cls of [...tappable].sort()) {
    const own = new RegExp('\\.' + cls.replace(/[-]/g, '\\-') + '(?![\\w-])');
    // covered = an intrinsic >=24px height/min-height anywhere, or ANY rule under hover:none
    const intrinsic = new RegExp('\\.' + cls.replace(/[-]/g, '\\-') + '(?![\\w-])[^{]*\\{[^}]*(?:min-height|height):\\s*(?:2[4-9]|[3-9]\\d|\\d{3,})px').test(src);
    (intrinsic || own.test(touch) ? covered : uncovered).push(cls);
  }
  return { tappable: [...tappable].sort(), covered, uncovered };
}

// Fit a position map inside [margin, dim-margin], PRESERVING the layout's shape: one scale for
// both axes, then centre the result in whatever space is left over. Pure helper for graphLayout.
function clampPositions(pos, width, height, margin) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pos.values()) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const spanX = maxX - minX || 1, spanY = maxY - minY || 1;
  const iw = Math.max(width - margin * 2, 1), ih = Math.max(height - margin * 2, 1);
  // ONE scale for both axes, then centre (#1139). Per-axis scales stretch the axes by different
  // factors: a straight chain at an angle becomes a corner-to-corner diagonal, and mapping `min`
  // and `max` to the margins on BOTH axes puts a node on all four edges, so one outlier pair
  // defines the box and squeezes the main component into what is left.
  const scale = Math.min(iw / spanX, ih / spanY);
  const offX = margin + (iw - spanX * scale) / 2;
  const offY = margin + (ih - spanY * scale) / 2;
  for (const p of pos.values()) {
    p.x = offX + (p.x - minX) * scale;
    p.y = offY + (p.y - minY) * scale;
  }
  return pos;
}

// ── timeline (#516: recognition-by-time) ──────────────────────────────────────
// A chronological narrative of every dated point across the WHOLE date range,
// grouped by month, so a long campaign or notebook is browsable by time ("that
// was around when the war started") instead of only by an exact date search. This
// is distinct from the agenda's Gantt, which is a near-term task scheduler: the
// timeline spans the full archive and reads as history, not a work plan.
//
// Pure + Node-testable: consumes the collectDueDates() items and a `monthOf(epoch)`
// callback that returns { key, label, sort } under the ACTIVE calendar (so a
// fictional calendar's months and years drive the grouping without this core
// touching activeCalendar). Returns chronological month groups, each with its
// items in date order:
//   [{ key, label, sort, items: [ {…item, epochDay} ] }]  sorted by `sort` asc.
function timelineModel(items, monthOf) {
  const groups = new Map();   // key -> { key, label, sort, items:[] }
  for (const it of (items || [])) {
    const ep = it.epochDay;
    if (ep == null || !Number.isFinite(ep)) continue;   // undated / garbage epoch → skip
    // #653: monthOf receives the whole item so a coexistence-aware caller can group each row under
    // its OWN calendar (in-world months and Gregorian months on separate axes, never merged).
    const m = monthOf(ep, it);
    let g = groups.get(m.key);
    if (!g) { g = { key: m.key, label: m.label, sort: m.sort, items: [] }; groups.set(m.key, g); }
    g.items.push(it);
  }
  const out = [...groups.values()];
  out.sort((a, b) => a.sort - b.sort);
  // within a month, order by the point's own date, then done sinks under active
  for (const g of out) g.items.sort((a, b) => (a.epochDay - b.epochDay) || ((a.done ? 1 : 0) - (b.done ? 1 : 0)));
  return out;
}

// Broken-links report (backlog #4). Pure: enumerate every link whose target is missing, same-doc AND
// cross-doc, from data already computed elsewhere — collectLinks().{outgoing,broken} for same-doc, and
// the workspaceIndex.outgoing for cross-doc. Returns a flat list of
// { scope:'same'|'cross', srcId, srcTitle, target, dstDocId, dstDocName, label } sorted by source
// title, one entry per broken occurrence. Args are plain data so it's Node-testable:
//   links      = collectLinks() result ({ outgoing, broken })
//   titleOf    = (nodeId) => title string  (same-doc titles)
//   wsIndex    = workspaceIndex or null    ({ titles: Map(docId->Map(nodeId->title)), nameByDocId })
//   ownDocId   = the current doc's docId (skip its own entries in the cross-doc pass — same-doc covers them)
// UXP-242: what a BROKEN graph node says when you activate it. Every node is a role="button" and a
// tab stop, so the dot you most want to investigate must answer
// when activated (P4-1).
//
// The name is the LABEL the author typed (`[[#id|Chapter 3]]`), because once the target is deleted
// that caption is the only human-readable name the missing point ever had — the id is opaque and
// graphModel deliberately does not use it as a title. `sources` are the points (or, in folder scope,
// the documents) that link here, which is where the fix has to happen; the Broken links report makes
// the same choice, jumping to the SOURCE rather than the missing target.
//
// `what` is the noun ('target' / 'document').
//
// Names are TRUNCATED at the same 28 characters the graph already caps its node labels to. A point's
// title here is its whole first line, which in real prose is a sentence, not a word.
const BROKEN_NAME_MAX = 28;
function brokenNodeMessage(label, sources, what = 'target') {
  const trim = s => {
    const t = String(s).trim();
    return t.length > BROKEN_NAME_MAX ? t.slice(0, BROKEN_NAME_MAX - 1).trimEnd() + '…' : t;
  };
  const names = (sources || []).filter(s => s && String(s).trim()).map(trim);
  const uniq = [...new Set(names)];
  const head = label && String(label).trim()
    ? `“${trim(label)}” is missing.`
    : `That ${what} is missing.`;
  if (!uniq.length) return head;
  const from = uniq.length === 1
    ? `“${uniq[0]}”`
    : `“${uniq[0]}” and ${uniq.length - 1} other${uniq.length - 1 === 1 ? '' : 's'}`;
  return `${head} Linked from ${from}.`;
}

function collectBrokenLinks(links, titleOf, wsIndex, ownDocId) {
  const out = [];
  const brokenSet = new Set((links && links.broken) || []);
  // same-doc: an outgoing link whose target isn't a live node id
  for (const srcId of Object.keys((links && links.outgoing) || {})) {
    for (const l of links.outgoing[srcId]) {
      if (brokenSet.has(l.target)) {
        out.push({ scope: 'same', srcId, srcTitle: titleOf(srcId) || '(untitled)', target: l.target, dstDocId: null, dstDocName: null, label: l.label || '' });
      }
    }
  }
  // cross-doc: iterate the workspace outgoing list; broken = the dst doc or dst node is absent from titles
  if (wsIndex && Array.isArray(wsIndex.outgoing)) {
    for (const e of wsIndex.outgoing) {
      if (e.srcDocId !== ownDocId) continue;                       // only THIS doc's outgoing cross-links (the one in memory)
      const dstTitles = wsIndex.titles && wsIndex.titles.get(e.dstDocId);
      const present = dstTitles && dstTitles.has(e.dstNodeId);
      if (!present) {
        const dstDocName = (wsIndex.nameByDocId && wsIndex.nameByDocId.get(e.dstDocId)) || null;
        out.push({ scope: 'cross', srcId: e.srcNodeId, srcTitle: titleOf(e.srcNodeId) || '(untitled)', target: e.dstNodeId, dstDocId: e.dstDocId, dstDocName, label: e.label || '' });
      }
    }
  }
  out.sort((a, b) => a.srcTitle.localeCompare(b.srcTitle) || a.target.localeCompare(b.target));
  return out;
}

// ── cross-document link index (CF-1: the workspace-wide link/backlink foundation) ──
// The same-doc link path above (collectLinks) is per-document. This is its cross-file
// analog: a pure index builder over MANY already-parsed docs, the foundation CF-2 (the
// cross-doc token), CF-3 (the picker) and CF-4 (cross-doc backlinks) all read. A cross-doc
// token carries an optional docId before the '#' ([[docB#nodeId|label]]); a bare
// [[#nodeId]] targets the doc it is written in. The workspace index is NOT a _varsVer
// doc-cache (it spans documents and is rebuilt on filesystem events, not per-edit; see
// scanWorkspace/refreshWorkspaceIndex).
//
// #1584: THE link-token grammar, written once. Group 1 = optional docId, 2 = nodeId, 3 = the
// caption, undefined when there is no pipe. That last bit carries meaning (#805): [[#id]] shows
// the target's live title, [[#id|]] mirrors it, [[#id|text]] is a fixed caption. Every reader in
// the app builds from this one source: the renderer (mdInline), collectLinks, the has:link
// filter, graph labels, tokenUnderCaret, parseLinkToken and WLINK_RE below.
// A function, not a const, so a reader above this line can never hit the TDZ.
// Returns a FRESH regex: a reader that scans owns its lastIndex.
function linkTokenRe(flags) { return new RegExp(/\[\[([a-z0-9]+)?#([a-z0-9]+)(?:\|([^\]\n]*))?\]\]/.source, flags || 'gi'); }
// The shared global instance (g+i: reset lastIndex before each scan).
const WLINK_RE = linkTokenRe();

// Pure: parse a SINGLE [[...]] token (anchored) -> { docId|null, nodeId, label }, else null.
// Absent docId => same-doc (null). `label` is undefined when the token has no pipe, the same
// contract the renderer and collectLinks read (#805); collapsing it to '' would turn every plain
// link into a mirror. Read by the paste door, which asks whether the paste IS one link token.
function parseLinkToken(raw) {
  const m = new RegExp('^(?:' + linkTokenRe().source + ')$', 'i').exec(String(raw ?? ''));
  if (!m) return null;
  return { docId: m[1] || null, nodeId: m[2], label: m[3] };
}

// Pure: find the link token at or spanning `offset` in `text` (edit-mode caret offset).
// Returns { docId, nodeId, label, start, end } when the caret is inside a [[...]] link
// token, null otherwise. Both same-doc [[#id|label]] and cross-doc [[docId#id|label]]
// are matched. Offset at either boundary (start or end) counts as inside.
function tokenUnderCaret(text, offset) {
  const re = linkTokenRe();
  let m;
  while ((m = re.exec(text)) !== null) {
    const start = m.index, end = m.index + m[0].length;
    if (end < offset) continue;        // token ends before caret — keep searching
    if (start > offset) return null;   // token starts after caret — no match possible
    return { docId: m[1] || null, nodeId: m[2], label: m[3] ?? '', start, end };
  }
  return null;
}

// Pure: build the whole-workspace link index from already-parsed docs.
//   docs = [{ docId, name, root }]   (root = a parsed tree; its .children are the points)
// Returns:
//   titles      Map(docId -> Map(nodeId -> title))          what each point SHOWS: textForDisplay with
//               artifact pills flattened to their value, link tokens left raw for the caller (#1526; may be '')
//   outgoing    [{ srcDocId, srcNodeId, dstDocId, dstNodeId, label }]   every token occurrence
//   backlinks   Map("dstDocId#dstNodeId" -> [{ srcDocId, srcNodeId }]) the reverse map (CF-4 payoff)
//   candidates  [{ docId, nodeId, title, docName }]         titled points only (the CF-3 source)
//   nameByDocId Map(docId -> name)                          so a resolver can switch to the file
// A bare [[#n]] resolves to its own doc (dstDocId = the token's docId || ownDocId). Mirrors
// collectLinks: outgoing keeps every occurrence; backlinks dedupe per source node. titles
// holds EVERY point (empty title -> '') so a resolver can tell "exists, untitled" from
// "missing" — the cross-doc analog of collectLinks' id set. Walks points only (root.children),
// never the doc-title root, exactly like collectLinks/linkCandidates.
// #745: find docIds shared by more than one file. A duplicate docId (a file copied on disk,
// or a sync-tool conflict copy) collapses the two files in every docId-keyed structure — the
// cross-doc index (buildWorkspaceIndex's Maps are last-file-wins), backlinks, and the per-doc
// restore store — so one file silently shadows the other. entries: [{docId, name}]. Returns
// [{docId, names:[…]}] for each docId in >1 file (names sorted), for the reconcile prompt. Pure.
function dupDocIdGroups(entries) {
  const byId = new Map();
  for (const e of (entries || [])) {
    if (!e || !e.docId || !e.name) continue;
    let arr = byId.get(e.docId); if (!arr) { arr = []; byId.set(e.docId, arr); }
    if (!arr.includes(e.name)) arr.push(e.name);
  }
  const groups = [];
  for (const [docId, names] of byId) if (names.length > 1) groups.push({ docId, names: names.slice().sort() });
  return groups;
}
function buildWorkspaceIndex(docs) {
  const titles = new Map();
  const outgoing = [];
  const backlinks = new Map();
  const candidates = [];
  const nameByDocId = new Map();
  const roots = new Map();   // WS-1: retain each doc's parsed tree so workspace search can run the in-doc engine over it
  for (const d of (docs || [])) {
    if (!d || !d.docId || !d.root) continue;
    const ownDocId = d.docId;
    nameByDocId.set(ownDocId, d.name);
    roots.set(ownDocId, d.root);
    let titleMap = titles.get(ownDocId);
    if (!titleMap) { titleMap = new Map(); titles.set(ownDocId, titleMap); }
    // #1526: the titles map is READ as a caption -- by the cross-doc link pill, the graph's and
    // Cards' foreign labels, the workspace backlink rows and the `[[` picker's other-doc rows --
    // so it must hold what the point SHOWS, not `[[math:key]]`.
    // Artifacts only: link tokens stay unresolved on purpose, because `linkText`
    // resolves `[[#id]]` against the LIVE document and these ids belong to a foreign one -- every
    // consumer already resolves them with its own doc-anchored resolver (#1110, #1402). The var
    // scope is the foreign doc's own, doc-wide, built at most once per doc and only if some title
    // in it actually carries a token (ART_SNIFF, the #953 guard).
    let docVars = null;
    const varsForDoc = () => (docVars || (docVars = collectVars(d.root)));
    const walk = (n) => {
      const raw = textForDisplay(n) || '';
      const title = ART_SNIFF.test(raw) ? flattenArtifacts(raw, n, varsForDoc()) : raw;
      titleMap.set(n.id, title);
      if (title) candidates.push({ docId: ownDocId, nodeId: n.id, title, docName: d.name });
      const seen = new Set();
      let m; WLINK_RE.lastIndex = 0;
      while ((m = WLINK_RE.exec(n.text || '')) !== null) {
        const dstDocId = m[1] || ownDocId, dstNodeId = m[2], label = m[3] ?? '';
        outgoing.push({ srcDocId: ownDocId, srcNodeId: n.id, dstDocId, dstNodeId, label });
        const key = dstDocId + '#' + dstNodeId;
        if (!seen.has(key)) {
          seen.add(key);
          let arr = backlinks.get(key);
          if (!arr) { arr = []; backlinks.set(key, arr); }
          arr.push({ srcDocId: ownDocId, srcNodeId: n.id });
        }
      }
      for (const c of (n.children || [])) walk(c);
    };
    for (const c of (d.root.children || [])) walk(c);
  }
  return { titles, outgoing, backlinks, candidates, nameByDocId, roots };
}

// CF-4: other-doc points that link TO targetDocId#targetNodeId, read from the CF-1 index's
// reverse map. Same-doc sources are EXCLUDED here — the backlinks panel already gathers them
// live from collectLinks, so including them would dupe (and serve a staler scan-time copy).
// Shape mirrors the panel's needs ({ docId, nodeId, title, docName }); title/docName resolve
// through the index. Pure; absent/empty index or no entry → [].
function workspaceBacklinks(targetDocId, targetNodeId, index) {
  if (!index || !index.backlinks) return [];
  const srcs = index.backlinks.get(`${targetDocId}#${targetNodeId}`) || [];
  const out = [];
  for (const s of srcs) {
    if (s.srcDocId === targetDocId) continue;          // same-doc handled by collectLinks
    out.push({
      docId: s.srcDocId, nodeId: s.srcNodeId,
      title: index.titles.get(s.srcDocId)?.get(s.srcNodeId) || '(untitled)',
      docName: index.nameByDocId.get(s.srcDocId),
    });
  }
  return out;
}

// ── §5 spine helpers (cross-document-direction.md) ───────────────────────────────
// wsDocRoot: THE own-doc-liveness chokepoint (§5.3). Every cross-doc read resolves a docId
// through here so the CURRENT doc always reads live — the index's copy of self is only as
// fresh as the last disk write, and serving it for the doc being edited would be the silent
// staleness class this arc exists to avoid. Foreign docs read the index's retained tree.
function wsDocRoot(docId) {
  if (!docId) return null;
  if (root && (root.docId || '') === docId) return root;
  return workspaceIndex?.roots?.get(docId) || null;
}

// 4c: the folder READING SET — [docId, root] pairs covering every indexed doc, with the
// CURRENT doc always live (wsDocRoot's rule applied across the folder). No workspace → a
// folder of one: just the live doc, so a folder-scoped pill/reducer degrades to the document
// (the folder genuinely contains only this document there), never to an empty answer.
function wsAllDocRoots() {
  if (!workspaceIndex?.roots) return [[root?.docId || '', root]];
  const out = [];
  let sawOwn = false;
  for (const [docId, r] of workspaceIndex.roots) {
    const own = root && (root.docId || '') === docId;
    if (own) sawOwn = true;
    out.push([docId, own ? root : r]);
  }
  if (!sawOwn && root) out.push([root.docId || '', root]);
  return out;
}

// Find a node by id inside an arbitrary parsed tree — nodeById only knows the live doc's
// nodeMap, so cross-doc targets (mirrors, backlink previews) walk the retained root. Pure DFS.
function findNodeInRoot(rootNode, id) {
  if (!rootNode || id == null) return null;
  const stack = [...(rootNode.children || [])];
  while (stack.length) {
    const n = stack.pop();
    if (n.id === id) return n;
    for (const c of n.children || []) stack.push(c);
  }
  return null;
}

// Resolved variable map of ANOTHER doc, memoized on the index generation (§5.1). collectVars
// with an explicit root is pure and UNCACHED, so the mirror render path must not re-walk a
// foreign tree on every render pass; the generation key means a rescan (or refreshOwnDocInIndex)
// invalidates for free. The live doc routes to its own per-_varsVer cache (identity path).
// gen is monotonic (++_wsIndexGen), so the key alone is sound; the reset is the doc-swap clear its
// folder-memo siblings (_qrfMemo, _qpfMemo) carry, so resetDocCaches covers it too (#1581).
const _wsVarsMemo = new Map();   // doc-cache: wsDocVars (docId -> { gen, vars }; see DOC_CACHES)
regDocCache('wsDocVars', { reset: () => _wsVarsMemo.clear() });
function wsDocVars(docId) {
  if (root && (root.docId || '') === docId) return collectVars();
  const gen = workspaceIndex?.gen || 0;
  const hit = _wsVarsMemo.get(docId);
  if (hit && hit.gen === gen) return hit.vars;
  const r = wsDocRoot(docId);
  const vars = r ? collectVars(r) : {};
  _wsVarsMemo.set(docId, { gen, vars });
  return vars;
}

// 4d: the context a backlink row shows under its title — the source LINE around the first link
// token targeting `targetId` (same-doc [[#id…]] or cross-doc [[doc#id…]] form), windowed, with
// markdown/link tokens rendered legibly. '' when the token isn't found (the row shows title-only).
function backlinkSnippet(text, targetId, win = 120) {
  const t = String(text || '');
  const m = t.match(new RegExp('\\[\\[(?:[a-z0-9]+#|#)' + targetId + '(?:\\|[^\\]\\n]*)?\\]\\]', 'i'));
  if (!m) return '';
  const ls = t.lastIndexOf('\n', m.index) + 1;
  const leRaw = t.indexOf('\n', m.index);
  const le = leRaw < 0 ? t.length : leRaw;
  let line = t.slice(ls, le);
  const pos = m.index - ls;
  if (line.length > win) {
    const a = Math.max(0, pos - Math.floor(win / 3));
    const b = Math.min(line.length, a + win);
    line = (a > 0 ? '…' : '') + line.slice(a, b) + (b < line.length ? '…' : '');
  }
  return stripMd(linkText(line)).trim();
}

// WS-1: workspace-wide search. Points across the folder (excluding the current doc, which
// the in-outline filter already covers) that match the SAME query engine as in-doc search —
// queryMatchesNode/termMatchesNode are pure and node-object-based, so they run verbatim over
// other docs' parsed trees (retained on the index as `roots`). No new query language, no new
// operators. Walks each doc's POINTS (root.children), skipping the doc-title root container —
// consistent with buildWorkspaceIndex/collectLinks, so every nodeId is a navigable point.
// Pure given the index; cap bounds the result count.
//
// Operator accuracy: ALL operators are exact across docs. text / phrase / -NOT / #tag /
// has: / key:value / due: / start: read only the node's own text/props; the context-reading
// ones — is:done / is:todo (need this doc's sequences) and is:failing (needs this doc's
// resolved vars) — get THIS doc's allSequences(root) / collectVars(root) (pure over the
// retained root), computed once per doc and only when an is: term is present (needsCtx).
// Context-aware snippet for workspace search results (UXP-64). Given the
// matching node and the parsed search terms, returns a window around the
// first text/tag needle hit, or a field label for structural (is:/prop:/due:)
// hits, or the title slice as a fallback.
function searchSnippet(node, terms) {
  const text = stripMd(textForDisplay(node));
  const body = text + (node.note ? ' ' + node.note : '');
  const needles = searchHighlightNeedles(terms).filter(nd => typeof nd === 'string');
  for (const nd of needles) {
    const src = nd[0] === '#' ? (node.text || '') : body;
    const i = src.toLowerCase().indexOf(nd.toLowerCase());
    if (i >= 0) {
      const a = Math.max(0, i - 40), b = Math.min(src.length, i + nd.length + 80);
      return (a ? '…' : '') + src.slice(a, b).trim() + (b < src.length ? '…' : '');
    }
  }
  for (const t of terms) {
    if (t.neg) continue;
    if (t.kind === 'prop') { const p = (node.props || []).find(p => p.key.toLowerCase() === t.key);   if (p) return p.key + ': ' + p.val; }
    if (t.kind === 'has')  { const p = (node.props || []).find(p => p.key.toLowerCase() === t.value); if (p) return p.key + ': ' + p.val; }
    if (t.kind === 'is')   return 'is:' + t.value;
    if (t.kind === 'due' || t.kind === 'start') { const p = (node.props || []).find(p => p.key.toLowerCase() === t.kind); if (p) return t.kind + ': ' + p.val; }
  }
  return text.slice(0, 120);
}

function searchWorkspace(query, index, currentDocId, cap = 50) {
  if (!index || !index.roots) return [];
  const terms = parseSearchQuery(query);
  if (!terms.length) return [];
  const needsCtx = terms.some(t => t.kind === 'is');      // only is:* reads seqs/vars — compute lazily
  // QX-6: link filters read THIS doc's link index (backlinks/broken are doc-relative)
  const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
  const out = [];
  for (const [docId, root] of index.roots) {
    if (docId === currentDocId) continue;                 // current doc → the in-outline filter
    const docName = index.nameByDocId?.get(docId);
    const seqs = needsCtx ? allSequences(root) : undefined;   // THIS doc's sequences → exact is:done/is:todo
    const vars = needsCtx ? collectVars(root)  : undefined;   // THIS doc's resolved vars → exact is:failing
    const links = needsLinks ? collectLinks(root) : undefined; // THIS doc's link index → exact has:backlink/is:broken (QX-6)
    const tagStates = knownStates(root);
    const walk = (n, anc) => {
      if (out.length >= cap) return;
      if (queryMatchesNode(terms, n, seqs, vars, links, anc)) {
        out.push({ docId, nodeId: n.id, docName,
                   title: textForDisplay(n) || '(untitled)',
                   snippet: searchSnippet(n, terms) });
      }
      const kids = extendAncTagText(anc, n.text, tagStates);
      for (const c of (n.children || [])) walk(c, kids);
    };
    for (const c of (root?.children || [])) walk(c, '');
    if (out.length >= cap) break;
  }
  // UXP-146: signal truncation so the count doesn't read as complete (P4). The array's items are
  // unchanged; `.capped` rides on the array object (the sole caller reads it, iteration is unaffected).
  if (out.length >= cap) out.capped = true;
  return out;
}

// Minimum title length for unlinked-reference matching (1-2 char titles would match too broadly).
const UNLINKED_MIN_LEN = 3;

// Pure: list points that mention any of targetId's names (canonical title OR an
// alias) in plain prose without already linking to it. Whole-word, case-insensitive;
// strips [[…]] tokens before matching (same as collectTags). The noise floor
// (UNLINKED_MIN_LEN) is applied per name, so a short title with a long alias still
// matches on the alias. Pure over rootNode (pass explicit root for tests; omit for
// live document).
// The candidate-name builder behind every unlinked-reference matcher (same-doc scan, cross-doc
// scan, and the link graph's textual-match edges): a node's title + aliases, tag-stripped
// (stripCaptionTags, the #943 rule — a tag is metadata on the target's OWN line, never present in
// another point's prose mention of the title) and length-filtered (UNLINKED_MIN_LEN). Accepts an
// optional precomputed `displayTitle` (displayText(target,{forMatch:true})) so a caller that
// already has it (the graph's single tree-walk) doesn't pay for it twice; omit it to compute fresh.
function matchableNodeNames(target, displayTitle) {
  const own = displayTitle !== undefined ? displayTitle : displayText(target, { forMatch: true });
  return [own, ...aliasesOf(target)]
    .map(s => stripCaptionTags(s)).filter((s, i, a) => s.length >= UNLINKED_MIN_LEN && a.indexOf(s) === i);
}

// The shared name-matcher behind BOTH the same-doc and cross-doc unlinked-reference scans: build a
// word-boundary regex over the target's display title + aliases (>= UNLINKED_MIN_LEN chars), matched
// against a source's displayText(forMatch) so markdown/pills/link+footnote tokens never trip a false
// ref. Returns null when the target has no matchable name (so the caller skips the scan). Factored out
// (backlog #3) so the cross-doc scan reuses the exact same-doc matching rules — no drift between them.
function unlinkedNameRegex(target) {
  const names = matchableNodeNames(target);
  if (!names.length) return null;
  const alt = names.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?<![a-zA-Z0-9])(?:${alt})(?![a-zA-Z0-9])`, 'i');
}

// doc-cache: unlinkedMatchTexts: every point (root included, tree order) with its matchable text:
// DISPLAYED text only, markdown stripped, pills/{…} resolved to their shown values, link + footnote
// tokens removed, so syntax never trips a false ref and a name living only inside an existing link
// doesn't count. Rendering it is the whole cost of the scan, and the row focus listener runs the scan
// on every caret move (#1795), so it is built once per generation.
const unlinkedMatchTexts = makeDocCache('unlinkedMatchTexts', (rootNode) => {
  const out = [];
  (function walk(n) {
    out.push({ node: n, text: displayText(n, { forMatch: true }) });
    for (const c of n.children || []) walk(c);
  })(rootNode);
  return out;
});

function collectUnlinkedRefs(targetId, rootNode) {
  const index = unlinkedMatchTexts(rootNode);
  const target = (index.find(e => e.node.id === targetId) || {}).node;
  if (!target) return [];
  const re = unlinkedNameRegex(target);
  if (!re) return [];
  const linkers = new Set(collectLinks(rootNode).backlinks[targetId] || []);
  const out = [];
  for (const { node: n, text } of index)
    if (n.id !== targetId && !linkers.has(n.id) && re.test(text))
      out.push({ id: n.id, title: displayText(n) || '(untitled)' });  // row label: legible (links resolved)
  return out;
}

// The foreign twin of unlinkedMatchTexts, memoized on the folder generation like wsDocVars (#1795):
// a scan that runs on every caret move must not render every other document's points each time.
// varMap:{}: a foreign-doc node must NOT resolve its pills against the LIVE doc's vars (varMapAt
// reads the current doc); name-matching only needs the prose, so pass an empty map. No generation
// (a hand-built index) means no memo.
let _wsUnlinkedMemo = new WeakMap();   // doc-cache: wsUnlinkedTexts (foreign docRoot -> { gen, list }; see DOC_CACHES)
regDocCache('wsUnlinkedTexts', { reset: () => { _wsUnlinkedMemo = new WeakMap(); } });
function wsUnlinkedTexts(docRoot, gen) {
  const hit = gen != null && _wsUnlinkedMemo.get(docRoot);
  if (hit && hit.gen === gen) return hit.list;
  const list = [];
  (function walk(n) {
    list.push({ node: n, text: displayText(n, { forMatch: true, varMap: {} }) });
    for (const c of n.children || []) walk(c);
  })(docRoot);
  if (gen != null) _wsUnlinkedMemo.set(docRoot, { gen, list });
  return list;
}

// Cross-document unlinked references (backlog #3, view-only): the same name-scan as collectUnlinkedRefs
// but across EVERY OTHER doc's retained tree in the workspace index (wsIndex.roots), so "who mentions
// this point by name, in the whole folder, without linking it?" Pure: target is the live node, ownDocId
// its doc, wsIndex the workspace index ({ roots: Map(docId->root), nameByDocId, backlinks }). Excludes a
// source that ALREADY cross-links to the target (wsIndex.backlinks) so a linked mention never double-lists.
// Deliberately NO auto-link write (the risky write-into-an-unopened-file the backlog fenced off) — a row
// only navigates. Returns [{ docId, docName, nodeId, title }] sorted by doc then title.
function collectCrossUnlinkedRefs(target, ownDocId, wsIndex) {
  if (!target || !wsIndex || !wsIndex.roots) return [];
  const re = unlinkedNameRegex(target);
  if (!re) return [];
  // sources that already cross-link to this target (dstDocId#dstNodeId) — skip them
  const already = new Set();
  const bl = wsIndex.backlinks && wsIndex.backlinks.get(ownDocId + '#' + target.id);
  for (const s of bl || []) already.add(s.srcDocId + '#' + s.srcNodeId);
  const out = [];
  for (const [docId, docRoot] of wsIndex.roots) {
    if (docId === ownDocId) continue;                                  // same-doc is collectUnlinkedRefs' job
    const docName = (wsIndex.nameByDocId && wsIndex.nameByDocId.get(docId)) || null;
    for (const { node: n, text } of wsUnlinkedTexts(docRoot, wsIndex.gen))
      if (!already.has(docId + '#' + n.id) && re.test(text))
        out.push({ docId, docName, nodeId: n.id, title: displayText(n, { varMap: {}, homeDocId: docId }) || '(untitled)' });   // #1528: its links belong to ITS doc, like its vars
  }
  out.sort((a, b) => (a.docName || '').localeCompare(b.docName || '') || a.title.localeCompare(b.title));
  return out;
}

// Pure: replace the first outside-token occurrence of title in text with [[#targetId|]].
// Returns the new text, or null if no outside-token occurrence was found.
function linkifyMention(text, title, targetId) {
  const esc = (title || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!esc) return null;
  const re = new RegExp(`(?<![a-zA-Z0-9])${esc}(?![a-zA-Z0-9])`, 'i');
  const spans = [];
  let t;
  const tok = /\[\[[^\]]*\]\]/g;
  while ((t = tok.exec(text))) spans.push([t.index, t.index + t[0].length]);
  let from = 0;
  while (from <= text.length) {
    const m = re.exec(text.slice(from));
    if (!m) return null;
    const i = from + m.index, e = i + m[0].length;
    if (!spans.some(([a, b]) => i < b && e > a)) {
      // #805: PRESERVE the mention as the label — one-click Link must never rewrite what
      // the user wrote (an empty label would render a transclusion in its place).
      return text.slice(0, i) + `[[#${targetId}|${text.slice(i, e)}]]` + text.slice(e);
    }
    from = i + 1;
  }
  return null;
}

function grammarKey() { return 'g' + Math.random().toString(36).slice(2, 9); }

// Build a fresh grammar record from a definition; null if malformed.
// `deps` is the roll-time input snapshot (#827 item 5, see recordVarReads) —
// stored only when the expansion actually read a variable, so var-free records
// stay lean.
function makeGrammarRoll(def, originInput) {
  const parsed = parseRules(def);
  if (!parsed) return null;
  const origin = (originInput && originInput.trim().toLowerCase()) || parsed.order[0];
  if (!parsed.rules[origin]) return null;
  const deps = Object.create(null);
  const result = runGrammar(def, origin, null, null, deps);
  if (result === null) return null;
  const rec = { key: grammarKey(), def, origin, result };
  if (Object.keys(deps).length) rec.deps = deps;
  return rec;
}

// Build a fresh stateful-sequence record (a grammar record carrying mode/items +
// state), already advanced once so it shows its first emission. anon:true keeps
// it out of the document-wide rule namespace (it's a standalone pill, not a
// callable). null if the mode is unknown or there are no items.
function makeSeqGen(mode, items, key, count) {
  mode = (mode || '').toLowerCase();
  if (!SEQ_MODES.includes(mode) || !items || !items.length) return null;
  const rec = { key: key || grammarKey(), mode, items: items.slice(), anon: true };
  if (count > 1) rec.count = count;   // #542: shuffle deal size; absent = 1; rides _grammar
  if (mode === 'shuffle') rec.bag = []; else rec.pos = 0;
  rec.result = advanceSeq(rec);
  return rec;
}

// ─── repeat (Nx) ─────────────────────────────────────────────────────────────
// {Nx: template} — emit `template` N times, re-expanded each time, joined by
// spaces (e.g. {3x: {beast}} → "ogre wyrm ogre"). N is a literal integer 1–99
// OR (#545) a DICE
// expression ({2d4x: goblin}): the count is rolled FRESH per expansion (each
// re-roll deals a new N), clamped to [0, 99] (a negative-modifier roll like
// 1d4-2 can honestly land on "none"). The dice head must parse with no document
// variables — a var-modified count ({(n)x:}) stays literal, keeping the sniffer
// pure. Detection is syntactic: a digit-led head + x/X + a top-level colon.
// Disjoint from condParts (no comparison), seqParts (not a deck mode keyword),
// and modParts (Nx isn't a bare identifier + dot suffix). Recorded P5 decision
// (ux-discipline §2): a new sub-form inside the existing {…} authoring language.
function repeatParts(body) {
  const m = (body || '').match(/^\s*(\d[^:]*?)\s*[xX]\s*:([\s\S]*)$/);
  if (!m) return null;
  const head = m[1].trim();
  if (/^\d+$/.test(head)) {
    const n = parseInt(head, 10);
    if (n < 1 || n > 99) return null;
    return { n, template: m[2].trim() };
  }
  if (diceShaped(head) && parseDice(head)) {
    return { dice: head, template: m[2].trim() };
  }
  return null;
}

// A stateful-sequence pill (deck / cycle / once / stopping). Reuses the grammar
// pill chrome: a deck icon, a `.gr-edit` pencil (→ editGrammar → openDeckDialog,
// which resets pos/bag — the reset door a spent deck's title points at, UXP-150),
// and body-click ADVANCES the sequence rather than re-rolling (wired in
// rerollGrammar via the `mode` field).
// User-facing umbrella term is "Deck" with the mode as the qualifier — kept
// distinct from the reserved word "sequence" (the to-do state-set feature).
function renderSeqGenPill(key, g) {
  // An exhausted `once` has nothing left to emit (empty result). Show a muted "—" end marker so
  // the pill reads as intentionally finished, not blank/broken (P4); items are never empty
  // (seqParts filters them), so an empty result IS the end.
  const ended = g.result === '';
  const shown = ended ? '—' : g.result;
  const ariaVal = ended ? '(spent)' : g.result;
  // UXP-138: a spent deck does not invite a click (the click is a dead event, guarded in
  // rerollGrammar). UXP-150: its title/aria point at the reset door (the .gr-edit pencil), so the
  // terminal state teaches recovery the way the delete/cut toasts teach undo.
  // UXP-184: a shuffle deck whose bag emptied after this draw will RESHUFFLE on the next click — a
  // glanceable "last card" whisper (.gr-seq-last), since the pill otherwise shows only the last card
  // with no cards-remaining cue. Guard the lazy bag: undefined = a pristine deck (never drawn), so
  // only a real Array of length 0 after a non-empty draw is the recycle boundary.
  const willRecycle = g.mode === 'shuffle' && Array.isArray(g.bag) && g.bag.length === 0 && g.result !== '';
  // #542: a counted shuffle deals several cards per click — say so ("deal 3"), and label
  // the mode the way its source reads (shuffle 3), so pill, unfold, and dialog agree (P1).
  const deal = g.count > 1 ? g.count : 1;
  const modeLabel = g.mode + (deal > 1 ? ' ' + deal : '');
  const verb = ended ? '' : (g.mode === 'shuffle' ? (deal > 1 ? `deal ${deal}` : 'draw the next') : 'advance');
  // A deck deals TEMPLATES, so the card it drew can carry an unresolved reference exactly as a
  // rule's result can (`{shuffle: {adjective} | {noun}}` dealt above those rules). Same words.
  const seqNote = ended ? '' : unresolvedNote(g.result, collectRules(), collectVars(), 'draw again');
  const shortNote = ended ? null : deckShortNote(g, collectRules(), collectVars());   // G6: dealt fewer than asked, say so
  const cta = ended ? 'Spent. Edit to reset'
    : shortNote ? shortNote + ' Click to ' + verb
    : seqNote ? seqNote
    : willRecycle ? 'Last card. Click to reshuffle and draw'
    : ('Click to ' + verb);
  // #827 item 6: a shuffle deck's position is invisible beyond the last-card whisper —
  // say how many cards remain in the bag in the title/aria (the glanceable count). Only
  // for a mid-round deck: a pristine bag is undefined (lazy), and the empty-bag boundary
  // is already voiced by the "Last card" cta. Display-layer only; draw state untouched.
  const left = g.mode === 'shuffle' && Array.isArray(g.bag) && g.bag.length > 0 && !ended
    ? `${g.bag.length} of ${deckSize(g, collectRules(), collectVars()).n} cards left. ` : '';
  return `<span class="gr-roll gr-seq${ended ? ' gr-seq-end' : ''}${willRecycle ? ' gr-seq-last' : ''}${seqNote ? ' gr-stale' : ''}" data-key="${escQ(key)}" data-seq="${escQ(g.mode)}" contenteditable="false" tabindex="-1" title="Deck (${escQ(modeLabel)}). ${escQ(left + cta)}"`
    + ` aria-label="Deck (${escQ(modeLabel)}): ${escQ(ariaVal)}${willRecycle ? ' (last card)' : ''}. ${escQ(left + cta)}">`
    + `<span class="gr-ico"><i class="fa-solid fa-clone"></i></span>`
    + `<span class="gr-result">${escHtml(shown)}</span>`
    + `<span class="gr-edit" role="button" tabindex="-1" aria-label="Edit deck" title="Edit deck"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

// UXP-145: is this grammar a pure Yes/No oracle? A CONTENT-SNIFF, not a stored flag — every
// alternative of its origin rule must lead with yes/no, so a typed `{Yes 3 | No 1}` shorthand and an imported oracle
// tint identically to a dialog-made one (P1/P5: same content, same render). Sniff, not classify:
// a grammar whose *result* happens to start "Yes" but whose alts aren't all yes/no is NOT tinted.
function isYesNoOracle(g) {
  if (!g || g.mode) return false;
  const parsed = parseRules(g.def);
  const origin = g.origin || parsed?.order?.[0];
  const alts = parsed?.rules?.[origin];
  if (!alts || !alts.length) return false;
  if (alts.every(a => /^(yes|no)\b/i.test(a.template || ''))) return true;
  // G2: a state-read oracle's rule is its own source, {oracle: chaos_odds}; it answers Yes/No all the same.
  const t = alts.length === 1 ? (alts[0].template || '').trim() : '';
  return t[0] === '{' && matchBrace(t, 0) === t.length - 1 && !!oracleParts(t.slice(1, -1))?.dynamic;
}

function renderGrammarPill(key, g) {
  if (!g) return `<span class="gr-roll gr-bad" data-key="${escQ(key)}" aria-label="Grammar (missing data)"><span class="gr-ico"><i class="fa-solid fa-shuffle" aria-hidden="true"></i></span> ?</span>`;
  if (g.mode) return renderSeqGenPill(key, g);   // a stateful sequence rides on the grammar record
  // a non-anon record's origin is a user-declared, doc-wide callable name —
  // show it (the named-table affordance: tells you what {name} calls).
  // #827 item 15: the dialog placeholder's default start rule is literally named
  // "origin", so that one is NOT a chosen name — captioning it ("origin | result")
  // reads as noise. Hide the caption for it (and for anon records); a real name
  // (loot, monster) keeps teaching what {name} calls.
  const name = !g.anon && g.origin && g.origin.toLowerCase() !== 'origin' ? g.origin : '';
  const nameTag = name ? `<span class="gr-name" title="Callable as {${escQ(name)}}">${escHtml(name)}</span>` : '';
  // UXP-140/145: an oracle answer gets a whisper of valence — a leading-Yes tints the result plate
  // faintly positive, a leading-No muted. The INK stays full-contrast --fg (the verdict is
  // load-bearing); only the plate tints. A No is not an error, so it uses --muted, never --warn.
  // Gated on a CONTENT-SNIFF of the alternatives (isYesNoOracle), not a stored flag, so typed and
  // imported oracles tint like dialog-made ones. Non-oracle grammar is untouched.
  // UXP-175: tint only the PLAIN Yes/No arms — a result with a comma ("Yes, but" = a complication,
  // "No, but" = a hopeful negative) is a swing-oracle twist whose direction the leading word gets
  // wrong, so leave it neutral rather than mislead. Plain arms never carry a comma, so nothing is lost.
  const valence = isYesNoOracle(g) && !g.result.includes(',')
    ? (/^yes\b/i.test(g.result) ? ' gr-yes' : /^no\b/i.test(g.result) ? ' gr-no' : '') : '';
  // #827 item 5: the "inputs changed" whisper. Compare the roll-time input snapshot
  // (g.deps, written by makeGrammarRoll/rerollGrammar) against the live map a re-roll
  // would use — collectVars() IS the _varsVer-keyed doc cache, so this is an O(deps)
  // read per pill, no new cache. Stale → a small --info dot (.gr-stale, CSS below the
  // pill rules) plus the title/aria suffix, so AT hears what sighted users see (P3).
  // The frozen result itself is untouched — display-layer only.
  const stale = depsChanged(g.deps, collectVars());
  // resolveBrace returns a `{…?}` marker when a roll/cond/mod resolves to nothing (its P4 "visible
  // empty" convention). Shown raw it reads as cryptic jargon to a beginner ({roll: #idea?}); when the
  // WHOLE result is that marker, show a muted human placeholder + an explanatory tip instead. Display
  // only: g.result and the unfold-to-source path are untouched, so a re-roll once points exist works.
  const emptyMark = /^\{[^{}]*\?\}$/.test(g.result);
  // UXP-232: "Nothing matched yet" is itself a confidently wrong answer when the query could not be
  // READ. A {roll:} rides an anonymous grammar, so its query lives in g.def — ask the same
  // searchTermProblems the search box and the query pill ask, and let the reason replace the cta.
  // No `typing` flag: a pill is committed text with no half-typed state.
  // #899: the modifier is optional here too, or a `{roll folder: …}` whose filter cannot be READ
  // would silently lose its reason and fall back to the confidently wrong "Nothing matched yet".
  let badFilter = '';
  if (emptyMark) {
    const rm = /\{\s*roll(?:\s+\d{1,2})?(?:\s+folder)?\s*:([^{}]*)\}/i.exec(g.def || '');
    if (rm) {
      const probs = searchTermProblems(parseSearchQuery(rm[1].trim()), { states: [...knownStates()] });
      if (probs.length) badFilter = probs[0].message;
    }
  }
  // #1361: a conditional's empty marker is not a roll's. Sniff the def the same way the roll arm
  // above does, and answer in the conditional's own terms, naming the term that failed. The reason
  // comes from mathReasonPhrase, so an unresolvable name is explained the same way here as in the
  // #ERR pill and the /check dialog (P1: one explanation, one place).
  let condEmpty = null;
  if (emptyMark && !badFilter) {
    const cm = /^origin:\s*\{([\s\S]*)\}\s*$/.exec((g.def || '').trim());
    const cp = cm && condParts(cm[1]);
    if (cp) condEmpty = condEmptyMessage(cp.cond, collectVars());
  }
  // #899 (P4): a folder roll drawn with no folder connected quietly becomes a document roll — the
  // reading set is a folder of one. Say so, the way the query pill does (query-folder-off): sniff
  // the SOURCE (the isYesNoOracle content-sniff pattern, so typed and dialog-made rolls read alike)
  // and name both the scope and its staleness in the tip and the aria-label together (P3).
  const rollSrcM = /\{\s*(roll(?:\s+\d{1,2})?(?:\s+folder)?\s*:[^{}]*)\}/i.exec(g.def || '');
  const folderRoll = !!(rollSrcM && rollParts(rollSrcM[1])?.folder);
  const folderLive = folderRoll && !!workspaceIndex?.roots;
  const scopeTip = !folderRoll ? '' : folderLive
    ? ' Rolls across the whole folder; other documents count as saved.'
    : ' Folder roll: no folder is connected, so this rolled on the current document only.';
  // A result that is only PARTLY unresolved: the empty branch above cannot see it (it tests the
  // whole result), so without this the pill shows `The {adjective?} {noun?}` under "Click to
  // re-generate" — chrome that says nothing is wrong. Display layer only, like #1361.
  // G2: a state-read oracle whose odds stopped reading (the variable became text, or left 0 to 100)
  // left a `{oracle: …?}` marker. Say why in oracleOdds' words, not as an empty roll.
  let oracleErr = '';
  if (/\?\}$/.test(g.result || '')) {
    const om = /^origin:\s*\{(oracle\s*:[\s\S]*)\}\s*$/i.exec((g.def || '').trim());
    const op = om && oracleParts(om[1]);
    if (op?.dynamic) oracleErr = oracleOdds(op.expr, collectVars()).error || 'The odds read as a number now.';
  }
  const unresNote = (!emptyMark && !condEmpty && !oracleErr) ? unresolvedNote(g.result, collectRules(), collectVars(), 're-generate') : '';
  const cta = (badFilter ? badFilter + ' Click to edit'
            : oracleErr ? oracleErr + ' Click to ask again'
            : condEmpty ? condEmpty.cta
            : emptyMark ? 'Nothing matched yet. Click to try again, or add points that fit'
            : unresNote ? unresNote
            : stale ? 'Inputs changed. Click to re-generate' : 'Click to re-generate') + scopeTip;
  const shownResult = oracleErr ? 'no answer' : condEmpty ? condEmpty.shown : emptyMark ? 'no match yet' : g.result;
  const scopeCls = folderRoll ? (folderLive ? ' gr-folder' : ' gr-folder-off') : '';
  // #1361: escQ the cta at BOTH attribute sites: the conditional reason interpolates the test text
  // (`mood == "angry"`) and the roll's badFilter interpolates user query text.
  // #1499: an oracle says so, as every other generator keeps its identity in the label -- "Deck
  // (cycle)", "Markov chain", "Sequence Flow", "Estimate", "Contest". oracleBandLive verifies the stored band against the odds the
  // record still carries, so an oracle whose odds were edited afterwards goes back to reading as
  // the plain grammar it now is, rather than naming a band it no longer rolls.
  const oracleBand = oracleBandLive(g);
  const editLbl = oracleEditBody(g) != null ? 'Edit oracle' : 'Edit grammar';
  const kindLabel = oracleBand ? `Oracle (${escQ(oracleBand)})` : `Grammar${name ? ' ' + escQ(name) : ''}`;
  return `<span class="gr-roll${stale || unresNote ? ' gr-stale' : ''}${scopeCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${name ? `{${escQ(name)}}. ${escQ(cta)}` : (oracleBand ? `Oracle (${escQ(oracleBand)}). ${escQ(cta)}` : escQ(cta))}"`
    + ` aria-label="${kindLabel}: ${escQ(shownResult)}. ${escQ(cta)}">`
    + `<span class="gr-ico"><i class="fa-solid fa-shuffle"></i></span>`
    + nameTag
    + `<span class="gr-result${valence}${emptyMark || oracleErr ? ' gr-empty' : ''}">${escHtml(shownResult)}</span>`
    + `<span class="gr-edit" role="button" tabindex="-1" aria-label="${editLbl}" title="${editLbl}"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

const GRAMMAR_CHIPS = [
  { label:'rule:',  insert: el => insertAtCaret(el, 'name: ') },
  { label:'| alt',  insert: ' | ' },
  { label:'{ref}',  insert: el => insertAndSelect(el, '{', 'rule', '}') },
  { label:'{dice}', insert: el => insertAndSelect(el, '{', '2d6', '}') },
  { label:'{= }',   insert: el => insertAndSelect(el, '{= ', 'expr', '}') },
  { label:'{cond}', insert: el => insertAndSelect(el, '{', 'x > 0', ': yes | no}') },
  { label:'{.cap}', insert: el => insertAndSelect(el, '{', 'name', '.cap}') },
  { label:'{Nx}',   insert: el => insertAndSelect(el, '{', '3x', ': {rule}}') },
];

// G3: one printed row, `01-15 Goblins`: a roll or a range (hyphen or en dash), a separator, the result
const RANGE_ROW_RE = /^(\d{1,3})(?:\s*[-\u2013]\s*(\d{1,3}))?(?:\s*[:.)]\s*|\s+)(\S.*)$/;
// G3 (#1736): a printed range table, as pasted from a book, read into the one-rule grammar the
// Roll table dialog already builds. An optional title line names it, then one row per line:
// `01-15 Goblins`, `16-30: Wolves`, `7 Dragon` (hyphen or en dash; `00` is 100); a line with no
// range continues the row above (a wrapped cell). The die is the highest number (d6, d8, d10, d12,
// d20, d100), or d66 when every bound is a d66 roll, or a sum (2d6, 3d6) when the lowest is N and
// the highest N times a die. Each row's weight is the count of rolls (or dice landings) it covers,
// so the odds are the book's. Returns null when the text is not range-shaped (the dialog
// then reads it as rules, as before), { error } naming the bad line, or { name, die, def }. Pure.
function rangeTableParts(text) {
  const lines = String(text || '').split('\n').map((t, i) => ({ t: t.trim(), n: i + 1 })).filter(l => l.t);
  let title = '';
  if (lines.length && !RANGE_ROW_RE.test(lines[0].t)) {
    if (lines[0].t.includes('|')) return null;
    title = lines.shift().t;
  }
  const name = title.replace(/\([^)]*\)/g, '').replace(/:\s*$/, '').toLowerCase().replace(/\W+/g, '_').replace(/^_+|_+$/g, '');
  const rule = /^[a-z_]/.test(name) ? name : 'table';
  // #1775: a title then one entry per line, no ranges (a class list): equal odds, a die per entry.
  // Not when a line is a rule (`name: a | b`), so typed grammar still reads as grammar.
  const ruleLine = t => /^[A-Za-z_][\w.-]*\s*:/.test(t) || t.includes('|');
  if (title && !ruleLine(title) && lines.length > 1 && lines.every(l => !RANGE_ROW_RE.test(l.t) && !ruleLine(l.t))) {
    return { name: rule, die: 'd' + lines.length, def: `${rule}: ` + lines.map(l => l.t).join(' | ') };
  }
  if (!lines.length || !RANGE_ROW_RE.test(lines[0].t)) return null;
  const q = l => `line ${l.n} (“${l.t}”)`;
  const num = s => s === '00' ? 100 : parseInt(s, 10);
  const rows = [];
  for (const l of lines) {
    const m = RANGE_ROW_RE.exec(l.t);
    if (!m) { rows[rows.length - 1].text += ' ' + l.t; continue; }   // a wrapped cell
    const lo = num(m[1]), hi = m[2] == null ? lo : num(m[2]);
    if (hi < lo) return { error: `The range on ${q(l)} runs backwards. Write the smaller number first: ${hi}-${lo}.` };
    rows.push({ lo, hi, text: m[3].trim(), l });
  }
  const bad = rows.find(r => splitTopLevel(r.text, '|').length > 1);
  if (bad) return { error: `A | separates results, so ${q(bad.l)} would split into two. Write it another way, for example with a slash.` };
  const max = Math.max(...rows.map(r => r.hi)), min = Math.min(...rows.map(r => r.lo));
  const d66 = max === 66 && rows.every(r => [r.lo, r.hi].every(v => /^[1-6][1-6]$/.test(String(v))));
  // #1774: a sum of N dice runs N to N*sides (2d6 is 2 to 12), so the lowest bound names N
  const sides = !d66 && min >= 2 && min <= 10 && max % min === 0 && [4, 6, 8, 10, 12, 20].includes(max / min) ? max / min : 0;
  const ways = sides ? diceSumWays(min, sides) : null;
  if (!d66 && !sides && ![6, 8, 10, 12, 20, 100].includes(max)) {
    return { error: `The ranges end at ${max}, on ${q(rows.find(r => r.hi === max).l)}, and no die stops there: a table runs to 6, 8, 10, 12, 20, 66 or 100, or from 2 to 12 on 2d6 and 3 to 18 on 3d6.` };
  }
  // d66 rolls count in base 6 (11..16, 21..26, ..., 66), so 15-22 covers 15, 16, 21 and 22
  const ord = v => d66 ? (Math.floor(v / 10) - 1) * 6 + (v % 10) : v;
  const roll = o => d66 ? `${Math.floor((o - 1) / 6) + 1}${(o - 1) % 6 + 1}` : String(o);
  const span = (a, b) => a === b ? roll(a) : `${roll(a)} to ${roll(b)}`;
  const sorted = rows.slice().sort((a, b) => ord(a.lo) - ord(b.lo));
  const first = ord(sorted[0].lo);
  if (first !== (sides ? min : 1)) return { error: `The table starts at ${sorted[0].lo} on ${q(sorted[0].l)}, ` + (first < 1 ? 'but dice roll from 1.' : `so ${span(1, first - 1)} has no result.`) };
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i], end = ord(a.hi), start = ord(b.lo);
    if (start > end + 1) return { error: `Nothing covers ${span(end + 1, start - 1)}: ${q(a.l)} ends at ${a.hi} and ${q(b.l)} starts at ${b.lo}.` };
    if (start <= end) return { error: `${q(b.l)} overlaps ${q(a.l)}: both cover ${span(start, Math.min(end, ord(b.hi)))}.`.replace(/^l/, 'L') };
  }
  const weight = r => ways ? ways.slice(r.lo, r.hi + 1).reduce((a, b) => a + b, 0) : ord(r.hi) - ord(r.lo) + 1;
  return { name: rule, die: d66 ? 'd66' : sides ? `${min}d${sides}` : 'd' + max,
           def: `${rule}: ` + rows.map(r => `${r.text} ${weight(r)}`).join(' | ') };
}
// #1775: what the Roll table door reads, said when a paste is none of them
const TABLE_SHAPE_HINT = 'Not a table yet. Write name: a | b | c, or a title line, then one entry per line (a range first, like 01-15 Goblins, sets the odds).';
// #1774: ways[t] is how many of the sides^n landings of n dice sum to t (2d6: ways[7] is 6). Pure.
function diceSumWays(n, sides) {
  let ways = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(ways.length + sides).fill(0);
    ways.forEach((w, t) => { for (let f = 1; f <= sides; f++) next[t + f] += w; });
    ways = next;
  }
  return ways;
}

// `tableFlavor` is the "Roll table" door: same dialog, same grammar record —
// only the teaching copy changes (a roll table IS a one-rule grammar; the menu
// teaches the syntax rather than minting a second one).
function openGrammarDialog({ title, submitLabel, def = '', origin = '', existing = null, tableFlavor = false, onResult }) {
  // G3: the Roll table door also reads a printed range table into the same one-rule grammar
  const build = v => {
    const rt = tableFlavor ? rangeTableParts(v.def) : null;
    return rt ? (rt.error ? null : makeGrammarRoll(rt.def)) : makeGrammarRoll(v.def, v.origin);
  };
  openInsertDialog({
    icon: tableFlavor ? { fa:'fa-solid fa-table-list', fb:'🎯' } : { fa:'fa-solid fa-shuffle', fb:'❖' },
    title,
    guideId: 'grammar',   // #466
    submitLabel: submitLabel || 'Generate',
    fields: [
      { key:'def', label:'Rules (one per line: name: a | b | c)', type:'textarea', rows:6, value:def, chips: GRAMMAR_CHIPS,
        placeholder: tableFlavor
          ? 'loot: sword | shield 2 | {2d6} gold'
          : 'origin: A wild {monster} appears! (HP {2d6})\nmonster: goblin | orc 2 | dragon',
        hint: tableFlavor
          ? 'A table is one rule: name: entry | entry | entry. A number after an entry weights it. Entries may use {2d6}, {= expr}, {rule}; the name is callable anywhere as {name}. Or paste a printed table, its title on the first line and one row per line (01-15 Goblins): the die and the odds come from the ranges. With no ranges, each line is one equal entry.'
          : 'One named rule per line. {rule} calls a rule · | picks an alternative (a trailing number weights it: sword | shield 2) · {2d6} dice · {= expr} math · {name.cap} text modifier. See the concept guide for conditionals, repeats and item fields.',
        preview: v => {
          const rt = tableFlavor ? rangeTableParts(v) : null;   // G3: a pasted printed table
          if (rt?.error) return `<span class="io-preview-bad">${escHtml(rt.error)}</span>`;
          const r = runGrammar(rt ? rt.def : v, rt ? undefined : origin || undefined);
          if (r === null) return `<span class="io-preview-bad">${tableFlavor ? TABLE_SHAPE_HINT : 'Invalid grammar'}</span>`;   // #1775: name this door's shapes
          return (rt ? `<span class="io-preview-note">A ${rt.die} table named ${escHtml(rt.name)}: </span>` : '') + `<span class="gr-preview-result">${escHtml(r)}</span>`;
        } },
      { key:'origin', label:'Start rule (optional)', placeholder:'defaults to the first rule', value:origin,
        hint:'Which rule to expand. Leave blank to use the first one declared.' },
    ],
    validate: v => !!build(v),
    onSubmit: v => {
      const roll = build(v);
      if (!roll) return;
      if (existing) roll.key = existing;
      onResult(roll);
    },
  });
}

const SEQ_CHIPS = [
  { label:'| item', insert: ' | ' },
  { label:'{dice}', insert: el => insertAndSelect(el, '{', '2d6', '}') },
  { label:'{ref}',  insert: el => insertAndSelect(el, '{', 'rule', '}') },
];

// Front door for the deck/cycle pill (the @ "Deck" door). One field: the
// `mode: a | b | c` body. A deck/cycle pill is a grammar record with state, so
// onResult hands back a makeSeqGen record the caller pushes to node.grammar.
// NB this is `openDeckDialog`, NOT `openSeqDialog` — the latter name belongs to
// the *state-set* sequence dialog (declared later). A duplicate name would
// silently shadow one (function declarations hoist, last wins), so keep the two
// dialog names distinct.
function openDeckDialog({ title, submitLabel, body = 'shuffle: a | b | c', onResult }) {
  openInsertDialog({
    icon: { fa:'fa-solid fa-clone', fb:'🃏' },
    title,
    submitLabel: submitLabel || 'Insert',
    fields: [
      { key:'body', label:'Mode and items (mode: a | b | c)', type:'textarea', rows:3, value:body, chips: SEQ_CHIPS,
        placeholder:'shuffle: ace | king | queen | jack',
        hint:'Start with a mode: shuffle (a deck: draws without replacement, reshuffles when empty) · cycle (loops in order) · once (each once, then nothing) · stopping (advances, then stays on the last). A number after shuffle deals that many per click (shuffle 3: …). Then add items separated by |. Items may roll dice / call rules. Click the pill to advance.',
        preview: v => {
          const sp = seqParts(v);
          if (!sp) return `<span class="io-preview-bad">Start with shuffle / cycle / once / stopping, then items</span>`;
          const probe = makeSeqGen(sp.mode, sp.items, undefined, sp.count);
          return probe ? `<span class="gr-preview-result">${escHtml(probe.result || '(empty)')}</span>` : `<span class="io-preview-bad">Invalid</span>`;
        } },
    ],
    validate: v => !!seqParts(v.body),
    onSubmit: v => {
      const sp = seqParts(v.body);
      const rec = sp && makeSeqGen(sp.mode, sp.items, undefined, sp.count);
      if (rec) onResult(rec);
    },
  });
}

// ─── yes/no oracle (a friendly door over weighted alternation + A5) ──────────
// The most-reused solo-gen primitive: ask a question, get Yes/No at tunable odds.
// It is just a weighted-alternation grammar (`Yes N | No M`) behind a likelihood
// picker — no new syntax, no new pill (an anonymous grammar that re-rolls on click
// and unfolds to `{Yes N | No M}`). The bands are ORIGINAL/neutral ratios (the IP
// fence: never copy a published oracle's tables). Because the odds field is just
// the weighted-alt body, a weight can be an A5 `{= expr}` for state-modulated odds.
const ORACLE_BANDS = [
  { label: 'Certain',    body: 'Yes 19 | No 1' },
  { label: 'Likely',     body: 'Yes 3 | No 1'  },
  { label: 'Even',       body: 'Yes 1 | No 1'  },
  { label: 'Unlikely',   body: 'Yes 1 | No 3'  },
  { label: 'Impossible', body: 'Yes 1 | No 19' },
];
// UXP-111/124: the "with complication" (swing) oracle. A six-way answer so the most common solo
// ask — yes/no plus a twist (Yes-and, No-but) — is produced by the pill, not hand-typed. Each
// side's three arms (plain / and / but) are FRACTIONS of that side's band weight (plain ~70%,
// each twist ~15%, min 1), so the Yes:No family split tracks the plain oracle at every band —
// "Certain + swing" stays overwhelmingly Yes-family, not a diluted ~87% (UXP-124).
// **These ratios are ORIGINAL and user-tunable** (the odds
// field stays editable): they are not lifted from any published solo-RPG oracle table.
function oracleSwingSide(w) {
  // Scale the band weight up first so the ~70/15/15 split survives integer rounding at small
  // bands (a Likely 3 would otherwise collapse to 1|1|1 and lose its lean). twist = 15% each,
  // plain = the rest, both floored at 1 so a side always keeps a nonzero twist AND a plain arm.
  const W = w * 4;
  const twist = Math.max(1, Math.round(W * 0.15));   // "and"/"but" each
  const plain = Math.max(1, W - 2 * twist);          // the rest, so the side totals ~W ∝ w
  return { plain, twist };
}
function oracleSwingBody(yesW, noW) {
  const y = oracleSwingSide(yesW), n = oracleSwingSide(noW);
  return `Yes, and ${y.twist} | Yes ${y.plain} | Yes, but ${y.twist} | No, but ${n.twist} | No ${n.plain} | No, and ${n.twist}`;
}
const ORACLE_SWING_BANDS = ORACLE_BANDS.map(b => {
  const m = b.body.match(/Yes (\d+) \| No (\d+)/);
  const yesW = m ? +m[1] : 1, noW = m ? +m[2] : 1;
  return { label: b.label, body: oracleSwingBody(yesW, noW) };
});
const ORACLE_CHIPS = ORACLE_BANDS.map(b => ({ label: b.label, insert: el => { el.value = b.body; } }));
const ORACLE_SWING_CHIPS = ORACLE_SWING_BANDS.map(b => ({ label: b.label, insert: el => { el.value = b.body; } }));

// #1499: the {oracle: ARG} that produces a given odds BODY, or null. EXACT match only, and every
// non-table answer is PROVED by regenerating it, so a hand-edited body returns null rather than a
// plausible-but-wrong band. It exists for the DIALOG door, whose field is odds rather than a band:
// a chip sets a band's body and we can name it, while a body the user then tuned by hand is not a
// band any more and must record nothing.
// It is NOT used to rebuild the shorthand from odds alone: it cannot tell an authored
// `{oracle: likely}` from an authored `{Yes 3 | No 1}`, and rewriting the second into the first
// would silently rewrite what the user typed.
function oracleBandOf(body) {
  const t = String(body || '').trim();
  if (!t) return null;
  for (const b of ORACLE_BANDS) if (b.body === t) return b.label.toLowerCase();
  for (const b of ORACLE_SWING_BANDS) if (b.body === t) return b.label.toLowerCase() + ' + swing';
  const plain = /^Yes (\d+) \| No (\d+)$/.exec(t);
  if (plain && +plain[1] + +plain[2] === 100) {
    const n = +plain[1];
    return oracleParts(`oracle: ${n}`)?.body === t ? String(n) : null;
  }
  // Recover the band weight from the swing arms (W = plain + 2*twist, w = W/4) and prove it by
  // regenerating. BOTH sides are tried, because oracleSwingSide floors twist and plain at 1: at
  // weight 0 that side reads 1|1|1 and no longer encodes its weight, so `{oracle: 0 + swing}` is
  // only recoverable from its No arms (and 100 only from its Yes arms). Measured: deriving from
  // the Yes side alone loses exactly one of the 212 arguments.
  const sw = /^Yes, and (\d+) \| Yes (\d+) \| Yes, but \d+ \| No, but (\d+) \| No (\d+) \| No, and \d+$/.exec(t);
  if (sw) {
    const fromYes = Math.round((+sw[2] + 2 * +sw[1]) / 4);
    const fromNo = 100 - Math.round((+sw[4] + 2 * +sw[3]) / 4);
    for (const n of new Set([fromYes, fromNo])) {
      if (n >= 0 && n <= 100 && oracleParts(`oracle: ${n} + swing`)?.body === t) return String(n) + ' + swing';
    }
  }
  return null;
}

// #1499: the band a stored oracle record STILL answers to, or null. `rec.oracle` is the argument the
// author used; it stays true only while the odds are what that argument produces, so it is verified
// on every read instead of trusted. Edit the odds in Edit grammar and the pill goes back to reading
// as plain odds -- a label that quietly lies about what the pill now rolls is worse than no label.
function oracleBandLive(rec) {
  const arg = rec && typeof rec.oracle === 'string' ? rec.oracle.trim() : '';
  if (!arg) return null;
  const p = oracleParts('oracle: ' + arg);
  if (!p) return null;
  const m = /^[a-z_][\w]*\s*:\s*(.+)$/i.exec(String(rec.def || '').trim());
  return m && m[1].trim() === (p.dynamic ? `{oracle: ${arg}}` : p.body) ? arg : null;   // G2: a state-read oracle stores its source
}

// #1935: the odds an oracle record reopens with in the oracle dialog, or null when it belongs in Edit
// grammar (a named rule, a state-read oracle, any rule that is not all Yes/No). Pure.
function oracleEditBody(g) {
  if (!g?.anon || !isYesNoOracle(g)) return null;
  const m = /^origin\s*:\s*(.+)$/.exec(String(g.def || '').trim());
  return m && splitTopLevel(m[1], '|').length >= 2 ? m[1].trim() : null;
}

// oracleParts(body) — sniff the oracle's typed twin: {oracle: likely} / {oracle: likely + swing}
// (#543). A reserved `oracle` keyword (like query:/roll:/markov:), then a band NAME matched
// case-insensitively against ORACLE_BANDS — the names are the whole value of the door (nobody
// remembers that Likely is 3:1), so the tail is a label lookup, never free-form odds (that's what
// the plain {Yes N | No M} alternation is for). `+ swing` swaps in the six-way swing body at the
// same likelihood, mirroring the dialog's chip rows. Returns { label, body, swing } or null
// (unknown band → null; classifyBraceBody styles the attempt as invalid, and the text stays
// literal on exit — the dateDeclParts model). Pure, Node-testable.
//
// G2 (#1736): the odds can also come from the session's state, a VARIABLE NAME ({oracle: chaos_odds})
// or a math expression ({oracle: {= 50 + chaos*5}}). A band word wins over a variable of the same
// name. Those return { label, expr, swing, dynamic: true, body: null }: the odds are not known until
// ask time, so oracleOdds reads them against the variables then, on every ask.
function oracleParts(body) {
  const m = /^oracle\s*:\s*(\d{1,3}|[a-z_]\w*|\{=\s*([^{}\s][^{}]*?)\s*\})\s*(\+\s*swing)?\s*$/i.exec((body || '').trim());
  if (!m) return null;
  const swing = !!m[3];
  if (/^\d+$/.test(m[1])) {
    const num = parseInt(m[1], 10);
    return num <= 100 ? { label: String(num), body: oracleOddsBody(num, swing), swing } : null;
  }
  const bands = swing ? ORACLE_SWING_BANDS : ORACLE_BANDS;
  const band = bands.find(b => b.label.toLowerCase() === m[1].toLowerCase());
  if (band) return { label: band.label, body: band.body, swing };
  return { label: m[1], expr: m[2] != null ? m[2] : m[1], swing, dynamic: true, body: null };
}
function oracleOddsBody(pct, swing) {
  return swing ? oracleSwingBody(pct, 100 - pct) : `Yes ${pct} | No ${100 - pct}`;
}

// G2 (#1736): a state-read oracle's odds, NOW. `expr` is oracleParts' .expr (a variable name or the
// inside of a {= }). Returns { pct } (rounded to a whole percent, the oracle's own grain) or
// { error } with a message that teaches the fix (P4). An undefined bare name is most often a
// misspelt band, so that message lists the bands first. Pure: vars are explicit.
function oracleOdds(expr, vars) {
  const e = String(expr || '').trim(), vs = vars || {};
  if (/^[a-z_]\w*$/i.test(e) && !Object.prototype.hasOwnProperty.call(vs, e.toLowerCase())) {
    return { error: `An oracle takes an odds word (certain, likely, even, unlikely or impossible), a percentage, or a variable that holds one, and \u201c${e}\u201d is none of these. Try {oracle: likely}.` };
  }
  const v = evalMath(e, vs);
  if (typeof v !== 'number' || !isFinite(v)) {
    // #1776: a name with no value here is out of scope, not a bad number; say so as {= } does.
    if (mathErrorReason(e, vs) === 'bad ref') return { error: `The oracle's odds use ${mathReasonPhrase('bad ref', e)}.` };
    return { error: `The oracle's odds \u201c${e}\u201d do not read as a number. Odds are a percentage from 0 to 100.` };
  }
  if (v < 0 || v > 100) {
    return { error: `The oracle's odds \u201c${e}\u201d are ${formatMathResult(v)}, outside 0 to 100. Keep them in range, for example {= min(100, max(0, ${e}))}.` };
  }
  return { pct: Math.round(v) };
}

function openOracleDialog({ title = 'Yes/No oracle', submitLabel = 'Insert', body = 'Yes 1 | No 1', onResult }) {
  const build = body => makeGrammarRoll('origin: ' + body, 'origin');
  // UXP-111: two chip rows. The top row sets plain Yes/No odds; the "with complication" row
  // fills the six-way swing body (Yes, and | Yes | Yes, but | No, but | No | No, and) at the same
  // likelihood. Either fills the one editable odds field, so the field stays the power path.
  const chips = [
    ...ORACLE_CHIPS,
    ...ORACLE_SWING_CHIPS.map(c => ({ label: c.label + ' + swing', insert: c.insert })),
  ];
  openInsertDialog({
    icon: { fa: 'fa-solid fa-circle-question', fb: '🔮' },
    guideId: 'oracle',   // #466
    title, submitLabel,
    fields: [
      { key: 'body', label: 'Odds (Yes weight | No weight)', value: body, chips, tapFirst: true,
        placeholder: 'Yes 3 | No 1',
        hint: 'Pick a likelihood, or set the odds yourself. A "+ swing" chip adds the Yes-and / No-but twists (a six-way answer). The weight after each option tunes its chance, and can be a {= expression} over variables. Click the pill to ask again.',
        preview: v => {
          if (splitTopLevel(v, '|').length < 2) return `<span class="io-preview-bad">Two options, e.g. Yes 3 | No 1</span>`;
          const roll = build(v);
          return roll ? `<span class="gr-preview-result">${escHtml(roll.result)}</span>` : `<span class="io-preview-bad">Invalid</span>`;
        } },
    ],
    validate: v => splitTopLevel(v.body, '|').length >= 2 && !!build(v.body),
    onSubmit: v => {
      const roll = build(v.body);
      if (roll) {
        roll.anon = true;   // UXP-145: valence is a render-time content-sniff (isYesNoOracle), no stored flag
        // #1499: the second door records the band too, or the two doors make different pills. This
        // field is DERIVED, because the dialog's field is odds: a chip's body names its band exactly,
        // and a body the user then tuned by hand names none, which is the honest answer for it.
        const band = oracleBandOf(v.body);
        if (band) roll.oracle = band;
        onResult(roll);
      }
    },
  });
}

function rerollGrammar(node, key) {
  const g = node?.grammar?.find(x => x.key === key);
  if (!g) return;
  if (g.mode) {                                   // stateful sequence: ADVANCE, don't re-roll
    // UXP-138: a spent `once` deck is a dead click — advanceSeq would return '' (the muted `—`
    // marker). Short-circuit: no state change, no pop, just say it's spent.
    // Only `once` can be truly exhausted (shuffle recycles, cycle loops, stopping stays), so the
    // guard is scoped to it, keyed on pos past the last item.
    if (g.mode === 'once' && (g.pos || 0) >= (g.items?.length || 0)) { flashHint('Deck spent. Edit it to reshuffle.'); return; }   // UXP-150: point at the reset door (the .gr-edit pencil)
    if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
    // UXP-120: a shuffle deck reshuffles silently when its bag empties. Detect the wrap BEFORE
    // the draw (empty bag + we've drawn before, so not the first-ever draw) and flash a courtesy
    // cue, so "non-repeating" doesn't quietly recycle without notice. Read-only on g here (no
    // junk flag persisted to _grammar); advanceSeq refills the bag as usual.
    const willReshuffle = g.mode === 'shuffle' && g.last != null && (!Array.isArray(g.bag) || g.bag.length === 0);
    // A deck's items are stored as raw source and expanded HERE, at draw time, so a
    // {shuffle: {roll: #tag} | fixed} resolves its roll on this click — scope it to the host.
    g.result = withHostScope(node, () => advanceSeq(g));
    markDirty();
    announce(`Deck (${g.mode}): ${g.result || '(end)'}`);
    logRoll(node, `deck (${g.mode})`, g.result);   // #918 (a spent deck → '' → logRoll no-ops)
    const short = deckShortNote(g, collectRules(), collectVars());   // G6: never deal fewer than asked silently
    if (short) flashHint(short);
    else if (willReshuffle) flashHint('Deck reshuffled');
    const el = repaintAfterRoll(node);
    el?.querySelector(`.gr-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('gr-rolled');
    return;
  }
  // #827 item 5: a re-roll refreshes the input snapshot too, so the "Inputs
  // changed" whisper clears (or re-arms) on the same click that re-generates.
  const deps = Object.create(null);
  // Scoped to the host point: a nested {roll:} re-resolves here, and this is not a render, so
  // without the wrapper it would draw document-wide (see withHostScope).
  const result = withHostScope(node, () => runGrammar(g.def, g.origin, null, null, deps));
  if (result === null) return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  g.result = result;
  if (Object.keys(deps).length) g.deps = deps; else delete g.deps;
  markDirty();
  announce(`Re-generated: ${g.result}`);
  logRoll(node, grammarLogSource(g), g.result);   // #918
  const el = repaintAfterRoll(node);
  el?.querySelector(`.gr-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('gr-rolled');
}

function editGrammar(node, key) {
  const g = node?.grammar?.find(x => x.key === key);
  if (!g) return;
  if (g.mode) {
    // A deck/sequence: its config is `mode: a | b | c`, not the rule grammar, so it
    // gets the Deck dialog (not openGrammarDialog). Editing the items resets the draw
    // state — a fresh deck/cycle — via makeSeqGen, while keeping the same record key so
    // the [[grammar:KEY]] token in node.text still resolves (E4).
    openDeckDialog({
      title: 'Edit deck',
      submitLabel: 'Save',
      body: `${g.mode}${g.count > 1 ? ' ' + g.count : ''}: ${(g.items || []).join(' | ')}`,
      onResult: rec => {
        const fresh = makeSeqGen(rec.mode, rec.items, key, rec.count);   // reuse the key; reset pos/bag
        if (!fresh) return;
        Object.assign(g, fresh);
        markDirty();
        repaintAfterRoll(node);
      },
    });
    return;
  }
  const odds = oracleEditBody(g);
  if (odds != null) {
    openOracleDialog({
      title: 'Edit oracle', submitLabel: 'Save', body: odds,
      onResult: roll => {
        Object.assign(g, { def: roll.def, origin: roll.origin, result: roll.result });
        if (roll.oracle) g.oracle = roll.oracle; else delete g.oracle;
        if (roll.deps) g.deps = roll.deps; else delete g.deps;
        markDirty();
        repaintAfterRoll(node);
      },
    });
    return;
  }
  openGrammarDialog({
    title: 'Edit grammar',
    submitLabel: 'Save',
    def: g.def, origin: g.origin, existing: key,
    onResult: roll => {
      Object.assign(g, { def: roll.def, origin: roll.origin, result: roll.result });
      // #827 item 5: the fresh roll carries a fresh input snapshot; a var-free
      // edit clears any stale one (Object.assign can't remove a field).
      if (roll.deps) g.deps = roll.deps; else delete g.deps;
      markDirty();
      repaintAfterRoll(node);
    },
  });
}

function pruneGrammar(node) {
  if (!node.grammar?.length) return;
  node.grammar = node.grammar.filter(g => node.text.includes(`[[grammar:${g.key}]]`));
}
