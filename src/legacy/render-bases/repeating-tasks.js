
// A repeat phrase with no date to anchor it is INERT (#1504).
// An UNPARSEABLE phrase returns false here on purpose: that case already has its own flag and its
// own words (prop-repeat-bad, #1389), and two cues on one chip would say two different things.
// A START date anchors a repeat just as a due date does, so a start-only repeat is not inert
// (measured: it advances normally) -- this asks for either.
// The three surfaces share ONE predicate, so the chip, the Schedule dialog and the completion
// path cannot disagree about what "no date to advance from" means. The dialog asks it of two
// live field values (nothing is saved yet); the chip asks it of a node.
function repeatIsDateless(startVal, dueVal) {
  const dated = (v) => parseDueDate(String(v ?? '').trim()) !== null;
  return !dated(startVal) && !dated(dueVal);
}
function repeatNeedsDate(node) {
  const phrase = repeatOf(node);
  if (!phrase || !parseRepeat(phrase)) return false;
  const pv = (k) => (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === k)?.val;
  return repeatIsDateless(pv('start'), pv('due'));
}
// Recurring tasks (#462): when a dated to-do carrying a `repeat` property flips to done,
// roll its schedule forward to the next occurrence and re-open it, so the same point keeps
// recurring rather than piling up copies. Anchored off the OLD due date (fixed cadence).
// The start→due span is preserved (both shift by the same delta). VISIBLE + ANNOUNCED
// (P1/P4): never a silent render-time flip. Returns true if it rescheduled. Called at the
// done-transition chokepoints AFTER node.checked flips true.
// commitTodoDone is the ONE writer for a to-do's done-state after its text has changed: every
// completion door (edit, state-badge picker, bulk cycle chord, row-cursor state command) goes through
// it, so a door that skipped rollForwardRepeat would silently end the recurrence (#1502).
// Returns true when the point was rescheduled, so a caller can skip a "now hidden" cue: a
// rescheduled task is not hidden, it is open again.
// #1584: `say` is how the roll speaks (every door passes flashHint), so this stays DOM-free and a
// test can hear exactly what a completion says instead of a stub swallowing it.
function commitTodoDone(node, wasDone, say) {
  if (!node) return false;
  node.checked = todoDoneFromText(node.text);
  if (node.checked && rollForwardRepeat(node, wasDone, say)) {
    node.checked = todoDoneFromText(node.text);   // re-derive: rollForwardRepeat re-opened it
    return true;
  }
  return false;
}
function rollForwardRepeat(node, wasDone, say) {
  if (wasDone || !node || !node.checked) return false;      // only on a fresh not-done → done flip
  const tell = typeof say === 'function' ? say : () => {};  // #1584: the caller's voice (flashHint)
  const phrase = repeatOf(node);
  if (!phrase) return false;
  const desc = parseRepeat(phrase);
  if (!desc) return false;                                   // an unrecognized phrase just completes normally
  const dueVal = (node.props || []).find(p => p.key.toLowerCase() === 'due');
  const startVal = (node.props || []).find(p => p.key.toLowerCase() === 'start');
  const dueEp = dueVal ? parseDueDate(dueVal.val) : null;
  const startEp = startVal ? parseDueDate(startVal.val) : null;
  const base = dueEp != null ? dueEp : startEp;              // schedule anchors on due, else start
  if (base == null) {
    // It can't advance, so say the RECURRENCE ends, once, here where it happens (#1504). flashHint
    // also reaches #a11y-live (P3/P4).
    tell('Completed. This repeat has no date to advance from, so it does not come back. Add a due or start date to make it recur.');
    return false;
  }
  const nextDue = nextOccurrence(desc, base);
  if (nextDue == null) return false;
  const delta = nextDue - base;
  if (dueEp != null)   setDateProp(node, 'due',   formatEpochDays(dueEp + delta));
  if (startEp != null) setDateProp(node, 'start', formatEpochDays(startEp + delta));
  reopenTaskText(node);                                      // clear the done marker in node.text
  node.checked = todoDoneFromText(node.text);               // re-derive (now false)
  const when = formatDateConcrete(dueEp != null ? dueEp + delta : startEp + delta);
  tell('⟳ Rescheduled to ' + when + '.');                   // flashHint also reaches #a11y-live (P3/P4)
  return true;
}

// Flip a task's done marker back to open in node.text: uncheck every `[x]` task box and
// turn a done keyword back to its sequence's first active state (#DONE → #TODO). Mirrors
// the task/keyword grammar used by todoDoneFromText. Mutates node.text.
function reopenTaskText(node) {
  let text = node.text;
  // task checkboxes: [x] / [X] → [ ]
  text = text.replace(TASK_LINE_RE, (m, pre, state, tail) =>
    state.toLowerCase() === 'x' ? `${pre}[ ]${tail || ''}` : m);
  // done keyword → the owning sequence's first active state (built-in: #DONE → #TODO)
  text = reopenDoneKeyword(text);
  node.text = text;
}

// If the first line leads with a DONE keyword, rewrite it to its sequence's first active
// state (#DONE → #TODO), preserving any [#priority] and the rest of the line. Mirrors
// continuationPrefix's reopen rule. Returns the text unchanged if no done keyword leads.
function reopenDoneKeyword(text) {
  const seqs = allSequences();
  const km = String(text).match(LEAD_WORD_RE);
  if (!km) return text;
  const sq = sequenceForKeyword(km[1], seqs);
  if (!sq || !keywordIsDone(km[1], seqs)) return text;
  // replace just the leading "#KEYWORD" with "#FIRSTSTATE" (LEAD_WORD_RE is anchored at start)
  return text.replace(km[0], km[0].replace('#' + km[1], '#' + sq.states[0]));
}

function createChildModel(parent) {
  const n = mkNode();
  parent.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, parent);
  markDirty();
  return n;
}

// Returns the ol number for this node within parent
function olNum(node, parent) {
  if (!parent) return 1;
  let n = 0;
  for (const c of parent.children) {
    if (c === node) break;
    if (c.type === 'ol') n++;
  }
  return n + 1;
}
