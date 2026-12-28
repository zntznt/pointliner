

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
