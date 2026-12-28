
// ─── journal / daily-notes ────────────────────────────────────────────────────
// Open (or create) today's journal entry and zoom into it.
// Append mode: find or create a "Journal" top-level home point, then find or create
//   a dated child point for today. Zoom + focus the entry.
// File mode (workspace-gated): open/create YYYY-MM-DD.opml in the workspace folder;
//   if no workspace is connected, fall back to append mode with a hint.

// ── journal strip: capture's twin for today's entry (DL §4: docked strips share one
//    grammar). The date chip is segmented: year / month / day each navigate to that
//    level of the journal tree. `journalOpen` mirrors the strip's .on class.
let journalOpen = false, journalDraft = '', journalCount = 0, journalReturnId = null;
function toggleJournalStrip() { if (journalOpen) closeJournalStrip(); else openJournalStrip(); }
function openJournalStrip() {
  if (!journalOpen) { journalCount = 0; armChromeReturn(); journalReturnId = captureCurrentPointId(); } // #1515: by id, not by element (a commit re-renders); journalDraft survives close/reopen (§6)
  journalOpen = true;
  document.getElementById('journal-strip').classList.add('on');
  const btn = document.getElementById('btn-journal');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderJournalStrip();
  requestAnimationFrame(() => document.getElementById('jr-input')?.focus());
}
function closeJournalStrip() {
  if (!journalOpen) return;   // #1515: idempotent, so no second door can undo the first's restore
  journalOpen = false;
  document.getElementById('journal-strip').classList.remove('on');
  const btn = document.getElementById('btn-journal');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const back = journalReturnId; journalReturnId = null;
  stripReturnFocus(back, 'btn-journal');
}
function renderJournalStrip() {
  const strip = document.getElementById('journal-strip');
  strip.innerHTML = '';
  if (!journalOpen) return;
  const iso = todayISO(), [y, mo, d] = isoParts(iso);   // negative-year-safe (#527)
  const row = document.createElement('div'); row.className = 'cap-row';

  const input = document.createElement('textarea');
  input.id = 'jr-input'; input.className = 'cap-input'; input.rows = 1; input.value = journalDraft;
  input.placeholder = "Type a point for today's journal…";
  input.setAttribute('aria-label', "Text for today's journal");
  input.spellcheck = true;
  input.addEventListener('input', () => { input.dataset.typed = '1'; journalDraft = input.value; goBtn.disabled = !input.value.trim(); autoGrowCapInput(input); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doJournalAdd(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeJournalStrip(); } // #1515: a handled key stops here; draft survives (§6)
    else if (!stripKeyEscapes(e)) e.stopPropagation();   // #1519: edits stay, listed global chords pass
  });
  row.appendChild(input);

  // the date it saves to, segmented: each part opens that level of the journal
  const chip = document.createElement('div'); chip.className = 'cap-chip';
  chip.setAttribute('role', 'group'); chip.setAttribute('aria-label', "Today's journal date");
  [[y, 'year', 1], [mo, 'month', 2], [d, 'day', 3]].forEach(([label, level, depth]) => {
    const seg = document.createElement('button'); seg.type = 'button'; seg.className = 'cap-chip-pick';
    seg.textContent = label;
    seg.title = 'Open journal ' + level;
    seg.setAttribute('aria-label', 'Open journal ' + level + ' ' + label);
    seg.addEventListener('click', () => openJournalLevel(depth));
    chip.appendChild(seg);
  });
  row.appendChild(chip);

  const goBtn = document.createElement('button'); goBtn.type = 'button'; goBtn.className = 'cap-go'; goBtn.textContent = 'Journal';
  goBtn.disabled = !journalDraft.trim();
  goBtn.addEventListener('click', () => doJournalAdd());
  row.appendChild(goBtn);
  strip.appendChild(row);
}
// Zoom to the year (depth 1), month (2) or day (3) node of today's journal path,
// creating the path as needed (the same find-or-create walk the entry uses). In
// file mode the day file IS the journal, so every segment opens today's file.
function openJournalLevel(depth) {
  // the strip stays open across the jump, same as the agenda when zooming from a chip
  const mode = root.journal?.mode || 'append';
  if (mode === 'file' && docLocation.directory) { openJournalEntry(); return; }
  const iso = todayISO(), segs = isoParts(iso);   // negative-year-safe (#527)
  pushUndo();
  const home = findOrCreateJournalHome();
  let parent = home, entry = home;
  for (let i = 0; i < depth; i++) {
    const r = findOrCreateChild(parent, segs[i], (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; }, i === 2);
    entry = r.entry; parent = r.entry;
  }
  markDirty(); render();
  zoomInto(entry.id, true); focusNode(entry.id);
}
function doJournalAdd() {
  const text = (journalDraft || '').replace(/\s+$/, '');
  if (!text.trim()) { flashHint('Type something to journal'); return; } // P4: never silent; the toast is the one feedback channel
  const mode = root.journal?.mode || 'append';
  if (mode === 'file' && docLocation.directory) {
    // file mode: the day file is the context; open/create it (navigates by nature) and append there.
    // DON'T clear the draft or close the strip until the append actually lands — the open is async
    // and can fail (folder access lost, file write, doc switch), and losing the user's typed text on
    // a silent failure is the worst outcome. journalDraft survives close/reopen (§6), so on any
    // failure we restore the strip with the text intact and say why (P4 — never silent, never drop).
    openJournalEntry().then(() => {
      const entry = root.children[0];
      if (!entry) { flashError('Could not open today’s journal file. Your note is still here.'); openJournalStrip(); return; }
      pushUndo(); appendJournalPoint(entry, text);
      journalDraft = '';
      closeJournalStrip();
      flashHint('✓ Journaled to ' + todayISO());
    }).catch(e => {
      flashError('Could not journal to file: ' + (e?.message || e) + '. Your note is still here.');
      openJournalStrip();   // draft intact — user can retry or switch modes
    });
    return;
  }
  pushUndo();
  const home = findOrCreateJournalHome();
  const { entry } = findOrCreateDatedEntry(home, todayISO(), (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; });
  appendJournalPoint(entry, text);
  journalCount++; journalDraft = '';
  // feedback rides the one toast channel (§6), same as capture
  flashHint('✓ Journaled ' + (journalCount === 1 ? '1 point' : journalCount + ' points') + ' · ' + todayISO());
  renderJournalStrip();
  document.getElementById('jr-input')?.focus();
}
function appendJournalPoint(entry, text) {
  const n = mkNode(text);
  n.type = deriveTypeFromText(text) || 'ul';
  n.checked = todoDoneFromText(text);
  if (entry.collapsed) entry.collapsed = false;
  entry.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, entry);
  markDirty(); render();
}

// Shared "dated log" home resolver (product-identity §8a substrate): a user-designated target
// point, else a top-level point whose first line is exactly `title`, else a freshly created one.
// Returns { home, staleTarget } — staleTarget true when a targetId was set but resolves nowhere,
// so the caller clears its OWN config pointer (journal / rollLog keep their own shape). Journal
// and the roll log both resolve here; the chronicle's in-world binding stays separate (it is bound
// by id only, never auto-created by title).
function findOrCreateNamedHome(targetId, title) {
  let stale = false;
  if (targetId) {
    const n = nodeById(targetId);
    if (n) return { home: n, staleTarget: false };
    stale = true;   // pointer set but dangling — caller clears its config
  }
  for (const ch of root.children) {
    if ((ch.text || '').split('\n', 1)[0].trim() === title) return { home: ch, staleTarget: stale };
  }
  pushUndo();
  const home = mkNode(title);
  home.type = 'ul';
  root.children.push(home);
  nodeMap.set(home.id, home);
  parentMap.set(home.id, root);
  markDirty();
  return { home, staleTarget: stale };
}
function findOrCreateJournalHome() {
  const { home, staleTarget } = findOrCreateNamedHome(root.journal?.targetId, 'Journal');
  if (staleTarget) root.journal = { mode: root.journal?.mode || 'append', targetId: null };
  return home;
}
