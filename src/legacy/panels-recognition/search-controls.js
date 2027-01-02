

// ══════════════════ DOMAIN: Panels & recognition surfaces ══════════════════
// ── #1509: what a search says when the view is ZOOMED ───────────────────────────────────────────
// The count and the empty state are scoped to the zoom root, so a search must say when the zoom
// is hiding matches: a count that silently means something narrower than it says is the P4 case
// #1331 named on the pill side ("0 here · N in document") and WS-2 named across documents
// ("Found in other documents · N").
//
// Pure, and the whole P4 decision lives here: qualify ONLY when the zoom is actually hiding
// matches. Zoomed with nothing elsewhere reads exactly as it did, because there is nothing to say
// and a qualifier on every search would train the reader to skip it.
function searchScopeSay(inScope, inDoc, zoomed) {
  const points = (k) => k === 1 ? '1 matching point' : k + ' matching points';
  if (!zoomed || inDoc <= inScope) return points(inScope);
  return points(inScope) + ' here \u00b7 ' + inDoc + ' in this document';
}
// The empty state's sentence, same rule. Kept beside its announcement so the two cannot drift into
// describing the same state differently.
// How many points match the LIVE search, split into "inside the current zoom" and "in the whole
// document". ONE walk, threading ancestor tag text the way this count always has (#1443: without the
// thread each node re-walks its own ancestor chain). Unzoomed the two numbers are equal and the walk
// is the size it always was, because vp IS root.
function searchMatchCounts(vp) {
  const states = knownStates();
  const needTags = searchTerms.some(t => t.kind === 'tag');
  const seed = ancestorTagText(ancestorsOf(root), states) + ' ' + stripStateTags(tagScanText(root.text), states);
  let inScope = 0, inDoc = 0;
  const walk = (node, anc, scoped) => {
    if (nodeMatchesSearch(node, anc)) { inDoc++; if (scoped) inScope++; }
    const kids = needTags ? extendAncTagText(anc, node.text, states) : '';
    const kidScope = scoped || node === vp;
    (node.children || []).forEach(c => walk(c, kids, kidScope));
  };
  (root.children || []).forEach(c => walk(c, seed, vp === root));
  return { inScope, inDoc };
}
function searchEmptySay(query, inDoc, zoomed, inNote, touch) {
  const where = inNote ? 'Nothing in this document matches ' : 'Nothing matches ';
  const head = zoomed && inDoc > 0
    ? 'Nothing in this zoom matches \u201c' + query + '\u201d. '
      + (inDoc === 1 ? '1 match is' : inDoc + ' matches are') + ' elsewhere in this document.'
    : where + '\u201c' + query + '\u201d.';
  return touch ? head : head + ' Press Esc to clear';
}

// ─── search wiring ────────────────────────────────────────────────────────────

let searchDebounce = null;

function cancelPendingSearch() {
  clearTimeout(searchDebounce);
  searchDebounce = null;
}

function applySearch(q, pendingOnly = false) {
  const pending = searchDebounce !== null;
  cancelPendingSearch();
  if (pendingOnly) {
    const settled = q === searchQuery;
    if (settled || !pending) return settled;
  }
  searchQuery = q;
  searchQueryLC = q.toLowerCase();
  searchTerms = parseSearchQuery(q);
  document.getElementById('search-clear').classList.toggle('on', !!q);
  syncSearchSave();
  render();
  renderWorkspaceSearchResults(q);   // WS-2: refresh cross-doc results (covers typing, clear, programmatic)
  const problems = renderSearchProblems(searchTerms);
  if (searchQueryLC && searchTerms.length) {       // P3: a filter that repaints without moving focus announces (UXP-88)
    const vp = zoomRoot.id ? nodeById(zoomRoot.id) : root;
    // The walk threads ancestor tag text so no node re-walks its own chain; it lives in
    // searchMatchCounts (#1443). One walk from ROOT, both totals, so the announcement can say what
    // the zoom is hiding (#1509).
    const { inScope: n, inDoc: docN } = searchMatchCounts(vp);
    const count = searchScopeSay(n, docN, zoomRoot.id != null);
    // ONE live-region write, not two: each clears the region then rAF-sets it, so a second write
    // swallows the first. The reason leads — "0 matching points" is the misleading half.
    announce(problems.length ? problems[0].message + ' ' + count : count);
  }
  return true;
}

// The #sh-invalid island: the search box's rendering of searchTermProblems. Returns the problems
// so applySearch can fold the first into its single announce(). The island alone is not enough for
// a screen reader: #search-hint is the box's aria-describedby, and that is read on FOCUS, not when
// its text changes under a caret that never moved.
function renderSearchProblems(terms) {
  // Only pay knownStates() when there is something to explain. It is _varsVer-cached, so the cost
  // is a miss at most once per edit, but the overwhelmingly common query has nothing invalid in it
  // and should walk nothing at all (guidance/performance.md: the keystroke path stays cheap).
  // The gate also has to admit a GROUPING attempt, whose terms are kind:'text', not
  // 'invalid' — otherwise the search box is the one surface that never explains a bracket while the
  // roll and the query pill both do (P1: one explanation everywhere). The added test is a paren scan
  // over already-parsed term values, so a query with no bracket in it still walks nothing (#1367).
  const problems = (terms || []).some(t => t.kind === 'invalid' || (t.kind === 'text' && /[()]/.test(t.value || '')))
    ? searchTermProblems(terms, { states: [...knownStates()], typing: true }) : [];
  const el = document.getElementById('sh-invalid');
  if (el) { el.textContent = problems.map(p => p.message).join(' '); el.hidden = !problems.length; }
  return problems;
}

function leaveSearch(options) {
  const sb = document.getElementById('search-box');
  sb.value = '';
  applySearch('');
  sb.blur();
  restoreChromeReturn(null, options);
}

document.getElementById('search-box').addEventListener('input', function() {
  const q = this.value.trim();
  // toggle the clear affordance instantly for responsiveness; defer the walk
  document.getElementById('search-clear').classList.toggle('on', !!q);
  syncSearchSave();
  cancelPendingSearch();
  searchDebounce = setTimeout(() => applySearch(q, true), 140);
});
// The same caret-safe pattern as the save star and the saved chips (#588). Swallow mousedown so
// clicking ✕ never blurs the box, and refocus the box after clearing — otherwise clearing removes
// the .on class that is the button's only display driver, the focused control vanishes, and the
// browser drops focus to <body>. Refocusing also keeps the panel open, matching the star.
document.getElementById('search-clear').addEventListener('mousedown', e => e.preventDefault());
document.getElementById('search-clear').addEventListener('click', () => {
  const sb = document.getElementById('search-box');
  sb.value = '';
  applySearch('');
  sb.focus();
});
// WebKit can clear the editor selection on blur. Arm once, before moving focus.
{
  const field = document.getElementById('search-box');
  let requesting = false;
  const enterSearch = e => {
    if (requesting) return;
    if (document.activeElement !== field || e.type === 'focus') armChromeReturn();
    if (e.type === 'searchrequest') {
      requesting = true;
      try { field.focus(); field.select(); }
      finally { requesting = false; }
    }
    renderSavedSearches();
    renderWorkspaceSearchResults(field.value.trim());
  };
  field.addEventListener('focus', enterSearch);
  field.addEventListener('searchrequest', enterSearch);
}

// ── saved searches wiring ──
// The star toggles the current query in root.savedSearches (the bookmark model:
// filled = saved, click again forgets). Saved queries render as chips in the
// focus-shown panel — click/Enter applies, ✕/Delete forgets. mousedown is
// prevented on star and chips so the search box keeps its caret throughout.
function syncSearchSave() {
  const btn = document.getElementById('search-save');
  const q = document.getElementById('search-box').value.trim();
  btn.classList.toggle('on', !!q);
  const saved = isSavedSearch(root.savedSearches, q);
  btn.setAttribute('aria-pressed', String(saved));
  btn.title = saved ? 'Forget this search' : 'Save this search';
  btn.setAttribute('aria-label', 'Save this search');
  setIcon(btn, saved ? '★' : '☆');
}

let savedChipQueries;
function renderSavedSearches() {
  const sec = document.getElementById('sh-saved');
  const list = document.getElementById('sh-saved-list');
  const items = root.savedSearches || [];
  sec.hidden = !items.length;
  savedChipQueries = new WeakMap();
  list.innerHTML = '';
  for (const q of items) {
    const chip = document.createElement('span');
    chip.className = 'sh-chip';
    chip.setAttribute('role', 'button');
    chip.setAttribute('tabindex', '0');
    chip.dataset.q = q;
    savedChipQueries.set(chip, q);
    chip.setAttribute('aria-label', `Apply saved search: ${q}`);
    const qEl = document.createElement('span');
    qEl.className = 'sh-chip-q';
    qEl.textContent = q;
    const x = document.createElement('span');
    x.className = 'sh-chip-x';
    x.setAttribute('role', 'button');
    x.setAttribute('tabindex', '0');
    x.setAttribute('aria-label', `Forget saved search: ${q}`);
    x.title = 'Forget';
    x.textContent = '✕';
    chip.append(qEl, x);
    list.appendChild(chip);
  }
}

function applySavedChip(q) {
  const sb = document.getElementById('search-box');
  sb.value = q;
  applySearch(q);
  sb.focus();
}

function forgetSavedSearch(q, { toggle = false } = {}) {
  if (!q?.trim()) return;
  const current = root.savedSearches || [];
  const next = toggleSavedSearch(current, q);
  if (!toggle && next.length >= current.length) return;
  function apply(items) {
    const added = items.length > (root.savedSearches || []).length;
    root.savedSearches = items;
    markDirty();
    const focused = document.activeElement;
    const chip = focused.closest('.sh-chip');
    // Keep the focus-within panel open while its chips are replaced.
    if (chip) document.getElementById('search-box').focus();
    else renderSavedSearches();
    syncSearchSave();
    flashHint(added ? `Saved search “${q}”` : `Forgot saved search “${q}”`);
    if (chip) {
      const match = [...shSavedList.children].find(el => el.dataset.q === chip.dataset.q);
      const target = focused === chip ? match : match?.querySelector('.sh-chip-x');
      (target || document.getElementById('search-box')).focus();
    }
  }
  pushUndo(undefined, { kind: 'saved-search', prev: current, next, apply,
    size: JSON.stringify(current).length + JSON.stringify(next).length });
  apply(next);
  if (!toggle) document.getElementById('search-box').focus();
}

// WS-2: cross-doc search results in the focus-shown search panel. The in-doc filter (render()
// dims the current doc to its matches) is unchanged; this surfaces matches in OTHER workspace
// docs as a "Found in other documents · N" list, each row jumping to its point. Shown only when a
// folder is connected, the query is non-empty, and there are other-doc hits.
function renderWorkspaceSearchResults(query) {
  const sec  = document.getElementById('sh-workspace');
  const list = document.getElementById('sh-workspace-list');
  if (!sec || !list) return;
  const results = (docLocation.directory && workspaceIndex && query)
    ? searchWorkspace(query, workspaceIndex, root.docId) : [];
  if (!results.length) { sec.hidden = true; list.innerHTML = ''; return; }
  // UXP-146: a truncated set reads "50+" so the count doesn't imply completeness (P4). Every hit is
  // still reachable — jumping into any doc gives full uncapped in-doc search there.
  document.getElementById('sh-workspace-title').textContent = `Found in other documents · ${results.length}${results.capped ? '+' : ''}`;
  list.innerHTML = '';
  results.forEach(({ docId, nodeId, title, docName, snippet }) => {
    const row = document.createElement('div');
    row.className = 'sh-ws-item';
    row.setAttribute('role', 'listitem');   // #591: an honest list (the container is role=list); it never implemented the listbox keyboard contract
    row.setAttribute('tabindex', '0');
    row.setAttribute('aria-label', `${title}, in ${displayName(docName || 'another document')}`);
    const t = document.createElement('span'); t.className = 'sh-ws-title'; t.textContent = title;
    const d = document.createElement('span'); d.className = 'sh-ws-doc';   d.textContent = ` · ${displayName(docName || 'another document')}`;
    row.append(t, d);
    if (snippet && snippet !== title) {
      const s = document.createElement('div'); s.className = 'sh-ws-snip'; s.textContent = snippet; row.appendChild(s);
    }
    const go = () => openWorkspaceSearchHit(docId, nodeId);
    // #590: the saved-chip activation model — swallow mousedown so the caret stays in the search
    // box (no blur, panel stays open), then act on click. A mouse user can drag off to cancel, and
    // the panel's two islands (saved chips + these rows) teach the same muscle memory.
    row.addEventListener('mousedown', e => e.preventDefault());
    row.addEventListener('click', () => go());
    row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    list.appendChild(row);
  });
  sec.hidden = false;
}

// Jump to a workspace search hit: switch to its doc (dirty-guarded), drop the filter for a
// clean landing, then zoom to the point. A cancelled discard (ok === false) aborts the jump.
function openWorkspaceSearchHit(docId, nodeId) {
  const name = workspaceIndex?.nameByDocId?.get(docId);
  if (!name) return;
  switchWorkspaceDoc(name).then(ok => {
    if (!ok) return;
    document.getElementById('search-box').value = '';
    applySearch('');
    if (nodeById(nodeId)) zoomInto(nodeId);
  });
}

document.getElementById('search-save').addEventListener('mousedown', e => e.preventDefault());
document.getElementById('search-save').addEventListener('click', () => {
  const q = document.getElementById('search-box').value.trim();
  forgetSavedSearch(q, { toggle: true });
});

document.getElementById('search-box').addEventListener('searchrestore', () => {
  cancelPendingSearch();
  renderSavedSearches();
  syncSearchSave();
  renderWorkspaceSearchResults('');
  renderSearchProblems([]);
});

const shSavedList = document.getElementById('sh-saved-list');
shSavedList.addEventListener('mousedown', e => e.preventDefault());
shSavedList.addEventListener('click', e => {
  const chip = e.target.closest('.sh-chip');
  if (!chip?.dataset.q || savedChipQueries.get(chip) !== chip.dataset.q) return;
  if (e.target.closest('.sh-chip-x')) forgetSavedSearch(chip.dataset.q);
  else applySavedChip(chip.dataset.q);
});
shSavedList.addEventListener('keydown', e => {
  const chip = e.target.closest('.sh-chip');
  if (!chip?.dataset.q || savedChipQueries.get(chip) !== chip.dataset.q) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (e.target.closest('.sh-chip-x')) forgetSavedSearch(chip.dataset.q);
    else applySavedChip(chip.dataset.q);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.target.closest('.sh-chip-x')) {
    e.preventDefault();
    forgetSavedSearch(chip.dataset.q);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    document.getElementById('search-box').focus();
  }
});
syncSearchSave();
renderSavedSearches();

// Some legend chips are TEMPLATES, not operators: their labels carry a placeholder standing in
// for something only the author can supply (`key:value`, `#tag`, `-term`, `start:<date`, `a | b`,
// ...). Run literally, the app would deliver a verdict on a teaching string it typed itself ("0
// matching points", or every point by accident), and that is the correct literal reading, so
// searchTermProblems has nothing to say about it.
//
// So a template chip pastes, SELECTS its placeholder (insertAndSelect) ready to type over, and
// answers instead of filtering, the same idiom as the @ Query dialog's chips, so `#tag` behaves
// one way on both surfaces (P1). A complete operator (`is:todo`, `has:tag`, `priority:A`, ...)
// still filters at once (#1513).
//
// The map is EXPLICIT rather than sniffed. A heuristic ("does the label look like metasyntax?")
// would have to call `has:tag` a template (it is a real operator) and `priority:A` an operator (it
// is), and no rule separates them -- only the legend's author knows. A census test pins every
// interactive chip as classified one way or the other, so a new row fails until it is.
const CHIP_TEMPLATES = {
  '#tag': 'tag',
  '#tag/sub': 'tag/sub',
  'start:<date': 'date',
  '-term': 'term',
  '"a b"': 'a b',
  'a | b': 'a',
  'has:key': 'key',
  'key:value': 'key',
  'key:>N': 'key',
  'key:<=N': 'key',
  'state:value': 'value',
  'var:name': 'name',
};
// test hook: the chip-template census in tests/test.mjs is its only caller.
function chipTemplateLabels() { return Object.keys(CHIP_TEMPLATES); }
// Where the placeholder sits inside the label, or null when the label is a complete operator.
// Two-placeholder labels (`key:value`, `a | b`) hand back the FIRST, which is what the @ Query
// dialog's `key:` chip already selects -- you type the property name, tab along, type the value.
function chipTemplateSpan(label) {
  const s = String(label ?? '');
  const ph = Object.prototype.hasOwnProperty.call(CHIP_TEMPLATES, s) ? CHIP_TEMPLATES[s] : null;
  if (!ph) return null;
  const at = s.indexOf(ph);
  return at < 0 ? null : { ph, start: at, end: at + ph.length };
}
// P4: picking a template chip is not a silent no-op. It says what landed and what to do with it.
function chipTemplateSay(label) {
  const t = chipTemplateSpan(label);
  return t ? `${label} is a template, not a filter yet. Type over "${t.ph}" to search.` : null;
}
function chipAriaLabel(label) {
  return chipTemplateSpan(label) ? `Insert the ${label} template into the search`
                                 : `Add ${label} to the search`;
}

// In Guided the cheatsheet example chips are clickable: click one (or
// Enter/Space) to ADD its token to the search box, so you can build a query by picking. A complete
// operator runs at once; a TEMPLATE chip lands with its placeholder selected and runs nothing
// (#1513, CHIP_TEMPLATES above).
// The rows are display:none outside Guided, so hidden chips aren't focusable and this stays
// Guided-only for free. mousedown+preventDefault keeps the caret in the search box (the saved-chip
// model), so the panel never blurs shut mid-click.
(function wireSearchExamples() {
  const hint = document.getElementById('search-hint');
  if (!hint) return;
  // #1511: NOT every kbd in the legend is a filter chip. Five trailing rows document AUTHORING
  // syntax -- {query:}, {count:}, {roll:}, {roll folder:} and /querybase -- and a pill body pasted
  // into the search box is not a filter. They carry data-doc and are documentation, not doors; the
  // row text already names the real door (@ Query, @ Count, /querybase).
  const CHIP_SEL = '.sh-row kbd:not([data-doc])';
  // ROVING TABINDEX. The filter chips are deliberately keyboard-operable (they insert a token, so
  // P3 requires it), but a tab stop per chip would make a Guided keyboard user walk every one to
  // reach the next real control. Exactly one chip is a tab stop; arrows move within the group.
  // No count is written here: a number in
  // prose cannot be checked. A test pins the real split instead.
  // The pattern is this file's own, used by the agenda calendar grid, the table grid (#443) and
  // the tablist: one 0, the rest -1, and the swap happens on move.
  //
  // No tier gate needed: Standard and Lean hide .sh-row entirely, and display:none already takes
  // the chips out of the tab order (measured: 0 focusable in both).
  // Read the group live on every move — the panel's rows are built once, but reading fresh keeps
  // this honest if a row is ever added. forEach (not spread) on the seeding pass: this line runs
  // at load, and the headless test harness's document stub is forEach-able but NOT iterable, so a
  // spread here throws before the file finishes executing and strands every later `let` in TDZ.
  const chips = () => [...hint.querySelectorAll(CHIP_SEL)];
  hint.querySelectorAll(CHIP_SEL).forEach((k, i) => {
    k.setAttribute('role', 'button');
    k.setAttribute('tabindex', i === 0 ? '0' : '-1');
    // A template chip says what it does, and carries its placeholder in data-tmpl so the
    // classification is readable in the DOM rather than only inside a closure (#1513).
    const t = chipTemplateSpan(k.textContent);
    if (t) k.setAttribute('data-tmpl', t.ph);
    k.setAttribute('aria-label', chipAriaLabel(k.textContent));
  });
  const rove = (from, to) => {
    if (!to || to === from) return;
    from.setAttribute('tabindex', '-1');
    to.setAttribute('tabindex', '0');
    to.focus();
  };
  const applyExample = tok => {
    const sb = document.getElementById('search-box');
    const cur = sb.value.trim();
    const head = cur ? `${cur} ` : '';       // stack filters by picking several
    sb.value = head + tok;
    const t = chipTemplateSpan(tok);
    if (t) {
      // #1513: a TEMPLATE lands ready to type over and runs NOTHING -- the same idiom as the
      // @ Query dialog's chips (insertAndSelect), so `#tag` behaves one way on both
      // surfaces. Deliberately no applySearch: the pasted string is metasyntax, and answering it
      // means blanking the outline over a placeholder the user has not filled in yet.
      cancelPendingSearch();
      sb.focus();
      sb.setSelectionRange(head.length + t.start, head.length + t.end);
      announce(chipTemplateSay(tok));
      return;
    }
    applySearch(sb.value);
    sb.focus();
    const n = sb.value.length; sb.setSelectionRange(n, n);
  };
  hint.addEventListener('mousedown', e => {
    const k = e.target.closest(CHIP_SEL);
    if (!k) return;
    e.preventDefault();   // keep the search box focused so the panel stays open
    applyExample(k.textContent);
  });
  hint.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const k = e.target.closest(CHIP_SEL);
    if (!k) return;
    e.preventDefault();
    applyExample(k.textContent);
  });
  // Arrow / Home / End navigation within the group, plus Escape outward. The rows are RAGGED (one
  // to three chips each), so unlike the calendar grid there is no fixed column count: left/right
  // walk the flat document order the way the legend reads, and up/down jump to the first chip of
  // the adjacent .sh-row, which is what "a row" means here.
  hint.addEventListener('keydown', e => {
    const k = e.target.closest(CHIP_SEL);
    if (!k) return;
    // ESCAPE RESOLVES OUTWARD, ONE LEVEL (P1-3). A chip sits inside the search excursion, so the
    // first Escape leaves the chips for the box WITHOUT clearing, and a second Escape hits the
    // search box's own handler, which clears and restoreChromeReturn()s the caret. Collapsing both
    // into one would throw away the query the user just built. The panel stays open either way:
    // #search-hint is inside #search-wrap, and the panel opens on :focus-within.
    if (e.key === 'Escape') { e.preventDefault(); document.getElementById('search-box').focus(); return; }
    if (!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp','Home','End'].includes(e.key)) return;
    const all = chips();
    const i = all.indexOf(k);
    if (i < 0) return;
    e.preventDefault();
    let to = null;
    if (e.key === 'ArrowRight') to = all[i + 1];
    else if (e.key === 'ArrowLeft') to = all[i - 1];
    else if (e.key === 'Home') to = all[0];
    else if (e.key === 'End') to = all[all.length - 1];
    else {
      const rows = [...hint.querySelectorAll('.sh-row')];
      const r = rows.indexOf(k.closest('.sh-row'));
      const next = rows[r + (e.key === 'ArrowDown' ? 1 : -1)];
      to = next?.querySelector('kbd');
    }
    rove(k, to);
  });
})();
document.getElementById('search-box').addEventListener('keydown', e => {
  if (isImeKey(e)) { e.stopPropagation(); return; }
  if (e.key === 'Escape') {
    leaveSearch({ mountNow: true }); // The next key can arrive before paint.
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    const q = e.currentTarget.value.trim();
    if (!applySearch(q, true)) return; // An unfilled example template isn't a filter.
    const row = q ? flatRows.find(r => r.highlight) : flatRows[0];
    if (row) focusNode(row.node.id, { mountNow: true });
  }
});

// hashtag clicks
document.getElementById('outline').addEventListener('mousedown', e => {
  if (e.target.closest('.hashtag')) { e.preventDefault(); e.stopPropagation(); }
}, true);
