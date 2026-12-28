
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
