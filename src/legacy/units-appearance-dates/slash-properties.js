
// parseDateSlash(query) — pure, Node-testable. The keyboard bridge for scheduling
// without the dialog: a slash query like "due:tomorrow" or "start:2026-07-01" →
// { key, raw } where key is 'due'|'start' and raw is the date string to validate
// with parseDueDate. Returns null when the query isn't a date verb with a value,
// so a bare "/due" still falls through to the Schedule dialog. Case-insensitive on
// the key; the value keeps its case (parseDueDate lowercases internally).
function parseDateSlash(query) {
  const m = String(query || '').match(/^(due|start):(.+)$/i);
  if (!m) return null;
  const raw = m[2].trim();
  if (!raw) return null;
  return { key: m[1].toLowerCase(), raw };
}

// parsePropArg(rest) — pure. The payload half of a /prop one-shot: "key=value" or "key:value" →
// { key, val }, or null when there is no separator or no key (a bare /prop falls through to writing
// the fill-in-the-blank stub). #1119: split out of parsePropSlash so the slash arm can feed it
// `rawArg`, which preserves the case the user typed. parseSlashQuery's `query` is LOWERCASED because
// it doubles as the strip-length token (pinned: query.length === raw.length), so reading a VALUE out
// of it would mangle it (/prop:owner=Priya would store `priya`). Node-testable.
function parsePropArg(rest) {
  const kv = String(rest || '').match(/^([^=:]+)[=:](.*)$/);   // key = value | key : value
  if (!kv) return null;
  const key = kv[1].trim(), val = kv[2].trim();
  if (!key) return null;
  return { key, val };
}
// parsePropSlash(query) — pure. The /prop:key=value (or key:value) one-shot inline bridge. The slash
// query arrives as "prop:REST"; REST is "key=value" or "key:value". Returns { key, val } or null when
// there's no value. Kept as the prefix-stripping wrapper over parsePropArg so its contract (and its
// pins) are unchanged; the live slash arm now calls parsePropArg directly with `rawArg`. Node-testable.
// test hook: only tests/test.mjs calls it; the app calls parsePropArg.
function parsePropSlash(query) {
  const m = String(query || '').match(/^prop:(.+)$/i);
  return m ? parsePropArg(m[1]) : null;
}
// propWriteRoute(key, val) — pure. #1121: which WRITER a /prop:key=value payload belongs to.
//   'baddate' — a due/start key whose value no calendar can read. Refuse and say why.
//   'date'    — route through setDateProp, the validated writer.
//   'prop'    — the ordinary generic bag, setProp.
// Why this exists: `/prop:` is the typed twin of the generic Properties editor, and that dialog's
// posture is KEY ALLOWED, VALUE VALIDATED (it deliberately lets a typed reserved key override the
// preserved one, then rejects an unreadable date with dateFormsHint before saving). Skipping the
// validation would let `/prop:due=friday` write a string nothing can
// parse: the point keeps a due chip and silently vanishes from the agenda, the week grid and every
// date view. Routing also keeps #808/UXP-202: setDateProp RESOLVES a relative date at commit,
// so `/prop:due=tomorrow` stores an absolute date instead of a literal that re-anchors daily.
// An EMPTY value is 'date', not 'baddate': that is the documented clear, not a malformed date.
// REPEAT_KEY rides setDateProp with a phrase value ("every Monday"), so it is not date-validated —
// matching the dialog, whose validation is DATE_KEYS-only.
// `check` and `aliases` deliberately stay 'prop' (scope call, #1121): an invalid check already
// renders a visible error chip, so it is self-signalling; a bad date is the one that disappears.
function propWriteRoute(key, val) {
  const lk = String(key || '').trim().toLowerCase();
  if (DATE_KEYS.has(lk)) return (val && parseDueDate(val) === null) ? 'baddate' : 'date';
  if (lk === REPEAT_KEY) return 'date';
  return 'prop';
}

// parsePropLines(text) — pure. #948: a multi-line block of `key: value` (or `key = value`) lines,
// one per line, → [{ key, val }]. The batch-entry bridge so a stat block or a line-item set drops
// in at once (paste into the Properties dialog) instead of one Add-property trip each. A line with
// no separator or an empty key is skipped (so a pasted title/blank line is ignored, not an error).
// The value keeps interior spaces; only the ends are trimmed. Node-testable.
function parsePropLines(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*([^:=\n]+?)\s*[:=]\s*(.*?)\s*$/);
    if (m && m[1].trim()) out.push({ key: m[1].trim(), val: m[2] });
  }
  return out;
}

// parseBaseSlash(query) — pure. LEAN FLOOR: /base:RxC (e.g. /base:3x4) → { rows, cols } clamped to a
// sane grid, so a base can be created keyboard-only without the size picker. Returns null when there's
// no valid RxC (a bare /base defaults to 3x3 directly). Node-testable.
function parseBaseSlash(query) {
  const m = String(query || '').match(/^base:\s*(\d+)\s*[x×]\s*(\d+)\s*$/i);
  if (!m) return null;
  const rows = Math.max(1, Math.min(50, +m[1])), cols = Math.max(1, Math.min(20, +m[2]));
  return { rows, cols };
}

// Set (or, with a falsy val, leave untouched) one date property on a node, replacing
// any existing same-key prop. Shared by the Schedule dialog and the /due:val slash path.
function setDateProp(node, key, val) {
  // Resolve relative date input at COMMIT (#808, UXP-202). "tomorrow" /
  // "today+7" / weekday names stored literally re-anchor every day, so a deadline typed
  // relatively never actually arrives (and "3d overdue" stays 3d overdue forever). Every
  // peer scheduler fixes the date at entry; the chip title already implied it. Only the
  // DATE_KEYS normalize — REPEAT_KEY rides this setter with a phrase value, and an
  // unparsable value stays as typed (the callers reject it visibly, P4).
  if (val && DATE_KEYS.has(key) && !/^\d{4}-\d{2}-\d{2}$/.test(String(val).trim())) {
    const ep = parseDueDate(val);
    if (ep !== null) val = formatEpochDays(ep);
  }
  const props = (node.props || []).filter(p => p.key.toLowerCase() !== key);
  if (val) props.push({ key, val });
  node.props = props;
}

// #467: stamp the point's timestamps. `created` is set only if absent (first content);
// `edited` is always (re)set to now. Called on an edit commit only when the point's own
// text/note actually changed — structural moves and child edits don't stamp. `now` is
// injectable for tests. Pure (mutates node.props via setDateProp); no DOM.
function stampEdit(node, now = nowStamp()) {
  if (!node) return;
  const has = k => (node.props || []).some(p => (p.key || '').trim().toLowerCase() === k);
  if (!has(CREATED_KEY)) setDateProp(node, CREATED_KEY, now);
  setDateProp(node, EDITED_KEY, now);
}

// #1596: does this commit stamp the point, and what does the next commit judge against? An edit is
// judged against the text the point held when the reader began it (`prevText`, or `carried` when an
// earlier commit handed one on). Opening the command browser takes focus from the point, and that
// blur commits whatever the point holds, INCLUDING the trigger the reader typed to open it (`/`, `@`,
// the `{` of a Browse). The trigger is the browser's, not the point's: an apply strips it and a
// dismissal hands the typed run back. Stamping on that blur would mark a point nobody had
// changed, and every later "is this point empty?" would see content.
// `builderOwn` is the point's text minus the run the browser holds, or null
// when no browser holds this point. The blur stamps only for what the reader typed besides the
// trigger, and carries that text on, so what the browser leaves in the point (a command applied,
// the typed run handed back) is judged when the reader leaves the point again. Pure.
function editStampVerdict({ text, prevText, carried = null, builderOwn = null }) {
  const base = carried != null ? carried : prevText;
  if (builderOwn != null) return { stamp: builderOwn !== base, carry: builderOwn };
  return { stamp: text !== base, carry: null };
}

// #1614: stamp the points a paste, a drop or a Patterns recipe just wrote, as typing them would.
// The door is the reader's (a multi-line or spreadsheet paste, a dropped image, a recipe), and its
// points are built whole, so none passes through a commit that sees its text change: the last one
// is put into edit with its own text as the baseline. A new point starts from no text, so each one
// that holds text is judged by editStampVerdict against '' and its subpoints the same way; a point
// left empty is not stamped, as an empty typed point is not. A copy keeps its source's stamps, and
// an import keeps whatever stamps its file carried (none is unknown, never now), so neither calls
// this. Returns how many it stamped. Pure; `now` is injectable for tests.
function stampNewPoints(points, now = nowStamp()) {
  let stamped = 0;
  const walk = n => {
    if (!n) return;
    if (editStampVerdict({ text: n.text || '', prevText: '' }).stamp) { stampEdit(n, now); stamped++; }
    (n.children || []).forEach(walk);
  };
  (points || []).forEach(walk);
  return stamped;
}

// Opted-in /-verbs that take a typed ":value" (the keyboard bridge that skips the
// dialog). Gated narrowly: a colon after any OTHER verb stays plain text (P1). `due`
// and `start` set a date; `check`/`alias` set a reserved property; `template` stamps.
// The arm is `/`-only: `@`-insertions are already typeable as `{…}` / markdown at the
// caret, so an `@verb:value` colon-arg would just duplicate the brace grammar.
const SLASH_ARG_VERBS = /^(due|start|check|alias|template|prop|base|savetemplate|refile)$/;

// parseSlashQuery(rawQuery, trigger) — pure, Node-testable. Splits a captured slash
// query (original case, e.g. "check:sum(cost) <= budget") into its parts and applies
// the per-verb `:value` gate. Returns { word, query, hasArg, rawArg, matchWord }:
//   word     — the command part, lowercased (before any colon)
//   query    — what to strip from the text (lowercased; word only when the colon is
//              NOT an opted-in arg, so a stray ":x" stays in the node text)
//   hasArg   — a colon-value was typed AND this verb opts in
//   rawArg   — the value after the colon, ORIGINAL case (empty unless hasArg)
//   matchWord— word, but start→due (the alias) for menu matching
// The `:value` arm is `/`-only and limited to SLASH_ARG_VERBS; anything else drops the
// colon-tail (a colon means the same thing — nothing — after every other verb, P1).
function parseSlashQuery(rawQuery, trigger) {
  const query0 = String(rawQuery || '').toLowerCase();
  const word = query0.split(':', 1)[0];
  const optedIn = trigger === '/' && SLASH_ARG_VERBS.test(word);
  const hasArg = query0.length > word.length && optedIn;
  const query = optedIn ? query0 : word;              // non-arg colon stays in node text
  const rawArg = hasArg ? String(rawQuery).slice(String(rawQuery).indexOf(':') + 1) : '';
  const matchWord = (trigger === '/' && word === 'start') ? 'due' : word;
  return { word, query, hasArg, rawArg, matchWord };
}

// Set (or, with an empty val, clear) the reserved `check` constraint property.
// Shared by the Check dialog and the /check:expr slash path so there is ONE write.
function setCheckProp(node, expr) {
  const props = (node.props || []).filter(p => p.key.trim().toLowerCase() !== CHECK_KEY);
  if (expr) props.push({ key: CHECK_KEY, val: expr });
  node.props = props;
}
// Set (or clear) the reserved `aliases` property from a comma-separated string.
// Shared by the Aliases dialog and the /alias:a,b slash path.
function setAliasProp(node, csv) {
  const list = String(csv || '').split(',').map(s => s.trim()).filter(Boolean);
  const others = (node.props || []).filter(p => p.key.trim().toLowerCase() !== ALIAS_KEY);
  node.props = list.length ? [...others, { key: ALIAS_KEY, val: list.join(', ') }] : others;
}
