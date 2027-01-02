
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
  announce(why);
  const note = document.createElement('div');
  note.className = 'io-refusal';
  note.textContent = why;
  if (input) {
    markFieldInvalid(input, false);
    note.id = 'refusal-' + uid();
    const details = input.closest('details');
    if (details) details.open = true;
    (input.closest('.props-list-row') || input).after(note);
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-errormessage', note.id);
    input.addEventListener('input', clearRefusal, true);
    input.focus();
    note.scrollIntoView({ block: 'nearest' });   // focus alone may not move a field that already has it
  } else {
    const foot = ioCard.querySelector('.io-foot');
    ioCard.querySelector('.io-refusal-general')?.remove();
    note.classList.add('io-refusal-general');
    if (foot) foot.prepend(note); else ioCard.appendChild(note);
    if (foot?.nextElementSibling) note.scrollIntoView({ block: 'nearest' });   // guide text below can scroll this foot away
  }
  return false;
}

function clearRefusal(e) { markFieldInvalid(e.currentTarget, false); }

function markFieldInvalid(input, bad) {
  if (!input) return;
  if (bad) input.setAttribute('aria-invalid', 'true');
  else {
    input.removeAttribute('aria-invalid');
    const id = input.getAttribute('aria-errormessage');
    if (!id) return;
    document.getElementById(id)?.remove();
    input.removeAttribute('aria-errormessage');
    input.removeEventListener('input', clearRefusal, true);
  }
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

  const _shell = openDialogShell({
    icon: DUE_ICON, title: 'Schedule', guideId: 'dates',
    // keyed by the point, so a half-typed repeat phrase comes back to THAT task
    draftKey: 'due-dialog:' + nodeId,
    seeds: { start: String(startInit || ''), due: String(dueInit || ''), repeat: String(repeatInit || '') },
  });

  const wrap = document.createElement('div'); wrap.style.cssText = 'display:flex;flex-direction:column;gap:12px';

  // One labelled date field with a live preview. Returns { inp, valid() }.
  function dateField(labelText, initVal, ariaLabel, onDayPick) {
    const f = document.createElement('div');
    const lbl = document.createElement('div');
    lbl.style.cssText = 'font-size:var(--fs-label);font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:4px';
    lbl.textContent = labelText;
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'props-input val-in';
    inp.style.cssText = 'width:100%;box-sizing:border-box';
    inp.value = initVal;
    inp.placeholder = 'YYYY-MM-DD, today, today+7…';
    inp.setAttribute('aria-label', ariaLabel);
    const preview = document.createElement('div');
    preview.style.cssText = 'font-size:var(--fs-xs);color:var(--muted);margin-top:5px;min-height:16px';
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
    const { show } = attachDateCalendar(inp, f, null, onDayPick);
    return { f, inp, show, valid: () => { const v = inp.value.trim(); return !v || parseDueDate(v) !== null; } };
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
    lbl.style.cssText = 'font-size:var(--fs-label);font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:4px';
    lbl.textContent = 'Repeat';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'props-input val-in';
    inp.style.cssText = 'width:100%;box-sizing:border-box';
    inp.value = repeatInit;
    inp.placeholder = 'every week, every Monday, monthly on the 1st…';
    inp.setAttribute('aria-label', 'Repeat schedule');
    const preview = document.createElement('div');
    preview.style.cssText = 'font-size:var(--fs-xs);color:var(--muted);margin-top:5px;min-height:16px';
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
    if (!dialogCommandKey(e)) return;
    if (e.key === 'Enter') { e.preventDefault(); save(); }
    if (e.key === 'Escape') { e.preventDefault(); _cancelDue(); }   // the shell's close: keeps the draft
  }));
  // #1777: a start or repeat chip opens on the field it was clicked to change; any other door on Due
  const first = focusKey === 'start' ? startF : focusKey === REPEAT_KEY ? repeatF : dueF;
  if (IS_TOUCH && first.show) first.show();   // now, so the shell's own fallback does not take the text field
  else requestAnimationFrame(() => { first.inp.select(); first.inp.focus(); });
}
