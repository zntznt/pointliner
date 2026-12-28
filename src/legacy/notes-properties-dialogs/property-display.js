
// ─── properties ──────────────────────────────────────────────────────────────

// Does this node produce ANY visible props chip? buildPropsArea skips the
// app-maintained timestamp keys and renders `check` only as a live verdict chip, so a
// point whose only props are created/edited yields an EMPTY area. Gate the props row on
// this, not node.props?.length, so the row appears only when a chip will. Mirrors
// buildPropsArea's own skip logic (#494).
function hasVisibleProps(node) {
  const hasChip = (node.props || []).some(({ key }) => {
    const k = key.toLowerCase();
    return k !== CHECK_KEY && !TIMESTAMP_KEYS.has(k);
  });
  return hasChip || checkExprOf(node) != null; // check renders as its own verdict chip
}

// Build just the .props-area chip list (shared by outline row and zoom view).
function buildPropsArea(node) {
  const area = document.createElement('div');
  area.className = 'props-area';
  area.dataset.id = node.id;
  (node.props || []).forEach(({ key, val }) => {
    const propK = key.toLowerCase();
    if (propK === CHECK_KEY) return; // rendered as a pass/fail chip after the loop, not as raw text
    if (TIMESTAMP_KEYS.has(propK)) return; // #467: app-maintained metadata, not shown as an always-on chip (surfaced in the zoom detail line)
    const chip = document.createElement('span');
    chip.className = 'prop-chip';
    chip.setAttribute('role', 'button');
    chip.setAttribute('tabindex', '-1');
    chip.dataset.propsId = node.id;
    let displayVal = val;
    chip.dataset.propKey = propK; // routes date chips to the Schedule dialog
    if (propK === 'due' || propK === 'start') {
      // #653: parse + format under THIS node's calendar (a point inside the game-log subtree reads
      // its own in-world calendar; everything else stays the document default). One resolve, reused.
      const nodeCal = calendarForNode(node);
      const ep = parseDueDate(val, nodeCal);
      if (ep !== null) {
        const df = formatDueDate(ep, nodeCal);
        // A DONE point's deadline was MET, so it is not overdue — collapse the urgency to 'done'
        // (drop the red), reusing the agenda's agendaState so the chip agrees with the Timeline.
        // A start in the past has *begun*, not lapsed. Either way "Nd overdue" is due-date language,
        // so relabel it "Nd ago". The ▸ is a visual start-marker only — kept out of the aria-label
        // (a screen reader would read the glyph name).
        const done = todoDoneFromText(node.text);
        const state = agendaState({ done, state: df.state });
        const dateLabel = (propK === 'start' || done) ? df.label.replace(/(\d+)d overdue/, '$1d ago') : df.label;
        displayVal = (propK === 'start' ? '▸ ' : '') + dateLabel;
        chip.classList.add('prop-' + propK + '-' + state);
        chip.title = df.iso + '. Click to edit';
        chip.setAttribute('aria-label', `${propK}: ${dateLabel} (${df.iso}). Click to edit properties`);
      } else if (String(val).trim()) {
        // A date the ACTIVE calendar can't read stays visible and flagged (the prop-repeat-bad
        // precedent). Off the agenda until re-dated; never silently plain (#527).
        chip.classList.add('prop-date-bad');
        chip.title = 'Not a date this calendar can read. Click to fix. ' + dateFormsHint();
        chip.setAttribute('aria-label', `${propK}: ${val} (not readable in this calendar). Click to fix`);
      }
    }
    // The lore/history keys (when/date, the timeline's own keys) get the same bad-date check as
    // due/start. Historical, not scheduled: a valid date renders as a clean formatted chip, NO
    // overdue/ago urgency (that is deadline language) (#1198).
    else if (propK === 'when' || propK === 'date') {
      const nodeCal = calendarForNode(node);
      const ep = parseDueDate(val, nodeCal);
      if (ep !== null) {
        displayVal = formatDueDate(ep, nodeCal).iso;
        chip.title = 'A dated event. Click to edit';
        chip.setAttribute('aria-label', `${propK}: ${displayVal}. Click to edit properties`);
      } else if (String(val).trim()) {
        chip.classList.add('prop-date-bad');
        chip.title = 'Not a date this calendar can read. Click to fix. ' + dateFormsHint();
        chip.setAttribute('aria-label', `${propK}: ${val} (not a readable date). Click to fix`);
      }
    }
    if (propK === ALIAS_KEY) {
      // reserved alias prop renders as a normal chip (unlike check), but routes to
      // the Aliases dialog and reads as such (P4)
      chip.title = 'Click to edit aliases';
      chip.setAttribute('aria-label', `aliases: ${val}. Click to edit aliases`);
    }
    if (propK === REPEAT_KEY) {
      // reserved recurrence prop: a ⟳ marker + the phrase, routes to the Schedule dialog.
      // A phrase parseRepeat rejects is shown but flagged, so a typo is visible not silent (P4).
      const ok = parseRepeat(val) !== null;
      displayVal = '⟳ ' + val;
      // TWO tokens, not one string with a space in it: classList.add throws InvalidCharacterError
      // on a token containing whitespace, which crashes render() (#1389).
      chip.classList.add('prop-repeat');
      // A phrase that PARSES but has no date to anchor it is inert (it can never advance), so it
      // gets the bad-flag chrome with its own words: the two failures stay distinguishable (#1504).
      const inert = ok && repeatNeedsDate(node);
      if (!ok || inert) chip.classList.add('prop-repeat-bad');
      chip.title = !ok ? 'Unrecognized repeat phrase. Click to fix'
                 : inert ? 'This repeat has no date to advance from. Click to set a due or start date'
                 : 'Recurring. Click to edit the schedule';
      chip.setAttribute('aria-label',
        `repeats ${val}${!ok ? ' (unrecognized)' : inert ? ' (no date to advance from)' : ''}. Click to edit the schedule`);
    }
    // #1317: a formula-valued property ("cost: 60 * 3.50") shows its computed RESULT like a math pill,
    // not the raw formula, so a line value both reads as a number and rolls up. Reserved keys are skipped.
    {
      const ev = propFormulaValue(propK, val, rowPropVars(node));   // #1656: a row formula reads its own row
      if (ev !== null) { displayVal = formatNumDisplay(ev, null); chip.classList.add('prop-computed'); chip.title = `${val} = ${displayVal}. Click to edit`; chip.setAttribute('aria-label', `${key}: ${displayVal} (from ${val}). Click to edit properties`); }
    }
    if (!chip.title) chip.title = 'Edit properties';
    if (!chip.getAttribute('aria-label')) chip.setAttribute('aria-label', `${key}: ${val}. Click to edit properties`);
    const k = document.createElement('span'); k.className = 'prop-key'; k.textContent = key;
    const s = document.createElement('span'); s.className = 'prop-sep';  s.textContent = ':';
    const v = document.createElement('span'); v.className = 'prop-val';  v.textContent = displayVal;
    const icon = propIconOf(propK); // #464: an optional FA icon before the key
    if (icon) { const ig = document.createElement('span'); ig.className = 'prop-icon'; ig.setAttribute('aria-hidden', 'true'); setIcon(ig, { fa: 'fa-solid ' + icon, fb: '' }); chip.appendChild(ig); }
    chip.append(k, s, v);
    area.appendChild(chip);
  });
  // the constraint chip (reserved `check` key) — a live pass/fail/error verdict
  const checkChip = buildCheckChip(node);
  if (checkChip) area.appendChild(checkChip);
  return area;
}

// Last-seen check verdict per node id — so a re-eval that FLIPS the verdict (a child
// edit pushes a budget over) announces the change to assistive tech (P3/P4), while an
// unchanged or first-seen verdict stays quiet.
// #1581: per DOCUMENT, so adoptDoc clears it (ids repeat across copies of a file, so a reopened copy
// would announce a false "flip" against the previous document). Deliberately NOT a DOC_CACHES reset: this is
// memory, not a recomputable cache, and resetDocCaches also runs on undo/redo and on every promoted
// declaration, which are exactly the edits whose flips must still be announced.
const _checkVerdicts = new Map();

// The constraint chip: evaluates the point's `check` and renders a pass/fail/error
// verdict (P4 — fail AND error are visible; pass is a muted ✓, not silent). Routes
// to the Check dialog on click/Enter. Returns null when the point has no check.
function buildCheckChip(node) {
  // #1581: collectVars(), the map is:failing reads, so the chip and the search cannot disagree. The
  // render snapshot globalVarMap is not current here: repaintComputedDependents calls this outside
  // any render setup.
  const verdict = evalCheck(node, collectVars(), ancestorsOf(node)); // #461: inherit ancestor props
  if (!verdict) { _checkVerdicts.delete(node.id); return null; }
  const prev = _checkVerdicts.get(node.id);
  _checkVerdicts.set(node.id, verdict);
  const expr = checkExprOf(node) || '';
  const word = verdict === 'pass' ? 'passing' : verdict === 'fail' ? 'failing' : 'unresolvable';
  const glyph = verdict === 'pass' ? '✓' : verdict === 'fail' ? '✗' : '⚠';
  const label = verdict === 'pass' ? 'check' : verdict === 'fail' ? 'check' : 'check?';
  const chip = document.createElement('span');
  chip.className = 'prop-chip prop-check prop-check-' + verdict;
  chip.setAttribute('role', 'button');
  chip.setAttribute('tabindex', '-1');
  chip.dataset.propsId = node.id;
  chip.dataset.propKey = CHECK_KEY;
  chip.title = `Check ${expr} is ${word} (click to edit)`;
  chip.setAttribute('aria-label', `Check ${expr} is ${word}. Click to edit`);
  const g = document.createElement('span'); g.className = 'prop-check-glyph'; g.textContent = glyph;
  const t = document.createElement('span'); t.className = 'prop-val'; t.textContent = label;
  chip.append(g, t);
  // announce only a genuine flip (not the first sight of the chip)
  if (prev && prev !== verdict) {
    // displayText, not textForDisplay: it resolves a pill to its shown value, so a screen reader
    // never hears a raw `[[math:…]]` token (#1498, the pickerTitle family).
    const lbl = (displayText(node) || '').split('\n')[0].trim().slice(0, 40);
    announce(`Check ${word}${lbl ? ' on ' + lbl : ''}`);
  }
  // #1195: a FAILING check whose expression embeds a search query (count("q") / sum("q", prop) …) gains
  // a magnifier that reveals the points it flags, so a prose/structural check is a door to its offenders
  // instead of a dead-end red mark. The chip body still opens the editor (delegated); this is a distinct,
  // separately-named control. N is counted with the SAME reducer the pill uses, so the two never disagree.
  if (verdict === 'fail') {
    const q = checkQuery(expr);
    if (q && q.query.trim()) {
      const n = q.scope === 'folder' ? queryReduceFolder('count', q.query, null)
              : q.scope === 'document' ? queryCountIn(q.query, root)
              : queryCountIn(q.query, node);
      const nn = n === 1 ? '1 point' : n + ' points';
      const reveal = document.createElement('span');
      reveal.className = 'prop-check-reveal';
      reveal.setAttribute('role', 'button');
      reveal.setAttribute('tabindex', '-1');
      reveal.dataset.revealQuery = q.query;
      reveal.dataset.revealScope = q.scope;
      reveal.dataset.propsId = node.id;
      reveal.setAttribute('aria-label', `Show the ${nn} this check flags`);
      reveal.title = `Show the ${nn} this check flags`;
      const ic = document.createElement('span'); ic.setAttribute('aria-hidden', 'true');
      setIcon(ic, { fa: 'fa-solid fa-magnifying-glass', fb: '🔍' });
      reveal.appendChild(ic);
      // Self-contained handlers (the base-view sub-button pattern), because props-area chips sit outside
      // the .node-content keydown delegate. mousedown keeps focus put; click stopPropagation keeps the
      // chip's own edit-click (the outline delegate) from ALSO firing on a reveal press; keydown is the
      // Enter/Space twin (P3-2, added beside mousedown, never a <button>/click conversion).
      reveal.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
      reveal.addEventListener('click', e => { e.stopPropagation(); revealCheckOffenders(reveal); });
      reveal.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); revealCheckOffenders(reveal); }
      });
      chip.appendChild(reveal);
    }
  }
  return chip;
}

// #467: a muted "Created … · Edited …" line for the zoom detail view, or null if the point
// carries neither timestamp (an old / never-edited point stays clean, not "unknown"). The
// stored value is a local ISO datetime; we show the date, and the time only when it adds info.
function buildTimestampLine(node) {
  const get = k => (node?.props || []).find(p => (p.key || '').trim().toLowerCase() === k)?.val;
  const created = get(CREATED_KEY), edited = get(EDITED_KEY);
  if (!created && !edited) return null;
  const parts = [];
  if (created) parts.push('Created ' + formatStampDisplay(created));
  // show Edited only when it differs from Created (an untouched-since-creation point is just "Created")
  if (edited && edited !== created) parts.push('Edited ' + formatStampDisplay(edited));
  const line = document.createElement('div');
  line.className = 'zoom-ts-line';
  line.textContent = parts.join(' · ');
  return line;
}
// A stored ISO stamp → a readable "Jul 10, 2026, 2:32 PM"-ish label (locale-formatted).
// Falls back to the raw value if it won't parse.
function formatStampDisplay(val) {
  const ms = parseStamp(val);
  if (ms === null) return String(val);
  const d = new Date(ms);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
