
// ─── dates: start + due ────────────────────────────────────────────────────────
// Dates live as properties with key "start" and/or "due", value YYYY-MM-DD (or
// relative expressions: "today", "today+N", "today-N", "tomorrow") — a point can
// carry a start→due range. Epoch-day numbers are the internal currency — the same
// integer unit evalMath uses for `today`. Both keys parse through parseDueDate.

// ─── custom calendars (#527, Tier 1) ──────────────────────────────────────────
// The epoch-day INTEGER is always the source of truth; a calendar only changes the
// integer↔(year,month,day) bijection + the display labels + the in-fiction "now".
// root.calendar (null = Gregorian) is a regular fixed-table calendar:
//   { id, name, epochDay, months:[{name,days}], week:{length,days:[]}, eras:[{name,yearZero}], current }
// `epochDay` is the epoch-day integer that == this calendar's year 1, month 1, day 1.
// So arithmetic, sort, agendaGantt, due:< — everything on the raw integer — is
// calendar-agnostic and untouched. Only the parse/format/component seam routes here.
// The active calendar for the live doc; a param lets the pure cores stay testable.
// This is the DOCUMENT DEFAULT (root.calendar) — every context-free date call (search windows,
// the agenda's own month anchor, math component fns) still resolves against it.
// calendarForNode (below) is the per-scope override on top of it.
function activeCalendar() { return (typeof root !== 'undefined' && root && root.calendar) || null; }

// #653 calendar coexistence (minimal two-log slice). Solo/GM play wants BOTH calendars live at
// once: Gregorian for the journal + real scheduling, an in-world calendar for the campaign log.
// The clean model is calendar-per-SUBTREE, not per-date: a date string carries no calendar marker;
// its calendar is decided by WHERE the point lives. So no per-value tagging and zero migration of
// existing dates. root.calendars is the keyed store of NAMED extra calendars ({id: cal}); the
// document default stays on root.calendar (so activeCalendar + all 28 seams are unchanged until a
// second calendar is actually bound). root.gamelog = {targetId, calendarId} binds ONE in-world-log
// subtree to one of those calendars. #653 scopes this to the two logs; a general per-subtree
// `calendar:` prop is the deferred wider version.

// Pure core: given a node's ancestor-id chain (root-first … node-last, ids only), which calendar-id
// applies? Three distinct outcomes, because "journal" and "unbound" differ when the DOCUMENT DEFAULT
// is itself a fiction calendar: a named calendars-key string (the in-world log), the CAL_GREGORIAN
// sentinel (the journal subtree, pinned to IRL even in a fiction-default doc), or null (unbound →
// the document default). Injecting the chain + home ids keeps it DOM-free and Node-testable.
// Precedence: the nearest bound home on the chain wins — walk root-first, the DEEPEST match decides,
// so a journal nested inside a game log reads IRL and vice versa (last-match-on-the-root→node chain).
const CAL_GREGORIAN = "@gregorian@";   // reserved sentinel; the @...@ wrapper cannot collide with a real calendar id (id defaults to 'custom')
function resolveCalendarId(chainIds, journalHomeId, gamelogHomeId, gamelogCalId) {
  if (!Array.isArray(chainIds)) return null;
  let result = null;   // unbound → document default, until a home is crossed
  for (const id of chainIds) {   // root-first, so the deepest (last) crossed home wins
    if (gamelogHomeId && id === gamelogHomeId) result = gamelogCalId || null;   // in-world log subtree
    else if (journalHomeId && id === journalHomeId) result = CAL_GREGORIAN;     // journal subtree = IRL
  }
  return result;
}
// The extra named calendars keyed by id (never the default, which lives on root.calendar). Each is
// re-validated through normalizeCalendar so a tampered autosave can't activate a broken bijection.
function namedCalendars() {
  const raw = (typeof root !== 'undefined' && root && root.calendars) || null;
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const k of Object.keys(raw)) { const c = normalizeCalendar(raw[k]); if (c) out[k] = c; }
  return out;
}
// Guarantee the {calendars, gamelog} shape on a root and re-validate each named calendar (mirrors
// the root.calendar re-validate). A pre-feature autosave has neither field; a tampered blob could
// carry a broken calendar or a malformed binding. Mutates + returns the root. Pure (no DOM).
function normalizeCalendarBindings(r) {
  if (!r || typeof r !== 'object') return r;
  const cals = {};
  if (r.calendars && typeof r.calendars === 'object') {
    for (const k of Object.keys(r.calendars)) { const c = normalizeCalendar(r.calendars[k]); if (c) cals[k] = c; }
  }
  r.calendars = cals;
  const g = r.gamelog;
  // #652: the in-world cursor is a persisted epoch-day integer (the "current" in-world day the
  // chronicle strip files beats under). Absent/garbage → null (the strip seeds it from the calendar).
  r.gamelog = (g && typeof g === 'object' && typeof g.targetId === 'string')
    ? { targetId: g.targetId, calendarId: typeof g.calendarId === 'string' ? g.calendarId : null, cursor: Number.isSafeInteger(g.cursor) ? g.cursor : null }
    : null;
  return r;
}
// The calendar a given live node's dates resolve under — the per-scope override on activeCalendar().
// Walks the node's ancestor chain to the nearest bound log home. DOM-bound (uses pathTo/root config);
// the pure decision is resolveCalendarId.
function calendarForNode(node) {
  if (typeof root === 'undefined' || !root || !node) return activeCalendar();
  const gl = root.gamelog;
  const glHomeId = gl?.targetId || null;
  // Only pin the journal to Gregorian when the DOCUMENT DEFAULT is a fiction calendar — otherwise
  // the default already IS Gregorian and the walk is pure overhead. So journalHomeId is consulted
  // only in a fiction-default doc; a plain Gregorian doc takes the fast path below.
  const jHomeId = activeCalendar() ? (root.journal?.targetId || journalHomeId()) : null;
  if (!glHomeId && !jHomeId) return activeCalendar();           // nothing to override: fast path = default
  const path = (typeof pathTo === 'function' && pathTo(node.id)) || [node];
  const calId = resolveCalendarId(path.map(n => n.id), jHomeId, glHomeId, gl?.calendarId);
  if (calId === CAL_GREGORIAN) return null;                     // journal subtree: IRL, never the fiction default
  if (calId == null) return activeCalendar();                   // unbound: the document default
  return namedCalendars()[calId] || activeCalendar();
}
// The current Journal home's id WITHOUT creating one (findOrCreateJournalHome mutates). Read-only.
function journalHomeId() {
  if (typeof root === 'undefined' || !root) return null;
  if (root.journal?.targetId && (typeof nodeById !== 'function' || nodeById(root.journal.targetId))) return root.journal.targetId;
  const home = (root.children || []).find(c => (c.text || '').split('\n', 1)[0].trim() === 'Journal');
  return home ? home.id : null;
}
