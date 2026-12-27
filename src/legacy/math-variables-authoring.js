

// ═════════════════ DOMAIN: Math, variables & authoring aids ═════════════════
// ─── typed shorthand → pill promotion ────────────────────────────────────────
// Lets the user *write* an artifact inline instead of using a dialog: a brace
// body is classified exactly like resolveBrace, an artifact record is built, and
// the `{…}` is replaced in node.text with the matching `[[type:key]]` token.
// Returns the token string, or null if the body isn't a valid artifact (in which
// case the braces are left as plain text — the natural "escape": invalid stays
// literal). Mutates the node's sidecar array on success.

// Typed variable declaration: {name := expr} → { name, expr } (or null). The `:=`
// operator is sniffed BEFORE any `:`-splitting path so it never collides with grammar
// rule lines (`weapon: a | b`) or the `{= }` math sigil — see
// guidance/typed-var-declaration-proposal.md. `name` reuses VAR_NAME_RE (same charset as
// the `{name}` reference and the dialog); `expr` is the non-empty RHS, classified into
// formula vs random-pick at promote time (the same rule classifyBraceBody uses). A body
// with no `:=`, a bad name, or an empty RHS returns null (falls through to other branches
// / stays literal). Pure: no DOM, no side effects.
function parseVarDecl(body) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:=\s*(.+)$/.exec((body || '').trim());
  if (!m) return null;
  const name = m[1], expr = m[2].trim();
  if (!VAR_NAME_RE.test(name) || !expr) return null;
  return { name, expr };
}

// Classify a typed declaration's RHS: a PICK (frozen text value) or a FORMULA (live math).
// A formula is the DEFAULT — `:=` means "assign", so a reference like {y := x} is a live
// formula that resolves to x's value and self-heals when x is (re)defined, NOT a frozen
// pick of the literal "{x?}". The classification must NOT depend on whether the referenced
// vars are resolvable *right now*. Pick is the
// deliberate special case: only the unambiguous generative forms — a top-level alternation
// ({a | b}), dice ({2d6}), a quoted string literal ({"text"}), or a multi-word bare string
// (Acme Corp) — and only when the RHS is not otherwise a structurally-valid math expression
// (probed with every identifier resolving to a number, so undefined vars don't disqualify it).
function varDeclIsPick(expr) {
  expr = (expr || '').trim();
  if (!expr) return false;
  if (splitTopLevel(expr, '|').length > 1) return true;          // alternation → pick
  if (diceShaped(expr)) return true;                             // dice, in any operand order → pick
  const q = expr[0];                                             // quoted literal → pick
  if ((q === '"' || q === "'") && expr[expr.length - 1] === q && expr.length >= 2) return true;
  if (/[A-Za-z_][A-Za-z0-9_]*\s+[A-Za-z_]/.test(expr)) return true; // adjacent bare words (Acme Corp) → pick
  // Otherwise it's a formula iff it parses as math when its free identifiers are numbers.
  // _VAR_PROBE resolves any name to a number, so an undefined-but-valid ref ({y := x}) is
  // still a formula. If even that fails to parse, it's a non-math source → a pick.
  return evalMath(expr, _VAR_PROBE) === null;
}
const _VAR_PROBE = new Proxy({}, { has: () => true, get: () => 1 });

// A declaration's RHS is one of THREE kinds: dist, pick or formula (#952). The estimate case has to
// be named, because `100 to 200` looks like a PICK to varDeclIsPick (evalMath cannot parse `to`),
// and the pick path would freeze it through resolveBrace into a display STRING.
//
// The tie-break, stated because it is a real ambiguity: `lo to hi` and `go to market` are the same
// shape. An RHS is a distribution when it sniffs as one AND carries evidence of being numeric —
// a digit, a distribution function, or bounds that already resolve to numbers where it stands
// (Stage B is positional, so you declare bounds above the point that uses them). Otherwise the
// adjacent-bare-words rule keeps it a pick, so freezing a phrase still works.
function varDeclKind(expr, vars = null) {
  const e = String(expr || '').trim();
  if (estParts(e, vars)) {
    if (/\d/.test(e) || /\b(normal|uniform)\s*\(/i.test(e)) return 'dist';
    const probe = sampleUncertain(e, 4, 1, null, vars || {});
    if (probe && probe.every(Number.isFinite)) return 'dist';
  }
  return varDeclIsPick(e) ? 'pick' : 'formula';
}

// The draw behind a distribution variable. Correlation is not a mechanism built here — it falls out
// of sampling being a pure function of (expr, seed): every reader of one declaration re-derives the
// identical array, so {cost} and {cost * 2} move together by construction, while two separate
// {5 to 10} pills keep their own seeds and stay independent.
function varDistDraw(rec, n = EST_N, vars = null) {
  if (!rec || rec.kind !== 'dist' || !rec.expr) return null;
  return sampleUncertain(rec.expr, n, (rec.seed >>> 0) || 1, null, vars || {});
}

// "mean (p5 – p95)" for a distribution variable, or null when it will not sample. The SAME
// headline an estimate pill shows, so one thing has one display (P1) across the pill, the
// reference and the variable panel.
function varDistHeadline(rec, vars = null, fmt = null) {   // #1115: fmt threads to the shared headline
  const sm = distSummary(varDistDraw(rec, EST_N, vars) || []);
  return distHeadline(sm, fmt);
}

// Promotion is one of the two places a {roll:} resolves (the other is rerollGrammar), and it is
// not a render — so cookieNode is null here unless we set it. Scope the WHOLE body to the host
// point rather than the roll branch alone: a {roll:} nests inside an alternation, a conditional,
// a glue template, a {ref.mod}, a {base.field}, a deck's items and a pick var's RHS, and every
// one of those routes reaches the expander through a different branch below. This is the single
// chokepoint for every promotion path (blur, base-cell commit, OPML/HTML load, starter insert),
// so one wrapper fixes them all. See withHostScope.
// It is also where a refusal is SAID (#1584). promoteBraceBodyIn hands its sentence to `say`, so the
// core stays DOM-free and a test can hear it; this wrapper is the voice (flashHint), which makes it
// and the promotion passes that call it DOM-wired (tests/load-cores.mjs lists them as such).
function promoteBraceBody(node, body, say) {
  const voice = typeof say === 'function' ? say : flashHint;
  return withHostScope(node, () => promoteBraceBodyIn(node, body, voice));
}
function promoteBraceBodyIn(node, body, say) {
  body = body.trim();
  if (!body) return null;
  // The live document, read only when a kind asks, as each arm of the old chain did.
  const env = { get rules() { return collectRules(); }, get vars() { return collectVars(); } };
  return braceClaim('promote', body, env, node, say)?.answer ?? null;
}

// Scan all top-level {…} in node.text and promote each valid one. Outer braces
// win (a nested {b|c} inside {a|{b|c}} rides along in the grammar def). Used as
// the catch-all on exitEdit and after paste. Returns true if anything changed.
// #766: key → the LITERAL `{…}` width of a token just promoted from typed shorthand, for foldedOffsetFor:
// a caret read against `{=1+1}` (6 chars) is not one read against the CANONICAL `{= 1+1}` (7). Reset
// every promote, which every caller has just run; keys are globally unique, so a leftover never matches
// another node's token. unfoldedPrefixLen does NOT consult it: it measures the re-unfolded buffer.
let _promotedLit = new Map();
// What that pass resized, in order: { at, len, width } = where the result stands, its length ({prop …} becomes
// a chip and leaves 0), and the width of what was typed there.
let _promotedEdits = [];
// The same for everything the last commit did to a point: { id, spans }. Dropped on reopening: from there
// the text IS what the caret counts.
let _typedWidths = null;
// Pure: spans recorded against a text, carried through a later rewrite of it (same shape, in its own output).
// A span inside a rewritten stretch is part of it from then on, and its typed width goes with it.
function rebaseSpans(spans, edits) {
  let grown = 0;
  const done = edits.map(e => { const from = e.at - grown; grown += e.len - e.width; return { ...e, from, to: from + e.width, grew: e.len - e.width }; });
  const out = [];
  for (const s of spans) {
    const into = done.find(e => s.at + s.len > e.from && s.at < e.to);
    if (into) into.width += s.width - s.len;
    else out.push({ ...s, at: done.reduce((at, e) => e.to <= s.at ? at + e.grew : at, s.at) });
  }
  return [...out, ...done.map(({ at, len, width }) => ({ at, len, width }))].sort((a, b) => a.at - b.at || a.len - b.len);
}
function promoteInlineShorthand(node, say) {
  const voice = typeof say === 'function' ? say : flashHint;
  _promotedLit = new Map(); _promotedEdits = [];
  const text = node.text;
  if (text.indexOf('{') < 0 || braceDepthExceeds(text)) return false;
  const codeSpans = codeSpanRanges(text);   // a `{2d6}` inside inline code stays literal (the escape hatch)
  let out = '', i = 0, changed = false;
  while (i < text.length) {
    if (text[i] === '{' && !inCodeSpan(codeSpans, i)) {
      const j = matchBrace(text, i);
      if (j > i) {
        const litLen = (j + 1) - i;   // the literal {body} width the user actually typed
        const token = promoteBraceBody(node, text.slice(i + 1, j), voice);
        const km = token && token.match(/^\[\[[a-z]+:([a-z0-9]+)\]\]$/i);
        if (km) _promotedLit.set(km[1], litLen);
        if (token != null) _promotedEdits.push({ at: out.length, len: token.length, width: litLen });
        // token: a [[…]] pill token, OR '' for a sidecar write that leaves no inline trace ({prop …}
        // → a chip, not a pill), OR null = not promotable (keep the brace as literal text). So the
        // guard is "promoted at all" (!= null), not "truthy" — '' must count as consumed.
        // Publish the partial rewrite NOW, not just at the end: a later brace in this same
        // walk may expand through collectVars, which reads node.text for [[var:]] tokens —
        // without this, {r := 1d20} {r == 20: …} freezes its first verdict as the
        // unresolved marker because r's token isn't in the text yet (its cache reset in
        // promoteBraceBody is not enough on its own).
        if (token != null) { out += token; i = j + 1; changed = true; node.text = out + text.slice(i); continue; }
        // #916 anti-shred: an ATTEMPTED-but-unpromotable outer form ({= junk {2d6} +}, an oracle
        // typo…) is kept INTACT as one literal span — descending into it would promote its inner
        // braces to fragments, destroying the form the user was building (and the render-side
        // .brace-attempt cue needs the intact text to flag). Prose braces ('literal') keep the
        // descent, so a {2d6} inside prose braces still comes alive.
        // The test is "not PROSE", not "invalid", the same rule the UNCLOSED half below uses (#1451).
        // It covers an `artifact` body that promoteBraceBody DECLINED: a meter is a real form whose
        // recipe deliberately stays in node.text, so descending into it would promote its inner `{hp}`
        // into a [[var:…]] token and corrupt the recipe.
        if (classifyBraceBody(text.slice(i + 1, j), collectRules(), collectVars()) !== 'literal') {
          out += text.slice(i, j + 1); i = j + 1; continue;
        }
      } else {
        // #916 anti-shred, the UNCLOSED half: a `{` with no balancing close whose line-tail READS
        // as a form ({hero := {Ael|Bor}{ric|wyn} missing its final }) is mid-authoring — leave the
        // whole line-tail untouched so finishing the close later completes the declaration, instead
        // of promoting the inner braces to fragments (which destroyed it irreversibly). A prose
        // tail ('literal') keeps today's char walk, so its inner braces still promote.
        const lineEnd = (() => { const nl = text.indexOf('\n', i); return nl < 0 ? text.length : nl; })();
        const tail = text.slice(i + 1, lineEnd).trim();
        if (tail && classifyBraceBody(tail, collectRules(), collectVars()) !== 'literal') {
          out += text.slice(i, lineEnd); i = lineEnd; continue;
        }
      }
    }
    out += text[i++];
  }
  if (changed) node.text = out;
  return changed;
}

// #1357: the set of NAMES in a { name: value } map, as a comparable string. Only the names
// matter, never their values: `{= tension}` promotes just as happily against tension=0 as against
// tension=7, so a value edit is not a promotion trigger and must not cost a sweep. Keys are sorted
// so insertion order cannot manufacture a phantom change. Taken once for the doc variables and
// once for the committed point's own properties, because the two reach different distances:
// a doc variable is visible document-wide, a property only down its own subtree (resolveNodeScope).
// Pure; no DOM.
function nameSetSignature(obj) {
  return Object.keys(obj || {}).sort().join(',');
}

// How many points were waiting on the value this edit just supplied (#1357). P4: the promotion
// happens away from the caret, on points the reader may not be looking at, so a silent success
// reads as nothing having happened. Empty string
// for zero, so the caller can branch on falsiness. Pure; no DOM.
function pendingBraceMessage(n) {
  if (!n || n < 1) return '';
  return n === 1
    ? 'One point was waiting for that value. It works now.'
    : `${n} points were waiting for that value. They work now.`;
}

// #1375: the point you just edited no longer matches the search it is listed under. Said, not acted
// on. The obvious fix — drop the row the moment it stops matching — would remove the point out from
// under the caret that is editing it, which is a worse failure than the one it fixes and collides
// with the caret invariant. So the row stays (correct) and the app says what happened (P4), exactly
// as it does when a value arrives and other points start working. The next keystroke in the search
// box re-runs the filter and the row leaves on its own. Pure; no DOM.
function offSearchMessage(matchedBefore, matchesNow, query) {
  if (!matchedBefore || matchesNow || !String(query || '').trim()) return '';
  return `That point no longer matches ${String(query).trim()}. It stays until the search runs again.`;
}

// Re-promote braces that were waiting on a value this edit just supplied (#1357). Promotion is
// ONE-SHOT: a `{…}` whose names were not resolvable when its point was committed stays raw text,
// so without this retry the app's own coaching ("move it here or to a parent, or declare it as a
// variable") would produce no visible change when a reader follows it exactly.
//
// Retry by calling promoteInlineShorthand VERBATIM rather than re-deriving what is promotable:
// a retry can then never promote something the original commit would not have, so the code-span
// escape hatch, the #916 anti-shred guards and the quoted-literal rule all hold by construction.
// A brace that is prose stays prose (every parser refuses it again, cheaply).
//
// `from` bounds the sweep to what the change can actually reach, which is the same rule
// resolveNodeScope already applies when reading: a NEW DOC VARIABLE is visible document-wide, so
// pass root; a NEW PROPERTY is read from its own point and the points below it, so pass that point.
// Measured on a 3,200-point document holding 200 unpromotable braces: the whole-document sweep
// costs 43ms while scanning every point costs 0.26ms, so the price is per retried brace, not per
// point. Narrowing is therefore the only lever that matters, and it happens to be the honest one.
//
// The point `from` is IN the sweep, not excluded: promoteInlineShorthand walks a point's braces
// left to right, so `m {= hp} {prop hp: 3}` refuses the formula before reaching the property that
// would have fed it. Its own first pass is exactly as one-shot as everyone else's.
//
// Skips bases (their own per-cell promoter, #788) and any live editor (never rewrite text under a
// caret). Returns [{ id, before }] so the caller can repaint, record undo and report — this
// function itself does none of those.
function retryPendingBraces(from) {
  const done = [];
  // _promotedLit is the caret-translation map for the point that was JUST promoted (#766); this
  // sweep promotes OTHER points, so save and restore it rather than leaving another node's widths
  // where foldedOffsetFor will read them for the committed one.
  const savedLit = _promotedLit;
  const visit = n => {
    if (!n) return;
    if (n !== root && n.type !== 'base'
        && !document.querySelector(`.node-content[data-id="${n.id}"][data-editing]`)) {
      // No brace pre-test here: promoteInlineShorthand's own first line short-circuits a
      // brace-free point, so duplicating it would only add a second place to keep in step.
      const before = n.text;
      if (promoteInlineShorthand(n) && n.text !== before) {
        done.push({ id: n.id, before });
        if (_typedWidths && _typedWidths.id === n.id) _typedWidths.spans = rebaseSpans(_typedWidths.spans, _promotedEdits);   // the committed point itself was waiting
      }
    }
    for (const c of (n.children || [])) visit(c);
  };
  try { visit(from || root); } finally { _promotedLit = savedLit; }
  return done;
}

// Promote {…} shorthand inside ONE base cell string. The promoteInlineShorthand walk,
// scoped to a cell: records land on the base node's sidecars (promoteBraceBody), tokens
// splice into the returned cell string; the caller commits via mtCommit. Operating on the
// UNESCAPED cell (mtSplitRow already turned \| back into |) is what makes this safe where
// the whole-text walk was not: a brace can only close within its own cell, so `{a | b}`
// promotes as an alternation instead of matchBrace spanning a row delimiter and eating a
// cell boundary (the cross-cell shred). No _promotedLit bookkeeping: cells have no
// unfold/caret translation (a cell shows raw tokens while editing). Same-cell declare-
// then-reference ({x := 5} {x} in one cell) leaves the reference literal on this pass —
// the declaration's token isn't committed yet; the next edit or reload promotes it.
function promoteCellShorthand(node, cellText, say) {
  const voice = typeof say === 'function' ? say : flashHint;
  const text = String(cellText ?? '');
  if (text.indexOf('{') < 0) return { text, changed: false };
  const codeSpans = codeSpanRanges(text);   // `{2d6}` inside inline code stays literal
  let out = '', i = 0, changed = false;
  while (i < text.length) {
    if (text[i] === '{' && !inCodeSpan(codeSpans, i)) {
      const j = matchBrace(text, i);
      if (j > i) {
        const token = promoteBraceBody(node, text.slice(i + 1, j), voice);
        if (token != null) { out += token; i = j + 1; changed = true; continue; }
        // #916 anti-shred (see promoteInlineShorthand): an attempted-but-invalid outer form stays
        // one intact literal span — never promoted piecemeal into fragments.
        // The same widening as its sibling (#1451): a declined `artifact` (a meter in a cell) must
        // not be descended into either.
        if (classifyBraceBody(text.slice(i + 1, j), collectRules(), collectVars()) !== 'literal') {
          out += text.slice(i, j + 1); i = j + 1; continue;
        }
      } else {
        // #916 anti-shred, unclosed half: a form-reading tail after an unmatched { is mid-authoring
        // — preserved whole (cells are single-line, so the tail runs to the end of the cell).
        const tail = text.slice(i + 1).trim();
        if (tail && classifyBraceBody(tail, collectRules(), collectVars()) !== 'literal') {
          out += text.slice(i); i = text.length; continue;
        }
      }
    }
    out += text[i++];
  }
  return { text: out, changed };
}

// Promote {…} shorthand across a whole loaded document. The edit-commit path
// promotes a node on blur, but a doc arriving via OPML/HTML import (adoptDoc)
// never passes through that path, so its typed {2d6}/{= …}/{a|b} would otherwise
// render as raw source text.
//
// A bare {name} reference only promotes when `name` is ALREADY a known variable
// (promoteBraceBody checks `name in collectVars()`). On a one-pass walk a reference
// that precedes its declaration — or whose declaration just got promoted in this
// same pass (collectVars is cached on _varsVer and isn't refreshed mid-walk) — would
// stay raw text. So we run to a FIXPOINT: promote every node, reset the var cache so
// newly-promoted declarations become visible, and repeat until a pass promotes
// nothing new. Bounded: each non-final pass promotes ≥1 token, and the token count is
// finite. resetDocCaches() bumps _varsVer; the final extra reset leaves a clean cache.
// Returns the total count promoted (handy for tests).
function promoteLoadedShorthand(rootNode, say) {
  const voice = typeof say === 'function' ? say : flashHint;
  let total = 0, pass;
  do {
    pass = 0;
    (function walk(node) {
      if (!node) return;
      if (node.type === 'base' && !node.qbase) {
        // A base promotes PER CELL, never through the whole serialized table: the whole-text
        // walk would run matchBrace over the escaped text, where a `{a | b}` cell's brace spans a
        // row delimiter and the promotion eats a cell boundary (column shift). Per-cell, a
        // brace can only close inside its own cell — and this makes load and the cell
        // focusout path produce identical results.
        if (node.text && node.text.indexOf('{') >= 0) {
          const m = mtModelText(node.text);
          let cellChanged = false;
          for (const row of m.rows) for (let c = 0; c < row.length; c++) {
            const r = promoteCellShorthand(node, row[c], voice);
            if (r.changed) { row[c] = r.text; cellChanged = true; }
          }
          if (cellChanged) {
            const tblfm = extractTblfm(node.text);
            node.text = serializeTable(m) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
            pass++;
          }
        }
      } else if (node.text && promoteInlineShorthand(node, voice)) pass++;
      for (const c of node.children || []) walk(c);
    })(rootNode);
    total += pass;
    if (pass) resetDocCaches(); // make this pass's new declarations visible to the next
  } while (pass);
  return total;
}

// Adoption can encounter several malformed date forms at once. Keep the individual
// refusal copy at the promotion boundary, but give the document opener one summary.
function invalidDateFeedbackSummary(messages) {
  const hint = dateFormsHint();
  const dates = [...new Set(messages.map(message => String(message)
    .replace(/^Not a valid date: /, '').replace('. ' + hint, '')))];
  return dates.length ? `Not valid dates: ${dates.join(', ')}. ${hint}` : '';
}

// Inline-able artifact ⇄ grammar source. Returns the {…} text an artifact
// unfolds to while editing, or null for artifacts with no clean inline form
// (roll tables, markov chains, multi-rule grammars, declaring variables) — those
// stay atomic pills and are edited via the pencil/dialog.
function artifactToShorthand(type, rec) {
  if (!rec) return null;
  if (type === 'dice') return rec.expr ? `{${rec.expr}}` : null;
  if (type === 'math') return rec.expr ? `{= ${rec.expr}}` : null;
  // An est pill unfolds ONLY when its expr is a re-promotable constructor ({5 to 10}/normal/uniform):
  // estParts accepts exactly those, so refold/promote can rebuild it. A ROLLUP est ({sum(cost)}) is
  // dialog-authored and estParts rejects it, so unfolding it would strand the pill — an edit of the
  // unfolded text can't re-promote and the distribution silently becomes inert prose (#528). Rollup
  // est pills stay ATOMIC (return null), the same rule dialog-declared vars follow.
  if (type === 'est')  return rec.expr && estParts(rec.expr, collectVars()) ? `{${rec.expr}}` : null;
  if (type === 'seq') {
    // LEAN FLOOR: a named sequence unfolds to its {seq Name: active | held? | done} source so it can
    // be EDITED inline (keyboard-only, no dialog) — it round-trips LOSSLESSLY: the states+bands come
    // back via seqDefString, the name via seqDeclParts on re-promote. A seq carries no draw state
    // (unlike a deck), and it's callable by NAME not key, so a fresh key on re-promote is harmless.
    return (rec.name && rec.states) ? `{seq ${rec.name}: ${seqDefString(rec)}}` : null;
  }
  if (type === 'query') {
    // LEAN FLOOR: a query pill unfolds to its {query: expr} source so it can be EDITED inline (no
    // dialog). Trivially lossless — a query record is JUST { key, expr }, and queryParts re-promotes
    // the expr verbatim; the key is a private sidecar handle nothing references, so a fresh key on
    // re-promote is harmless. The block-level render is a DISPLAY-mode concern; unfold rewrites the
    // token to {query: …} TEXT before editModeHTML runs, so the caret machinery just sees plain text.
    // 4c: a FOLDER-scoped pill stays ATOMIC — the scope is config the {query: …} text can't carry,
    // so unfolding would silently drop it on exit (the same rule as a NAMED grammar/markov).
    if (rec.scope) return null;
    return rec.expr ? `{${rec.show === 'count' ? 'count' : 'query'}: ${rec.expr}}` : null;   // #541: a count pill unfolds to its own verb
  }
  if (type === 'markov') {
    // Only a TYPED (anonymous) markov unfolds to {markov: a→b, b→c}; a NAMED / dialog
    // chain stays atomic (its name is doc-wide config the text can't carry on unfold).
    // The def is the newline def; comma-join each transition back to the inline form.
    if (!rec.typed || rec.name) return null;
    const def = (rec.def || '').trim();
    if (!def) return null;
    return `{markov: ${def.split('\n').map(l => l.trim()).filter(Boolean).join(', ')}}`;
  }
  if (type === 'var') {
    if (rec.typed && !rec.name && rec.expr && parseVersus(rec.expr)) return `{${rec.expr}}`; // #1243: a bare contest unfolds to {A vs B}
    if (rec.typed && rec.name && rec.expr) return `{${rec.name} := ${rec.expr}}`; // typed decl unfolds (O1)
    return (!rec.expr && rec.name) ? `{${rec.name}}` : null;                       // display-only ref
  }
  if (type === 'grammar') {
    // A stateful sequence's config (mode + items) IS its text, so it unfolds to
    // {mode: a | b | c}. The transient draw state (pos/bag) isn't in the text and
    // is preserved by the unfold WeakMap when the source is left untouched (reset
    // to a fresh deck only if the items are edited) — the same frozen-roll model.
    if (rec.mode) return `{${rec.mode}${rec.count > 1 ? ' ' + rec.count : ''}: ${(rec.items || []).join(' | ')}}`;
    // Only ANONYMOUS shorthand pills unfold. A named (non-anon) grammar is a
    // declaration — its rule name is doc-wide callable config richer than the
    // text (same principle as declaring variables), and unfolding would lose
    // the name on edit (re-promotion is anonymous). It stays an atomic pill.
    // A TYPED named rule ({rule tavern: …}) unfolds back to its source, unlike a dialog-named one.
    // Safe for the same reason the typed var declaration is: the NAME lives in the text, so
    // re-promotion reads it straight back. A dialog-declared grammar carries no `typed` flag and
    // stays atomic, because its name exists only on the record.
    if (rec.typed && !rec.anon && rec.origin) {
      const d = (rec.def || '').trim();
      if (d.includes('\n')) return null;                                  // multi-rule → stays a pill
      const rm = d.match(/^([a-z_][\w]*(?:\.[a-z_][\w]*)*)\s*:\s*(.+)$/i);
      if (!rm || rm[1].toLowerCase() !== rec.origin.toLowerCase()) return null;
      return `{rule ${rm[1]}: ${rm[2].trim()}}`;
    }
    if (!rec.anon) return null;
    const def = (rec.def || '').trim();
    if (def.includes('\n')) return null; // multi-rule grammar → stays a pill
    const m = def.match(/^([a-z_][\w]*)\s*:\s*(.+)$/i);
    if (!m || !rec.origin || m[1].toLowerCase() !== rec.origin.toLowerCase()) return null;
    const rhs = m[2].trim();
    // #1499: an oracle unfolds to the words it was authored with, like every other generator.
    // oracleBandLive re-derives the odds from the stored band and compares, so a record whose odds
    // were edited afterwards falls through to them instead of carrying a band that is no longer true.
    const band = oracleBandLive(rec);
    if (band) return `{oracle: ${band}}`;
    // RHS already a single brace expr ({color}) → that *is* the source; else wrap.
    return (rhs[0] === '{' && matchBrace(rhs, 0) === rhs.length - 1) ? rhs : `{${rhs}}`;
  }
  return null;
}

// Length `prefix` would have after unfoldArtifacts rewrites its inline-able tokens
// to {…} source — lets caret math translate folded offsets into unfolded ones.
function unfoldedPrefixLen(node, prefix) {
  const RE = /\[\[(dice|math|var|grammar|est|markov|seq|query):([a-z0-9]+)\]\]/gi;
  let len = 0, last = 0, m;
  RE.lastIndex = 0;
  while ((m = RE.exec(prefix)) !== null) {
    len += m.index - last;
    const arr = node[m[1] === 'var' ? 'vars' : m[1]];
    const sh = artifactToShorthand(m[1], arr?.find(r => r.key === m[2]));
    len += sh == null ? m[0].length : sh.length;
    last = m.index + m[0].length;
  }
  return len + (prefix.length - last);
}

// The inverse: translate an offset captured against the UNFOLDED edit buffer into
// the equivalent offset in the node's current FOLDED text (UXP-30). Walks the
// folded text's inline-able tokens, accumulating each one's unfolded ({…}) length;
// an offset that falls *inside* an unfolded span snaps to just after its token —
// a caret can sit inside editable {…} text but a splice must never land inside a
// token. Offsets are monotonic, so [start,end) ranges stay ordered. Reads _promotedLit
// (#766) for a token just promoted from typed shorthand, whose captured offset was against
// the user's LITERAL {…} width, not artifactToShorthand's canonical rebuild. A `[[Name]]` the
// commit just made a `[[#id]]`, or a brace it took out, is the same case (_typedWidths).
function foldedOffsetFor(node, offset) { return foldedPlace(node, offset).at; }
// `left`: how far short of the end of a token the offset stood, 0 anywhere else and where the typed text is gone.
// `label`: that token is a link that was there all along, so the place inside it still exists.
function foldedPlace(node, offset) {
  const RE = /\[\[(?:(dice|math|var|grammar|est|markov|seq|query):([a-z0-9]+)|#[^\]\n]+)\]\]/gi;
  const text = node.text, was = _typedWidths && _typedWidths.id === node.id ? _typedWidths.spans : null;
  const spans = (was || []).map(s => ({ at: s.at, end: s.at + s.len, width: s.width, kept: s.len && text[s.at + 2] !== '#' }));
  for (const m of text.matchAll(RE)) {
    if (!m[1] && !was) continue;   // the point is open: a link is as wide as it reads, and its label can be edited
    if (was?.some(s => s.len && s.at === m.index)) continue;
    const sh = m[1] && artifactToShorthand(m[1], node[m[1] === 'var' ? 'vars' : m[1]]?.find(r => r.key === m[2]));
    const lit = m[1] && _promotedLit.get(m[2]);   // #766: the literal width if just promoted from typed shorthand
    spans.push({ at: m.index, end: m.index + m[0].length, width: lit ?? sh?.length ?? m[0].length, kept: true, label: !m[1] });
  }
  spans.sort((a, b) => a.at - b.at || a.end - b.end);
  let u = 0, last = 0;
  for (const s of spans) {
    if (offset <= u + s.at - last) break;
    u += s.at - last + s.width;
    last = s.end;
    if (offset < u) return { at: last, left: s.kept ? u - offset : 0, label: s.label }; // inside the unfolded span → after the token
  }
  return { at: Math.min(last + (offset - u), text.length), left: 0 };
}
// Where a caret read BEFORE the point committed stands once it is reopened: the commit may have
// made a typed link longer or respelled a typed {…}. null stays null (no caret was read).
function reopenedOffset(node, offset) {
  if (offset == null || !node || node.type === 'base') return offset;   // a base is edited as its raw text
  const { at, left } = foldedPlace(node, offset);
  return Math.max(0, unfoldedPrefixLen(node, node.text.slice(0, at)) - left);   // the word it stood in may be shorter now
}

// While a node is in edit mode its text transiently holds {…} grammar source in
// place of inline-able [[type:key]] tokens. The original {sh}→token pairs are kept
// in a WeakMap (not on the node, so they never reach JSON/OPML serialization) so an
// untouched artifact can be refolded verbatim — preserving its frozen roll/key.
const _unfoldData = new WeakMap(); // node → [{sh, token}]

// Entering edit mode: rewrite each inline-able token in node.text to its {…} source
// so the user can edit it as text. Records are left in their sidecars untouched.
// #1467: the ONE token pattern. unfoldArtifacts and unfoldTokensIn both walk it, and two copies
// of it would drift the day a new artifact type is added -- exactly the "one splitter" rule this
// file already applies to parseSlashQuery.
function artifactTokenRe() { return /\[\[(dice|math|var|grammar|est|markov|seq|query):([a-z0-9]+)\]\]/gi; }

// The STRING half of unfolding -- tokens back to the shorthand the user typed -- with no
// mutation and no _unfoldData bookkeeping (#1467). A base cell needs exactly this: the cell editor
// fills itself from the raw model text, which is where the opaque token lives. Pure.
function unfoldTokensIn(text, node) {
  return String(text == null ? '' : text).replace(artifactTokenRe(), (full, type, key) => {
    const t = String(type).toLowerCase();
    const arr = node && node[t === 'var' ? 'vars' : t];
    const sh = artifactToShorthand(t, arr && arr.find(r => r.key === key));
    return sh == null ? full : sh;   // not inline-able -> leave the token (it renders as a pill)
  });
}

function unfoldArtifacts(node) {
  const list = [];
  const TOKEN_RE = artifactTokenRe();
  node.text = node.text.replace(TOKEN_RE, (full, type, key) => {
    const arr = node[type === 'var' ? 'vars' : type];
    const sh = artifactToShorthand(type, arr?.find(r => r.key === key));
    if (sh == null) return full; // not inline-able → leave the token (renders as a pill)
    list.push({ sh, token: full });
    return sh;
  });
  _unfoldData.set(node, list);
}

// Restore each untouched unfolded {sh} in `text` back to its token (pure helper).
// `pairs` is in document order (unfoldArtifacts pushes left-to-right), so we refold
// left-to-right from a monotonic cursor: two identical shorthands map first→first,
// never re-attaching a frozen roll to a user-typed duplicate that happens to sit
// earlier in the text. A pair whose sh is not found at or
// after the cursor was edited/removed → left for promoteInlineShorthand.
//
// Duplicate-deletion guard (#448): when an sh value appears N times in `pairs` but only
// M < N times in `text`, one of the identical duplicates was deleted while editing — and
// positional order can no longer tell which surviving occurrence belongs to which frozen
// roll. Refolding by order would reattach the WRONG frozen roll (e.g. delete the first of
// two {2d6} and the survivor silently inherits the deleted one's result). So for any such
// ambiguous sh we DON'T refold it at all — leave every occurrence as {sh} text and let
// promoteInlineShorthand re-promote it as a FRESH roll. A fresh roll is correct-by-
// construction; a wrong frozen roll is silent corruption. Non-duplicated sh (the common
// case) and duplicates where none were deleted (M >= N) are unaffected.
function applyRefold(text, pairs) {
  const shInPairs = new Map();   // sh -> count in pairs
  for (const u of pairs) shInPairs.set(u.sh, (shInPairs.get(u.sh) || 0) + 1);
  const countIn = (hay, needle) => { let n = 0, i = 0; while ((i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length; } return n; };
  const ambiguous = new Set();
  for (const [sh, n] of shInPairs) if (n > 1 && countIn(text, sh) < n) ambiguous.add(sh);

  let out = '', cursor = 0;
  for (const u of pairs) {
    if (ambiguous.has(u.sh)) continue;   // leave as {sh}: re-promote fresh, never a wrong roll
    const idx = text.indexOf(u.sh, cursor);
    if (idx < 0) continue;
    out += text.slice(cursor, idx) + u.token;
    cursor = idx + u.sh.length;
  }
  return out + text.slice(cursor);
}

// Leaving edit mode: fold untouched {…} back to their original tokens (frozen state
// survives a no-op edit); new/edited {…} are left for promoteInlineShorthand.
function refoldArtifacts(node) {
  const un = _unfoldData.get(node); _unfoldData.delete(node);
  if (un && un.length) node.text = applyRefold(node.text, un);
}

// Canonical (folded) text of a node that may currently be unfolded for editing —
// used so serialization (autosave/OPML/undo) never persists raw {…} for artifacts
// the user hasn't touched. Does not mutate the node.
function foldedTextForSave(node) {
  const un = _unfoldData.get(node);
  return un && un.length ? applyRefold(node.text, un) : node.text;
}

// Run `fn` with the actively-edited node's text temporarily folded, then restore
// the live editing buffer. Wrap any whole-tree serialization in this.
function withFoldedActive(fn) {
  const ed = activeContentId ? nodeById(activeContentId) : null;
  if (!ed || !_unfoldData.has(ed)) return fn();
  const buf = ed.text;
  ed.text = foldedTextForSave(ed);
  try { return fn(); } finally { ed.text = buf; }
}

// Place the caret immediately *after* the .gr-src span whose content ends at
// logical offset `target` (so continued typing lands as plain text, not inside the
// grammar styling). Returns false if no such span boundary is found.
function caretAfterGrSrc(el, target) {
  let count = 0, done = false;
  function textLen(node) {
    if (node.nodeType === 3) return node.nodeValue.replace(/​/g, '').length;
    let n = 0; for (const c of node.childNodes) n += textLen(c); return n;
  }
  function walk(node) {
    if (done) return;
    if (node.nodeType === 3) { count += node.nodeValue.replace(/​/g, '').length; return; }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) { count += node.dataset.token.length; return; }
    if (node.nodeName === 'BR') { count += 1; return; }
    if (node.classList?.contains('gr-src')) {
      const before = count; count += textLen(node);
      if (before < target && count === target) {
        const r = document.createRange(); r.setStartAfter(node); r.collapse(true);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); done = true;
      }
      return;
    }
    for (const c of node.childNodes) { walk(c); if (done) return; }
  }
  for (const c of el.childNodes) { walk(c); if (done) break; }
  return done;
}

// A .gr-src span's text must be exactly one balanced {…} — highlightGrammarText
// only ever emits spans of that shape. Typing or pasting at the span's end boundary
// merges characters INTO the span (the browser extends the trailing inline element,
// even when the caret sits after it); deleting the closing } breaks the brace.
// Either way the span is "dirty" and needs re-binding. Pure; pinned in tests.
function grSrcSpanClean(text) {
  return !!text && text[0] === '{' && matchBrace(text, 0) === text.length - 1;
}

// Self-healing pass for live edits around .gr-src spans (UXP-28): if any span's
// content is no longer exactly one balanced {…}, re-render from node.text and
// restore the caret by logical offset — highlightGrammarText re-bounds the span
// at }, so a merged tail re-binds as plain text and the restored caret lands in
// that plain text node, OUTSIDE the span. Runs synchronously in the input handler
// (before paint), so the styled flash is never visible. Unlike a ZWSP anchor (#45)
// this adds NOTHING to the DOM, so Backspace always consumes a real
// character and deletion can never loop. Callers MUST gate on IME composition
// (e.isComposing) — a re-render mid-composition cancels the session and drops the
// composed text; the compositionend listener normalizes once the commit lands.
function normalizeGrSrcSpans(content, node) {
  let dirty = false;
  for (const sp of content.querySelectorAll('.gr-src')) {
    if (!grSrcSpanClean(sp.textContent)) { dirty = true; break; }
  }
  if (!dirty) return false;
  const off = getCaretOffset(content);
  content.innerHTML = editModeHTML(node);
  try { setCaretByOffset(content, off); } catch(_) {}
  return true;
}

// Live grammar styling while editing: when the caret lands just after a `}` that
// closes a balanced, would-promote {…}, re-render so the completed shorthand picks
// up its .gr-src styling. Unlike promotion this never changes node.text length, so
// the caret is restored to where it was — but parked *after* the new grammar span
// (deferred a frame, since the browser resets the selection after an input handler).
// Generation guard (UXP-35): if a subsequent input runs before the rAF fires, that
// call bumps _highlightGen; the stale rAF's captured gen no longer matches, so it
// skips the caret restore instead of stomping the updated position.
let _highlightGen = 0;
function checkInlineHighlight(content, node) {
  const myGen = ++_highlightGen;
  const off = getCaretOffset(content);
  if (off < 2 || node.text[off - 1] !== '}') { hideBracePreview(); return false; }
  let depth = 0, start = -1;
  for (let k = off - 1; k >= 0; k--) {
    if (node.text[k] === '}') depth++;
    else if (node.text[k] === '{') { depth--; if (depth === 0) { start = k; break; } }
  }
  if (start < 0) { hideBracePreview(); return false; }
  const body = node.text.slice(start + 1, off - 1);
  // Re-render for 'invalid' too — the gr-bad typo marker must appear live as the
  // closing } lands, not on the next incidental re-render (UXP-6). Validate a `{= }`
  // body against the node's inherited scope (#461) so a pill that resolves via an own /
  // ancestor prop is styled valid (agreeing with what promotion will do on exit).
  const braceRules = collectRules(), braceScope = resolveNodeScope(node, ancestorsOf(node), collectVars());
  const braceCls = classifyBraceBody(body, braceRules, braceScope);
  if (braceCls === 'literal') {
    hideBracePreview();
    // Empty stubs ({seq: } {rule: } {cycle: } {once: } {stopping: }) classify as prose but vanish
    // on exit. A deletion is never silent (P4, #1505).
    if (braceBodyIsEmptyStub(body)) announce(braceAttemptAnnounce(body, braceRules, braceScope));
    return false;
  }
  // the marker's AT twin (UXP-15): the visual signal is also announced.
  // Announce the REASON, not the bare fact (#1353): the committed row's `.brace-attempt` title is
  // hover-only (#1199), so the announcement is the only thing a reader actually receives.
  // braceAttemptReason falls back to its own generic line when it has nothing specific, so this can
  // never announce an empty string.
  if (braceCls === 'invalid') { hideBracePreview(); announce(braceAttemptAnnounce(body, braceRules, braceScope)); }
  content.innerHTML = editModeHTML(node);
  // Restore the caret SYNCHRONOUSLY, not only in the deferred rAF below (#942). The innerHTML
  // rebuild collapses the selection to offset 0; at very fast typing speed the next keystrokes
  // arrive BEFORE the rAF fires and would insert at 0, scrambling the line. A sync restore
  // closes that window so interim keystrokes land at the caret; the rAF still refines the parking
  // to just after the new grammar span.
  try { setCaretByOffset(content, off); } catch(_) {}
  // Preview: show what the valid body promotes to (UXP-7). Sync after innerHTML set
  // so positionCaretMenu's getBoundingClientRect sees the updated DOM layout.
  if (braceCls === 'artifact') showBracePreview(body, content, off - 1);
  requestAnimationFrame(() => {
    if (myGen !== _highlightGen) return; // a subsequent input ran; skip stale restore
    // ...and the edit this restores may have ENDED before the frame: type a `}` and press Escape,
    // Tab or click away inside one frame, and focus() here would re-enter edit mode on a point the
    // user had just left, undoing the commit. A restore never starts an edit (#1501).
    if (!content.dataset.editing) return;
    content.focus();
    try { if (!caretAfterGrSrc(content, off)) setCaretByOffset(content, off); } catch(_) {}
  });
  return true;
}

// ─── math expressions ────────────────────────────────────────────────────────
// A node carries a `math` array of {key, expr, result}; the text holds
// [[math:KEY]] tokens. Click on the pill opens an edit dialog with a live
// preview — the expression is evaluated in place, no randomness involved.
// Supports: +−×/^%, unary −, parentheses, named constants (pi/π, e, tau),
// the most common functions (sqrt, abs, sin, cos, tan, log, ln, …),
// comparison operators (>, >=, <, <=, ==, !=) returning 0/1, logical
// and(…)/or(…)/not(x) over those 0/1 values (variadic like min/max), and
// conditionals: ternary  a > b ? x : y  or function form  if(cond, then, else).
// Uses a recursive-descent parser — no eval(), safe to run on user input.

// evalMath's lookup tables are hoisted to module scope so they're allocated once
// rather than rebuilt on every call (math pill render, {= …} expansion, subtree
// aggregation, #+TBLFM: cell). They are fully static — `today` is the one dynamic
// "constant" and stays per-call inside evalMath (a module-level value would freeze
// at page load and go stale across midnight).
const DAY_MS = 86400000;
// All lookup tables are null-proto: ident() probes them with `in`, and on a plain
// object `'constructor' in MATH_CONSTS` is true via Object.prototype — `constructor*2`
// would resolve to the Object function (NaN downstream) and `constructor(5)` would
// dispatch it as a unary FN1, instead of both failing cleanly to null.
const MATH_CONSTS = Object.assign(Object.create(null), { pi: Math.PI, e: Math.E, tau: 2 * Math.PI, inf: Infinity, infinity: Infinity });
// #544 date helpers: INTRINSIC (arithmetic-safe) y/m/d ↔ epoch and days-in-month, for the active
// fiction calendar or Gregorian. Intrinsic year (epochToCal's, relative to the calendar's year 1)
// is used for year math because the ERA-display year can jump at era boundaries. Custom months have
// fixed lengths (no leap branching); Gregorian goes through UTC Date (leap-aware). Pure.
function ymdIntrinsic(ep, cal) {
  ep = Math.round(ep);
  if (cal) { const c = epochToCal(ep, cal); return c ? { year: c.year, month: c.month, day: c.day } : null; }
  const d = new Date(ep * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
// #1867: Date.UTC with the year read as written. Date.UTC maps years 0-99 to 1900-1999 (eom of
// 0050-03-15 printed 1950-03-31); setUTCFullYear does not, and normalizes month/day overflow the
// same way (day 0 = last of the previous month). Every y/m/d -> UTC ms in the date code goes here.
function utcMs(y, m0, d) { const dt = new Date(0); dt.setUTCFullYear(y, m0, d); return dt.getTime(); }
function ymdToEpoch(y, m, d, cal) {   // inverse of ymdIntrinsic (intrinsic year in, epoch out; null if out of range)
  if (cal) return calToEpoch(y, m, d, cal);
  return Math.floor(utcMs(y, m - 1, d) / DAY_MS);
}
function daysInMonthOf(y, m, cal) {   // days in month m of intrinsic year y
  if (cal) return (m >= 1 && m <= cal.months.length) ? cal.months[m - 1].days : NaN;
  return new Date(utcMs(y, m, 0)).getUTCDate();   // day 0 of month m+1 = last day of m (leap-aware)
}
// #1741: a spreadsheet's ROUND (half away from zero), not Math.round's half toward +Infinity.
// round(-2.5) is -3 and round(-0.5) is -1; `+ 0` turns a negative zero into 0.
function roundHalfAway(x) { return (x < 0 ? -Math.round(-x) : Math.round(x)) + 0; }
// #1868: x snapped to 15 s.f. before a half-way test. 0.15 / 0.1 is 1.4999999999999998 and 2.675 * 100
// is 267.49999999999997, so a bare round lands a decimal half on the wrong side (roundto(0.15, 0.1) was
// 0.1, Excel's MROUND 0.2). 15 s.f. is every digit a double holds reliably, the cut formatCellValue uses.
function snap15(x) { return parseFloat(x.toPrecision(15)); }
const FN1 = Object.assign(Object.create(null), {
  sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil,
  round: roundHalfAway, sin: x => noiseSnap(Math.sin(x), x), cos: x => noiseSnap(Math.cos(x), x), tan: x => noiseSnap(Math.tan(x), x),   // #1694: sin(pi) is 0
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  ln: Math.log, log: Math.log10, log2: Math.log2, log10: Math.log10,
  exp: Math.exp, sign: Math.sign, trunc: Math.trunc, cbrt: Math.cbrt,
  deg: x => x * (180 / Math.PI), rad: x => x * (Math.PI / 180),
  // unit conversions — each a pure unary fn named from2to (factors are exact)
  c2f: x => x * 9 / 5 + 32,            f2c: x => (x - 32) * 5 / 9,           // temperature
  km2mi: x => x / 1.609344,            mi2km: x => x * 1.609344,             // distance (long)
  m2ft: x => x / 0.3048,               ft2m: x => x * 0.3048,
  cm2in: x => x / 2.54,                in2cm: x => x * 2.54,                 // distance (short)
  kg2lb: x => x / 0.45359237,          lb2kg: x => x * 0.45359237,           // mass
  kmh2mph: x => x / 1.609344,          mph2kmh: x => x * 1.609344,           // speed
  l2gal: x => x / 3.785411784,         gal2l: x => x * 3.785411784,          // volume (US gal)
  // date math — dates are integer epoch-days (date(y,m,d)/today); these pull COMPONENTS,
  // so they are COMPUTE, not display: under a fictional calendar they must read the fiction's
  // own year/month/day/weekday (via epochToCal), not the Gregorian wall-calendar. `year` reports
  // the ERA-display year (matching the label layer) when the calendar defines eras. `weekday` is
  // the index into THIS calendar's week (0=the weekday epochDay fell on) — a different origin from
  // Gregorian's 0=Sunday, because a fictional week has no "Sunday"; the contract is "index into
  // this calendar's week". Gregorian stays byte-identical when no calendar is active.
  year:    x => calComponents(x, activeCalendar()).year,
  month:   x => calComponents(x, activeCalendar()).month,     // 1–12
  day:     x => calComponents(x, activeCalendar()).day,
  weekday: x => calComponents(x, activeCalendar()).weekday,   // Gregorian: 0=Sun … 6=Sat; custom: index into its week
  quarter: x => calComponents(x, activeCalendar()).quarter,   // 1–4
  daysuntil: d => Math.round(d) - dueDateToday(),                     // days from today to date d (negative if past)
  // #544 date additions (B5 lane). eom/age are calendar-aware (fiction month lengths / intrinsic
  // years); weeknum is ISO 8601 and workdaysbetween is Mon-Fri, both Gregorian-only concepts (a
  // fictional week has no ISO week or Monday), so they read the epoch as a Gregorian UTC date.
  eom: d => { const cal = activeCalendar(); const c = ymdIntrinsic(d, cal); if (!c) return NaN;
              const ep = ymdToEpoch(c.year, c.month, daysInMonthOf(c.year, c.month, cal), cal); return ep == null ? NaN : ep; },  // last day of d's month
  age: d => { const cal = activeCalendar(); const dc = ymdIntrinsic(d, cal), tc = ymdIntrinsic(dueDateToday(), cal);
              if (!dc || !tc) return NaN; let a = tc.year - dc.year;
              if (tc.month < dc.month || (tc.month === dc.month && tc.day < dc.day)) a--; return a; },          // whole years from d to today
  weeknum: d => {                                                     // ISO 8601 week number (Gregorian)
    const dt = new Date(Math.round(d) * DAY_MS);
    const day = (dt.getUTCDay() + 6) % 7;                             // Mon=0 … Sun=6
    const thu = new Date(dt.getTime()); thu.setUTCDate(dt.getUTCDate() - day + 3);   // the Thursday of this week
    const jan4 = new Date(utcMs(thu.getUTCFullYear(), 0, 4));
    const w1 = new Date(jan4.getTime()); w1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + 3);  // week 1's Thursday
    return 1 + Math.round((thu - w1) / (7 * DAY_MS));
  },
  asdate:  x => x,
  // logic — not() flips a truth value (nonzero → 0, zero → 1). The NaN guard keeps a
  // failed sub-expression from reading as a verdict; and()/or() are the variadic arm
  // beside min/max inside evalMath.
  not: x => (isNaN(x) ? NaN : (x ? 0 : 1)),
});
// #544: integer GCD (Euclid), inputs rounded + made positive. gcd(n,0)=|n|, gcd(0,0)=0. Shared by
// the gcd/lcm evalMath functions below.
function intGcd(a, b) {
  a = Math.abs(Math.round(a)); b = Math.abs(Math.round(b));
  while (b) { const t = a % b; a = b; b = t; }
  return a;
}
const FN2 = Object.assign(Object.create(null), {
  atan2: Math.atan2, pow: Math.pow, hypot: Math.hypot,
  log: (x, b) => Math.log(x) / Math.log(b),                        // #827: 2-arg log(x, base) — log(1024, 2) = 10 (1-arg log stays base-10 in FN1)
  daysbetween: (a, b) => Math.abs(Math.round(b) - Math.round(a)),  // whole days between two dates
  pctof: (part, whole) => part / whole * 100,                      // part as a percentage of whole (÷0 → ∞)
  pctchange: (from, to) => (to - from) / from * 100,               // percent change from→to (÷0 → ∞)
  wilsonlow:  (wins, games) => wilsonBound(wins, games, false),    // #1311: Wilson 95% CI low bound of wins/games, as a %
  wilsonhigh: (wins, games) => wilsonBound(wins, games, true),     // #1311: ...and the high bound, so 12/20 reads 60% (39-78%)
  // #544 numeric additions (units-adjacent, B4 lane): all pure, calendar-independent.
  gcd: (a, b) => intGcd(a, b),                                     // greatest common divisor (integers)
  lcm: (a, b) => { const g = intGcd(a, b); return g === 0 ? 0 : Math.abs(Math.round(a) * Math.round(b)) / g; }, // least common multiple
  roundto: (x, step) => step === 0 ? x : roundHalfAway(snap15(x / step)) * step + 0,  // round x to the nearest multiple of step
  // #544 date additions (B5 lane). addmonths is calendar-aware (fiction month count + lengths, day
  // clamped like spreadsheet EDATE); workdaysbetween is Mon-Fri, a Gregorian-only concept.
  addmonths: (d, n) => {                                           // shift d by n calendar months, day-clamped
    const cal = activeCalendar(); const c = ymdIntrinsic(d, cal); if (!c) return NaN;
    const mpy = cal ? cal.months.length : 12;
    const total = c.year * mpy + (c.month - 1) + Math.round(n);
    const ny = Math.floor(total / mpy), nm = ((total % mpy) + mpy) % mpy + 1;
    const nd = Math.min(c.day, daysInMonthOf(ny, nm, cal));        // Jan 31 + 1 month = Feb 28/29
    const ep = ymdToEpoch(ny, nm, nd, cal); return ep == null ? NaN : ep;
  },
  workdaysbetween: (a, b) => {                                     // Mon-Fri days in [a, b) (Gregorian, exclusive end)
    const lo = Math.round(Math.min(a, b)), hi = Math.round(Math.max(a, b)), days = hi - lo;
    if (days <= 0) return 0;
    const fw = Math.floor(days / 7); let count = fw * 5;
    const startDow = new Date(lo * DAY_MS).getUTCDay();            // 0=Sun … 6=Sat
    for (let i = fw * 7; i < days; i++) { const dow = (startDow + i) % 7; if (dow !== 0 && dow !== 6) count++; }
    return count;
  },
});
const FN3 = Object.assign(Object.create(null), {
  // Inverse of the component fns: build an epoch from y/m/d. Under a fictional calendar the y the
  // user types is the era-DISPLAY year (matching year() above), so convert to intrinsic then
  // calToEpoch; null (out-of-range for that calendar) → NaN so evalMath fails visibly, not silently.
  date: (y, m, d) => { const cal = activeCalendar(); if (cal) { const ep = calToEpoch(cal.eras.length ? calYearFromEra(y, cal) : y, m, d, cal); return ep == null ? NaN : ep; }
    // Round-trip-validate like parseDueDate: Date.UTC silently overflow-normalizes an impossible
    // date (date(2026,2,30) → Mar 2, date(2025,13,40) → next year), so a bad date would read as a
    // valid one. Reject it (→ NaN → #ERR) instead. (#760)
    const yi = Math.trunc(y), mi = Math.trunc(m), di = Math.trunc(d);
    const ms = utcMs(yi, mi - 1, di), dt = new Date(ms);
    if (dt.getUTCFullYear() !== yi || dt.getUTCMonth() !== mi - 1 || dt.getUTCDate() !== di) return NaN;
    return Math.floor(ms / DAY_MS); },
  clamp: (x, lo, hi) => Math.min(Math.max(x, lo), hi),            // bound x to [lo, hi]
  // #649 moon phase: the fraction 0..1 through a lunar cycle. period = the cycle length in days
  // (29.53 for Earth's moon, or any fantasy value), offset = the epoch-day of a known new moon.
  // 0 = new, 0.5 = full. A bare moonphase(…) pill renders as a moon glyph (see isMoonExpr); wrap
  // it in more math (× 8, floor…) to get the raw number. Multiple moons = multiple calls.
  moonphase: (date, period, offset) => {
    // A zero/NaN period has no cycle to be a fraction of. This returns NaN, but note where that
    // surfaces: the arity dispatch means moonphase(d, 0, 0) still parses, so NaN reaches evalMath's
    // final isNaN gate and the whole expression yields null - the pill does not promote and the
    // brace-attempt cue explains it. It is NOT an #ERR pill (#1169).
    if (!period) return NaN;                                       // period 0/NaN → visible error
    const frac = ((Math.round(date) - Math.round(offset)) / period) % 1;
    return (frac + 1) % 1;                                         // normalize negatives to [0, 1)
  },
});

// ─── math body completion (the { picker, stage 2 — inside a {= …} body) ────────
// The vocabulary the { picker offers once a body commits to math: FN1/FN2/FN3 +
// the variadics + the child roll-ups + MATH_CONSTS + this doc's variables. Pure —
// reads the real tables via closure and the passed `vars` (collectVars output), so
// a new math fn is completable automatically (a drift test pins that). Prefix-match,
// consistent with the other pickers; EMPTY prefix → [] so `{= ` never floods with
// ~70 rows (math mode opens only once you type the first letter — decision A). Each
// item inserts at the caret: a function as `name()` with the caret landing INSIDE the
// parens (caretBack 1), a constant/variable as its bare name. See
// guidance/brace-completion-proposal.md.
const MATH_DATE_FNS = new Set(['year','month','day','weekday','quarter','daysuntil','eom','age',
  'weeknum','asdate','daysbetween','addmonths','workdaysbetween','date','moonphase']);
function mathFnGroup(name) {
  if (/^[a-z]+2[a-z]+$/i.test(name)) return 'fn-conv';   // c2f, km2mi, kmh2mph … (log2/atan2 don't match: no letters after the 2)
  if (MATH_DATE_FNS.has(name)) return 'fn-date';
  return 'fn-core';
}
// The identifier fragment ending at `caret` within a math body — the token being
// typed. null when the caret isn't on a bare identifier (after a number, an operator,
// a bracket, or empty), so a number or operator never opens the menu. Pure.
// One scan-left tokenizer for every body-completion fragment: walk back over `scanRe`
// chars, validate the run against the target grammar's own ref pattern. Shared by
// mathFragmentAt / meterTokenAt so a fix reaches both (#736). Pure.
function tokenLeftOfCaret(text, caret, scanRe, validRe) {
  let i = caret;
  while (i > 0 && scanRe.test(text[i - 1])) i--;
  const token = text.slice(i, caret);
  return validRe.test(token) ? { token, start: i } : null;
}
function mathFragmentAt(body, caret) {
  // Dots consume so a dotted variable fragment (orc.hp) completes as ONE token; the
  // validator still requires an identifier start, so `3.5` never opens a menu.
  const t = tokenLeftOfCaret(body, caret, /[\w.]/, /^[A-Za-z_][\w.]*$/);
  return t ? { prefix: t.token, start: t.start } : null;   // callers read `prefix`
}
// One-line glosses for every math completion (shown in Guided under the signature hint), so a
// completion explains itself the way the top-level { forms do. Terse; the signature `hint` already
// shows the shape. A name missing here just shows no description (the conversions are self-evident
// but included for consistency). The ? help mark links to the entry mathGuideFor picks by group.
const MATH_FN_DESC = {
  // core
  sqrt:'square root', abs:'absolute value', floor:'round down to a whole number', ceil:'round up to a whole number',
  round:'round to the nearest whole number', trunc:'drop the fractional part', sign:'-1, 0 or 1 by sign',
  cbrt:'cube root', exp:'e to the power x', ln:'natural log (base e)', log:'log base 10', log2:'log base 2', log10:'log base 10',
  sin:'sine (radians)', cos:'cosine (radians)', tan:'tangent (radians)', asin:'inverse sine (arcsin)',
  acos:'inverse cosine (arccos)', atan:'inverse tangent (arctan)', atan2:'angle of the point (a, b)',
  deg:'radians to degrees', rad:'degrees to radians', pow:'a raised to the power b', hypot:'length of the hypotenuse',
  gcd:'greatest common divisor', lcm:'least common multiple', roundto:'round to the nearest step',
  clamp:'keep a value within a low and high', pctof:'a as a percent of b', pctchange:'percent change from a to b',
  wilsonlow:'low bound of a wins/games rate (95%)', wilsonhigh:'high bound of a wins/games rate (95%)',
  min:'the smallest of the values', max:'the largest of the values', and:'1 if all are true, else 0',
  or:'1 if any is true, else 0', not:'flip a true/false (1/0)',
  face:'one die of a captured roll: face(c, 1) is the first',
  // aggregates over children
  sum:"add up a property across this point's children", avg:"average a property across children",
  count:"how many children have the property", here:'1 when THIS point matches a search, else 0', words:'count words in a scope (subtree, self, children); words(scope, notes) counts notes too',
  // dates
  year:'the year of a date', month:'the month of a date (1 to 12)', day:'the day of the month', weekday:'the day of the week',
  quarter:'the quarter of the year (1 to 4)', daysuntil:'days from today until a date', daysbetween:'days between two dates',
  age:'whole years from a date to today', eom:'the last day of that month', weeknum:'the ISO week number',
  addmonths:'shift a date by N months', workdaysbetween:'weekdays (Mon to Fri) between two dates',
  date:'build a date from year, month, day', moonphase:'moon phase 0 to 1 for a date', asdate:'show a number as a date',
  // conversions (self-evident, kept for consistency)
  c2f:'celsius to fahrenheit', f2c:'fahrenheit to celsius', km2mi:'kilometers to miles', mi2km:'miles to kilometers',
  m2ft:'meters to feet', ft2m:'feet to meters', cm2in:'centimeters to inches', in2cm:'inches to centimeters',
  kg2lb:'kilograms to pounds', lb2kg:'pounds to kilograms', kmh2mph:'km/h to mph', mph2kmh:'mph to km/h',
  l2gal:'liters to gallons', gal2l:'gallons to liters',
  // constants
  pi:'the constant pi (3.14159...)', e:"Euler's number (2.71828...)", tau:'the constant tau (2 pi)',
  today:"today's date", inf:'infinity', infinity:'infinity',
};
// Which concept-guide entry a math completion's ? opens, by group. Dates go to the dates-in-math
// entry; everything else to the math functions reference; aggregates to the roll-ups entry.
function mathGuideFor(group) {
  if (group === 'fn-date') return 'math-dates';
  if (group === 'agg') return 'rollups';
  if (group === 'const') return 'math';
  return 'math-fns';   // fn-core, fn-conv
}
function mathCompletions(prefix, vars) {
  const lo = (prefix || '').toLowerCase();
  if (!lo) return [];                                    // no empty-prefix flood (decision A)
  const out = [], seen = new Set();
  const match = (n) => n.toLowerCase().startsWith(lo);
  const pushFn = (name, group, hint, guide = mathGuideFor(group)) => {
    if (seen.has(name) || !match(name)) return; seen.add(name);
    out.push({ name, group, insert: name + '()', caretBack: 1, hint, desc: MATH_FN_DESC[name], guide });
  };
  for (const n of Object.keys(FN1)) pushFn(n, mathFnGroup(n), n + '(x)');
  for (const n of Object.keys(FN2)) pushFn(n, mathFnGroup(n), n + '(a, b)');
  for (const n of Object.keys(FN3)) pushFn(n, mathFnGroup(n), n + '(a, b, c)');
  for (const n of ['min','max','and','or']) pushFn(n, 'fn-core', n + '(…)');   // variadics (parser-level, not in the FN tables)
  for (const n of ['sum','avg','count']) pushFn(n, 'agg', n + '(prop)');       // child roll-ups (expandAggExpr)
  pushFn('words', 'agg', 'words(subtree)');
  pushFn('face', 'fn-core', 'face(roll, n)', 'roll-faces');                   // G5: one die of a captured roll (expandAggExpr)
  for (const n of [...Object.keys(MATH_CONSTS), 'today']) {                    // today is dynamic, added by hand
    if (seen.has(n) || (vars && n in vars) || !match(n)) continue; seen.add(n);   // #1695: a declared variable shadows it, so offer the variable
    out.push({ name: n, group: 'const', insert: n, caretBack: 0, hint: 'constant', desc: MATH_FN_DESC[n], guide: 'math' });
  }
  for (const n of Object.keys(vars || {})) {                                   // a document variable (no fixed desc/guide — it's the user's own)
    if (seen.has(n) || !match(n)) continue; seen.add(n);
    // formatVarValue is the ONE var display path (CLAUDE.md), so a variable shows the same
    // precision here as it does as a name candidate in renderBraceMenu (P1).
    out.push({ name: n, group: 'var', insert: n, caretBack: 0, hint: '= ' + formatVarValue(vars[n]), desc: 'a variable you defined', guide: 'variables' });
  }
  const rank = { 'fn-core': 0, 'agg': 1, 'fn-conv': 2, 'fn-date': 3, 'const': 4, 'var': 5 };
  return out.sort((a, b) => (rank[a.group] ?? 9) - (rank[b.group] ?? 9));       // stable → groups cluster for the menu headers
}

// ─── body completion — Phase 2 (search operators, oracle bands, meter props) ───
// The same stage-2 idea as math, for the other form bodies. All pure + Node-testable;
// the vocab sources are passed in (tags/vars/states/propKeys) so the DOM layer gathers
// them. Each inserts mid-body at the caret via braceApply's 'body' path. See
// guidance/brace-completion-proposal.md.

// The search-operator vocabulary lives with parseSearchQuery (single-sourced there —
// SEARCH_IS_VALUES builds the parser's own is: regex, so parser and completion cannot
// drift; the other three arrays are pinned two-directionally against the parser's arms).

// The whitespace-delimited token ending at the caret in a query string (a search term
// legitimately holds `:` `#` `-` `"`, so only a space breaks it). null when empty (right
// after a space / at the start) → no menu, so `{query: ` never floods. Pure.
function searchTokenAt(query, caret) {
  let i = caret;
  while (i > 0 && !/\s/.test(query[i - 1])) i--;
  const token = query.slice(i, caret);
  return token ? { token, start: i } : null;
}
// One-line glosses for the is: structural filters (shown in Guided). The other operator families
// (due:/has:/state:/var:/priority:) complete a value the user already knows, so their group hint is
// description enough; the is: set is the vocabulary worth explaining.
const SEARCH_IS_DESC = {
  done:'finished points', todo:'open to-dos', note:'points that have a note', pill:'points holding any pill',
  random:'re-rollable pills (dice, generators)', failing:'a check that fails', passing:'a check that passes',
  scheduled:'has a start or due date', unscheduled:'has no date', overdue:'past its deadline, not done',
  held:'blocked or waiting in its sequence', leaf:'has no children', parent:'has children',
  collapsed:'collapsed, its children hidden', expanded:'expanded, its children shown', broken:'a link whose target is gone',
  empty:'no text', orphan:'nothing links to it', 'duplicate-title':'title collides with another point',
  'recently-edited':'changed in the last 48 hours',
};
// Complete a single search token against the doc's vocabulary. ctx = {tags, vars, states}
// (plain arrays, gathered by the caller). A field prefix (is:/due:/…) completes its value
// set; a bare word suggests the field prefixes + matching tags; `#foo` completes tags. A
// leading `-` (NOT) is preserved. Pure.
function searchCompletions(token, ctx) {
  ctx = ctx || {};
  const tags = ctx.tags || [], vars = ctx.vars || [], states = ctx.states || [], propKeys = ctx.propKeys || [];
  const neg = token && token[0] === '-';
  const core = neg ? token.slice(1) : token;
  const pre = neg ? '-' : '';
  const out = [];
  // every search completion links to the search-and-filter guide entry; `desc` is optional per item
  const push = (group, body, hint, desc) => out.push({ name: pre + body, group, insert: pre + body, caretBack: 0, hint, desc, guide: 'search-ops' });
  const starts = (s, p) => s.toLowerCase().startsWith(p.toLowerCase());
  if (core[0] === '#') {                                                    // #tag
    const tp = core.slice(1);
    // The half-typed prefix is itself already indexed (node.text was written before the
    // trigger ran), so a count-1 exact match is that self-occurrence, not a real tag —
    // the same rule the dedicated # tag picker ships (#736).
    for (const t of tags) if (starts(t.name, tp) && !(t.count === 1 && t.name === tp)) push('op-tag', '#' + t.name, 'tag');
    return out;
  }
  let m;
  if ((m = /^is:(.*)$/i.exec(core)))       { for (const v of SEARCH_IS_VALUES)      if (starts(v, m[1])) push('op-is', 'is:' + v, 'state / structure', SEARCH_IS_DESC[v]); return out; }
  if ((m = /^(due|start):(.*)$/i.exec(core))) { const f = m[1].toLowerCase(); for (const v of SEARCH_DATE_VALUES) if (starts(v, m[2])) push('op-date', f + ':' + v, 'date'); return out; }
  if ((m = /^priority:(.*)$/i.exec(core))) { for (const v of SEARCH_PRIORITY_VALUES) if (starts(v, m[1])) push('op-prio', 'priority:' + v, 'priority'); return out; }
  if ((m = /^state:(.*)$/i.exec(core)))    { for (const s of states) if (starts(s, m[1])) push('op-state', 'state:' + s.toLowerCase(), 'sequence state'); return out; }
  if ((m = /^var:(.*)$/i.exec(core)))      { for (const v of vars) if (starts(v, m[1])) push('op-var', 'var:' + v.toLowerCase(), 'declares a variable'); return out; }
  // has: offers only keys the query parser can read back: its arm is /^has:([\w][\w-]*)$/
  // and terms split on whitespace, so a spaced key (`max hp`, legal per PROP_KEY_RE) would
  // complete to a token that parses as `has:max` + literal `hp` — a silently wrong search
  // suggested by the app itself (P4). Quoting is no escape: has:"…" hits the generic
  // key:"value" arm as a property literally named `has`. Unparseable keys are excluded.
  if ((m = /^has:(.*)$/i.exec(core)))      { for (const k of propKeys) if (starts(k, m[1]) && /^[\w][\w-]*$/.test(k)) push('op-prop', 'has:' + k, 'has a property'); return out; }
  // bare word → the field prefixes + matching tags (no match → [] → no menu, so plain text terms don't flood)
  for (const f of SEARCH_FIELDS) if (starts(f, core)) push('op-field', f, 'filter');
  for (const t of tags) if (starts(t.name, core) && !(t.count === 1 && t.name === core)) push('op-tag', '#' + t.name, 'tag');
  return out;
}

// {oracle: <band>} — complete the closed likelihood set. Empty prefix → all five (small,
// not a flood). Pure (reads ORACLE_BANDS via closure).
const ORACLE_BAND_DESC = { certain:'almost always yes', likely:'yes more often than no', even:'a 50/50 coin flip', unlikely:'no more often than yes', impossible:'almost always no' };
function oracleCompletions(prefix) {
  const lo = (prefix || '').toLowerCase();
  return ORACLE_BANDS.filter(b => b.label.toLowerCase().startsWith(lo))
    .map(b => ({ name: b.label.toLowerCase(), group: 'oracle', insert: b.label.toLowerCase(), caretBack: 0, hint: b.body, desc: ORACLE_BAND_DESC[b.label.toLowerCase()], guide: 'oracle' }));
}

// {meter: prop/prop} — the identifier token at the caret, and completion over the point's
// OWN property keys (node-local, no doc index). Empty prefix → [] (the token scanner already
// guards that). Pure.
function meterTokenAt(body, caret) {
  // parseMeter's own ref grammar ([A-Za-z][\w-]* — hyphenated property keys are legal).
  return tokenLeftOfCaret(body, caret, /[\w-]/, /^[A-Za-z][\w-]*$/);
}
function meterCompletions(prefix, propKeys) {
  const lo = (prefix || '').toLowerCase();
  if (!lo) return [];
  return (propKeys || []).filter(k => k.toLowerCase().startsWith(lo))
    .map(k => ({ name: k, group: 'op-prop', insert: k, caretBack: 0, hint: 'property', desc: 'a property on this point', guide: 'meter' }));
}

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

function formatEpochDays(n, cal = activeCalendar()) {
  if (!isFinite(n)) return formatMathResult(n);
  const ep = Math.round(n);
  if (cal) {                                     // #527: fictional calendar → its own y-m-d label
    const d = epochToCal(ep, cal);
    if (d) {                                     // (null only on a non-integer, already excluded by round)
      const y = cal.eras.length ? calEraYear(d.year, cal) : d.year;
      return `${y}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
  }
  const d = new Date(ep * 86400000);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${m}-${day}`;
}
function isDateExpr(expr) { return /^\s*asdate\s*\(/i.test(expr || ''); }
// #649: a bare moonphase(…) pill displays its 0..1 result as a moon glyph (like asdate → an ISO
// date). Eight phases; 0 and 1 both land on new. Compose it in a bigger expression to get the number.
const MOON_GLYPHS = ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'];   // new → waxing → full → waning
function moonGlyph(phase) {
  if (!isFinite(phase)) return '#ERR';
  const p = ((phase % 1) + 1) % 1;                                   // normalize to [0, 1)
  return MOON_GLYPHS[Math.round(p * 8) % 8];
}
// Glyph-format only a BARE moonphase call (the whole expression), so composing it for the raw number
// works: moonphase(d, 28, 0) → 🌒, but moonphase(d, 28, 0) * 8 or floor(moonphase(…) * 8) → a number.
// #1572: does this expression CHOOSE a value rather than test one? A ternary or if() answers with
// the branch it picked, so its result is a quantity even when that quantity happens to be 0 or 1 --
// and 0 is the standard "else". Pure and DOM-free so the rule is testable on its own; renderMathPill
// reads it to decide whether a 0/1 may be drawn as a pass/fail glyph.
function isChooserExpr(expr) {
  const e = String(expr || '');
  return e.includes('?') || /\bif\s*\(/i.test(e);
}
function isMoonExpr(expr) { return /^\s*moonphase\s*\(.*\)\s*$/i.test(expr || ''); }
// #983: a BARE convert (the whole expression) rounds for display. Same rule as isMoonExpr above and
// for the same reason: replaceConvert substitutes the converted number back into the expression as
// TEXT before evalMath runs, and the guide promises convert() composes
// ({= convert(weight, kg, lb) * price}) — so rounding anything but a bare call would corrupt the
// arithmetic that follows. A composed expression keeps full precision.
function isConvertExpr(expr) { return /^\s*convert\s*\(.*\)\s*$/i.test(expr || ''); }

// 4 significant figures, not N decimal places. Two decimals reads fine at 289.68 and destroys
// `1 in -> m`, printing 0.03 for 0.0254. Significant
// figures are scale-independent, so a small conversion survives.
//
// Two escapes, both toward MORE precision, never less:
//   * a whole number is already exact and prints plainly (1000 m -> km is `1`, not `1.000`);
//   * a magnitude outside fixed notation would come back as `1.609e+5`, so it falls through to the
//     full-precision formatter rather than rounding away integer digits.
function formatConvertResult(n) {
  if (typeof n !== 'number' || !isFinite(n)) return formatMathResult(n);
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = n.toPrecision(4);
  return /e/i.test(s) ? formatMathResult(n) : s;
}

function formatMathDisplay(v, expr, fmt) {
  // #946: a plain-number result groups thousands (and honors a per-pill fmt); dates/moon are their
  // own display forms and never group.
  return isMoonExpr(expr) ? moonGlyph(v)
    : isDateExpr(expr) ? formatEpochDays(v)
    // #983: the conversion default yields to an explicit per-pill decimals (#946) — that is the user
    // stating a precision. A fmt carrying only a prefix/suffix is not a precision, so it still gets
    // the default, and keeps its affixes.
    // #1175: an explicit SIGFIGS is equally the user stating a precision, so it yields to that too.
    // E.g. convert(12.4, mg, g) defaults to 0.01240 (exactly 4 s.f.) and an
    // author who says 3 s.f. gets 0.0124.
    : (isConvertExpr(expr) && !(fmt && (Number.isInteger(fmt.decimals) || Number.isInteger(fmt.sigfigs) || fmt.time)))
      ? (fmt?.prefix || '') + groupThousands(formatConvertResult(v)) + (fmt?.suffix || '')
    : formatNumDisplay(v, fmt);
}

// #1694: float noise is snapped where it is MADE, relative to the operands that made it, never by
// absolute size at display (that printed Planck's 6.626e-34 as 0). A result under 1e-12 of its
// operands' scale is cancellation dust (0.1+0.2-0.3, sin(pi)); 1e-12 is the 12 s.f. the comparison
// snap in evalMath uses, so a pill and a comparison agree on what is zero.
function noiseSnap(r, scale) {
  return isFinite(scale) && Math.abs(r) <= 1e-12 * Math.abs(scale) ? 0 : r;
}
function snappedSum(vals) {
  return noiseSnap(vals.reduce((a, b) => a + b, 0), vals.reduce((a, b) => a + Math.abs(b), 0));
}

import { formatMathResult, formatCellValue } from '../core/format.mjs';

// #946: DISPLAY-only number formatting — thousands separators by default, plus an optional
// per-pill format (fixed decimals / prefix / suffix). It is NEVER the value written back into
// node.text: formatMathResult stays the canonical, separator-free formatter that table recompute
// serializes (a grouped "840,000" persisted into a cell would stop re-parsing as a number). Used
// only at the render sinks — math + variable pills and base number cells — so a big number reads
// "840,000", a money model "$1,200.00", a mass "12 kg". `fmt` = { decimals?, prefix?, suffix? }.
function groupThousands(s) {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(s);
  if (!m) return s;   // ∞ / NaN / already-formatted → untouched
  return m[1] + m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (m[3] || '');
}
function formatNumDisplay(n, fmt) {
  if (typeof n !== 'number' || !isFinite(n)) return formatMathResult(n);   // ∞ / NaN / non-number
  // #1666: an h:mm display is a different shape, not a precision, so it wins over decimals/sigfigs
  if (fmt?.time) return (fmt.prefix || '') + formatDuration(n) + (fmt.suffix || '');
  let body;
  if (fmt && Number.isInteger(fmt.decimals) && fmt.decimals >= 0 && Math.abs(n) < 1e15) {
    // #1868: round as roundto does (snapped, half away from zero), not toFixed's binary value, so 2.675
    // at 2 decimals shows 2.68 like roundto(2.675, 0.01), and -0.4 at 0 shows 0, not -0. Past 15 digits
    // the snap would itself cut a digit, so toFixed keeps those.
    const d = Math.min(fmt.decimals, 20), p = 10 ** d, s = n * p;
    body = (Math.abs(s) < 1e15 ? roundHalfAway(snap15(s)) / p : n).toFixed(d);
  } else if (fmt && Number.isInteger(fmt.sigfigs)) {
    // #1175: SIGNIFICANT figures, the scale-independent sibling of decimals. Trailing zeros are KEPT
    // (2.5 at 3 s.f. is "2.50") for the same reason an explicit decimals keeps them: the author asked
    // for exactly that many, and in significant figures a trailing zero IS the precision claim.
    body = fmt.sigfigs >= 1 && fmt.sigfigs <= 100 ? n.toPrecision(fmt.sigfigs) : formatMathResult(n);   // a file's fmt record is unchecked; toPrecision throws outside 1..100
    if (/e/i.test(body)) body = formatMathResult(n);   // an exponent is never shown to the user
  } else {
    body = formatMathResult(n);
  }
  return (fmt?.prefix || '') + groupThousands(body) + (fmt?.suffix || '');
}
// Pure: build a lean fmt record from the math dialog's three text fields (or null when all blank),
// so an ordinary math pill carries no fmt. Decimals must be a non-negative integer 0-20.
// #1175: `sigfigs` is a 4th POSITIONAL param so the three existing 3-arg call shapes keep working
// byte-identically. Significant figures and decimal places are alternatives, never a pair: the
// dialogs blank one when the other is typed (`exclusiveWith`), so a record carries at most one.
// If both somehow arrive, DECIMALS WINS and sigfigs is dropped, which preserves every record that
// exists today. That branch is unreachable through the UI; it is belt-and-braces for an imported or
// hand-edited OPML.
// #1666: `time` (the h:mm checkbox) is a 5th positional param for the same reason.
function parseNumFmt(decimals, prefix, suffix, sigfigs, time) {
  const fmt = {};
  const d = String(decimals ?? '').trim();
  if (d !== '') { const n = Number(d); if (Number.isInteger(n) && n >= 0 && n <= 20) fmt.decimals = n; }
  const sf = String(sigfigs ?? '').trim();
  // 1..15: toPrecision accepts 1..100, but past ~15 digits a double is only reporting float noise.
  if (sf !== '' && !Number.isInteger(fmt.decimals)) {
    const n = Number(sf); if (Number.isInteger(n) && n >= 1 && n <= 15) fmt.sigfigs = n;
  }
  const p = String(prefix ?? ''); if (p) fmt.prefix = p;
  const s = String(suffix ?? ''); if (s) fmt.suffix = s;
  if (time === true || time === 'true') fmt.time = true;
  return Object.keys(fmt).length ? fmt : null;
}

// A resolved variable value is a number (formula var) or a string (random pick).
// Use this — not formatMathResult directly — anywhere a varMap value is displayed,
// or a pick's text value renders as "NaN".
function formatVarValue(v) { return typeof v === 'string' ? v : formatNumDisplay(v); }   // #946: group thousands

function mathKey() { return 'x' + Math.random().toString(36).slice(2, 9); }

// ── a roll inside math: {= 1d6 + 2} ────────────────────────────────────────────
// evalMath speaks only numbers, so a dice term is invisible to it. FREEZE the roll (engine-1 feeds
// engine-2): substitute each dice term with its rolled total, leaving props/vars/rollups symbolic so
// they stay LIVE. The frozen expression is stored on the math record, so a re-render never re-rolls
// (a math pill recomputes every paint) — only a click re-rolls, exactly like a dice pill. Owner
// decision: a math pill that contains a roll behaves like a dice pill (freeze + click to re-roll);
// {= sum(cost)} with no roll stays live. Deep pass, the two-engine seam.
// A dice term (1d6, d20, 2d6!, 4d6kh3), anchored so a variable named d6 or a word ...d6 is not eaten.
const MATH_DICE_RE = new RegExp('(?<![\\w.])' + DICE_TERM_SRC);   // #1831: parseDice's own term, so {= 3d6>4} counts successes as {3d6>4} does
function mathHasDice(expr) { return new RegExp(MATH_DICE_RE.source, 'i').test(String(expr == null ? '' : expr)); }
// One roll of a single dice term → its total, or null if it doesn't parse.
function rollDiceTerm(term) {
  const parsed = parseDice(term, collectVars());
  return parsed ? rollParsed(parsed).total : null;
}
// Substitute every dice term with its parenthesized rolled total; non-dice text (props, vars, sum(),
// operators) is untouched, so {= 1d6 + STR} freezes only the die and STR stays live. Pure-ish (rolls
// via the session RNG, seedable in tests).
function freezeDiceInExpr(expr) {
  return String(expr == null ? '' : expr).replace(new RegExp(MATH_DICE_RE.source, 'gi'), (m) => {
    const total = rollDiceTerm(m);
    return total === null ? m : '(' + total + ')';
  });
}
// Freeze the dice in `expr` and evaluate it: a number, or null when it does not compute.
function diceMathRoll(expr, vars) {
  const v = evalMath(expandAggExpr(freezeDiceInExpr(expr), null), vars);
  return v !== null && Number.isFinite(v) ? v : null;
}
// #1790: a {= …} nested in a template evaluates the way the top-level pill does: rollups against the
// host point, then (only when that fails) the dice frozen, in makeMathResult's order so simulate(N, 2d6, …)
// keeps its dice argument. Returns the pill's display text, or null when it does not compute.
function evalMathLikePill(expr, node, vars) {
  let v = evalMath(expandAggExpr(expr, node, vars), vars);
  if (v === null && mathHasDice(expr)) v = evalMath(expandAggExpr(freezeDiceInExpr(expr), node, vars), vars);
  return v === null ? null : formatMathDisplay(v, expr);
}
function makeMathResult(expr, scope = null) {
  // A dice-bearing math expr that evalMath cannot parse ({= 1d6+2}) is a GENERATIVE math pill: freeze
  // the roll, store the frozen expression, evaluate that. Built only when the NORMAL parse below fails
  // (so simulate(N, 2d6, …), whose dice is a resolved function argument, stays a normal pill). Promotes
  // iff the frozen form evaluates or carries a render-recomputable aggregate — lockstep with classify.
  const genPill = () => {
    if (!mathHasDice(expr)) return null;
    const rolled = freezeDiceInExpr(expr);
    const gv = evalMath(expandAggExpr(rolled, null), scope || collectVars());
    if (gv !== null) return { key: mathKey(), expr, gen: true, rolled, result: formatMathDisplay(gv, expr), fmt: undefined };
    if (/\b(?:sum|avg|count|min|max|words)\s*\(/i.test(expr)) return { key: mathKey(), expr, gen: true, rolled, result: '#ERR', fmt: undefined };
    return null;
  };
  // expandAggExpr keeps {= sum(prop)} valid at creation (no render node → empty
  // children → 0); renderMathPill recomputes against the real children on render.
  // `scope` is the variable map to VALIDATE against at creation. Default = doc vars, but the
  // promotion path passes the node's inherited scope (own + ancestor props, #460/#461) so a
  // {= STR + 2} pill on a point that only sees STR through a prop / an ancestor still promotes
  // instead of staying raw text — parity with how renderMathPill will evaluate it.
  const v = evalMath(expandAggExpr(expr, null), scope || collectVars());
  if (v === null) {
    const gen = genPill();
    if (gen) return gen;
    // #889: a deterministic conversion error (cross-dimension convert) still creates the pill so it
    // renders a loud #ERR on every path (renderMathPill recomputes and surfaces #ERR with its reason);
    // a plain parse failure (prose like {= not math}) returns null and stays literal. Lockstep with
    // classifyBraceBody's {= } arm via the shared mathPrepassErrs.
    if (mathPrepassErrs(expr)) return { key: mathKey(), expr, result: '#ERR', fmt: undefined };
    // #1319: a COMPOSED rollup ({= round(100*sum(a)/sum(b))}) evaluates to NaN → null HERE (no render node,
    // so its aggregates are empty → 0, and dividing by that 0 sum poisons the whole expression) yet computes
    // fine against the live node in renderMathPill. Create the pill so render recomputes it against the
    // real children (or surfaces a loud #ERR). Lockstep with classifyBraceBody's {= } arm.
    if (/\b(?:sum|avg|count|min|max|words)\s*\(/i.test(expr)) return { key: mathKey(), expr, result: '#ERR', fmt: undefined };
    return null;
  }
  return { key: mathKey(), expr, result: formatMathDisplay(v, expr), fmt: isMoonExpr(expr) ? 'moon' : isDateExpr(expr) ? 'date' : undefined };
}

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
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

// ─── distribution readout (the 2026-08 panel: "run this pill N times, show the odds") ───
// Extends the estimate lane's Monte-Carlo idea to the categorical/discrete generators (dice pool, deck,
// grammar, roll). distReadout is the pure, deterministic reducer the peek renders and the tests pin:
// N sampled outcomes → a NUMERIC histogram (per-value bars, or bucket via sparkline when wide) or a
// CATEGORICAL frequency table. sampleGenerator re-runs the SAME cores the live pill rolls with, never
// mutating it. Inclusive chance helpers (>= / <=) power "P(2+ successes)". Pure / DOM-free.
const DIST_BAR_MAX = 24;   // discrete numeric rows (or top categorical rows) before bucketing / capping
function distReadout(outcomes) {
  const arr = Array.isArray(outcomes) ? outcomes : [];
  const n = arr.length;
  if (!n) return { kind: 'empty', n: 0 };
  const nums = arr.filter(x => typeof x === 'number' && Number.isFinite(x));
  if (nums.length === n) {                                  // NUMERIC (dice sum / success count)
    const sm = distSummary(nums);
    const distinct = new Set(nums);
    let bars = null, discrete = false;
    if (distinct.size <= DIST_BAR_MAX) {                    // one row per value, ascending
      const counts = new Map();
      for (const v of nums) counts.set(v, (counts.get(v) || 0) + 1);
      bars = [...counts.keys()].sort((a, b) => a - b).map(v => ({ value: v, count: counts.get(v), pct: counts.get(v) / n * 100 }));
      discrete = true;
    }                                                       // else: caller falls back to sparkline(nums, 11)
    return { kind: 'numeric', n, mean: sm.mean, min: Math.min(...nums), max: Math.max(...nums),
             p5: sm.p5, p50: sm.p50, p95: sm.p95, discrete, bars };
  }
  const counts = new Map();                                 // CATEGORICAL (deck / grammar / roll)
  for (const x of arr) { const k = String(x); counts.set(k, (counts.get(k) || 0) + 1); }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const rows = sorted.slice(0, DIST_BAR_MAX).map(([outcome, count]) => ({ outcome, count, pct: count / n * 100 }));
  return { kind: 'categorical', n, distinct: sorted.length, rows, moreKinds: sorted.length - rows.length };
}
// Inclusive tail probabilities as a PERCENTAGE (0..100), for the peek's "chance >= N" / "<= N" field.
// Inclusive (not the estimate lane's strict distChanceOver) because a game question is "2 OR MORE".
function distChanceAtLeast(outcomes, t) {
  const xs = (outcomes || []).filter(x => typeof x === 'number' && Number.isFinite(x));
  if (!xs.length || !Number.isFinite(Number(t))) return null;
  let n = 0; for (const x of xs) if (x >= t) n++;
  return n / xs.length * 100;
}
function distChanceAtMost(outcomes, t) {
  const xs = (outcomes || []).filter(x => typeof x === 'number' && Number.isFinite(x));
  if (!xs.length || !Number.isFinite(Number(t))) return null;
  let n = 0; for (const x of xs) if (x <= t) n++;
  return n / xs.length * 100;
}

// ─── #1298: combinatorial probability + Monte-Carlo, as COMPOSABLE evalMath scalars ───
// The engine's dice probability is uniform (WITH replacement), but many real questions are
// draw-WITHOUT-replacement (a land count by turn N) or simulate-a-condition. Both are pure and slot into {= …} beside chanceover as a number you keep in
// the text and compute with (engine-2); simulate reuses the generative dice engine (engine-1).

// Natural log of Γ(x) via the Lanczos approximation (g=7). Overflow-safe: hypergeom over a 60-card
// deck already needs C(60,10) ≈ 7.5e10, and larger populations overflow a direct factorial, so the
// probabilities are summed in log space. Accurate to ~1e-13 for x > 0, all hypergeomAtLeast needs.
function lgamma(x) {
  const g = 7, c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);  // reflection
  x -= 1;
  let a = c[0]; const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
// ln C(n, k) in log space; -Infinity (→ exp = 0, an impossible term) when k is out of [0, n].
function lnChoose(n, k) { return (k < 0 || k > n) ? -Infinity : lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1); }

// P(X >= atleast) as a PERCENTAGE (0..100) for X ~ Hypergeometric(pop, successes, draws): the odds of
// drawing AT LEAST `atleast` of the `successes` good items when you take `draws` from a `pop` without
// replacement (lands by turn N, the antidote before the poison). Args rounded to ints and validated;
// null on nonsense (K>N, negatives, draws>pop) so the call stays literal → #ERR, never a confidently
// wrong number (P4). PERCENTAGE to match chanceover, so the two odds functions read the same way.
function hypergeomAtLeast(pop, successes, draws, atleast) {
  const N = Math.round(pop), K = Math.round(successes), n = Math.round(draws), k0 = Math.round(atleast);
  if (![N, K, n, k0].every(Number.isFinite)) return null;
  if (N < 0 || K < 0 || n < 0 || K > N || n > N) return null;         // impossible draw
  const lo = Math.max(k0, 0, n - (N - K));                            // smallest achievable count >= atleast
  const hi = Math.min(K, n);                                          // largest achievable count
  if (lo > hi) return 0;                                              // atleast beyond the max achievable
  if (k0 <= Math.max(0, n - (N - K))) return 100;                     // #1869: certain; the sum drifts to 99.999…
  const lnDen = lnChoose(N, n);
  let p = 0;
  for (let k = lo; k <= hi; k++) p += Math.exp(lnChoose(K, k) + lnChoose(N - K, n - k) - lnDen);
  return Math.min(100, Math.max(0, p * 100));
}

// #1311: a Wilson score confidence-interval bound for an empirical proportion wins/games, as a
// PERCENTAGE at 95% confidence — so a matchup win rate reads "55% (39-78%)" instead of a bare
// percentage that can't tell a real edge from noise at small n. Closed form,
// the trustworthy small-sample interval (unlike the naive Wald, it never runs past 0 or 100 and
// behaves at k=0/k=n). NaN on nonsense (n<=0, k out of [0,n]) so evalMath surfaces #ERR, not a wrong
// number. `hi` picks the upper bound. Wired as the FN2 pair wilsonlow(k,n)/wilsonhigh(k,n).
function wilsonBound(k, n, hi) {
  const wins = Math.round(k), games = Math.round(n);
  if (!Number.isFinite(wins) || !Number.isFinite(games) || games <= 0 || wins < 0 || wins > games) return NaN;
  const z = 1.959963984540054;                                         // two-sided 95%
  const p = wins / games, z2 = z * z, denom = 1 + z2 / games;
  const center = (p + z2 / (2 * games)) / denom;
  const margin = (z / denom) * Math.sqrt(p * (1 - p) / games + z2 / (4 * games * games));
  return Math.min(100, Math.max(0, (hi ? center + margin : center - margin) * 100));
}

// The share of a Monte-Carlo outcome array satisfying `value <op> t`, as a PERCENTAGE — the reducer
// behind simulate(). General over the six comparators (the same set the dice-pool success test uses),
// so a simulate can ask any of them; non-finite outcomes dropped, null on an empty sample / bad t.
function simulateChance(outcomes, op, t) {
  const xs = (outcomes || []).filter(x => typeof x === 'number' && Number.isFinite(x));
  const th = Number(t);
  if (!xs.length || !Number.isFinite(th)) return null;
  const test = op === '>=' ? v => v >= th : op === '>' ? v => v > th
             : op === '<=' ? v => v <= th : op === '<' ? v => v < th
             : op === '!=' ? v => v !== th : v => v === th;          // '==' and '=' → equality
  let n = 0; for (const x of xs) if (test(x)) n++;
  return n / xs.length * 100;
}
const SIM_MAX = 20000;   // Monte-Carlo trials cap: ~±0.35% std error at p=.5.
// Work cap for one simulate(): trials x dice rolled per trial. rollParsed costs ~1 us a die, so
// one evaluation stays near half a second at the top (20000 trials of 25d6), paid once per input since
// _simMemo holds the result; above it the call is #ERR (999d6! x 20000 froze the tab for 26 s).
const SIM_WORK_MAX = 500000;
// Expected dice rolled per trial: an exploding dN rolls N/(N-1) on average (parseDice refuses an exploding d1).
function simDiceCost(terms) {
  let n = 0;
  for (const t of terms) if (t.kind === 'dice') n += t.count * (t.exploding ? Math.min(100, t.sides / (t.sides - 1)) : 1);
  return n;
}
// simulate() results by call text + resolved terms: a pure function of its key, so no doc reset.
const _simMemo = new Map();
// FNV-1a of a string → uint32, to seed a simulate() from its own call text so the answer is STABLE
// across renders (a probability in your doc must not flicker) and decorrelated per distinct call.
function hashSeedStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// Sample a generator N times → an outcome array (numbers for dice, strings otherwise). Uses the same
// pure cores the live pill rolls with, but never touches its state: dice/grammar re-run purely; a deck
// samples a THROWAWAY fresh record per trial (never the live pill's bag); roll picks from a cached pool.
function sampleGenerator(kind, def, N, ctx = {}) {
  const n = (N | 0) || EST_N;
  const out = new Array(n);
  if (kind === 'dice') {
    const terms = parseDice(def.expr, ctx.vars || {});
    if (!terms) return null;
    for (let i = 0; i < n; i++) out[i] = rollParsed(terms).total;
    return out;
  }
  if (kind === 'grammar') {
    for (let i = 0; i < n; i++) { const s = runGrammar(def.def, def.origin, ctx.rules || null, ctx.vars || null); if (s == null) return null; out[i] = s; }
    return out;
  }
  if (kind === 'deck') {
    for (let i = 0; i < n; i++) { const rec = makeSeqGen(def.mode, def.items, undefined, def.count); out[i] = rec ? rec.result : ''; }
    if (out[0] == null) return null;
    return out;
  }
  if (kind === 'roll') {
    const hits = ctx.hits || (ctx.root ? queryHits(def.expr, ctx.root, def.hostId) : null);
    if (!hits) return null;
    if (!hits.length) return [];
    for (let i = 0; i < n; i++) out[i] = pickOneHit(hits);
    return out;
  }
  return null;
}

// {mean, p5, p50, p95} of a sample array (non-finite values dropped), or null.
// The sum runs over the SORTED array, which is not incidental: float addition is not associative,
// so summing in input order instead shifted the mean in its last bits (measured: 0.17723084039575354
// against 0.1772308403957733). Harmless numerically, but it would have moved a rendered readout for
// no reason, so the order is preserved deliberately rather than by luck.
function distSummary(samples) {
  if (!samples || !samples.length) return null;
  const xs = Array.prototype.filter.call(samples, Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return null;
  let s = 0; for (const x of xs) s += x;
  return { mean: s / xs.length, p5: quantileSorted(xs, 0.05), p50: quantileSorted(xs, 0.5), p95: quantileSorted(xs, 0.95) };
}

// A pure-string unicode histogram of a sample array (the export-safe inline viz).
// Buckets the p1..p99 mass into `buckets` bars mapped to the ▁..█ ramp.
function sparkline(samples, buckets = 20) {
  if (!samples || !samples.length) return '';
  const xs = samples.filter(Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return '';
  const qi = (p) => xs[Math.min(xs.length - 1, Math.max(0, Math.round((xs.length - 1) * p)))];
  const lo = qi(0.01), hi = qi(0.99);
  if (!(hi > lo)) return SPARK_RAMP[SPARK_RAMP.length - 1];   // a spike (constant) → one full bar
  const counts = new Array(buckets).fill(0);
  for (const x of xs) {
    if (x < lo || x > hi) continue;
    let b = Math.floor((x - lo) / (hi - lo) * buckets);
    if (b >= buckets) b = buckets - 1; else if (b < 0) b = 0;
    counts[b]++;
  }
  const max = Math.max(...counts);
  if (max === 0) return '';
  return counts.map(c => SPARK_RAMP[Math.min(7, Math.round(c / max * 7))]).join('');
}

// sparkline's drawn twin, for the screen; text exports keep the blocks. A smoothed density of the
// samples, everything in 0..1, with the three numbers distHeadline prints. Pure.
const CURVE_BINS = 32;
function distCurve(samples) {
  const sm = distSummary(samples);
  if (!sm) return null;
  const xs = Array.prototype.filter.call(samples, Number.isFinite).sort((a, b) => a - b);
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - sm.mean) ** 2, 0) / xs.length);
  const spread = Math.min(sd, (quantileSorted(xs, 0.75) - quantileSorted(xs, 0.25)) / 1.34 || sd);
  // Past the middle 99% only far enough for a tail to fade: one freak sample must not squash the rest.
  const lo = Math.max(xs[0], quantileSorted(xs, 0.005) - 0.7 * spread), hi = Math.min(xs[xs.length - 1], quantileSorted(xs, 0.995) + 0.7 * spread), w = hi - lo;
  if (!(w > 0)) return { ys: [], p5: 0.5, mean: 0.5, p95: 0.5 };   // one certain value: a line, no spread
  const at = v => Math.min(1, Math.max(0, (v - lo) / w)), n = CURVE_BINS, counts = new Array(n).fill(0);
  for (const x of xs) if (x >= lo && x <= hi) counts[Math.min(n - 1, Math.floor(at(x) * n))]++;
  // Silverman's rule, widened: at this size a wobble from 1000 samples reads as a feature.
  const h = Math.max(0.6, 1.5 * spread * xs.length ** -0.2 / w * n), r = Math.min(n - 1, Math.ceil(3 * h));
  const ys = counts.map((_, i) => {
    let s = 0;
    for (let d = -r; d <= r; d++) {
      const k = i + d;   // reflected at the ends, so an even spread stays level to its edge
      s += counts[k < 0 ? -k - 1 : k >= n ? 2 * n - k - 1 : k] * Math.exp(-0.5 * (d / h) ** 2);
    }
    return s;
  });
  const max = Math.max(...ys);
  return { ys: ys.map(y => y / max), p5: at(sm.p5), mean: at(sm.mean), p95: at(sm.p95) };
}
// The curve as SVG markup: the 90% range shaded, a line at the average. Attributes, not classes, so it
// draws the same wherever the pill's markup is carried.
function distCurveSvg(samples) {
  const c = distCurve(samples);
  if (!c) return '';
  const n = c.ys.length, X = x => (1 + 46 * x).toFixed(1), Y = y => (15 - 13 * y).toFixed(1);
  const yAt = x => { if (!n) return 1; const i = Math.min(n - 1, Math.max(0, x * n - 0.5)), a = Math.floor(i); return c.ys[a] + ((c.ys[a + 1] ?? c.ys[a]) - c.ys[a]) * (i - a); };
  const run = (a, b) => `M${X(a)},15 L` + [a, ...c.ys.map((_, i) => (i + 0.5) / n).filter(x => x > a && x < b), b].map(x => `${X(x)},${Y(yAt(x))}`).join(' ') + ` ${X(b)},15`;
  const pen = 'stroke="currentColor" vector-effect="non-scaling-stroke"';
  return '<svg class="est-curve" width="3.2em" height="1.07em" viewBox="0 0 48 16" aria-hidden="true">'
    + (n ? `<path d="${run(0, 1)}" fill="currentColor" fill-opacity=".16"/><path d="${run(c.p5, c.p95)}" fill="currentColor" fill-opacity=".36"/>`
         + `<path d="${run(0, 1)}" fill="none" ${pen} stroke-width="1.1" stroke-linejoin="round"/>` : '')
    + `<path d="M${X(c.mean)},15 V${Y(yAt(c.mean))}" ${pen} stroke-width="1.5"/></svg>`;
}

// Shared number formatter (concise, finite-safe) so the pill, preview and export
// agree on how a mean/percentile reads.
// An estimate's number, ready to put in front of a client (#1115): large values group thousands
// (`700,000`, never `7.00e+5`) via the shared formatNumDisplay, which also brings the `fmt` record
// ({decimals, prefix, suffix}) the math pill and base columns use.
//
// Kept deliberately: the SMALL-number scientific branch (|x| < 0.001), where 1.2e-7 is readable and
// 0.00000012 is not; and the adaptive default decimals (2 below 10, 1 below 1000, else 0), which is
// what makes `5 (4.1 – 5.9)` read well. An explicit fmt.decimals overrides that.
function estNumFmt(x, fmt) {
  if (!Number.isFinite(x)) return x > 0 ? '∞' : x < 0 ? '-∞' : 'NaN';
  // THE EXPLICIT FORMAT IS CHECKED FIRST, and that ordering is load-bearing (#1177): the magnitude
  // escape below would otherwise ignore a perfectly reasonable `decimals: 2` on 0.253.
  if (fmt && ((Number.isInteger(fmt.decimals) && fmt.decimals >= 0) || Number.isInteger(fmt.sigfigs) || fmt.time))
    return formatNumDisplay(x, fmt);
  const a = Math.abs(x);
  // ONE rule below 1 (#1177): three significant figures, trailing zeros trimmed. `toFixed(2)` only
  // carries three significant figures once |x| >= 1, so it would print 0.0124 as `0.01` and a
  // `{0.00212 to 0.00294}` as `0 (0 – 0)`.
  //
  // `String(+…)` is the trim: the DEFAULT path trims (`5`, never `5.00`), while an explicit
  // decimals/sigfigs keeps its zeros because the author asked for exactly that many (#1115 / #1175).
  //
  // The scientific tail is deliberate: #1115 pins `estNumFmt(0.00000012)` as scientific ("a genuinely
  // tiny number stays scientific"), and String(+(1.2e-7).toPrecision(3)) is still `1.2e-7`.
  if (a !== 0 && a < 1) return (fmt?.prefix || '') + String(+x.toPrecision(3)) + (fmt?.suffix || '');
  // Otherwise keep the adaptive default AND its trailing-zero trim: `String(+x.toFixed(2))` is what
  // makes a small estimate read `5 (4.1 – 5.9)` rather than `5.00 (4.10 – 5.90)`. formatNumDisplay's
  // decimals path would lose the trim, so group and affix it here instead.
  const trimmed = String(+x.toFixed(a < 10 ? 2 : a < 1000 ? 1 : 0));
  return (fmt?.prefix || '') + groupThousands(trimmed) + (fmt?.suffix || '');
}

// The `mean (p5 – p95)` headline, in ONE place, so a format threads through every caller at once.
function distHeadline(sm, fmt) {
  return sm ? `${estNumFmt(sm.mean, fmt)} (${estNumFmt(sm.p5, fmt)} – ${estNumFmt(sm.p95, fmt)})` : null;
}

// "mean (p5 – p95) ▁▂▄▆█…" — the frozen headline display. Pure + export-safe.
function formatDist(samples, fmt) {
  const sm = distSummary(samples);
  if (!sm) return '#ERR';
  return `${distHeadline(sm, fmt)} ${sparkline(samples, 11)}`;
}

// Sniff a {…} body that should promote to an estimate pill: an uncertain
// CONSTRUCTOR — `lo to hi`, normal( ), uniform( ). (sum/avg rollups are authored
// via the @estimate dialog, so a bare {sum(cost)} never silently diverges from the
// {= sum(cost)} deterministic-math form.) `vars` (SR-7 / #876) lets a constructor's
// bounds be declared variables (`{cost_low to cost_high}`); parseUncertain(b, vars) is
// the real gate, so an unknown word never promotes regardless of the sniff. Returns the
// trimmed expr, or null.
// #952: a body that USES a distribution variable in an expression ({cost * 2}) is an uncertain
// expression even with no `to` / normal( / uniform( of its own — the uncertainty comes from the
// name. A body that is JUST the name is deliberately excluded: {cost} is a variable REFERENCE and
// renders as one (P1, one display for one thing), so it must fall through to the bare-name branch
// rather than becoming an anonymous estimate pill that drops the name.
function usesDistVar(body, vars) {
  const b = String(body || '').trim();
  if (!b || !varDistsOf(vars)) return false;
  if (/^[a-z_]\w*$/i.test(b)) return false;
  return (b.toLowerCase().match(/[a-z_]\w*/g) || []).some(id => !!varDistRec(vars, id));
}

function estParts(body, vars = null) {
  const b = String(body || '').trim();
  const low = b.toLowerCase();
  // The digit requirement is dropped: parseUncertain is the truth (a `to` form with
  // unknown/non-variable words fails there), so a var-driven `{lo to hi}` can promote.
  const sniff = /\bto\b/.test(low) || /^(normal|uniform)\s*\(/.test(low) || usesDistVar(b, vars);
  if (!sniff) return null;
  return parseUncertain(b, vars) ? b : null;
}

function estKey() { return 'u' + Math.random().toString(36).slice(2, 9); }

// Build an estimate record from an uncertain expression, or null if it won't parse.
// The record is tiny — {key, expr, seed}; the distribution is re-derived on render.
// `vars` (SR-7 / #876) lets the expression reference declared variables and still validate.
function makeEstRoll(input, vars = null) {
  const expr = String(input || '').trim();
  if (!expr || !parseUncertain(expr, vars)) return null;
  return { key: estKey(), expr, seed: estNewSeed() };
}

// Display-mode estimate pill. Re-samples from {expr, seed} against the render node
// (cookieNode) so Phase-2 sum/avg(prop) rollups stay live as children change. The
// aria-label is the mean±CI text; the sparkline is decorative (aria-hidden) — P3.
function renderEstPill(key, e) {
  if (!e) return `<span class="est-pill est-bad" data-key="${escQ(key)}" aria-label="Estimate (missing data)">≈ ?</span>`;
  // The render-set variable map: POSITIONAL, like every other pill (#767 / Stage B). An estimate
  // referencing a redeclared name has to read the nearest declaration ABOVE it, the same rule its
  // neighbours follow (#952). renderVarMap defaults to globalVarMap outside a node render, so nothing loses scope.
  const vmap = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap || globalVarMap;
  const samples = sampleUncertain(e.expr, EST_N, e.seed, cookieNode, vmap);
  const sm = samples && distSummary(samples);
  const fmt = e.fmt || null;   // #1115: same {decimals, prefix, suffix} record a math pill carries
  if (!sm) {
    return `<span class="est-pill est-err" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Invalid expression. Click to edit" data-recipe="Invalid expression"`
      + ` aria-label="Estimate ${escQ(e.expr)} shows #ERR. Click to edit">`
      + `<span class="est-ico" aria-hidden="true"><i class="fa-solid fa-wave-square"></i></span>`
      + `<span class="est-expr">${escHtml(e.expr)}</span>`
      + `<span class="est-summary">#ERR</span>`
      + `<span class="est-edit" role="button" tabindex="-1" aria-label="Edit estimate" title="Edit estimate"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  const headline = distHeadline(sm, fmt);
  return `<span class="est-pill" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Uncertain estimate. Click to re-sample" data-recipe="${escQ(`${e.expr} ≈ ${headline}`)}"`
    + ` aria-label="Estimate ${escQ(e.expr)}: mean ${escQ(headline)}. Click to re-sample">`
    + `<span class="est-ico" aria-hidden="true"><i class="fa-solid fa-wave-square"></i></span>`
    + `<span class="est-expr">${escHtml(e.expr)}</span>`
    + `<span class="est-eq">≈</span>`
    + `<span class="est-summary">${escHtml(headline)}</span>`
    + `<span class="est-spark" aria-hidden="true">${distCurveSvg(samples)}</span>`
    + `<span class="est-edit" role="button" tabindex="-1" aria-label="Edit estimate" title="Edit estimate"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

const EST_CHIPS = [
  { label:'to',        insert: el => insertAndSelect(el, '', '5 to 10', '') },
  { label:'normal()',  insert: el => insertAndSelect(el, 'normal(', '8, 2', ')') },
  { label:'uniform()', insert: el => insertAndSelect(el, 'uniform(', '0, 10', ')') },
  { label:'sum()',     insert: el => insertAndSelect(el, 'sum(', 'cost', ')') },
  { label:'avg()',     insert: el => insertAndSelect(el, 'avg(', 'cost', ')') },
];

function openEstimateDialog({ title, submitLabel, expr = '', existing = null, node = null, onResult }) {
  // #1115: the format of the estimate being edited, so the dialog opens showing what is set.
  const curFmt = (existing && node?.est?.find(x => x.key === existing)?.fmt) || null;
  const dlgVars = collectVars();   // SR-7: preview/validate/build against the doc's declared variables
  openInsertDialog({
    icon: { fa:'fa-solid fa-wave-square', fb:'≈' },
    title: title || 'Estimate (uncertain value)',
    submitLabel: submitLabel || 'Add',
    fields: [
      { key:'expr', label:'Uncertain value', placeholder:'e.g. 5 to 10  ·  normal(8, 2)  ·  sum(cost)', value: expr, chips: [...EST_CHIPS, ...propKeyChips()],   // #1281 residual: pick a property key; sum/avg are dialog-only (estParts rejects them), which is why they are shown HERE and not on the @ card
        hint:'An uncertain value: a 90% range lo to hi, normal(mean, sd) or uniform(lo, hi). Reference declared variables and combine with + − × ÷. Shown as the average (low – high) with its curve; click to re-sample. The concept guide covers how estimates combine.',
        // Takes the VALUE as its first parameter, like every other preview in the file: the shared
        // runner passes `f.preview(inp.value, all)` (#1178).
        preview: (v, all) => {
          const ex = (v || '').trim();
          if (!ex) return '';
          if (!parseUncertain(ex, dlgVars)) return `<span class="io-preview-bad">Not a valid uncertain expression</span>`;
          return withHostScope(node, () => {   // so a sum(prop) preview resolves against this point's children
            const samples = sampleUncertain(ex, EST_N, 0x9e3779b9, cookieNode, dlgVars);  // fixed preview seed → stable while typing
            const sm = samples && distSummary(samples);
            if (!sm) return `<span class="io-preview-bad">No finite samples</span>`;
            // The format fields sit just beneath, so honour them.
            const f = parseNumFmt(all?.decimals, all?.prefix, all?.suffix, all?.sigfigs, all?.time);
            // renderEstPill's own display functions, so the two cannot diverge (#1115). Not the pill
            // itself: its pencil would do nothing inside a dialog.
            return `<span class="est-preview">${escHtml(distHeadline(sm, f))} `
              + `<span class="est-preview-spark">${distCurveSvg(samples)}</span></span>`;
          });
        } },
      // #1115: the same three fields the math pill and base columns already use, verbatim, so a
      // costing memo can read £700,000 instead of 7.00e+5. Deliberately NOT a new format model --
      // parseNumFmt gives the identical {decimals, prefix, suffix} record, currency is a prefix and
      // a percent is a suffix.
      {
        key: 'decimals',
        label: 'Decimal places',
        value: (curFmt && Number.isInteger(curFmt.decimals)) ? String(curFmt.decimals) : '',
        placeholder: 'auto (e.g. 2 for money)',
        exclusiveWith: 'sigfigs',
        hint: 'How many digits after the point. Blank rounds automatically; big numbers always group thousands.',
      },
      {
        key: 'sigfigs',
        label: 'Significant figures',
        value: (curFmt && Number.isInteger(curFmt.sigfigs)) ? String(curFmt.sigfigs) : '',
        placeholder: 'e.g. 3',
        hint: 'Digits that count, ignoring leading zeros. Unlike decimal places it holds across scales: 3 gives 0.0124 and 1,240. An alternative to decimal places, not an addition.',
        exclusiveWith: 'decimals',
      },
      {
        key: 'prefix',
        label: 'Prefix',
        value: (curFmt && curFmt.prefix) || '',
        placeholder: 'e.g. £',
      },
      {
        key: 'suffix',
        label: 'Suffix',
        value: (curFmt && curFmt.suffix) || '',
        placeholder: 'e.g. kg or %',
      },
      { key: 'time', type: 'checkbox', label: 'Show as hours and minutes (h:mm)', value: !!(curFmt && curFmt.time),
        hint: 'Reads a number of hours as a duration: 2.0833 shows as 2:05. Type durations as 1:15 in a property and they total as hours.' },
    ],
    validate: v => !!(v.expr && parseUncertain(v.expr, dlgVars)),
    onSubmit: v => {
      const rec = makeEstRoll(v.expr, dlgVars);
      // #1115: attach the format, using the SAME parser the math dialog uses. A lean record or
      // nothing at all, so an ordinary estimate carries no fmt and round-trips unchanged.
      if (rec) { const f = parseNumFmt(v.decimals, v.prefix, v.suffix, v.sigfigs, v.time); if (f) rec.fmt = f; }
      if (!rec) return;
      if (existing) rec.key = existing;
      onResult(rec);
    },
  });
}

// Re-sample an estimate in place (click handler): a fresh seed, new draws.
function rerollEst(node, key) {
  const e = node?.est?.find(x => x.key === key);
  if (!e) return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  e.seed = estNewSeed();
  markDirty();
  const sm = (() => { const s = sampleUncertain(e.expr, EST_N, e.seed, node, collectVars()); return s && distSummary(s); })();
  announce(sm ? `${e.expr} re-sampled: ${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : `${e.expr} re-sampled`);
  logRoll(node, e.expr, sm ? `${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : '');   // #918
  const el = repaintAfterRoll(node);   // full-render when the roll logged, so the log shows live
  // #1109: a re-sample changes a number OTHER points read (a {= percentile(x, 90)} elsewhere, a
  // rollup over this subtree). repaintAfterRoll only covers this node unless the roll logged, so
  // sweep the dependents too or they keep the previous draw with nothing saying so.
  repaintComputedDependents(node.id);
  el?.querySelector(`.est-pill[data-key="${CSS.escape(key)}"]`)?.classList.add('est-rolled');
}

// Open the editor for an existing estimate; on submit, replace its expression.
function editEst(node, key) {
  const e = node?.est?.find(x => x.key === key);
  if (!e) return;
  openEstimateDialog({
    title: 'Edit estimate',
    submitLabel: 'Save',
    expr: e.expr, existing: key, node,
    onResult: rec => {
      Object.assign(e, { expr: rec.expr, seed: rec.seed });
      markDirty();
      repaintNodeContent(node);
      // #1109: a pill edit rewrites the SIDECAR record and leaves node.text byte-identical, so
      // exitEdit's `node.text !== prevText` gate never fires for it. Sweep dependents here.
      repaintComputedDependents(node.id);
    },
  });
}

// Drop estimate records whose [[est:KEY]] token no longer appears in the text.
function pruneEst(node) {
  if (!node.est?.length) return;
  node.est = node.est.filter(e => node.text.includes(`[[est:${e.key}]]`));
}

// Why a roll-up found no KEY below its point, and what to do. Pure.
function emptyRollupTip(expr, node, key) {
  // The DEFAULT (direct-children) scope: the props may simply sit deeper. A bare rollup widens by depth
  // (sum(cost, subtree)), NOT the query-only , document/, folder; one that names a scope gets no such tip.
  const bareScoped = new RegExp('\\b(?:sum|avg)\\s*\\(\\s*' + key + '\\s*\\)', 'i').test(expr);
  const widen = bareScoped ? ` Add ", subtree" to include every level below (like sum(${key}, subtree)).` : '';
  // #1200: the points below COMPUTE their values but store no property, and a rollup adds up stored
  // properties. Name that, so a numbers person is not left retyping their own totals.
  return childrenComputePillsNotProp(node, key)
    ? `The points below compute their values with pills, but a rollup adds up stored ${key} properties, not pill results. Give each one a ${key}, like {prop ${key}: 1200}, or declare a variable`
    // #1797: plain numbers at the end of the lines are not a property yet; the door converts them.
    : bareNumberRows(node && node.children)
    ? `The points below end in plain numbers, not ${key} properties. Click + Total on this point to store each number as ${key}.`
    : `No ${key} below this point. Give each point below a ${key}, like {prop ${key}: 1200}, or move the pill onto the parent, or check the property name.${widen}`;
}
// A total goes at the end of its list on paper, but a roll-up reads the points BELOW it, so one written
// beside its rows is always empty. When those rows hold KEY, say so, then only what works from here:
// a button is named when it will be there. Pure but for the help level; null when this is not the case.
function totalBesideTip(expr, node, key, parent) {
  if (!node || !parent || (node.children || []).length || /,\s*self\s*\)/i.test(expr)) return null;
  const k = String(key).toLowerCase(), loose = new RegExp('(?:^|\\s)' + k + '\\s*:\\s*\\S*\\d', 'i');
  let typed = 0, odd = 0, stored = 0;
  const after = parent.children.map(s => {   // the list once every + property has been clicked
    if (s.id === node.id) return s;
    const props = [...(s.props || [])], had = childPropNumber(s, key) !== null;
    let text = String(s.text || ''), f, mine = false;
    while ((f = fieldNudgeKey(text))) { props.push({ key: f.key, val: f.val }); mine ||= f.key.toLowerCase() === k; text = text.replace(/\s*[a-z][\w-]*\s*:\s*-?\d+(?:\.\d+)?\s*$/i, ''); }
    if (had) stored++;
    else if (mine) typed++;
    else if (loose.test(text.replace(/\[\[[^\]]*\]\]/g, ''))) odd++;   // `cost: $80`: it can be a property, but no button offers it
    return { ...s, props };
  });
  if (!typed && !odd && !stored) return null;
  const steps = [], bare = textForDisplay(parent).replace(/\[\[[^\]]*\]\]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  const name = stripInlineMd(bare).replace(/\s+/g, ' ').replace(/[\s:.,]+$/, '').trim();
  const on = name && name.length <= 32 ? name : 'the point above them';
  // Rows show their buttons in an outline: not in a search, on a corkboard, or above the open point.
  const doors = isGuided() && !searchQuery && !(parent.cards && parent.id === zoomRoot.id)
    && (zoomRoot.id == null || [parent, ...ancestorsOf(parent)].some(a => a.id === zoomRoot.id));
  if (odd || (typed && !doors)) steps.push(`make each one a property, like {prop ${key}: 80}`);
  else if (typed) steps.push('click each + property');
  const sums = e => plainRollup(foldAggCase(e))?.key.toLowerCase() === k;
  const door = doors && !odd && sums(expr) && totalDoorLabel(parent, key, typed ? after : parent.children);
  const names = expr.replace(/"[^"]*"|[A-Za-z_]\w*\s*\(/g, ' ').match(/(?<![\w.])[A-Za-z_]\w*/g) || [];
  const own = names.some(n => !['self', 'children', 'subtree', 'document', 'folder', 'pi', 'e', 'tau', k].includes(n.toLowerCase()));
  if (parent === root) steps.push('indent them under a point and total them there');
  else if (sums(expr) && (parent.math || []).some(m => sums(m.expr))) steps.push(steps.length ? `${on} totals them` : `${on} already totals them`);
  else steps.push(door ? `click ${door} on ${on}` : `put this formula on ${on}` + (own ? ', with the values it uses' : ''));
  const how = steps.join(', then ');
  return `This pill reads the points below it, and the ${key} numbers are beside it. ${how[0].toUpperCase() + how.slice(1)}.`;
}

// Render a math pill. `opts.preview` renders it for a DIALOG PREVIEW rather than for the document
// (#1181): a preview is `innerHTML` set from a string and nothing is ever wired to it, so the pencil
// and the click invitation are dropped rather than announce an action they cannot perform.
//
// The pencil and the click invitation are each ONE string, hoisted here rather than written out at
// every emission site, so the copies cannot drift.
function renderMathPill(key, m, opts = {}) {
  // The span carries the accessible name, so the pen glyph is decorative and aria-hidden.
  const pencil = opts.preview ? ''
    : `<span class="math-edit" role="button" tabindex="-1" aria-label="Edit formula and number format" title="Edit formula and number format"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`;
  // Give a rollup total a VISIBLE front door to Explain this number (P2, #1321): a magnifier beside
  // the pencil that opens the same breakdown, so a click is not the format editor alone. It carries the
  // .math-edit class so it inherits the hover-reveal, focus and keyboard-activation the pencil already has;
  // .math-explain is only the click hook. Gated to auditable child-prop rollups (the shape the breakdown
  // reads), so a plain {= 2*pi*r} keeps just the pencil. Suppressed in a non-interactive preview.
  const explain = (opts.preview || !isAuditableAgg(m && m.expr)) ? ''
    : `<span class="math-edit math-explain" role="button" tabindex="-1" aria-label="Explain this number" title="Explain this number: see every point that went into it"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`;
  // The format-door signpost (#946): the pill's tip and aria both name what a click reaches. In a
  // preview there is nothing to reach, so the clause goes and the label states the value alone.
  const editTip = opts.preview ? '' : ' Click to edit the formula or number format.';   // leading space: with the clause gone, a preview's accessible name must not end in one
  if (!m) return `<span class="math-roll math-bad" data-key="${escQ(key)}" aria-label="Math (missing data)"><span class="math-ico"><i class="fa-solid fa-calculator" aria-hidden="true"></i></span> ?</span>`;
  // Recompute with current vars so math stays live when variables change; expand
  // sum/avg/count(prop) against the point being rendered so subtree aggregation
  // stays live as children change (cookieNode = the current render node).
  // Scope = doc vars, then ANCESTOR props (farthest → nearest), then the render node's OWN
  // props on top (resolveNodeScope, #461 — the ancestor-inheritance half; #460 shipped own-node).
  // So a `{= STR + 2}` pill on a scene under a `STR:14` character point reads 16, and its own
  // `STR:` (if any) still wins. A no-prop node + no-prop ancestors yields renderVarMap unchanged.
  const vmap = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;   // #767: vars visible AT this pill's position
  // a generative math pill ({= 1d6+2}) evaluates its FROZEN roll (m.rolled), never the raw m.expr — so a
  // re-render is stable and only a click re-rolls. Props/vars in the frozen form stay live (only the die
  // was substituted). A gen pill with no frozen form (corrupt/old) falls back to m.expr → a loud #ERR.
  const evalSrc = m.gen ? (m.rolled || m.expr) : m.expr;
  const expr = expandAggExpr(evalSrc, cookieNode, vmap);   // vmap: base.col column totals read the positional map
  const scope = resolveNodeScope(cookieNode, ancestorsOf(cookieNode), vmap);
  const fresh = evalMath(expr, scope);          // positional: vars visible at this node, own props on top
  if (fresh === null) {
    // The live recompute failed — a referenced variable became unresolvable (deleted,
    // cyclic, or redeclared non-numeric). Surface the failure with its reason rather
    // than the stale last-good m.result (UXP-34); the pill stays clickable so the user
    // can fix the reference (`math-err`, unlike `math-bad`, keeps the edit affordance).
    const reason = mathErrorReason(expr, scope, _varCycles, globalVarMap);   // globalVarMap → distinguish a forward ref ("declared later") from a typo
    const label = reason ? `#ERR (${reason})` : '#ERR';
    const phrase = mathReasonPhrase(reason, expr);
    // The min/max depth trap gets its own tip, ahead of the generic one: `min(cost, 2)` reads as a
    // depth by analogy with sum(cost, 2) and is not one, and the generic "uses an unknown name"
    // sends the reader hunting for a typo in a property that is spelled correctly and really is
    // below them. Name the trap and the door in the same breath.
    const depthProp = depthExtremalProp(expr, cookieNode, scope);
    const tip = depthProp
      ? `min and max take a word scope, not a depth number. min(${depthProp}, 2) is the smaller of `
        + `${depthProp} and 2. To reach every level below, write min(${depthProp}, subtree).`
      : phrase ? `This uses ${phrase}. Click to edit.` : 'This can\'t be computed. Click to edit.';
    return `<span class="math-roll math-err" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)} shows ${escQ(label)}. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(label)}</span>`
      + `</span>`;
  }
  const display = formatMathDisplay(fresh, m.expr, rollupFmt(cookieNode, m.expr, m.fmt));   // #946: grouping + optional per-pill format; #1666: an h:mm column's total reads h:mm
  // A comparison / boolean pill ({= score >= 60}) computes 1 or 0, which reads poorly as a bare
  // "1"/"0" (#1332). When the expression is a TEST (a comparison
  // or and/or/not/xor) AND the value is exactly 1 or 0, show a pass/fail glyph instead of the number. A numeric
  // result that merely passes through a comparison sub-term (e.g. (a>b)+2 → 2) is not 0/1, so it stays a number;
  // moon/date displays are excluded. Assistive tech gets the words, not the glyph.
  // A CHOOSER returns the value it picked, not a truth value, and 0 is the standard "else" (#1572).
  // The test below looks for a comparison ANYWHERE in the expression, so without this exclusion
  // `{= if(stock>0, price, 0)}` would show `= ✗` for what is really a price of 0 (and dispVal
  // discards m.fmt, so formatting it as $0.00 would not help).
  const isChooser = isChooserExpr(m.expr);
  const isBoolPill = (fresh === 0 || fresh === 1) && !isChooser && !isMoonExpr(m.expr) && !isDateExpr(m.expr)
    && (/(?:[<>]=?|[=!]=)/.test(m.expr) || /\b(?:and|or|not|xor)\s*\(/i.test(m.expr));
  const dispVal = isBoolPill ? (fresh === 1 ? '✓' : '✗') : display;
  const ariaVal = isBoolPill ? (fresh === 1 ? 'true' : 'false') : display;
  const boolCls = isBoolPill ? (fresh === 1 ? ' math-bool-true' : ' math-bool-false') : '';
  // 4c: a folder-scoped reducer (`…, folder)` after a quoted query) mixes the live doc with
  // other documents AS SAVED — say so in the tooltip/aria so the staleness is visible (P4).
  const folderTip = /"[^"]*"\s*,[^)]*\bfolder\s*\)/.test(m.expr)
    ? ' Folder totals count other documents as saved.' : '';
  // UXP-232: count("is:blocked") returns 0, not null, so the math-err branch never fires and this
  // renders as a confident success. A number sitting in a document reads as computed truth, which
  // makes this the surface where a wrong answer persists longest. The reason belongs on the PILL,
  // not in the number: a reducer can sit mid-expression, so there is no number to replace.
  // Every quoted argument is a search, so ask searchTermProblems about each one.
  const queryTip = [...m.expr.matchAll(/"([^"]*)"/g)]
    .flatMap(q => searchTermProblems(parseSearchQuery(q[1]), { states: [...knownStates()] }))
    .map(p => ' ' + p.message).join('');
  // #557: a sum/avg that matched no property renders 0, indistinguishable from a real computed 0.
  // Surface it as a muted "nothing matched" state with the prop name. Display-only:
  // the computed value is unchanged; count() (honest 0) and min/max (±∞) are excluded by the core.
  const emptyProp = firstEmptyRollup(m.expr, cookieNode, { extrema: true })   // #1171: display cue covers min/max too
    || emptyExtremalProp(m.expr, fresh);   // #1449: …and the QUOTED-search form of min/max, which its regex cannot see
  if (emptyProp) {
    const beside = totalBesideTip(m.expr, cookieNode, emptyProp, cookieNode && parentOf(cookieNode.id));
    const tip = beside || emptyRollupTip(m.expr, cookieNode, emptyProp);
    return `<span class="math-roll math-empty" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)}: nothing matched. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(display)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">${beside ? `no ${escHtml(emptyProp)} below` : 'nothing matched'}</span>`
      + explain
      + pencil
      + `</span>`;
  }
  // A finite expression that evaluated to ±Infinity is a divide-by-zero (n/0): evalMath returns it as a
  // "valid" number, but ∞ tells the user nothing to DO (the same argument #1171 makes for an empty min/max
  // ±∞, handled just above). Route it to the math-err chrome with a reason instead of a confident ∞. Placed
  // AFTER the empty-rollup guard so a genuinely-empty min/max keeps its own "nothing matched" cue.
  if (!Number.isFinite(fresh)) {
    const label = '#ERR (divide by zero)';
    const tip = 'This has no number: it divides by zero. Click to edit.';
    return `<span class="math-roll math-err" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)} shows ${escQ(label)}. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(label)}</span>`
      + `</span>`;
  }
  // #914: a quoted query reducer on a LEAF point (no descendants) can only return the identity —
  // almost always a dashboard pill dropped on a leaf. Name it (P4, reusing the math-empty chrome)
  // and point at the two fixes, instead of a silent number that reads as broken.
  if (queryReducerLeaf(m.expr, cookieNode)) {
    // Make the cue LOUD and specific (#1331), since a faint "0 in scope" reads as a real 0: run the SAME reducer over the whole
    // document (expandAggExpr against root), and when it would find matches, show that number and the one-word
    // fix right in the mark, so a silent 0 becomes "0 here · N in document". A search reducer on a leaf is
    // almost certainly a misplaced dashboard pill, so this never fires on a real subtree total.
    const docVal = evalMath(expandAggExpr(m.expr, root, vmap), scope);
    const hasDoc = Number.isFinite(docVal) && docVal !== 0 && docVal !== fresh;
    const docStr = hasDoc ? formatMathResult(docVal) : '';
    // UXP-232: an unreadable filter LEADS, because "no points below this one" is itself the wrong
    // explanation when the query could not be read — the scope is not what went wrong. Same
    // precedence the roll pill applies to its "nothing matched yet".
    const tip = (queryTip ? queryTip.trim() + ' ' : '')
      + (hasDoc
        ? `This counts only the points BELOW this one (none). Add ", document" inside the search to count all ${docStr} across the document (", folder" for the whole folder).`
        : 'No points below this one to search. Move the pill onto a parent, or add ", document" to search the whole document (", folder" for the whole folder).');
    const mark = hasDoc ? `0 here · ${docStr} in document` : '0 in scope';
    return `<span class="math-roll math-empty" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)}: ${hasDoc ? `0 below this point, ${escQ(docStr)} in the document` : 'nothing in scope'}. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(display)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">${escHtml(mark)}</span>`
      + pencil
      + `</span>`;
  }
  // #950: a words(subtree)/words(children) count on a childless point can only ever count its own
  // line — almost always the pill sits on a heading while the prose is a SIBLING. Cue it (reusing
  // the math-empty chrome) instead of a small number that reads as a correct total.
  if (wordsScopeLeaf(m.expr, cookieNode)) {
    const tip = 'No points below this one to count. Nest the text under this point, or count this point only with words(self).';
    return `<span class="math-roll math-empty" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)}: nothing below to count. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(display)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">nothing below</span>`
      + pencil
      + `</span>`;
  }
  // A rollup computed AROUND a hole (#1503): aggHasSkippedValues (#809) reports a child whose value
  // was dropped (a `cost` reading `£850`), so the short total must not wear the plain success chrome.
  // P4: never silently pass a sum computed around the hole.
  //
  // A CUE, not an error. The partial total is real and the reader wants it, so this reuses the
  // math-empty cue chrome and keeps the number legible rather than withholding it. A child with no
  // such property at all is NOT a hole and is not flagged: aggHasSkippedValues already draws that
  // line (it requires a present, non-empty, unparseable value), and auditAgg's "no cost" rows are
  // the ordinary case of a point that simply has no cost. Measured both ways.
  if (aggHasSkippedValues(cookieNode, m.expr)) {
    // aggHasSkippedValues is the cheap gate; the walk only runs on the rare pill that has a hole.
    const audit = auditAgg(cookieNode, m.expr);
    const skipped = (audit?.missing || []).filter(x => x.reason === 'not a number');
    const n = skipped.length;
    const prop = audit?.prop || 'value';
    const names = skipped.slice(0, 2).map(x => x.title).filter(Boolean);
    const who = names.length ? ` (${names.join(', ')}${n > names.length ? ' and others' : ''})` : '';
    const tip = `${n} point${n === 1 ? '' : 's'} below this one ${n === 1 ? 'has a' : 'have a'} ${prop} that is not a number${who}`
      + `, so ${n === 1 ? 'it is' : 'they are'} left out of this total. Open Explain this number to see which, or make ${n === 1 ? 'that value a plain number' : 'those values plain numbers'}.`;
    return `<span class="math-roll math-partial" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)} = ${escQ(ariaVal)}, a partial total. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(dispVal)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">${n} not counted</span>`
      + explain
      + pencil
      + `</span>`;
  }
  // Value-only display (opt-in per pill, m.bare): render JUST the computed value, chrome-free, so
  // it reads as part of the prose or heading instead of a monospace `expr = value` capsule (the
  // "make numbers look like writing" ask). Only the successful branch is bare — an #ERR or empty
  // rollup above already returned its loud state, so a failure can never hide behind a bare number.
  // The recipe stays in node.text and shows again on edit; the pill keeps its key, focus, aria
  // (which still names the full expr for assistive tech), and click-to-edit.
  // #1333: this is the successful-number path (the #ERR / empty branches returned above). If it is showing a
  // long ugly decimal and the author set no format, teach the round-it door once (Guided-only).
  // #1584: noted, not fired. A renderer is a string builder; the paint that shows this pill says it.
  if (!isBoolPill && !m.fmt && !opts.preview && isLongDecimal(display)) _longDecimalShown = display;
  // a generative math pill re-rolls on a body click (the pencil still edits) — the dice/pick-var
  // gesture. Its class drives the re-roll cursor; its tip names the gesture instead of "click to edit".
  const genCls = m.gen ? ' math-gen' : '';
  const gTip = m.gen ? ' Click to re-roll; edit with the pencil.' : editTip;
  if (m.bare) {
    return `<span class="math-roll math-bare${boolCls}${genCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${gTip.trim()}${escQ(folderTip)}${escQ(queryTip)}" data-recipe="${escQ(`${m.expr} = ${dispVal}`)}"`
      + ` aria-label="Math ${escQ(m.expr)} = ${escQ(ariaVal)}.${escQ(folderTip)}${escQ(queryTip)}${gTip}">`
      + `<span class="math-result">${escHtml(dispVal)}</span>`
      + explain
      + pencil
      + `</span>`;
  }
  // Edit pencil for visual consistency with every other pill. Math is single-gesture
  // (body-click also edits), so the pencil routes to the same editMath via the .math-roll
  // click handler — a consistent affordance, not a new gesture. Hover-revealed like the rest.
  return `<span class="math-roll${boolCls}${genCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${gTip.trim()}${escQ(folderTip)}${escQ(queryTip)}" data-recipe="${escQ(`${m.expr} = ${dispVal}`)}"`
    + ` aria-label="Math ${escQ(m.expr)} = ${escQ(ariaVal)}.${escQ(folderTip)}${escQ(queryTip)}${gTip}">`
    + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
    + `<span class="math-expr">${escHtml(m.expr)}</span>`
    + `<span class="math-eq">=</span>`
    + `<span class="math-result">${escHtml(dispVal)}</span>`
    + explain
    + pencil
    + `</span>`;
}

function varKey() { return 'v' + Math.random().toString(36).slice(2, 9); }

function renderVarPill(key, v) {
  const fmt = (v && v.fmt) || null;   // #1115: a dist variable carries the same fmt record a math pill does
  if (!v) return `<span class="var-pill var-bad" data-key="${escQ(key)}" aria-label="Variable (missing data)">$ ?</span>`;
  // Random pick declaration: shows the FROZEN rolled value (never re-expanded at
  // render — the engine runs only at declaration/re-roll). Generative-pill
  // interaction: body-click re-rolls, pencil edits (like dice/grammar).
  if (v.kind === 'pick') {
    const shadowed = _varShadowedKeys.has(key);
    const rolled = String(v.rolled ?? '');
    const vs = v.versus;   // #1243: a contest pick carries its two-sided display record
    const anon = !v.name;  // #1243: a BARE `{A vs B}` contest has no name (feeds no math); drop the `$name =` prefix
    const signed = (n) => (n >= 0 ? '+' : '') + n;
    let cls = 'var-pill var-pick';
    if (vs) cls += ' var-versus';
    if (vs && vs.mismatch) cls += ' var-versus-mismatch';
    if (anon) cls += ' var-anon';
    if (shadowed) cls += ' var-shadowed';
    // #1243: state the WINNER and label the gap, so the pill never reads like a bare dice modifier.
    // The signed margin still lives in the title/aria (and, for a NAMED contest, feeds math).
    // A roll against ONE fixed target (a DC / a variable) reads from the ROLL's point of view — "beat by"
    // / "short by" — since a static target does not "win". Two rolls (or two fixed values) read "won by".
    // One source for the verdict, shared with the export (#1571). versusVerdict reads the totals,
    // which never flip; the MARGIN points the roll's way on a left-fixed contest and would
    // emphasise the losing side.
    const verdict = versusVerdict(vs) || {};
    const who = verdict.who, marginLabel = verdict.marginLabel;
    const leftWin = !!verdict.leftWin, rightWin = !!verdict.rightWin;
    const marginWord = verdict.pov ? "the roll's margin" : 'margin';   // G7: the words read from your side, the number stays the roll's
    // A pick FREEZES one draw, so `{w := {weapon}}` written above the weapon rule freezes the
    // marker with it and every later `{w}` reads it. Same note as the grammar pill, same words as
    // plain text, and the pill wears .var-stale so the tip is not the only signal.
    const pickNote = vs ? '' : unresolvedNote(rolled, collectRules(), collectVars(), 're-roll');
    if (pickNote) cls += ' var-stale';
    const title = shadowed ? 'Shadowed by a later declaration of this name'
      : pickNote ? pickNote
      : vs ? `Contest: ${who}${anon ? '' : ` (${marginWord} ${signed(vs.margin)}, which feeds math)`}. Click to re-roll${anon ? '' : ' · pencil to edit'}`
      : 'Click to re-roll · pencil to edit';
    const faces = vs ? null : capturedRollFaces(v);   // #1779: the dice face() reads, in the tooltip and the name
    const recipe = shadowed || pickNote ? title : vs ? title.split('. ')[0] : faces ? `${v.name}: ${faces.join(', ')} = ${rolled}` : '';
    // The value cell: a plain frozen pick shows its value; a contest shows both totals with the winner
    // emphasized and the gap spelled out ("won by 2" / "tie" / "mixed").
    const valHtml = vs
      ? `<span class="vs-side${leftWin ? ' vs-win' : ''}">${escHtml(String(vs.leftTotal))}</span>`
        + `<span class="vs-op"> vs </span>`
        + `<span class="vs-side${rightWin ? ' vs-win' : ''}">${escHtml(String(vs.rightTotal))}</span>`
        + `<span class="vs-sep"> · </span>`
        + `<span class="vs-margin${vs.mismatch ? ' vs-mixed' : ''}">${escHtml(marginLabel)}</span>`
      : escHtml(rolled);
    const aria = vs
      ? `Contest${anon ? '' : ' ' + v.name}: ${vs.leftTotal} versus ${vs.rightTotal}, ${who}${anon ? '' : `, ${marginWord} ${signed(vs.margin)}`}. Click to re-roll`
      : `Random variable ${v.name} = ${rolled}${faces ? `, dice ${faces.join(', ')}` : ''}. ${pickNote || 'Click to re-roll'}`;
    // escQ the title: braceAttemptReason QUOTES the name it reports ("No rule or variable named
    // \"adjective\"…"), which ends the attribute early if it goes in raw (as on the grammar pill,
    // #1361). The aria is
    // escaped once at the sink too: the contest totals come straight from the file's _vars record.
    return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(title)}"${recipe ? ` data-recipe="${escQ(recipe)}"` : ''}`
      + ` aria-label="${escQ(aria)}">`
      + (anon ? '' : `<span class="var-ico"><i class="fa-solid fa-dollar-sign"></i></span>`
        + `<span class="var-name">${escHtml(v.name)}</span>`
        + `<span class="var-eq">=</span>`)
      + `<span class="var-val">${valHtml}</span>`
      + `<span class="var-edit" role="button" tabindex="-1" aria-label="${anon ? 'Edit contest' : 'Edit random variable'}" title="${anon ? 'Edit contest' : 'Edit random variable'}"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  // #952: a DISTRIBUTION declaration renders as an estimate pill, because it is one — the same
  // mean, (p5 – p95) and sparkline a {5 to 10} shows (P1: one display for one thing). Body-click
  // re-seeds; every reference of this name below follows, because they all derive from this seed.
  if (v.kind === 'dist') {
    const shadowed = _varShadowedKeys.has(key);
    const vars = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;
    const samples = varDistDraw(v, EST_N, vars);
    const head = distSummary(samples || []);
    let cls = 'var-pill var-dist';
    if (shadowed) cls += ' var-shadowed';
    if (!head) {
      return `<span class="var-pill var-dist var-cycle" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Invalid uncertain value. Click to edit" data-recipe="Invalid uncertain value"`
        + ` aria-label="Uncertain variable ${escQ(v.name)} shows #ERR. Click to edit">`
        + `<span class="var-ico" aria-hidden="true"><i class="fa-solid fa-dollar-sign"></i></span>`
        + `<span class="var-name">${escHtml(v.name)}</span>`
        + `<span class="var-eq">=</span>`
        + `<span class="var-val">#ERR</span>`
        + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit uncertain variable" title="Edit uncertain variable"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
        + `</span>`;
    }
    const headline = distHeadline(head, fmt);
    const title = shadowed ? 'Shadowed by a later declaration of this name' : 'Uncertain value. Click to re-sample · pencil to edit';
    return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${title}" data-recipe="${escQ(shadowed ? title : `${v.name} ≈ ${v.expr}`)}"`
      + ` aria-label="Uncertain variable ${escQ(v.name)}: mean ${escQ(headline)}${shadowed ? ' (shadowed by a later declaration)' : ''}. Click to re-sample">`
      + `<span class="var-ico" aria-hidden="true"><i class="fa-solid fa-dollar-sign"></i></span>`
      + `<span class="var-name">${escHtml(v.name)}</span>`
      + `<span class="var-eq">≈</span>`
      + `<span class="var-val">${escHtml(headline)}</span>`
      + `<span class="est-spark" aria-hidden="true">${distCurveSvg(samples)}</span>`
      + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit uncertain variable" title="Edit uncertain variable"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  // Display-only mode: empty expr — read value from the positional map (vars visible AT this
  // node), so {name} reads the nearest declaration above it (Stage B), not the global last-win.
  if (!v.expr) {
    const vmap = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;
    // #952: a reference to a distribution reads the SAME array its declaration does — the
    // correlation the whole feature exists for, visible as an identical readout.
    const dRec = varDistRec(vmap, v.name);
    if (dRec) {
      const samples = varDistDraw(dRec, EST_N, vmap);
      const sm = distSummary(samples || []);
      const display = sm ? `${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : '#ERR';
      return `<span class="var-pill var-ref var-dist" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escAttr(`$${v.name} ≈ ${display}. Click to edit`)}"`
        + ` aria-label="Uncertain variable ${escQ(v.name)}: mean ${escQ(display)}. Click to edit">`
        + `<span class="var-ico" aria-hidden="true"><i class="fa-solid fa-dollar-sign"></i></span>`
        + `<span class="var-name">${escHtml(v.name)}</span>`
        + `<span class="var-eq">≈</span>`
        + `<span class="var-val">${escHtml(display)}</span>`
        + `<span class="est-spark" aria-hidden="true">${distCurveSvg(samples || [])}</span>`
        + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit variable reference" title="Edit variable reference"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
        + `</span>`;
    }
    const val = vmap[(v.name || '').toLowerCase()];   // #767: positional
    const display = val !== undefined ? formatVarValue(val) : '—';
    const cls = `var-pill var-ref${val === undefined ? ' var-undef' : ''}`;
    const title = val === undefined ? 'Variable not found. Click to edit' : escAttr(`$${v.name} = ${display}. Click to edit`);
    const refLabel = val === undefined ? `Variable ${escQ(v.name)} not found. Click to edit`
      : `Variable ${escQ(v.name)} = ${escQ(display)}. Click to edit`;
    return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${title}" aria-label="${refLabel}">`
      + `<span class="var-ico"><i class="fa-solid fa-dollar-sign"></i></span>`
      + `<span class="var-name">${escHtml(v.name)}</span>`
      + `<span class="var-val">${escHtml(display)}</span>`
      + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit variable reference" title="Edit variable reference"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  const cyclic   = declInCycle(v.name, v.expr, _varCycles);   // #1870
  const shadowed = _varShadowedKeys.has(key);
  const declVars = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;   // #767: positional
  // #1657: a declaration reads its point's own + ancestor props, as a {= } pill beside it does
  const fresh    = cyclic ? null : evalMath(v.expr, cookieNode ? resolveNodeScope(cookieNode, ancestorsOf(cookieNode), declVars) : declVars);
  const display  = fresh !== null ? formatVarValue(fresh) : (cyclic ? '↻' : '?');
  let cls = 'var-pill';
  if (cyclic)   cls += ' var-cycle';
  if (shadowed) cls += ' var-shadowed';
  const title = cyclic   ? 'Circular reference. Click to edit'
    : shadowed ? 'Shadowed by a later declaration of this name'
    : 'Click to edit';
  const recipe = cyclic ? 'Circular reference' : shadowed ? title : isNaN(v.expr) ? `${v.name} = ${v.expr}` : '';   // a plain number is its own recipe
  const declLabel = cyclic ? `Variable ${escQ(v.name)}: circular reference. Click to edit`
    : `Variable ${escQ(v.name)} = ${escQ(display)}${shadowed ? ' (shadowed by a later declaration)' : ''}. Click to edit`;
  return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${title}"${recipe ? ` data-recipe="${escQ(recipe)}"` : ''} aria-label="${declLabel}">`
    + `<span class="var-ico"><i class="fa-solid fa-dollar-sign"></i></span>`
    + `<span class="var-name">${escHtml(v.name)}</span>`
    + `<span class="var-eq">=</span>`
    + `<span class="var-val">${escHtml(display)}</span>`
    + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit variable" title="Edit variable"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

function pruneVars(node) {
  if (!node.vars?.length) return;
  node.vars = node.vars.filter(v => node.text.includes(`[[var:${v.key}]]`));
}

// ─── sequence pill + dialog (declaring a state set; parallels @var) ───────────

function seqKey() { return 'q' + Math.random().toString(36).slice(2, 9); }

function pruneSeqs(node) {
  if (!node.seq?.length) return;
  node.seq = node.seq.filter(q => node.text.includes(`[[seq:${q.key}]]`));
}
function pruneQueries(node) {
  if (!node.query?.length) return;
  node.query = node.query.filter(q => node.text.includes(`[[query:${q.key}]]`));
}

// Re-serialize a sequence record's states back to the "A B | C" definition form
// (the dialog's editable representation; doneFrom is the pipe position).
function seqDefString(sq) {
  // UXP-158: render the held band as a middle pipe when the sequence has one (heldFrom < doneFrom).
  const active = sq.states.slice(0, sq.heldFrom ?? sq.doneFrom).join(' ');
  const done = sq.states.slice(sq.doneFrom).join(' ');
  if (sq.heldFrom != null && sq.heldFrom < sq.doneFrom) {
    const held = sq.states.slice(sq.heldFrom, sq.doneFrom).join(' ');
    return active + ' | ' + held + ' | ' + done;
  }
  return active + ' | ' + done;
}

function renderSeqPill(key, sq) {
  if (!sq) return `<span class="seq-pill seq-bad" data-key="${escQ(key)}" aria-label="Sequence (missing data)"><span class="seq-ico"><i class="fa-solid fa-list-check" aria-hidden="true"></i></span> ?</span>`;
  // UXP-158: render the held band with its own pipe when present (active | held | done).
  const hf = sq.heldFrom != null && sq.heldFrom < sq.doneFrom ? sq.heldFrom : sq.doneFrom;
  const pipe = '<span class="seq-pipe">|</span>';
  const seg = (a, b) => sq.states.slice(a, b).map(escHtml).join(' ');
  const heldSeg = hf < sq.doneFrom ? seg(hf, sq.doneFrom) + pipe : '';
  const states = seg(0, hf) + pipe + heldSeg + seg(sq.doneFrom);
  const heldAria = hf < sq.doneFrom ? `held: ${escQ(sq.states.slice(hf, sq.doneFrom).join(' '))}; ` : '';
  return `<span class="seq-pill" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Sequence ${escQ(sq.name)}. Click to edit"`
    + ` aria-label="Sequence ${escQ(sq.name)}. Active: ${escQ(sq.states.slice(0, hf).join(' '))}; ${heldAria}done: ${escQ(sq.states.slice(sq.doneFrom).join(' '))}. Click to edit">`
    + `<span class="seq-ico"><i class="fa-solid fa-list-check"></i></span>`
    + `<span class="seq-name">${escHtml(sq.name)}</span>`
    + `<span class="seq-states">${states}</span>`
    + `<span class="seq-edit" role="button" tabindex="-1" aria-label="Edit sequence" title="Edit sequence"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

// renderQueryPill(key, q) — a live embedded search: runs q.expr over the current document
// and lists matching points as links, capped with a "+N more". Recomputes every render
// (no stored results), so it stays live like the math/cookie pills. It renders point
// TITLES only (never re-enters mdInline), so it needs no mirror-style re-entrancy guard;
// the host point excludes itself (queryRows), so a query never lists its own point.
function renderQueryPill(key, q) {
  if (!q) return `<span class="query-pill query-bad" data-key="${escQ(key)}" aria-label="Query (missing data)"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> ?</span>`;
  const expr = q.expr || '';
  // 4c: a folder-scoped pill (q.scope === 'folder') searches the whole reading set — own doc
  // live, other documents as saved — via the gen-memoized queryRowsFolder. With no workspace
  // connected the reading set IS the current document (a folder of one); the pill still says
  // it is folder-scoped so the narrowing is visible, never silent (query-folder-off, P4).
  // 4a: inside a cross-doc mirror the pill queries ITS OWN doc's retained tree (queryRows takes
  // an explicit root and computes that doc's seqs/vars/links itself) — never the live doc, which
  // would be a silently wrong result set. Rows carry data-doc so clicks navigate cross-doc.
  // A folder pill takes the folder path even inside a mirror: its answer is doc-independent.
  const folderScope = q.scope === 'folder';
  const folderLive = folderScope && !!workspaceIndex?.roots;
  const foreignRoot = !folderScope && _inlineDocId ? wsDocRoot(_inlineDocId) : null;
  const runQuery = () => folderScope ? queryRowsFolder(expr, cookieNode?.id)
    : foreignRoot ? queryRows(expr, foreignRoot, cookieNode?.id) : queryRowsMemo(expr, cookieNode?.id);
  const scopeCls = folderScope ? (folderLive ? ' query-folder' : ' query-folder-off') : '';
  const scopeTip = !folderScope ? '' : folderLive
    ? ' Searches the whole folder; other documents count as saved.'
    : ' Folder search: no folder is connected, so this shows the current document only.';
  // An unreadable filter inside the expression. No `typing` flag: a pill is COMMITTED text sitting
  // in a document, so there is no half-typed state to protect and a prefix miss ({count: is:tod})
  // should say so. This is why a 0 here is trustworthy now: either the search ran, or it explains.
  const probs = expr.trim() ? searchTermProblems(parseSearchQuery(expr), { states: [...knownStates()] }) : [];
  const probTip = probs.length ? ' ' + probs.map(p => p.message).join(' ') : '';
  // #541: the count variant is a compact INLINE number, not the block list — same record,
  // same live recompute, only the render differs. 0 is a valid, visible answer (P4).
  if (q.show === 'count') {
    const total = expr.trim() ? runQuery().total : 0;
    return `<span class="query-pill query-pill-count${scopeCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1"`
      + ` title="Count of: ${escQ(expr || 'empty query')}.${escQ(scopeTip)}${escQ(probTip)} Click to edit"`
      + ` aria-label="Count of ${escQ(expr || 'empty query')}: ${total} matching point${total === 1 ? '' : 's'}.${escQ(scopeTip)}${escQ(probTip)} Click to edit the search">`
      + `<span class="query-ico"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`
      + `<span class="query-count">${total}</span>`
      + `<span class="query-edit" role="button" tabindex="-1" aria-label="Edit query" title="Edit query"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  const { rows, total, truncated } = runQuery();
  const head = `<span class="query-head" contenteditable="false"><span class="query-ico"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`
    + `<span class="query-expr">${escHtml(expr || 'empty query')}</span>`
    + `<span class="query-count">${total}</span>`
    + `<span class="query-edit" role="button" tabindex="-1" aria-label="Edit query" title="Edit query"><i class="fa-solid fa-pen" aria-hidden="true"></i></span></span>`;
  let body;
  if (!expr.trim()) body = `<span class="query-empty">No query yet. Click to edit.</span>`;
  // The reason REPLACES "No matching points." rather than joining it: an unreadable filter did not
  // find zero, it never ran. Saying both would keep the confidently-wrong half on screen.
  else if (probs.length) body = `<span class="query-empty">${escHtml(probs.map(p => p.message).join(' '))}</span>`;
  else if (!total) body = `<span class="query-empty">No matching points.</span>`;
  else {
    const items = rows.map(r => {
      // 4c: a folder row from ANOTHER doc navigates cross-doc (data-doc) and names its document.
      const cross = folderLive && r.docId !== (root.docId || '');
      const docAttr = cross ? ` data-doc="${escQ(r.docId)}"` : (foreignRoot ? ` data-doc="${escQ(_inlineDocId)}"` : '');
      const hint = cross ? `<span class="query-doc"> · ${escHtml(displayName(workspaceIndex.nameByDocId.get(r.docId) || 'another document'))}</span>` : '';
      return `<a class="query-row node-link"${docAttr} data-target="${escQ(r.id)}" href="#" tabindex="-1">${escHtml(r.title)}${hint}</a>`;
    }).join('');
    const more = truncated ? `<span class="query-more">+${total - rows.length} more</span>` : '';
    body = `<span class="query-rows">${items}${more}</span>`;
  }
  return `<span class="query-pill${scopeCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1"`
    + (scopeTip ? ` title="${escQ(scopeTip.trim())}"` : '')
    + ` aria-label="Query ${escQ(expr)}: ${total} matching point${total === 1 ? '' : 's'}.${escQ(scopeTip)}${escQ(probTip)} Click a result to jump, or click the pill to edit its search.">`
    + head + body + `</span>`;
}

// Declare/edit dialog on the shared openInsertDialog harness. Validation and the
// live preview both run through parseSequence — the dialog can't write garbage.
function openSeqDialog({ title, submitLabel, name = '', def = '', onResult }) {
  openInsertDialog({
    icon: { fa: 'fa-solid fa-list-check', fb: '⇶' },
    title,
    guideId: 'sequences',   // #466; not 'sequence', which has no entry (#1144)
    submitLabel,
    fields: [
      { key: 'name', label: 'Name', placeholder: 'e.g. Flow, Pipeline, Review', value: name, required: true,
        hint: 'Shown in the / menu as this sequence\'s section.' },
      { key: 'def', label: 'States (active | done, or active | held | done)', placeholder: 'BACKLOG DOING | SHIPPED', value: def, required: true,
        preview: (v) => {
          const p = parseSequence(v);
          if (!p) return '<span class="io-preview-bad">Need states in each band of one or two “|” (e.g. BACKLOG DOING | SHIPPED, or DOING | BLOCKED | SHIPPED)</span>';
          const hf = p.heldFrom != null && p.heldFrom < p.doneFrom ? p.heldFrom : p.doneFrom;
          const chips = p.states.map((st, i) => {   // UXP-158: held states read muted, done struck
            const cls = i >= p.doneFrom ? ' todo-state-isdone' : (i >= hf ? ' ag-waiting' : '');
            return `<span class="todo-state${cls}">${escHtml(st)}</span>`;
          }).join(' ');
          const note = sequenceLint(v);   // C5: surface the whitespace state-split (P4 — never silent)
          return chips + (note ? `<div class="io-preview-note">${escHtml(note)}</div>` : '');
        },
        hint: 'Each space-separated word is its own state; left of the | is active, right of it counts as done. Add a second | for a held (blocked) band that reads as “waiting, not actionable”, like DOING | BLOCKED | SHIPPED. For a multi-word state, join the words (IN_PROGRESS).' },
    ],
    validate: (v) => !!v.name && !!parseSequence(v.def),
    onSubmit: (v) => {
      const p = parseSequence(v.def);
      if (!p) return;
      // Forward heldFrom too, or a dialog-authored `A | B | C` loses its held band (UXP-160).
      // editSeq's Object.assign(sq, result) carries it, so this covers create AND edit; editing down to
      // one pipe re-derives heldFrom === doneFrom, clearing any stale held band.
      onResult({ name: v.name, states: p.states, doneFrom: p.doneFrom, heldFrom: p.heldFrom });
    },
  });
}

// The search-operator chips shared by the query and query-base dialogs: TEACH chips that insert
// an example of each operator in the closed search vocabulary (parseSearchQuery), with the value
// part selected for editing, like every other authoring dialog's insert chips.
const QUERY_CHIPS = [
  { label:'is:',  title:'Filter by state: is:todo, is:done, is:note',        insert: el => insertAndSelect(el, 'is:', 'todo', '') },
  { label:'#tag', title:'Match a hashtag (nested tags too: #thread/torn)',   insert: el => insertAndSelect(el, '#', 'tag', '') },
  { label:'due:', title:'Filter by date: due:today, due:week, due:overdue',  insert: el => insertAndSelect(el, 'due:', 'week', '') },
  { label:'key:', title:'Match a property value',                            insert: el => insertAndSelect(el, '', 'key', ':value') },
  { label:'| OR', title:'Match either side (a spaced | is OR)',              insert: el => insertAtCaret(el, ' | ') },
];

function openQueryDialog({ title, submitLabel, expr = '', scope = '', folderOption = true,
                          folderLabel = 'Search the whole folder',
                          folderHint = 'Matches in every document of the connected folder. Other documents count as saved on disk.',
                          onResult }) {
  // 4c: the folder checkbox is offered only where the capability exists (a connected folder).
  // The preview follows the toggle live. The {roll:} door takes it too (#899; its scope
  // rides the `folder` modifier in the roll's own source text), with its own verb in the label —
  // the checkbox is shared, the wording is the caller's, so a roll never says "search".
  const offerFolder = folderOption && !!workspaceDir;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-magnifying-glass', fb: '🔍' },
    title,
    submitLabel,
    fields: [
      { key: 'expr', label: 'Search', placeholder: 'is:todo | due:week', value: expr, required: true, chips: QUERY_CHIPS,
        preview: (v, all) => {
          if (!v.trim()) return '<span class="io-preview-bad">Type a search, like is:todo or #idea -is:done</span>';
          const useFolder = offerFolder && all?.folder;
          const { total } = useFolder ? queryRowsFolder(v, null) : queryRows(v, root, null);
          return `<span class="io-preview-ok">${total} matching point${total === 1 ? '' : 's'}${useFolder ? ' across the folder' : ''} right now</span>`;
        },
        hint: 'Any search the box accepts: words, #tag, is:todo, due:week, key:value and | for OR. The list updates itself as the document changes.' },
      ...(offerFolder ? [{
        key: 'folder', type: 'checkbox', label: folderLabel, value: scope === 'folder',
        hint: folderHint,
      }] : []),
    ],
    validate: (v) => !!v.expr.trim(),
    onSubmit: (v) => onResult(v.expr.trim(), offerFolder && v.folder ? 'folder' : undefined),
  });
}

// parseQBaseCols(text) — one column per line: 'Name: field' or just 'field' (the
// name defaults to the field). A field is 'title', a property key, or '= expr'.
// The split is skipped when the left side contains '=', so a bare ternary formula
// line ('= a > 2 ? 1 : 0') stays one field. Returns [{name, field}] or null. Pure.
function parseQBaseCols(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    const i = s.indexOf(':');
    if (i > 0 && !s.slice(0, i).includes('=') && s.slice(i + 1).trim())
      out.push({ name: s.slice(0, i).trim(), field: s.slice(i + 1).trim() });
    else out.push({ name: s, field: s });
  }
  return out.length ? out : null;
}
// table-view-proposal.md slice 3: the column picker is a front door onto the columns textarea, so
// the TEXT stays the one store and these three read and rewrite it line by line. A key matches a
// column the way queryTableRows projects one: trimmed, case-insensitive. Pure.
function qbaseColsHave(text, key) {
  const k = String(key || '').trim().toLowerCase();
  return !!k && (parseQBaseCols(text) || []).some(cd => cd.field.trim().toLowerCase() === k);
}
// Tick appends a bare `key` line (its name defaults to the key); untick drops every line projecting
// it. Every other line, a formula or a renamed column, keeps its exact text and place. Pure.
function qbaseColsToggle(text, key, on) {
  const k = String(key || '').trim();
  const lines = String(text || '').split('\n');
  if (!k || on === qbaseColsHave(text, k)) return String(text || '');
  if (on) { const kept = String(text || '').replace(/\s+$/, ''); return kept ? kept + '\n' + k : k; }
  return lines.filter(l => !qbaseColsHave(l, k)).join('\n');
}
// The keys a list-scoped base offers as checkboxes: the row shape's columns in its order, then any
// other key a row carries (dataPropKeys: a one-off `note` is still pickable, bookkeeping never is).
function listColumnKeys(kids, states) {
  const out = [], seen = new Set();
  const add = k => { const lk = String(k || '').trim().toLowerCase(); if (lk && !seen.has(lk)) { seen.add(lk); out.push(String(k).trim()); } };
  for (const p of (inferRowShape(kids, states)?.props || [])) add(p.key);
  for (const n of (kids || [])) if (n && !n.qbase) dataPropKeys(n).forEach(add);
  return out;
}

function openQBaseDialog({ title, submitLabel, expr = '', colsText = 'Title: title', sortText = '', scope, pickKeys = [], onResult }) {
  const offerList = scope !== undefined;   // editing offers the list scope; creating from / does not
  openInsertDialog({
    icon: { fa: 'fa-solid fa-magnifying-glass', fb: '\u{1F50D}' },
    guideId: 'querybase',   // #466
    title, submitLabel,
    fields: [
      { key: 'expr', label: 'Search', placeholder: 'is:todo | due:week', value: expr, required: !offerList, chips: QUERY_CHIPS,
        preview: (v, all) => {
          if (!v.trim() && all?.inList) return '<span class="io-preview-ok">Every point in this list</span>';
          if (!v.trim()) return '<span class="io-preview-bad">Type a search, like is:todo or #project -is:done</span>';
          const { total } = queryRows(v, root, null, 1);
          return `<span class="io-preview-ok">${total} matching point${total === 1 ? '' : 's'} right now</span>`;
        },
        hint: 'Any search the box accepts. The rows update themselves as the document changes.' },
      ...(offerList ? [{ key: 'inList', type: 'checkbox', label: 'Only the points in this list', value: scope === 'siblings',
        hint: 'Rows are the points beside this table, under the same parent. A search here narrows them; leave it blank for all of them.' }] : []),
      ...(pickKeys.length ? [{ key: 'pick', type: 'checks', label: 'Show as columns',
        options: pickKeys.map(k => ({ key: k, label: k })),
        checked: (k, all) => qbaseColsHave(all.cols, k),
        onToggle: (k, on, inputs) => { inputs.cols.value = qbaseColsToggle(inputs.cols.value, k, on); },
        hint: 'Tick a property to add its column, untick to remove it. The lines below change to match; formulas stay there.' }] : []),
      { key: 'cols', label: 'Columns (one per line)', type: 'textarea', value: colsText, required: true,
        placeholder: 'Title: title\ndue\nCost: = sum(cost)',
        preview: v => {
          const cols = parseQBaseCols(v);
          if (!cols) return '<span class="io-preview-bad">One column per line: title, a property key or = a formula</span>';
          return cols.map(cd => `<span class="todo-state">${escHtml(cd.name)}</span>`).join(' ');
        },
        hint: 'Each line is a column: "title" shows the point (clickable), a property key like due or cost shows that value, and "= formula" computes per point (rollups like sum(cost) work). Put "Name:" in front to label a column.' },
      // SV-2: sort as config — a column name, optionally with desc. Blank = document order.
      { key: 'sort', label: 'Sort rows (optional)', placeholder: 'Due desc', value: sortText,
        preview: (v, all) => {
          const cols = parseQBaseCols(all?.cols ?? '');
          if (!v.trim()) return '<span class="io-preview-ok">Document order</span>';
          if (!cols) return '<span class="io-preview-bad">Fix the columns first</span>';
          const srt = parseQBaseSort(v, cols);
          if (srt === undefined) return '<span class="io-preview-bad">No column by that name. Use a column label or field from above.</span>';
          const cd = qbaseColList(cols)[srt.col];
          return `<span class="io-preview-ok">Sorted by ${escHtml((cd.name || cd.field).trim())}, ${srt.dir === 'desc' ? 'descending' : 'ascending'}</span>`;
        },
        hint: 'A column from above, plus desc for high-to-low: "Due desc", "cost". Formula columns sort too. Blank keeps document order.' },
    ],
    validate: v => (!!v.expr.trim() || (offerList && !!v.inList)) && !!parseQBaseCols(v.cols)
      && parseQBaseSort(v.sort, parseQBaseCols(v.cols)) !== undefined,
    onSubmit: v => { const cols = parseQBaseCols(v.cols); onResult(v.expr.trim(), cols, parseQBaseSort(v.sort, cols), offerList && v.inList ? 'siblings' : undefined); },
  });
}

// #1707: the columns textarea has no format syntax, so a Save re-parses columns without one. Carry
// each column's format over by field (a rename or a move keeps it; a new column starts plain). Pure.
function qbaseCarryFmt(oldCols, cols) {
  const norm = f => String(f || '').replace(/\s+/g, ' ').trim();
  return cols.map(cd => {
    const was = (oldCols || []).find(o => o && o.fmt && norm(o.field) === norm(cd.field));
    return was ? { ...cd, fmt: was.fmt } : cd;
  });
}
function editQBase(node) {
  if (!node?.qbase) return;
  const cur = node.qbase.sort;
  const curList = qbaseColList(node.qbase.cols);
  openQBaseDialog({
    title: 'Edit query base', submitLabel: 'Save',
    expr: node.qbase.expr,
    colsText: node.qbase.cols.map(cd => (cd.name && cd.name !== cd.field) ? `${cd.name}: ${cd.field}` : cd.field).join('\n'),
    sortText: cur && curList[cur.col] ? `${(curList[cur.col].name || curList[cur.col].field).trim()}${cur.dir === 'desc' ? ' desc' : ''}` : '',
    scope: node.qbase.scope || '',
    pickKeys: node.qbase.scope === 'siblings' ? listColumnKeys(parentOf(node.id)?.children, knownStates(root)) : [],
    onResult: (expr, cols, sort, scope) => {
      const next = { expr, cols: qbaseCarryFmt(node.qbase.cols, cols),
        ...(node.qbase.showAll ? { showAll: true } : {}),
        ...(sort ? { sort } : {}),
        ...(scope ? { scope } : {}) };
      if (JSON.stringify(next) === JSON.stringify(node.qbase)) return;   // an unchanged Save is no undo step
      pushUndo();   // #1691: a Save (the column ticks land here) is its own undo step
      node.qbase = next;
      markDirty(); refreshTable(node);
    },
  });
}

// Variable base: turn a base's rows into document variables (bases-direction §7b). The
// dialog is the one config surface — an optional namespace name plus a live preview of
// every addressable name (P4: nothing silently unreachable or mysteriously renamed).
const VARBASE_PREVIEW_CAP = 12;
function varBasePreviewHtml(node, name) {
  const p = varBasePreview(node, name, collectVars());
  if (!p.names.length) {
    return '<span class="io-preview-bad">No rows project yet. The first column holds each row\'s name; every other column becomes Row.Column.</span>';
  }
  const shown = p.names.slice(0, VARBASE_PREVIEW_CAP);
  let h = shown.map(n => {
    const val = n.val === undefined ? '?' : formatVarValue(n.val);
    return `<span class="todo-state${n.ok ? '' : ' todo-state-isheld'}" title="${escQ(n.kind)}">${escHtml(n.name)} = ${escHtml(String(val))}</span>`;
  }).join(' ');
  if (p.names.length > shown.length) h += ` <span class="io-preview-ok">and ${p.names.length - shown.length} more</span>`;
  for (const w of p.warnings.slice(0, 6)) h += `<div class="io-preview-bad">${escHtml(w)}</div>`;
  if (p.warnings.length > 6) h += `<div class="io-preview-bad">and ${p.warnings.length - 6} more warnings</div>`;
  return h;
}
function openVarBaseDialog(node) {
  if (!node || node.type !== 'base' || node.qbase) return;
  const on = !!node.varbase;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-dollar-sign', fb: '$' },
    guideId: 'varbase',
    title: on ? 'Variable names' : 'Use rows as variables',
    submitLabel: on ? 'Save' : 'Turn on',
    fields: [
      { key: 'name', label: 'Base name (optional)', placeholder: 'e.g. Monsters',
        value: node.varbase?.name || '',
        preview: v => varBasePreviewHtml(node, v),
        hint: 'Each row becomes variables you can use anywhere: {Orc.HP} in text, {= Orc.HP + 5} in math. A cell starting with = computes (it can reference other variables); a number is a number; anything else is text. For a rolled, re-rollable value, make the cell a pill: type {2d6} in it and click the pill to re-roll. Naming the base puts every row under that name, like Monsters.Orc.HP, and lets you total a column with {= sum(Monsters.HP)}.' },
    ],
    onSubmit: v => {
      pushUndo();
      node.varbase = { name: varBaseName(v.name) || undefined };
      markDirty();
      refreshTable(node);
      flashHint(on ? 'Variable names updated.' : 'Rows now declare variables. Use them like {Orc.HP} or {= Orc.HP + 5}.');
    },
  });
}

// Create a query base at a point, mirroring createBaseAt's non-destructive rule:
// an empty point becomes the query base in place; a content-bearing point keeps
// its text and the base lands as the next sibling.
function qbaseCreateAt(nodeId, expr, cols, sort = null) {
  const node = nodeById(nodeId); if (!node) return;
  if (activeContentId === nodeId)
    document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`)?.blur();
  pushUndo();
  const cfg = { expr, cols, ...(sort ? { sort } : {}) };
  if (!node.text.trim()) {
    node.text = ''; node.type = 'base'; node.checked = false; node.qbase = cfg;
    markDirty(); render(); focusNode(nodeId); return;
  }
  const parent = parentOf(nodeId); if (!parent) { markDirty(); render(); return; }
  const idx = parent.children.findIndex(k => k.id === nodeId);
  const base = mkNode('', 'base'); base.qbase = cfg;
  parent.children.splice(idx + 1, 0, base);
  nodeMap.set(base.id, base); parentMap.set(base.id, parent);
  markDirty(); render(); focusNode(base.id);
}

// table-view-proposal.md slice 1: a list's table view is a query base that reads the points beside
// it (scope 'siblings'), inserted as the list's FIRST point (the "total on top, list beneath" shape),
// so it shows in the outline and when zoomed into the list, and travels with the list. One undo.
function createListTableView(list, cols) {
  if (!list || !Array.isArray(list.children) || !cols) return;
  document.querySelector('.node-content[data-editing]')?.blur();   // commit an open point first
  pushUndo();
  const base = mkNode('', 'base');
  base.qbase = { expr: '', cols, scope: 'siblings' };
  list.children.unshift(base);
  nodeMap.set(base.id, base); parentMap.set(base.id, list);
  list.collapsed = false;
  markDirty(); render(); focusNode(base.id);
  flashHint('Showing these points as a table view. Edit a value in it and the point changes too.');
}

function editQuery(node, key) {
  const q = node?.query?.find(x => x.key === key);
  if (!q) return;
  openQueryDialog({
    title: 'Edit query',
    submitLabel: 'Save',
    expr: q.expr,
    scope: q.scope || '',
    onResult: (expr, scope) => {
      q.expr = expr;
      if (scope) q.scope = scope; else delete q.scope;   // 4c: reflect the toggle both ways
      markDirty();
      // repaint the host point so the new results show; in edit mode it unfolds to {query: expr} text
      // (LEAN FLOOR: query is inline-editable), reflecting the just-saved expr.
      const content = document.querySelector(`.node-content[data-id="${CSS.escape(node.id)}"]`);
      if (content) content.innerHTML = content.dataset.editing ? editModeHTML(node) : renderContentHTML(node);
      else render();
    },
  });
}

function editSeq(node, key) {
  const sq = node?.seq?.find(x => x.key === key);
  if (!sq) return;
  openSeqDialog({
    title: 'Edit sequence',
    submitLabel: 'Save',
    name: sq.name, def: seqDefString(sq),
    onResult: (result) => {
      Object.assign(sq, result);
      markDirty();
      repaintNodeContent(node);
    },
  });
}

// Math chips: constants + operators that are tedious to type, plus the most
// common functions with a placeholder so the user types straight through.
const MATH_CHIPS = [
  { label:'π',     insert: 'π' },
  { label:'e',     insert: 'e' },
  { label:'^',     insert: '^' },
  { label:'√',     insert: '√' },
  { label:'()',    insert: el => insertAndSelect(el, '(', 'expr', ')') },
  { label:'if',    insert: el => insertAndSelect(el, 'if(', 'cond', ', then, else)') },
  { label:'? :',   insert: el => insertAndSelect(el, '', 'cond', ' ? then : else') },
  { label:'sin',   insert: el => insertAndSelect(el, 'sin(', 'x', ')') },
  { label:'cos',   insert: el => insertAndSelect(el, 'cos(', 'x', ')') },
  { label:'log',   insert: el => insertAndSelect(el, 'log(', 'x', ')') },
  { label:'abs',   insert: el => insertAndSelect(el, 'abs(', 'x', ')') },
  { label:'round', insert: el => insertAndSelect(el, 'round(', 'x', ')') },
];

// #1281 residual: the rollup reducers as click chips, so a total is built without typing a function
// name (avg/count/min/max, not just sum). Each inserts fn(prop) with `prop` selected, ready for a
// property-key chip to replace it — click sum, then click cost, and you have sum(cost), no keyboard.
const REDUCER_CHIPS = ['sum', 'avg', 'count', 'min', 'max'].map(fn =>
  ({ label: fn + '( )', title: 'Roll up a number property over the children', insert: el => insertAndSelect(el, fn + '(', 'prop', ')') }));

// Clickable chips give date math ("30 days from today", "days until the deadline") the same front door
// the reducers have (P2, #1323), reusing the existing functions, no new syntax (P5).
// asdate() wraps a number as a calendar date; the rest read as their question. Each seeds a selected
// placeholder so the next click/keystroke replaces it, exactly like the reducer + property chips.
const DATE_CHIPS = [
  { label: 'today',          title: 'Insert today (dates are numbers, so today does date math)', insert: 'today' },
  { label: 'asdate( )',      title: 'Show a number as a calendar date', insert: el => insertAndSelect(el, 'asdate(', 'today + 30', ')') },
  { label: 'daysbetween( )', title: 'Count the days from one date to another', insert: el => insertAndSelect(el, 'daysbetween(', 'today, due', ')') },
  { label: 'addmonths( )',   title: 'Shift a date by whole months', insert: el => insertAndSelect(el, 'addmonths(', 'today, 1', ')') },
];
// #1281 residual: the document's own property keys as chips, so a key is PICKED, never typed — the last
// mile of "put a number on this bullet, then total it." Replaces the `prop` placeholder a reducer chip
// leaves selected. Capped so the row never floods; empty (no chips) when the doc has no properties yet.
function propKeyChips() {
  return collectPropKeys(root).slice(0, 8).map(k =>
    ({ label: k, title: 'Insert the property ' + k, insert: el => insertAndSelect(el, '', k, '') }));
}
// #1937: the roll-up the no-syntax doors write (+ Total: sum(KEY)) as { fn, key }, else null.
function plainRollup(expr) {
  const m = /^\s*(sum)\s*\(\s*([A-Za-z_]\w*)\s*\)\s*$/.exec(String(expr ?? ''));
  return m ? { fn: m[1], key: m[2] } : null;
}
function rollupExpr(parts) { return parts.fn + '(' + parts.key + ')'; }
// The property keys on the points a child roll-up reads, current key first, each once whatever its case.
function rollupKeyChoices(children, current) {
  const keys = [];
  const add = k => { k = String(k || '').trim(); if (k && !keys.some(x => x.toLowerCase() === k.toLowerCase())) keys.push(k); };
  add(current);
  for (const c of children || []) for (const p of c.props || []) add(p.key);
  return keys;
}

function openMathDialog({ title, submitLabel, expr = '', existing = null, node = null, bare = false, fmt = null, lede = '', onResult }) {
  const saveScope = () => node ? resolveNodeScope(node, ancestorsOf(node), collectVars()) : collectVars();   // #1657
  // #946: assemble a fmt from the dialog's three format fields (or null) — thousands separators are
  // the default, so an ordinary pill needs none of these.
  const fmtOf = all => all ? parseNumFmt(all.decimals, all.prefix, all.suffix, all.sigfigs, all.time) : null;
  // #1666: a rollup that inherits h:mm opens with the box ticked, so the dialog shows what the pill does,
  // and unticking it stores { time: false } so the opt-out sticks (an empty fmt would inherit again).
  // Keyed on what the rollup WOULD inherit, so re-saving an opted-out pill keeps its opt-out.
  const inherits = !!rollupFmt(node, expr, null)?.time;
  // #1937: in Guided, the shape + Total writes is edited through a picker; the formula waits behind a disclosure.
  const plain = isGuided() && node && plainRollup(expr);
  openInsertDialog({
    icon: { fa:'fa-solid fa-calculator', fb:'🖩' },
    title, lede,
    guideId: 'math',   // #466
    submitLabel: submitLabel || 'Insert',
    fields: [
      ...(plain ? [{ key: 'rollkey', type: 'pick', front: 'expr', label: 'What to add up', options: rollupKeyChoices(node.children, plain.key),
        pick: all => plainRollup(all.expr)?.key ?? null,
        onPick: (key, inputs) => { inputs.expr.value = rollupExpr({ fn: plain.fn, key }); },
        hint: 'The property on the points below to total.' }] : []),
      {
        key: 'expr',
        label: 'Expression',
        disclose: plain && 'Edit as a formula',
        placeholder: 'e.g. 2+2, sqrt(16), 2*pi*r, x > 0 ? x : 0, c2f(20), sum(cost), words(subtree)',
        value: expr,
        chips: [...MATH_CHIPS, ...REDUCER_CHIPS, ...DATE_CHIPS, ...propKeyChips()],
        hint: 'A live calculation over variables and child points. Full reference in the concept guide.',
        // live preview rendered right below the input as the user types. Reads the other fields
        // (second arg) so the preview pill matches how it will render (value-only + number format).
        preview: (v, all) => {
          if (!v) return '';
          const vars = pillScopeAt(node, existing, collectVars());   // #1657: the pill's scope, props and position included
          const r = evalMath(expandAggExpr(v, node, vars), vars); // node → sum/avg/count(prop) preview against real children
          if (r === null) {
            const ex = expandAggExpr(v, node, vars), why = mathErrorReason(ex, vars, _varCycles, collectVars());   // doc-wide map: names "declared later" as the pill does
            const phrase = mathHabitPhrase(ex, why) || mathReasonPhrase(why, ex, mathUnknownName(ex, vars));   // #1872: name the habit, quote the name
            return `<span class="io-preview-bad">Invalid expression${phrase ? ': ' + phrase : ''}</span>`;
          }
          const f = fmtOf(all);
          // node as the host so the preview pill's own aggregation resolves too, and #1657: its
          // recompute reads the same positional vars. `{ preview: true }` strips the pill's
          // interactive chrome (#1181), which would be inert inside the very dialog that click opens.
          return withRenderContext(node, { vars: pillVarsAt(node, existing, renderVarMap) },
            () => renderMathPill('preview', { key:'preview', expr:v, result:formatMathDisplay(r, v, f), bare: !!(all && all.bare), fmt: f }, { preview: true }));
        },
      },
      {
        key: 'bare',
        type: 'checkbox',
        label: 'Show as plain text (no pill)',
        value: bare,
        hint: 'The number reads as part of the sentence. Click it to edit.',
      },
      {
        key: 'decimals',
        label: 'Decimal places',
        value: (fmt && Number.isInteger(fmt.decimals)) ? String(fmt.decimals) : '',
        placeholder: 'auto (e.g. 2 for money)',
        exclusiveWith: 'sigfigs',
        hint: 'How many digits after the point. Blank rounds automatically; big numbers always group thousands.',
      },
      {
        key: 'sigfigs',
        label: 'Significant figures',
        value: (fmt && Number.isInteger(fmt.sigfigs)) ? String(fmt.sigfigs) : '',
        placeholder: 'e.g. 3',
        hint: 'Digits that count, ignoring leading zeros. Unlike decimal places it holds across scales: 3 gives 0.0124 and 1,240. An alternative to decimal places, not an addition.',
        exclusiveWith: 'decimals',
      },
      {
        key: 'prefix',
        label: 'Prefix',
        value: (fmt && fmt.prefix) || '',
        placeholder: 'e.g. $',
      },
      {
        key: 'suffix',
        label: 'Suffix',
        value: (fmt && fmt.suffix) || '',
        placeholder: 'e.g. kg or %',
      },
      { key: 'time', type: 'checkbox', label: 'Show as hours and minutes (h:mm)', value: fmt ? !!fmt.time : inherits,
        hint: 'Reads a number of hours as a duration: 2.0833 shows as 2:05. Type durations as 1:15 in a property and they total as hours.' },
    ],
    // Save accepts what typing {= …} promotes (makeBraceArtifact's scope: doc-wide vars + props), so a
    // formula ahead of its declaration saves and then reads "declared later", as the typed one does.
    validate: v => { const vars = saveScope(); return evalMath(expandAggExpr(v.expr, node, vars), vars) !== null; },
    onSubmit: v => {
      const vars = saveScope();
      const r = evalMath(expandAggExpr(v.expr, node, vars), vars);
      if (r === null) return;
      const roll = { key: existing || mathKey(), expr: v.expr, result: formatMathResult(r) };
      if (v.bare) roll.bare = true;   // absent unless on, so ordinary records stay lean
      let f = parseNumFmt(v.decimals, v.prefix, v.suffix, v.sigfigs, v.time);
      if (inherits && !v.time) f = Object.assign(f || {}, { time: false });   // #1666: the opt-out
      if (f) roll.fmt = f;            // absent unless the user set a format
      onResult(roll);
    },
  });
}

// ε: the base-column twin of the math pill's number format. The same three fields
// (Decimal places / Prefix / Suffix, copied from openMathDialog) set node.colFmt for a
// column, so a Number column can read as money/measure/percent. onSubmit routes through
// parseNumFmt → mtSetColFmt (drop-when-all-null); a live preview shows a sample number.
function openColFmtDialog(node, colIdx) {
  const cur = (node.qbase ? qbaseColList(node.qbase.cols)[colIdx]?.fmt : node.colFmt?.[colIdx]) || null;
  openInsertDialog({
    icon: { fa:'fa-solid fa-hashtag', fb:'#' },
    title: 'Number format',
    guideId: 'number-format',   // #466: deep-link the ? to the Formatting numbers guide
    submitLabel: 'Apply',
    fields: [
      {
        key: 'decimals',
        label: 'Decimal places',
        value: (cur && Number.isInteger(cur.decimals)) ? String(cur.decimals) : '',
        placeholder: 'auto (e.g. 2 for money)',
        exclusiveWith: 'sigfigs',
        hint: 'How many digits after the point. Blank rounds automatically; numbers always group thousands.',
        // live sample so the format is visible before Apply (reads all three fields via `all`).
        preview: (v, all) => {
          const f = parseNumFmt(all.decimals, all.prefix, all.suffix, all.sigfigs, all.time);
          // The class is NOT repeated here (#1184): this span renders INSIDE the div that already
          // carries it, and a second `.io-preview` would make the named group above ambiguous to
          // read, and a selector-based guard cannot tell the two apart.
          return `<span>1200 reads <strong>${escHtml(formatNumDisplay(1200, f))}</strong></span>`;
        },
      },
      {
        key: 'sigfigs',
        label: 'Significant figures',
        value: (cur && Number.isInteger(cur.sigfigs)) ? String(cur.sigfigs) : '',
        placeholder: 'e.g. 3',
        hint: 'Digits that count, ignoring leading zeros. Unlike decimal places it holds across scales: 3 gives 0.0124 and 1,240. An alternative to decimal places, not an addition.',
        exclusiveWith: 'decimals',
      },
      { key: 'prefix', label: 'Prefix', value: (cur && cur.prefix) || '', placeholder: 'e.g. $' },
      { key: 'suffix', label: 'Suffix', value: (cur && cur.suffix) || '', placeholder: 'e.g. kg or %' },
      { key: 'time', type: 'checkbox', label: 'Show as hours and minutes (h:mm)', value: !!(cur && cur.time),
        hint: 'Reads a number of hours as a duration: 2.0833 shows as 2:05. Type durations as 1:15 in a property and they total as hours.' },
    ],
    onSubmit: v => mtSetColFmt(node, colIdx, parseNumFmt(v.decimals, v.prefix, v.suffix, v.sigfigs, v.time)),
  });
}

// Edit an existing math expression in-place; re-evaluates and updates the pill.
// Re-roll a generative math pill ({= 1d6+2}): re-freeze its dice, recompute, repaint. A document edit
// like a dice re-roll — pushUndo (one Undo reverts it), markDirty, announce the new value (P4). Local
// repaint (a math pill's value is not referenced by name, so only its own point changes).
function rerollMath(node, key, _opts = {}) {
  const m = node?.math?.find(x => x.key === key);
  if (!m || !m.gen) return;
  pushUndo();
  m.rolled = freezeDiceInExpr(m.expr);
  markDirty();
  repaintNodeContent(node);
  const sc = pillScopeAt(node, key, collectVars());
  const v = evalMath(expandAggExpr(m.rolled, node, sc), sc);
  if (v !== null && Number.isFinite(v)) announce(m.expr + ' is now ' + formatMathResult(v));
}
function editMath(node, key) {
  const m = node?.math?.find(x => x.key === key);
  if (!m) return;
  const empty = firstEmptyRollup(m.expr, node, { extrema: true });
  openMathDialog({
    title: 'Edit expression',
    // The pill's own reason, for whoever clicked it to find out: hover is not there on touch.
    lede: empty ? totalBesideTip(m.expr, node, empty, parentOf(node.id)) || emptyRollupTip(m.expr, node, empty) : '',
    submitLabel: 'Save',
    expr: m.expr, existing: key, node, bare: !!m.bare, fmt: m.fmt || null,
    onResult: roll => {
      Object.assign(m, { expr: roll.expr, result: roll.result });
      if (roll.bare) m.bare = true; else delete m.bare;   // reflect the toggle both ways
      if (roll.fmt) m.fmt = roll.fmt; else delete m.fmt;   // #946: reflect the format both ways
      markDirty();
      const el = repaintNodeContent(node);
      repaintComputedDependents(node.id);   // #1109: sidecar-only edit; the text gate never fires
      el?.querySelector(`.math-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('math-edited');
    },
  });
  if (!isAuditableAgg(m.expr)) return;
  const explain = document.createElement('button');   // the magnifier needs hover; this is its door on touch
  explain.type = 'button'; explain.className = 'io-btn'; explain.textContent = 'Explain'; explain.style.marginRight = 'auto';
  explain.title = 'See every point that went into this number';
  explain.addEventListener('click', () => openPillAudit(node, key));
  ioCard.querySelector('.io-foot')?.prepend(explain);
}

function pruneMath(node) {
  if (!node.math?.length) return;
  node.math = node.math.filter(m => node.text.includes(`[[math:${m.key}]]`));
}

// ─── variables ───────────────────────────────────────────────────────────────
// A node carries a `vars` array of {key, name, expr}; the text holds [[var:KEY]]
// tokens resolved via collectVars() at render time. The name becomes available
// as an identifier in evalMath and parseDice throughout the document.

// Validate an identifier: a-z, 0-9, underscore, must start with a letter/underscore.
const VAR_NAME_RE = /^[a-z_][a-z0-9_]*$/i;

// #1777: why the variable dialog cannot save, and which field that is about; null when it can.
// The Save button's disabled state and a keyboard Enter both read this, so they cannot disagree.
function varDialogRefusal(name, expr, mode, vars) {
  const nm = String(name).trim(), ex = String(expr).trim();
  if (!VAR_NAME_RE.test(nm)) return { field: 'name', why: nm
    ? `Not saved. "${nm}" is not a variable name. Use letters, digits and _, starting with a letter or _.`
    : 'Not saved. The variable needs a name.' };
  if (mode === 'pick') return ex ? null : { field: 'expr', why: 'Not saved. A random pick needs something to pick from.' };
  // #952: an uncertain value is a valid Formula-lane value too (evalMath cannot parse `to`)
  if (ex === '' || evalMath(ex, vars) !== null || varDeclKind(ex, vars) === 'dist') return null;
  return { field: 'expr', why: 'Not saved. The value is not a valid expression.' };
}

// Chips that insert common values/expressions into the variable dialog.
const VAR_CHIPS = [
  { label:'π',   insert: 'π' },
  { label:'e',   insert: 'e' },
];

function openVarDialog({ title, submitLabel, name = '', expr = '', kind = undefined, seed = undefined, existing = null, onResult }) {
  const varMap  = collectVars();
  // Dotted names (variable-base projections) are excluded: a card would seed a name that
  // can never pass VAR_NAME_RE validation here — those are edited on their base instead.
  const allDefs = Object.keys(_varActiveExprs).filter(nm => !nm.includes('.')).sort().map(nm => ({
    name: nm, expr: _varActiveExprs[nm], val: varMap[nm],
  }));
  let mode = kind === 'pick' ? 'pick' : 'formula'; // value type: formula | random pick

  ioCard.innerHTML = '';

  // The shell owns head, footer, cancel and the globals (UXP-247). The body keeps its picker grid and
  // its io-seg mode control, the two things the field-vocabulary plan cannot express.
  const _shell = openDialogShell({
    // #1144: 'variables' is the entry id; 'var' is only a covers token, which openGuide never reads
    icon: { fa:'fa-solid fa-dollar-sign', fb:'$' }, title, guideId: 'variables', ariaLabel: 'Variable',
    draftKey: 'var-dialog',
    // the MODE is part of the seed: restoring text without the toggle it was typed under would hand
    // back a value the dialog then validates by the wrong rule
    seeds: { name: String(name || ''), expr: String(expr || ''), mode: String(kind === 'pick' ? 'pick' : 'formula') },
  });

  // Known-variable picker (only when vars exist)
  // The cards keep their click (the keyboard is added beside the mouse path, never by
  // converting the control) and carry the Phase 1 kit (#1586): role=button, a name, aria-pressed for the pick,
  // and Enter/Space through the SAME closure as the click. The grid is ONE roving Tab stop with the
  // arrows inside it (roveIndex/roveTo), because a document can declare dozens of variables and a
  // Tab stop per card would stand between the user and the Name field.
  let cardEls = [];
  // the pick, said three ways that must not drift apart: the ring, aria-pressed, and the Tab stop
  const markPicked = card => cardEls.forEach(c => {
    const on = c === card;
    c.classList.toggle('selected', on);
    c.setAttribute('aria-pressed', String(on));
    c.setAttribute('tabindex', on ? '0' : '-1');
  });
  if (allDefs.length > 0) {
    const sec = document.createElement('div'); sec.className = 'io-field';
    const lab = document.createElement('label'); lab.textContent = 'Known variables';
    const grid = document.createElement('div'); grid.className = 'var-pick-grid';
    grid.setAttribute('role', 'group'); grid.setAttribute('aria-label', 'Known variables');
    allDefs.forEach(({ name: nm, expr: ex, val }, i) => {
      const card = document.createElement('div'); card.className = 'var-pick-card';
      card.title = `${nm} = ${ex}`;
      const shown = val !== undefined ? formatVarValue(val) : '?';
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', i === 0 ? '0' : '-1');   // one Tab stop for the grid (roveIndex)
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', `Use variable ${nm}` + (val !== undefined ? `, value ${shown}` : ''));
      const nameEl = document.createElement('div'); nameEl.className = 'var-pick-name'; nameEl.textContent = '$' + nm;
      const valEl  = document.createElement('div'); valEl.className  = 'var-pick-val';  valEl.textContent  = shown;
      card.append(nameEl, valEl);
      const pick = () => {
        markPicked(card);
        setMode(typeof val === 'string' ? 'pick' : 'formula'); // pick values are strings
        nameInp.value = nm; exprInp.value = ex;
        nameInp.dispatchEvent(new Event('input')); exprInp.dispatchEvent(new Event('input'));
        validate();
      };
      card.addEventListener('click', pick);
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      cardEls.push(card);
      grid.appendChild(card);
    });
    grid.addEventListener('keydown', e => {
      const at = cardEls.indexOf(document.activeElement);
      const to = roveIndex(e.key, at, cardEls.length);   // shared core: arrows step, Home/End, ends clamp
      if (to === null) return;
      e.preventDefault();
      roveTo(cardEls[at], cardEls[to]);
    });
    sec.append(lab, grid); ioCard.appendChild(sec);
  }

  // Name field
  const nameWrap = document.createElement('div'); nameWrap.className = 'io-field';
  const nameLab  = document.createElement('label'); nameLab.textContent = 'Name';
  const nameInp  = document.createElement('input'); nameInp.type = 'text';
  nameInp.placeholder = 'e.g. r, str_mod, dmg_bonus'; nameInp.value = name;
  nameInp.spellcheck = false; nameInp.autocomplete = 'off';
  const nameHint = document.createElement('div'); nameHint.className = 'io-hint';
  nameHint.textContent = 'Used in math (2*pi*r) and dice (2d6+str_mod) throughout this document.';
  nameWrap.append(nameLab, nameInp, nameHint); ioCard.appendChild(nameWrap);

  // Value-type selector: Formula (math expression) | Random pick (grammar source)
  const segWrap = document.createElement('div'); segWrap.className = 'io-field';
  const segLab  = document.createElement('label'); segLab.textContent = 'Value type';
  const segRow  = document.createElement('div'); segRow.className = 'io-seg';
  segRow.setAttribute('role', 'group'); segRow.setAttribute('aria-label', 'Value type');
  const segFormula = document.createElement('button'); segFormula.type = 'button';
  segFormula.className = 'io-seg-btn'; segFormula.textContent = 'Formula';
  const segPick = document.createElement('button'); segPick.type = 'button';
  segPick.className = 'io-seg-btn'; segPick.textContent = 'Random pick';
  segRow.append(segFormula, segPick);
  segWrap.append(segLab, segRow); ioCard.appendChild(segWrap);
  segFormula.addEventListener('click', () => { setMode('formula'); exprInp.focus(); });
  segPick.addEventListener('click', () => { setMode('pick'); exprInp.focus(); });

  // Expression field (label/placeholder/hint/preview swap with the value type)
  const exprWrap = document.createElement('div'); exprWrap.className = 'io-field';
  const exprLab  = document.createElement('label'); exprLab.textContent = 'Value (optional)';
  const exprInp  = document.createElement('input'); exprInp.type = 'text';
  exprInp.placeholder = 'e.g. 5, 2*pi, sqrt(16); leave blank to just display';
  exprInp.value = expr; exprInp.spellcheck = false; exprInp.autocomplete = 'off';
  // #1184: this dialog builds its fields by hand rather than through openInsertDialog's descriptors,
  // so it needs the same naming applied here or it stays the one unlabelled preview in the app.
  const prev = document.createElement('div'); prev.className = 'io-preview';
  prev.setAttribute('role', 'group');
  prev.setAttribute('aria-label', 'Preview: ' + exprLab.textContent);
  const updatePrev = () => {
    const v = exprInp.value.trim(); if (!v) { prev.innerHTML = ''; return; }
    if (mode === 'pick') {
      // sample expansion — display only; the real roll happens once, on submit
      const sample = rollPickSource(v);
      prev.innerHTML = sample === null ? ''
        : `<span class="var-preview-result">${escHtml(sample)}</span> <span class="io-hint" style="display:inline">(sample; rolls fresh on ${existing ? 'save' : 'insert'})</span>`;
      return;
    }
    // #952: an uncertain value ({100 to 200}) is a valid Formula-lane value; preview it the way
    // the estimate dialog does (fixed seed, so it stays still while typing) rather than calling
    // it invalid. The real seed is minted on submit.
    if (varDeclKind(v, collectVars()) === 'dist') {
      const draw = sampleUncertain(v, EST_N, 0x9e3779b9, null, collectVars()) || [];
      const sm = distSummary(draw);
      if (!sm) { prev.innerHTML = '<span class="io-preview-bad">No finite samples</span>'; return; }
      // #1101 P2 DOOR. percentile()/chanceover() take a NAMED distribution, so this dialog — not the
      // estimate dialog, whose pills are anonymous and have nothing to reference — is where they are
      // discoverable. Shown with THIS variable's name and a threshold drawn from its own middle, so
      // the line is copy-pasteable rather than an abstract example the reader has to translate.
      const nm = (nameInp.value.trim() || 'name').toLowerCase();
      const mid = distQuantile(draw, 0.5);
      // Derived from the NUMBER, never from the formatted string (#1177): estNumFmt groups thousands,
      // so `Number("700,000")` is NaN. A display string is not a number.
      // toPrecision(3) matches the precision shown beside it and rounds to something a reader would
      // actually type: a median of 149823.4 teaches 150000, not 149823.
      const t = Number.isFinite(mid) ? +(+mid.toPrecision(3)) : 0;
      prev.innerHTML =
          `<span class="var-preview-result">${escHtml(`${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})`)}</span>`
        + ` <span class="io-hint" style="display:inline">(uncertain; every reference to this name shows the same draw)</span>`
        + `<div class="io-hint" style="margin-top:5px">Ask more of it anywhere in the document:`
        + ` <code>{= percentile(${escHtml(nm)}, 90)}</code> is ${escHtml(estNumFmt(distQuantile(draw, 0.9)))},`
        + ` <code>{= chanceover(${escHtml(nm)}, ${escHtml(String(t))})}</code> is ${escHtml(estNumFmt(distChanceOver(draw, t)))}% </div>`;
      return;
    }
    const r = evalMath(v, collectVars());
    prev.innerHTML = r === null ? '<span class="io-preview-bad">Invalid expression</span>'
      : `<span class="var-preview-result">${escHtml(formatMathResult(r))}</span>`;
  };
  const chipsRow = buildChipRow(VAR_CHIPS, exprInp, validate);
  const exprHint = document.createElement('div'); exprHint.className = 'io-hint';
  exprHint.textContent = 'Leave blank to display an existing variable without redefining it. May reference other variables (area = pi*r^2), or hold an uncertain value (100 to 200) that every reference draws from together.';
  exprWrap.append(exprLab, exprInp, prev, chipsRow, exprHint); ioCard.appendChild(exprWrap);

  // Swap the expression field between the two value types. A random pick's value
  // is text rolled ONCE from a grammar source and frozen until re-rolled; it is
  // not usable in math.
  function setMode(m) {
    mode = m;
    const pick = m === 'pick';
    segFormula.classList.toggle('on', !pick); segFormula.setAttribute('aria-pressed', String(!pick));
    segPick.classList.toggle('on', pick);     segPick.setAttribute('aria-pressed', String(pick));
    exprLab.textContent = pick ? 'Pick from' : 'Value (optional)';
    exprInp.placeholder = pick
      ? 'e.g. dragon|wyrm 2|drake · 2d6 · {color} {beast} · a table name'
      : 'e.g. 5, 2*pi, sqrt(16); leave blank to just display';
    exprHint.textContent = pick
      ? 'Options split on | (weights: dragon 2), dice (2d6), a rule/table name or a template like {color} {beast}. Rolled once; every {name} reference shows the same value until you re-roll the pill.'
      : 'Leave blank to display an existing variable without redefining it. May reference other variables (area = pi*r^2), or hold an uncertain value (100 to 200) that every reference draws from together.';
    chipsRow.style.display = pick ? 'none' : '';
    // D2 two-verb rule: a random-pick var is generative → create=Roll, edit=Save;
    // a formula var is static → its submitLabel (Insert / Save).
    okBtn.textContent = pick ? (existing ? 'Save' : 'Roll') : (submitLabel || 'Insert');
    updatePrev(); validate();
  }

  _shell.wireDraft(
    () => ({ name: nameInp.value, expr: exprInp.value, mode }),
    v => { nameInp.value = v.name ?? ''; exprInp.value = v.expr ?? ''; if (v.mode === 'pick' || v.mode === 'formula') mode = v.mode; });
  const _cancelVar = _shell.close;

  _shell.mountFooter([
    { key: 'cancel', role: 'dismiss', label: 'Cancel' },
    { key: 'ok', role: 'commit', label: submitLabel || 'Insert', onClick: () => submit() },
  ]);
  // setMode() below rewrites this button's text (the D2 two-verb rule: a random-pick var creates
  // with "Roll", a formula var with its submitLabel), which is exactly why the shell hands the
  // element back rather than owning the label.
  const okBtn = _shell.btns.ok;

  const valid = () => varDialogRefusal(nameInp.value, exprInp.value, mode, collectVars()) === null;
  function validate() {
    okBtn.disabled = !valid();
    markFieldInvalid(nameInp, false); markFieldInvalid(exprInp, false);   // a refusal's mark lasts until the next edit
  }
  function submit() {
    // #1777: the button disables, but Enter in a field still arrives here, so a refusal must speak
    const no = varDialogRefusal(nameInp.value, exprInp.value, mode, collectVars());
    if (no) return refuseDialogSave(no.field === 'name' ? nameInp : exprInp, no.why);
    delete _insertDrafts['var-dialog'];   // UXP-246: committed, so the kept draft has served its purpose
    const nm = nameInp.value.trim(), ex = exprInp.value.trim();
    if (mode === 'pick') {
      const pr = rollPickRecord(ex);                        // THE roll — once, here (contest-aware)
      if (pr === null) return;
      closeIo();
      onResult({ key: existing || varKey(), name: nm, kind: 'pick', expr: ex, rolled: pr.rolled, versus: pr.versus, faces: pr.faces });
      return;
    }
    closeIo();
    // #952: the Formula lane covers uncertain values too. Classify with the SAME varDeclKind the
    // typed {name := expr} path uses, so the dialog and the text syntax can never disagree about
    // what a body means. A pre-existing seed is kept (editing the name must not re-draw); a new
    // declaration mints one.
    if (varDeclKind(ex, collectVars()) === 'dist') {
      onResult({ key: existing || varKey(), name: nm, expr: ex, kind: 'dist', seed: seed || estNewSeed(), rolled: undefined });
      return;
    }
    // kind/rolled explicitly undefined so editing a pick into a formula clears them
    onResult({ key: existing || varKey(), name: nm, expr: ex, kind: undefined, rolled: undefined, seed: undefined });
  }

  [nameInp, exprInp].forEach(inp => {
    inp.addEventListener('input', () => { if (inp === exprInp) updatePrev(); validate(); });
    inp.addEventListener('keydown', e => {
      if (e.key !== 'Tab') e.stopPropagation(); // protect global shortcuts; Tab bubbles to the focus trap
      if (e.key === 'Escape') { e.preventDefault(); _cancelVar(); }   // UXP-246: keep the draft
      else if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
  });

  // Highlight the card matching the pre-filled name (edit mode)
  if (name) {
    const match = cardEls.find(c => c.title.startsWith(name.toLowerCase() + ' ') || c.title.startsWith(name + ' '));
    if (match) markPicked(match);   // #1586: pressed, and the group's Tab stop, not only the ring
  }

  setMode(mode); // applies label/placeholder/hint/button text, then validates + previews
  // #1777: editing an existing variable is almost always changing its value; the name is its identity
  const first = existing ? exprInp : nameInp;
  requestAnimationFrame(() => { first.focus(); first.select(); });
}

// ONE name for one door (#1403): the bullet-menu row, the dialog it opens and the pill's own pencil
// all read the same words.
function varEditLabel(kind) {
  return kind === 'pick' ? 'Edit random variable' : kind === 'dist' ? 'Edit uncertain variable' : 'Edit variable';
}

function editVar(node, key) {
  const v = node?.vars?.find(x => x.key === key);
  if (!v) return;
  openVarDialog({
    title: varEditLabel(v.kind),
    submitLabel: 'Save',
    name: v.name, expr: v.expr, kind: v.kind, seed: v.seed, existing: key,
    onResult: result => {
      // assign the full shape: a pick→formula save must clear kind+rolled
      // (undefined fields drop out of the JSON sidecar on serialize). #952 adds `seed`, which
      // must be assigned on BOTH arms so a dist→formula save clears it and a formula→dist mints it.
      Object.assign(v, { name: result.name, expr: result.expr, kind: result.kind, rolled: result.rolled, seed: result.seed, faces: result.faces });
      markDirty();
      // A variable's value is document-wide: {name} / {= name * …} references in OTHER points
      // depend on it, so a dialog Save must re-render everything, not just the declaring node.
      render();
    },
  });
}

// Re-roll a random-pick variable from its declaration pill: re-expand the stored
// source ONCE, freeze the new value, and repaint so every {name} reference
// document-wide shows it. This is the only place besides declaration/dialog-save
// where the grammar engine runs for a pick.
function rerollPickVar(node, key, opts) {
  const v = node?.vars?.find(x => x.key === key);
  if (!v || v.kind !== 'pick') return;
  const pr = rollPickRecord(v.expr);
  if (pr === null) return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  v.rolled = pr.rolled;
  v.versus = pr.versus;   // #1243: carry (or clear) the contest's two-sided display record
  v.faces = pr.faces;     // G5: carry (or clear) the dice face(c, n) reads
  const shown = v.versus ? `${v.versus.leftTotal} vs ${v.versus.rightTotal} = ${pr.rolled}` : pr.rolled;
  markDirty();
  const label = v.name || 'Contest';   // #1243: a bare `{A vs B}` contest has no name
  announce(`${label} re-rolled: ${shown}`);
  logRoll(node, label, shown);   // #918
  if (opts?.repaintAll === false) return; // edit-mode caller swaps its own buffer
  render();
  document.querySelector(`.var-pill[data-key="${CSS.escape(key)}"]`)?.classList.add('var-rolled');
}

// #952: re-seed a DISTRIBUTION variable in place. The gesture is the existing one (body-click
// re-rolls a generative pill); what makes it different from rerollEst is reach — every reference
// below this declaration derives from this seed, so all of them move together on one click. That
// correlation is the feature, and this is where a user sees it happen.
function rerollDistVar(node, key, opts) {
  const v = node?.vars?.find(x => x.key === key);
  if (!v || v.kind !== 'dist') return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  v.seed = estNewSeed();
  markDirty();
  const head = varDistHeadline(v, collectVars());
  announce(head ? `${v.name} re-sampled: ${head}` : `${v.name} re-sampled`);
  logRoll(node, v.name, head || '');   // #918
  if (opts?.repaintAll === false) return; // edit-mode caller swaps its own buffer
  render();
  document.querySelector(`.var-pill[data-key="${CSS.escape(key)}"]`)?.classList.add('var-rolled');
}

// Write a short message into the polite live region so screen readers hear
// value changes (re-rolls) without focus moving. Cleared-then-set so repeating
// the same text still announces.
function announce(msg) {
  const el = document.getElementById('a11y-live');
  if (!el) return;
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = msg; });
}

// UXP-241: which of an overlay's two rendered strings is the honest thing to announce. The graph
// and the timeline both headline a live count in .graph-count, and both rewrite it on a toggle
// without moving focus — so the number the toggle exists to change goes unspoken. The count line
// wins; when a filter empties the panel that line is blank and the empty state's title is the
// truthful answer ("No dated points here yet"), not silence.
function overlayCountMessage(countText, emptyTitle) {
  const t = (countText || '').trim() || (emptyTitle || '').trim();
  return t || null;
}

// Read the RENDERED strings back rather than recomputing the count, so the announcement can never
// drift from what is on screen. Both overlays share .graph-count / .graph-empty-title, so one
// helper serves both; both renders are synchronous, so the nodes exist by the time we read them.
function announceOverlayCount(panel) {
  const msg = overlayCountMessage(panel.querySelector('.graph-count')?.textContent,
                                  panel.querySelector('.graph-empty-title')?.textContent);
  if (msg) announce(msg);
}

// UXP-240: where a roving-tabindex group's focus goes for a navigation key. Shared by the graph
// and the timeline so the two overlays cannot drift apart.
//
// `groupStarts` is the ASCENDING list of indices that begin a group — the timeline's months. Pass
// none and the paging keys decline, which is how the graph opts out of PageUp/PageDown and lets
// them scroll the panel natively instead.
//
// Ends CLAMP rather than wrap, matching the calendar grid and the legend. null = no move (an
// unhandled key, or already at the clamp), so callers branch on null the way they do everywhere.
function roveIndex(key, i, count, groupStarts = []) {
  if (!Number.isInteger(i) || i < 0 || !Number.isInteger(count) || count <= 0 || i >= count) return null;
  const clamp = n => Math.max(0, Math.min(count - 1, n));
  let to;
  if (key === 'ArrowDown' || key === 'ArrowRight') to = clamp(i + 1);
  else if (key === 'ArrowUp' || key === 'ArrowLeft') to = clamp(i - 1);
  else if (key === 'Home') to = 0;
  else if (key === 'End') to = count - 1;
  else if (key === 'PageDown' || key === 'PageUp') {
    const starts = (groupStarts || []).filter(n => Number.isInteger(n) && n >= 0 && n < count);
    if (!starts.length) return null;
    // the group this index sits in, then its NEIGHBOUR — strictly adjacent, the same "page a month"
    // step the calendar grid makes. Deliberately not the "first press goes to the top of this
    // group, second press goes to the previous group" variant: that makes one key mean two things
    // depending on where you already are, and §3's PageUp/PageDown already means exactly one month.
    // No neighbour in that direction declines, rather than clamping onto the current group's start
    // (which on PageDown in the last group would move focus BACKWARD).
    let g = 0;
    for (let k = 0; k < starts.length; k++) if (starts[k] <= i) g = k;
    const ng = g + (key === 'PageDown' ? 1 : -1);
    if (ng < 0 || ng >= starts.length) return null;
    to = starts[ng];
  } else return null;
  return to === i ? null : to;
}

// Swap the group's single tab stop onto `to` and focus it. Both overlays share it.
function roveTo(from, to) {
  if (!to || to === from) return;
  from?.setAttribute('tabindex', '-1');
  to.setAttribute('tabindex', '0');
  to.focus();
}

function hideSlashMenu() { slashState?.content?.removeAttribute('aria-activedescendant'); slashState?.content?.removeAttribute('aria-controls'); slashMenu.classList.remove('on'); leanSlashTip?.classList.remove('on'); _leanSlashSaid = null; slashState = null; }

// ─── link picker ([[ trigger) ─────────────────────────────────────────────────
// Always on (UXP-4: a built capability with no front door is non-conformant).
// The picker is a discoverability layer over
// the keyboard-first base path: type/paste a [[#id]] token directly (linkTokenRe +
// renderLinkPill), or "Copy link to this node" (bullet menu / Ctrl-Shift-L) and paste,
// never the only way; the trigger regex excludes `#` so a raw token is never intercepted.
const lpMenu = document.getElementById('lp-menu');
let lpState = null;
function isLpMenuOpen() { return lpMenu.classList.contains('on'); }
lpMenu.addEventListener('mousedown', e => e.preventDefault());

function hideLinkMenu() { lpState?.content?.removeAttribute('aria-activedescendant'); lpState?.content?.removeAttribute('aria-controls'); lpMenu.classList.remove('on'); lpState = null; }

// Link-target candidates: every point whose title OR an alias contains the query
// (case-insensitive), excluding the linking point itself and title-less points.
// `alias` records which alias matched when the title did not (a picker hint, P4);
// null on a title hit. Pure over rootNode (tests pass an explicit tree); no-arg =
// the live document.
function linkCandidates(query, excludeId, rootNode = root) {
  const out = [];
  function walk(n) {
    if (n.id !== excludeId) {
      const title = textForDisplay(n);                  // raw; the empty-title guard + match provenance
      if (title) {
        const names = nodeNames(n);
        if (query === '' || names.some(nm => nm.toLowerCase().includes(query))) {
          const hitTitle = query === '' || title.toLowerCase().includes(query);
          const alias = hitTitle ? null : (names.slice(1).find(nm => nm.toLowerCase().includes(query)) || null);
          // #912: the DISPLAYED label flows through displayTitle (the no-pill sink resolver used by
          // breadcrumbs), so artifact tokens are flattened and links resolved — the picker never
          // shows a raw [[type:key]] (the never-user-visible invariant). Matching stays on the raw title.
          out.push({ id: n.id, title: displayTitle(n), alias });
        }
      }
    }
    for (const c of n.children) walk(c);
  }
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  return out;
}

// CF-3: other-doc points from the workspace index (CF-1) matching the query, for the [[
// picker. The CURRENT doc is excluded here — linkCandidates already covers it live and
// alias-aware, so including it again would dupe and serve a staler (scan-time) copy. Shape
// mirrors a linkCandidates row plus { docId, docName } so renderLinkMenu/lpApply branch on
// docId. Pure; absent/empty index → []. Title-substring match (case-insensitive); aliases
// are a current-doc concern (they live on the live tree, not the cross-doc title index).
function workspaceCandidates(query, index, currentDocId) {
  if (!index || !index.candidates) return [];
  const q = (query || '').toLowerCase();
  const out = [];
  for (const c of index.candidates) {                 // [{ docId, nodeId, title, docName }]
    if (c.docId === currentDocId) continue;
    if (q === '' || (c.title || '').toLowerCase().includes(q)) {
      out.push({ id: c.nodeId, docId: c.docId, title: c.title, docName: c.docName });
    }
  }
  return out;
}

// The link picker's "+ New point" create option (link-and-create): the trimmed
// raw-case query as a stub title, or null when the query is empty/whitespace (so
// no create row appears then). Raw case is preserved — this is the title the user
// typed, unlike the lowercased match query. Pure; the DOM layer decides nothing.
function linkCreateOption(rawQuery) {
  const t = String(rawQuery || '').trim();
  return t ? { title: t } : null;
}

function checkLinkTrigger(content, nodeId) {
  if (isSlashMenuOpen()) { hideLinkMenu(); return; }
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  const m = before.match(/\[\[([^\]\n#]*)$/);
  if (!m) { hideLinkMenu(); return; }
  const query = m[1].toLowerCase();
  const triggerOffset = m.index;
  const candidates = linkCandidates(query, nodeId);
  // CF-3: append other-doc points from the workspace index (current-doc first = most
  // relevant; the current doc is excluded there, since linkCandidates already covers it).
  const cross = (workspaceDir && workspaceIndex) ? workspaceCandidates(query, workspaceIndex, root.docId) : [];
  const merged = [...candidates, ...cross].slice(0, 20);
  const create = linkCreateOption(m[1]);   // raw-case query → the "+ New point" row (null when empty)
  // CF-5: in a connected workspace, also offer "+ New note" (a new .opml in the folder),
  // reusing the same {title}. Both create rows let the user pick the granularity.
  const createNote = (workspaceDir && create) ? create : null;
  if (!merged.length && !create) { hideLinkMenu(); return; }
  lpState = { nodeId, content, triggerOffset, query, activeIdx: 0, matches: merged, create, createNote };
  hideSlashMenu();
  renderLinkMenu();
  positionLinkMenu(content, triggerOffset);
}

function renderLinkMenu() {
  if (!lpState) return;
  lpMenu.innerHTML = '';
  lpState.matches.forEach((nd, i) => {
    const item = document.createElement('div');
    item.className = 'lp-item' + (i === lpState.activeIdx ? ' hi' : '');
    item.textContent = linkText(nd.title, 0, undefined, nd.docId);   // #821: resolve link tokens in candidate labels — never raw [[#hexid|]]; #1528: a cross-doc row's ids belong to ITS doc (nd.docId is undefined for a same-doc row → the open one)
    // CF-3: a cross-doc row (from another workspace doc) carries a docId — show its doc
    // name so it's clear the point lives elsewhere (P4) and name the doc in the aria-label
    // (P3). A row never has both: alias matching is current-doc-only.
    if (nd.docId) {
      const hint = document.createElement('span');
      hint.className = 'lp-doc-hint';
      hint.textContent = ` · ${displayName(nd.docName || 'another document')}`;
      item.appendChild(hint);
      item.setAttribute('aria-label', `${nd.title}, in ${displayName(nd.docName || 'another document')}`);
    } else if (nd.alias) {
      // alias hint: when an alias (not the title) caused this match, say so (P4 — no
      // silent "why did that appear?"). Additive markup; the title stays the label.
      const hint = document.createElement('span');
      hint.className = 'lp-alias-hint';
      hint.textContent = ` · alias: ${nd.alias}`;
      item.appendChild(hint);
    }
    item.setAttribute('role', 'option');
    item.id = 'lp-opt-' + i;
    item.setAttribute('aria-selected', String(i === lpState.activeIdx));
    item.addEventListener('mouseenter', e => { if (!realHover(e)) return; lpState.activeIdx = i; renderLinkMenu(); });
    // #945: Shift+click embeds (mirror) instead of title-referencing — the pointer twin of Shift+Enter.
    item.addEventListener('mousedown', e => { e.preventDefault(); lpState.activeIdx = i; lpApply(e.shiftKey); });
    lpMenu.appendChild(item);
  });
  // link-and-create: a "+ New point" row is always last when the query is non-empty,
  // shown even when candidates exist (so you can deliberately make a new point).
  if (lpState.create) {
    const ci = lpState.matches.length;
    const item = document.createElement('div');
    item.className = 'lp-item lp-create' + (ci === lpState.activeIdx ? ' hi' : '');
    item.textContent = `+ New point: "${lpState.create.title}"`;
    item.setAttribute('role', 'option');
    item.id = 'lp-opt-' + ci;
    item.setAttribute('aria-selected', String(ci === lpState.activeIdx));
    item.addEventListener('mouseenter', e => { if (!realHover(e)) return; lpState.activeIdx = ci; renderLinkMenu(); });
    item.addEventListener('mousedown', e => { e.preventDefault(); lpState.activeIdx = ci; lpApply(); });
    lpMenu.appendChild(item);
  }
  // CF-5: "+ New note" — a new .opml note in the workspace folder, linked cross-doc. Sits
  // after "+ New point" so the outliner-native grain (a stub in THIS doc) is offered first.
  if (lpState.createNote) {
    const ni = lpState.matches.length + (lpState.create ? 1 : 0);
    const item = document.createElement('div');
    item.className = 'lp-item lp-create lp-create-note' + (ni === lpState.activeIdx ? ' hi' : '');
    item.textContent = `+ New document: "${lpState.createNote.title}"`;
    item.setAttribute('role', 'option');
    item.id = 'lp-opt-' + ni;
    item.setAttribute('aria-selected', String(ni === lpState.activeIdx));
    item.setAttribute('aria-label', `Create a new document "${lpState.createNote.title}" and link to it`);
    item.addEventListener('mouseenter', e => { if (!realHover(e)) return; lpState.activeIdx = ni; renderLinkMenu(); });
    item.addEventListener('mousedown', e => { e.preventDefault(); lpState.activeIdx = ni; lpApply(); });
    lpMenu.appendChild(item);
  }
  // #945: a persistent hint teaching the embed door — a title reference is the default, Shift+Enter
  // (or Shift+click) inserts the mirror/embed form instead. Makes transclusion discoverable at the
  // one place you're already choosing a point. Not an option row (aria-hidden), so it never steals Enter.
  const foot = document.createElement('div');
  foot.className = 'lp-foot'; foot.setAttribute('aria-hidden', 'true');
  foot.textContent = 'Enter links · Shift+Enter embeds';
  lpMenu.appendChild(foot);
  // focus stays at the caret — the active option is exposed via activedescendant
  // (the slash menu's screen-reader pattern, shared by all caret pickers)
  lpState.content?.setAttribute('aria-activedescendant', 'lp-opt-' + lpState.activeIdx);
  lpState.content?.setAttribute('aria-controls', 'lp-menu');
  lpMenu.classList.add('on');
  lpMenu.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
}

function lpMove(dir) {
  if (!lpState) return;
  const n = lpState.matches.length + (lpState.create ? 1 : 0) + (lpState.createNote ? 1 : 0);  // wrap includes both create rows (CF-5)
  lpState.activeIdx = (lpState.activeIdx + dir + n) % n;
  renderLinkMenu();
}

async function lpApply(asMirror = false) {
  if (!lpState) return;
  const { nodeId, content, triggerOffset, query, activeIdx, matches, create, createNote } = lpState;
  // create rows sit after the matches: "+ New point" at matches.length (when `create`),
  // then "+ New note" at matches.length + (create?1:0) (when `createNote`, CF-5).
  const pointIdx = create ? matches.length : -1;
  const noteIdx  = createNote ? matches.length + (create ? 1 : 0) : -1;
  hideLinkMenu();
  // #945: an EMBED accept (Shift+Enter / Shift+click) inserts the MIRROR form ([[#id|]]) instead of
  // a title reference — the discoverable door to transclusion. No new syntax: the empty pipe already
  // means mirror (#805). `pipe` is appended for a picked/created point; a New-note token is already
  // the |-form.
  const pipe = asMirror ? '|' : '';

  let token;
  if (activeIdx === noteIdx) {
    // CF-5: create a whole new note in the folder, link to it cross-doc, and stay put (we
    // never switch docs — only a link is inserted + a file created in the background).
    const res = await createWorkspaceNote(createNote.title);
    if (!res) return;
    token = `[[${res.docId}#${res.nodeId}|]]`;
  } else if (activeIdx === pointIdx) {
    // Make a stub point titled with what was typed and link to it in one gesture.
    // One undo entry restores BOTH the new node and the inserted link.
    pushUndo();
    const title = create.title;
    const nn = mkNode(title);
    nn.type = deriveTypeFromText(title) || 'ul';   // markdown-aware: "- [ ] x" → a to-do stub
    nn.checked = todoDoneFromText(title);
    const parent = resolveInbox() || root;          // inbox if set, else top level (locked default)
    if (parent.collapsed) parent.collapsed = false;  // never hide a freshly-created stub
    parent.children.push(nn);
    nodeMap.set(nn.id, nn); parentMap.set(nn.id, parent);
    announce(`Created point "${title}"`);            // #a11y-live (P3)
    // Stay in edit mode now (a mid-edit render() would destroy the caret); flag a
    // full render so the new stub actually appears when this edit exits (exitEdit
    // honors _pendingFullRender — a partial single-node re-render would hide it).
    _pendingFullRender = true;
    token = `[[#${nn.id}${pipe}]]`;                // #805: live-title reference (or #945 mirror on Shift+Enter)
  } else {
    // Pick an existing point — same-doc or cross-doc (the candidate carries a docId for
    // the portable [[docId#id]] form, CF-3; same-doc is [[#id]]). #805: the picker emits
    // the TITLE-reference form; the [[#id|]] mirror stays the explicit typed embed (#945: Shift+Enter).
    const chosen = matches[activeIdx];
    token = (chosen && chosen.docId) ? `[[${chosen.docId}#${chosen.id}${pipe}]]` : `[[#${chosen.id}${pipe}]]`;
  }

  const fullText = editableText(content);
  // Empty label = the target's LIVE title (the same form "Copy link" produces) —
  // the link follows a rename instead of freezing the title as typed today.
  const newText = fullText.slice(0, triggerOffset) + token + fullText.slice(triggerOffset + 2 + query.length);
  const node = nodeById(nodeId); if (!node) return;
  node.text = newText;
  content.innerHTML = editModeHTML(node);
  try { setCaretByOffset(content, triggerOffset + token.length); } catch(_) {}
  markDirty();
  if (activeIdx === noteIdx) flashHint(`Created document “${createNote.title}”`);       // P4
  else if (activeIdx === pointIdx) flashHint(`Created “${create.title}”`);           // P4
}

function positionLinkMenu(content, offset) {
  let rem = offset, targetNode = null, targetRawOff = 0;
  function walkDom(node) {
    if (targetNode) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue; let logical = 0, i = 0;
      for (; i < raw.length; i++) {
        if (raw[i] !== '​') {
          if (logical === rem) { targetNode = node; targetRawOff = i; return; }
          logical++;
        }
      }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) { rem -= node.dataset.token.length; return; }
    if (node.nodeName === 'BR') { rem -= 1; return; }
    for (const c of node.childNodes) walkDom(c);
  }
  for (const c of content.childNodes) walkDom(c);
  if (!targetNode) { lpMenu.style.left='0'; lpMenu.style.top='0'; return; }
  const range = document.createRange();
  range.setStart(targetNode, targetRawOff);
  range.setEnd(targetNode, Math.min(targetRawOff + 1, targetNode.length));
  const rect = range.getBoundingClientRect();
  placePopup(lpMenu, rect);
}

// ─── { brace autocomplete (forms + callable names) ────────────────────────────
// Mirrors the / slash menu and [[ link picker (§7.1 menu pattern): trigger →
// filter as you type → ↑/↓/Enter/Tab/Esc → apply. Two kinds of entry share the
// menu: FORMS (BRACE_FORMS — every {…} grammar shape, inserted as a scaffold with a
// placeholder selected) and NAMES (this doc's rules/vars/chains, completed as
// {name}). Both end in the same promotion-on-exit → pill. Forms are the P2
// front door for the content-sniffed brace surface ({cond:}, {shuffle:},
// {ref.mod}, {= sum()}, {5 to 10}, …). It mints no syntax (P5): a form types
// what you could already type. Only fires on a bare identifier prefix (or empty)
// inside an unclosed { — never after =, a dice pattern, or | (you're authoring then,
// and the live-preview tooltip takes over).

const braceMenu = document.getElementById('brace-menu');
let braceState = null;
// True while a pointer interaction that STARTED on a caret-anchored picker menu ({ / # / :)
// is in flight. The contenteditable's blur handler consults it and skips exitEdit, so a menu
// tap can never tear down the picker's state before the menu's own action handler runs.
// LIFETIME MATTERS: on touch, the editor's blur can precede the SYNTHETIC mousedown that
// carries the menu action, and a microtask-scoped flag expires at the first listener
// boundary of a trusted event — it is cleared before anything can read it. So the guard is
// armed on pointerdown (capture — fires first on both mouse and touch) and disarmed when
// the interaction ends: the trailing click (window capture — the last event of both the
// mouse and the synthetic-touch sequence), pointercancel, or a timeout backstop for
// sequences that produce neither (a drag off the menu that never clicks).
let _pickerMousedownActive = false;
let _pickerGuardTimer = 0;
function armPickerGuard() {
  _pickerMousedownActive = true;
  clearTimeout(_pickerGuardTimer);
  _pickerGuardTimer = setTimeout(() => { _pickerMousedownActive = false; }, 800);
}
function disarmPickerGuard() { _pickerMousedownActive = false; clearTimeout(_pickerGuardTimer); }
window.addEventListener('click', disarmPickerGuard, true);
window.addEventListener('pointercancel', disarmPickerGuard, true);
function isBraceMenuOpen() { return braceMenu.classList.contains('on'); }
function hideBraceMenu() { braceState?.content?.removeAttribute('aria-activedescendant'); braceState?.content?.removeAttribute('aria-controls'); braceMenu.classList.remove('on'); leanSlashTip?.classList.remove('on'); /* item 8: also hide the lean one-line tip */ braceState = null; _bodyVocab = null; _braceRenderKey = null; /* drop the per-session completion vocabulary + render key (see bodyVocab/renderBraceMenu) */ }
braceMenu.addEventListener('pointerdown', armPickerGuard, true);
braceMenu.addEventListener('mousedown', e => e.preventDefault());
// The picker's `?` help mark: commit the draft DELIBERATELY, then open the concept guide at
// the form's entry. openGuide focuses its search box a frame later (rAF), which blurs the
// contenteditable long after any pointer guard has expired — leaving the commit to that
// race meant exitEdit fired unpredictably under the dialog. Committing here is explicit
// and loss-free: the typed text (the half-typed `{…` included) is saved with the point,
// and clicking back into the point resumes editing. openGuide validates the id and falls
// back gracefully if absent.
function openBraceHelp(guideId) {
  const st = braceState;
  hideBraceMenu();
  if (st?.content?.dataset.editing) { const n = nodeById(st.nodeId); if (n) exitEdit(st.content, n); }
  if (typeof openGuide === 'function') openGuide(guideId);
}

// ─── {…} shorthand live-preview tooltip (UXP-7) ──────────────────────────────
// A non-interactive tooltip that appears below the closing } of a valid {body}
// while editing, showing what pill type the body will promote to on exitEdit.
const bracePreview = document.getElementById('brace-preview');
function hideBracePreview() { bracePreview.classList.remove('on'); }
function showBracePreview(body, content, offset) {
  const [type, detail] = braceTypeLabel(body, collectRules(), collectVars());
  bracePreview.innerHTML = `<span class="bp-label">→ ${escHtml(type)}</span>`
    + (detail ? `<span class="bp-detail"> · ${escHtml(detail)}</span>` : '');
  bracePreview.classList.add('on');
  positionCaretMenu(bracePreview, content, offset);
}

// The doc vocabulary the search completion draws on (cached collectors, cheap).
function searchCtx() {
  return { tags: collectTags().map(t => ({ name: t.name, count: t.count })), vars: Object.keys(collectVars()), states: [...knownStates()], propKeys: collectPropKeys() };
}
// Per-SESSION vocabulary cache for body completion. The input handler runs markDirty()
// (bumping _varsVer) BEFORE the trigger chain, so every _varsVer-keyed collector read
// during completion is structurally guaranteed COLD — without this cache, typing inside
// a {query|roll|count:} body would re-walk the whole tree four times per keystroke
// (collectTags + collectVars + knownStates + collectPropKeys via searchCtx), and a
// {= …} / conditional body would re-resolve every document variable per keystroke, breaking
// guidance/performance.md's core invariant (the keystroke path must not pay whole-tree
// walks). The vocabulary is frozen for the lifetime of ONE open brace in ONE point
// (key: nodeId + braceStart) — the names a completion draws on pre-exist the edit
// session by construction, so freshness within it buys nothing. Dropped when the brace
// menu hides (hideBraceMenu), so leaving and re-entering a brace re-reads fresh vocab.
let _bodyVocab = null; // { key, ctx?, vars? } — lazily filled per branch
function bodyVocab(nodeId, braceStart) {
  const key = nodeId + ':' + braceStart;
  if (_bodyVocab?.key !== key) _bodyVocab = { key };
  return _bodyVocab;
}
// The variable scope a {= …} / conditional body will actually resolve against: positional
// variables as of this point (varMapAt — a {name := …} declared above wins over a later
// global, Stage B) overlaid with own + ancestor numeric properties (#461, nodePropVars'
// rules: numeric values only, reserved keys excluded) — the same scope the math render
// composes (renderVarMap + resolveNodeScope). Bare collectVars() would omit own/ancestor
// property names and hint global last-wins values for positional vars, so the
// menu would teach names and values the pill does not use (P1). Computed once per completion
// session via the bodyVocab cache, never per keystroke.
function completionScopeVars(nodeId) {
  return pillScopeAt(nodeById(nodeId), null, collectVars());
}
// #1657: THE scope a pill at `node` evaluates against, as renderMathPill composes it: the
// variables visible at that pill's position (renderPosVarMaps per key, else varMapAt) with own +
// ancestor props on top. The edit dialog, the exports and the completion menu read it here, so
// none can show a value the pill does not (a later declaration read as 130 beside an #ERR pill).
// A node outside the live index (a foreign doc, a detached preview) gets `fallback` unchanged.
function pillVarsAt(node, key, fallback) {
  if (!node || nodeById(node.id) !== node) return fallback;
  return (key != null && renderPosVarMaps(node)?.get(key)) || varMapAt(node);
}
function pillScopeAt(node, key, fallback) {
  // #1708: test the index, not `vars === fallback`: displayText passes varMapAt(node) as the fallback,
  // the very map pillVarsAt returns, so that test would read a live point as foreign and drop its own props.
  if (!node || nodeById(node.id) !== node) return fallback;
  const vars = pillVarsAt(node, key, fallback);
  return resolveNodeScope(node, ancestorsOf(node), vars);
}
// Dispatch a {…} body to its stage-2 completion. Returns {prefix, fragStart, matches}
// (fragStart RELATIVE to the char after `{`) for a recognized completing lead — matches
// may be empty (a recognized lead with nothing to offer, e.g. {= } → we own the menu and
// close it, never falling through to forms). Returns null when the body is NOT a
// completing lead (fall through to the forms/name picker). Pure cores do the work; this
// just gathers the DOM-side context (vocabulary via the session cache above).
function bodyCompletion(inner, nodeId, braceStart) {
  const vv = bodyVocab(nodeId, braceStart);
  if (/^\s*=/.test(inner)) {                                          // math: {= …} (leads tolerate leading space — the sniffers .trim(), so '{ query:' promotes; completion must agree)
    const frag = mathFragmentAt(inner, inner.length);
    return frag ? { prefix: frag.prefix, fragStart: frag.start, consume: /[\w.]/, matches: mathCompletions(frag.prefix, vv.vars ??= completionScopeVars(nodeId)) }
                : { prefix: '', fragStart: inner.length, matches: [] };
  }
  // conditional: {cond: then | else} — the condition (before the top-level `:`) is an evalMath
  // comparison, so complete it with the SAME math vocabulary as {= …} (functions, constants, vars).
  // `inner` is the body up to the caret; a `:` in it means the caret has moved past the condition
  // into the free-text branches, so only complete while no top-level `:` has been typed yet AND the
  // partial condition already reads as a comparison (a bare word is still an ordinary rule/var ref).
  if (splitTopLevel(inner, ':').length === 1 && /==|!=|<|>/.test(inner)) {   // condParts' own comparison sniff: a lone '!' or '=' is prose, not a conditional
    const frag = mathFragmentAt(inner, inner.length);
    if (frag && frag.prefix) return { prefix: frag.prefix, fragStart: frag.start, consume: /[\w.]/, matches: mathCompletions(frag.prefix, vv.vars ??= completionScopeVars(nodeId)) };
  }
  let m;
  if ((m = /^\s*(query|roll|count)\s*:/i.exec(inner))) {              // search: {query|roll|count: …}
    const qStart = m[0].length, query = inner.slice(qStart);
    const tok = searchTokenAt(query, query.length);
    return tok ? { prefix: tok.token, fragStart: qStart + tok.start, consume: /[^\s{}]/, matches: searchCompletions(tok.token, vv.ctx ??= searchCtx()) }
               : { prefix: '', fragStart: inner.length, matches: [] };
  }
  if ((m = /^\s*oracle\s*:\s*/i.exec(inner))) {                       // oracle: {oracle: <band>}
    const frag = inner.slice(m[0].length);
    return /^[a-z]*$/i.test(frag) ? { prefix: frag, fragStart: m[0].length, consume: /[A-Za-z]/, matches: oracleCompletions(frag) }
                                  : { prefix: '', fragStart: inner.length, matches: [] };
  }
  if ((m = /^\s*meter\s*:/i.exec(inner))) {                           // meter: {meter: prop/prop} — the point's own keys
    const body = inner.slice(m[0].length), tok = meterTokenAt(body, body.length);
    if (!tok) return { prefix: '', fragStart: inner.length, matches: [] };
    const node = nodeById(nodeId), keys = node ? (node.props || []).map(p => p.key) : [];
    return { prefix: tok.token, fragStart: m[0].length + tok.start, consume: /[\w-]/, matches: meterCompletions(tok.token, keys) };
  }
  return null;
}

function checkBraceTrigger(content, nodeId) {
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  // Find the innermost unclosed { before the caret
  let depth = 0, braceStart = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i] === '}') depth++;
    else if (before[i] === '{') { if (depth === 0) { braceStart = i; break; } depth--; }
  }
  if (braceStart < 0) { hideBraceMenu(); return; }
  // escape hatch: inside inline `code`, a `{` is literal, so don't offer the rule-completion menu there
  if (inCodeSpan(codeSpanRanges(before), braceStart)) { hideBraceMenu(); return; }
  const inner = before.slice(braceStart + 1);
  // Body completion (stage 2): once a body commits to a form ({= …}, {query: …},
  // {oracle: …}, {meter: …}), complete its vocabulary at the caret instead of closing.
  // `inner` spans just after `{` to the caret. A recognized lead returns a (possibly
  // empty) match set → we own the menu here and never fall through to forms below.
  const bc = bodyCompletion(inner, nodeId, braceStart);
  if (bc) {
    if (!bc.matches.length) { hideBraceMenu(); return; }
    // A single completion that IS the fully-typed fragment offers nothing — applying
    // would replace the token with itself while eating the Enter/Tab keystroke. Dismiss,
    // mirroring filterTagCandidates' exact-match rule, so Enter returns to the editor
    // once a name is complete ({= pi → dismissed; {= sqrt stays: its insert adds `()`).
    if (bc.matches.length === 1 && bc.matches[0].insert === bc.prefix) { hideBraceMenu(); return; }
    const fragStart = braceStart + 1 + bc.fragStart;
    braceState = { nodeId, content, braceStart, mode: 'body', prefix: bc.prefix, fragStart, caret: pos, consume: bc.consume, activeIdx: 0, matches: bc.matches };
    // Guided gets the inline menu here too (see the forms branch below). Body completions are
    // mid-authoring by definition (you are already inside `{= …}` or `{oracle: …}`), so a
    // focus-stealing panel would eat the keystrokes.
    if (isLean()) { renderLeanBraceTip(); return; }   // lean: one-line tip, not the full menu (item 8)
    renderBraceMenu();
    // Anchor at the fragment, where the completion lands — clamped to the char before the
    // caret when the fragment is empty ({oracle: with all five bands): an offset at
    // end-of-text resolves no DOM node and the menu would fall back to 0,0 (the same
    // failure the forms path's brace anchor avoids).
    positionCaretMenu(braceMenu, content, Math.min(fragStart, pos - 1));
    return;
  }
  // Bare identifier prefix (or empty) only — not dice or alternation (bodies handled above).
  // Dots admitted so a dotted variable ({Orc.HP}, a variable-base projection) keeps its
  // completion menu alive past the `.`; a garbage dotted prefix just matches no candidates.
  if (inner !== '' && !/^[a-z_][\w.]*$/i.test(inner)) { hideBraceMenu(); return; }
  const prefix = inner.toLowerCase();
  // Forms first (fixed, always-present discovery), then this doc's names.
  const matches = [...filterBraceForms(prefix), ...filterBraceCandidates(collectCallables(), prefix)];
  // On a bare `{` — the "show me what I can do" moment — offer the full picker as the LAST row,
  // an explicit door rather than an ambush. Appended here, not inside filterBraceForms, so that
  // pure core stays a straight map over BRACE_FORMS (its tests pin exactly that).
  if (!prefix) matches.push(BRACE_BROWSE_ROW);
  if (!matches.length) { hideBraceMenu(); return; }
  braceState = { nodeId, content, braceStart, mode: 'forms', prefix, activeIdx: defaultBraceChoice(matches, prefix), matches };
  // Guided gets the SAME inline menu as Standard, which keeps the caret in the point, filters as
  // you type, applies on Enter and navigates with the arrows. The full-screen picker takes focus, so
  // the point would leave edit mode and every keystroke after the brace would be eaten. The picker
  // is still one keystroke away on the Browse row above, and on @, the toolbar and Ctrl+K.
  if (isLean()) { renderLeanBraceTip(); return; }   // lean: one-line tip, not the full menu (item 8)
  renderBraceMenu();
  // Anchor at the `{` itself (always present), not braceStart+1 — when `{` is the
  // last character that offset points past end-of-text, the DOM walk finds no node
  // and the menu falls back to 0,0 until the next keystroke. The `{` always exists,
  // so the menu lands at the caret on the very first trigger.
  positionCaretMenu(braceMenu, content, braceStart);
}

// The one row in the brace menu that does not insert text: it opens the full Pill picker. Offered
// on a bare `{` only, so browsing is an explicit choice. Carries a `group` of its own so
// renderBraceMenu gives it a header and braceApply can branch on it.
const BRACE_BROWSE_ROW = { group: 'browse', name: 'Browse all pills', insert: '', desc: 'Open the full picker' };
const BM_GROUP_LABELS = { browse: 'More', form: 'Pill forms', var: 'Variables', rule: 'Rules', chain: 'Chains',
  // math body-completion groups (stage 2, inside {= …})
  'fn-core': 'Functions', 'agg': 'Roll-ups (over child points)', 'fn-conv': 'Conversions', 'fn-date': 'Dates', 'const': 'Constants',
  // search / oracle / meter body-completion groups (stage 2)
  'op-field': 'Filters', 'op-is': 'is: state / structure', 'op-date': 'Dates', 'op-prio': 'Priority',
  'op-state': 'Sequence states', 'op-var': 'Variables', 'op-tag': 'Tags', 'oracle': 'Likelihood', 'op-prop': 'Properties' };

let _braceRenderKey = null;   // last-rendered menu content key — cleared in hideBraceMenu
function renderBraceMenu() {
  if (!braceState) return;
  // Skip the innerHTML teardown + rebuild when nothing visible changed: same mode, same
  // highlight, same candidate names (hints are session-stable via the vocab cache). A
  // keystroke that narrows nothing (common while typing a long token) would otherwise pay
  // a full ~18-row DOM rebuild per key (#736). positionCaretMenu still runs at the
  // caller, so the menu keeps tracking the caret.
  const key = braceState.mode + '|' + braceState.activeIdx + '|' + braceState.matches.map(m => m.name).join('\u0000');
  if (isBraceMenuOpen() && key === _braceRenderKey) return;
  _braceRenderKey = key;
  braceMenu.innerHTML = '';
  let lastGroup = null;
  braceState.matches.forEach((item, i) => {
    if (item.group !== lastGroup) {
      const hdr = document.createElement('div');
      hdr.className = 'bm-group';
      hdr.textContent = BM_GROUP_LABELS[item.group] || item.group;
      braceMenu.appendChild(hdr);
      lastGroup = item.group;
    }
    const el = document.createElement('div');
    el.className = 'bm-item' + (i === braceState.activeIdx ? ' hi' : '');
    el.setAttribute('role', 'option');
    el.id = 'bm-opt-' + i;
    el.setAttribute('aria-selected', String(i === braceState.activeIdx));
    const nameEl = document.createElement('span');
    nameEl.className = 'bm-name';
    nameEl.textContent = item.name;
    el.appendChild(nameEl);
    // The muted right-hand hint: a math completion carries an explicit signature/value
    // hint; a form shows the scaffold it inserts; a callable variable shows its value.
    let hint = null;
    if (item.hint) hint = item.hint;
    else if (item.group === 'form') hint = item.insert;
    else if (item.group === 'var' && item.val !== undefined) {
      hint = '= ' + formatVarValue(item.val); // the one var display path (string-aware, CLAUDE.md)
    }
    if (hint) {
      const valEl = document.createElement('span');
      valEl.className = 'bm-val';
      valEl.textContent = hint;
      el.appendChild(valEl);
    }
    // A help mark (Guided + Standard, CSS-gated off in Lean) that opens the form's concept-guide
    // entry. mousedown+preventDefault (caret invariant) and stopPropagation so it opens the guide
    // instead of applying the form. The typed `{` draft stays in the point; the picker closes.
    if (item.guide) {
      const help = document.createElement('button');
      help.type = 'button'; help.className = 'bm-help'; help.textContent = '?';
      help.tabIndex = -1; help.setAttribute('aria-label', 'What is ' + item.name + '? Open the guide');
      help.title = 'Open the guide for ' + item.name;
      help.addEventListener('mousedown', ev => { ev.preventDefault(); ev.stopPropagation(); openBraceHelp(item.guide); });
      el.appendChild(help);
    }
    // A one-line description (Guided only, CSS-gated) so a verbose user reads what the form does
    // without leaving the menu. On its own row under the name so it never crowds the hint/help.
    if (item.desc) {
      const d = document.createElement('div');
      d.className = 'bm-desc'; d.textContent = item.desc;
      el.appendChild(d);
    }
    el.addEventListener('mouseenter', e => { if (!realHover(e)) return; braceState.activeIdx = i; renderBraceMenu(); });
    el.addEventListener('mousedown', e => { e.preventDefault(); braceState.activeIdx = i; braceApply(); });
    braceMenu.appendChild(el);
  });
  // focus stays at the caret — active option exposed via activedescendant (UXP-14)
  braceState.content?.setAttribute('aria-activedescendant', 'bm-opt-' + braceState.activeIdx);
  braceState.content?.setAttribute('aria-controls', 'brace-menu');
  braceMenu.classList.add('on');
  braceMenu.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
}

// Position a caret-anchored picker (the { and # menus share this) at the logical
// text offset, flipping above the caret when it would clip the viewport bottom.
function positionCaretMenu(menu, content, offset) {
  // ONE walker: delegate to domPointForLogical (the shared logical→DOM point finder)
  // instead of keeping a private copy of the ZWSP/token/BR walk that can diverge on
  // boundary cases (#736). An offset at end-of-text resolves to a collapsed rect at the
  // caret instead of falling back to the 0,0 corner.
  const p = domPointForLogical(content, offset);
  if (!p) { menu.style.left = '0'; menu.style.top = '0'; return; }
  const range = document.createRange();
  if (p.node.nodeType === 3) {
    range.setStart(p.node, p.off);
    range.setEnd(p.node, Math.min(p.off + 1, p.node.length));
  } else {
    // an element point (a pill/BR boundary): span that child so the rect anchors on it
    range.setStart(p.node, p.off);
    range.setEnd(p.node, Math.min(p.off + 1, p.node.childNodes.length));
  }
  const rect = range.getBoundingClientRect();
  placePopup(menu, rect);
}

function braceMove(dir) {
  if (!braceState) return;
  const n = braceState.matches.length;
  braceState.activeIdx = (braceState.activeIdx + dir + n) % n;
  if (isLean()) renderLeanBraceTip(); else renderBraceMenu();
}

// Lean: the { grammar picker shows the SAME one-line tip as the / and @ commands (item 8, modes
// batch) — no full menu, just the active completion's name + position + the insert affordance,
// anchored at the caret. Reuses the shared #lean-slash-tip element and placeAtCaret, exactly like
// renderLeanSlashTip, so the three inline pickers speak one lean voice.
function renderLeanBraceTip() {
  if (!braceState || !leanSlashTip) return;
  const { matches, activeIdx, content, braceStart } = braceState;
  const it = matches[activeIdx];
  if (!it) { leanSlashTip.classList.remove('on'); return; }
  const pos = activeIdx + 1, total = matches.length;
  leanSlashTip.innerHTML = `<b>${escHtml(it.name)}</b>${total > 1 ? ` <span>${pos}/${total}</span>` : ''} <span>↵ insert</span>`;
  leanSlashTip.classList.add('on');
  placeAtCaret(leanSlashTip, content, braceStart);
  announce(`${it.name}${total > 1 ? `, ${pos} of ${total}` : ''}. Enter to insert.`);
}

// Pure core of braceApply's forms/names splice: replace `{`+prefix with the inserted
// completion, CONSUMING an existing closing `}` right after the prefix. The inserted
// text is always a complete braced form, and the trigger's backward scan only proves
// the brace unclosed BEFORE the caret — after type-over inside a freshly inserted
// scaffold (`{p}` with the caret before `}`), or while editing an unfolded pill's
// source, a close already sits after the caret; without the consume it survives as a
// stray `}` (`{a | b | c}}`). Node-testable.
function applyBraceFormText(fullText, braceStart, prefix, inserted) {
  let cut = braceStart + 1 + prefix.length;
  if (fullText[cut] === '}') cut++;
  return fullText.slice(0, braceStart) + inserted + fullText.slice(cut);
}

// Forward-consume the tail of the token the caret sits in, using the SAME boundary rule
// as the backward scanner that defined the fragment. A hardcoded \w would corrupt
// search bodies: their tokens are whitespace-delimited (a term legitimately holds : # -),
// so completing `-is:` in front of an existing `:done` would stop at the colon and glue the
// old value on ({query: -is::done} — unparseable, silently zero-matching). Pure.
function consumeTokenEnd(full, caret, boundary) {
  let end = caret;
  while (end < full.length && boundary.test(full[end])) end++;
  return end;
}

function braceApply() {
  if (!braceState) return;
  const { nodeId, content, braceStart, prefix, activeIdx, matches, mode, fragStart, caret, consume } = braceState;
  const chosen = matches[activeIdx];
  hideBraceMenu();
  const node = nodeById(nodeId); if (!node) return;
  // The Browse row inserts nothing: it hands off to the full picker, which is the one place that
  // legitimately takes focus, because choosing it IS the user asking to browse rather than type.
  if (chosen.group === 'browse') {
    builderState = { nodeId, content, trigger: '{', offset: braceStart, query: prefix || '', rawArg: '' };
    openBuilder('{');
    return;
  }
  if (mode === 'body') {
    // Mid-body insert (stage 2, all body-completion contexts): replace the fragment at the
    // caret with the chosen token, keeping the rest of the body. A math function lands the
    // caret INSIDE its () (caretBack 1); an operator / band / property lands after (caretBack 0).
    // The consume boundary is per-context (bodyCompletion), matching each mode's tokenizer.
    const full = editableText(content);
    const end = consumeTokenEnd(full, caret, consume || /\w/);
    node.text = full.slice(0, fragStart) + chosen.insert + full.slice(end);
    content.innerHTML = editModeHTML(node);
    try { setCaretByOffset(content, fragStart + chosen.insert.length - (chosen.caretBack || 0)); } catch(_) {}
    markDirty();
    return;
  }
  const fullText = editableText(content);
  // A form inserts its scaffold (the {…} shorthand promotes on exit); a name
  // completes {name}. Both replace the `{`+typed-prefix at braceStart, consuming
  // a pre-existing close (see applyBraceFormText).
  const inserted = chosen.group === 'form' ? chosen.insert : `{${chosen.name}}`;
  node.text = applyBraceFormText(fullText, braceStart, prefix, inserted);
  content.innerHTML = editModeHTML(node);
  if (chosen.group === 'form' && chosen.sel && chosen.sel[0] !== chosen.sel[1]) {
    // Select the placeholder for type-to-replace (falls back to a caret at its end).
    try { selectLogicalRange(content, braceStart + chosen.sel[0], braceStart + chosen.sel[1]); }
    catch(_) { try { setCaretByOffset(content, braceStart + chosen.sel[1]); } catch(__) {} }
  } else {
    const caret = chosen.group === 'form' ? braceStart + chosen.sel[0] : braceStart + inserted.length;
    try { setCaretByOffset(content, caret); } catch(_) {}
  }
  markDirty();
}

// ─── # hashtag autocomplete (tag picker) ──────────────────────────────────────
// Same §7.1 menu pattern as the { picker: trigger → narrow as you type →
// ↑/↓/Enter/Tab/Esc, mouse via mousedown (caret invariant). Sourced from
// collectTags() so tags stop drifting (#todo vs #todos) — the menu shows what
// already exists, with usage counts (UXP-10). Fires on #prefix at the caret,
// mirroring mdInline's sigil rule; never inside a [[#id|…]] link token.

// One caret-anchored sigil picker (#514): the tag and emoji menus differ only in their rows and
// in the text a pick writes, so both are built here. State is { nodeId, content, at (the sigil's
// offset), prefix, activeIdx, matches, engaged }; `engaged` gates Enter (#804, #913).
function makeSigilPicker({ menu, optPrefix, cells, insert }) {
  const p = { state: null };
  p.isOpen = () => menu.classList.contains('on');
  p.hide = () => { p.state?.content?.removeAttribute('aria-activedescendant'); p.state?.content?.removeAttribute('aria-controls'); menu.classList.remove('on'); p.state = null; };
  p.open = (state) => { p.state = state; p.render(); positionCaretMenu(menu, state.content, state.at); }; // anchor at the sigil, which always exists
  p.render = () => {
    if (!p.state) return;
    menu.innerHTML = '';
    p.state.matches.forEach((item, i) => {
      const el = document.createElement('div');
      el.className = 'bm-item' + (i === p.state.activeIdx ? ' hi' : '');
      el.setAttribute('role', 'option');
      el.id = optPrefix + i;
      el.setAttribute('aria-selected', String(i === p.state.activeIdx));
      cells(item).forEach((text, c) => {   // [leading cell, trailing cell]
        const cell = document.createElement('span');
        cell.className = c ? 'bm-val' : 'bm-name';
        cell.textContent = text;
        el.appendChild(cell);
      });
      el.addEventListener('mouseenter', e => { if (!realHover(e)) return; p.state.activeIdx = i; p.render(); });
      el.addEventListener('mousedown', e => { e.preventDefault(); p.state.activeIdx = i; p.apply(); });
      menu.appendChild(el);
    });
    // focus stays at the caret; the active option is exposed via activedescendant (UXP-14)
    p.state.content?.setAttribute('aria-activedescendant', optPrefix + p.state.activeIdx);
    p.state.content?.setAttribute('aria-controls', menu.id);
    menu.classList.add('on');
    menu.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
  };
  p.move = (dir) => {
    if (!p.state) return;
    const n = p.state.matches.length;
    p.state.activeIdx = (p.state.activeIdx + dir + n) % n;
    p.state.engaged = true;   // arrowing is deliberate engagement: Enter may now apply
    p.render();
  };
  p.apply = () => {
    if (!p.state) return;
    const { nodeId, content, at, prefix, activeIdx, matches } = p.state;
    p.hide();
    const inserted = insert(matches[activeIdx]);
    const node = nodeById(nodeId); if (!node) return;
    node.text = spliceSigil(editableText(content), at, prefix, inserted);
    content.innerHTML = editModeHTML(node);
    try { setCaretByOffset(content, at + inserted.length); } catch(_) {}
    markDirty();
  };
  menu.addEventListener('mousedown', e => e.preventDefault());
  menu.addEventListener('pointerdown', armPickerGuard, true); // the blur guard (see armPickerGuard by the brace menu)
  return p;
}

// Pure: replace the sigil and its typed prefix at `at` with `inserted`.
function spliceSigil(text, at, prefix, inserted) {
  return text.slice(0, at) + inserted + text.slice(at + 1 + prefix.length);
}

const tagPicker = makeSigilPicker({ menu: document.getElementById('tag-menu'), optPrefix: 'tm-opt-',
  cells: t => ['#' + t.name, '×' + t.count],   // count = occurrences across the document
  insert: t => `#${t.name}` });
// UXP-106: the emoji picker, the fifth caret-anchored §7.1 picker, so `:` behaves like every other
// authoring sigil. It writes the canonical :shortcode: (not the raw glyph): plain text in node.text,
// rendered to the glyph by mdInline's colon pass, round-tripping through OPML unchanged.
const emojiPicker = makeSigilPicker({ menu: document.getElementById('emoji-menu'), optPrefix: 'em-opt-',
  cells: e => [e.glyph, ':' + e.name + ':'],
  insert: e => `:${e.name}:` });

function checkTagTrigger(content, nodeId) {
  // Picker exclusion: the trigger chain runs brace → tag → emoji each input, and the
  // brace menu's body completion legitimately claims a `#token` inside a {query|roll|
  // count:} body (searchCompletions' tag branch). Two menus open at one anchor split
  // keyboard from paint — INLINE_MENU_NAV drives the brace menu while the later-in-DOM
  // tag menu covers it, and applying one leaves the other on stale offsets (a second
  // Enter then corrupts the text). One menu at a time: brace owns the caret, tag yields.
  if (isBraceMenuOpen()) { tagPicker.hide(); return; }
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  const m = before.match(/(?<![a-zA-Z0-9])#(\w*)$/);
  if (!m) { tagPicker.hide(); return; }
  const hashAt = pos - m[1].length - 1;
  if (before.slice(Math.max(0, hashAt - 2), hashAt) === '[[') { tagPicker.hide(); return; } // link token target, not a tag
  // The prefix being typed is itself already indexed (the input handler wrote
  // node.text before this ran) — a count-1 exact match is that self-occurrence,
  // not a real tag, so it must not offer itself.
  const matches = filterTagCandidates(collectTags(), m[1])
    .filter(t => !(t.count === 1 && t.name === m[1]));
  if (!matches.length) { tagPicker.hide(); return; }
  tagPicker.open({ nodeId, content, at: hashAt, prefix: m[1], activeIdx: 0, matches, engaged: false });   // #913: engaged only on arrow-nav
}

// ── emoji picker (UXP-106) ────────────────────────────────────────────────────
function checkEmojiTrigger(content, nodeId) {
  // Picker exclusion (see checkTagTrigger): one caret menu at a time, priority
  // brace > tag > emoji — matching the trigger-chain and INLINE_MENU_NAV order.
  if (isBraceMenuOpen() || tagPicker.isOpen()) { emojiPicker.hide(); return; }
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  // `:` + word chars, boundary-guarded so a colon following a letter/digit (a time like
  // 12:30, a ratio, a ::before) never fires — same guard shape as checkTagTrigger's `#`.
  // #804 (UXP-196): the guard also excludes `)`/`:`/`]`/`}` so code colons
  // (`def f(x):`, C++ `std::`) never open the menu and steal the next Enter.
  const m = before.match(/(?<![a-zA-Z0-9):\]}]):([a-z0-9_+-]*)$/i);
  if (!m) { emojiPicker.hide(); return; }
  const colonAt = pos - m[1].length - 1;
  const matches = filterEmojiCandidates(m[1]);
  if (!matches.length) { emojiPicker.hide(); return; }
  // #804: `engaged` gates Enter/Tab-apply — a bare `:` shows the menu as a HINT, but it
  // only owns Enter once the user has typed a filter char (or arrowed, see the picker's move).
  emojiPicker.open({ nodeId, content, at: colonAt, prefix: m[1], activeIdx: 0, matches: matches.slice(0, 60), engaged: m[1].length > 0 });
}

function checkMdBlockPrefix(content, node) {
  // A PARAGRAPH is an explicit mode, not a derived hint — markdown on ANY line (a `# `
  // heading, a `> ` quote, a task) renders inside the prose via mdToHtml without changing
  // what the node IS. Deriving here would make the FIRST line special (line 2+ never
  // re-derives), silently flipping the paragraph to a heading/bullet node the moment its
  // prose opens with styled markdown. Only /para, the type switcher, or the menu leave para.
  if (node.type === 'para') return false;
  const text = editableText(content);
  // Divider still converts immediately (its row hides the content element, so
  // staying in edit mode isn't useful) — but the break now STAYS in node.text
  // (markdown-first, UXP-26): the text is the source, the type a derived hint.
  if (node.type !== 'divider' && HR_RE.test(text)) {
    node.type = 'divider'; node.text = text.trimEnd();
    delete content.dataset.editing;
    rerenderNode(node.id);
    return true;
  }
  // For all other block types: prefix stays in text, just update type + CSS live
  const newType = deriveTypeFromText(text)
    ?? (node.type in BLOCK_PREFIX_MAP || node.type === 'todo' || node.type === 'divider' ? 'ul' : node.type);
  if (newType !== node.type) {
    const nodeEl = content.closest('.node');
    if (nodeEl) { nodeEl.classList.remove(`nt-${node.type}`); nodeEl.classList.add(`nt-${newType}`); }
    node.type = newType;
    markDirty();
  }
  return false;
}

// Point-level command: change the node's type (or insert a table). Inline
// formatting and inline inserts are handled elsewhere (selection toolbar / "@").
function applyBlockCmd(id, nodeId, node, content, opts = {}) {
  node = node || nodeById(nodeId);
  if (!node) return;
  // display:true (a mouse type-switch from the bullet menu) renders the RESULT instead of
  // re-entering edit mode on the raw source. finishBlockCmd is the shared tail for the
  // todo/state/block branches: it repaints and either exits edit (display) or re-focuses.
  const finishBlockCmd = () => {
    if (node.type !== 'para') node.folded = false;   // the first-line fold is a paragraph state; never leave it dormant on another type
    if (node.type === 'base') node.cards = false;   // #955: a base is its own widget, never a corkboard
    markDirty();
    if (opts.display) {
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      if (ed) { const n = nodeById(nodeId); if (n) exitEdit(ed, n); }
      render();
    } else rerenderNode(nodeId);
  };
  // A base is a special structured object — it cannot be converted into another block
  // type (its grid/cell data doesn't translate to prose). The only way "out" is the
  // base menu's Copy-as-markdown + Delete. Nothing turns a base into anything else.
  if (node.type === 'base' && id !== 'base') return;
  // to-do state keyword: WRITE the Org keyword into the text (stripping any block
  // prefix first) — equivalent to typing `NEXT ` at the line start. The type and
  // checked flags then DERIVE from the text (markdown-first; no type forcing).
  if (id.startsWith('state:')) {
    const kw = id.slice(6);
    const wasDone = node.checked;
    const oldPrefix = textBlockPrefix(node.text);   // #1463: the TEXT, not the derived type
    if (oldPrefix) node.text = node.text.slice(oldPrefix.length);
    node.text = setTodoState(node.text, kw);
    node.type = deriveTypeFromText(node.text) || 'ul';
    commitTodoDone(node, wasDone, flashHint);   // #1502: the row cursor must mean what edit mode means
    const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (activeEl) activeEl.innerHTML = editModeHTML(node);
    finishBlockCmd();
    flashHiddenIfDone(node, wasDone);   // P4: setting DONE while show-done is off hides the row; say so
    return;
  }
  // /todo: a markdown-writing helper, not a type. Ensure the node's text starts
  // with the task marker (unless it's already a to-do in either form).
  if (id === 'todo') {
    const oldPrefix = textBlockPrefix(node.text);   // #1463
    let t = oldPrefix ? node.text.slice(oldPrefix.length) : node.text;
    const before = t;
    if (!isTaskFirst(t) && !parseTodo(t).keyword) t = '- [ ] ' + t;
    node.text = t;
    node.type = 'todo';
    // #1502: through the one writer as well. Converting a point INTO a to-do can never be a
    // done-flip (the marker it adds is unchecked), so nothing rolls -- but keeping every
    // `checked` re-derive in this function on one path is what lets the census say "no door
    // sets checked itself", which is the assertion that catches the next door drifting out.
    commitTodoDone(node, node.checked, flashHint);
    const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (activeEl) activeEl.innerHTML = editModeHTML(node);
    const addedTodo = Math.max(0, node.text.length - before.length);   // #1463: caret past the marker
    finishBlockCmd();
    if (!opts.display) requestAnimationFrame(() => focusNodeAtOffset(nodeId, addedTodo));   // see the block arm
    return;
  }
  // base: create the interactive grid, NON-DESTRUCTIVELY (see createBaseAt). The
  // /base slash verb routes through the shared size picker; this direct path (e.g.
  // a future menu entry) uses the default size.
  if (id === 'base') { createBaseAt(nodeId, 3, 3); return; }
  if (id === 'querybase') {
    openQBaseDialog({ title: 'New query base', submitLabel: 'Create',
      onResult: (expr, cols, sort) => qbaseCreateAt(nodeId, expr, cols, sort) });
    return;
  }
  // block type — swap prefix in node.text to match the new type. Converting away
  // from a to-do also strips its task marker / keyword (otherwise the node would
  // just derive back to 'todo' on the next edit).
  const newPrefix = BLOCK_PREFIX_MAP[id] ?? '';
  const oldPrefix = textBlockPrefix(node.text);   // #1463
  let cleanText = oldPrefix ? node.text.slice(oldPrefix.length) : node.text;
  cleanText = cleanText.replace(TASK_STRIP_RE, '');
  const pt = parseTodo(cleanText);
  if (pt.keyword) cleanText = pt.body;
  // converting away from a divider strips its break line (like to-do markers above —
  // otherwise the node would just derive back to 'divider' on the next edit)
  if (HR_RE.test(cleanText.split('\n', 1)[0])) {   // #1463: the text, not the derived type
    cleanText = cleanText.split('\n').slice(1).join('\n');
  }
  // converting away from an ol strips its N. list prefix (UXP-25 — otherwise the node
  // would derive back to 'ol' from its text on the next edit)
  if (id !== 'ol') {   // #1463: strip an EXISTING number prefix off the text whatever the type says
    const om = cleanText.match(/^\s*\d+\.\s+([\s\S]*)/);
    if (om) cleanText = om[1];
  }
  // → divider is NON-destructive (UXP-26): existing content becomes the section
  // label below the break, never erased.
  // → ol gets a 1. prefix unless text is already a list item (UXP-25)
  node.text = id === 'ol'
    ? (OL_RE.test(cleanText.split('\n', 1)[0]) ? cleanText : '1. ' + cleanText)
    : id === 'divider' ? (cleanText.trim() ? '---\n' + cleanText : '---')
    : newPrefix + cleanText;
  node.type = id;
  node.checked = false;
  // if currently editing this node, sync the live contenteditable
  const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
  if (activeEl) activeEl.innerHTML = editModeHTML(node);
  // Park the caret where the user's OWN content starts, i.e. just past the marker we wrote (#1463),
  // never INSIDE the syntax (typing `milk` there would give `-milk [ ] `). Measured as the length
  // actually prepended, so it is right for every marker
  // ('# ', '## ', '> ', '1. ', '- [ ] ') without a second table to keep in sync.
  // AFTER finishBlockCmd, not before: that repaints the row (rerenderNode), which discards any
  // caret set on the element it replaces.
  const added = Math.max(0, node.text.length - cleanText.length);
  finishBlockCmd();
  // focusNodeAtOffset, not a hand-rolled setCaretByOffset: finishBlockCmd repaints and then focuses
  // through _focusNodeGo, which owns the "element may not exist yet" rAF; this asks the same
  // primitive for the offset we want instead of racing it.
  // NOT gated on activeEl: on the builder door the point has already refolded and lost
  // [data-editing] by the time we get here (#1396). finishBlockCmd's own non-display path focuses
  // the row anyway; this only asks for an offset instead of end-of-line.
  // ONE FRAME LATER. _focusNodeGo runs enterEdit() when the row is not already in edit mode, and
  // enterEdit rewrites the element's content after we ask for the offset, so a same-tick call
  // lands at 1. Asking on the next frame lets edit mode settle first.
  if (!opts.display) requestAnimationFrame(() => focusNodeAtOffset(nodeId, added));
}

// Returns the logical character offset of the caret within el.
// Token spans (data-token) count as their raw token string length; <br> counts as 1.
function getCaretOffset(el) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return 0;
  const range = sel.getRangeAt(0);
  let count = 0, found = false;
  function countAll(node) {
    if (node.nodeType === 3) count += node.nodeValue.replace(/​/g,'').length;
    else if (node.nodeType === 1) {
      if (node.dataset?.token) count += node.dataset.token.length;
      else if (node.nodeName === 'BR') count += 1;
      else for (const c of node.childNodes) countAll(c);
    }
  }
  function walk(node) {
    if (found) return;
    if (node === range.startContainer) {
      // Strip ZWSP caret anchors *before* the caret so the offset stays logical
      // (an anchor the caret sits behind must not inflate the count).
      if (node.nodeType === 3) count += node.nodeValue.slice(0, range.startOffset).replace(/​/g, '').length;
      else if (node.dataset?.token) count += range.startOffset > 0 ? node.dataset.token.length : 0; // atomic pill AS startContainer: before (0) or after the whole token, never its inner glyphs (#765)
      else for (let i = 0; i < range.startOffset; i++) countAll(node.childNodes[i]);
      found = true; return;
    }
    if (node.nodeType === 3) { count += node.nodeValue.replace(/​/g,'').length; return; }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      if (node.contains(range.startContainer)) { found = true; count += node.dataset.token.length; }
      else count += node.dataset.token.length;
      return;
    }
    if (node.nodeName === 'BR') { count += 1; return; }
    for (const c of node.childNodes) { walk(c); if (found) return; }
  }
  for (const c of el.childNodes) { walk(c); if (found) break; }
  return count;
}

// Set the caret to a logical character offset within el (inverse of getCaretOffset).
function setCaretByOffset(el, target) {
  let rem = target, done = false;
  function place(node, rawOff) {
    const r = document.createRange();
    r.setStart(node, rawOff); r.collapse(true);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    done = true;
  }
  function walk(node) {
    if (done) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue;
      let logical = 0, i = 0;
      for (; i < raw.length; i++) {
        if (raw[i] !== '​') {
          if (logical === rem) { place(node, i); return; }
          logical++;
        }
      }
      if (logical >= rem) { place(node, i); return; }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      const len = node.dataset.token.length;
      if (rem <= 0) { const r = document.createRange(); r.setStartBefore(node); r.collapse(true); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); done = true; }
      else if (rem <= len) {
        // Land *inside* the following text node so the caret renders — a collapsed
        // range at the bare element boundary after an atomic pill is invisible until
        // the user types. The pill is contenteditable=false (typed text can't merge
        // into it), so offset 0 is safe and keeps ArrowLeft a single hop over the
        // pill (no dead stop on the ZWSP anchor).
        const nxt = node.nextSibling;
        if (nxt && nxt.nodeType === 3) place(nxt, 0);
        else { const r = document.createRange(); r.setStartAfter(node); r.collapse(true); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); done = true; }
      }
      else rem -= len;
      return;
    }
    if (node.nodeName === 'BR') {
      if (rem === 0) { const r = document.createRange(); r.setStartBefore(node); r.collapse(true); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); done = true; }
      else rem -= 1;
      return;
    }
    for (const c of node.childNodes) { walk(c); if (done) return; }
  }
  for (const c of el.childNodes) { walk(c); if (done) break; }
  if (!done) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); }
}

// Find the DOM {node, off} for a logical character offset, counting atomic pill
// spans as data-token.length and <br> as 1 — the same discipline as
// getCaretOffset/setCaretByOffset. Used to build a non-collapsed selection
// (selectLogicalRange). Returns null if the offset runs past the content.
function domPointForLogical(el, target) {
  let rem = target, res = null, fallback = null;
  function walk(node) {
    if (res) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue; let logical = 0, i = 0;
      for (; i < raw.length; i++) {
        if (raw[i] !== '​') { if (logical === rem) { res = { node, off: i }; return; } logical++; }
      }
      if (logical === rem) {
        // The point sits exactly ON this node's END boundary. Geometrically that can be
        // a dead spot — a collapsed range at the end of a "\n" text node has no box, so
        // a menu anchored there would fall back to the 0,0 corner (#736). Keep it only as a
        // FALLBACK and keep walking: the same logical position at the START of the next
        // non-empty text node (or before the next pill/BR) is where the caret renders.
        if (!fallback) fallback = { node, off: i };
      }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      // Mirror setCaretByOffset's pill discipline (#736): an offset AT the pill start resolves before it; an offset
      // strictly inside/at its width resolves to the following text node's start
      // (the caret-visible position after an atomic pill), falling back to the
      // element boundary after it. rem must never go negative past a pill.
      const len = node.dataset.token.length;
      if (rem <= 0) { res = { node: node.parentNode, off: [...node.parentNode.childNodes].indexOf(node) }; return; }
      if (rem <= len) {
        const nxt = node.nextSibling;
        if (nxt && nxt.nodeType === 3) res = { node: nxt, off: 0 };
        else res = { node: node.parentNode, off: [...node.parentNode.childNodes].indexOf(node) + 1 };
        return;
      }
      rem -= len; return;
    }
    if (node.nodeName === 'BR') {
      // An offset landing exactly ON a line break resolves BEFORE it (setCaretByOffset's
      // rule), not to the end of the NEXT line's text (#736).
      if (rem === 0) { res = { node: node.parentNode, off: [...node.parentNode.childNodes].indexOf(node) }; return; }
      rem -= 1; return;
    }
    for (const c of node.childNodes) { walk(c); if (res) return; }
  }
  for (const c of el.childNodes) { walk(c); if (res) break; }
  return res || fallback;
}

// Select the logical [start,end) span in a contenteditable (type-to-replace). Used
// by the { form picker to highlight a scaffold's placeholder. Falls back to a
// collapsed caret at `end` if either endpoint can't be resolved.
function selectLogicalRange(el, start, end) {
  const p1 = domPointForLogical(el, start), p2 = domPointForLogical(el, end);
  if (!p1 || !p2) { setCaretByOffset(el, end); return; }
  const r = document.createRange();
  r.setStart(p1.node, p1.off); r.setEnd(p2.node, p2.off);
  const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
}
