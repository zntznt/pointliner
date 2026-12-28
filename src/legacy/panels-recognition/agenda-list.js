
// One toggle chip per extra view; flipping it opens/closes that bar. scheduleAutosave
// (not markDirty) persists the prefs to localStorage without dirtying the document.

function renderAgenda() {
  clearTimeout(_agendaTimer); _agendaTimer = null;   // this paint supersedes a scheduled one
  const strip = document.getElementById('agenda-strip');
  if (!strip) return;
  strip.innerHTML = '';

  // #1099: ONE gather point feeds all four views (List / Week / Month / Timeline), so folder scope
  // is a swap here rather than four changes. Folder mode needs a workspace (File System Access,
  // Chromium), so an unavailable workspace resolves to document scope with the control saying why
  // — never a control that appears and does nothing, and never a silent zero.
  const folderReady = agendaFolderScopeAvailable();
  const folderOn = agendaFolderScope && folderReady;
  const fold = folderOn ? collectDueDatesFolder() : null;
  const all = fold ? fold.items : collectDueDates(root);
  // Done is an inclusion toggle; Overdue-only is a FOCUS filter (agendaState collapses a
  // met-but-past deadline to 'done', so this never shows a completed item as overdue).
  const visible = all.filter(it =>
    (agendaShowDone || !it.done) &&
    (!agendaOverdueOnly || agendaState(it) === 'overdue'));

  // top bar: the controls (a single view switcher + Done/Running filters) beside the List.
  const top = document.createElement('div'); top.className = 'ag-top';
  const controls = document.createElement('div'); controls.className = 'ag-controls';
  controls.setAttribute('role', 'group'); controls.setAttribute('aria-label', 'Agenda controls');

  // View switcher: Week / Month / Timeline, one at a time (clicking the active one returns
  // to List-only). List is NOT in the switcher — it's the permanent companion at the right.
  const sw = document.createElement('div'); sw.className = 'ag-switcher'; sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Agenda view');
  const mkView = (id, label, title) => {
    const active = agendaView === id;
    const btn = mkAgToggle(label, active, () => { agendaView = active ? '' : id; renderAgenda(); scheduleAutosave(); });
    btn.classList.add('ag-view'); btn.title = title;
    btn.setAttribute('aria-label', (active ? 'Hide ' : 'Show ') + label + ' view');
    return btn;
  };
  sw.append(
    mkView('week', 'Week', 'Show the week planner (seven day columns) on its own bar below'),
    mkView('month', 'Month', 'Show the month calendar on its own bar below'),
    mkView('timeline', 'Timeline', 'Show the Gantt timeline (start → due bars) on its own bar below'),
  );

  const filters = document.createElement('div'); filters.className = 'ag-filters'; filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Agenda filters');
  const runT = mkAgToggle('Running', agendaShowRunning, () => { agendaShowRunning = !agendaShowRunning; renderAgenda(); scheduleAutosave(); });
  runT.title = 'Show the running row (started points)';
  const doneT = mkAgToggle('Done', agendaShowDone, () => { agendaShowDone = !agendaShowDone; renderAgenda(); scheduleAutosave(); });
  doneT.title = 'Include completed points';
  // Focus filter (distinct from the inclusion toggles): narrow every view to overdue items.
  const overdueT = mkAgToggle('Overdue', agendaOverdueOnly, () => { agendaOverdueOnly = !agendaOverdueOnly; renderAgenda(); scheduleAutosave(); });
  overdueT.classList.add('ag-focus');
  overdueT.title = 'Focus on overdue points only';
  // UXP-132: a Sort control the List can produce from inside the strip (Date is the default hard
  // sort; Priority surfaces [#A] first). Cycles the two like the Titles toggle; persisted.
  const sortByPri = agendaSort === 'priority';
  const sortT = mkAgToggle(sortByPri ? 'Sort: priority' : 'Sort: date', sortByPri, () => {
    agendaSort = sortByPri ? 'date' : 'priority'; renderAgenda(); scheduleAutosave();
  }, 'sort');   // #1385: the LABEL is what this chip changes, so it cannot also be its identity
  sortT.title = 'Order the List by date or by priority';
  filters.append(doneT, runT, overdueT);
  const sortRow = document.createElement('div'); sortRow.className = 'ag-filters ag-sortrow';
  sortRow.setAttribute('role', 'group'); sortRow.setAttribute('aria-label', 'Agenda ordering');
  sortRow.append(sortT);
  // #1099: the scope control, self-labelling like "Sort: date" beside it. A planner with a document
  // per project has no other place that answers "what is due this week" across all of them.
  // Where the workspace is unavailable (non-Chromium, or no folder open) the chip is DISABLED and
  // says why, rather than appearing and doing nothing — the standing rule for workspace features.
  const scopeT = mkAgToggle(folderOn ? 'Scope: folder' : 'Scope: document', folderOn, () => {
    if (!folderReady) { flashHint(agendaFolderUnavailableMessage()); return; }
    agendaFolderScope = !agendaFolderScope; renderAgenda(); scheduleAutosave();
    announce(agendaFolderScope ? 'Agenda scope: whole folder' : 'Agenda scope: this document');
  }, 'scope');   // #1385: relabels itself document/folder, same as Sort
  scopeT.title = folderReady
    ? 'Read dated points from this document only, or from every document in the folder'
    : agendaFolderUnavailableMessage();
  if (!folderReady) { scopeT.classList.add('ag-off'); scopeT.setAttribute('aria-disabled', 'true'); }
  scopeT.setAttribute('aria-label', folderOn
    ? 'Agenda scope: whole folder. Activate to read this document only.'
    : 'Agenda scope: this document. Activate to read the whole folder.');
  sortRow.append(scopeT);
  // The staleness line (§5.5). Other documents answer as of their last save; this says so in
  // words, beside the rows, rather than leaving a lagging total to look authoritative.
  if (folderOn) {
    const note = document.createElement('span');
    note.className = 'ag-scope-note';
    note.textContent = agendaScopeMessage(fold.docs, fold.skipped);
    sortRow.append(note);
  }
  if (agendaView === 'timeline') {  // §7.5 twin for the titles-column drag (the separator is hidden on touch), UXP-85
    const wName = ganttNamesW == null ? 'default' : (ganttNamesW <= 110 ? 'narrow' : 'wide');
    const wT = mkAgToggle('Titles', ganttNamesW != null, () => {
      ganttNamesW = ganttNamesW == null ? 110 : (ganttNamesW <= 110 ? 280 : null); // default -> narrow -> wide -> default
      renderAgenda(); scheduleAutosave();
    });
    wT.title = 'Cycle the Timeline titles-column width (narrow, default, wide)';
    wT.setAttribute('aria-label', 'Titles column width: ' + wName + '. Activate to cycle.');
    sortRow.append(wT);
  }
  // #527: the campaign clock — a fiction has no wall clock, so `current` IS "today", and at
  // the table it advances constantly ("three days pass"). The chip shows the in-world date
  // right where it does its work (every urgency tint counts from it: cause beside effect);
  // activating it opens the advance menu. Shown only under a calendar with a current day.
  const calClk = activeCalendar();
  if (calClk && Number.isInteger(calClk.current)) {
    const clockRow = document.createElement('div'); clockRow.className = 'ag-filters';
    clockRow.setAttribute('role', 'group'); clockRow.setAttribute('aria-label', "The calendar's current date");
    const cc = calComponents(calClk.current);
    // NEUTRAL chip, not the active-toggle tint: `on` means "this toggle is pressed" everywhere
    // else in the strip, and the clock has no pressed state — it opens a menu. The visible ▾ is
    // the menu door (the #416 precedent), aria-hidden so the accessible name stays the date.
    const clock = mkAgToggle('Today: ' + calDayShort(calClk.current) + ', ' + cc.year, false, () => showAdvanceMenu(clock), 'clock');   // #1385: its label IS a date
    clock.removeAttribute('aria-pressed');            // it opens a menu; it is not a pressed-state toggle
    clock.setAttribute('aria-haspopup', 'menu');
    const caret = document.createElement('span'); caret.textContent = ' ▾'; caret.setAttribute('aria-hidden', 'true');
    clock.appendChild(caret);
    clock.setAttribute('aria-label', 'Today in ' + (calClk.name || 'this calendar') + ': ' + calDayLabel(calClk.current) + '. Advance the clock');
    clock.title = 'Today in ' + (calClk.name || 'this calendar') + '. Click to let time pass';
    clockRow.append(clock);
    controls.append(clockRow);
  }
  controls.append(sw, filters, sortRow);

  const listHost = document.createElement('div'); listHost.className = 'ag-list';
  renderAgendaList(listHost, visible, all.length);
  top.append(controls, listHost);
  strip.appendChild(top);

  // The active view opens as one full-width bar below the top one (one at a time).
  const bar = () => { const p = document.createElement('div'); p.className = 'ag-pane'; strip.appendChild(p); return p; };
  if (agendaView === 'week')     renderAgendaWeek(bar(), visible, all.length);
  else if (agendaView === 'month')    renderAgendaCalendar(bar(), visible, all.length);
  else if (agendaView === 'timeline') renderAgendaGantt(bar(), visible, all.length);
  // keyboard resize re-renders the whole strip; restore focus to the new handle so a
  // keyboard user can keep adjusting (parity with the calendar nav's focus-stable repaint).
  if (_refocusGanttResize) { _refocusGanttResize = false; strip.querySelector('.agg-names-resize')?.focus(); }
}
let _refocusGanttResize = false;

function renderAgendaList(host, visible, totalDated) {
  // UXP-112: undated next-actions (the GTD action list) get a front door here, so the agenda is
  // not dated-only. Honors the Done toggle, same as the dated rows.
  const actionItems = collectActions().filter(it => agendaShowDone || !it.done);
  if (!totalDated && !actionItems.length) { host.appendChild(agMini('No dated points or actions. Set dates via /due, or add a #NEXT/#TODO.')); return; }
  const body = document.createElement('div'); body.className = 'ag-rows';
  host.appendChild(body);
  // Top row: deadlines not yet started. Bottom row: started points. Within each row, DONE items
  // sink to the end; live items keep their urgency order (soonest/most-overdue first) UNLESS the
  // user picked Sort: priority (UXP-132), which orders [#A] first with date as the tiebreak.
  const byPri = agendaSort === 'priority';
  const dueDate = it => it.due ?? Infinity;
  const dueItems = visible.filter(it => it.due !== null && !it.started)
    .sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) ||
      (byPri ? (priorityRank(a.priority) - priorityRank(b.priority) || a.due - b.due) : a.due - b.due));
  const runItems = visible.filter(it => it.started)
    .sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) ||
      (byPri ? (priorityRank(a.priority) - priorityRank(b.priority) || dueDate(a) - dueDate(b) || a.start - b.start)
             : dueDate(a) - dueDate(b) || a.start - b.start));

  // Dated rows only when there ARE dated points (else the Actions row stands alone).
  if (totalDated) {
    const dueRow = mkAgRow('Due');
    if (dueItems.length) for (const it of dueItems) dueRow.appendChild(mkAgChip(it, 'due'));
    else dueRow.appendChild(agMini('Nothing due'));
    body.appendChild(dueRow);

    if (agendaShowRunning && runItems.length) {
      const runRow = mkAgRow('Running');
      for (const it of runItems) runRow.appendChild(mkAgChip(it, 'run'));
      body.appendChild(runRow);
    }
  }

  if (actionItems.length) {
    const actRow = mkAgRow('Actions');
    for (const it of actionItems) actRow.appendChild(mkAgChip(it, 'action'));
    body.appendChild(actRow);
  }
}
