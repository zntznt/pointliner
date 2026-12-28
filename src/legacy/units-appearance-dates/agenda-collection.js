
// Walk the tree and collect every point with a parseable "start" and/or "due"
// property — a point can carry a date range (start → due, project-management
// style). Each item carries both epoch dates plus derived running/done state;
// the agenda render splits them into the Due row (deadlines not yet started) and
// the Running row (started points, with elapsed time + their deadline).
// `epochDay`/`iso`/`label`/`state` describe the PRIMARY date (the due if present,
// else the start), so the legacy due-only callers/tests are unchanged. Pure
// given root.
// Returns [{ id, title, path, start, due, started, done, runningDays,
//            epochDay, iso, label, state }] sorted by primary date ascending.
// UXP-109: order org priorities A < B < C < … with "no priority" last. A→0, B→1, …, null→99.
// Pure + Node-testable.
function priorityRank(p) { return p ? (p.toUpperCase().charCodeAt(0) - 65) : 99; }
function collectDueDates(rootNode = root, seqs = allSequences()) {
  const items = [];
  function walk(n, path) {
    const props = n.props || [];
    const dueProp   = props.find(p => p.key.toLowerCase() === 'due');
    const startProp = props.find(p => p.key.toLowerCase() === 'start');
    // #653: parse each point's dates under ITS OWN calendar (a game-log task's "50-06-15" is a Vale
    // date; a journal/default task stays on the document default). The resulting epoch is a plain
    // integer, so sorting/positioning downstream is calendar-agnostic; only the parse axis differs.
    const nodeCal = calendarForNode(n);
    // #769: measure started/elapsed against the point's OWN calendar's today, the SAME calendar
    // formatDueDate labels under. The global (active-calendar) today would desync the two for a
    // point on a non-active fiction calendar (a "Today" label with a 200-day elapsed, or vice versa).
    const nodeToday = dueDateToday(nodeCal);
    const due   = dueProp   ? parseDueDate(dueProp.val, nodeCal)   : null;
    const start = startProp ? parseDueDate(startProp.val, nodeCal) : null;
    if (due !== null || start !== null) {
      const started = start !== null && start <= nodeToday;
      const primary = due !== null ? due : start; // deadline drives display when present
      const { iso, label, state } = formatDueDate(primary, nodeCal);   // #653: label under the point's own calendar
      // UXP-162: carry held-ness so a BLOCKED dated task reads waiting here too, not full-urgency.
      // Structural (keywordIsHeld reads the sequence's held band), like the Actions row. Overdue-red
      // is NOT suppressed (a blocked-but-past-deadline task is real trouble the planner wants loud).
      const km = (n.text || '').match(LEAD_WORD_RE);
      const keyword = km && sequenceForKeyword(km[1], seqs) ? km[1] : '';
      items.push({
        id: n.id,
        title: textForDisplay(n) || '(untitled)',
        path: path.slice(),
        start, due, started,
        done: todoDoneFromText(n.text),
        runningDays: started ? nodeToday - start : null,
        priority: parseTodo(n.text).priority,   // UXP-109: 'A'|'B'|… or null, for agenda ordering
        keyword,
        waiting: !!keyword && keywordIsHeld(keyword, seqs),
        epochDay: primary, iso, label, state,
      });
    }
    const childPath = path.concat(textForDisplay(n) || '(untitled)');
    for (const c of (n.children || [])) walk(c, childPath);
  }
  for (const c of (rootNode?.children || [])) walk(c, []);
  items.sort(dueItemOrder);
  return items;
}

// UXP-109: same date first, then higher priority (A < B < … < none) as the tiebreak, so the agenda
// surfaces the most urgent work within a given day rather than tree order.
// #1099: a named core rather than an inline comparator, because the FOLDER agenda merges several
// already-sorted per-document lists and has to re-sort the union. A second copy of this rule is how
// the two scopes would quietly order differently. Pure; the epochDay/priority pair is all it reads.
function dueItemOrder(a, b) {
  return a.epochDay - b.epochDay || priorityRank(a.priority) - priorityRank(b.priority);
}

// #1099: the same gather over the FOLDER's reading set. wsAllDocRoots substitutes the LIVE root for
// this document (§5.3 own-doc liveness) and hands the others as saved, which is the whole
// staleness story: your own edits are instant, another window's are as of its last write.
//
// Each tree is read with ITS OWN allSequences, because a held/blocked keyword is defined per
// document — reading a foreign doc's states through this one's sequences would mislabel its rows.
//
// Memoised on (workspaceIndex.gen, _varsVer), the pair 4c established: a foreign change bumps the
// generation (rescan / refresh-on-save), an own-doc edit bumps _varsVer, everything else is a map
// hit. The folder walk is 1.5-31ms measured (cross-document-direction §3), so it must never run per
// render pass. `skipped` counts docs in the index that produced no tree, so the UI can say "across
// 4 of 5 documents" rather than quietly under-reporting (§5.5).
let _addMemo = null, _addGen = -1, _addVer = -1;   // doc-cache: agendaFolderDue (see DOC_CACHES)
regDocCache('agendaFolderDue', { reset: () => { _addMemo = null; } });
function collectDueDatesFolder() {
  const gen = workspaceIndex?.gen || 0;
  if (gen !== _addGen || _varsVer !== _addVer) { _addMemo = null; _addGen = gen; _addVer = _varsVer; }
  if (_addMemo) return _addMemo;
  const items = [];
  let docs = 0, skipped = 0;
  for (const [docId, r] of wsAllDocRoots()) {
    if (!r) { skipped++; continue; }
    docs++;
    for (const it of collectDueDates(r, allSequences(r))) items.push({ ...it, docId });
  }
  items.sort(dueItemOrder);          // ONE rule, shared with the per-document scope
  _addMemo = { items, docs, skipped };
  return _addMemo;
}

// The line the agenda shows when folder scope is on. Pure so it is pinnable without a browser
// (the overlayCountMessage shape, UXP-241). Staleness is stated, never implied: a folder total
// that silently lags a document edited in another window is a silent wrong value (§5.5, #887-#889).
function agendaScopeMessage(docs, skipped) {
  const d = Math.max(0, docs | 0), s = Math.max(0, skipped | 0);
  if (!d) return 'No documents readable in this folder';
  const total = d + s;
  const across = s ? `across ${d} of ${total} documents` : `across ${d} document${d === 1 ? '' : 's'}`;
  return `${across}, as saved`;
}

// #647 timeline sources 2 + 3. The timeline reads collectDueDates (tasks) plus two more sources so
// history, not just scheduled work, lines up in time. All pure + Node-testable.

// Source 2 — JOURNAL: entries are dated by TREE POSITION (home 'Journal' > YYYY > MM > DD), not a
// property, so every existing journal appears with zero migration. Derive the epoch from the three
// rungs (the day rung may be titled, e.g. '13 Monday', so read its leading number). Journal dates are
// IRL/Gregorian by design (#647); a mixed-calendar timeline is #653's job, not this one.
function collectJournalDates(rootNode = root) {
  const items = [];
  const first = n => (n.text || '').split('\n', 1)[0].trim();
  const home = (rootNode?.children || []).find(c => first(c) === 'Journal');
  if (!home) return items;
  for (const yNode of (home.children || [])) {
    const y = first(yNode);
    if (!/^-?\d+$/.test(y)) continue;                             // a year rung is a bare (possibly negative) number
    for (const mNode of (yNode.children || [])) {
      const mo = first(mNode).match(/^\d{1,2}/);                  // '07' or '7'
      if (!mo) continue;
      for (const dNode of (mNode.children || [])) {
        const dd = first(dNode).match(/^\d{1,2}/);                // '13' or '13 Monday'
        if (!dd) continue;
        const Y = +y, MO = +mo[0], D = +dd[0];
        const ep = Math.floor(utcMs(Y, MO - 1, D) / DAY_MS);   // Gregorian, regardless of any active fiction calendar
        if (!Number.isFinite(ep)) continue;
        // The day rung ('13') is just a wrapper; the ENTRIES are its children. Emit one row per
        // entry so the timeline shows what you journaled, not a bare date. A day with no entries
        // yet still shows one row for the day itself (so an empty-but-created day isn't invisible).
        const entries = (dNode.children || []);
        if (entries.length) {
          for (const e of entries) items.push({ id: e.id, title: textForDisplay(e) || first(e) || 'journal', epochDay: ep, source: 'journal' });
        } else {
          items.push({ id: dNode.id, title: textForDisplay(dNode) || first(dNode) || 'journal', epochDay: ep, source: 'journal' });
        }
      }
    }
  }
  return items;
}
// Source 3 — LORE: a point carrying a `when:` or `date:` property = "this happened". A neutral
// history row (no urgency/done). ponytail: no task/lore dedup — `when`/`date` are distinct keys from
// the task `due`/`start`, so a normal task never lands here; a point deliberately given both shows on
// both rows, which is defensible. Add a dedup pass only if that double-listing is reported as a bug.
function collectLoreDates(rootNode = root) {
  const items = [];
  (function walk(n) {
    const p = (n.props || []).find(x => { const k = x.key.toLowerCase(); return k === 'when' || k === 'date'; });
    if (p) { const ep = parseDueDate(p.val); if (ep !== null) items.push({ id: n.id, title: textForDisplay(n) || '(untitled)', epochDay: ep, source: 'lore' }); }
    for (const c of (n.children || [])) walk(c);
  })({ children: rootNode?.children || [] });
  return items;
}
// Source 4 — CHRONICLE (#652): the in-world game log. Like the journal it is dated by TREE POSITION
// (game-log home > Y > M > D), but the rungs are the GAME calendar's year/month/day, so the epoch is
// read via calToEpoch(cal) rather than Gregorian Date.UTC. `homeId` = root.gamelog.targetId, `cal` =
// its bound calendar (null → falls back to Gregorian parsing, same as the journal). Pure + testable
// (inject homeId + cal so no DOM). Rows tag as 'chronicle' so they toggle separately from the journal.
function collectChronicleDates(rootNode = root, homeId = null, cal = null) {
  const items = [];
  if (!homeId) return items;
  const first = n => (n.text || '').split('\n', 1)[0].trim();
  const find = (n, id) => { if (!n) return null; if (n.id === id) return n; for (const c of (n.children || [])) { const r = find(c, id); if (r) return r; } return null; };
  const home = find({ children: rootNode?.children || [] }, homeId);
  if (!home) return items;
  for (const yNode of (home.children || [])) {
    const ym = first(yNode).match(/^-?\d+/); if (!ym) continue;
    for (const mNode of (yNode.children || [])) {
      const mo = first(mNode).match(/^\d{1,2}/); if (!mo) continue;
      for (const dNode of (mNode.children || [])) {
        const dd = first(dNode).match(/^\d{1,2}/); if (!dd) continue;
        const Y = +ym[0], MO = +mo[0], D = +dd[0];
        // parse the rungs under the GAME calendar; calToEpoch returns null for an out-of-range m/d.
        const ep = cal ? calToEpoch(Y, MO, D, cal) : Math.floor(utcMs(Y, MO - 1, D) / DAY_MS);
        if (ep == null || !Number.isFinite(ep)) continue;
        // like the journal: the day rung is a wrapper; emit one row per logged BEAT (its children),
        // falling back to the day node itself only when the day has no beats yet.
        const beats = (dNode.children || []);
        if (beats.length) {
          for (const b of beats) items.push({ id: b.id, title: textForDisplay(b) || first(b) || 'chronicle', epochDay: ep, source: 'chronicle' });
        } else {
          items.push({ id: dNode.id, title: textForDisplay(dNode) || first(dNode) || 'chronicle', epochDay: ep, source: 'chronicle' });
        }
      }
    }
  }
  return items;
}
// The timeline's date-sources merged and tagged for filtering. Tasks keep their urgency fields;
// journal / lore / chronicle are neutral history rows. `sources` = {task, journal, lore, chronicle}
// booleans (all on by default). The chronicle source needs its home id + calendar, which only the
// live app has, so a bare-root caller (tests) passes them explicitly via `opts`.
function collectTimelineItems(rootNode = root, sources = { task: true, journal: true, lore: true, chronicle: true }, opts = {}) {
  const items = [];
  if (sources.task) for (const it of collectDueDates(rootNode)) items.push({ ...it, source: 'task' });
  if (sources.journal) items.push(...collectJournalDates(rootNode));
  if (sources.lore) items.push(...collectLoreDates(rootNode));
  if (sources.chronicle !== false) {   // default-on, but only yields rows when a game log is bound
    const homeId = opts.chronicleHomeId ?? (typeof root !== 'undefined' && root && root.gamelog?.targetId) ?? null;
    const cal = opts.chronicleCal ?? ((typeof namedCalendars === 'function' && (typeof root !== 'undefined' && root && root.gamelog?.calendarId) && namedCalendars()[root.gamelog.calendarId]) || null);
    if (homeId) items.push(...collectChronicleDates(rootNode, homeId, cal));
  }
  items.sort((a, b) => a.epochDay - b.epochDay);
  return items;
}

// UXP-112: the agenda's companion to collectDueDates — UNDATED actionable to-dos (the GTD
// next-actions that never get a date). A point qualifies when it reads as a to-do (a task line
// `- [ ]` or a leading recognized #keyword state) AND carries no `due`/`start` date. Done-ness
// via todoDoneFromText; ordered by priority then tree order. Pure + Node-testable, mirroring
// collectDueDates minus the date gate. `seqs` defaults to the live sequences for the keyword test.
function collectActions(rootNode = root, seqs = allSequences()) {
  const items = [];
  function walk(n, path) {
    const props = n.props || [];
    const hasDate = props.some(p => (p.key.toLowerCase() === 'due' || p.key.toLowerCase() === 'start') && parseDueDate(p.val) !== null);
    const km = (n.text || '').match(LEAD_WORD_RE);
    const isTodo = (km && !!sequenceForKeyword(km[1], seqs)) || isTaskFirst(n.text);
    if (isTodo && !hasDate) {
      const keyword = km && sequenceForKeyword(km[1], seqs) ? km[1] : '';
      items.push({
        id: n.id,
        title: textForDisplay(n) || '(untitled)',
        path: path.slice(),
        done: todoDoneFromText(n.text, seqs),
        priority: parseTodo(n.text, new Set(seqs.flatMap(s => s.states))).priority,
        keyword,                          // UXP-129: the leading state keyword ('' for a bare task)
        // Held/blocked is STRUCTURAL (the sequence's held band, UXP-158). The built-in
        // default puts WAITING in that band; a custom sequence's own held state (e.g. BLOCKED) reads as blocked too.
        waiting: !!keyword && keywordIsHeld(keyword, seqs),
      });
    }
    const childPath = path.concat(textForDisplay(n) || '(untitled)');
    for (const c of (n.children || [])) walk(c, childPath);
  }
  for (const c of (rootNode?.children || [])) walk(c, []);
  // UXP-129: live actionable first, then WAITING (blocked, not mine to act on), then done. Within
  // each tier, higher priority first. WAITING is the one built-in blocked keyword — do NOT invent a
  // general "states after the first active one are blocked" notion (the model carries only doneFrom).
  const tier = it => it.done ? 2 : (it.waiting ? 1 : 0);
  items.sort((a, b) => tier(a) - tier(b) || priorityRank(a.priority) - priorityRank(b.priority));
  return items;
}
