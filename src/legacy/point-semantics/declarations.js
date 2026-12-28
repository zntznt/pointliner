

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
