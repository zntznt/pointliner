
// ── depth nudges (#519): the firing side ──────────────────────────────────────
// Generalizes the storage-quota nudge (the sanctioned proactive-hint precedent, ux-
// discipline §P4). Fires a one-time toast when a deep feature just became relevant —
// e.g. a numeric property gains a sibling it could total, or a #tag roster grows big
// enough to roll on. STRICT constraints (all enforced here so the trigger sites stay
// dumb): Guided-verbosity only (silent in Standard/Lean — the dial contract), once
// per nudge id EVER (persisted in localStorage so it never nags across sessions), and
// through the standard flashHint toast (no new UI, the one-feedback-pattern rule).
const NUDGE_STORE_KEY = 'pl-nudges-seen';
// Long enough that a same-tick functional announcement settles and is spoken first, short enough
// that the tip still reads as a response to what just happened.
const NUDGE_YIELD_MS = 1500;
function nudgeSeen(id) {
  try { const seen = JSON.parse(localStorage.getItem(NUDGE_STORE_KEY) || '{}'); return seen[id] === true; }
  catch (_) { return false; }
}
function markNudgeSeen(id) {
  try { const seen = JSON.parse(localStorage.getItem(NUDGE_STORE_KEY) || '{}'); seen[id] = true; localStorage.setItem(NUDGE_STORE_KEY, JSON.stringify(seen)); }
  catch (_) {}
}
// #1825: tips take turns. Two tips in one render (the + Add and + Card doors) both reached the single
// polite region 15ms apart and the second overwrote the first before it was spoken. Each tip now books
// the channel: it speaks after its yield AND after the previous tip's toast has faded, and holds the
// channel through its own dwell. Queued, never dropped: a tip that waits is still said. Pure.
function nudgeHold(busyUntil, now, msg) {
  const at = Math.max(now + NUDGE_YIELD_MS, busyUntil);
  return { at, until: at + hintDwell(msg) };
}
let _nudgeBusyUntil = 0;
// The single door. Returns true if it fired (for tests / callers that want to stop probing).
function fireNudge(id, msg) {
  if (!isGuided()) return false;        // the verbosity dial: teaching aids are Guided-only
  if (nudgeSeen(id)) return false;      // once ever, never a nag
  const now = Date.now(), slot = nudgeHold(_nudgeBusyUntil, now, msg);
  _nudgeBusyUntil = slot.until;
  markNudgeSeen(id);
  // A tip YIELDS to whatever the app is saying about the thing the user just did. announce()
  // clears synchronously and sets on rAF, so two messages in one tick both clear and then both set
  // in the same frame -- the first is never a settled value of the polite region and is therefore
  // never spoken at all. A coaching aid is the lowest-
  // priority thing on this channel, so it waits for the functional message to settle and be read. (#1498)
  setTimeout(() => flashHint(msg), slot.at - now);
  return true;
}
// Trigger 1: a numeric property just added to a point that has a sibling/child sharing it.
// Called from openPropsDialog after commit. Cheap: only runs the sibling scan in Guided.
function maybeNudgeSum(node, key) {
  if (!isGuided() || nudgeSeen('sum')) return;
  const parent = parentOf(node.id);
  const k = nudgeSumKey(node, parent ? parent.children : [node], key, parent);
  if (k) fireNudge('sum', `Tip: put {= sum(${k})} on the point above these to total their ${k}, live. See the Calculations guide.`);
}
// Trigger 2: a #tag roster grew big enough to be a random-draw pool. Called after a
// render pass (cheap: reuses the cached collectTags index, guarded by Guided + not-seen).
function maybeNudgeRoll() {
  if (!isGuided() || nudgeSeen('roll')) return;
  const tag = nudgeRollTag(collectTags());
  if (tag) fireNudge('roll', `Tip: {roll: #${tag}} draws a random one of your #${tag} points, a live oracle from your own document. See the Roll on your own document guide.`);
}
// Trigger 3: the first time a user's OWN typing turns {…} into a live pill, welcome it once.
// Called from exitEdit right after the promote pass, gated on a real pill token being produced
// this exit (_promotedLit is empty for a chip-only or no-op pass). Loads/examples never reach
// exitEdit, so this greets genuine authoring, not the first-run tour or an inserted starter.
function maybeNudgeFirstPill(node) {
  if (_promotedLit.size === 0) return;   // no real pill token created this exit
  for (const m of node.math || []) if (_promotedLit.has(m.key)) {   // a total with nothing under it is no first success
    const empty = firstEmptyRollup(m.expr, node, { extrema: true }), tip = empty && totalBesideTip(m.expr, node, empty, parentOf(node.id));
    if (tip) { fireNudge('totalbeside', 'Tip: ' + tip[0].toLowerCase() + tip.slice(1)); return; }
  }
  fireNudge('firstpill', firstPillNudgeText(node, _promotedLit));
}
// #1871: the tip teaches the click the new pill really has. A random pill (pointRerollPlan's census,
// or any generator) answers again; a calculation or variable that draws nothing opens its editor,
// so telling a spreadsheet user that it re-rolls is wrong at the one moment they are coached. Pure.
const FIRST_PILL_CALC_TYPES = new Set(['math', 'var', 'varref', 'query']);
function firstPillNudgeText(node, promoted) {
  const random = new Set(pointRerollPlan(node).map(p => p.key));
  const toks = [...String(node?.text ?? '').matchAll(/\[\[([a-z]+):([a-z0-9]+)\]\]/gi)].filter(m => promoted.has(m[2]));
  return toks.some(m => random.has(m[2]) || !FIRST_PILL_CALC_TYPES.has(m[1]))
    ? 'Nice, that is a live pill. Click it and it answers again, or click the text beside it to edit.'
    : 'Nice, that is a live pill. It recalculates by itself when its inputs change. Click it to edit the formula.';
}
// Trigger 4: a point whose text ENDS in a bare `word: number` (e.g. "Design mockups cost: 120") is a
// beginner reaching for a trackable field, but a colon in prose is not a property today, so nothing
// happens. Teach the door once. Pure `fieldNudgeKey` (Node-testable): the key must start with a letter
// and the value be a bare number at end, so prose ("Note: buy milk") and times ("12:30") never fire.
function fieldNudgeKey(text) {
  const m = /(?:^|\s)([a-z][\w-]*)\s*:\s*(-?\d+(?:\.\d+)?)\s*$/i.exec(String(text || ''));
  return m ? { key: m[1], val: m[2] } : null;
}
function maybeNudgeField(node) {
  if (!isGuided() || nudgeSeen('field')) return;
  const f = fieldNudgeKey(node.text);
  if (f) fireNudge('field', `Tip: to total or check ${f.key} later, add it as a number: click the + property beside this point, or type /prop:${f.key}=${f.val}.`);
}
// A division renders at 8 significant figures by default (91.666667), which is unusable on a
// printed roster. The precision is deliberate (a scientific result needs it) and the per-pill
// number format (decimals / prefix / suffix) already lives behind the pill, so rather than change
// the global default, teach that door ONCE, Guided-
// only, the first time a pill shows a long ugly decimal and the author has set no format. Pure predicate. (#1333)
function isLongDecimal(s) { const m = /\.(\d{4,})$/.exec(String(s == null ? '' : s)); return !!m; }
function maybeNudgeDecimals(display) {
  if (!isGuided() || nudgeSeen('decimals')) return;
  if (isLongDecimal(display)) fireNudge('decimals', 'Tip: to round this number, click the pill and set Decimal places (you can also add a $, %, or unit there).');
}
// The paint's half of the decimals tip (#1584). A paint that just put pills on screen calls this; the
// renderer only noted the long decimal (_longDecimalShown). Consumes the note either way.
function sayLongDecimalShown() {
  const d = _longDecimalShown;
  _longDecimalShown = null;
  if (d) maybeNudgeDecimals(d);
}
// Beside the teach-once toast above, a PERSISTENT one-click door: on a point whose text ends in `key: number`, a "+ property" chip promotes it to a real {prop} in place — no syntax, no menu
// hunt. Guided-only (a fluent user who knows {prop k: v} does not need it); a no-op when the shape does not fit.
function maybeAddFieldAffordance(node, row) {
  if (!isGuided()) return;
  const f = fieldNudgeKey(node.text);
  if (!f) return;
  const b = document.createElement('span');
  b.className = 'addrow-affordance';
  b.setAttribute('role', 'button');
  b.setAttribute('tabindex', '-1');
  const aria = `Make ${f.key} a number property you can total or check`;
  b.setAttribute('aria-label', aria);
  b.title = aria;
  b.textContent = '+ property';
  const convert = () => {
    if (!fieldNudgeKey(node.text)) return;   // re-check: text may have changed since render
    node.text = node.text.replace(/((?:^|\s))([a-z][\w-]*)\s*:\s*(-?\d+(?:\.\d+)?)\s*$/i, '$1{prop $2: $3}');
    promoteLoadedShorthand(node); buildIndex(root, null); markDirty(); render();
    flashHint(`${f.key} is now a number you can total or check.`);
  };
  // Caret invariant (#1278): mousedown preventDefault+stopPropagation so the press never enters edit or
  // drops the caret; the click does the work; Enter/Space is the keyboard twin.
  b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
  b.addEventListener('click', e => { e.stopPropagation(); convert(); });
  b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); convert(); } });
  row.appendChild(b);
}
// A hand-typed `[[Name]]` that resolveTypedLinks could NOT turn into a link (no point by that
// name, or two points share it) leaves the text literal. Point once at the `[[` picker, which
// disambiguates by id. Guided-only, once-ever, like the other nudges — the guard lives here so
// the exitEdit call site stays dumb (mirrors maybeNudgeField).
function maybeNudgeTypedLink(title) {
  if (!isGuided() || nudgeSeen('typedlink')) return;
  fireNudge('typedlink', `Tip: to link to "${title}", type [[ and pick the point from the menu.`);
}
let _autosaveDeferred = false;   // an autosave was requested before reconcile finished
// The localStorage crash-buffer write. With OPFS as the durable store, hitting the
// localStorage cap is no longer data-loss — OPFS still holds the work — so the warning
// is softened (and skipped entirely when OPFS is present). Takes a prebuilt payload to
// avoid re-serializing the tree (scheduleAutosave builds it once for all three sinks).
