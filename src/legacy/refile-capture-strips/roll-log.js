// The roll-log home (#918). Same substrate as the journal: an explicit target or a top-level
// "Rolls" point. Roll entries nest under today's date (findOrCreateDatedEntry) exactly like the
// journal, so a session reads as a dated log.
function resolveRollLogHome() {
  // Adopt an EXISTING home's own title rather than the new one, or a document that already logged
  // under the legacy "Rolls" title would get a second, empty "Random results" home beside it. Only a
  // document with no home at all gets the new name. rollLogHome() knows both titles.
  const found = rollLogHome();
  const title = found ? ((found.text || '').split('\n', 1)[0].trim() || ROLL_LOG_HOME) : ROLL_LOG_HOME;
  const { home, staleTarget } = findOrCreateNamedHome(root.rollLog?.targetId, title);
  if (staleTarget) root.rollLog = { on: !!root.rollLog?.on, targetId: null };
  return home;
}
// The point that holds logged results. ROLL_LOG_HOME is what new homes are named; _LEGACY is the
// pre-rename title, still matched so existing documents keep their log (see rollLogHome).
const ROLL_LOG_HOME = 'Random results';
const ROLL_LOG_HOME_LEGACY = 'Rolls';
// UXP-245: the roll-log home IF one exists; this never creates it. resolveRollLogHome does the
// creating, so asking it "is there a log yet?" (to paint a menu row, say) would conjure the point as
// a side effect of a render. Mirrors chronicleHome(). Takes an explicit root so it tests DOM-free.
function rollLogHome(rootNode = root) {
  const id = rootNode?.rollLog?.targetId;
  if (id) {
    const byId = (function find(n) {
      if (!n) return null;
      if (n.id === id) return n;
      for (const c of (n.children || [])) { const hit = find(c); if (hit) return hit; }
      return null;
    })(rootNode);
    if (byId) return byId;   // a dangling targetId falls through to the by-title lookup
  }
  // The home is matched by TITLE, so the 2026-07 rename ("Roll log" -> "Random results") has to keep
  // recognising the old one or every existing user's log is orphaned: the "Rolls" subtree stops being
  // found and a second home appears beside it. New homes are created as ROLL_LOG_HOME; "Rolls" stays
  // matchable forever as the legacy title. Order matters only cosmetically (a document cannot hold both
  // as a top-level child without the user having made one by hand).
  const titles = [ROLL_LOG_HOME, ROLL_LOG_HOME_LEGACY];
  return (rootNode?.children || []).find(c => titles.includes((c.text || '').split('\n', 1)[0].trim())) || null;
}

// UXP-245: what toggling roll logging says. Before the first roll the log does not exist, and
// after it the log sits at the END of the document. Name the real home when there is one, and say
// plainly that the first roll starts it when there is not. Pure.
function rollLogToggleMessage(on, homeLabel) {
  if (!on) return 'Roll logging off';
  return homeLabel ? `Logging random results to “${homeLabel}”` : 'Logging random results. Your first one starts the log.';
}
// UXP-245: the ONE confirmation a session gives that a roll was recorded, fired on the first logged
// roll after logging is switched on. Every roll would be noise; none at all would leave the roll
// that grew the document silent. It names the destination and the door that reaches it. Pure.
function rollLogFirstEntryMessage(homeLabel) {
  return `Recorded in “${homeLabel}”. Open it from the File menu, Go to your random results.`;
}

// Pure: one log line, `HH:MM · <source> → <result>`. The source (the pill's expr / def / name) is
// context and is omitted when empty. Node-testable.
// When srcId is given the source becomes a LINK back to the point that produced the
// result, so a log line is traceable to its origin. A link token rather than a sidecar field is
// deliberate: it inherits click, keyboard and AT from the existing .node-link renderer, the
// "target point no longer exists" message from followLinkTarget, and .node-link-broken styling
// for an absent source, and it needs no OPML change because it is just text.
// Caveat: deleting the source point
// does NOT turn the link broken in the SAME session, because buildIndex leaves the removed node in
// nodeMap and renderLinkPill asks nodeById. On reload the styling and the "(broken link)" aria-label
// are correct. That staleness affects every link in the app, not just these.
// linkTokenRe's label is [^\]\n]*, so a ']' or a newline in the source would truncate the token and
// leak raw syntax into the line; both are stripped from the LABEL only. A '|' is safe (the regex
// takes everything to the closing ']]'), and the id is always uid(), so it never needs escaping.
// No srcId degrades to the pre-2026-07 line, byte-identical — that is what the no-id pin locks.
function rollLogEntry(source, result, hhmm, srcId) {
  const s = String(source ?? '').trim();
  const r = String(result ?? '').trim();
  const label = s.replace(/[\]\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const shown = (srcId && label) ? `[[#${srcId}|${label}]]` : s;
  return `${hhmm} · ${shown ? shown + ' → ' : ''}${r}`;
}
// #918: append ONE roll's result to the roll-log home when logging is on. This is the single
// contract EVERY generative/randomizing pill must honor: its reroll function calls logRoll with
// the value it just produced (dice, grammar + deck/sequence, markov, estimate, and pick vars all
// do — enforced by the `roll-log coverage` drift test, and required of any NEW such pill by
// guidance/adding-an-artifact.md). Opt-in: a no-op unless root.rollLog.on. The record is the
// point itself (searchable, exportable, annotatable) nested under today's date like the journal;
// it appears in the home on the next render, the same as a capture. Returns true when it logged.
function logRoll(node, source, result) {
  if (!root.rollLog?.on) return false;
  const r = String(result ?? '').trim();
  if (!r) return false;                          // a spent deck / null roll → nothing to record
  const home = resolveRollLogHome();
  if (!home) return false;
  const mk = (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; };
  const { entry: day } = findOrCreateDatedEntry(home, todayISO(), mk);
  const d = new Date(), pad = x => String(x).padStart(2, '0');
  // `node` is the point whose pill produced this result; passing its id makes each entry link
  // back to its origin.
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  // G4: a whole-point re-roll files its lines under one heading entry, created on its first line.
  let parent = day;
  if (_rollLogGroup) {
    if (!_rollLogGroup.pt) { _rollLogGroup.pt = mk(rollLogEntry(_rollLogGroup.label, 're-rolled together', hhmm, node?.id), day); day.children.push(_rollLogGroup.pt); }
    parent = _rollLogGroup.pt;
  }
  const pt = mk(rollLogEntry(source, r, hhmm, node?.id), parent);
  parent.children.push(pt);
  // The entry lands on the log-HOME subtree, elsewhere in the tree, so the
  // rolled pill's partial repaint would never show it. Flag it so repaintAfterRoll full-renders
  // (a roll is a user click, not a hot path), keeping the roll log visibly live as you roll.
  _rollLogged = true;
  // UXP-245: say it landed, once per switch-on. The roll grew the document by a point the user
  // cannot see (the home is appended last and is off-screen in any real document), so without a
  // message a recorded roll is indistinguishable from an unrecorded one.
  if (!_rollLogAnnounced) {
    _rollLogAnnounced = true;
    flashHint(rollLogFirstEntryMessage(crumbLabel(home)));
  }
  markDirty();
  return true;
}
let _rollLogged = false;
let _rollLogGroup = null;   // G4: { label, pt } while rerollPoint runs; logRoll nests under pt
let _rollLogAnnounced = false;   // UXP-245: reset by toggleRollLog, so each switch-on confirms once
// The roll-log source label for a grammar pill: a NAMED grammar/table logs its callable name; an
// ANONYMOUS one (an inline {a|b}, oracle, glue template, {ref}) logs its template (the def's RHS),
// which is the most useful "what was rolled" context. Pure.
function grammarLogSource(g) {
  if (!g) return '';
  if (g.anon) { const m = (g.def || '').match(/^[a-z_][\w]*\s*:\s*([\s\S]+)$/i); return (m ? m[1] : (g.def || '')).trim(); }
  return g.origin || g.name || 'grammar';
}
