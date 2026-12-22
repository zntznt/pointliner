

// ═════════════ DOMAIN: Point semantics: to-dos, progress, pills ═════════════
// ─── TODO states & priorities (Org-style) ────────────────────────────────────
// A todo node's state keyword + priority live at the START of node.text, Org
// headline style: `TODO [#A] body`. Keeping them in node.text means no new node
// field and no OPML change — text stays the source of truth. The cycle runs
// '' → TODO → NEXT → WAITING → DONE → '' (the empty state clears it); priority
// cycles none → A → B → C → none. Done-ness (strikethrough / hide-done) derives
// from the keyword's sequence band via `keywordIsDone(kw)` — sequence-aware, so a
// custom sequence's own done states count too. Pure: no DOM.

const TODO_STATES = ['TODO', 'NEXT', 'WAITING', 'DONE']; // ordered active→done
const TODO_PRIOS = ['A', 'B', 'C'];                      // highest → lowest
const PRIO_CYCLE = [null, ...TODO_PRIOS];                // cycle incl. no-priority

// ─── Sequences: user-definable state sets ─────────────────────────────────────
// A sequence is an ordered set of state keywords with a done split: states left of
// the | are active, right of it are done ("TODO NEXT WAITING | DONE"). The built-in
// to-do set IS the default sequence; user sequences are declared with a [[seq:KEY]]
// pill (@sequence) carried in node.seq sidecars, document-wide via collectSequences
// (token-gated walk, cached on _varsVer — the collectVars pattern). ZERO new
// authoring syntax: declare via @, apply via /, and the `#KEYWORD` sits at the
// start of node.text (reuses the `#` sigil, e.g. `#TODO body`).

// WAITING is a structural HELD state (heldFrom..doneFrom), not a hardcoded string in
// collectActions. The built-in reads active(TODO,NEXT) | held(WAITING) | done(DONE) — behavior-
// identical to the hardcoded check, and a custom sequence can declare its own held band (UXP-158).
const DEFAULT_SEQUENCE = { key: 'default', name: 'To-do', states: TODO_STATES, heldFrom: TODO_STATES.indexOf('WAITING'), doneFrom: TODO_STATES.indexOf('DONE') };

const SEQ_STATE_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
// "TODO NEXT | DONE" → { states, doneFrom, heldFrom } or null. UXP-158: an OPTIONAL middle band
// declares HELD (blocked) states — "TODO DOING | BLOCKED | SHIPPED" gives active | held | done, so
// a held point (e.g. WAITING) is structurally distinct from an active one instead of a hardcoded
// string. One pipe (the classic form) has no held band, so heldFrom === doneFrom. At least one state
// per band, identifier-shaped tokens, no duplicates. Pure; callers branch on null.
function parseSequence(def) {
  const s = def == null ? '' : String(def);
  const parts = s.split('|');
  if (parts.length !== 2 && parts.length !== 3) return null;   // active|done or active|held|done
  const lex = (p) => p.trim().split(/\s+/).filter(Boolean);
  const bands = parts.map(lex);
  if (bands.some(b => !b.length)) return null;                 // every band needs ≥1 state
  const flat = bands.flat();
  if (flat.some(w => !SEQ_STATE_RE.test(w))) return null;
  const states = flat.map(w => w.toUpperCase());
  if (new Set(states).size !== states.length) return null;
  if (parts.length === 2) {
    const doneFrom = bands[0].length;
    return { states, doneFrom, heldFrom: doneFrom };           // no held band → heldFrom === doneFrom
  }
  // active | held | done: held spans [heldFrom, doneFrom); done spans [doneFrom, end)
  const heldFrom = bands[0].length;
  const doneFrom = bands[0].length + bands[1].length;
  return { states, doneFrom, heldFrom };
}

// seqDeclParts(body) — sniff a typed sequence DECLARATION: {seq Flow: BACKLOG DOING | SHIPPED}.
// A reserved `seq` keyword, then a name, then a top-level `:`, then the dialog's exact
// `active | done` states format (parsed by parseSequence). Returns { name, states, doneFrom }
// or null. Pure, Node-testable. A sequence is ALWAYS named (the name is how its states get
// applied document-wide), so unlike markov there is no anonymous form — the typed pill is
// atomic and edited via the dialog, like a named markov/grammar. Detection is the `seq `
// keyword + a parseable states tail, so it never collides with a conditional (a comparison
// before the `:`), a sequence-mode deck (`shuffle:`…), a markov (`markov:`), or a rule line.
const SEQ_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
function seqDeclParts(body) {
  body = (body || '').trim();
  const m = /^seq\s+([^:]+?)\s*:(.*)$/i.exec(body);   // "seq <name>: <states>"
  if (!m) return null;
  const name = m[1].trim();
  if (!SEQ_NAME_RE.test(name)) return null;            // a single identifier-shaped name
  const p = parseSequence(m[2]);                       // the states tail (active | held? | done)
  return p ? { name, states: p.states, doneFrom: p.doneFrom, heldFrom: p.heldFrom } : null;   // UXP-158: carry the held band
}

// ruleDeclParts(body) — sniff a typed NAMED grammar declaration: {rule tavern: The {adj} {noun}}.
// The typed twin of the @/Grammar dialog, and the sibling of {seq Name: …} / {name := expr}: a
// reserved `rule` keyword, a name, a top-level `:`, then an ordinary rule right-hand side.
//
// Why a keyword is mandatory: a bare `loot: sword | shield 2` cannot be the form. promoteBraceBody's
// alternation branch claims any body with a top-level `|`, so a bare rule line would promote to an
// anonymous grammar whose two alternatives are the literal strings `loot: sword` and `shield`, a
// pill that displays "loot: sword" half the time. And `tavern: The {a} {b}` (pipes only inside the
// nested braces) matches nothing at all, classifies as prose, and has its inner braces shredded
// into orphan pills. The keyword is what makes the intent unambiguous before either happens.
//
// parseRules is the truth for the tail (exactly as seqDeclParts defers to parseSequence): it owns
// the name charset — including dotted sub-rule fields, so {rule sword.damage: 1d8} works — and the
// alternation grammar. A body that fails it stays literal (the escape hatch). Single-line only: a
// multi-rule definition is a dialog job, and it could not round-trip back through one brace.
// Returns { name, rhs } or null. Pure, Node-testable.
function ruleDeclParts(body) {
  body = (body || '').trim();
  if (body.indexOf('\n') >= 0) return null;              // one rule per brace
  const m = /^rule\s+([^:]+?)\s*:(.*)$/i.exec(body);     // "rule <name>: <alternatives>"
  if (!m) return null;
  const name = m[1].trim(), rhs = m[2].trim();
  if (!name || !rhs) return null;
  return parseRules(`${name}: ${rhs}`) ? { name: name.toLowerCase(), rhs } : null;
}

// queryParts(body) — sniff a typed query pill: {query: is:todo | due:week}. The reserved
// `query:` keyword (like seqParts' modes) before the FIRST colon, then the search string
// verbatim (which itself may contain colons and pipes, so we split on the first colon only).
// Returns { expr } or null. Pure.
function queryParts(body) {
  const m = /^query\s*:(.*)$/is.exec((body || '').trim());
  if (!m) return null;
  const expr = m[1].trim();
  if (!expr) return null;                              // {query:} with no search string → not a pill
  return { expr };
}
function queryKey() { return 'qy' + Math.random().toString(36).slice(2, 9); }

// countParts(body) — sniff the query family's third verb: {count: is:todo} (#541).
// {query:} lists the matching points, {roll:} picks one, {count:} counts them — a live
// inline number ("Open threads: {count: #thread is:todo}"). Same reserved-keyword shape
// as its siblings: keyword before the FIRST colon, tail verbatim (a query legitimately
// carries `:` and `|`). Returns { expr } or null. Pure.
// The record is the QUERY sidecar with show:'count' (prune/OPML/dialog inherited), and
// it recomputes LIVE each render like every query/math pill — it must never freeze the
// way {roll:} does (that wraps an anonymous grammar because randomness must not re-roll
// on render; a count is deterministic, and a frozen count is a stale number reading as
// current — a P4 silent lie).
function countParts(body) {
  const m = /^count\s*:(.*)$/is.exec((body || '').trim());
  if (!m) return null;
  const expr = m[1].trim();
  if (!expr) return null;                              // {count:} with no search string → not a pill
  return { expr };
}

// {roll: <search-query>} — the generative sniff twin of queryParts: a reserved `roll:` keyword
// (like seqParts' mode: / markovParts' markov:) whose tail is a verbatim search string (a query
// legitimately contains `:` and `|`, so keep the tail whole, like queryParts). Picks one matching
// point live at render time (pickFromQuery). Not a pill/sidecar — pure inline expansion resolved in
// resolveBrace, re-rolled each render; wrap in a pick var ({npc := {roll: is:npc}}) for a stable,
// click-re-rollable value (the existing rollPickSource / rerollPickVar freeze machinery).
// An optional `folder` MODIFIER before the colon widens the draw to the whole reading set (#899):
// {roll folder: #npc}. It sits in the reserved-keyword slot, not in the query, for two reasons.
// (a) The §4c decision binds: `folder` must stay searchable TEXT, so it can never be a query word —
// {roll: folder} still rolls on points containing "folder", and that is pinned. (b) Unlike its
// sibling {query:}, a roll has NO sidecar record to carry a scope field: it freezes into an
// anonymous grammar whose def IS this source text, and rerollGrammar re-expands that text through
// resolveBrace, which only ever sees the body. The scope lives in the text or it cannot survive a
// re-roll. A bonus over the scoped query pill: this DOES unfold in edit mode, because the text can
// say it. Same pre-colon modifier shape as {prop KEY: …} / {date due: …} / {rule Name: …}.
// An optional COUNT before the modifier deals that many DISTINCT matching points (#1659),
// {roll 3: #history}, the same `N` slot and 1-99 range {shuffle 3: a | b} already uses.
function rollParts(body) {
  const m = /^roll(?:\s+(\d{1,2}))?(\s+folder)?\s*:(.*)$/is.exec((body || '').trim());
  if (!m) return null;
  const expr = m[3].trim();
  if (!expr) return null;                              // {roll:} with no query → not a roll
  const count = m[1] ? parseInt(m[1], 10) : 1;
  if (count < 1) return null;                          // {roll 0: …} deals nothing: an attempt, not a roll
  return { expr, folder: !!m[2], count };
}

// LEAN FLOOR phase 1 — the promoting inline stub for a SIDECAR-backed verb. propDeclParts(body) sniffs
// a typed property declaration `{prop KEY: VALUE}` (reserved `prop` keyword, a key, a top-level `:`,
// then the value), mirroring seqDeclParts. Returns { key, val } or null. Pure, Node-testable. Unlike a
// pill form it does NOT leave a [[…]] token — the property renders as a chip from node.props, so its
// promoteBraceBody branch WRITES the sidecar and consumes the brace (returns '' = "promoted, no token").
// This is the reusable pattern: any sidecar verb gets a floor-ready keyboard path by (a) a bare /verb
// writing the `{prop ▮: }` stub with the caret on the blank, (b) this sniff promoting it on exit.
const PROP_KEY_RE = /^[^:{}][^:{}]*$/;                  // a key: anything but the reserved `:` / braces
function propDeclParts(body) {
  const m = /^prop\s+([^:]+?)\s*:(.*)$/is.exec((body || '').trim());   // "prop <key>: <value>"
  if (!m) return null;
  const key = m[1].trim();
  if (!key || !PROP_KEY_RE.test(key)) return null;
  // a date/check/alias key routes through its own reserved writer, not the generic prop bag — so a
  // {prop due: friday} can't shadow the Schedule dialog's DATE_KEYS handling. Keep those out.
  const lk = key.toLowerCase();
  if (DATE_KEYS.has(lk) || lk === CHECK_KEY || lk === ALIAS_KEY || lk === REPEAT_KEY || TIMESTAMP_KEYS.has(lk)) return null;
  return { key, val: m[2].trim() };
}

// LEAN FLOOR: the date twin of propDeclParts — {date due: VALUE} / {date start: VALUE}, the promoting
// stub for the sidecar DATE props. Kept a separate form (not folded into {prop}) so dates keep their
// own validated writer (setDateProp + parseDueDate) rather than landing in the generic bag. Returns
// { key:'due'|'start', val } or null. The value is validated at promote time, not here (an empty value
// clears the date). Pure, Node-testable.
function dateDeclParts(body) {
  const m = /^date\s+(due|start)\s*:(.*)$/is.exec((body || '').trim());
  if (!m) return null;
  return { key: m[1].toLowerCase(), val: m[2].trim() };
}

// Pure: set (or replace) an arbitrary property key on a node, mirroring setAliasProp/setDateProp. An
// empty value clears the key. Case-insensitive key match (properties are keyed by their lowercased
// name elsewhere). Node-testable.
function setProp(node, key, val) {
  const k = String(key || '').trim();
  if (!k) return;
  const others = (node.props || []).filter(p => (p.key || '').trim().toLowerCase() !== k.toLowerCase());
  node.props = String(val || '').trim() ? [...others, { key: k, val: String(val).trim() }] : others;
}

// Pure P4 advisory for the @sequence dialog (C5). parseSequence tokenizes states on
// whitespace, so a multi-word phrase like "IN PROGRESS" SILENTLY becomes two states
// (IN, PROGRESS). We can't read intent, so we surface the split: when a side carries
// internal whitespace (>1 token), return a note that lists the resulting states and
// the single-state remedy (join words with _). Returns null when there's nothing to
// flag — the parse fails (the dialog's hard error covers that) or every state is a
// lone token. The tokenizer is deliberately UNCHANGED; this only warns.
function sequenceLint(def) {
  const p = parseSequence(def);
  if (!p) return null;
  const sides = String(def == null ? '' : def).split('|');
  const multiWord = sides.some(side => side.trim().split(/\s+/).filter(Boolean).length > 1);
  if (!multiWord) return null;
  return `Spaces separate states → ${p.states.length} states: ${p.states.join(', ')}. `
       + `For one multi-word state, join the words (e.g. IN_PROGRESS).`;
}

// Document-wide declared sequences in document order (token-gated like the other
// sidecar indexes). No-arg = the live document with the per-generation cache;
// an explicit root bypasses the cache (pure function of its argument — tests).
// doc-cache: collectSequences (see DOC_CACHES), built by makeDocCache; the hoisted wrapper keeps earlier callers and load-cores harvesting unchanged.
function collectSequences(rootNode) { return _seqsCache(rootNode); }
const _seqsCache = makeDocCache('collectSequences', (rootNode) => {
  const out = [];
  function gather(node) {
    for (const sq of (node.seq || [])) {
      // `sq &&`: render() reads this through parseTodo OUTSIDE renderContentHTML's row boundary, and
      // an autosave restore never passes arrAttr, so a null record here would abort every boot.
      if (!sq || !node.text.includes(`[[seq:${sq.key}]]`)) continue;
      if (sq.name && Array.isArray(sq.states) && sq.states.length) out.push(sq);
    }
    for (const c of node.children) gather(c);
  }
  if (rootNode?.children) for (const c of rootNode.children) gather(c);
  return out;
});

// Default first, then declared in document order — built-in keywords keep their
// meaning even if a user sequence re-uses one (first-match, the MVP collision rule).
function allSequences(rootNode) { return [DEFAULT_SEQUENCE, ...collectSequences(rootNode)]; }

// The sequence a keyword belongs to (first match), or null — null also means
// "this capitalized word is no state at all", which is what gates the badge.
// One spelling of a state keyword, for MATCHING only (#1114). A sequence declares IN_PROGRESS
// because a state keyword cannot contain a space (LEAD_WORD_RE stops at the first one, and
// seqDefString's own advice is "For one multi-word state, join the words"). But a base CELL is
// free text, and the natural thing to type there is `in progress`.
//
// This is tolerance, not a constraint: a value matching nothing still falls through to plain text
// so the base-views-vision 0.5 fence (no validation, no editor gate) is
// untouched. It is applied at BOTH match sites deliberately - the role inference and the lane
// mapping. Fixing only the first would light Board up and then bucket every card into "No state",
// which trades a clear refusal for a view that looks right and is not.
function normStateKey(s) { return String(s ?? '').trim().toLowerCase().replace(/[_\-\s]+/g, ' '); }

function sequenceForKeyword(keyword, seqs = allSequences()) {
  if (!keyword) return null;
  const k = normStateKey(keyword);
  for (const sq of seqs) if (sq.states.some(st => normStateKey(st) === k)) return sq;
  return null;
}

// boardLanes(model, groupBy, seqs, lastRow) — the board view's pure lane model
// (BV-1). Groups the data rows (1..lastRow, so a Calculate footer never becomes a
// card) by the groupBy column's value: one lane per state of the OWNING sequence
// (declared order, done-side lanes flagged), found from the first recognized value
// in the column; rows whose value matches no state land in a trailing no-state
// lane. Lane rows are row indices into model.rows. Pure.
function boardLanes(model, groupBy, seqs, lastRow = (model.rows || []).length - 1) {
  const rows = model.rows || [];
  let seq = null;
  for (let r = 1; r <= lastRow && !seq; r++) {
    const v = String(rows[r]?.[groupBy] || '').trim().toUpperCase();
    if (v) seq = sequenceForKeyword(v, seqs);
  }
  if (!seq) seq = seqs[0];
  // A lane is `held` when its state sits in the [heldFrom, doneFrom) band (a custom
  // sequence's blocked band, or the built-in WAITING), structural, mirrors keywordIsHeld (UXP-161).
  const hf = seq.heldFrom == null ? seq.doneFrom : seq.heldFrom;
  const lanes = seq.states.map((kw, i) => ({ kw, done: i >= seq.doneFrom, held: i >= hf && i < seq.doneFrom, rows: [] }));
  const other = { kw: null, done: false, held: false, rows: [] };
  for (let r = 1; r <= lastRow; r++) {
    // Same normaliser as the role inference and sequenceForKeyword (#1114). Matching in only two of
    // the three places would light Board up and then bucket every card into "No state" - a view
    // that looks right and is not.
    const v = normStateKey(rows[r]?.[groupBy]);
    (lanes.find(l => normStateKey(l.kw) === v) || other).rows.push(r);
  }
  if (other.rows.length) lanes.push(other);
  return { seq, lanes };
}

// LEAN FLOOR phase 3: the next lane keyword for a keyboard board-card move. `states` is the sequence's
// ordered lanes (boardLanes().seq.states); `current` is the card's state (case-insensitive; '' / not-
// found = the no-state lane, which sits before the first state). Moving CLAMPS at the edges (a board
// move shouldn't wrap DONE back to the first lane). Returns the destination keyword, or null when
// already at the edge in that direction (the caller no-ops + flashes). Pure, Node-testable.
function nextLaneKw(states, current, dir) {
  if (!states || !states.length) return null;
  const cur = String(current || '').trim().toUpperCase();
  const i = states.findIndex(s => s.toUpperCase() === cur);   // -1 = the no-state lane (index "before 0")
  const to = i + dir;
  if (to < 0 || to > states.length - 1) return null;          // already at an edge → no move
  return states[to];
}

// calBaseItems(model, dateBy, lastRow) — the calendar view's pure item model
// (BV-3). Parses each data row's dateBy cell through the strict parseDueDate;
// rows with a valid date become {r, epochDay} items (agendaMonthCells consumes
// them directly), rows with a blank or invalid value are returned in `undated`
// so the widget can surface them (P4: an unparseable date never silently
// vanishes from the calendar). Pure.
function calBaseItems(model, dateBy, lastRow = (model.rows || []).length - 1) {
  const items = [], undated = [];
  for (let r = 1; r <= lastRow; r++) {
    const v = String((model.rows[r] || [])[dateBy] || '').trim();
    const d = v ? parseDueDate(v) : null;
    if (d !== null) items.push({ r, epochDay: d });
    else undated.push(r);
  }
  return { items, undated };
}

// baseInlineView(collapsed, baseRows, totalDataRows, isZoomed) — the pure decision for
// how much of a base to render in the OUTLINE (non-zoomed) view (collapse + row cap).
// When the base IS the zoomed item, none of this applies (isZoomed): the whole grid
// shows. Otherwise: a collapsed base shows no rows; an uncapped base (baseRows null or
// <= 0) shows all; a capped base shows the first N data rows and flags `clipped` when
// there are more, so the widget can offer a "zoom in for the rest" footer. Pure.
function baseInlineView(collapsed, baseRows, totalDataRows, isZoomed) {
  if (isZoomed) return { collapsed: false, shown: totalDataRows, clipped: false, hidden: 0 };
  if (collapsed) return { collapsed: true, shown: 0, clipped: totalDataRows > 0, hidden: totalDataRows };
  const cap = (Number.isFinite(baseRows) && baseRows > 0) ? baseRows : Infinity;
  const shown = Math.min(totalDataRows, cap);
  return { collapsed: false, shown, clipped: totalDataRows > shown, hidden: totalDataRows - shown };
}

// Done-ness, generalized: the keyword sits at-or-right-of its sequence's done split.
function keywordIsDone(keyword, seqs = allSequences()) {
  const sq = sequenceForKeyword(keyword, seqs);
  return !!sq && sq.states.indexOf(keyword) >= sq.doneFrom;
}

// Held-ness (blocked), generalized: the keyword sits in the [heldFrom, doneFrom) band (UXP-158). A
// one-pipe sequence has heldFrom === doneFrom, so this is empty (no held states). The built-in
// default puts WAITING here.
function keywordIsHeld(keyword, seqs = allSequences()) {
  const sq = sequenceForKeyword(keyword, seqs);
  if (!sq || sq.heldFrom == null) return false;
  const i = sq.states.indexOf(keyword);
  return i >= sq.heldFrom && i < sq.doneFrom;
}

// Every recognized state keyword (default + declared), uppercase. Cached on
// _varsVer.
let _statesCacheVer = -1, _statesCached = null; // doc-cache: knownStates (see DOC_CACHES)
regDocCache('knownStates', { read: () => knownStates() });
function knownStates(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache && _statesCacheVer === _varsVer && _statesCached) return _statesCached;
  const set = new Set(DEFAULT_SEQUENCE.states);
  for (const sq of collectSequences(rootNode)) for (const st of sq.states) set.add(st);
  if (useCache) { _statesCacheVer = _varsVer; _statesCached = set; }
  return set;
}

// Leading #STATUS word candidate (`#TODO`, `#NEXT`, etc.); only a member of
// knownStates() is recognized. Bare `TODO` (no `#`) is plain text, never a badge.
const LEAD_WORD_RE = /^#([A-Z][A-Z0-9_-]*)(?=[\s\[]|$)/;

// Split a node's text into { keyword, priority, body }. No keyword → keyword '',
// priority null, body = the whole text. Priority is only read after a keyword.
// `states` is the recognized-keyword set (defaults to the document's, cached).
// keyword is returned WITHOUT the leading `#` (e.g. 'TODO', not '#TODO').
function parseTodo(text, states) {
  const s = text == null ? '' : String(text);
  let km = s.match(LEAD_WORD_RE);
  // Most rows are prose. Do not walk the document for custom sequences until a leading
  // state-shaped word can actually use them (explicit caller-provided sets still win).
  if (!km) return { keyword: '', priority: null, body: s };
  if (states === undefined) states = knownStates();
  if (!states.has(km[1])) return { keyword: '', priority: null, body: s };
  let rest = s.slice(km[0].length).replace(/^\s+/, '');  // km[0] = '#KEYWORD'
  // #947: a leading RUN of state keywords collapses to the LAST one (last-typed wins). Enter after a
  // `#TODO` writes `#TODO ` into the sibling; typing `#NEXT [#B] …` there means NEXT, not "#TODO with
  // a stray #NEXT hashtag and an unparsed priority". Only CONSECUTIVE leading keywords collapse — a
  // keyword after ordinary text (`#TODO call #NEXT week`) stays a mid-sentence hashtag.
  let nk;
  while ((nk = rest.match(LEAD_WORD_RE)) && states.has(nk[1])) {
    km = nk; rest = rest.slice(nk[0].length).replace(/^\s+/, '');
  }
  let priority = null;
  const pm = rest.match(/^\[#([A-Za-z])\]\s*/);
  if (pm) { priority = pm[1].toUpperCase(); rest = rest.slice(pm[0].length); }
  return { keyword: km[1], priority, body: rest };
}

// Re-serialize a parsed todo to `#keyword [#P] body`, trimming cleanly when the
// keyword / priority are absent. Inverse of parseTodo (modulo whitespace).
function formatTodo({ keyword, priority, body }) {
  const head = [keyword ? '#' + keyword : '', priority ? '[#' + priority + ']' : ''].filter(Boolean).join(' ');
  body = body || '';
  return head ? (body ? head + ' ' + body : head) : body;
}
// #947: collapse a leading RUN of ≥2 state keywords to the canonical single-keyword form
// (`#TODO #NEXT [#B] body` → `#NEXT [#B] body`). Pure; returns the text UNCHANGED when there is
// no doubled keyword, so a normal todo's whitespace is never touched. Applied on edit commit so a
// keyword typed over a continuation prefix REPLACES it rather than stacking (parseTodo already
// reads the last keyword for the render; this keeps the stored text clean too).
function collapseDoubledKeyword(text, states = knownStates()) {
  const s = text == null ? '' : String(text);
  const km = s.match(LEAD_WORD_RE);
  if (!km || !states.has(km[1])) return s;
  const after = s.slice(km[0].length).replace(/^\s+/, '');
  const nk = after.match(LEAD_WORD_RE);
  if (!nk || !states.has(nk[1])) return s;   // no second leading keyword → nothing to collapse
  return formatTodo(parseTodo(s, states));
}
// The app's OTHER to-do dialect collision: a TASK-MARKER continuation prefix
// (`- [ ] `, pre-filled by Enter after a checkbox task) immediately followed by a freshly-typed
// STATE KEYWORD (`- [ ] #TODO body`). parseTodo only recognizes a keyword at the very start of the
// text, so the marker silently swallows it as inert task-body text — the #TODO/#NEXT/etc. renders
// as plain (or hashtag-styled) decoration, never registers as a real state, with no visual cue that
// anything failed. Same "a retyped marker replaces the stale continuation, never stacks" principle
// #947 already established for two colliding state keywords — just the other marker pair. A bare
// `#KEYWORD` at text-start is ALREADY unconditionally treated as a state everywhere in the app
// (parseTodo/deriveTypeFromText), so this closes a gap in that same rule rather than introducing a
// new ambiguity. Unconditional on the text pattern (mirrors collapseDoubledKeyword — no separate
// "was this a continuation" check needed). Called BEFORE collapseDoubledKeyword at the exitEdit
// chokepoint so a compound collision (`- [ ] #TODO #NEXT body`) fully collapses to `#NEXT body`.
function collapseTaskKeywordCollision(text, states = knownStates()) {
  const s = text == null ? '' : String(text);
  const m = s.match(TASK_STRIP_RE);
  if (!m) return s;
  const after = s.slice(m[0].length);
  const km = after.match(LEAD_WORD_RE);
  if (!km || !states.has(km[1])) return s;   // no recognized keyword right after the task marker → leave alone
  return after;
}

// Step through an ordered cycle list with wraparound; unknown current → start.
function cycleIn(list, current, dir) {
  const i = list.indexOf(current);
  const at = i < 0 ? 0 : i, n = list.length;
  return list[((at + dir) % n + n) % n];
}
function cyclePriority(current, dir = 1) { return cycleIn(PRIO_CYCLE, current || null, dir); }

// Text-level mutators the DOM calls. Clearing the keyword also drops the priority
// (a bare [#A] without a state is meaningless); priority cycling is a no-op when
// there's no keyword.
function cycleTodoState(text, dir = 1, seqs = allSequences()) {
  // Parse against the states of ALL these sequences (not just knownStates()/root) so a custom
  // keyword like #DOING is recognized as the current state, then cycle within its OWN sequence
  // (#508): a custom-sequence state must advance to the next state of ITS sequence, not get
  // ripped into the default To-do cycle (list.indexOf(-1) → TODO, which also left the old keyword
  // in the body → "#TODO #DOING …"). The badge-click picker + Enter-continuation were already
  // sequence-aware; this keyboard cycle was the one state control that wasn't.
  const states = new Set(seqs.flatMap(sq => sq.states));
  const t = parseTodo(text, states);
  const sq = sequenceForKeyword(t.keyword, seqs) || DEFAULT_SEQUENCE;
  const keyword = cycleIn(['', ...sq.states], t.keyword || '', dir);
  return formatTodo({ keyword, priority: keyword ? t.priority : null, body: t.body });
}
function cycleTodoPriority(text, dir = 1) {
  const t = parseTodo(text);
  if (!t.keyword) return text == null ? '' : String(text);
  return formatTodo({ keyword: t.keyword, priority: cyclePriority(t.priority, dir), body: t.body });
}

// Sort key for ordering sibling todos: not-done before done, then priority
// (A<B<C<none), then active-state order. Compare element-wise (see compareTodo).
function todoSortKey(text) {
  const t = parseTodo(text);
  const sq = sequenceForKeyword(t.keyword);
  const done = keywordIsDone(t.keyword) ? 1 : 0;
  const prio = t.priority ? TODO_PRIOS.indexOf(t.priority) : TODO_PRIOS.length;
  // A no-keyword or unrecognized point sorts after every known state (of any
  // sequence), not at the default set's length — that magic number was the last
  // hardcoded coupling to TODO_STATES (#510). Infinity is always largest.
  const state = sq ? sq.states.indexOf(t.keyword) : Infinity;
  return [done, prio, state];
}
function compareTodo(a, b) {
  const ka = todoSortKey(a), kb = todoSortKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  return 0;
}

// Sort a node's children by a property key, ascending. Numbers sort naturally; dates sort
// as epoch-days; strings sort alphabetically. Children without the property sink to the end.
// Returns the sorted array (also mutates in place). Pure — callers supply pushUndo/render.
function sortChildrenByProp(node, key) {
  const lk = key.toLowerCase();
  node.children.sort((a, b) => {
    const av = childPropNumber(a, lk) ?? (a.props?.find(p => p.key.toLowerCase() === lk)?.val || '');
    const bv = childPropNumber(b, lk) ?? (b.props?.find(p => p.key.toLowerCase() === lk)?.val || '');
    if (av === bv) return 0;
    if (av === '' || av == null) return 1;
    if (bv === '' || bv == null) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return av - bv;
    return String(av).localeCompare(String(bv));
  });
  return node.children;
}

// Direct setters for a one-click state/priority picker (vs. the cycle helpers).
// setTodoState('', …) clears the keyword (and its priority). Unknown keywords are
// clamped to '' and unknown priorities to null, so a picker can't write garbage.
function setTodoState(text, keyword, states = knownStates()) {
  const t = parseTodo(text, states);
  const kw = states.has(keyword) ? keyword : '';
  return formatTodo({ keyword: kw, priority: kw ? t.priority : null, body: t.body });
}
function setTodoPriority(text, priority) {
  const t = parseTodo(text);
  if (!t.keyword) return text == null ? '' : String(text);   // no priority without a state
  const p = TODO_PRIOS.includes(priority) ? priority : null;
  return formatTodo({ keyword: t.keyword, priority: p, body: t.body });
}

// ── markdown-first to-do derivation (text is the source of truth) ────────────
// A node IS a to-do when its TEXT says so, in one of two markdown forms:
//   task form:    first line starts `- [ ]` / `- [x]` (GFM task item)
//   keyword form: text starts `#TODO|#NEXT|#WAITING|#DONE` (+ optional `[#A]`)
//                 (bare `TODO` without the `#` is plain text, never a badge)
// node.type==='todo' and node.checked are DERIVED HINTS computed from these,
// never independent state. Pure: no DOM.
// ── Task-checkbox grammar — single source of truth (code-review F4) ───────────
// A GFM checkbox is `[ ]`, `[x]`, or `[X]`. Every task-aware site composes TASK_BOX
// (or TASK_BOX_CAP, capturing the state) via its .source so the token is spelled
// ONCE — re-spelling it is exactly how the empty-`- [ ]` bug recurred across
// renderListItem / toggleTaskInNode / stripMd / migrateEmphasisText. Canonical rule:
// a checkbox is a task marker only when followed by a SPACE or END OF LINE, so an
// EMPTY `- [ ]` is a valid (empty) task — the consistency test in test.mjs pins that
// every function below agrees. Sites composing this grammar:
//   TASK_RE/renderListItem · TASK_LINE_RE/toggleTaskInNode · TASK_FIRST_RE/isTaskFirst
//   TASK_DONE_G/todoDoneFromText · TASK_TALLY_G/tallyMarkers · TASK_STRIP_*/stripMd,
//   textForDisplay, applyBlockCmd, export · migrateEmphasisText (its own prefix regex).
const TASK_BOX      = /\[[ xX]\]/;        // [ ] [x] [X]
const TASK_BOX_CAP  = /\[([ xX])\]/;      // …capturing the state char
const TASK_DONE_BOX = /\[[xX]\]$/;        // a matched marker that is CHECKED (ends in [x]/[X])
const TASK_RE       = new RegExp('^' + TASK_BOX_CAP.source + '(?:\\s+(.*))?$');                       // a list item's INNER text → [, state, content?]
const TASK_FIRST_RE = new RegExp('^[-*+]\\s+' + TASK_BOX.source + '(?:\\s|$)');                       // first line is a (UL) task item
const TASK_LINE_RE  = new RegExp('^(\\s*(?:[-*+]|\\d+\\.)\\s+)' + TASK_BOX_CAP.source + '(\\s.*)?$');  // a FULL line → [, prefix, state, tail?]
const TASK_DONE_G   = new RegExp('^\\s*(?:[-*+]|\\d+\\.)\\s+' + TASK_BOX.source + '(?=\\s|$)', 'gm');   // todoDoneFromText marker scan (space-or-EOL guard, like TASK_FIRST_RE)
const TASK_TALLY_G  = new RegExp('^[ \\t]*(?:[-*+]|\\d+\\.)[ \\t]+' + TASK_BOX.source + '(?=\\s|$)', 'gm'); // tallyMarkers marker scan (same guard)
const TASK_STRIP_RE = new RegExp('^[-*+]\\s+' + TASK_BOX.source + '\\s*');                             // strip a UL task marker (textForDisplay/applyBlockCmd)
const TASK_STRIP_G  = new RegExp('^\\s*[-*+]\\s+(?:' + TASK_BOX.source + '\\s*)?', 'gm');              // stripMd (per line)
const TASK_KEEP_RE  = new RegExp('^[-*+]\\s+(' + TASK_BOX.source + ')\\s*');                           // strip lead but KEEP the box (export)
const TASK_STRIP_ONE = new RegExp('^[-*+]\\s+' + TASK_BOX.source + '[ \\t]?');                         // #818: strip marker + AT MOST ONE space (mergeBodyText — boundary whitespace survives)
function isTaskFirst(text) { return TASK_FIRST_RE.test(text == null ? '' : String(text)); }
// #437: toggle the to-do marker on the line the caret is in — a plain line gains `- [ ]`, a task
// line loses it (becomes plain, body kept). The touch edit-bar's front door for "make this tickable".
// Pure: (text, caret offset) → new text; an out-of-range offset leaves the text unchanged.
function toggleTaskLine(text, off) {
  const lines = String(text == null ? '' : text).split('\n');
  let charOff = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineEnd = charOff + lines[i].length;
    if (off >= charOff && off <= lineEnd) {
      const m = lines[i].match(TASK_LINE_RE);
      lines[i] = m ? (m[3] || '').replace(/^\s+/, '') : '- [ ] ' + lines[i];   // strip the box, or add one
      break;
    }
    charOff += lines[i].length + 1;
  }
  return lines.join('\n');
}

// What the Ctrl/⌘+Shift+X shortcut does to `text` with the caret at `off`, and WHAT TO SAY
// about it (#1471). It must act on a line that is
// not already a task — which is the line most people try it on first, and the one the in-app label
// ("Toggle task on current line") reads as the whole point. It now adds the marker instead.
//
// Non-destructive on purpose, and this is the line between it and its neighbour: this shortcut only
// ever ADDS a marker or flips a box, never removes one. toggleTaskLine above owns removing it, and
// that is the touch edit bar's "Toggle to-do" button. Two doors, two verbs, neither one surprising.
//
// Returns { text, action, delta } — never null except on a non-string, because every outcome has to
// be sayable (P4), including the two where the text does not change:
//   'added'     a plain line gained `- [ ] `        delta = characters inserted before the caret
//   'checked' / 'unchecked'                         the box flipped, delta 0
//   'keyword'   already a to-do in the #KEYWORD form, which the state cycle owns, so hands off
//   'none'      the offset lands on no line at all
function taskShortcutAt(text, off) {
  if (typeof text !== 'string' && text != null && typeof text !== 'number') return null;
  const lines = String(text == null ? '' : text).split('\n');
  let charOff = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineEnd = charOff + lines[i].length;
    if (off >= charOff && off <= lineEnd) {
      const m = lines[i].match(TASK_LINE_RE);
      if (m) {
        const checked = m[2].toLowerCase() === 'x';
        lines[i] = m[1] + '[' + (checked ? ' ' : 'x') + ']' + (m[3] || '');
        return { text: lines.join('\n'), action: checked ? 'unchecked' : 'checked', delta: 0 };
      }
      // A `#TODO body` line is already a to-do, in the form the state cycle owns. Marking it with a
      // checkbox too would give one point two independent done-nesses.
      if (parseTodo(lines[i]).keyword) return { text: String(text ?? ''), action: 'keyword', delta: 0 };
      // Add the marker AFTER any leading indent, so a nested line stays nested.
      const ind = lines[i].match(/^\s*/)[0];
      lines[i] = ind + '- [ ] ' + lines[i].slice(ind.length);
      return { text: lines.join('\n'), action: 'added', delta: 6 };
    }
    charOff += lines[i].length + 1;
  }
  return { text: String(text ?? ''), action: 'none', delta: 0 };
}
// What each outcome is called, so both entry paths (editing, and from the cursor) say the same
// thing. The 'keyword' line names the shortcut that DOES own that form rather than just refusing.
function taskShortcutSay(action, mod = 'Ctrl') {
  return action === 'added'     ? 'Turned into a to-do'
       : action === 'checked'   ? 'To-do checked'
       : action === 'unchecked' ? 'To-do unchecked'
       : action === 'keyword'   ? `This point already uses a keyword. Press ${mod}+Shift+S to cycle its state.`
       : '';
}

// Node-level done-ness from the text: keyword wins — done iff it sits right of
// its sequence's | split (generalizes the old keyword===DONE); otherwise a
// task-form node is done when EVERY task marker in it is checked (a checklist
// completes as a whole — a single `- [x]` is the common one-marker case).
function todoDoneFromText(text, seqs = allSequences()) {
  const s = text == null ? '' : String(text);
  const km = s.match(LEAD_WORD_RE);
  if (km && sequenceForKeyword(km[1], seqs)) return keywordIsDone(km[1], seqs);
  if (!TASK_FIRST_RE.test(s)) return false;
  const markers = s.match(TASK_DONE_G) || [];
  return markers.length > 0 && markers.every(m => TASK_DONE_BOX.test(m));
}

// ── progress cookies ([/] and [%]) ───────────────────────────────────────────
// A `[/]` (fraction) or `[%]` (percent) cookie in a point's text renders as a
// live tally of the tasks it contains. Counted: every checkbox marker in the
// point's OWN text plus its DIRECT child points — each marker counted
// individually (so several checkboxes in one point each count) — and any
// keyword/sequenced child point with no marker counted as a single item, its
// done-ness from the sequence-aware keyword (right of the | = done). Scope is
// own text + direct children (recursion deferred). The cookie token stays plain
// text in node.text (the recipe); the count is computed at render, the same
// edit-raw / render-pretty model as #+TBLFM:. Pure: no DOM.
function tallyMarkers(text) {
  const ms = (text == null ? '' : String(text)).match(TASK_TALLY_G) || [];
  let done = 0;
  for (const m of ms) if (TASK_DONE_BOX.test(m)) done++;
  return { done, total: ms.length };
}
function progressCount(node, seqs = allSequences(), depth = 1) {
  // UXP-159: `depth` selects how deep the tally reaches — 1 = direct children (the default,
  // unchanged), N = N levels, Infinity = the whole subtree. Own-text markers always count; each
  // descendant within depth contributes either its checkbox markers or (marker-less) one sequenced item.
  let { done, total } = tallyMarkers(node?.text || '');
  for (const c of collectScoped(node || {}, depth)) {
    const t = tallyMarkers(c.text || '');
    if (t.total > 0) { done += t.done; total += t.total; continue; }
    // no checkbox markers → a keyword/sequenced task counts as one item
    const km = (c.text || '').match(LEAD_WORD_RE);
    if (km && sequenceForKeyword(km[1], seqs)) { total++; if (keywordIsDone(km[1], seqs)) done++; }
  }
  return { done, total };
}
function formatProgressCookie(kind, done, total) {
  if (kind === 'pct') return '[' + (total ? Math.round(100 * done / total) : 0) + '%]';
  return '[' + done + '/' + total + ']';
}

// ── progress clocks ([o N/M]) ─────────────────────────────────────────────────
// A manually-advanced segmented tension clock (Blades/Ironsworn). It joins the [/]
// progress-cookie authoring family (the [...] bracket home): the token [o N/M] is
// plain text in node.text (no sidecar, OPML round-trips for free), but UNLIKE the
// cookie its N is authored/clicked, not computed. The glyph is a quarter-fill ring
// in the same unicode-string idiom as the sparkline — export-safe, DOM-free, pure.
const CLOCK_RE = /\[o (\d*)\/(\d+)\]/g;   // [o 3/6] manual · [o /6] computed (empty count = tally from children)
const CLOCK_RING = '○◔◑◕●';               // 0,1,2,3,4 quarters filled
// Parse one clock body → {done, total, computed}, or null (→ the token stays literal
// text, the [...] escape-hatch rule). An EMPTY count ("[o /6]") is a COMPUTED clock:
// done is null here and resolved at render from the parent's done-tally (like [/]). A
// digit count is a MANUAL clock (done authored/clicked). Strict bounds either way.
function parseClock(done, total) {
  const t = Number(total);
  if (!Number.isInteger(t) || t < 1 || t > 99) return null;
  if (done === '' || done == null) return { done: null, total: t, computed: true };
  const d = Number(done);
  if (!Number.isInteger(d) || d < 0 || d > t) return null;
  return { done: d, total: t, computed: false };
}
// The ring glyph for a fill: 0 is always ○ and a full clock always ●; the middle
// rounds to the nearest quarter (a 6-clock's 1/6 shows ◔, 3/6 ◑, and so on).
function clockGlyph(done, total) {
  if (total < 1) return CLOCK_RING[0];
  if (done <= 0) return CLOCK_RING[0];
  if (done >= total) return CLOCK_RING[4];
  const q = Math.round(done / total * 4);
  return CLOCK_RING[Math.min(3, Math.max(1, q))];   // never ○ or ● for a partial clock
}
// The display / export string: "◕ 3/6". Same string in the pill and in flattenArtifacts.
function formatClock(done, total) {
  return clockGlyph(done, total) + ' ' + done + '/' + total;
}
// Advance (dir=+1) or step back (dir=-1) a clock, clamped to [0,total]. Returns the
// new "[o N/M]" token text (pure — the caller splices it into node.text).
function advanceClock(done, total, dir) {
  const n = Math.min(total, Math.max(0, done + (dir < 0 ? -1 : 1)));
  return '[o ' + n + '/' + total + ']';
}
// Rewrite the ORDINAL-th valid clock token in `text` by dir (+1/-1). Pure; returns the
// new text (unchanged if the ordinal is out of range or that token is out-of-bounds).
// The ordinal counts only VALID clocks, matching the render (an invalid [o 9/6] is not a
// pill, so it is skipped here too — the pill ordinals and text ordinals stay aligned).
function advanceClockInText(text, ordinal, dir) {
  let seen = -1;
  return String(text || '').replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (!pc || pc.computed) return m;  // invalid or computed: not an advanceable manual clock
    seen++;
    return seen === ordinal ? advanceClock(pc.done, pc.total, dir) : m;
  });
}
// A COMPUTED clock's fill = the parent's done-tally (the same count [/] shows), capped at
// the clock's total. Reuses progressCount verbatim, so add/check a done child and the fill
// rises; delete/uncheck one and it drops — stateless recomputation, no advance/regress state.
function clockFillFor(node, total, seqs = allSequences()) {
  if (!node || total < 1) return 0;
  return Math.min(total, progressCount(node, seqs).done);
}
// The child that COMPLETES a computed clock: walking node.children in order, the index of
// the child at which the running done-count first reaches `total`. Its done-ness is what
// tipped the clock full, so it gets the inline ● cue. Returns -1 if the clock never fills.
// Pure, DOM-free. Same done-unit accounting as progressCount (checkbox markers, else a
// done keyword/sequenced child = 1), so the cue and the fill agree.
function completingChildIndex(node, total, seqs = allSequences()) {
  if (!node || !node.children || total < 1) return -1;
  let run = tallyMarkers(node.text || '').done;   // own-text done markers count first (as in progressCount)
  if (run >= total) return -1;                     // the parent's own text already filled it: no child completes it
  for (let i = 0; i < node.children.length; i++) {
    const c = node.children[i];
    const t = tallyMarkers(c.text || '');
    let inc = 0;
    if (t.total > 0) inc = t.done;
    else { const km = (c.text || '').match(LEAD_WORD_RE); if (km && keywordIsDone(km[1], seqs)) inc = 1; }
    run += inc;
    if (run >= total && inc > 0) return i;          // this child crossed the line (and actually contributed)
  }
  return -1;
}
// True if `child` is the point whose done-ness completes `parent`'s (first) computed clock.
// Drives the inline ● cue in renderRow. Parses the parent's first [o /M], maps its completing
// index to a child, and compares identity. DOM-free except the identity check.
function clockCompletionCue(parent, child) {
  const m = /\[o \/(\d+)\]/.exec(parent && parent.text || '');
  if (!m) return false;
  const pc = parseClock('', m[1]);
  if (!pc) return false;
  const idx = completingChildIndex(parent, pc.total);
  return idx >= 0 && parent.children[idx] === child;
}

// ── depth scope: the shared "how deep" vocabulary (UXP-159) ───────────────────
// One closed set of scope tokens, honored by every child-scoped rollup (property
// aggregation, progress cookies, words()). A token is EITHER a keyword — self /
// children / subtree — OR a positive integer depth (1 = direct children, 2 = plus
// grandchildren, …). resolveScopeDepth maps any token to a max-depth integer;
// collectScoped gathers the descendants within that depth. This generalizes the
// original words(subtree|self|children) keyword set: `children` === depth 1,
// `subtree` === unbounded depth, and a number picks an exact depth in between.
//   self → 0 (node only; no descendants) · children → 1 · subtree → Infinity · N → N
// An unrecognized token → null, so the caller leaves the expr literal and evalMath /
// the cookie renderer surfaces the error (P4: never a silent miscount). Pure.
function resolveScopeDepth(token) {
  const t = String(token == null ? '' : token).trim().toLowerCase();
  if (t === 'self') return 0;
  if (t === 'children') return 1;
  if (t === 'subtree') return Infinity;
  if (/^\d+$/.test(t)) { const n = parseInt(t, 10); return n >= 1 ? n : null; }  // 0 would mean self; write `self`
  return null;
}
// Gather descendants of `node` down to `depth` levels (depth 1 = direct children,
// Infinity = whole subtree). Never includes `node` itself — a rollup over prose/props
// is over DESCENDANTS; self-inclusion (the `self`/`subtree`-includes-self nuance) is
// each caller's business (words() adds own text explicitly). Pure; depth 0 → []. */
function collectScoped(node, depth) {
  const out = [];
  const walk = (n, d) => {
    if (d <= 0) return;
    for (const c of (n.children || [])) { out.push(c); walk(c, d - 1); }
  };
  walk(node, depth);
  return out;
}

// ── subtree aggregation: sum / avg / count over a child PROPERTY ──────────────
// A math pill may aggregate a named property over the point's DIRECT children —
// {= sum(cost)}, {= avg(score)}, {= count(cost)} — so computation finally sees the
// tree (the org column-view / spreadsheet-rollup gesture). The argument is a
// property KEY (a bare identifier), not a value, so it is substituted to a number
// BEFORE evalMath runs (the #+TBLFM: translation model — keeps evalMath number-only
// and needs no parser change). Only direct children whose property value is a PLAIN
// number count; a date / expression value is skipped, never silently mis-summed.
// Render-time + no sidecar: the {= …} recipe stays in node.text and recomputes live
// as children change (any edit → full render), exactly like the [/] progress cookie.
// Pure: explicit node. (min/max over children ARE supported — the single-arg overload
// is additive since evalMath's numeric min/max need ≥2 args; see aggregateChildren.)
// A property VALUE may be a self-contained arithmetic formula ("60 * 3.50"), which computes to a
// number so it TOTALS like any other property (#1317): a line you'd naturally write as
// {= qty * price} can instead be a property that both
// shows its result AND rolls up. Only a self-contained expression (an operator/paren, and no undeclared
// name) evaluates; a plain number, a date, or plain text is untouched. Returns the number or null.
// `vars` lets a formula read the row's OWN other properties (gal * ppg); see rowPropVars (#1656).
function propExprValue(raw, vars = {}) {
  const s = String(raw == null ? '' : raw).trim();
  const hasOperator = /[+*/^%()]/.test(s);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return null;       // an ISO date is not arithmetic (its dashes are not minus)
  // A dash can also be part of a date, a unary sign or an exponent. Let the math parser
  // distinguish binary subtraction when there is no other operator or parenthesis.
  if (!hasOperator && (!/[-−]/.test(s) || parseDueDate(s) !== null)) return null;
  const v = evalMath(s, vars, { requireSubtraction: !hasOperator });
  return (v !== null && Number.isFinite(v)) ? v : null;
}
// #1699: the value a property SHOWS as computed: propExprValue, except under a reserved key whose
// value is a date, alias list or repeat phrase (`when: 10/12/2024` is a date, not 10 / 12 / 2024).
// One home for the exemption, so the chip and the CSV export cannot disagree. Pure.
function propFormulaValue(key, raw, vars = {}) {
  const k = String(key || '').trim().toLowerCase();
  if (DATE_KEYS.has(k) || k === 'when' || k === 'date' || k === ALIAS_KEY || k === REPEAT_KEY) return null;
  return propExprValue(raw, vars);
}
// #1666: an h:mm or h:mm:ss duration as decimal HOURS, the unit of its leading field, so a log's
// 8:45 is 8.75 and compares to an 11-hour limit directly. Minutes and seconds are two digits 00-59
// (ISO 8601, HTML time strings); hours may pass 24, as a spreadsheet's [h]:mm does. A VALUE reader
// only: evalMath never sees `1:15`, because its whitespace-free `c?1:30` is a ternary
// (guidance/duration-proposal.md). Pure; null when the text is not a duration.
function parseDuration(raw) {
  const m = /^(-?)(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  const h = Number(m[2]) + Number(m[3]) / 60 + Number(m[4] || 0) / 3600;
  return m[1] ? -h : h;
}
// #1733: THE answer to "is this text a number, and which number", for every value reader (base cells
// for Calculate and Sort, properties, search key:>N, import, the CSV guard), so they agree by
// construction. It only unifies shapes the app already accepted somewhere: a plain decimal (Number()'s
// grammar, minus hex/binary/octal and Infinity), strict thousands grouping (1,000; never 1,2 or the
// European 1.000,5), a leading $ EUR GBP or YEN sign, a trailing % read as its number (45% is 45, as
// import always read it), and an h:mm duration as hours (parseDuration). Dates are not numbers here;
// a reader that wants a date's epoch-day asks parseDueDate after this. Pure; null when not a number.
function readNumber(raw) {
  const s = String(raw ?? '').trim();
  const d = parseDuration(s);
  if (d !== null) return d;
  const m = /^([-+]?)[$€£¥]?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*%?$/i.exec(s);
  if (!m) return null;
  const n = Number(m[1] + m[2].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;   // a 400-digit string overflows to Infinity, which is not a reading
}
// The display half: decimal hours as h:mm, with :ss only when the value has seconds once rounded to
// the second (so 1:15 + 0:50 reads 2:05, never 2:04:59). Hours unpadded, as Intl.DurationFormat's
// digital style. Pure.
function formatDuration(h) {
  const t = Math.round(Math.abs(h) * 3600), ss = t % 60, p2 = x => String(x).padStart(2, '0');
  return (h < 0 && t ? '-' : '') + Math.floor(t / 3600) + ':' + p2(Math.floor(t / 60) % 60) + (ss ? ':' + p2(ss) : '');
}
// #1666: the format a rollup pill SHOWS. A bare sum/avg/min/max over a column whose every value is
// written h:mm shows as h:mm, as a spreadsheet's SUM over time cells inherits their format; count is
// a tally, not a duration. A pill's own format always wins, including an explicit { time: false }
// (the box unticked). Pure; returns the fmt to display with.
function rollupFmt(node, expr, fmt) {
  if (fmt || !node) return fmt;
  const m = /^\s*(?:sum|avg|min|max)\s*\(\s*([A-Za-z_]\w*)\s*(?:,\s*(subtree|\d+))?\s*\)\s*$/i.exec(String(expr || ''));
  if (!m) return fmt;
  const k = m[1].toLowerCase(), depth = m[2] === 'subtree' ? Infinity : m[2] ? Number(m[2]) : 1;
  const vals = collectScoped(node, depth).map(c => (c.props || []).find(p => (p.key || '').trim().toLowerCase() === k))
    .filter(p => p && String(p.val ?? '').trim() !== '');
  return vals.length && vals.every(p => parseDuration(p.val) !== null) ? { time: true } : fmt;
}
// A non-formula property value as a number: readNumber's reading (#1733), else a date-shaped value
// as its epoch-day, so a date column aggregates (strict). Number first, so "5" stays 5. null otherwise.
function propScalar(raw0) {
  return readNumber(raw0) ?? parseDueDate(String(raw0 ?? '').trim());
}
// The row's own properties as formula variables (#1656), so `cost: gal * ppg`
// computes from the same row's gal and ppg. Plain values first, then formulas in passes, so a chain
// (total: cost + tip) resolves in any order and a cycle (a: b + 1, b: a + 1) stays unreadable. Pure.
function rowPropVars(node) {
  const vars = Object.create(null);
  let todo = [];
  for (const p of (node?.props || [])) {
    const k = (p.key || '').trim().toLowerCase();
    if (!/^[a-z_]\w*$/.test(k) || k in vars) continue;
    const raw0 = String(p.val ?? '').trim(), n = propScalar(raw0);
    if (n !== null) vars[k] = n; else todo.push([k, raw0]);
  }
  for (let grew = true; grew && todo.length;) {
    grew = false;
    todo = todo.filter(([k, raw0]) => {
      const v = propExprValue(raw0, vars);
      if (v === null) return true;
      vars[k] = v; grew = true; return false;
    });
  }
  return vars;
}
function childPropNumber(child, prop) {
  const p = (child?.props || []).find(x => (x.key || '').trim().toLowerCase() === String(prop).trim().toLowerCase());
  if (!p) return null;
  const raw0 = String(p.val).trim();
  const n = propScalar(raw0);
  if (n !== null || !raw0) return n;
  return propExprValue(raw0, rowPropVars(child));   // #1317/#1656: else a formula value ("60 * 3.50", "gal * ppg") computes
}
// #809: does an aggregated property in `expr` skip a child's NON-EMPTY, non-numeric value?
// A check must ERROR over a skipped value ("12o", stray text), never silently pass a sum
// computed around the hole — the exact silent-wrong-success P4 exists to prevent. Bare
// idents only (dotted base.col totals aggregate a base, not children — different animal);
// date-shaped values parse to epoch-days, so they never flag. Pure; Node-testable.
function aggHasSkippedValues(node, expr) {
  let bad = false;
  // The scope argument is READ, not ignored (#1503): a non-numeric value three levels down under
  // `sum(cost, subtree)` must flag. Same regex and same collectScoped walk as auditAgg, so the two
  // agree about what a rollup counts.
  foldAggCase(expr).replace(/\b(?:sum|avg|count|min|max)\s*\(\s*([A-Za-z_]\w*)\s*(?:,\s*(subtree|\d+))?\s*\)/g, (m, prop, scope) => {
    const depth = scope === 'subtree' ? Infinity : scope ? Number(scope) : 1;
    for (const ch of collectScoped(node, depth)) {
      const p = (ch.props || []).find(x => (x.key || '').trim().toLowerCase() === prop.toLowerCase());
      if (p && String(p.val).trim() !== '' && childPropNumber(ch, prop) === null) bad = true;
    }
    return m;
  });
  return bad;
}

// #1863: the rollup words (reducer names and scope keywords) lowercased, outside "quoted queries".
// Rollups are substituted BEFORE evalMath, by lowercase regexes, so SUM(cost) stayed literal and failed
// as an out-of-scope name while MAX(1,2) worked: evalMath reads every name case-blind. Every reader of
// the rollup shapes folds first. Only these words change, so a preview still echoes "Total" as typed.
function foldAggCase(expr) {
  return String(expr ?? '').replace(/("[^"]*")|\b(?:sum|avg|count|min|max|here|words|self|children|subtree|document|doc|folder|notes)\b/gi,
    (m, q) => q || m.toLowerCase());
}

// The "explain this number" audit behind a child-rollup pill (#1284).
// Given a point and a math expression, if the expression is a bare sum|avg|count|min|max(prop[, scope])
// child rollup, return every row that CONTRIBUTES (title + value) AND every row silently LEFT OUT (a
// point in scope with no numeric value for that property, the silent wrong total: a row
// with no `cost`, or a `cost` that is not a number). null when the expression is not a simple rollup
// (a plain arithmetic pill has nothing to audit). Pure; mirrors aggregateChildren's own scope/read.
// The cheap shape test behind auditAgg (#1321): is there a child-prop rollup here whose total is worth an
// Explain breakdown? Gates the pill's visible Explain affordance (a magnifier beside the edit pencil)
// without walking the subtree every render; the full auditAgg still runs when the breakdown is opened.
// Same shape auditAgg matches, so the visible door and the action-menu row appear in lockstep.
function isAuditableAgg(expr) {
  return /\b(?:sum|avg|count|min|max)\s*\(\s*[A-Za-z_]\w*\s*(?:,\s*(?:subtree|\d+))?\s*\)/.test(foldAggCase(expr));
}
function auditAgg(node, expr) {
  const m = /\b(sum|avg|count|min|max)\s*\(\s*([A-Za-z_]\w*)\s*(?:,\s*(subtree|\d+))?\s*\)/.exec(foldAggCase(expr));
  if (!m || !node) return null;
  const fn = m[1].toLowerCase(), prop = m[2];
  const depth = m[3] === 'subtree' ? Infinity : m[3] ? Number(m[3]) : 1;
  const contributors = [], missing = [];
  const scoped = collectScoped(node, depth);
  const inScope = new Set(scoped);
  for (const c of scoped) {
    const v = childPropNumber(c, prop);
    const title = auditTitle(c.text);
    if (v !== null) contributors.push({ title, value: v });
    else {
      const has = (c.props || []).some(p => (p.key || '').trim().toLowerCase() === prop.toLowerCase());
      // "no cost" is true and misleading when the point CONTAINS priced descendants the
      // scope excludes (#1284): sum(cost) = 1,500 over a 1,200 + 300 kitchen with a 900 oven one level
      // deeper would read as an unpriced row rather than a total missing 900.
      const hidden = hiddenBelowScope(c, prop, inScope);
      missing.push({ title, reason: has ? 'not a number' : 'no ' + prop, hidden });
    }
  }
  return { fn, prop, depth, contributors, missing, hiddenTotal: missing.reduce((t, x) => t + (x.hidden ? x.hidden.sum : 0), 0),
           result: reduceAgg(fn, contributors.map(x => x.value)) };
}
// #1284: the value a scope-excluded point is HIDING, as { count, sum } or null. Walks the point's
// whole subtree and counts only descendants the rollup did NOT already see, so a row that is itself
// a contributor is never double-reported. Pure; no DOM (the caller supplies the in-scope set).
function hiddenBelowScope(node, prop, inScope) {
  let count = 0, sum = 0;
  const walk = n => {
    for (const c of (n.children || [])) {
      if (!inScope || !inScope.has(c)) {
        const v = childPropNumber(c, prop);
        if (v !== null) { count++; sum += v; }
      }
      walk(c);
    }
  };
  walk(node);
  return count ? { count, sum } : null;
}

// #1284: how a hidden-value row reads. Named separately so the copy is pinnable and says the AMOUNT,
// which is the whole point: "no cost" sends a reader looking for an unpriced row, "900 below" tells
// them the total is wrong and by how much. Pure.
function auditHiddenNote(hidden) {
  if (!hidden || !hidden.count) return '';
  return `${groupThousands(String(hidden.sum))} in ${hidden.count} point${hidden.count === 1 ? '' : 's'} below`;
}

// A point's plain title for the audit rows: drop pill tokens ([[type:key]]) and any {…} bodies, then a
// leading markdown marker (heading / checkbox / bullet / quote). Pure; parity with rollLabel's cleanup.
function auditTitle(text) {
  let t = String(text == null ? '' : text).replace(/\[\[[^\]]*\]\]/g, '').replace(/\{[^{}]*\}/g, '');
  t = t.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+\[[ xX]\]\s+/, '').replace(/^[-*>]\s+/, '');
  return t.replace(/\s+/g, ' ').trim() || '(untitled)';
}

// ── meter pills: {meter: value/max} → a segmented bar of a numeric property ──────
// LegendKeeper's Meter Block, for HP / spell slots / stress. A COMPUTED display (like the
// [/] cookie): it reads the render node's properties live, holds no state, is not clickable,
// and renders as a unicode-block bar string — export-safe, DOM-free, pure. The token stays
// verbatim in node.text (no sidecar) and recomputes every render against cookieNode. #648
const METER_FILL = '█', METER_EMPTY = '░', METER_CELLS = 10, METER_POOL_CAP = 10;
// The icon-pool styles: a style word after the ratio draws one FA glyph per unit (filled vs
// dimmed) instead of a bar. `dots`/`boxes` reuse the outline-capable circle/square; the
// thematic words use the solid glyph dimmed for empty (FA Free has no outline for skull etc).
// Capped at METER_POOL_CAP units — a bigger max falls back to the bar so the pool never blows
// out the line (a hp/500 hearts renders the bar, not 500 hearts). #648
const METER_POOL_STYLES = {
  dots: 'fa-circle', boxes: 'fa-square', hearts: 'fa-heart', skulls: 'fa-skull',
  stars: 'fa-star', shields: 'fa-shield', droplets: 'fa-droplet',
};
// Parse a {meter: …} body → {value, max, style} or null. style is 'bar' (default) or a pool
// style keyword. Forms: "hp/hpmax", "hp/20", "8/12", "hp" (→ /100), optionally "hp/5 hearts".
function parseMeter(body) {
  const m = /^meter\s*:\s*(.+)$/is.exec(String(body || '').trim());
  if (!m) return null;
  let spec = m[1].trim(), style = 'bar';
  // an optional trailing style word (space-separated): "hp/5 hearts"
  const sw = /\s+([A-Za-z]+)$/.exec(spec);
  if (sw && Object.prototype.hasOwnProperty.call(METER_POOL_STYLES, sw[1].toLowerCase())) {
    style = sw[1].toLowerCase();
    spec = spec.slice(0, sw.index).trim();
  }
  const ref = (t) => {
    t = t.trim();
    if (t === '') return null;
    if (/^-?\d+(\.\d+)?$/.test(t)) return { kind: 'lit', v: Number(t) };
    if (/^[A-Za-z][\w-]*$/.test(t)) return { kind: 'prop', v: t };
    const vm = t.match(/^\{([A-Za-z][\w.]*)\}$/);
    if (vm) return { kind: 'var', v: vm[1] };
    // #H: a math expression (a function-call shape) is a live value — a writing goal
    // {meter: words(subtree)/1000}, a burn-down {meter: count(is:todo -is:done)/count(…)}, etc.
    // Resolved via evalMath + the aggregate engine in resolveMeter (reuse, no new syntax). The
    // function-call gate keeps hp/{goal}/1000 in their own kinds and leaves prose (no parens) null.
    if (/[A-Za-z_]\w*\s*\(/.test(t)) return { kind: 'expr', v: t };
    return null;
  };
  const slash = spec.indexOf('/');
  if (slash < 0) { const v = ref(spec); return v ? { value: v, max: { kind: 'lit', v: 100 }, style } : null; }
  const value = ref(spec.slice(0, slash)), max = ref(spec.slice(slash + 1));
  return value && max ? { value, max, style } : null;
}
// A pool's fill counts, or null if it should NOT be a pool (max over the cap, or a non-integer/
// non-positive max) — the caller then draws the bar. Pure. The cap is the UI-safety guard: a
// pool never renders more than METER_POOL_CAP icons.
function meterPool(value, max, cap = METER_POOL_CAP) {
  if (!Number.isInteger(max) || max < 1 || max > cap) return null;   // → bar fallback
  const filled = Math.max(0, Math.min(max, Math.round(value)));
  return { filled, empty: max - filled };
}
// Resolve a parsed meter's refs against a node (props read via childPropNumber). Returns
// {value, max} numbers, or null if either side can't resolve to a finite number or max<=0.
function resolveMeter(node, parsed, vars = null) {
  if (!parsed) return null;
  const vmap = () => (vars ??= collectVars());   // optional param so this is Node-testable (like collectVars)
  // collectVars is a flat name → RESOLVED VALUE map (a number for a formula, pick or dice var,
  // a string for a text pick) — NOT a map of records. Reading `.value` / `.rolled` off a number yields
  // undefined (#1451). A text value still yields NaN, which is
  // the correct refusal rather than a wrong bar.
  const varNum = (name) => { const v = vmap()[name]; return v == null ? NaN : Number(v); };
  const val = (r) => {
    if (r.kind === 'lit') return r.v;
    // A bare name is a PROPERTY first — that is what {meter: hp/hpmax} means on a point carrying hp —
    // but it falls back to a VARIABLE of the same name. `{hp := 4}` then `{meter: hp/100}` is what
    // a reader of the guide actually writes (#1451). Property still
    // wins, so a point carrying its own hp is unaffected.
    if (r.kind === 'prop') { const p = childPropNumber(node, r.v); return Number.isFinite(p) ? p : varNum(r.v); }
    if (r.kind === 'var') return varNum(r.v);
    if (r.kind === 'expr') {
      // A live math expression against THIS point's scope: the same aggregate path a {= words(subtree)}
      // pill uses. Guarded so a bad expr or a bare preview node degrades to NaN (→ the {meter?} marker),
      // never a throw.
      try {
        const vrs = vmap();
        const n = evalMath(expandAggExpr(r.v, node, vrs), resolveNodeScope(node, ancestorsOf(node), vrs));
        return n == null ? NaN : n;
      } catch (_) { return NaN; }
    }
    return null;
  };
  const value = val(parsed.value), max = val(parsed.max);
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return null;
  return { value, max };
}
// The bar string: `cells` glyphs, filled = round(value/max * cells) clamped to [0,cells]
// (a value over max clamps to full, a negative to empty). Pure.
function meterBar(value, max, cells = METER_CELLS) {
  if (!(max > 0)) return METER_EMPTY.repeat(cells);
  const filled = Math.max(0, Math.min(cells, Math.round(value / max * cells)));
  return METER_FILL.repeat(filled) + METER_EMPTY.repeat(cells - filled);
}
// The display / export string: bar + the exact count, e.g. "██████░░░░ 8/12". Same string
// in the pill and in flattenArtifacts. Numbers formatted through the math formatter so a
// 8.5/12 reads cleanly and a whole number stays whole.
function formatMeter(value, max) {
  return meterBar(value, max) + ' ' + formatMathResult(value) + '/' + formatMathResult(max);
}
// ── action pills: {HP -= damage} → click-to-apply a mutation to a named stat ──
// The generative/compute engines READ; an action pill WRITES. Unlike a declaration
// ({name := expr}, re-rolled on click) an action MUTATES an existing stat: click
// evaluates the right side against the live scope and writes `target OP rhs` back to
// the stat (a numeric property on this point / an ancestor, else a declared variable).
// A text-recipe pill like {meter: …} — the {…} stays literal in node.text, rendered
// and run live; nothing is frozen. Pure parse; null = not an action body.
//   {HP -= damage} · {gold += 50} · {ammo -= 1} · {HP = HPmax}
const ACTION_RE = /^([A-Za-z_][\w-]*)\s*(\+=|-=|\*=|\/=|=)\s*(\S[\s\S]*)$/;
// One sentence per operator, because they are not one operation (#1573). A single additive
// template reads `{hp *= 2}` as
// "change hp by * 2" and `{hp /= 2}` "change hp by / 2": the word "by" says addition while the sign
// says multiply, and that sentence is the accessible name AND the hover tooltip, in every verbosity
// tier.
// Keyed off ACTION_RE's own operator list; a test ratchets the two together so a sixth operator
// cannot ship reading as arithmetic it does not do.
const ACTION_PHRASE = {
  '=':  (t, v) => `set ${t} to ${v}`,
  '+=': (t, v) => `add ${v} to ${t}`,
  '-=': (t, v) => `subtract ${v} from ${t}`,
  '*=': (t, v) => `multiply ${t} by ${v}`,
  '/=': (t, v) => `divide ${t} by ${v}`,
};
function actionPillDesc(op, target, rhs) {
  const phrase = ACTION_PHRASE[op];
  return phrase ? phrase(target, rhs) : `change ${target} by ${op} ${rhs}`;
}
function parseActionPill(body) {
  const m = ACTION_RE.exec(String(body == null ? '' : body).trim());
  if (!m) return null;
  const [, target, op, rhs] = m;
  // a bare `=` that is really the head of `==` is a comparison, never an assignment.
  if (op === '=' && rhs[0] === '=') return null;
  const r = rhs.trim();
  if (!r) return null;
  // #1359: a TOP-LEVEL `:` in the amount is a conditional's
  // answers, not an amount. `{danger = 5: yes | no}` is a mistyped test (`==` meant), and reading it
  // as an action would produce a live, clickable pill promising "Click to apply: set danger to 5: yes |
  // no" — a typo that MUTATES a variable, which is the worst outcome available to a misread body.
  // Brace-depth-aware, so an amount that legitimately embeds a colon inside a brace is untouched:
  // `{hp -= {roll: #trap}}` still parses. Refusing here covers all three parseActionPill callers.
  if (splitTopLevel(r, ':').length > 1) return null;
  // the amount may embed balanced {…} (a roll, a pick, a query) that resolves at click, like the
  // rest of the engine composes. Reject only an UNBALANCED brace (a stray { or }), so a half-typed
  // amount never renders a live button. // ponytail: depth counter, not a full parser.
  let depth = 0;
  for (const ch of r) { if (ch === '{') depth++; else if (ch === '}' && --depth < 0) return null; }
  if (depth !== 0) return null;
  return { target, op, rhs: r };
}
// The right side of an action, as a number, rolling the GENERATIVE engine when it's there so
// {HP -= 1d6} rolls fresh on every click (engine-1 feeding engine-2, the contest/pick model). A
// dice expression (parseDice, incl. modifiers and variable terms like 1d6+str) or a top-level
// alternation ({gold += 2|4|6}) rolls through rollPickSource; anything else is plain arithmetic
// over props/vars via evalMath + the aggregate pre-pass. Returns a finite number or null.
function actionRhsValue(rhs, node, scope) {
  let expr = rhs;
  // resolve any embedded {…} first (a roll, a pick, a query, a {var} ref) → a brace-free expression,
  // the way {meter: {done}/{goal}} and template glue compose. Rolls happen here, once per click.
  if (expr.includes('{')) expr = expandTemplate(expr, { rules: collectRules(), vars: scope, depth: 0, stack: [] });
  if (parseDice(expr, scope) || splitTopLevel(expr, '|').length > 1) {
    const rolled = Number(rollPickSource(expr, collectRules(), scope));   // one fresh roll of the source
    return Number.isFinite(rolled) ? rolled : null;
  }
  let v = evalMath(expandAggExpr(expr, node, scope), scope);
  // #1862: dice inside arithmetic ({hp -= 2d6*2}) rolls as {= 2d6*2} does, in evalMathLikePill's order
  if (v === null && mathHasDice(expr)) v = evalMath(expandAggExpr(freezeDiceInExpr(expr), node, scope), scope);
  return (v === null || !Number.isFinite(v)) ? null : v;
}
// The value an action pill writes: `current OP rhs`, with the right side resolved through
// actionRhsValue (so a dice/pick rhs rolls). Returns a finite number, or null on an
// unresolvable/invalid input (missing stat, non-numeric, divide-by-zero) so the caller flashes
// WHY (P4). Reuses the exact roll + evalMath + aggregate machinery every other pill uses.
function actionNewValue(act, node, scope) {
  if (!act) return null;
  const rhsVal = actionRhsValue(act.rhs, node, scope);
  if (rhsVal === null || !Number.isFinite(rhsVal)) return null;
  if (act.op === '=') return rhsVal;
  // the stat's current value, read from scope BY KEY: evalMath('hit-points') is a subtraction (#1862)
  const k = act.target.toLowerCase();
  const cur = typeof scope?.[k] === 'number' ? scope[k] : evalMath(act.target, scope);
  if (cur === null || !Number.isFinite(cur)) return null;
  if (act.op === '+=') return cur + rhsVal;
  if (act.op === '-=') return cur - rhsVal;
  if (act.op === '*=') return cur * rhsVal;
  if (act.op === '/=') return rhsVal === 0 ? null : cur / rhsVal;
  return null;
}
// A mutated stat should read cleanly: a whole result stays whole (14, not 14.0000000),
// a fraction collapses float dust (0.3, not 0.30000000000000004). Reused for a property write
// and a variable-expr rewrite alike. Pure.
function formatStatValue(n) {
  return formatCellValue(Number(n));   // #1861: 15 s.f., so gold 12345678901 + 1 is not cut to 12345678900
}
// #1789: a stat property's new value in the shape its old one was typed, the shapes readNumber reads
// (#1733): h:mm stays h:mm, a currency sign, thousands grouping and a trailing % carry over. Pure.
function formatStatLike(raw, n) {
  const s = String(raw ?? '').trim();
  if (parseDuration(s) !== null) return formatDuration(n);
  const v = formatStatValue(n), neg = v.startsWith('-'), cur = (/^[-+]?([$€£¥])/.exec(s) || [])[1] || '';
  const abs = /\d,\d{3}/.test(s) ? (neg ? v.slice(1) : v).replace(/^\d+/, d => d.replace(/\B(?=(\d{3})+$)/g, ',')) : (neg ? v.slice(1) : v);
  return (neg ? '-' : '') + cur + abs + (/%$/.test(s) ? '%' : '');
}
// ── depth nudges (#519): point-of-relevance discovery ────────────────────────
// The pure PREDICATE half — decides IF a nudge is warranted, given plain data. The
// firing side (verbosity gate, once-only persistence, flashHint) lives in fireNudge.
// Kept pure so the "is this actually applicable?" logic is testable without the DOM,
// and so a nudge never fires on a case where the feature it suggests would be useless.

// A numeric property is worth a sum() nudge only when it can actually roll up — i.e.
// another point under the SAME parent carries the same key with a number. A lone
// numeric prop has nothing to total, so we stay silent. Returns the key to suggest,
// or null. Pure: takes the edited node, its siblings, and the key just added.
// #1498: does this point already roll up `key`? Checks the authored text AND the folded math
// records, because the same pill reads `{= sum(cost)}` before promotion and `[[math:key]]` after,
// and the nudge fires from a path where either is possible. Any reducer counts, not just sum: the
// tip is FALSE on a point already showing sum(k), and merely wasted on one showing avg(k) — and it
// fires once ever per profile, so spending it on someone who is already doing the thing is the
// whole cost. Pure.
function hasRollupFor(node, key) {
  const k = String(key || '').trim().toLowerCase();
  if (!k || !node) return false;
  const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('\\b(?:sum|avg|min|max|count)\\s*\\(\\s*' + esc + '\\s*[,)]', 'i');
  if (re.test(String(node.text || ''))) return true;
  return (node.math || []).some(m => re.test(String(m.expr || '')));
}

function nudgeSumKey(node, siblings, key, parent) {
  const k = String(key || '').trim().toLowerCase();
  if (!k || DATE_KEYS.has(k) || k === CHECK_KEY || k === REPEAT_KEY || k === ALIAS_KEY) return null;   // reserved keys aren't user rollups
  const num = (n) => { const p = (n?.props || []).find(x => (x.key || '').trim().toLowerCase() === k); if (!p) return null; return readNumber(p.val); };   // #1666: a duration column earns the tip too
  if (num(node) == null) return null;                                  // the edited point's value isn't numeric
  // is there ANOTHER point with the same numeric key nearby (a sibling, or a child of the node)?
  const others = (siblings || []).filter(s => s !== node);
  // #1498: and don't teach it to someone already doing it. The tip names the point it wants the
  // rollup ON -- the PARENT when siblings share the key, the NODE when its own children carry it --
  // so that is the point to check.
  if (others.some(s => num(s) != null)) return hasRollupFor(parent, k) ? null : k;   // siblings share it → parent can sum(k)
  if ((node.children || []).some(c => num(c) != null)) return hasRollupFor(node, k) ? null : k;  // children carry it → node can sum(k)
  return null;
}

// A tag is worth a {roll: #tag} nudge once its roster is big enough to be a real
// random-draw pool (the solo-RPG moat, #517). Returns the tag name to suggest, or
// null. Pure: takes the collectTags() [{name,count}] list + a threshold.
function nudgeRollTag(tagList, threshold = 3) {
  const top = (tagList || []).find(t => t.count >= threshold);
  return top ? top.name : null;
}

// The reducer's identity semantics, shared by the child-prop rollups AND the query
// reducers (SR-8 / #877) so both agree on the empty-set answer: count = length; min/max
// return their IDENTITY element on an empty set (+∞ / −∞), not 0 — so a constraint like
// `min(start) >= kickoff` with no qualifying value is vacuously TRUE instead of spuriously
// failing on a 0 sentinel (formatMathResult already renders ±∞); sum/avg of nothing → 0.
// Pure; `vals` are the already-numeric, already-filtered values. (count over a query is a
// cardinality of MATCHES, computed by the caller — it never reaches here.)
function reduceAgg(fn, vals) {
  if (fn === 'count') return vals.length;
  if (fn === 'min') return vals.length ? Math.min(...vals) : Infinity;
  if (fn === 'max') return vals.length ? Math.max(...vals) : -Infinity;
  if (!vals.length) return 0;
  if (fn === 'sum') return snappedSum(vals);   // #1694
  if (fn === 'avg') return snappedSum(vals) / vals.length;
  return 0;
}
function aggregateChildren(node, fn, prop, depth = 1) {
  // `depth` selects how deep the rollup reaches (UXP-159): 1 = direct children (the default),
  // 2 = plus grandchildren, Infinity = the whole subtree. The nodes are gathered by the
  // shared collectScoped so every rollup shares one "how deep" definition.
  const vals = [];
  for (const c of collectScoped(node || {}, depth)) {
    const v = childPropNumber(c, prop);
    if (v !== null) vals.push(v);
  }
  return reduceAgg(fn, vals);
}
// Substitute every sum|avg|count|min|max(propName) in a math expression with its
// computed value over `node`'s direct children. A SINGLE bare-identifier argument is
// required (a property name shaped like an identifier). sum/avg/count are not evalMath
// names, so no clash; min/max ARE evalMath's numeric variadics, but those require ≥2
// args — single-arg `min(ident)` is already an error there, so this overload is purely
// additive (a comma'd `min(a, b)` keeps the numeric path; the regex needs one ident,
// no comma). The spreadsheet MIN(col) vs MIN(a,b) split. Pure; a null node aggregates
// over an empty child set, which is how node-less validation stays valid.
// Column totals over a NAMED variable base: aggregate the numeric values of every key
// matching base.<row>.col in the resolved vars map ({= sum(Monsters.HP)} adds the HP cell
// of every row, dice-cell rolls included since they resolve as numbers). Returns null when
// NO key matches (the base/column doesn't exist — the caller leaves the call literal so
// evalMath surfaces a visible #ERR, P4); a matched-but-non-numeric column aggregates its
// numerics (sum 0 / count 0 / min-max identity, parallel to the child rollups). Pure.
const _aggColReCache = new Map();   // 'base.col' -> compiled matcher; bounded by distinct totals in the doc
function aggregateVarBaseColumn(fn, base, col, vars) {
  // base/col are \w-only idents, regex-safe; a column-total pill re-runs this every
  // render pass, so the compiled matcher is cached per base.col instead of rebuilt.
  const reKey = base + '.' + col;
  let re = _aggColReCache.get(reKey);
  if (!re) { re = new RegExp('^' + base + '\\.[a-z0-9_]+\\.' + col + '$'); _aggColReCache.set(reKey, re); }
  const vals = [];
  let matched = false;
  for (const k of Object.keys(vars || {})) {
    if (!re.test(k)) continue;
    matched = true;
    const v = vars[k];
    if (typeof v === 'number' && isFinite(v)) vals.push(v);
  }
  if (!matched) return null;
  // the shared identity semantics; an unknown reducer stays null (literal → #ERR), not reduceAgg's 0
  return ['count', 'sum', 'avg', 'min', 'max'].includes(fn) ? reduceAgg(fn, vals) : null;
}
