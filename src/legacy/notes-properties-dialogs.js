

// ═══════════════════ DOMAIN: Notes, properties & dialogs ═══════════════════
// ─── per-point notes ──────────────────────────────────────────────────────────
// A secondary plain-text block under a point (`node.note`): muted display,
// click-to-edit in place. Plain text only (escaped; no markdown, no pills) — a
// note is annotation, not content; Enter = line break (it's a prose field, like
// a dialog textarea), Esc or blur commits. Clearing all text deletes the note.
// Persistence: `_note` OPML attribute. Undo: a commit is a structural snapshot (pushUndo), not a text entry.
let noteEditId = null; // point whose (possibly empty) note editor is open

function buildNoteRow(node, opts = {}) {
  const noteRow = document.createElement('div');
  noteRow.className = 'node-row node-note-row';
  // invisible gutter clones — same flex slots as the main row, so the note
  // aligns with the content at every viewport / touch size
  const gutterCol = document.createElement('span'); gutterCol.className = 'collapse-btn';
  const gutterBul = document.createElement('span'); gutterBul.className = 'bullet';
  // the note's gutter mark sits in the dot's 6px slot (width preserved → the
  // note text's left edge matches the content at every viewport). Built via
  // setIcon so a missing FA glyph degrades to the unicode mark, never to blank.
  const mark = document.createElement('span');
  mark.className = 'note-mark';
  setIcon(mark, NOTE_ICON);
  gutterBul.appendChild(mark);
  gutterCol.setAttribute('aria-hidden', 'true'); gutterBul.setAttribute('aria-hidden', 'true');
  noteRow.append(gutterCol, gutterBul);
  if (node.type === 'ol') {
    const gutterNum = document.createElement('span'); gutterNum.className = 'ol-num';
    gutterNum.textContent = '0.'; gutterNum.setAttribute('aria-hidden', 'true');
    noteRow.appendChild(gutterNum);
  }
  const noteEl = buildNoteEl(node, opts);
  if (opts.highlight) highlightContent(noteEl, searchQuery);
  noteRow.appendChild(noteEl);
  return noteRow;
}

// The note glyph everywhere it appears (gutter mark, hidden-note indicator):
// one spec, FA when healthy, unicode fallback when not (the paintIcon contract).
const NOTE_ICON  = { fa: 'fa-regular fa-file-lines', fb: '🗒' };
const PROPS_ICON = { fa: 'fa-solid fa-tag',          fb: '🏷' };

// The note editor element itself (no row wrapper) — shared by the outline row
// (buildNoteRow) and the zoom view (rendered under the zoom title).
function buildNoteEl(node, opts = {}) {
  const noteEl = document.createElement('div');
  noteEl.className = 'node-note';
  noteEl.dataset.id = node.id;
  noteEl.setAttribute('aria-label', 'Note');
  noteEl.dataset.ph = 'Note…';
  noteEl.textContent = node.note || '';
  if (!opts.searchCtx) {
    noteEl.contentEditable = 'plaintext-only';
    if (noteEl.contentEditable !== 'plaintext-only') noteEl.contentEditable = 'true'; // non-Chromium fallback
    noteEl.setAttribute('role', 'textbox');        // #1823: its 'Note' name sat on a generic
    noteEl.setAttribute('aria-multiline', 'true');
    noteEl.spellcheck = true;   // a per-point note is prose (policy: prose on); make it explicit, not the inherited default
    noteEl.addEventListener('focus', () => {
      noteEl.dataset.editing = '1'; noteEditId = node.id;
      forceIncludeId = node.id; // keep this row's live DOM across window re-renders (the base-cell pattern)
    });
    noteEl.addEventListener('blur', () => { forceIncludeId = null; commitNote(noteEl, node); });
    noteEl.addEventListener('keydown', e => {
      // a prose field: Enter = line break (native), Esc = commit + focus the point
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        noteEl.blur();
        // return focus to the point's content row when it's on screen (zoom view
        // has no row — focusing the zoom title would flip it into raw edit, so
        // there Esc just commits and drops focus)
        document.querySelector(`.node-content[data-id="${node.id}"]`)?.focus();
      }
    });
    noteEl.addEventListener('input', () => scheduleReconcile());
  }
  return noteEl;
}

function commitNote(noteEl, node) {
  delete noteEl.dataset.editing;
  if (noteEditId === node.id) noteEditId = null;
  const next = (noteEl.innerText || '').replace(/\n+$/, '');
  const prev = node.note || '';
  if (next === prev) {
    // unchanged: still re-render to drop an abandoned empty editor, or to re-hide
    // a note that was revealed through its indicator while the toggle is off
    if (!next || !showNotes) render();
    return;
  }
  pushUndo();
  node.note = next;
  stampEdit(node); // #467: a note change is a content edit too
  markDirty();
  render();
}

// The bullet-menu door: open (creating if absent) the note editor for a point.
function openNoteEditor(nodeId) {
  noteEditId = nodeId;
  render();
  requestAnimationFrame(() => {
    const el = document.querySelector(`.node-note[data-id="${nodeId}"]`);
    if (!el) return;
    el.focus();
    const s = window.getSelection(), rng = document.createRange();
    rng.selectNodeContents(el); rng.collapse(false);
    s.removeAllRanges(); s.addRange(rng);
  });
}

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

// Full outline row: invisible gutter clones + the props-area.
function buildPropsRow(node, opts = {}) {
  const row = document.createElement('div');
  row.className = 'node-row node-props-row';
  const gutterCol = document.createElement('span'); gutterCol.className = 'collapse-btn';
  const gutterBul = document.createElement('span'); gutterBul.className = 'bullet';
  const mark = document.createElement('span');
  mark.className = 'note-mark';
  setIcon(mark, PROPS_ICON);
  gutterBul.appendChild(mark);
  gutterCol.setAttribute('aria-hidden', 'true'); gutterBul.setAttribute('aria-hidden', 'true');
  row.append(gutterCol, gutterBul);
  if (node.type === 'ol') {
    const gutterNum = document.createElement('span'); gutterNum.className = 'ol-num';
    gutterNum.textContent = '0.'; gutterNum.setAttribute('aria-hidden', 'true');
    row.appendChild(gutterNum);
  }
  row.appendChild(buildPropsArea(node));
  return row;
}

// Properties editor dialog — opens from bullet menu or chip click.
function openPropsDialog(nodeId, targets = null, focusKey = null) {
  const node = targets ? targets[0] : nodeById(nodeId);
  if (!node) return;
  const applyList = targets || [node];
  // Reserved properties (due/start → Schedule dialog; check → Check dialog;
  // aliases → Aliases dialog; repeat → Schedule dialog) are managed by their own
  // editors, not here — hide them from the generic editor and merge them back
  // untouched on save.
  const reserved = k => DATE_KEYS.has(k) || k === CHECK_KEY || k === ALIAS_KEY || k === REPEAT_KEY || TIMESTAMP_KEYS.has(k);
  // bulk over many points: start blank — what you type is merged onto every point.
  // single point: prefill its own (non-reserved) props for editing.
  let props = applyList.length > 1 ? [{ key: '', val: '' }]
    : (node.props || []).filter(p => !reserved(p.key.trim().toLowerCase())).map(p => ({ key: p.key, val: p.val }));
  if (!props.length) props.push({ key: '', val: '' });   // #948: always show one empty row (a type/paste target, not an empty void)
  const reservedProps = (node.props || []).filter(p => reserved(p.key.trim().toLowerCase()));

  // UXP-247: shell owns head, footer, cancel and the globals. The body stays a repeating key/value
  // row list, a shape no field vocabulary expresses.
  const _pKey = 'props-dialog:' + (targets ? applyList.map(t => t.id).join(',') : nodeId);
  const _shell = openDialogShell({
    icon: PROPS_ICON, title: 'Properties', guideId: 'properties',
    draftKey: _pKey, seeds: { rows: JSON.stringify(props) },
  });

  const list = document.createElement('div'); list.className = 'props-list';
  ioCard.appendChild(list);

  // UXP-246: this editor's content is a ROW LIST, not fixed fields, so the draft carries the rows
  // serialized. Wired before the first renderRows() so a restored list is what gets painted.
  _shell.wireDraft(
    () => ({ rows: JSON.stringify(props) }),
    v => { try { const r = JSON.parse(v.rows); if (Array.isArray(r) && r.length) props = r; } catch (_) {} });

  function renderRows(focusLast = false) {
    list.innerHTML = '';
    // #1281: native <datalist> of keys already used in the doc, so rows reuse ONE key (`cost`, not
    // cost/Cost/price) — otherwise a {= sum(cost)} silently misses the odd row.
    const dl = document.createElement('datalist'); dl.id = 'propkey-suggest';
    for (const k of collectPropKeys(root)) { const o = document.createElement('option'); o.value = k; dl.appendChild(o); }
    list.appendChild(dl);
    props.forEach((p, i) => {
      const wrap = document.createElement('div'); wrap.className = 'props-row-wrap';
      const row = document.createElement('div'); row.className = 'props-list-row';
      const keyIn = document.createElement('input');
      keyIn.className = 'props-input key-in'; keyIn.type = 'text';
      keyIn.placeholder = 'key'; keyIn.value = p.key;
      keyIn.setAttribute('list', 'propkey-suggest');
      keyIn.setAttribute('aria-label', 'Property key');
      keyIn.addEventListener('input', () => { props[i].key = keyIn.value; });
      keyIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); valIn.focus(); } });
      // #948: paste a multi-line `key: value` block into the key field to add several at once (a stat
      // block, a line-item set). A single-line paste falls through to the normal input.
      keyIn.addEventListener('paste', e => {
        const txt = e.clipboardData?.getData('text') || '';
        if (!/\r?\n/.test(txt)) return;                       // one line → ordinary paste
        const parsed = parsePropLines(txt);
        if (!parsed.length) return;                           // nothing key:value-shaped → ordinary paste
        e.preventDefault();
        if (!props[i].key && !props[i].val) props.splice(i, 1);   // drop the empty row we pasted into
        props.push(...parsed);
        renderRows(true);
      });
      const sep = document.createElement('span'); sep.className = 'props-list-sep'; sep.textContent = ':';
      const valIn = document.createElement('input');
      valIn.className = 'props-input val-in'; valIn.type = 'text';
      valIn.placeholder = 'value'; valIn.value = p.val;
      valIn.setAttribute('aria-label', 'Property value');
      valIn.addEventListener('input', () => { props[i].val = valIn.value; });
      valIn.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (i === props.length - 1) { props.push({ key: '', val: '' }); renderRows(true); }
          else list.querySelectorAll('.props-list-row')[i + 1]?.querySelector('.key-in')?.focus();
        }
      });
      const del = document.createElement('button');
      del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' });
      del.setAttribute('aria-label', 'Remove property');
      del.addEventListener('click', () => { props.splice(i, 1); renderRows(); });
      row.append(keyIn, sep, valIn, del);
      wrap.appendChild(row);
      list.appendChild(wrap);
    });
    if (focusLast) {
      requestAnimationFrame(() => list.querySelector('.props-row-wrap:last-child .key-in')?.focus());
    }
  }
  renderRows();

  const addBtn = document.createElement('button');
  addBtn.className = 'io-btn'; addBtn.type = 'button';
  addBtn.style.cssText = 'margin-bottom:12px;display:flex;align-items:center;gap:6px;font-size:12px;padding:5px 11px';
  setIcon(addBtn, { fa: 'fa-solid fa-plus', fb: '+' });
  addBtn.append(document.createTextNode(' Add property'));
  addBtn.addEventListener('click', () => { props.push({ key: '', val: '' }); renderRows(true); });
  ioCard.appendChild(addBtn);

  // #948: teach the batch-paste path (a stat block / line-item set in one go)
  const tip = document.createElement('div');
  tip.className = 'props-tip'; tip.style.cssText = 'font-size:11px;color:var(--muted);margin:-6px 0 12px';
  tip.textContent = 'Tip: paste a list of "key: value" lines to add several at once.';
  ioCard.appendChild(tip);

  const errDiv = document.createElement('div');
  errDiv.style.cssText = 'display:none;color:var(--bad);font-size:11px;padding:0 16px 8px';
  nameFieldPreview(errDiv, 'Properties');   // a named region, not loose text (#1506)
  ioCard.appendChild(errDiv);

  _shell.mountFooter([
    { key: 'cancel', role: 'dismiss', label: 'Cancel' },
    { key: 'save', role: 'commit', label: 'Save', onClick: () => save() },
  ]);

  function save() {
    const cleaned = props.map(p => ({ key: p.key.trim(), val: p.val.trim() })).filter(p => p.key);
    const badIdx = props.findIndex(p => DATE_KEYS.has(p.key.trim().toLowerCase()) && p.val.trim() && parseDueDate(p.val.trim()) === null);
    if (badIdx >= 0) {
      // Announce the refusal too, naming the offending KEY: this dialog can hold several date
      // properties and "not a valid date" alone does not say which one (#1506).
      const badKey = (props[badIdx].key || '').trim() || 'date';
      errDiv.textContent = 'Not a valid date. ' + dateFormsHint();
      errDiv.style.display = '';
      return refuseDialogSave(list.querySelectorAll('.val-in')[badIdx],
        `Not saved. The ${badKey} value is not a valid date. ` + dateFormsHint());
    }
    errDiv.style.display = 'none';
    for (const el of list.querySelectorAll('.val-in')) markFieldInvalid(el, false);   // #1506: the refusal is over
    pushUndo();
    if (applyList.length === 1) {
      // single point: the dialog showed its full prop set, so replace wholesale.
      // merge the preserved reserved props (dates + check) back; a reserved key typed
      // into the generic editor overrides the preserved one (kept = those NOT re-typed)
      const typed = new Set(cleaned.filter(p => reserved(p.key.toLowerCase())).map(p => p.key.toLowerCase()));
      const keptReserved = reservedProps.filter(p => !typed.has(p.key.toLowerCase()));
      node.props = [...keptReserved, ...cleaned];
    } else {
      // bulk: the points have differing props, so MERGE — set the keys typed here on
      // every point, leaving each point's other (untouched) props alone. An empty value
      // removes that key. (The dialog started blank for bulk, so `cleaned` is only what
      // the user entered.)
      const setKeys = new Set(cleaned.map(p => p.key.toLowerCase()));
      for (const t of applyList) {
        const kept = (t.props || []).filter(p => !setKeys.has(p.key.trim().toLowerCase()));
        t.props = [...kept, ...cleaned.filter(p => p.val !== '')];
      }
    }
    delete _insertDrafts[_pKey];   // UXP-246: committed
    markDirty(); render(); closeIo();
    // #519: after the render, if a numeric property just became rollup-able (a sibling or
    // child shares it), nudge once that {= sum(key)} can total it. Single-point edits only
    // (a bulk edit is a different intent); Guided-only + once-ever enforced inside.
    if (applyList.length === 1) for (const p of cleaned) maybeNudgeSum(node, p.key);
  }
  requestAnimationFrame(() => {
    // #1777: a value chip opens on ITS value (chips carry the key lowercased), the thing it was clicked to change
    const at = focusKey ? props.findIndex(p => p.key.trim().toLowerCase() === focusKey) : -1;
    const val = at >= 0 && list.querySelectorAll('.val-in')[at];
    if (val) { val.focus(); val.select(); }
    else if (!props.length) addBtn.focus();
    else list.querySelector('.props-input')?.focus();
  });
}

// ─── the Custom calendar dialog (#527 PR-C) ──────────────────────────────────
// File → Custom calendar. Text-first authoring on the openInsertDialog scaffold (the
// seq/qbase/data-pack pattern): months one per line, one week line, era lines, and the
// in-fiction "today". A preset chip FILLS the fields (it never commits — the audit still
// stands between fill and apply); the placeholder teaches the same format. Every change
// to root.calendar — activate, edit-in-place, switch, remove — funnels through ONE path,
// applyCalendarChange, which runs the audit and warns proportionally.

// Two generic, original example calendars (P2: a preset is the field-format tutorial).
// Named campaign settings are deliberately NOT shipped: the repo line is "credited and
// linked, not reproduced" — the guide walks entering one from its wiki instead.
const CAL_PRESETS = [
  { label: 'Example: 12 months', name: 'Calendar of the Vale',
    months: 'Firstfrost: 30\nDeepwinter: 30\nThawing: 30\nSeedfall: 30\nGreening: 30\nHighsun: 30\nGoldencrest: 30\nEmberwane: 30\nHarvestide: 30\nFallowmoon: 30\nMistfall: 30\nLongnight: 30',
    week: 'Moonday Tilday Windday Seaday Hearthday Forgeday Restday', eras: 'AE: 1200', current: '1204-04-12' },
  { label: 'Example: 10-day week', name: 'Turning of the Deep',
    months: 'Drowning: 36\nStillwater: 36\nUndertow: 36\nAbyssal: 36\nUpwelling: 36\nBreaking: 36\nSpray: 36\nCalming: 36\nGlassdark: 36\nSounding: 36',
    week: '10: Firstday Middleday Lastday', eras: 'AC: 500', current: '512-06-15' },
];

// Assemble a calendar object from the dialog's five field strings, or null when any field
// can't parse (the dialog's validate). `current` is a strict fiction Y-M-D (era-display year,
// matching what formatEpochDays emits) — relatives make no sense while DEFINING "today".
// epochDay carries over from the active calendar so editing never shifts the anchor. Pure.
function buildCalendarFromFields(v, prevCal = activeCalendar()) {
  const months = parseCalMonths(v.months); if (months.error) return null;
  const week = parseCalWeek(v.week);       if (week.error) return null;
  const eras = parseCalEras(v.eras);       if (eras.error) return null;
  const draft = normalizeCalendar({
    id: prevCal?.id || 'custom', name: String(v.name || '').trim() || 'Calendar',
    epochDay: prevCal?.epochDay ?? 0,
    months: months.value, week: week.value, eras: eras.value, current: null,
  });
  if (!draft) return null;
  const m = String(v.current || '').trim().match(/^(-?\d+)-(\d+)-(\d+)$/);
  if (!m) return null;
  const ep = calToEpoch(draft.eras.length ? calYearFromEra(+m[1], draft) : +m[1], +m[2], +m[3], draft);
  if (ep == null) return null;
  return { ...draft, current: ep };
}

// THE one path for every root.calendar change: editing an active calendar's months is the same
// bijection hazard as activating one (#527). Zero-impact changes apply with a toast; nonzero shows the proportional
// confirm. pushUndo first: snapshot() carries root.calendar, so undo reverts atomically.
function applyCalendarChange(next) {
  const audit = auditCalendarSwitch(root, activeCalendar(), next);
  const impact = audit.changed.length + audit.broken.length;
  const commit = () => {
    pushUndo();
    root.calendar = next;
    markDirty(); render();
    if (typeof renderAgenda === 'function') renderAgenda();
    const bits = [];
    if (audit.changed.length) bits.push(audit.changed.length + ' date' + (audit.changed.length === 1 ? ' reads' : 's read') + ' differently');
    if (audit.broken.length) bits.push(audit.broken.length + ' unreadable');
    flashHint((next ? '✓ ' + (next.name || 'Calendar') + ' is this document\'s calendar' : '✓ Back to the regular calendar') + (bits.length ? '. ' + bits.join(', ') : ''));
  };
  if (!impact) { commit(); return; }
  openCalendarAuditConfirm(next, audit, commit);
}

// The proportional warning (P4: never a silent reinterpretation). Counts, the first few
// affected points, the honest guarantees, and outcome-named buttons. A second io-card
// state, like the doc switcher's delete confirm.
function openCalendarAuditConfirm(next, audit, onConfirm) {
  ioCard.innerHTML = '';
  // the house destructive-confirm recipes (openConfirmDialog): the warn/bad-tinted ⚠ icon,
  // the 13px msg body (a warning is CONTENT, never the 11px .io-hint helper voice), and a
  // DANGER proceed button — proceeding despite the warning is the "Keep my version" class.
  const head = document.createElement('div'); head.className = 'io-head';
  const ic = document.createElement('div'); ic.className = 'cmd-icon';
  ic.style.cssText = 'background:color-mix(in srgb,var(--bad) 14%,transparent);color:var(--bad)';
  setIcon(ic, { fa: 'fa-solid fa-triangle-exclamation', fb: '⚠' });
  const ttl = document.createElement('div'); ttl.className = 'io-title'; ttl.textContent = 'Check your dates';
  head.append(ic, ttl); ioCard.appendChild(head);

  const parts = [];
  if (audit.changed.length) parts.push(audit.changed.length + ' dated point' + (audit.changed.length === 1 ? '' : 's') + ' will read as a different day');
  if (audit.broken.length) parts.push(audit.broken.length + ' will be unreadable (kept as text, off the agenda until re-dated)');
  const p = document.createElement('p');
  p.style.cssText = 'font-size:13px;color:var(--muted);margin:-2px 0 10px;line-height:1.55';
  p.textContent = (next ? 'Under "' + (next.name || 'Calendar') + '": ' : 'Back on the regular calendar: ') + parts.join('; ') + '. Your points and their text are untouched, and undo reverses this.';
  ioCard.appendChild(p);
  const worst = [...audit.broken, ...audit.changed];
  const list = document.createElement('p');
  list.style.cssText = 'font-size:13px;color:var(--muted);margin:0 0 16px;line-height:1.55;white-space:pre-line';
  const cap = 5;
  list.textContent = worst.slice(0, cap).map(w => '• ' + (w.title || '(untitled)').slice(0, 60) + ' (' + w.key + ': ' + w.val + ')').join('\n');
  if (worst.length > cap) list.textContent += '\n+' + (worst.length - cap) + ' more';
  ioCard.appendChild(list);

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const cancelBtn = document.createElement('button'); cancelBtn.className = 'io-btn'; cancelBtn.textContent = 'Cancel';
  const okBtn = document.createElement('button'); okBtn.className = 'io-btn danger'; okBtn.textContent = next ? 'Use it anyway' : 'Remove it anyway';
  cancelBtn.addEventListener('click', closeIo);
  okBtn.addEventListener('click', () => { closeIo(); onConfirm(); });
  foot.append(cancelBtn, okBtn); ioCard.appendChild(foot);

  ioCancel = closeIo;
  ioReturnFocus = dialogReturnTarget();
  ioCard.setAttribute('aria-label', 'Check your dates');
  ioBack.classList.add('on');
  requestAnimationFrame(() => cancelBtn.focus());
}

// The campaign-clock advance menu (#527): "time passes" in the units a table actually uses.
// Rides the shared mt-colpanel menu chrome (the universal click/tap + Enter/Space door).
// Advancing `current` changes NO bijection — every stored absolute date keeps its meaning —
// so it deliberately skips the applyCalendarChange audit; it is its own undo step + flash.
// Arbitrary jumps go through "Set the date" (the dialog's Today field).
function showAdvanceMenu(anchorEl) {
  const cal = activeCalendar();
  if (!cal || !Number.isInteger(cal.current)) return;
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const advance = (n) => {
    pushUndo();
    root.calendar = { ...cal, current: cal.current + n };
    markDirty(); render();
    if (typeof renderAgenda === 'function') renderAgenda();
    flashHint('✓ ' + (n === 1 ? 'A day passes' : n + ' days pass') + '. Today is ' + calDayShort(cal.current + n) + ', ' + calComponents(cal.current + n).year);
  };
  addSection('Time passes');
  addItem('+1 day', { onApply: () => advance(1) });
  addItem('+3 days', { onApply: () => advance(3) });
  addItem('+1 week (' + cal.week.length + ' days)', { onApply: () => advance(cal.week.length) });
  addItem('Set the date…', { onApply: () => openCalendarDialog() });
  mtOpenMenu(panel, anchorEl);
}

function openCalendarDialog() {
  const cur = activeCalendar();
  const t = calendarToText(cur);
  // per-field previews (P4: the parse error names its line as you type). One preview language:
  // the shared .io-preview-note / .io-preview-bad pair the data-packs dialog defined — never
  // ad-hoc inline error ink (design-language: one recipe per meaning).
  const err = (msg) => '<span class="io-preview-bad">' + escHtml(msg) + '</span>';
  const ok  = (msg) => '<span class="io-preview-note">' + escHtml(msg) + '</span>';
  const monthsPrev = v => {
    const r = parseCalMonths(v);
    if (r.error) return err(r.error);
    const days = r.value.reduce((n, m) => n + m.days, 0);
    return ok(r.value.length + ' month' + (r.value.length === 1 ? '' : 's') + ', a ' + days + '-day year');
  };
  const weekPrev = v => {
    const r = parseCalWeek(v);
    if (r.error) return err(r.error);
    const w = r.value;
    const named = w.days.length;
    return ok(w.length + '-day week' + (named ? (named === w.length ? ', all named' : ', first ' + named + ' named (the rest show as Day ' + (named + 1) + '…)') : ''));
  };
  const erasPrev = v => {
    const r = parseCalEras(v);
    if (r.error) return err(r.error);
    if (!r.value.length) return ok('No era: years display as counted from year 1.');
    return ok(r.value.map(e => 'year 1 shows as ' + (1 + e.yearZero) + ' ' + e.name).join(' · '));
  };
  // "today" resolves against the DRAFT built from the other fields — the one line that
  // catches every year-anchor confusion before commit.
  const fieldVals = () => ({
    name: document.getElementById('io-fld-name')?.value || '',
    months: document.getElementById('io-fld-months')?.value || '',
    week: document.getElementById('io-fld-week')?.value || '',
    eras: document.getElementById('io-fld-eras')?.value || '',
    current: document.getElementById('io-fld-current')?.value || '',
  });
  const currentPrev = v => {
    const draft = buildCalendarFromFields({ ...fieldVals(), current: v });
    if (!draft) return err('Not a day in this calendar. Use Year-Month-Day, like the placeholder.');
    return ok('Today in this calendar: ' + calDayLabel(draft.current, draft));
  };
  const fillFields = (preset) => {
    for (const k of ['name', 'months', 'week', 'eras', 'current']) {
      const inp = document.getElementById('io-fld-' + k);
      if (inp) { inp.value = preset[k]; inp.dispatchEvent(new Event('input', { bubbles: false })); }
    }
  };
  openInsertDialog({
    icon: { fa: 'fa-solid fa-calendar-days', fb: '📅' },
    title: 'Custom calendar',
    guideId: 'custom-calendars',
    submitLabel: cur ? 'Save changes' : 'Use this calendar',
    fields: [
      { key: 'name', label: 'Calendar name', value: t.name, placeholder: 'Calendar of the Vale', required: true,
        chips: CAL_PRESETS.map(p => ({ label: p.label, title: 'Fill every field with this example calendar', insert: () => fillFields(p) })) },
      { key: 'months', label: 'Months, one per line', type: 'textarea', rows: 6, value: t.months, required: true,
        placeholder: 'Firstfrost: 30\nDeepwinter: 30\nThawing: 30', preview: monthsPrev },
      { key: 'week', label: 'Week', value: t.week, placeholder: 'Moonday Tilday Windday Seaday Hearthday Forgeday Restday',
        preview: weekPrev, hint: 'Day names, a bare length like 10, or "10: Sul Mol" to name only the first days. Blank keeps a 7-day week.' },
      { key: 'eras', label: 'Era, optional', type: 'textarea', rows: 2, value: t.eras, placeholder: 'AE: 1200', preview: erasPrev,
        hint: 'Name and offset: with "AE: 1200", year 4 displays as 1204 AE.' },
      { key: 'current', label: 'Today in this world', value: t.current, placeholder: '1204-04-12', required: true, preview: currentPrev,
        hint: 'The current day your dates and agenda count from. Advance it as time passes.' },
    ],
    validate: vals => buildCalendarFromFields(vals) != null,
    onSubmit: vals => { const next = buildCalendarFromFields(vals); if (next) applyCalendarChange(next); },
  });
  // Editing an ACTIVE calendar also offers removal (the same applyCalendarChange path, so
  // deactivation gets the same audit). House footer grammar: Cancel leads, the primary commit
  // sits last, and a DESTRUCTIVE config removal wears the io-btn danger recipe in between.
  if (cur) {
    const foot = ioCard.querySelector('.io-foot');
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'io-btn danger'; rm.textContent = 'Remove calendar';
    rm.title = 'Go back to the regular calendar';
    rm.addEventListener('click', () => { closeIo(); applyCalendarChange(null); });
    foot.insertBefore(rm, foot.querySelector('.io-btn.primary'));
  }
}

// ─── the Custom units dialog (SR-6 / #875) ───────────────────────────────────
// File → Custom units. Text-first authoring on the same openInsertDialog scaffold as the
// calendar/seq/pack dialogs: one declaration textarea, a live preview naming what parsed and
// what didn't (P4). The declared units feed the evalMath-family primitive convert(x, from, to)
// and stack on top of the built-in ratio table. Two preset chips are the format tutorial (P2).
const UNIT_PRESETS = [
  { label: 'Example: coins', text: 'cp\nsp = 10 cp\ngp = 10 sp\npp = 10 gp' },
  { label: 'Example: distances', text: 'league = 3 mi\npace = 30 in\nrod = 16.5 ft' },
];
function openUnitsDialog() {
  const err = (msg) => '<span class="io-preview-bad">' + escHtml(msg) + '</span>';
  const ok  = (msg) => '<span class="io-preview-note">' + escHtml(msg) + '</span>';
  const declsPrev = v => {
    const { value, warnings } = parseUnitDecls(v);
    const names = Object.keys(value);
    const parts = [];
    if (names.length) {
      const dims = new Set(names.map(n => value[n].dim)).size;
      parts.push(ok(names.length + ' unit' + (names.length === 1 ? '' : 's') + ' across ' + dims + ' dimension' + (dims === 1 ? '' : 's') + '. Use like {= convert(10, ' + names[0] + ', ' + (names[1] || names[0]) + ')}'));
    } else if (v.trim()) {
      parts.push(ok('No units yet. One name per line; "name = number unit" to relate them.'));
    }
    if (warnings.length) parts.push(err(warnings[0]));
    return parts.join(' ');
  };
  const fillDecls = (preset) => {
    const inp = document.getElementById('io-fld-decls');
    if (inp) { inp.value = preset.text; inp.dispatchEvent(new Event('input', { bubbles: false })); }
  };
  const hasUnits = root.units && typeof root.units === 'object' && Object.keys(root.units).length;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-arrow-right-arrow-left', fb: '⇄' },
    title: 'Custom units',
    guideId: 'custom-units',
    submitLabel: hasUnits ? 'Save changes' : 'Define units',
    fields: [
      { key: 'decls', label: 'Units, one per line', type: 'textarea', rows: 7, value: unitsToText(root.units),
        placeholder: 'cp\nsp = 10 cp\ngp = 10 sp\nleague = 3 mi', preview: declsPrev,
        chips: UNIT_PRESETS.map(p => ({ label: p.label, title: 'Fill the field with this example', insert: () => fillDecls(p) })),
        hint: 'A bare name is a new base unit. "name = number unit" relates it to a built-in (m, kg, l, s, and their friends) or an earlier line. Convert with {= convert(x, from, to)}; same-dimension only.' },
    ],
    onSubmit: vals => applyUnitsChange(vals.decls),
  });
  // Editing existing units also offers clearing them, the calendar dialog's footer grammar.
  if (hasUnits) {
    const foot = ioCard.querySelector('.io-foot');
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'io-btn danger'; rm.textContent = 'Clear units';
    rm.title = 'Remove every custom unit (the built-in ones stay)';
    rm.addEventListener('click', () => { closeIo(); applyUnitsChange(''); });
    foot.insertBefore(rm, foot.querySelector('.io-btn.primary'));
  }
}
// THE one path for every root.units change: parse, snapshot for undo, store the resolved table
// (or clear when empty), re-render so every convert() pill recomputes, and flash the outcome.
function applyUnitsChange(text) {
  const { value } = parseUnitDecls(text);
  const names = Object.keys(value);
  pushUndo();
  root.units = names.length ? Object.assign({}, value) : undefined;
  markDirty(); render();
  flashHint(names.length ? '✓ ' + names.length + ' custom unit' + (names.length === 1 ? '' : 's') + ' defined' : '✓ Custom units cleared');
}

// ─── inline date-picker calendar ─────────────────────────────────────────────
// A reusable month calendar bound to a date text input. The caret stays in the
// field; ArrowDown moves focus into the grid; arrows navigate; Enter/click picks
// → writes the ISO date back and returns the caret to the field. Day cells act on
// mousedown+preventDefault (the caret invariant) so clicking never blurs the field.
// role="grid" + roving tabindex for accessibility. Returns { el, sync, focusGrid }.
const CAL_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const CAL_DOW = ['Su','Mo','Tu','We','Th','Fr','Sa'];
const CAL_DOW_FULL = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
// Property keys that hold a date — these get the inline calendar in the props dialog.
const DATE_KEYS = new Set(['due', 'start']);

function buildDatePicker(opts) {
  const onPick = opts.onPick || (() => {});
  const onEscape = opts.onEscape || (() => {});
  let view, sel, focusEp;
  const init = opts.initialEpoch;
  view = init != null ? init : dueDateToday();
  sel = init != null ? init : null;
  focusEp = init != null ? init : dueDateToday();

  const el = document.createElement('div'); el.className = 'cal';
  const head = document.createElement('div'); head.className = 'cal-head';
  const prev = document.createElement('span'); prev.className = 'cal-nav'; prev.textContent = '‹';
  prev.setAttribute('role', 'button'); prev.setAttribute('tabindex', '0'); prev.setAttribute('aria-label', 'Previous month');
  const title = document.createElement('div'); title.className = 'cal-title'; title.setAttribute('aria-live', 'polite');
  const next = document.createElement('span'); next.className = 'cal-nav'; next.textContent = '›';
  next.setAttribute('role', 'button'); next.setAttribute('tabindex', '0'); next.setAttribute('aria-label', 'Next month');
  head.append(prev, title, next);

  // #527: the picker asks the label cores (fiction weekday headers, month title, day numbers,
  // spoken aria) and lays out in the active week's column count. Every Gregorian arm stays
  // byte-identical to the plain Gregorian output; the CSS var is set only under a fiction.
  const cols = calWeekLen();
  if (activeCalendar()) {
    el.style.setProperty('--cal-cols', String(cols));
    el.classList.toggle('cal-wide', cols > 8);
  }
  // #1821: a role=row outside its grid is an orphan (axe aria-required-parent). Hidden like its .cv-dow and
  // .agc-dow siblings: every day cell already speaks its full weekday through calDayLabel.
  const dow = document.createElement('div'); dow.className = 'cal-dow'; dow.setAttribute('aria-hidden', 'true');
  calWeekHeads().forEach(hd => { const s = document.createElement('span'); s.textContent = hd.short; dow.appendChild(s); });

  const grid = document.createElement('div'); grid.className = 'cal-grid'; grid.setAttribute('role', 'grid'); grid.setAttribute('aria-label', 'Choose a date');
  el.append(head, dow, grid);

  function renderGrid() {
    title.textContent = calMonthTitle(view);
    const vc = calComponents(view);   // the shown month's (month, year) — the in-month test
    const today = dueDateToday();
    grid.innerHTML = '';
    let row;
    calendarMonthGrid(view).forEach((ep, i) => {
      if (i % cols === 0) { row = document.createElement('div'); row.className = 'cal-week'; row.setAttribute('role', 'row'); grid.appendChild(row); }
      const cc = calComponents(ep);
      const cell = document.createElement('div');
      cell.className = 'cal-day' + (cc.month !== vc.month || cc.year !== vc.year ? ' oom' : '') + (ep === sel ? ' sel' : '') + (ep === today ? ' today' : '');
      cell.textContent = String(cc.day);
      cell.dataset.ep = String(ep);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('tabindex', ep === focusEp ? '0' : '-1');
      cell.setAttribute('aria-label', calDayLabel(ep) + (ep === today ? ' (today)' : ''));
      if (ep === sel) cell.setAttribute('aria-selected', 'true');
      row.appendChild(cell);
    });
  }
  function moveFocus(ep) { focusEp = ep; view = ep; renderGrid(); grid.querySelector(`[data-ep="${ep}"]`)?.focus(); }
  function navMonth(delta) { view = addMonths(view, delta); focusEp = addMonths(focusEp, delta); renderGrid(); }
  function pick(ep) { sel = ep; view = ep; focusEp = ep; renderGrid(); onPick(ep); }

  grid.addEventListener('mousedown', e => { const cell = e.target.closest('.cal-day'); if (!cell) return; e.preventDefault(); pick(+cell.dataset.ep); });
  grid.addEventListener('keydown', e => {
    const cur = focusEp; let nx = null;   // #527: a row is one week of THIS calendar (cols = 7 under Gregorian)
    if (e.key === 'ArrowRight') nx = cur + 1;
    else if (e.key === 'ArrowLeft') nx = cur - 1;
    else if (e.key === 'ArrowDown') nx = cur + cols;
    else if (e.key === 'ArrowUp') nx = cur - cols;
    else if (e.key === 'Home') nx = cur - calComponents(cur).weekday;
    else if (e.key === 'End') nx = cur + (cols - 1 - calComponents(cur).weekday);
    else if (e.key === 'PageUp') nx = addMonths(cur, -1);
    else if (e.key === 'PageDown') nx = addMonths(cur, 1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(cur); return; }
    else if (e.key === 'Escape') { e.preventDefault(); onEscape(); return; }
    else return;
    e.preventDefault(); moveFocus(nx);
  });
  prev.addEventListener('mousedown', e => { e.preventDefault(); navMonth(-1); });
  next.addEventListener('mousedown', e => { e.preventDefault(); navMonth(1); });
  prev.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navMonth(-1); } });
  next.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navMonth(1); } });

  renderGrid();
  return {
    el,
    sync(ep) { sel = ep != null ? ep : null; if (ep != null) { view = ep; focusEp = ep; } else { focusEp = dueDateToday(); view = dueDateToday(); } renderGrid(); },
    focusGrid() { (grid.querySelector(`[data-ep="${focusEp}"]`) || grid.querySelector('.cal-day'))?.focus(); },
  };
}

// Wire an inline calendar to a date text input. The calendar lives in `host` and
// shows while host has focus AND isDate() is true; picking writes the ISO date to
// the input (firing 'input' so the field's own listeners update) and refocuses it.
function attachDateCalendar(input, host, isDate, onPicked) {
  isDate = isDate || (() => true);
  const picker = buildDatePicker({
    initialEpoch: parseDueDate(input.value.trim()),
    onPick: ep => { input.value = formatEpochDays(ep); input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); if (onPicked) onPicked(ep); },
    onEscape: () => input.focus(),
  });
  host.appendChild(picker.el);
  const open = () => {
    if (isDate() && host.contains(document.activeElement)) {
      const wasOpen = host.classList.contains('cal-open');
      host.classList.add('cal-open');
      if (!wasOpen) requestAnimationFrame(() => picker.el.scrollIntoView({ block: 'nearest' }));
    } else host.classList.remove('cal-open');
  };
  const sync = () => picker.sync(parseDueDate(input.value.trim()));
  input.addEventListener('focus', () => { sync(); open(); });
  input.addEventListener('input', () => { sync(); open(); });
  host.addEventListener('focusin', open);
  // Defer the close check: navigating the grid rebuilds it (innerHTML), which
  // transiently blurs the focused cell to <body> before re-focusing the new one.
  // Checking synchronously would close the calendar mid-navigation; on the next
  // tick focus is back inside the host, so only a genuine focus-leave closes it.
  host.addEventListener('focusout', () => { setTimeout(() => { if (!host.contains(document.activeElement)) host.classList.remove('cal-open'); }, 0); });
  input.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && isDate()) { e.preventDefault(); host.classList.add('cal-open'); picker.focusGrid(); } });
  return { refresh: open, sync };
}

// ── #1506: a dialog Save that REFUSES ───────────────────────────────────────────────────────────
// A Save that stays ENABLED and refuses on press must say so, as the typed door (flashHint) and
// builderFormApply already do for the same failure (P1, P4).
//
// NOT a live region on the preview. A preview re-renders on every keystroke, so a polite region
// there is a stream of interruptions (UXP-281, #1184). A refusal is one discrete action, which is
// what announce() is for.
//
// openInsertDialog and openVarDialog DISABLE their commit (a visible state), but Enter in a field
// still reaches their submit, so that path refuses through here too (#1777).
function refuseDialogSave(input, why) {
  announce(why);                                    // P4: a failed action is an event, not a state
  if (input) {
    // the field focus is about to land on says so on arrival, which is what makes the focus
    // move mean something
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
  return false;                                     // callers `return refuseDialogSave(...)`
}
// A field stops claiming to be invalid the moment it is not. Without this the attribute is a stale
// lie the next time focus lands there.
function markFieldInvalid(input, bad) {
  if (!input) return;
  if (bad) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}
// #1506: the inline message under a field is NAMED, like the io-preview divs (UXP-281).
// `role="group"` is load-bearing: a bare <div> maps to `generic`, and ARIA-in-HTML prohibits naming
// on generic. No aria-live here either, for UXP-281's reason.
function nameFieldPreview(el, label) {
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Preview: ' + label);
}

// ─── schedule dialog ─────────────────────────────────────────────────────────
// A two-field dialog for setting / clearing the "start" and "due" properties — a
// point can carry a start→due range. Each field accepts YYYY-MM-DD, "today",
// "today+N", "today-N", "tomorrow"; blank clears that date. Each field carries an
// inline calendar (see attachDateCalendar) shown while the field is focused.
const DUE_ICON = { fa: 'fa-solid fa-calendar-day', fb: '📅' };

function openDueDateDialog(nodeId, targets = null, focusKey = 'due') {
  const node = targets ? targets[0] : nodeById(nodeId);
  if (!node) return;
  const applyList = targets || [node];   // bulk: apply the saved dates to every selected point
  const propVal = k => ((node.props || []).find(p => p.key.toLowerCase() === k) || {}).val || '';
  const startInit = propVal('start');
  const dueInit   = propVal('due') || (startInit ? '' : formatEpochDays(dueDateToday()));
  const repeatInit = propVal(REPEAT_KEY);

  // UXP-247: head, footer, cancel and the shell globals come from the shared shell. A date row with
  // an inline day picker is exactly the kind of body the shell is meant to allow, rather than
  // forcing it through a fixed field vocabulary.
  const _shell = openDialogShell({
    icon: DUE_ICON, title: 'Schedule', guideId: 'dates',
    // keyed by the point, so a half-typed repeat phrase comes back to THAT task
    draftKey: 'due-dialog:' + nodeId,
    seeds: { start: String(startInit || ''), due: String(dueInit || ''), repeat: String(repeatInit || '') },
  });

  const wrap = document.createElement('div'); wrap.style.cssText = 'padding:6px 16px 12px;display:flex;flex-direction:column;gap:12px';

  // One labelled date field with a live preview. Returns { inp, valid() }.
  function dateField(labelText, initVal, ariaLabel, onDayPick) {
    const f = document.createElement('div');
    const lbl = document.createElement('div');
    lbl.style.cssText = 'font-size:10px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:4px';
    lbl.textContent = labelText;
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'props-input val-in';
    inp.style.cssText = 'width:100%;box-sizing:border-box';
    inp.value = initVal;
    inp.placeholder = 'YYYY-MM-DD, today, today+7…';
    inp.setAttribute('aria-label', ariaLabel);
    const preview = document.createElement('div');
    preview.style.cssText = 'font-size:11px;color:var(--muted);margin-top:5px;min-height:16px';
    function updatePreview() {
      const v = inp.value.trim();
      if (!v) { markFieldInvalid(inp, false); preview.style.color = 'var(--muted)'; preview.textContent = 'Leave blank to clear'; return; }
      const ep = parseDueDate(v);
      markFieldInvalid(inp, ep === null);   // #1506: never a stale claim on the next focus landing
      if (ep === null) { preview.style.color = 'var(--bad)'; preview.textContent = 'Not a valid date. ' + dateFormsHint(); return; }
      const df = formatDueDate(ep);
      preview.style.color = df.state === 'overdue' ? 'var(--bad)' : df.state === 'today' ? 'var(--ok)' : 'var(--muted)';
      preview.textContent = df.label + ' · ' + df.iso;
    }
    nameFieldPreview(preview, labelText);   // #1506
    inp.addEventListener('input', updatePreview);
    updatePreview();
    f.append(lbl, inp, preview);
    // inline calendar — always a date field here, so isDate is implicitly true
    attachDateCalendar(inp, f, null, onDayPick);
    return { f, inp, valid: () => { const v = inp.value.trim(); return !v || parseDueDate(v) !== null; } };
  }

  // Picking a calendar day COMMITS-AND-CLOSES when the OTHER field is empty (the common
  // single-date case). With both dates in play (a range), a day-pick only writes the field,
  // so range editing keeps its explicit Save (#418).
  const startF = dateField('Start', startInit, 'Start date', () => { if (!dueF.inp.value.trim()) save(); });
  const dueF   = dateField('Due',   dueInit,   'Due date',   () => { if (!startF.inp.value.trim()) save(); });
  wrap.append(startF.f, dueF.f);

  // Repeat field (#462): a recurrence phrase. Blank = one-off (the default). A live preview
  // describes what parseRepeat understood, so the tiny grammar teaches itself (P2/P4).
  const repeatF = (() => {
    const f = document.createElement('div');
    const lbl = document.createElement('div');
    lbl.style.cssText = 'font-size:10px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:4px';
    lbl.textContent = 'Repeat';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'props-input val-in';
    inp.style.cssText = 'width:100%;box-sizing:border-box';
    inp.value = repeatInit;
    inp.placeholder = 'every week, every Monday, monthly on the 1st…';
    inp.setAttribute('aria-label', 'Repeat schedule');
    const preview = document.createElement('div');
    preview.style.cssText = 'font-size:11px;color:var(--muted);margin-top:5px;min-height:16px';
    function updatePreview() {
      const v = inp.value.trim();
      if (!v) { markFieldInvalid(inp, false); preview.style.color = 'var(--muted)'; preview.textContent = 'Leave blank for a one-off task'; return; }
      const desc = parseRepeat(v);
      markFieldInvalid(inp, !desc);   // #1506
      if (!desc) { preview.style.color = 'var(--bad)'; preview.textContent = 'Not a repeat phrase. Try "every week", "every Monday" or "monthly on the 1st".'; return; }
      // #1504: a repeat advances a DATE. With neither field filled there is nothing to advance
      // from, so the recurrence would end silently at the first completion. Say it HERE, while
      // both dates are still on screen and one keystroke away, instead of promising a rollover
      // this schedule cannot deliver (P4).
      if (repeatIsDateless(startF.inp.value, dueF.inp.value)) {
        preview.style.color = 'var(--warn)';
        preview.textContent = '⟳ ' + describeRepeat(desc) + '. No date to advance from: add a due or start date above, or it will not come back.';
        return;
      }
      preview.style.color = 'var(--muted)';
      preview.textContent = '⟳ ' + describeRepeat(desc) + '. Advances when you complete it.';
    }
    nameFieldPreview(preview, 'Repeat');   // #1506
    inp.addEventListener('input', updatePreview);
    updatePreview();
    f.append(lbl, inp, preview);
    return { f, inp, valid: () => { const v = inp.value.trim(); return !v || parseRepeat(v) !== null; }, update: updatePreview };
  })();
  wrap.append(repeatF.f);
  // The warning depends on the OTHER two fields, so it has to re-run when they change -- typing a
  // due date must clear it, and clearing one must bring it back.
  startF.inp.addEventListener('input', () => repeatF.update());
  dueF.inp.addEventListener('input', () => repeatF.update());
  ioCard.appendChild(wrap);

  // UXP-246 draft survival, wired through the shell once the fields it writes into exist.
  _shell.wireDraft(
    () => ({ start: startF.inp.value, due: dueF.inp.value, repeat: repeatF.inp.value }),
    v => { startF.inp.value = v.start ?? ''; dueF.inp.value = v.due ?? ''; repeatF.inp.value = v.repeat ?? ''; });
  const _cancelDue = _shell.close;

  _shell.mountFooter([
    { key: 'cancel', role: 'dismiss', label: 'Cancel' },
    { key: 'save', role: 'commit', label: 'Save', onClick: () => save() },
  ]);

  function save() {
    // #1506: each refusal leads with the OUTCOME ("Not saved"), then the same sentence the field
    // already shows, so the press and the preview cannot tell different stories.
    if (!startF.valid()) return refuseDialogSave(startF.inp, 'Not saved. Start date is not a valid date. ' + dateFormsHint());
    if (!dueF.valid())   return refuseDialogSave(dueF.inp,   'Not saved. Due date is not a valid date. ' + dateFormsHint());
    if (!repeatF.valid()) return refuseDialogSave(repeatF.inp,
      'Not saved. That is not a repeat phrase. Try "every week", "every Monday" or "monthly on the 1st".');
    pushUndo();
    const sv = startF.inp.value.trim(), dv = dueF.inp.value.trim(), rv = repeatF.inp.value.trim();
    for (const t of applyList) {
      setDateProp(t, 'start', sv);   // blank clears that date (setDateProp drops the key)
      setDateProp(t, 'due',   dv);
      setDateProp(t, REPEAT_KEY, rv); // blank clears the recurrence
    }
    markDirty(); render();
    if (agendaOpen) renderAgenda();
    delete _insertDrafts['due-dialog:' + nodeId];   // UXP-246: committed
    closeIo();
  }
  [startF.inp, dueF.inp, repeatF.inp].forEach(inp => inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
    if (e.key === 'Escape') { e.preventDefault(); _cancelDue(); }   // the shell's close: keeps the draft
  }));
  // #1777: a start or repeat chip opens on the field it was clicked to change; any other door on Due
  const first = (focusKey === 'start' ? startF : focusKey === REPEAT_KEY ? repeatF : dueF).inp;
  requestAnimationFrame(() => { first.select(); first.focus(); });
}

// ─── outline constraint / lint dialog (F2) ───────────────────────────────────
const CHECK_ICON = { fa: 'fa-solid fa-clipboard-check', fb: '✓' };   // #413: the Check verb's own identity — door, dialog and bullet-menu row agree; the check FAMILY stays the task pair's

// Edit a point's `check` constraint with a live preview that runs evalCheck against
// THIS point's children + own props. Save writes the `check` property; clearing it
// removes the check. Reached by /check, the bullet menu, or clicking the chip —
// mirrors the dates feature. Zero new syntax: the value is the existing evalMath
// language + B1 aggregation.
function openCheckDialog(nodeId, targets = null, prefill = '') {
  const node = targets ? targets[0] : nodeById(nodeId);
  if (!node) return;
  const applyList = targets || [node];   // captured in onSubmit's closure — no global race with closeIo
  // #1281 check door: a caller may seed a fresh check (the + Check affordance prefills `sum(KEY) <= `,
  // so the user supplies only the threshold). An EXISTING check always wins, so the door never
  // overwrites one the user already wrote.
  const cur = checkExprOf(node) || prefill;
  // a node mirror whose `check` is the typed expr, for the live preview
  const previewNode = expr => ({
    props: [...(node.props || []).filter(p => p.key.trim().toLowerCase() !== CHECK_KEY), { key: CHECK_KEY, val: expr }],
    children: node.children,
  });
  openInsertDialog({
    icon: CHECK_ICON,
    guideId: 'check',   // #466
    title: 'Check',
    submitLabel: 'Save',
    fields: [
      { key: 'expr', label: 'Constraint', value: cur,
        placeholder: 'e.g. sum(cost) <= budget',
        chips: [
          { label: 'sum( )',   insert: el => insertAndSelect(el, 'sum(', 'prop', ')') },
          { label: 'count( )', insert: el => insertAndSelect(el, 'count(', 'prop', ')') },
          { label: '<=',       insert: ' <= ' },
          { label: '==',       insert: ' == ' },
          { label: 'and( )',   insert: el => insertAndSelect(el, 'and(', 'test, test', ')') },
          { label: 'count("")', insert: el => insertAndSelect(el, 'count("', 'is:todo', '")') },
          { label: 'words( )',  insert: el => insertAndSelect(el, 'words(', 'subtree', ')') },
          ...propKeyChips(),   // #1281: pick a property key, never type it
        ],
        hint: 'A true/false test over this point and its children. Must contain a comparison (> >= < <= == !=); a bare value is not a test. Point it at numbers or at your words: count("#claim -has:footnote") == 0 flags a claim with no source, words(subtree) >= 500 checks length. Combine with and/or/not, see the concept guide. e.g. sum(cost) <= budget',
        preview: expr => {
          const v = (expr || '').trim();
          if (!v) return '<span style="color:var(--muted)">Leave blank to remove the check.</span>';
          // The live map, not the render snapshot, which a filter showing no rows leaves stale (#1581).
          const vars = collectVars();
          const verdict = evalCheck(previewNode(v), vars);
          const expanded = escHtml(expandAggExpr(v, node));
          if (verdict === 'pass') return `<span style="color:var(--ok)">✓ passes</span> <span style="color:var(--muted)">· ${expanded}</span>`;
          if (verdict === 'fail') return `<span style="color:var(--bad)">✗ fails</span> <span style="color:var(--muted)">· ${expanded}</span>`;
          const scope = Object.assign(Object.create(null), vars, nodePropVars(node));
          const why = mathErrorReason(expandAggExpr(v, node), scope);
          const reason = mathReasonPhrase(why, expandAggExpr(v, node)) || 'a syntax error';
          return `<span style="color:var(--warn)">⚠ can’t evaluate</span> <span style="color:var(--muted)">· ${reason}</span>`;
        },
      },
    ],
    validate: () => true, // empty clears; a non-empty invalid value renders as an error chip (the {…} escape-hatch rule)
    onSubmit: v => {
      pushUndo();
      const expr = (v.expr || '').trim();
      for (const t of applyList) setCheckProp(t, expr);  // shared with the /check:expr path
      markDirty(); render();
    },
  });
}

// ─── aliases dialog ──────────────────────────────────────────────────────────
const ALIAS_ICON = { fa: 'fa-solid fa-tag', fb: '🏷' };

// Edit a point's alternate names (the reserved `aliases` property, comma-separated).
// Reached by /alias, the bullet menu, or clicking the alias chip — mirrors the
// dates/check dialogs. Empty input removes the property (clearing deletes, like the
// note editor). Aliases broaden link-picker + unlinked-reference MATCHING only; the
// link still renders the canonical title. Zero new syntax.
function openAliasDialog(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  // Rides the shared openInsertDialog harness. setAliasProp stays the shared core (blank clears the
  // property). The name + signature are kept (called by the alias chip, the bullet menu, and the /alias path).
  openInsertDialog({
    icon: ALIAS_ICON,
    guideId: 'aliases',
    title: 'Aliases',
    submitLabel: 'Save',
    fields: [{
      key: 'aliases',
      label: 'Aliases (comma-separated)',
      value: aliasesOf(node).join(', '),
      placeholder: 'e.g. wyrm, drake',
      hint: 'Alternate names so links and mentions find this point. The link still shows its title.',
    }],
    validate: () => true,
    onSubmit: v => { pushUndo(); setAliasProp(node, v.aliases); markDirty(); render(); },
  });
}

// ─── templates ─────────────────────────────────────────────────────────────────
// Save a point's subtree as a named, reusable template (doc-level config on
// root.templates), then stamp fresh copies elsewhere via the /template picker.
const TEMPLATE_ICON = { fa: 'fa-solid fa-stamp', fb: '⧉' };   // #412: template wears its own glyph; fa-clone is deck-only (DL §1 one-glyph-one-meaning)

// Save-as-template door (bullet menu): name dialog defaulting to the point's text.
function openSaveTemplateDialog(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  const dflt = (textForDisplay(node) || '').split('\n')[0].trim().slice(0, 40);
  const exists = name => isSavedTemplateName(name);
  openInsertDialog({
    icon: TEMPLATE_ICON,
    title: 'Save as template',
    submitLabel: 'Save',
    fields: [
      { key: 'name', label: 'Template name', placeholder: 'e.g. Weekly review', value: dflt,
        hint: 'Saving over an existing name updates that template.' },
    ],
    validate: v => !!v.name,
    onSubmit: v => {
      const name = v.name.trim();
      const updating = exists(name);
      pushUndo();
      root.templates = upsertTemplate(root.templates, name, deepCloneNodeNewIds(node));
      markDirty();
      flashHint(`${updating ? 'Updated' : 'Saved'} template “${name}” (${ptsLabel(countPoints(node))})`);
    },
  });
}
function isSavedTemplateName(name) { return !!findTemplate(mergedTemplates(), name); }   // #583: a name colliding with a pack template is flagged too (the doc save shadows it)

// #518: "Add to data pack" — capture a subtree into a shareable pack (the authoring lever). It
// mirrors "Save as template" but the destination is a PACK's templates array, not the document's,
// so a whole game system (a sheet + an oracle + a deck) can be built as points and exported as one
// .json. Two fields: the template name + the pack name. An existing pack name ADDS to that pack; a
// new pack name creates one (the same collision-updates contract as Save-as-template). The subtree
// is deep-cloned with fresh ids, so its pills (incl. a stateful deck) ride the pack correctly.
function openAddToPackDialog(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  const dfltTpl = (textForDisplay(node) || '').split('\n')[0].trim().slice(0, 40);
  const packNames = (root.plugins || []).map(packLabel).filter(n => n && n !== '(unnamed)');
  const packHint = packNames.length
    ? `Existing packs: ${packNames.join(', ')}. A new name starts a new pack.`
    : 'This starts your first pack. Export it from File then Reusable packs to share.';
  openInsertDialog({
    icon: TEMPLATE_ICON,
    title: 'Add to a pack',
    submitLabel: 'Add',
    fields: [
      { key: 'tpl',  label: 'Template name', placeholder: 'e.g. Character sheet', value: dfltTpl,
        hint: 'How this subtree is listed in the pack, and in the /template picker.' },
      { key: 'pack', label: 'Pack name', placeholder: 'e.g. My game system',
        hint: packHint },
    ],
    validate: v => !!(v.tpl && v.tpl.trim() && v.pack && v.pack.trim()),
    onSubmit: v => {
      const tplName = v.tpl.trim(), packName = v.pack.trim();
      // find an existing pack by its display label, else create one
      let pack = (root.plugins || []).find(p => packLabel(p) === packName);
      pushUndo();
      if (!pack) { pack = newPluginPack(packName); root.plugins = [...(root.plugins || []), pack]; }
      root.plugins = upsertPackTemplate(root.plugins, pack.id, tplName, deepCloneNodeNewIds(node));
      markDirty();
      flashHint(`Added “${tplName}” to pack “${packName}” (${ptsLabel(countPoints(node))})`);
    },
  });
}

// /template door: a picker dialog listing saved templates; click stamps one here.
function openTemplatePicker(nodeId) {
  const list = mergedTemplates();   // #583: pack templates + doc templates (doc wins on a name tie)
  ioCard.innerHTML = '';

  const head = document.createElement('div'); head.className = 'io-head';
  const ic = document.createElement('div'); ic.className = 'cmd-icon accent';
  setIcon(ic, TEMPLATE_ICON);
  const ttl = document.createElement('div'); ttl.className = 'io-title';
  ttl.textContent = 'Stamp a template';
  // #1144: the GUIDE entry id is 'templates', not 'template'. openGuide matches on the entry id
  // alone (no covers fallback), so a near-miss silently opened the first entry, Shortcuts.
  head.append(ic, ttl); dialogHelp(head, 'templates'); ioCard.appendChild(head);

  if (!list.length) {
    const empty = document.createElement('p');
    empty.style.cssText = 'font-size:13px;color:var(--muted);margin:-2px 0 14px;line-height:1.55';
    empty.textContent = 'No templates yet. Save a point as a template from its bullet menu, then stamp copies here.';
    ioCard.appendChild(empty);
  } else {
    const tlist = document.createElement('div'); tlist.className = 'tpl-list';
    list.forEach(tpl => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button');
      pick.className = 'tpl-pick'; pick.type = 'button';
      pick.setAttribute('aria-label', `Stamp template ${tpl.name}${tpl._pack ? ' (from a data pack)' : ''}`);
      const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = tpl.name;
      // #583: a pack template reads with a small "pack" badge so it's clear where it came from
      // (and, below, has no Forget button — it's managed in the data-pack manager, not here).
      if (tpl._pack) { const badge = document.createElement('span'); badge.className = 'tpl-pack-badge'; badge.textContent = 'pack'; nm.append(' ', badge); }
      const cnt = document.createElement('span'); cnt.className = 'tpl-count';
      cnt.textContent = ptsLabel(countPoints(tpl.node));
      pick.append(nm, cnt);
      pick.addEventListener('click', () => { closeIo(); stampTemplate(nodeId, tpl.name); });
      row.append(pick);
      if (!tpl._pack) {   // only a DOCUMENT template can be forgotten here (writes stay doc-only)
        const del = document.createElement('button');
        del.className = 'io-btn xsm'; del.type = 'button';
        setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' });
        del.title = 'Forget'; del.setAttribute('aria-label', `Forget template ${tpl.name}`);
        del.addEventListener('click', () => {
          pushUndo();
          root.templates = removeTemplate(root.templates, tpl.name);
          markDirty();
          flashHint(`Forgot template “${tpl.name}”`);
          openTemplatePicker(nodeId); // re-render the picker in place
        });
        row.append(del);
      }
      tlist.appendChild(row);
    });
    ioCard.appendChild(tlist);
  }

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', closeIo);
  foot.append(closeBtn); ioCard.appendChild(foot);
  ioCancel = closeIo;

  if (!ioBack.classList.contains('on')) ioReturnFocus = dialogReturnTarget(); // in-place re-render keeps the original return target (UXP-81)
  ioCard.setAttribute('aria-label', 'Stamp a template');
  ioBack.classList.add('on');
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || closeBtn).focus(); });
}

// ─── data-pack manager (#487) ──────────────────────────────────────────────────
// The front door for declarative data packs (root.plugins + mergePackRules + packVarDefs).
// Two in-place views in one
// io-card: a LIST (each pack: enable toggle · name · Edit · Remove) with New / Import / Export in
// the footer, and an EDIT view (name + a rules textarea + a vars textarea, live-validated).
// Every mutation writes root.plugins + markDirty() so the _varsVer-cached collectRules/collectVars
// pick it up on the next render. Packs are pure DATA (parseRules + evalMath), so the code-execution
// gate (plugins-direction.md) stays intact — this adds no new authoring syntax.
const PACK_ICON = { fa: 'fa-solid fa-circle-nodes', fb: '📦' };  // in-subset glyph (a connected set of rules/vars); fb only if FA fails to load
let _packEditId = null; // when set, the manager shows the edit view for this pack id
let _packDraft = null;  // BUG-1: a NEW pack lives here (in memory) until first Save — never persisted
                        // on root.plugins until the user commits, so "New pack → Back" leaves no junk.
let _packFocusId = null; // UX-1: the pack whose row control to re-focus after an in-place re-render
// UXP-244: unsaved editor input, keyed by pack id, so dismissing the editor does not destroy what
// you typed. The rule captureDraft / journalDraft / chronicleDraft / _builderFormDrafts keep: a
// draft survives close and reopen, and is cleared only by a successful Save. It holds TEXT, never a
// pack: root.plugins is untouched until you commit, so "New pack -> Back leaves no junk" holds.
const _packDrafts = {};
// Set by buildPackEditView to read its live fields; null while the list view is up. Both exits
// (the Back button and ioCancel, which Escape and the backdrop route through) stash through this,
// so no dismissal path can quietly skip the draft.
let _packReadFields = null;
// Which slot a pack's draft lives in. A SAVED pack keys by its own id. An uncommitted new pack
// keys by a constant, because "+ New pack" mints a fresh id on every click: keying by that id would
// file the draft under an identifier that never comes back, so the store would faithfully keep
// every draft and restore none of them.
const PACK_NEW_DRAFT_KEY = '(new)';
function packDraftKey(pack) {
  if (!pack) return PACK_NEW_DRAFT_KEY;
  return (_packDraft && pack.id === _packDraft.id) ? PACK_NEW_DRAFT_KEY : pack.id;
}
function stashPackDraft() {
  if (!_packReadFields) return;
  const p = packUnderEdit();
  if (!p) return;
  const key = packDraftKey(p);
  const draft = packDraftFrom(_packReadFields(), p);
  if (draft) _packDrafts[key] = draft; else delete _packDrafts[key];
}

// Resolve the pack under edit — the in-memory draft (a fresh New pack) or one on root.plugins.
function packUnderEdit() {
  if (_packDraft && _packDraft.id === _packEditId) return _packDraft;
  return (root.plugins || []).find(x => x.id === _packEditId) || null;
}

function openDataPackManager() {
  ioCard.innerHTML = '';
  const head = document.createElement('div'); head.className = 'io-head';
  const ic = document.createElement('div'); ic.className = 'cmd-icon accent'; setIcon(ic, PACK_ICON);
  const ttl = document.createElement('div'); ttl.className = 'io-title';
  ttl.textContent = _packEditId ? 'Edit pack' : 'Reusable packs';
  head.append(ic, ttl); dialogHelp(head, 'datapacks'); ioCard.appendChild(head);

  if (_packEditId) buildPackEditView(); else buildPackListView();

  if (!ioBack.classList.contains('on')) ioReturnFocus = dialogReturnTarget(); // in-place re-render keeps the return target (UXP-81)
  // UXP-244: stash what was typed BEFORE dropping the in-memory pack. _packDraft is the unsaved
  // pack shell (which must not be persisted — BUG-1); _packDrafts holds the typed text (which must
  // not be lost). Dropping one must not lose the other.
  ioCancel = () => { stashPackDraft(); _packEditId = null; _packDraft = null; closeIo(); };
  ioCard.setAttribute('aria-label', _packEditId ? 'Edit pack' : 'Reusable packs');
  ioBack.classList.add('on');
}

function buildPackListView() {
  _packReadFields = null;   // UXP-244: no edit fields on screen; nothing for stashPackDraft to read
  const list = root.plugins || [];
  if (!list.length) {
    const empty = document.createElement('p');
    empty.style.cssText = 'font-size:13px;color:var(--muted);margin:-2px 0 14px;line-height:1.55';
    empty.textContent = 'No packs yet. A pack bundles your text generators and variables to reuse across the document. Create one, or import a pack file.';
    ioCard.appendChild(empty);
  } else {
    const plist = document.createElement('div'); plist.className = 'tpl-list';
    list.forEach(p => {
      const row = document.createElement('div'); row.className = 'tpl-row pack-row'; row.dataset.packId = p.id;
      // enable toggle (a real checkbox — keyboard + AT operable)
      const tog = document.createElement('input'); tog.type = 'checkbox'; tog.className = 'pack-toggle';
      tog.checked = pluginPackActive(p);
      tog.setAttribute('aria-label', `${pluginPackActive(p) ? 'Disable' : 'Enable'} pack ${packLabel(p)}`);
      tog.addEventListener('change', () => {
        pushUndo(); root.plugins = togglePluginPack(root.plugins, p.id); markDirty(); render();
        flashHint(`${tog.checked ? 'Enabled' : 'Disabled'} pack “${packLabel(p)}”`);
        _packFocusId = p.id; openDataPackManager(); // UX-1: keep focus on this row after the re-render
      });
      // name (dimmed when disabled) — clicking it edits, like the template picker's pick
      const pick = document.createElement('button'); pick.type = 'button'; pick.className = 'tpl-pick';
      pick.setAttribute('aria-label', `Edit pack ${packLabel(p)}`);
      const nm = document.createElement('span'); nm.className = 'tpl-name' + (pluginPackActive(p) ? '' : ' pack-off');
      nm.textContent = packLabel(p);
      const cnt = document.createElement('span'); cnt.className = 'tpl-count';
      const nRules = parseRulesLoose(p.rules || '').order.length;   // #582: tolerant count (a # comment does not read as 0 rules)
      const nVars = Array.isArray(p.vars) ? p.vars.length : 0;
      cnt.textContent = `${nRules} rule${nRules === 1 ? '' : 's'}, ${nVars} var${nVars === 1 ? '' : 's'}`;
      pick.append(nm, cnt);
      pick.addEventListener('click', () => { _packEditId = p.id; openDataPackManager(); });
      // remove
      const del = document.createElement('button'); del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' });
      del.title = 'Remove'; del.setAttribute('aria-label', `Remove pack ${packLabel(p)}`);
      del.addEventListener('click', async () => {
        // UX-2: confirm like every other destructive op (workspace-doc / base delete).
        const idx = (root.plugins || []).findIndex(x => x.id === p.id);
        const neighbor = (root.plugins || [])[idx + 1] || (root.plugins || [])[idx - 1]; // UX-1: focus a surviving row
        const ok = await openConfirmDialog({
          title: 'Remove pack',
          message: `Remove “${packLabel(p)}”? Its rules and variables stop applying. You can undo this.`,
          confirmLabel: 'Remove',
        });
        if (ok) {
          pushUndo(); root.plugins = removePluginPack(root.plugins, p.id); markDirty(); render();
          flashHint(`Removed pack “${packLabel(p)}”`);
          _packFocusId = neighbor?.id || null;
        }
        openDataPackManager(); // rebuild the manager card the confirm replaced (either outcome)
      });
      row.append(tog, pick, del);
      plist.appendChild(row);
    });
    ioCard.appendChild(plist);
  }

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const newBtn = document.createElement('button'); newBtn.className = 'io-btn'; newBtn.textContent = '+ New pack';
  newBtn.addEventListener('click', () => {
    // BUG-1: the fresh pack is a DRAFT held in memory, not persisted — Save appends it, Back drops it.
    _packDraft = newPluginPack('New pack');
    _packEditId = _packDraft.id; openDataPackManager();  // straight into editing the fresh draft
  });
  const impBtn = document.createElement('button'); impBtn.className = 'io-btn'; impBtn.textContent = 'Import…';
  impBtn.addEventListener('click', importDataPacks);
  const expBtn = document.createElement('button'); expBtn.className = 'io-btn'; expBtn.textContent = 'Export…';
  expBtn.disabled = !(root.plugins || []).length;
  expBtn.addEventListener('click', exportDataPacks);
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn primary'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => { _packEditId = null; closeIo(); });
  foot.append(newBtn, impBtn, expBtn, closeBtn); ioCard.appendChild(foot);
  // UX-1: after an in-place re-render, keep focus on the row the user was acting on (_packFocusId),
  // not always the first toggle. Falls back to the first toggle, else New.
  requestAnimationFrame(() => {
    const target = (_packFocusId && ioCard.querySelector(`.pack-row[data-pack-id="${_packFocusId}"] .pack-toggle`))
      || ioCard.querySelector('.pack-toggle') || newBtn;
    _packFocusId = null;
    target.focus();
  });
}

function buildPackEditView() {
  const p = packUnderEdit();       // the in-memory draft (a New pack) or one on root.plugins
  if (!p) { _packEditId = null; _packDraft = null; openDataPackManager(); return; }
  const isDraft = _packDraft && _packDraft.id === _packEditId;
  // Canonical dialog fields (design-language §4): .io-field { label, input/textarea.io-mono }
  // appended straight to #io-card (which owns the padding), with an .io-preview live line — the
  // exact shape openInsertDialog uses. No inline styles; all tokens/focus/anti-zoom via the class.
  // #634: associate the label with its control (a `for`/`id` pair) so a screen reader announces
  // each pack field by its label, matching the openInsertDialog pattern. Give the control a stable
  // id if it lacks one; the label points at it.
  let _fldSeq = 0;
  const mkField = (labelText, control) => {
    const f = document.createElement('div'); f.className = 'io-field';
    const lbl = document.createElement('label'); lbl.textContent = labelText;
    if (!control.id) control.id = 'pack-fld-' + (_fldSeq++);
    lbl.setAttribute('for', control.id);
    f.append(lbl, control); ioCard.appendChild(f); return f;
  };
  // .io-preview-note = the muted helper-line variant; .io-preview-bad flips it to the error ink.
  const mkPreview = (f) => { const p = document.createElement('div'); p.className = 'io-preview io-preview-note'; f.appendChild(p); return p; };
  const setPrev = (el, text, bad) => { el.textContent = text; el.classList.toggle('io-preview-bad', !!bad); el.classList.toggle('io-preview-note', !bad); };

  // UXP-244: show the kept draft when the last visit was dismissed mid-edit, else the saved pack.
  // The text itself is the cue that work is pending, exactly as the capture strip's box is.
  const shown = packFieldsFor(p, _packDrafts[packDraftKey(p)]);
  // name
  const nameIn = document.createElement('input'); nameIn.type = 'text'; nameIn.value = shown.name;
  nameIn.spellcheck = false; nameIn.autocomplete = 'off';
  mkField('Pack name', nameIn);
  // rules
  const rulesIn = document.createElement('textarea'); rulesIn.className = 'io-mono'; rulesIn.rows = 5;
  rulesIn.value = shown.rules; rulesIn.placeholder = 'color: red | blue | green\nnpc: a {color} knight';
  rulesIn.spellcheck = false; rulesIn.autocomplete = 'off';
  const rulesPrev = mkPreview(mkField('Grammar rules (one per line, name: choices)', rulesIn));
  const updRules = () => {
    const v = rulesIn.value.trim();
    if (!v) return setPrev(rulesPrev, 'Blank is fine (a vars-only pack).');
    // #582: tolerant parse: keep the good rules, tell the author about any dropped lines
    // (P4: no silent loss).
    const parsed = parseRulesLoose(v);
    const n = parsed.order.length;
    const dropNote = parsed.dropped.length ? ` (${parsed.dropped.length} line${parsed.dropped.length === 1 ? '' : 's'} skipped: no colon)` : '';
    if (!n) return setPrev(rulesPrev, 'No valid rule lines found. Use name: choices per line.' + (parsed.dropped.length ? ` ${parsed.dropped.length} line(s) skipped.` : ''), true);
    // #518: a {shuffle|cycle|once|stopping: …} typed in a RULE draws at random:
    // inside a rule the engine keeps no per-instance draw-state (the locked boundary), so it degrades
    // to a stateless pick with no memory. Name that here instead of surprising the author (P4), and
    // point at the path that DOES ship a stateful deck: capture it as a template via "Add to data pack".
    const deckNote = /\{\s*(shuffle|cycle|once|stopping)\b[^}]*:/.test(v)
      ? ' A deck in a rule draws at random (no memory). To ship a stateful deck, build it as a point and use “Add to a pack”.' : '';
    setPrev(rulesPrev, `${n} rule${n === 1 ? '' : 's'}: ${parsed.order.join(', ')}${dropNote}${deckNote}`, parsed.dropped.length > 0);
  };
  rulesIn.addEventListener('input', updRules); updRules();
  // vars (one per line: name = expr)
  const varsIn = document.createElement('textarea'); varsIn.className = 'io-mono'; varsIn.rows = 3;
  // #585: a saved pick var re-displays in its authoring form `name: source` (the grammar it was
  // rolled from), a formula var as `name = expr`. Editing the source re-rolls on the next save.
  varsIn.value = shown.vars;   // UXP-244: packVarsText via packFieldsFor, or the kept draft
  varsIn.placeholder = 'tax = 0.2\narea = pi * 4^2\nstrength: 3d6';
  varsIn.spellcheck = false; varsIn.autocomplete = 'off';
  // UXP-244: the live-field reader both exits stash through. Declared once the three controls
  // exist so no dismissal path can read a half-built form.
  _packReadFields = () => ({ name: nameIn.value, rules: rulesIn.value, vars: varsIn.value });
  const varsPrev = mkPreview(mkField('Variables (name = formula, or name: random pick, one per line)', varsIn));
  const updVars = () => {
    const parsed = parsePackVarLines(varsIn.value);
    if (!varsIn.value.trim()) return setPrev(varsPrev, 'Blank is fine (a rules-only pack).');
    if (parsed.bad.length) return setPrev(varsPrev, `Not a variable line: ${parsed.bad[0]} (use name = formula, or name: random pick)`, true);
    const picks = parsed.vars.filter(v => v.kind === 'pick').length;
    const formulas = parsed.vars.length - picks;
    const parts = [];
    if (formulas) parts.push(`${formulas} formula${formulas === 1 ? '' : 's'}`);
    if (picks) parts.push(`${picks} random pick${picks === 1 ? '' : 's'} (rolled once on save)`);
    setPrev(varsPrev, `${parts.join(', ')}: ${parsed.vars.map(v => v.name).join(', ')}`);
  };
  varsIn.addEventListener('input', updVars); updVars();

  // #518: Templates — captured subtrees this pack ships. Import-authored or added via the bullet
  // menu's "Add to data pack" door; not text-authorable here (a subtree isn't text — plugins-
  // direction §3), so this section LISTS them with a Remove button, mirroring how the /template
  // picker badges pack templates. Removing rewrites root.plugins live so a re-open reflects it.
  const tplWrap = document.createElement('div'); tplWrap.className = 'io-field';
  const tplLbl = document.createElement('label'); tplLbl.textContent = 'Templates (captured subtrees this pack ships)';
  tplWrap.appendChild(tplLbl);
  const tplList = document.createElement('div'); tplList.className = 'pack-tpl-list';
  const renderTplList = () => {
    const cur = packUnderEdit();
    const tpls = (cur && cur.templates) || [];
    tplList.innerHTML = '';
    if (!tpls.length) {
      const empty = document.createElement('div'); empty.className = 'pack-tpl-empty';
      empty.textContent = 'None yet. Add one from a point’s bullet menu: “Add to a pack”.';
      tplList.appendChild(empty); return;
    }
    for (const t of tpls) {
      const row = document.createElement('div'); row.className = 'pack-tpl-row';
      const nm = document.createElement('span'); nm.className = 'pack-tpl-name';
      nm.textContent = `${t.name} (${ptsLabel(countPoints(t.node))})`;
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'pack-tpl-rm';
      rm.textContent = 'Remove'; rm.setAttribute('aria-label', `Remove template ${t.name}`);
      rm.addEventListener('click', () => {
        pushUndo();
        root.plugins = removePackTemplate(root.plugins, p.id, t.name);
        if (isDraft && _packDraft) _packDraft = { ..._packDraft, templates: (_packDraft.templates || []).filter(x => (x.name || '').trim() !== (t.name || '').trim()) };
        markDirty(); render(); renderTplList();
        flashHint(`Removed “${t.name}” from the pack`);
      });
      row.append(nm, rm); tplList.appendChild(row);
    }
  };
  renderTplList();
  tplWrap.appendChild(tplList); ioCard.appendChild(tplWrap);

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const backBtn = document.createElement('button'); backBtn.className = 'io-btn'; backBtn.textContent = 'Back';
  // Back drops the unsaved PACK (BUG-1) but keeps the typed TEXT first (UXP-244).
  backBtn.addEventListener('click', () => { stashPackDraft(); _packEditId = null; _packDraft = null; openDataPackManager(); });
  const saveBtn = document.createElement('button'); saveBtn.className = 'io-btn primary'; saveBtn.textContent = 'Save';
  const save = () => {
    const vp = parsePackVarLines(varsIn.value);
    if (vp.bad.length) { varsIn.focus(); flashHint(`Fix the variable line: ${vp.bad[0]} (use name = formula, or name: random pick)`); return; } // NIT-1/P4: say why, don't silently no-op
    // #585: freeze each random pick var to a rolled value NOW (on save), not per-keystroke; a
    // source that won't roll is dropped and reported so the author isn't left with a silent gap.
    const frozen = rollPackPickVars(vp.vars);
    const droppedPick = vp.vars.filter(v => v.kind === 'pick').length - frozen.filter(v => v.kind === 'pick').length;
    if (droppedPick > 0) { varsIn.focus(); flashHint(`${droppedPick} random pick${droppedPick === 1 ? '' : 's'} could not roll (check the grammar). Fix or remove ${droppedPick === 1 ? 'it' : 'them'}.`); return; }
    const name = nameIn.value.trim() || 'pack';
    // #518: read the pack's CURRENT templates (a Remove in this session already rewrote root.plugins)
    // and carry them through — save() rebuilds the pack from the form fields, so without this an
    // edit to name/rules/vars would silently drop every captured template.
    const cur = packUnderEdit();
    const fields = { name, rules: rulesIn.value.trim(), vars: frozen, templates: (cur && cur.templates) || [] };
    // UXP-244: read the draft slot BEFORE _packDraft is cleared below — packDraftKey asks whether
    // this pack IS the uncommitted draft, and once _packDraft is null a new pack keys as a saved
    // one, leaving its committed draft behind to shadow the next New pack.
    const draftKey = packDraftKey(p);
    pushUndo();
    if (isDraft) root.plugins = [...(root.plugins || []), { ..._packDraft, ...fields }]; // BUG-1: a New pack is persisted only NOW
    else root.plugins = updatePluginPack(root.plugins, p.id, fields);
    _packDraft = null;
    delete _packDrafts[draftKey];   // UXP-244: committed, so the kept draft has served its purpose
    markDirty(); render();
    flashHint(`Saved pack “${name}”`);
    _packFocusId = p.id; _packEditId = null; openDataPackManager(); // UX-1: land on the saved row
  };
  saveBtn.addEventListener('click', save);
  foot.append(backBtn, saveBtn); ioCard.appendChild(foot);
  requestAnimationFrame(() => nameIn.focus());
}

// Parse the edit view's vars textarea ("name = expr" per line) → { vars:[{name,expr}], bad:[lines] }.
// A blank line is skipped; a line without a top-level `=` (or an empty name/expr) is 'bad' (surfaced,
// not silently dropped — P4). Pure; no DOM. The expr is NOT evaluated here (a formula may reference
// a var not yet defined), matching packVarDefs' formula-only, resolve-at-collect contract.
// Parse the pack-editor's var lines. Two forms, distinguished by their separator so an author
// never has to learn a mode flag (#585):
//   name = expression   → a FORMULA var (evalMath, live)
//   name: grammar        → a random PICK var (rolled once, frozen), same as a document {name := …}
// PURE + roll-free: it only CLASSIFIES (a pick carries { kind:'pick', source } with the grammar
// text); the actual roll is deferred to commit (rollPackPickVars) so the live preview never
// re-rolls on every keystroke. `=` wins if it comes before the first `:` (so `tax = a:b` stays a
// formula), matching how the value's own separator is read left-to-right.
function parsePackVarLines(text) {
  const vars = [], bad = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf('='), col = line.indexOf(':');
    const isPick = col > 0 && (eq < 0 || col < eq);
    const sep = isPick ? col : eq;
    if (sep < 1) { bad.push(line); continue; }
    const name = line.slice(0, sep).trim(), rhs = line.slice(sep + 1).trim();
    if (!name || !rhs || !/^[A-Za-z_]\w*$/.test(name)) { bad.push(line); continue; }
    if (isPick) vars.push({ name, kind: 'pick', source: rhs });
    else vars.push({ name, expr: rhs });
  }
  return { vars, bad };
}

// UXP-244: a pack's stored var records rendered back to their authoring text — the inverse of
// parsePackVarLines, lifted out of buildPackEditView so the draft cores below can ask "does the
// form differ from the pack?" without a dialog. Pure.
function packVarsText(vars) {
  return (vars || []).map(v => v.kind === 'pick' ? `${v.name}: ${v.expr}` : `${v.name} = ${v.expr}`).join('\n');
}

// UXP-244: is there anything in the editor worth keeping when the user dismisses it? Pure.
//
// ONE rule: keep the fields when they differ from the pack as stored, else keep nothing. That
// single comparison does both jobs. It preserves BUG-1's guarantee — a New pack opened and
// abandoned without typing reads identical to the fresh `newPluginPack` record, so it returns null
// and no junk is stored — and it keeps a deliberate CLEARING of a saved pack's rules, which a
// "keep it only if non-empty" test would have thrown away as if it were an untouched form.
//
// Trimmed on both sides so trailing whitespace alone is not a change worth remembering.
function packDraftFrom(fields, saved) {
  const f = {
    name: String(fields?.name ?? '').trim(),
    rules: String(fields?.rules ?? '').trim(),
    vars: String(fields?.vars ?? '').trim(),
  };
  const s = {
    name: String(saved?.name ?? '').trim(),
    rules: String(saved?.rules ?? '').trim(),
    vars: packVarsText(saved?.vars).trim(),
  };
  if (f.name === s.name && f.rules === s.rules && f.vars === s.vars) return null;
  return f;
}

// UXP-244: what the edit view SHOWS — a kept draft when there is one, else the saved pack. Pure, so
// the restore rule is pinned without opening a dialog. The pack is never mutated by a draft; the
// draft only survives in memory until Save commits it or a fresh form matches the pack again.
function packFieldsFor(pack, draft) {
  if (draft) return { name: String(draft.name ?? ''), rules: String(draft.rules ?? ''), vars: String(draft.vars ?? '') };
  return { name: String(pack?.name ?? ''), rules: String(pack?.rules ?? ''), vars: packVarsText(pack?.vars) };
}

// Freeze every classified pick var to a rolled value at COMMIT time (#585). Given the parse
// output, roll each { kind:'pick', source } through rollPickSource once and produce the stored
// pack record { name, kind:'pick', expr:source, rolled }; a formula var passes through. A source
// that won't roll (rollPickSource → null) is dropped from the saved pack (surfaced by the
// preview before save). Rolls happen against the doc's rules/vars, so a pack pick can call
// another pack rule. Not pure (it rolls); the classification (parsePackVarLines) is the pure half.
function rollPackPickVars(parsedVars) {
  const out = [];
  for (const v of (parsedVars || [])) {
    if (v.kind === 'pick') {
      const rolled = rollPickSource(v.source);
      if (rolled != null) out.push({ name: v.name, kind: 'pick', expr: v.source, rolled: String(rolled) });
    } else if (typeof v.expr === 'string') {
      out.push({ name: v.name, expr: v.expr });
    }
  }
  return out;
}

// Export root.plugins as a downloaded JSON file (the { plugins:[…] } wrapper parsePackImport reads).
function exportDataPacks() {
  const packs = root.plugins || [];
  if (!packs.length) { flashHint('No packs to export'); return; }
  const blob = new Blob([JSON.stringify({ plugins: packs }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'pointliner-data-packs.json';
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  flashHint(`Exported ${packs.length} pack${packs.length === 1 ? '' : 's'}`);
}

// Import data packs from a chosen JSON file. parsePackImport is the trust boundary (valid packs
// only, never executes). Imported packs APPEND (existing packs are kept); a fresh id is minted for
// any whose id already exists, so an import never silently overwrites.
function importDataPacks() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.addEventListener('change', () => {
    const file = inp.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => flashError(`Could not read data-pack file "${file.name}". Try choosing it again.`);
    reader.onload = () => {
      const incoming = parsePackImport(String(reader.result || ''));
      if (!incoming.length) { flashHint('No valid packs found in that file'); return; }
      // BUG-2: dedupe against a RUNNING set (existing ids + ids seen earlier in this import),
      // so two packs sharing an id inside the file don't both land with the same key.
      const seen = new Set((root.plugins || []).map(p => p.id));
      const added = incoming.map(p => {
        let id = p.id;
        if (seen.has(id)) id = uid();
        seen.add(id);
        return id === p.id ? p : { ...p, id };
      });
      pushUndo();
      root.plugins = [...(root.plugins || []), ...added];
      markDirty(); render();
      flashHint(`Imported ${added.length} pack${added.length === 1 ? '' : 's'}`);
      openDataPackManager();
    };
    reader.readAsText(file);
  });
  inp.click();
}

// ─── appearance config dialog (#464) ───────────────────────────────────────────
// One "Appearance" dialog (File menu) to give a tag an on-brand color and a property key an
// icon. Display-only, keyed by name, stored on root.appearance (round-trips as <_appearance>).
// Two sections: Tags (name + 8 swatches) and Properties (key + the curated icon shortlist).
const APPEARANCE_ICON = { fa: 'fa-solid fa-image', fb: '🎨' };
let _apprFocus = 'tag'; // which section's input to focus after an in-place re-render ('tag' | 'prop') (#464)
function openAppearanceDialog() {
  root.appearance = root.appearance || { tags: {}, props: {} };
  const ap = root.appearance;
  // UXP-247: this dialog re-renders itself after every swatch/icon commit, and `freshOnly`
  // tells the shell that a draft may be restored on a FIRST open only — restoring mid-rebuild would
  // push a stale name over the input being typed into.
  const _shell = openDialogShell({
    icon: APPEARANCE_ICON, title: 'Tag & property styling', guideId: 'appearance',
    ariaLabel: 'Tag and property styling',
    draftKey: 'appearance-dialog',
    // lookups, not stored state, so the seeds are blank and "matches" reduces to "was anything typed"
    seeds: { tag: '', prop: '' }, freshOnly: true,
  });

  const commit = (msg) => { markDirty(); render(); if (msg) flashHint(msg); openAppearanceDialog(); };

  // ── Tags → color ──
  const tagField = document.createElement('div'); tagField.className = 'io-field';
  const tagLbl = document.createElement('label'); tagLbl.textContent = 'Tag color';
  const tagIn = document.createElement('input'); tagIn.type = 'text'; tagIn.placeholder = 'a tag name, e.g. urgent';
  tagIn.spellcheck = false; tagIn.autocomplete = 'off'; tagIn.setAttribute('aria-label', 'Tag name to color');
  tagField.append(tagLbl, tagIn);
  const swatches = document.createElement('div'); swatches.className = 'io-chips appr-swatches';
  APPEARANCE_COLORS.forEach(col => {
    const sw = document.createElement('button'); sw.type = 'button'; sw.className = 'appr-swatch'; sw.dataset.color = col;
    sw.setAttribute('aria-label', `Color the tag ${col}`); sw.title = col;
    sw.addEventListener('click', () => {
      const name = tagIn.value.trim().replace(/^#/, '');
      if (!name) { tagIn.focus(); flashHint('Type a tag name first'); return; }
      // must be a real hashtag name (else the color is stored but never renders, P4) (#464)
      if (!isValidTagName(name)) { tagIn.focus(); flashHint('Not a tag name. Use letters, numbers, - and / (like urgent or thread/idea).'); return; }
      _apprFocus = 'tag'; // keep focus in this section after the re-render
      pushUndo(); setTagColor(ap, name, col); commit(`#${name} is now ${col}`);
    });
    swatches.appendChild(sw);
  });
  tagField.appendChild(swatches);
  ioCard.appendChild(tagField);
  // existing tag colors, each removable
  const tagKeys = Object.keys(ap.tags || {});
  if (tagKeys.length) {
    const list = document.createElement('div'); list.className = 'tpl-list appr-list';
    tagKeys.sort().forEach(name => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const chip = document.createElement('span'); chip.className = 'hashtag'; chip.dataset.color = ap.tags[name]; chip.textContent = '#' + name;
      chip.style.cursor = 'default';
      const spacer = document.createElement('span'); spacer.style.flex = '1';
      const del = document.createElement('button'); del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' }); del.title = 'Remove'; del.setAttribute('aria-label', `Remove the color from #${name}`);
      del.addEventListener('click', () => { _apprFocus = 'tag'; pushUndo(); setTagColor(ap, name, ''); commit(`Cleared #${name}`); });
      row.append(chip, spacer, del); list.appendChild(row);
    });
    ioCard.appendChild(list);
  }

  // ── Properties → icon ──
  const propField = document.createElement('div'); propField.className = 'io-field'; propField.style.marginTop = '10px';
  const propLbl = document.createElement('label'); propLbl.textContent = 'Property icon';
  const propIn = document.createElement('input'); propIn.type = 'text'; propIn.placeholder = 'a property key, e.g. cost';
  propIn.spellcheck = false; propIn.autocomplete = 'off'; propIn.setAttribute('aria-label', 'Property key to give an icon');
  propField.append(propLbl, propIn);
  const icons = document.createElement('div'); icons.className = 'io-chips appr-icons';
  APPEARANCE_ICONS.forEach(icon => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'appr-icon';
    b.setAttribute('aria-label', `Icon ${icon.replace('fa-', '')} for the property`); b.title = icon.replace('fa-', '');
    const ig = document.createElement('span'); ig.setAttribute('aria-hidden', 'true'); setIcon(ig, { fa: 'fa-solid ' + icon, fb: '□' });
    b.appendChild(ig);
    b.addEventListener('click', () => {
      const key = propIn.value.trim();
      if (!key) { propIn.focus(); flashHint('Type a property key first'); return; }
      _apprFocus = 'prop'; // stay in the Properties section after the re-render
      pushUndo(); setPropIcon(ap, key, icon); commit(`${key} now shows an icon`);
    });
    icons.appendChild(b);
  });
  propField.appendChild(icons);
  ioCard.appendChild(propField);
  const propKeys = Object.keys(ap.props || {});
  if (propKeys.length) {
    const list = document.createElement('div'); list.className = 'tpl-list appr-list';
    propKeys.sort().forEach(key => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const ig = document.createElement('span'); ig.className = 'prop-icon'; ig.setAttribute('aria-hidden', 'true'); setIcon(ig, { fa: 'fa-solid ' + ap.props[key], fb: '□' });
      const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = key;
      const spacer = document.createElement('span'); spacer.style.flex = '1';
      const del = document.createElement('button'); del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' }); del.title = 'Remove'; del.setAttribute('aria-label', `Remove the icon from ${key}`);
      del.addEventListener('click', () => { _apprFocus = 'prop'; pushUndo(); setPropIcon(ap, key, ''); commit(`Cleared ${key}`); });
      row.append(ig, nm, spacer, del); list.appendChild(row);
    });
    ioCard.appendChild(list);
  }

  // UXP-246: the two lookup inputs are typed input like any other, so they survive dismissal.
  // Seeds are always blank here (the fields are lookups, not seeded from stored state), so the
  // match test reduces to "was anything typed".
  _shell.wireDraft(
    () => ({ tag: tagIn.value, prop: propIn.value }),
    v => { tagIn.value = v.tag ?? ''; propIn.value = v.prop ?? ''; });   // freshOnly gates this

  // A settings surface: no submit, so Close is the only button. It is the DISMISS role, which is
  // why it can carry the shell's `close` and keep the typed lookup on the way out.
  _shell.mountFooter([{ key: 'close', role: 'dismiss', label: 'Close' }]);
  // after an in-place rebuild, return focus to the section the user was acting in
  // (not always the Tag input), so configuring several properties in a row doesn't jump to the top.
  requestAnimationFrame(() => (_apprFocus === 'prop' ? propIn : tagIn).focus());
}

// The document switcher (brief #5b): an io-card list of the connected folder's .opml docs.
// Click a row → switch; trash → delete (confirmed); "+ New document" → create. Rows are
// keyboard-operable (↑/↓ move, Enter switches, Delete removes). Re-renders in place after a
// delete (the list shrinks; deleting the current doc switches first). Mirrors the
// openTemplatePicker list pattern (same .tpl-* CSS), so it reads identically.
async function openWorkspaceSwitcher() {
  if (!workspaceDir) return;
  let names;
  try { names = await listWorkspaceNames(workspaceDir); }
  catch (e) { flashError('Could not read the folder: ' + (e.message || e)); return; }

  ioCard.innerHTML = '';
  const head = document.createElement('div'); head.className = 'io-head';
  const ic = document.createElement('div'); ic.className = 'cmd-icon accent';
  setIcon(ic, { fa: 'fa-solid fa-folder-open', fb: '▣' });
  const ttl = document.createElement('div'); ttl.className = 'io-title'; ttl.textContent = 'Documents';
  head.append(ic, ttl); ioCard.appendChild(head);

  const sub = document.createElement('p');
  sub.style.cssText = 'font-size:12px;color:var(--muted);margin:-2px 0 12px;line-height:1.5';
  sub.textContent = 'Folder: ' + (workspaceDir.name || 'folder');
  ioCard.appendChild(sub);

  if (names.length) {
    const tlist = document.createElement('div'); tlist.className = 'tpl-list';
    names.forEach(name => {
      const isCur = name === fileName;
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button');
      pick.className = 'tpl-pick'; pick.type = 'button';
      pick.setAttribute('aria-label', 'Open ' + displayName(name) + (isCur ? ' (current document)' : ''));
      if (isCur) pick.setAttribute('aria-current', 'true');
      const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = displayName(name);
      const tag = document.createElement('span'); tag.className = 'tpl-count'; tag.textContent = isCur ? 'current' : '';
      pick.append(nm, tag);
      pick.addEventListener('click', async () => { closeIo(); await switchWorkspaceDoc(name); });
      const del = document.createElement('button');
      del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-trash-can', fb: '🗑' });
      del.title = 'Delete'; del.setAttribute('aria-label', 'Delete ' + displayName(name));
      del.addEventListener('click', async () => { if (await deleteWorkspaceDoc(name)) openWorkspaceSwitcher(); });
      row.append(pick, del);
      tlist.appendChild(row);
    });
    // ↑/↓ move between rows, Delete removes the focused row's doc (Enter is the button default).
    tlist.addEventListener('keydown', e => {
      const picks = [...tlist.querySelectorAll('.tpl-pick')];
      const i = picks.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
      else if (e.key === 'Delete' && i >= 0) { e.preventDefault(); document.activeElement.closest('.tpl-row')?.querySelector('.io-btn')?.click(); }
    });
    ioCard.appendChild(tlist);
  } else {
    const empty = document.createElement('p');
    empty.style.cssText = 'font-size:13px;color:var(--muted);margin:-2px 0 14px;line-height:1.55';
    empty.textContent = 'No documents in this folder yet. Create one below.';
    ioCard.appendChild(empty);
  }

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const newBtn = document.createElement('button'); newBtn.className = 'io-btn'; newBtn.textContent = '+ New document';
  newBtn.setAttribute('aria-label', 'New document in the folder');
  newBtn.addEventListener('click', async () => { closeIo(); await newWorkspaceDoc(); });
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', closeIo);
  foot.append(newBtn, closeBtn); ioCard.appendChild(foot);
  ioCancel = closeIo;

  if (!ioBack.classList.contains('on')) ioReturnFocus = dialogReturnTarget(); // in-place re-render keeps the original return target (UXP-81)
  ioCard.setAttribute('aria-label', 'Folder documents');
  ioBack.classList.add('on');
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick[aria-current]') || ioCard.querySelector('.tpl-pick') || newBtn).focus(); });
}

// #1243: view/set the document session seed. A seed makes on-action draws (dice, deck shuffles, a
// roll's pick) reproducible, so a shared copy on the same seed reproduces the session. Blank turns it
// off (back to fresh Math.random). Rides the shared openInsertDialog harness; prefills a fresh seed
// when off, so a click-through activates reproducible play.
function openSeedDialog() {
  const cur = root.seed;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-dice-d20', fb: '🎲' },
    title: 'Random seed',
    submitLabel: cur != null ? 'Update seed' : 'Set seed',
    fields: [
      { key: 'seed', label: 'Seed number', placeholder: 'A whole number, or blank to turn off',
        value: cur != null ? String(cur) : String(estNewSeed()) },
    ],
    validate: v => { const s = String(v.seed || '').trim(); return s === '' || /^\d+$/.test(s); },
    onSubmit: v => {
      const s = String(v.seed || '').trim();
      if (!s) { setDocSeed(null); flashHint('Random seed off. Rolls in this document use fresh randomness again.'); return; }
      setDocSeed(parseInt(s, 10));
      flashHint('Seed set. Dice, decks and rolls in this document now follow it, so a shared copy on the same seed reproduces the session.');
    },
  });
}

// Broken-links report (backlog #4): a maintenance view of every dangling link: same-doc AND, when a
// folder is connected, cross-doc. The first consumer of the pure collectBrokenLinks. Mirrors the
// openWorkspaceSwitcher io-card list idiom (same .tpl-* rows + keyboard nav). A row navigates to the
// SOURCE point (where the broken link lives, so you can fix it): zoomInto same-doc, followLinkTarget
// cross-doc (which switches the file first). Clean report → a reassuring empty state, not a dead panel.
function showBrokenLinksReport() {
  const titleOf = (id) => { const n = nodeById(id); return n ? pickerTitle(n) : ''; };
  const rows = collectBrokenLinks(collectLinks(), titleOf, workspaceIndex, root.docId);

  ioCard.innerHTML = '';
  const head = document.createElement('div'); head.className = 'io-head';
  const ic = document.createElement('div'); ic.className = 'cmd-icon accent';
  setIcon(ic, { fa: 'fa-solid fa-triangle-exclamation', fb: '⚠' });
  const ttl = document.createElement('div'); ttl.className = 'io-title'; ttl.textContent = 'Broken links';
  head.append(ic, ttl); dialogHelp(head, 'broken-links'); ioCard.appendChild(head);

  const sub = document.createElement('p');
  sub.style.cssText = 'font-size:12px;color:var(--muted);margin:-2px 0 12px;line-height:1.5';
  sub.textContent = rows.length
    ? `${rows.length} link${rows.length === 1 ? '' : 's'} point at a missing target. Click one to jump to the point that holds it.`
    : (workspaceIndex ? 'No broken links in this document or across the folder.' : 'No broken links in this document.');
  ioCard.appendChild(sub);

  // #845: files the folder scan skipped for lacking an identity mark cause exactly the breakage
  // this report is opened to diagnose (links read broken, folder search misses them), so the
  // explanation and the remedy are named here rather than skipped in silence.
  const unmarkedMsg = unmarkedFilesNote(workspaceIndex ? workspaceIndex.unmarked : 0);
  if (unmarkedMsg) {
    const um = document.createElement('p');
    um.style.cssText = 'font-size:12px;color:var(--muted);margin:-4px 0 12px;line-height:1.5';
    um.textContent = unmarkedMsg;
    ioCard.appendChild(um);
  }

  if (rows.length) {
    const list = document.createElement('div'); list.className = 'tpl-list';
    rows.forEach(r => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button'); pick.className = 'tpl-pick'; pick.type = 'button';
      const nm = document.createElement('span'); nm.className = 'tpl-name';
      nm.textContent = r.srcTitle;
      const tag = document.createElement('span'); tag.className = 'tpl-count';
      // the target id is opaque; the cross-doc name is the useful locator, so show it when we have it
      tag.textContent = r.scope === 'cross' ? ('in ' + (r.dstDocName || 'another document')) : 'missing';
      pick.append(nm, tag);
      const where = r.scope === 'cross' ? (r.dstDocName ? ' in ' + r.dstDocName : ' in another document') : '';
      pick.setAttribute('aria-label', `Broken link in “${r.srcTitle}” pointing to a missing target${where}. Jump to the source point.`);
      pick.addEventListener('click', () => {
        closeIo();
        if (r.scope === 'cross') followLinkTarget(root.docId, r.srcId);   // source is in THIS doc; just zoom to it
        else zoomInto(r.srcId);
      });
      row.append(pick);
      list.appendChild(row);
    });
    list.addEventListener('keydown', e => {
      const picks = [...list.querySelectorAll('.tpl-pick')];
      const i = picks.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
    });
    ioCard.appendChild(list);
  }

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', closeIo);
  foot.append(closeBtn); ioCard.appendChild(foot);
  ioCancel = closeIo;

  if (!ioBack.classList.contains('on')) ioReturnFocus = dialogReturnTarget();
  ioCard.setAttribute('aria-label', 'Broken links report');
  ioBack.classList.add('on');
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || closeBtn).focus(); });
}

// Phase B: remove a footnote from the doc store. Undoable (pushUndo). Deleting a REFERENCED footnote
// leaves its [^id] markers, which then render as the unwritten cue (recoverable by undo) — the manager
// highlights unreferenced ones because those are the intended cleanup target.
function deleteFootnote(id) {
  if (!Array.isArray(root.footnotes)) return false;
  const i = root.footnotes.findIndex(f => f.id === id);
  if (i < 0) return false;
  pushUndo();
  root.footnotes.splice(i, 1);
  markDirty();
  render();
  return true;
}

// Phase B: the Footnotes manager. A File-menu report (the Broken-links family), built on the shared
// dialog shell so it inherits every shell fix. Lists every footnote with its document-order number
// (orphans last), jumps to a footnote's first reference (and opens its editor), copies a footnote's
// link to paste and cite it again, and deletes one (orphans highlighted). This is where footnotes are
// deleted — nothing prunes them automatically (Phase A).
function showFootnotesReport() {
  const rows = footnoteReport(root);
  const orphans = rows.filter(r => r.number == null).length;
  const _shell = openDialogShell({
    icon: { fa: 'fa-solid fa-superscript', fb: '†' },
    title: 'Footnotes',
    ariaLabel: 'Footnotes manager',
    guideId: 'footnotes',
  });

  const sub = document.createElement('p');
  sub.style.cssText = 'font-size:12px;color:var(--muted);margin:-2px 0 12px;line-height:1.5';
  sub.textContent = rows.length
    ? `${rows.length} footnote${rows.length === 1 ? '' : 's'} in this document${orphans ? `, ${orphans} unreferenced` : ''}. Copy a link to cite one again; delete an unreferenced one.`
    : 'No footnotes yet. Select some text in a point and choose Footnote to add one.';
  _shell.body.appendChild(sub);

  if (rows.length) {
    const list = document.createElement('div'); list.className = 'tpl-list';
    rows.forEach(r => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button'); pick.className = 'tpl-pick'; pick.type = 'button';
      const nm = document.createElement('span'); nm.className = 'tpl-name';
      nm.textContent = (r.number != null ? `[${r.number}] ` : '') + (r.text || '(empty)');
      const tag = document.createElement('span'); tag.className = 'tpl-count';
      tag.textContent = r.refCount === 0 ? 'unreferenced' : `${r.refCount} use${r.refCount === 1 ? '' : 's'}`;
      pick.append(nm, tag);
      pick.setAttribute('aria-label', r.firstRefId
        ? `Footnote ${r.number}: ${r.text || 'empty'}. ${r.refCount} reference${r.refCount === 1 ? '' : 's'}. Jump to the first and edit it.`
        : `Unreferenced footnote: ${r.text || 'empty'}. Copy its link to cite it, or delete it.`);
      pick.addEventListener('click', () => {
        if (!r.firstRefId) { flashHint('This footnote is not cited anywhere. Copy its link to cite it, or delete it.'); return; }
        closeIo();
        focusNode(r.firstRefId);      // land the caret in the citing point, scrolled into view
        showFnPanel(r.firstRefId);    // open the footnote editor on it
      });

      const copy = document.createElement('button'); copy.className = 'io-btn xsm'; copy.type = 'button';
      copy.textContent = 'Copy';
      copy.title = 'Copy this footnote’s link';
      copy.setAttribute('aria-label', `Copy the link for footnote ${r.number != null ? r.number : '(unreferenced)'} to paste and cite it again`);
      copy.addEventListener('click', () => copyTextToClipboard(`[^${r.id}]`, 'Footnote link copied. Paste it into a point to cite this footnote again.', clipboardFailMessage('footnote')));

      const del = document.createElement('button'); del.className = 'io-btn xsm' + (r.number == null ? ' danger' : ''); del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-trash-can', fb: '🗑' });
      del.title = 'Delete this footnote';
      del.setAttribute('aria-label', `Delete footnote ${r.number != null ? r.number : '(unreferenced)'}`);
      del.addEventListener('click', () => { if (deleteFootnote(r.id)) showFootnotesReport(); });

      row.append(pick, copy, del);
      list.appendChild(row);
    });
    // ↑/↓ move between rows; Delete removes the focused row's footnote (mirrors openWorkspaceSwitcher).
    list.addEventListener('keydown', e => {
      const picks = [...list.querySelectorAll('.tpl-pick')];
      const i = picks.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
      else if (e.key === 'Delete' && i >= 0) { e.preventDefault(); document.activeElement.closest('.tpl-row')?.querySelector('.io-btn:last-child')?.click(); }
    });
    _shell.body.appendChild(list);
  }

  _shell.mountFooter([{ label: 'Close', role: 'dismiss' }]);
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || ioCard.querySelector('.io-btn')).focus(); });
}

// Phase C: the "cite an existing footnote" picker — a P2 front door for reuse from the @ menu. Lists
// every WRITTEN footnote (an empty one is not worth citing) and, on pick, drops a [^id] marker at the
// caret so the SAME store footnote is cited again. Built on the shared shell (like the manager). The
// caret splice point is captured before the dialog opens (offset), exactly as the link/image dialogs do.
function openCitePicker(nodeId, offset) {
  const rows = footnoteReport(root).filter(r => r.text.trim());
  if (!rows.length) { flashHint('No footnotes to cite yet. Choose Footnote to write one first.'); return; }
  const _shell = openDialogShell({
    icon: { fa: 'fa-solid fa-superscript', fb: '†' },
    title: 'Cite a footnote',
    ariaLabel: 'Cite an existing footnote',
    guideId: 'footnotes',
  });
  const sub = document.createElement('p');
  sub.style.cssText = 'font-size:12px;color:var(--muted);margin:-2px 0 12px;line-height:1.5';
  sub.textContent = 'Pick a footnote to cite here. The same source can be cited more than once.';
  _shell.body.appendChild(sub);

  const list = document.createElement('div'); list.className = 'tpl-list';
  rows.forEach(r => {
    const row = document.createElement('div'); row.className = 'tpl-row';
    const pick = document.createElement('button'); pick.className = 'tpl-pick'; pick.type = 'button';
    const nm = document.createElement('span'); nm.className = 'tpl-name';
    nm.textContent = (r.number != null ? `[${r.number}] ` : '') + r.text;
    const tag = document.createElement('span'); tag.className = 'tpl-count';
    tag.textContent = r.refCount === 0 ? 'unreferenced' : `${r.refCount} use${r.refCount === 1 ? '' : 's'}`;
    pick.append(nm, tag);
    pick.setAttribute('aria-label', `Cite footnote ${r.number != null ? r.number : '(unreferenced)'}: ${r.text}`);
    pick.addEventListener('click', () => { closeIo(); applyInlineInsertion(nodeId, offset, `[^${r.id}]`); });
    row.append(pick);
    list.appendChild(row);
  });
  list.addEventListener('keydown', e => {
    const picks = [...list.querySelectorAll('.tpl-pick')];
    const i = picks.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
  });
  _shell.body.appendChild(list);

  _shell.mountFooter([{ label: 'Cancel', role: 'dismiss' }]);
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || ioCard.querySelector('.io-btn')).focus(); });
}

// Stamp a fresh copy of a saved template as a new point. Replaces the invoking
// point when it's empty and childless (typed /template on a blank line); otherwise
// inserts as the next sibling. Mirrors createBaseAt's blur-before-mutate discipline.
// "Empty" is isEmptyPoint, so a point with a note or properties is never replaced (#1580). It
// ignores the edit stamps, which a point typed into and cleared again still carries (see
// pointHasOwnContent).
function stampTemplate(nodeId, name) {
  const tpl = findTemplate(mergedTemplates(), name);   // #583: pack templates are stampable too (doc wins on a name tie)
  if (!tpl) return;
  const node = nodeById(nodeId);
  if (!node) return;
  // leave text-edit first; a still-editing node's blur-during-render would clobber text
  if (activeContentId === nodeId) {
    const el = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (el) el.blur();
  }
  const cur = nodeById(nodeId); if (!cur) return;
  const parent = parentOf(nodeId);
  if (!parent) return;
  const clone = deepCloneNodeNewIds(tpl.node);
  pushUndo();
  const idx = parent.children.findIndex(c => c.id === nodeId);
  if (idx === -1) return; // invoking point not under its parent (shouldn't happen) — don't splice blind
  if (isEmptyPoint(cur, { ignoreStamps: true })) parent.children.splice(idx, 1, clone); // replace an empty point (its stamps are not content)
  else parent.children.splice(idx + 1, 0, clone);                                       // else insert after
  buildIndex(root, null); // re-index the whole stamped subtree (clone + descendants)
  markDirty();
  render();
  focusNode(clone.id);
  flashHint(`Stamped “${tpl.name}” (${ptsLabel(countPoints(clone))})`);
}
