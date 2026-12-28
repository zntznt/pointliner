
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
