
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
