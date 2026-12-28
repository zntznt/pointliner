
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
  ioCard.appendChild(dialogHead({ icon: { fa: 'fa-solid fa-triangle-exclamation', fb: '⚠' }, title: 'Check your dates', tone: 'bad' }));

  const parts = [];
  if (audit.changed.length) parts.push(audit.changed.length + ' dated point' + (audit.changed.length === 1 ? '' : 's') + ' will read as a different day');
  if (audit.broken.length) parts.push(audit.broken.length + ' will be unreadable (kept as text, off the agenda until re-dated)');
  const p = document.createElement('p');
  p.className = 'io-lede';
  p.textContent = (next ? 'Under "' + (next.name || 'Calendar') + '": ' : 'Back on the regular calendar: ') + parts.join('; ') + '. Your points and their text are untouched, and undo reverses this.';
  ioCard.appendChild(p);
  const worst = [...audit.broken, ...audit.changed];
  const list = document.createElement('p');
  list.className = 'io-lede'; list.style.whiteSpace = 'pre-line';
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

  dialogSession.open(closeIo);
  ioCard.setAttribute('aria-label', 'Check your dates');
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
