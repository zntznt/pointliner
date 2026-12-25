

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
function searchEmptySay(query, inDoc, zoomed, inNote) {
  const where = inNote ? 'Nothing in this document matches ' : 'Nothing matches ';
  const head = zoomed && inDoc > 0
    ? 'Nothing in this zoom matches \u201c' + query + '\u201d. '
      + (inDoc === 1 ? '1 match is' : inDoc + ' matches are') + ' elsewhere in this document.'
    : where + '\u201c' + query + '\u201d.';
  return head + ' Press Esc to clear';
}

// ─── search wiring ────────────────────────────────────────────────────────────

let searchDebounce = null;

// Apply a search query and re-render. Heavy keystroke-driven searches go
// through the debounced input handler; direct actions (clear, Esc, hashtag)
// call this immediately.
function applySearch(q) {
  clearTimeout(searchDebounce);
  searchQuery = q;
  searchQueryLC = q.toLowerCase();
  searchTerms = parseSearchQuery(q);
  document.getElementById('search-clear').classList.toggle('on', !!q);
  syncSearchSave();
  render();
  renderWorkspaceSearchResults(searchQuery);   // WS-2: refresh cross-doc results (covers typing, clear, programmatic)
  const problems = renderSearchProblems(searchTerms);
  if (searchQueryLC && searchTerms.length) {       // P3: a filter that repaints without moving focus announces (UXP-88)
    const vp = focusedId ? nodeById(focusedId) : root;
    // The walk threads ancestor tag text so no node re-walks its own chain; it lives in
    // searchMatchCounts (#1443). One walk from ROOT, both totals, so the announcement can say what
    // the zoom is hiding (#1509).
    const { inScope: n, inDoc: docN } = searchMatchCounts(vp);
    const count = searchScopeSay(n, docN, focusedId != null);
    // ONE live-region write, not two: each clears the region then rAF-sets it, so a second write
    // swallows the first. The reason leads — "0 matching points" is the misleading half.
    announce(problems.length ? problems[0].message + ' ' + count : count);
  }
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

document.getElementById('search-box').addEventListener('input', function() {
  const q = this.value.trim();
  // toggle the clear affordance instantly for responsiveness; defer the walk
  document.getElementById('search-clear').classList.toggle('on', !!q);
  syncSearchSave();
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => applySearch(q), 140);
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
document.getElementById('search-box').addEventListener('focus', () => {
  armChromeReturn();
  renderSavedSearches();   // refresh after doc loads/switches — cheap, n is small
  renderWorkspaceSearchResults(document.getElementById('search-box').value.trim());  // WS-2: re-show cross-doc hits for an active query
});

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
  btn.setAttribute('aria-label', btn.title);
  setIcon(btn, saved ? '★' : '☆');
}

function renderSavedSearches() {
  const sec = document.getElementById('sh-saved');
  const list = document.getElementById('sh-saved-list');
  const items = root.savedSearches || [];
  sec.hidden = !items.length;
  list.innerHTML = '';
  for (const q of items) {
    const chip = document.createElement('span');
    chip.className = 'sh-chip';
    chip.setAttribute('role', 'button');
    chip.setAttribute('tabindex', '0');
    chip.dataset.q = q;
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

function forgetSavedSearch(q) {
  pushUndo(); // doc-level config rides the root snapshot (UXP-82)
  root.savedSearches = toggleSavedSearch(root.savedSearches, q); // present → removed
  markDirty();
  flashHint(`Forgot saved search “${q}”`);
  renderSavedSearches();
  syncSearchSave();
  document.getElementById('search-box').focus();
}

// WS-2: cross-doc search results in the focus-shown search panel. The in-doc filter (render()
// dims the current doc to its matches) is unchanged; this surfaces matches in OTHER workspace
// docs as a "Found in other documents · N" list, each row jumping to its point. Shown only when a
// folder is connected, the query is non-empty, and there are other-doc hits.
function renderWorkspaceSearchResults(query) {
  const sec  = document.getElementById('sh-workspace');
  const list = document.getElementById('sh-workspace-list');
  if (!sec || !list) return;
  const results = (workspaceDir && workspaceIndex && query)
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
  if (!q) return;
  root.savedSearches = toggleSavedSearch(root.savedSearches, q);
  markDirty();
  renderSavedSearches();
  syncSearchSave();
});

const shSavedList = document.getElementById('sh-saved-list');
shSavedList.addEventListener('mousedown', e => e.preventDefault());
shSavedList.addEventListener('click', e => {
  const chip = e.target.closest('.sh-chip');
  if (!chip) return;
  if (e.target.closest('.sh-chip-x')) forgetSavedSearch(chip.dataset.q);
  else applySavedChip(chip.dataset.q);
});
shSavedList.addEventListener('keydown', e => {
  const chip = e.target.closest('.sh-chip');
  if (!chip) return;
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
  if (e.key === 'Escape') {
    document.getElementById('search-box').value = '';
    applySearch('');
    document.getElementById('search-box').blur();
    restoreChromeReturn(); // back to exactly where the caret stood before the excursion
  } else if (e.key === 'ArrowDown') {
    // step from the search field into the outline: first match while filtering,
    // else the first displayed point
    e.preventDefault();
    const row = flatRows.find(r => r.highlight) ?? flatRows.find(r => !r.searchCtx);
    if (row) focusNode(row.node.id);
  }
});

// hashtag clicks
document.getElementById('outline').addEventListener('mousedown', e => {
  if (e.target.closest('.hashtag')) { e.preventDefault(); e.stopPropagation(); }
}, true);
// #1329: drag an image from a web page onto the outline → a new point that references it. A LOCAL image
// FILE has no durable path in a browser, so it gets guidance, not a dead blob:. The claim is deliberately
// narrow: `Files`, or a web payload (uri-list/html) that is NOT over the point you are editing — so it never
// steals the internal bullet-reorder drag (text/plain only) or a native text-drop into an editing caret.
function externalDropContent(dt) {
  const fromHtml = imgSrcFromHtml(dt.getData('text/html'));
  if (fromHtml && fromHtml.src) return { url: fromHtml.src, alt: fromHtml.alt || 'image' };
  const uri = (dt.getData('text/uri-list') || '').split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('#'));
  if (uri && isImageUrl(uri)) return { url: uri, alt: 'image' };
  const plain = (dt.getData('text/plain') || '').trim();
  if (isImageUrl(plain)) return { url: plain, alt: 'image' };
  const text = uri || plain;                      // a non-image URL/text we claimed — keep it, don't lose it
  return text ? { text } : null;
}
function dragCarriesExternal(e) {
  const types = [...(e.dataTransfer?.types || [])];
  const hasFile = types.includes('Files');
  const hasWeb = types.includes('text/uri-list') || types.includes('text/html');
  // a point's content is contenteditable in BOTH display and edit mode; only [data-editing] marks the point
  // whose caret is live, so gate on that (not isContentEditable, which is always true here).
  const editing = !!e.target.closest?.('[data-editing]');
  return hasFile || (hasWeb && !editing);
}
// The first dropped file Open would take (the same names its file input accepts), or null.
function droppedDocFile(files) {
  return [...(files || [])].find(f => /\.(opml|xml)$/i.test(f.name || '') || /opml/i.test(f.type || '')) || null;
}
// File > Open by drag: the picker-free path the "picker refused" message points at.
// shortcut: opens unbound (Save picks or downloads), a FileSystemFileHandle from the drag would let Save write in place
async function openDroppedFile(file) {
  if (unsavedToDisk() && !await openConfirmDialog({
    title: 'Discard unsaved changes?',
    message: 'Your current document has changes not saved to its file. Opening a different one will discard them permanently.',
    confirmLabel: 'Discard', cancelLabel: 'Keep editing',
  })) return;
  try { const text = await file.text(); await adoptDocWithRestorePoint(fromOpml(text), { fileName: file.name }); }
  catch (e) { flashError('Invalid file: ' + e.message); }
}
// Anywhere on the page, not only the outline. A file drop nothing claims would otherwise fall
// through to the browser, which opens the file in place of the app.
function handlePageFileDrop(e) {
  if (e.defaultPrevented || ![...(e.dataTransfer?.types || [])].includes('Files') || e.target.closest?.('input[type=file]')) return;
  e.preventDefault();
  if (e.type !== 'drop') return;
  const doc = droppedDocFile(e.dataTransfer.files);
  if (doc) openDroppedFile(doc);
  else flashHint('Only an OPML document can be opened by dropping it here.');
}
document.addEventListener('dragover', handlePageFileDrop);
document.addEventListener('drop', handlePageFileDrop);
function handleExternalDrop(e) {
  if (!dragCarriesExternal(e)) return;            // not ours — let native / internal reorder handle it
  const dt = e.dataTransfer;
  if ([...(dt.files || [])].some(f => /^image\//i.test(f.type))) {
    e.preventDefault();
    flashHint('To add a local image, save it beside your document and reference it, like ![](photo.jpg). A drag cannot pass a file\'s location to the app.');
    return;
  }
  const got = externalDropContent(dt);
  if (!got) return;
  const url = got.url && safeUrl(got.url, true) ? got.url : null;
  e.preventDefault();
  const md = url ? `![${got.alt}](${url})` : got.text;
  const target = (() => { const id = e.target.closest?.('.node-content')?.dataset.id; return id ? nodeById(id) : null; })();
  const parent = target ? (parentOf(target.id) || root) : root;
  pushUndo();
  const nn = mkNode(md);
  stampNewPoints([nn]);   // #1614: the drag twin of pasting the same image or text, which stamps
  if (target) { const i = parent.children.findIndex(c => c.id === target.id); parent.children.splice(i < 0 ? parent.children.length : i + 1, 0, nn); }
  else root.children.push(nn);
  buildIndex(root, null); markDirty(); render();
  focusNode(nn.id);
  if (url) maybeOfferWebImageConsent(url);
}
document.getElementById('outline').addEventListener('dragover', e => {
  if (dragCarriesExternal(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
});
document.getElementById('outline').addEventListener('drop', handleExternalDrop);
// Apply a tag chip's filter — shared by the click handler and the Enter/Space
// keyboard twin in the node-content keydown (the caret-invariant pattern: the
// chip is tabindex="-1", reached via AT, and acts without a mousedown→click).
function searchHashtag(tag) {
  const q = tag.dataset.tag;
  const sb = document.getElementById('search-box');
  sb.value = q;
  applySearch(q);
  // Land in the search box, like every other control that sets a query: the tags-panel row,
  // applySavedChip, the search-legend chip and revealCheckOffenders run this same idiom (#1394).
  //
  // NOT a caret-invariant concern, which is why this covers the pointer path too and not only the
  // keyboard (contrast #1391). The mousedown handler swallows its event so the CLICK never moves the
  // caret, but applySearch() re-renders, which destroys the edited row on both paths anyway. Landing
  // in the box is better than <body>, and it is where the query the user just applied lives (P1).
  sb.focus();
}
document.getElementById('outline').addEventListener('click', e => {
  const tag = e.target.closest('.hashtag');
  if (!tag) return;
  searchHashtag(tag);
});

// hidden-note indicator + spoiler-block reveals + clock advance (same delegated pattern as
// hashtags: mousedown is swallowed so the caret never moves — the caret invariant — and click acts)
document.getElementById('outline').addEventListener('mousedown', e => {
  // .clock-computed is a display value (like a cookie), not a control — let its mousedown
  // fall through to normal caret placement; only a manual clock swallows it.
  if (e.target.closest('.note-ind') || e.target.closest('.md-spoiler') || e.target.closest('.clock:not(.clock-computed)') || e.target.closest('.act-pill')) { e.preventDefault(); e.stopPropagation(); }
}, true);
document.getElementById('outline').addEventListener('click', e => {
  const ind = e.target.closest('.note-ind');
  if (ind) openNoteEditor(ind.dataset.noteId);
  const sp = e.target.closest('.md-spoiler');
  if (sp) toggleSpoiler(sp);
  const clk = e.target.closest('.clock:not(.clock-computed)');
  // a long-press already stepped this clock back (touch), so the trailing click must not
  // also advance it — the same trailing-click suppression the bullet long-press uses.
  if (clk && !_clockLongPressed) advanceClockAt(clk, e.shiftKey ? -1 : 1);   // Shift-click steps back (desktop)
  // On touch there is no Shift, so step-back is a hidden long-press; teach it in the moment the
  // first time a touch user taps a clock. Fires on ANY touch device (not Guided-only) because
  // step-back is otherwise unreachable on touch: a genuine reachability gap, not a teaching aid.
  // Once ever, via the shared nudge-seen registry (so it never re-nags, verbosity aside).
  if (clk && !_clockLongPressed && IS_TOUCH && !nudgeSeen('clock-touch')) {
    markNudgeSeen('clock-touch');
    flashHint('Tip: tap a clock to advance it, press and hold to step it back.');
  }
  _clockLongPressed = false;
  const chip = e.target.closest('.prop-chip');
  if (chip) openPropChip(chip);
  // #1199: a {…} that did not become a pill carries a good "why" (braceAttemptReason, #1159/#1127) in
  // its title — but the span is not focusable (tabindex=-1 / role-less by design, the running-prose
  // rule UXP-238 upheld), so on a laptop that sentence is hover-only and the person who needs it never
  // sees it (the #1021 dead-element shape). Flash it on click, reading the reason stashed at render
  // (data-reason) so nothing recomputes. NOT preventDefaulted: the click still places the caret, so a
  // click also lets you fix the formula. AT keeps the existing aria-label + #a11y-live path.
  const ba = e.target.closest('.brace-attempt');
  if (ba && ba.dataset.reason) flashHint(ba.dataset.reason);
  const ap = e.target.closest('.act-pill');
  if (ap) runActionPill(ap);
});
// Touch has no Shift, so step-back on a manual clock is a LONG-PRESS (tap still advances) —
// the bullet's tap-vs-long-press precedent. Timer starts on pointerdown, cancels on movement
// slop or an early release; if it fires, it steps back and flags the trailing click to no-op.
let _clockLongPressed = false;
if (IS_TOUCH) {
  const outlineEl = document.getElementById('outline');
  let lpTimer = null, lpX = 0, lpY = 0;
  const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
  outlineEl.addEventListener('pointerdown', e => {
    const clk = e.target.closest?.('.clock:not(.clock-computed)');
    if (!clk) return;
    lpX = e.clientX; lpY = e.clientY;
    lpTimer = setTimeout(() => {
      lpTimer = null;
      _clockLongPressed = true;            // suppress the trailing click's advance
      advanceClockAt(clk, -1);
    }, 450);
  });
  outlineEl.addEventListener('pointermove', e => {
    if (lpTimer && (Math.abs(e.clientX - lpX) > 10 || Math.abs(e.clientY - lpY) > 10)) cancelLp();  // moved → a scroll, not a hold
  });
  // Release: stop a pending hold. If a hold DID fire, its trailing click may never arrive
  // (a browser can suppress the click after its own long-press handling), so clear the
  // suppression flag ourselves once any such click would have fired — else the NEXT tap on
  // a clock is silently swallowed (the attachBulletTouchGestures endDrag precedent).
  const releaseLp = () => {
    cancelLp();
    if (_clockLongPressed) setTimeout(() => { _clockLongPressed = false; }, 350);
  };
  outlineEl.addEventListener('pointerup', releaseLp);
  outlineEl.addEventListener('pointercancel', releaseLp);
}
// Reveal is transient DOM state only (never written to node.text), so a spoiler
// re-conceals on the next render — that is deliberate for the self-blinding use.
// Enter/Space keyboard reveal is wired in onKeyDown (the per-content handler),
// beside the note-ind / hashtag / link keyboard twins.
function toggleSpoiler(sp) {
  const shown = sp.classList.toggle('revealed');
  sp.setAttribute('aria-expanded', shown ? 'true' : 'false');
}

// Advance the clicked clock by dir (+1/-1). The clock's ORDINAL is its position among
// the node's manual .clock pills (DOM order == text order, both from mdInline), which maps
// to the Nth manual [o N/M] token in node.text via the pure advanceClockInText. Writes text,
// saves, and repaints the one node's content IN DISPLAY MODE (repaintNodeContent, the dice-
// reroll path) — NOT rerenderNode, which would focus the node into edit mode on every click.
// Put focus back on an in-content control that its own activation destroyed (#1391).
//
//  1. It re-finds the point's content element in the LIVE document. An action that triggers a full
//     render() (a var pick, a logged roll, a varbase) DETACHES the wired `content`; querySelector on
//     a detached subtree does not fail, it returns the STALE pill, and focus() on a detached node
//     is silently ignored.
//  2. It takes a FINDER rather than a key, because not every control has a data-key: a clock is
//     identified by its ordinal among the manual clocks in the point, the same way advanceClockAt
//     targets it.
//
// Only when focus actually fell to body -- an activation that opens a dialog keeps its own focus.
function refocusAfterRepaint(nodeId, finder) {
  requestAnimationFrame(() => {
    const ae = document.activeElement;
    if (ae && ae !== document.body) return;
    const live = document.querySelector(`.node-content[data-id="${CSS.escape(String(nodeId))}"]`);
    if (!live) return;
    let fresh; try { fresh = finder(live); } catch (_) { return; }
    if (fresh && fresh.isConnected) try { fresh.focus(); } catch (_) {}
  });
}

function advanceClockAt(clk, dir) {
  const content = clk.closest('.node-content');
  if (!content || content.dataset.editing) return;   // never advance while the node is being edited
  const node = nodeById(content.dataset.id);
  if (!node) return;
  // count only MANUAL clocks: advanceClockInText skips computed [o /M], so the DOM ordinal
  // must skip them too or a computed clock before a manual one would misalign the index.
  const pills = [...content.querySelectorAll('.clock:not(.clock-computed)')];
  const ordinal = pills.indexOf(clk);
  if (ordinal < 0) return;
  advanceClockOrdinal(node, ordinal, dir);
}
// Advance the ORDINAL-th manual clock in node.text by dir. Shared by the pointer/keyboard
// path (advanceClockAt, via a DOM ordinal) and the bullet-menu keyboard row (collectPillActions,
// which has the node directly). Feedback matches the dice-reroll family: announce() the new
// value on success (P3-5), flashHint() the clamp so a full/empty clock never no-ops silently (P4).
function advanceClockOrdinal(node, ordinal, dir) {
  if (!node) return;
  const next = advanceClockInText(node.text, ordinal, dir);
  if (next === node.text) {            // clamped at an end — not a silent no-op (P4)
    const cur = clockAtOrdinal(node.text, ordinal);
    if (cur) flashHint(cur.done >= cur.total ? 'The clock is already full.' : 'The clock is already empty.');
    return;
  }
  // AFTER the clamp return above, never before: pushUndo clears redoStack, so snapshotting a click
  // that changes nothing would silently destroy the redo stack. Advancing a clock is a document
  // edit like any other, so it belongs in history, like the re-roll family.
  pushUndo();
  node.text = next;
  markDirty();
  repaintNodeContent(node);            // display-mode repaint, like a dice re-roll — no edit-mode entry
  const now = clockAtOrdinal(node.text, ordinal);
  if (now) announce(`Clock, ${now.done} of ${now.total}` + (now.done >= now.total ? ', full' : ''));
}
// The {done,total} of the ORDINAL-th valid clock in text (manual or computed alike), or null.
// Used for the advance-feedback messages. Pure.
function clockAtOrdinal(text, ordinal) {
  let seen = -1, out = null;
  String(text || '').replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (pc && !pc.computed) { seen++; if (seen === ordinal) out = { done: pc.done, total: pc.total }; }
    return m;
  });
  return out;
}

// Where a stat NAME lives, so an action pill can write its new value back: the one the point READS.
// A numeric property (readNumber, #1733, as nodePropVars reads it: #1789) on this point or its NEAREST
// ancestor that carries one (the own→ancestor precedence of a {= name} read), else the nearest
// declaration at or above the point in document order, varMapAt's positional rule (#767, #1788).
// Returns {kind:'prop', node, val} | {kind:'var', rec} | null (no such stat → the caller flashes why).
function resolveStatTarget(node, name) {
  const key = String(name || '').toLowerCase();
  for (const n of [node, ...ancestorsOf(node)]) {
    const p = (n.props || []).find(p => (p.key || '').trim().toLowerCase() === key);
    if (p && readNumber(p.val) !== null) return { kind: 'prop', node: n, val: p.val };
  }
  let rec = null, done = false;   // token order within a point, as collectNodeDecls reads it
  (function walk(n) {
    for (const m of String(n.text || '').matchAll(/\[\[var:([a-z0-9]+)\]\]/gi)) {
      const r = (n.vars || []).find(v => v.key === m[1]);
      if (r?.expr && (r.name || '').toLowerCase() === key) rec = r;
    }
    if (n === node) { done = true; return; }
    for (const c of n.children || []) { walk(c); if (done) return; }
  })(root);
  return rec ? { kind: 'var', rec } : null;
}

// Apply an action pill: read its {target OP rhs} from data-act-body, compute the new value in the
// point's live scope, write it back to the resolved stat, and repaint. A document mutation like a
// clock advance — pushUndo (so one Undo reverts it), markDirty, announce (P4). Never runs while the
// host point is being edited (the caret owns the text then). A variable write rewrites its stored
// expr to the literal number so every {name} reference across the document follows; a property write
// updates the chip + any reader that inherits it. A missing stat or an unresolvable value flashes WHY.
function runActionPill(span) {
  const content = span.closest('.node-content');
  if (!content || content.dataset.editing) return;
  const node = nodeById(content.dataset.id);
  if (!node) return;
  const act = parseActionPill(span.dataset.actBody || '');
  if (!act) return;
  const scope = resolveNodeScope(node, ancestorsOf(node), varMapAt(node));   // #1788: the map its pills read
  const tgt = resolveStatTarget(node, act.target);
  if (!tgt) { flashHint(`No stat named ${act.target} to change here. Give this point (or one above it) a ${act.target} property, or declare {${act.target} := 0}.`); return; }
  const nv = actionNewValue(act, node, scope);
  if (nv === null) { flashError(`Could not apply ${act.target} ${act.op} ${act.rhs}. Check the values it uses are numbers.`); return; }
  const val = tgt.kind === 'prop' ? formatStatLike(tgt.val, nv) : formatStatValue(nv);   // #1789: in the prop's own shape
  pushUndo();
  if (tgt.kind === 'prop') setProp(tgt.node, act.target, val);
  else { tgt.rec.expr = val; tgt.rec.kind = undefined; tgt.rec.rolled = undefined; tgt.rec.versus = undefined; tgt.rec.faces = undefined; }
  markDirty();
  render();   // a stat change ripples to readers across the document — a full repaint is correct here
  announce(`${act.target} is now ${val}`);
}

// A property chip opens its editor: a date chip (due/start) → the Schedule
// dialog (with the calendar); any other property → the generic Properties dialog.
function openPropChip(chip) {
  if (DATE_KEYS.has(chip.dataset.propKey) || chip.dataset.propKey === REPEAT_KEY) openDueDateDialog(chip.dataset.propsId, null, chip.dataset.propKey);
  else if (chip.dataset.propKey === CHECK_KEY) openCheckDialog(chip.dataset.propsId);
  else if (chip.dataset.propKey === ALIAS_KEY) openAliasDialog(chip.dataset.propsId);
  else openPropsDialog(chip.dataset.propsId, null, chip.dataset.propKey);
}

// #1195: reveal the points a failing check flags. For a subtree-scoped check, zoom to the check's own
// point first so the search (which scopes its filter/count to focusedId) matches the check's own domain;
// a `, document` widener reveals doc-wide; `, folder` reveals this document's matches only (v1 limit).
// Runs the embedded query in the search box, mirroring the tag browser's onPick reveal.
function revealCheckOffenders(revEl) {
  const q = revEl.dataset.revealQuery;
  if (!q) return;
  if (revEl.dataset.revealScope === 'subtree') {
    const id = revEl.dataset.propsId;
    if (id && nodeById(id)) zoomTo(id);
  }
  const sb = document.getElementById('search-box');
  sb.value = q; applySearch(q); sb.focus();
}

// ─── footnotes ────────────────────────────────────────────────────────────────

function getFnRefs(text) {
  const refs = [], seen = new Set();
  const re = /\[\^([^\]]+)\]/g; let m;
  while ((m = re.exec(text || '')) !== null) {
    if (!seen.has(m[1])) { seen.add(m[1]); refs.push(m[1]); }
  }
  return refs;
}

// A footnote id: a stable opaque token (the pill-id style), the KEY inside a [^id] marker and the
// identity in the doc store. It never renumbers — the displayed number is derived (footnoteOrder).
function fnId() { return 'f' + Math.random().toString(36).slice(2, 9); }

// Create a footnote in the doc store and return its stable id (the key to put in a [^id] marker).
// The single write door for the @ menu and convert-to-footnote.
function newFootnote(text) {
  if (!Array.isArray(root.footnotes)) root.footnotes = [];
  const id = fnId();
  root.footnotes.push({ id, text: String(text || '') });
  return id;
}

// Lift a node's legacy per-node footnotes into the doc-level store, remapping [^key] -> [^id] in the
// node's text so the marker now points at the store entry. Pure and idempotent: it clears
// node.footnotes after lifting, so a second pass is a no-op. `mint` returns a fresh unique id
// (injected so tests are deterministic). One store entry per legacy record — an unreferenced legacy
// footnote (no [^key] in the text) still lifts, so it persists as an orphan (no auto-prune). Two
// points that both used [^1] become two distinct store ids, which fixes the point-local collision.
// A record may ask to KEEP its key as the store id (`stable: true`). The minted id is right
// for a legacy `[^1]`, which is point-local and meaningless outside its own text, but a cite key is
// the opposite: `ives2019` is the name your reference manager knows the source by. Keeping it lets
// `[^ives2019]` cite with the syntax that already exists, so no `[^@key]` form is needed (P5, #1244).
//
// Collision still wins: a stable key already in the store falls back to a mint, so the cross-point
// `[^1]` divergence this function exists for is untouched, and so is every non-stable record.
function migrateNodeFootnotes(node, store, mint) {
  const legacy = node && node.footnotes;
  if (!Array.isArray(legacy) || !legacy.length) return;
  for (const fn of legacy) {
    if (!fn || typeof fn.key !== 'string') continue;
    const keepable = fn.stable === true && fn.key !== '' && !store.some(f => f.id === fn.key);
    const id = keepable ? fn.key : mint();
    store.push({ id, text: String(fn.text || '') });
    // A no-op when the key was kept; the marker already reads [^key].
    node.text = String(node.text || '').split(`[^${fn.key}]`).join(`[^${id}]`);
  }
  node.footnotes = [];
}

// Walk `subtree` (INCLUDING its root) migrating every node's legacy footnotes into `store`. Used at
// load (per top-level point, store = root.footnotes) and on subtree insert (store = the LIVE
// root.footnotes, so an inserted doc's footnotes merge into the current store).
function migrateFootnotesToStore(subtree, store) {
  (function walk(node) {
    migrateNodeFootnotes(node, store, fnId);
    for (const c of (node.children || [])) walk(c);
  })(subtree);
}

// #1787: points that move between documents (Import points, a paste from another document) bring
// the store entries their [^id] markers point at. `from` is the store they left. An id `store`
// lacks joins with its text; one it holds with the same text is the same note; one it holds with
// other text is a different note, so it re-mints and the markers follow, never re-pointing either.
function carryFootnotes(subtrees, from, store, mint) {
  const src = new Map((from || []).map(f => [f.id, String(f.text || '')]));
  const remap = new Map();
  const each = fn => subtrees.forEach(function walk(n) { fn(n); (n.children || []).forEach(walk); });
  each(n => getFnRefs(n.text).forEach(id => {
    if (!src.has(id) || remap.has(id)) return;
    const text = src.get(id), have = store.find(f => f.id === id);
    const nid = !have || String(have.text || '') === text ? id : mint();
    if (!have || nid !== id) store.push({ id: nid, text });
    remap.set(id, nid);
  }));
  each(n => { for (const [id, nid] of remap) if (id !== nid) n.text = String(n.text).split(`[^${id}]`).join(`[^${nid}]`); });
}

// Doc-level load hook: lift every point's legacy per-node footnotes into the root store. Skips the
// root itself (its .footnotes IS the store, not a legacy per-node array). Idempotent — runs after
// migrateNodePrefixes at each load site; a new-format doc has nothing to lift.
function migrateDocFootnotes(rootNode) {
  if (!rootNode) return;
  if (!Array.isArray(rootNode.footnotes)) rootNode.footnotes = [];
  for (const c of (rootNode.children || [])) migrateFootnotesToStore(c, rootNode.footnotes);
}

// doc-cache: footnoteOrder — document-order footnote numbering. Walk points in render order; each
// [^id] marker's FIRST appearance gets the next number (1-based) -> Map<id, number>. This is what
// the render marker, the fn-panel and the exports display, so a footnote reads as [1],[2],[3] through
// the whole document regardless of its stable id, and renumbers for free when points move.
const footnoteOrder = makeDocCache('footnoteOrder', (rootNode) => {
  const map = new Map();
  let n = 0;
  (function walk(node) {
    for (const c of (node.children || [])) {
      for (const id of getFnRefs(c.text)) if (!map.has(id)) map.set(id, ++n);
      walk(c);
    }
  })(rootNode || { children: [] });
  return map;
});

// Phase B: the Footnotes manager model (pure). Every store entry with its document-order number (null
// when unreferenced -> an orphan), its text, how many markers reference it, and the first referencing
// point (to jump to). Sorted numbered-first (document order) then orphans, so the list reads like the
// document with the loose ends gathered at the end.
function footnoteReport(rootNode) {
  const store = (rootNode && rootNode.footnotes) || [];
  const order = footnoteOrder(rootNode);
  const refCount = new Map(), firstRef = new Map();
  (function walk(node) {
    for (const c of (node.children || [])) {
      for (const id of getFnRefs(c.text)) {
        refCount.set(id, (refCount.get(id) || 0) + 1);
        if (!firstRef.has(id)) firstRef.set(id, c.id);
      }
      walk(c);
    }
  })(rootNode || { children: [] });
  return store.map(f => ({
    id: f.id,
    number: order.has(f.id) ? order.get(f.id) : null,
    text: String(f.text || ''),
    refCount: refCount.get(f.id) || 0,
    firstRefId: firstRef.get(f.id) || null,
  })).sort((a, b) => {
    if (a.number != null && b.number != null) return a.number - b.number;
    if (a.number != null) return -1;   // referenced (numbered) rows first
    if (b.number != null) return 1;
    return 0;                          // orphans keep store order among themselves
  });
}

// UXP-237: is this footnote actually written? The ONE definition, shared by the render cue
// (.fn-ref-empty), the export definition lines, and the marker strip below. Opening the footnote
// editor creates {key, text:''} before anything is typed, so a record-existence test is not enough —
// a missing record and a blank one both mean "never written".
// Phase A: `store` is the doc-level footnote store (r.footnotes = [{id,text}]); a footnote is written
// when its store entry has non-blank text. Blank-but-present still means "never written" (the fn-panel
// creates {id, text:''} the moment you open the editor).
function fnIsWritten(store, id) {
  const fn = (store || []).find(f => f.id === id);
  return !!(fn && String(fn.text || '').trim());
}

// UXP-237: an unwritten footnote's MARKER must not survive into an exported file. Both text exports
// already skip the definition line for a note with no text, which is exactly what leaves `[^ghost]`
// dangling in the prose — a real CommonMark renderer then prints it as raw bracket syntax
// mid-sentence, visible junk to whoever receives the file.
//
// Dropping it rather than inventing a placeholder is the rule this file already applies to links:
// linkText resolves an unresolvable one to a bare id, "better than the raw token". A link keeps
// that id because it occupies a slot in the sentence; a footnote marker is an annotation attached
// to a word, so removing it leaves the prose intact.
//
// The leading `\s*` matters: "one [^ghost] and" would otherwise export as "one  and" with a
// doubled space where the marker used to be.
function stripUnwrittenFnRefs(text, store) {
  const s = String(text ?? '');
  if (!s || s.indexOf('[^') === -1) return s;
  return s.replace(/\s*\[\^([^\]]+)\]/g, (whole, id) => (fnIsWritten(store, id) ? whole : ''));
}

// Phase A: exports display the document-order NUMBER, not the raw store id, so an exported file reads
// [^1]/[^2]. `order` is footnoteOrder(rootNode). An id with no order entry (should not happen for an
// exported marker) is left as-is rather than dropped.
function renumberFnMarkers(text, order) {
  const s = String(text ?? '');
  if (!s || !order || s.indexOf('[^') === -1) return s;
  return s.replace(/\[\^([^\]]+)\]/g, (whole, id) => (order.has(id) ? `[^${order.get(id)}]` : whole));
}

// How many markers an export will drop, so the toast can say so rather than removing them silently.
// Mirrors both emit()s' `if (node.noexport) return` — a marker inside an excluded subtree was never
// going to be exported, so counting it would over-report what actually changed.
function countUnwrittenFnRefs(rootNode) {
  let n = 0;
  const store = (rootNode && rootNode.footnotes) || [];   // Phase A: written-ness lives in the doc store
  (function walk(node) {
    for (const c of (node?.children || [])) {
      if (c.noexport) continue;
      for (const id of getFnRefs(c.text)) if (!fnIsWritten(store, id)) n++;
      walk(c);
    }
  })(rootNode || { children: [] });
  return n;
}

// #1111: how many links the PLAIN-TEXT export will dissolve into prose, so the toast can say so.
// Markdown keeps them now (mdLinkOut), but plain text has no link form and never will, so the
// honest move is the UXP-237 one: do the lossy thing and report it.
//
// WLINK_RE, not collectLinks. `collectLinks` keeps SAME-DOC links only, so a count built on
// it would silently under-report every cross-doc link - and this counter exists precisely to stop
// under-reporting. It also counts every sink linkText actually reaches: text, note, properties and
// footnote text.
//
// Mirrors countUnwrittenFnRefs' `noexport` skip: a link inside an excluded subtree was never going
// to be exported, so counting it would over-report what changed.
function countExportLinks(rootNode) {
  let n = 0;
  const inStr = (s) => {
    if (!s) return;
    WLINK_RE.lastIndex = 0;
    while (WLINK_RE.exec(String(s))) n++;
  };
  const refIds = new Set();
  (function walk(node) {
    for (const c of (node?.children || [])) {
      if (c.noexport) continue;
      inStr(c.text);
      inStr(c.note);
      for (const p of (c.props || [])) inStr(p.val);
      for (const id of getFnRefs(c.text)) refIds.add(id);
      walk(c);
    }
  })(rootNode || { children: [] });
  // Phase A: footnote text lives in the doc store; count links once per referenced+written footnote,
  // which is exactly the set the export emits a definition line for.
  for (const f of ((rootNode && rootNode.footnotes) || [])) if (refIds.has(f.id) && String(f.text || '').trim()) inStr(f.text);
  return n;
}

// #1142: how many MIRRORS a text export will flatten to a single title line, so the toast can say so.
//
// A caption-less `[[#id|]]` alone on a line transcludes the target's whole subtree on screen (up to
// MIRROR_ROW_CAP = 40 rows). Every text export ships ONE line: the target's title. So a document
// assembled from mirrors -- a reasonable way to build a manuscript or a review from parts -- exports
// as a table of contents rather than the thing the author was looking at, silently.
//
// The owner's call was NOT to inline the transclusion. Inlining trades one silent loss for another:
// the same subtree mirrored twice duplicates in the file, and the 40-row cap becomes an INVISIBLE
// truncation inside a document. The exported reference already records where it pointed (#1111), so
// the reference is honest; what is lost is the rows. Do the lossy thing and report
// it -- the UXP-237 shape, verbatim, and the same one countExportLinks uses.
//
// MIRROR_LINE_RE is the render gate's own test (see renderNodeInline's `_mirrorBlockLine`), kept in
// one place so the counter cannot drift from what actually transcludes. The `children.length` half
// matters: a caption-less link to a LEAF is just a link, and counting it would over-report.
//
// Skips `noexport` like both siblings: a mirror inside an excluded subtree was never going to be
// exported, so counting it would over-report what changed.
function countMirrorRefs(rootNode, findNode) {
  const find = findNode || ((id) => nodeById(id));
  let n = 0;
  (function walk(node) {
    for (const c of (node?.children || [])) {
      if (c.noexport) continue;
      for (const line of String(c.text || '').split('\n')) {
        const m = MIRROR_LINE_RE.exec(line);
        if (!m) continue;
        const id = (line.match(/#([a-z0-9]+)\|/i) || [])[1];
        const tn = id ? find(id) : null;
        if (tn && (tn.children || []).length > 0) n++;
      }
      walk(c);
    }
  })(rootNode || { children: [] });
  return n;
}

// Phase A: ensure the doc store has an entry for every [^id] marker this node carries (a blank
// placeholder if it is a marker the panel has not written yet). The store is doc-level, so this
// backfills entries for markers that arrived by paste/import without going through newFootnote.
function syncFnEntries(node) {
  if (!Array.isArray(root.footnotes)) root.footnotes = [];
  getFnRefs(node.text).forEach(id => {
    if (!root.footnotes.find(f => f.id === id)) root.footnotes.push({ id, text: '' });
  });
}

// Phase A: NO auto-prune. A footnote persists in the doc store even when no marker references it
// (it becomes an orphan), so it survives deleting the point that hosted it; the Footnotes manager
// (Phase B) is the only place footnotes are deleted.

// detect [^id] pattern under a mouse point (for raw-edit-mode hover)
function getFnKeyAtPoint(x, y) {
  let range = null;
  try {
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) { range = document.createRange(); range.setStart(pos.offsetNode, pos.offset); }
    }
  } catch(_) {}
  if (!range) return null;
  const tn = range.startContainer;
  if (tn.nodeType !== Node.TEXT_NODE) return null;
  const text = tn.textContent, offset = range.startOffset;
  const re = /\[\^([^\]]+)\]/g; let m;
  while ((m = re.exec(text)) !== null) {
    if (offset >= m.index && offset <= m.index + m[0].length) return m[1];
  }
  return null;
}

// highlight fn-panel item for a given key (no cursor movement)
function hiFnItem(key) {
  document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
  if (!key) return;
  document.querySelectorAll(`#fn-list .fn-item[data-key="${CSS.escape(key)}"] .fn-key`).forEach(el => {
    el.classList.add('hi');
    el.closest('.fn-item')?.scrollIntoView({ block: 'nearest' });
  });
}

let fnNodeId = null, fnHideTimer = null, fnLocked = false;

function scheduleFnHide() {
  clearTimeout(fnHideTimer);
  fnHideTimer = setTimeout(() => {
    if (fnLocked) return;
    if (focusedDockedPanel()) return;   // #1465 C2: the sibling strips keep each other open too
    if (document.activeElement?.classList.contains('node-content')) return;
    hideFnPanel();
  }, 150);
}

// #1473: what a docked panel says when it appears. Pure, and deliberately NOT new copy: it speaks
// the panel's own header, which the app already keeps count-aware ("Footnote" for one, "Footnotes ·
// 3", "Linked from · 2"). The interpunct becomes a comma, because it is a visual separator and a
// screen reader should hear a pause, not a glyph. `n` is for the one panel whose name carries no
// count of its own (the variables panel), where the count is exactly what you cannot see.
function panelOpenSay(name, n) {
  const nm = String(name == null ? '' : name).replace(/\s*·\s*/g, ', ').trim();
  if (!nm) return '';
  return Number.isFinite(n) ? `${nm}, ${n}` : nm;
}

// Say that a panel appeared, ONCE per appearance. Only for panels that appear WITHOUT taking
// focus: the five that do move focus into themselves (graph, timeline, agenda, capture, journal)
// are announced by that focus move, and speaking here as well would double up on every open.
// Measured across all eight docked panels; the three that reach this are the footnote strip and
// the backlinks strip, which appear as a side effect of moving the caret and must leave the caret
// where it is, and the variables panel, which is asked for but lands focus nowhere.
const _panelSaid = Object.create(null);
// The name the accessibility tree reads for a panel. ONE source, so what is announced and what
// the region is called cannot drift apart — the appearance announcement and the F6 arrival
// (#1465 C2) both read it here.
function panelAccName(panelEl) {
  if (!panelEl) return '';
  return panelEl.getAttribute('aria-label')
    || (document.getElementById(panelEl.getAttribute('aria-labelledby') || '')?.textContent || '').trim();
}
function announcePanelOpen(panelEl, n) {
  if (!panelEl) return;
  const say = panelOpenSay(panelAccName(panelEl), n);
  // Re-announcing on every caret move would make the strips unusable; only a CHANGE speaks.
  if (!say || _panelSaid[panelEl.id] === say) return;
  _panelSaid[panelEl.id] = say;
  announce(say);
}
function forgetPanelSaid(id) { delete _panelSaid[id]; }

// ── #1465 C2: the docked-panel ring (F6) ─────────────────────────────────────
// The same three panels as the comment above: the ones that appear WITHOUT taking focus, so nothing
// moves focus into them, and the outline claims Tab unconditionally as indent, so Tab cannot reach
// them either.
// F6 is the platform "cycle panes" key, chosen on the argument that chose F1 for the picker's help
// (ux-discipline §3): the outline is a text field, so every printable key must keep typing, and a
// function key is collision-free by construction.
// Each panel paired with the container holding its ROWS, so F6 lands on a row and not on the
// header's close button. `zoom-bl` is the in-flow twin of the backlinks strip (#953: "same rows,
// same model, same keyboard behaviour as the strip — only the container and the navigate hooks
// differ"), and is equally unreachable otherwise, so it is a member of the same family.
// In page order: the in-flow section lives in the outline, the strips are at the end of the body.
const DOCKED_PANELS = [
  { id: 'zoom-bl',   list: null },
  { id: 'fn-panel',  list: 'fn-list' },
  { id: 'bl-panel',  list: 'bl-list' },
  { id: 'var-panel', list: 'var-panel-list' },
];
const DOCKED_PANEL_IDS = DOCKED_PANELS.map(p => p.id);

// Pure. `openIds` are the docked panels currently open, in page order; `hereId` is the panel that
// holds focus, or '' / null when focus is in the outline. Returns the next stop: '' for the
// outline, a panel id otherwise, and `null` when there is nothing to visit — the ring includes the
// outline as a member, so a step past the last panel is a step home and the key is its own way back.
function panelRingStep(openIds, hereId, back) {
  const list = (openIds || []).filter(Boolean);
  if (!list.length) return null;
  const ring = ['', ...list];
  const at = ring.indexOf(hereId || '');
  const from = at < 0 ? 0 : at;   // focus somewhere else entirely → treat it as the outline
  return ring[(from + (back ? -1 : 1) + ring.length) % ring.length];
}

// The windows: each covers the outline and takes the keyboard. A key is theirs while one is up, and when it was
// pressed in one that has just closed (the path outlives the content).
const WINDOW_LAYERS = ['file-menu', 'io-back', 'graph-back', 'timeline-back'];   // the topmost first: a dialog opens over the graph
function keyIsForWindow(e) {
  return WINDOW_LAYERS.some(id => document.getElementById(id)?.classList.contains('on'))
    || e.composedPath().some(el => WINDOW_LAYERS.includes(el.id));
}
// Focus should be in the window, and is not always: a caret set in a point behind it takes focus along, and a
// click on plain text leaves it nowhere. The next key goes to the window then. Capture: ahead of the point's own.
document.addEventListener('keydown', e => {
  const top = WINDOW_LAYERS.map(id => document.getElementById(id)).find(el => el.classList.contains('on'));
  const behind = !!e.target.closest?.('#outline'), nowhere = e.target === document.body;
  if (!top || e.isComposing || !(behind || (nowhere && (e.key === 'Tab' || e.key === 'Escape')))) return;
  e.preventDefault(); e.stopPropagation();
  const pane = top.querySelector('.builder-pane');   // All commands: its pane knows an open form from the window
  if (e.key === 'Escape') { (pane || top.querySelector('[aria-modal]') || top).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return; }
  const stops = [...top.querySelectorAll(FOCUSABLE_SEL)].filter(el => el.getClientRects().length);
  (stops.find(el => pane?.contains(el) && el.matches('input, textarea')) || stops.find(el => el.matches('.guide-search')) || stops.find(el => !el.closest('.io-head')) || stops[0])?.focus();
}, true);

// Which point a panel is ABOUT — where "back to the outline" lands when there is no armed caret
// (the panel was entered by mouse). The variables panel is about the document, not a point.
function panelSubjectId(id) {
  return id === 'bl-panel' ? blNodeId
       : id === 'fn-panel' ? fnNodeId
       : id === 'zoom-bl'  ? focusedId
       : null;
}
// The strips slide in with `.on`; the in-flow section is simply present or absent.
function dockedPanelOpen(el) {
  return !!el && !el.hidden && (el.classList.contains('on') || el.classList.contains('zoom-bl'));
}
function openDockedPanels() {
  return DOCKED_PANEL_IDS.filter(id => dockedPanelOpen(document.getElementById(id)));
}
function focusedDockedPanel() {
  const a = document.activeElement;
  if (!a) return '';
  return DOCKED_PANEL_IDS.find(id => document.getElementById(id)?.contains(a)) || '';
}
// The row F6 lands on: the first focusable inside the panel's ROW container, so the landing is a
// row and not the header's close button. Falls back to the panel itself when it holds no focusable
// row (the variables panel is read-only text), so focus still lands INSIDE the region and AT reads
// it rather than dropping the user on <body>.
// #1497: ONE list of what counts as focusable, shared by the docked-panel ring and the dialog
// shell. It includes the form controls because a dialog's first focusable is nearly always an
// input, and a second copy of this list is how the two drift.
const FOCUSABLE_SEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
function panelEntryEl(panelEl) {
  if (!panelEl) return null;
  const listId = DOCKED_PANELS.find(p => p.id === panelEl.id)?.list;
  const scope = (listId && document.getElementById(listId)) || panelEl;
  const first = scope.querySelector(FOCUSABLE_SEL);
  if (first) return first;
  panelEl.setAttribute('tabindex', '-1');
  return panelEl;
}

// Back out of a docked panel to the outline: the caret exactly where it stood — the same restore
// the search field and the file menu do (§3 Esc) — or, failing that, the point the panel is about.
function leaveDockedPanel(fromId) {
  if (restoreChromeReturn()) return true;
  const sid = panelSubjectId(fromId);
  if (sid == null) return false;
  const el = document.querySelector(`.node-content[data-id="${CSS.escape(String(sid))}"]`);
  if (el) { ensureRowVisible(sid); el.focus(); return true; }
  // Zoomed, the subject of the in-flow section is the note itself, whose editor is the title.
  const title = sid === focusedId ? document.querySelector('.zoom-title') : null;
  if (!title) return false;
  title.focus();
  return true;
}

function stepDockedPanels(back) {
  const from = focusedDockedPanel();
  const next = panelRingStep(openDockedPanels(), from, back);
  if (next == null) return false;              // nothing open — leave the browser's own F6 alone
  if (next === '') return leaveDockedPanel(from);
  if (!from) armChromeReturn();                // leaving the outline: remember the caret to come back to
  const panel = document.getElementById(next);
  const el = panelEntryEl(panel);
  if (!el) return false;
  el.focus();
  // The variables panel is the one whose name carries no count of its own — same argument as
  // announcePanelOpen's caller, so the arrival and the appearance say the same words.
  const n = next === 'var-panel' ? document.querySelectorAll('#var-panel-list .vp-row').length : undefined;
  announce(panelOpenSay(panelAccName(panel), n));
  return true;
}

function showFnPanel(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return hideFnPanel();
  const refs = getFnRefs(node.text);
  if (!refs.length) return hideFnPanel();
  syncFnEntries(node);
  fnNodeId = nodeId;
  renderFnPanel(node, refs);
  document.getElementById('fn-panel').classList.add('on');
  announcePanelOpen(document.getElementById('fn-panel'));   // #1473: the header already counts
  syncFnPanelBottom(); // lift above the mobile keyboard if it's open
  syncBodyPadBottom();
  syncBlPanelBottom(); // re-stack bl-panel above fn-panel if both are open
}

function hideFnPanel() {
  clearTimeout(fnHideTimer);
  fnLocked = false;
  fnNodeId = null;
  document.getElementById('fn-panel').classList.remove('on');
  forgetPanelSaid('fn-panel');   // #1473: the next appearance is news again
  syncFnPanelBottom(); // reset bottom so the hidden panel can't peek above the keyboard
  syncBlPanelBottom(); // re-stack bl-panel if it's open
  syncBodyPadBottom();
}

// UXP-55: reveal + lock the footnote panel and highlight the matching entry, scrolling it into
// view: the click/tap/keyboard twin of the fn-ref hover reveal.
function activateFnRef(key, nodeId) {
  fnLocked = true;
  showFnPanel(nodeId);
  requestAnimationFrame(() => {
    document.querySelectorAll('.fn-ref.hi, #fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
    document.querySelectorAll(`.node[data-id="${nodeId}"] .fn-ref[data-key="${CSS.escape(key)}"]`).forEach(el => el.classList.add('hi'));
    const item = document.querySelector(`#fn-list .fn-item[data-key="${CSS.escape(key)}"]`);
    item?.querySelector('.fn-key')?.classList.add('hi');
    item?.scrollIntoView({ block: 'nearest' });
    // Land the caret in the footnote body: the marker's accessible name promises "Click to write
    // it." Nothing is stolen by this: the mousedown is already preventDefault'd, and focus would
    // otherwise land on <body> (#1398).
    item?.querySelector('.fn-content')?.focus();
  });
  announce(`Footnote ${footnoteOrder().get(key) ?? key}`);   // Phase A: announce the document-order number, not the raw id
}

// ─── backlinks panel ─────────────────────────────────────────────────────────
let blNodeId = null, blHideTimer = null;

function scheduleBlHide() {
  clearTimeout(blHideTimer);
  blHideTimer = setTimeout(() => {
    // UXP-54: focus moved into a docked panel (ANY docked panel, not just this one) keeps this one
    // open. The strips are two views of the same point, so stepping into the other one with F6 must
    // not collapse this one out from under the ring mid-cycle (#1465 C2).
    if (focusedDockedPanel()) return;
    // keep open while an editable point header holds focus: outline rows (.node-content)
    // or the zoomed-in title (.zoom-title), which is a separate hand-rolled editor.
    const ae = document.activeElement;
    if (ae?.classList.contains('node-content') || ae?.classList.contains('zoom-title')) return;
    // The title's refs live in flow under the note, so focus leaving a child has nothing to revert
    // to: the strip's only job under a zoom is a child's own refs, and losing focus ends that. Routed
    // through updateBlPanel so the one visibility decision stays in one place (#953).
    if (focusedId != null) { updateBlPanel(focusedId); return; }
    hideBlPanel();
  }, 150);
}

// Adjust outline padding-bottom so the open footer panels push the outline upward
// (mirrors the toolbar ResizeObserver's syncBodyPad pattern at the top).
function syncBodyPadBottom() {
  const on = id => document.getElementById(id)?.classList.contains('on')
    ? document.getElementById(id).offsetHeight : 0;
  const fnH = on('fn-panel'), blH = on('bl-panel'), varH = on('var-panel');
  const qbH = quickBarHeight();
  // var-panel (z-52) overlays fn+bl when open — take the max
  const total = varH > 0 ? (varH + qbH + 8) : (fnH + qbH + blH + (fnH + blH > 0 ? 8 : 0));
  const outline = document.getElementById('outline');
  if (!outline) return;
  // Guard: panels never consume more than (viewport - toolbar - 120px) so the
  // outline keeps a minimum usable height.
  const toolbarH = document.getElementById('toolbar')?.offsetHeight || 44;
  const maxPad = Math.max(0, window.innerHeight - toolbarH - Math.max(120, window.innerHeight * 0.22));
  outline.style.paddingBottom = total ? Math.min(total, maxPad) + 'px' : '';
}
function syncBlPanelBottom() {
  const bl = document.getElementById('bl-panel');
  if (!bl) return;
  const fn = document.getElementById('fn-panel');
  const fnH = (fn?.classList.contains('on')) ? fn.offsetHeight : 0;
  const open = bl.classList.contains('on');
  const base = fnH + (open ? currentBottomPanelFloorPx() : 0);
  bl.style.bottom = (open ? base : 0) + 'px';
}

// Gather a point's inbound references: same-doc backlinks + unlinked mentions, plus the cross-doc
// twins when a workspace is connected. `has` is the show/hide signal used by updateBlPanel.
function blGather(nodeId) {
  const idx = collectLinks();
  const sources = (idx.backlinks[nodeId] || []).map(sid => nodeById(sid)).filter(Boolean);
  // CF-4: inbound links from OTHER workspace docs (same-doc sources come from collectLinks).
  const cross = (workspaceDir && workspaceIndex) ? workspaceBacklinks(root.docId, nodeId, workspaceIndex) : [];
  // A walk of every point in the document, testing each one's RENDERED text. O(N), ~230ms at 50k
  // points on a cold generation — the reason the in-flow section never calls this from render().
  const unlinked = collectUnlinkedRefs(nodeId);
  // backlog #3: unlinked mentions of this point in OTHER folder docs (view-only, no auto-link).
  const crossUnlinked = (workspaceDir && workspaceIndex) ? collectCrossUnlinkedRefs(nodeById(nodeId), root.docId, workspaceIndex) : [];
  return { sources, unlinked, cross, crossUnlinked, has: (sources.length + unlinked.length + cross.length + crossUnlinked.length) > 0 };
}

// #953: the inbound-refs answer is now drawn in TWO places — the bottom strip (caret-driven, the
// outline view) and an in-flow section at the foot of a zoomed note. This is the one model both
// render from, so the headings, the counts and the empty copy cannot drift apart. Pure: it takes
// blGather's output and returns a render script, no DOM, no globals.
//
// The rules it carries:
//   * "Linked from" counts SAME-DOC + CROSS-DOC sources together (CF-4), and is always present,
//     title-only at zero (925a) — never a hidden section, never an empty box.
//   * "Unlinked references" is likewise always present, but its divider is suppressed when there
//     is nothing above it to divide from (a lone rule reads as broken UI).
//   * The cross-doc unlinked section appears only when it has rows (it is folder-only, so an
//     always-on heading would advertise a feature most documents cannot use).
// `inflow` adds one thing the strip never needed: a sentence when the whole section is empty. A
// docked strip can say nothing and just be short; a section sitting in the page cannot (P4).
function blSectionModel(d, opts) {
  const inflow = !!(opts && opts.inflow);
  // `pending` is the in-flow section's first paint, before the O(N) mentions walk has run. The
  // mention sections are OMITTED rather than shown as zero: "Unlinked references" with no count
  // is the honest zero state, and printing it before anything has been counted would be a claim
  // the app has not checked (P4). Same reason the empty line waits.
  const pending = !!(opts && opts.pending);
  const sources = (d && d.sources) || [], cross = (d && d.cross) || [];
  const unlinked = (d && d.unlinked) || [], crossUnlinked = (d && d.crossUnlinked) || [];
  const linked = sources.length + cross.length;
  const sections = [{ kind:'linked', heading:null, count:linked, rows:linked }];
  if (!pending) sections.push({ kind:'unlinked',
    heading:'Unlinked references' + (unlinked.length ? ` · ${unlinked.length}` : ''),
    divider: linked > 0, rows:unlinked.length });
  if (!pending && crossUnlinked.length) sections.push({
    kind:'crossUnlinked', heading:`Unlinked references in other documents · ${crossUnlinked.length}`,
    divider:true, rows:crossUnlinked.length });
  return {
    header: linked ? `Linked from · ${linked}` : 'Linked from',
    linked, sections,
    // Nothing inbound AND nothing to link: every section above would render zero rows.
    pending,
    empty: !!inflow && !pending && linked + unlinked.length + crossUnlinked.length === 0,
  };
}

// #953: blGather is not cheap — it walks the whole tree in collectUnlinkedRefs and every folder
// document in the two cross-doc collectors. As a caret-driven strip it ran only when the focused
// point CHANGED; in flow it would run on every render.
//
// What this memo is actually for, after measuring: NOT the render path (nothing expensive runs
// there any more — buildZoomBacklinks defers everything on a cold generation, and defeating this
// memo moves the benchmark by ~0.2ms). It is the "can I paint now?" signal. A hit means the answer
// is already known, so the section draws complete and instantly; a miss means deferring, which
// costs a visible blank-then-fill. Without it EVERY render would defer, including the ones that
// changed nothing (a collapse, a view toggle). It also collapses repeat fills within a generation.
//
// The key is (_varsVer, _wsIndexGen, nodeId), not _varsVer alone: `cross` and `crossUnlinked` come
// from workspaceIndex, and a folder rescan bumps the workspace generation WITHOUT touching
// _varsVer, so a _varsVer-only memo would serve stale cross-doc rows. That is also why this cannot
// go through makeDocCache, which keys on _varsVer only.
let _zblVer = -1, _zblGen = -1, _zblId = null, _zblData = null;   // doc-cache: zoomBacklinks (see DOC_CACHES)
regDocCache('zoomBacklinks', {
  read: () => blGatherCached(focusedId),
  reset: () => { _zblVer = -1; _zblGen = -1; _zblId = null; _zblData = null; },
});
// A memo READ that never computes: the in-flow section uses it to decide whether the full gather
// is already available (paint it all at once) or has to be filled in off the render path.
function blGatherWarm(nodeId) {
  const gen = workspaceIndex ? (workspaceIndex.gen || 0) : 0;
  return (_zblVer === _varsVer && _zblGen === gen && _zblId === nodeId && _zblData) ? _zblData : null;
}
function blGatherCached(nodeId) {
  const gen = workspaceIndex ? (workspaceIndex.gen || 0) : 0;
  if (_zblVer === _varsVer && _zblGen === gen && _zblId === nodeId && _zblData) return _zblData;
  // No subject (not zoomed, or the point is gone) still fills the slot with a FRESH empty gather
  // rather than a shared constant: the registry's derived test reads every cache through `read`
  // and requires identity within a generation and a new object after a bump. A shared frozen
  // blank would pass the first half and fail the second, and would be a lie besides.
  const node = nodeId ? nodeById(nodeId) : null;
  _zblData = node ? blGather(nodeId) : { sources: [], unlinked: [], cross: [], crossUnlinked: [], has: false };
  _zblVer = _varsVer; _zblGen = gen; _zblId = nodeId;
  return _zblData;
}

// Keyboard on the board. One Tab stop for the whole grid (the roving pattern this app uses in seven
// other places), arrows to move between cards, and Alt+arrows to MOVE a card — `Alt` is the
// movement modifier everywhere, and §3 of ux-discipline explicitly sanctions mapping the arrows to
// the axis the eye reads, which for a grid is left-to-right first.
function wireCorkKeys(wrap, vp) {
  const cardsOf = () => [...wrap.querySelectorAll('.cork-card')];
  const perRow = () => {
    const cs = cardsOf();
    if (cs.length < 2) return 1;
    const top = Math.round(cs[0].getBoundingClientRect().top);
    const n = cs.filter(c => Math.round(c.getBoundingClientRect().top) === top).length;
    return Math.max(1, n);
  };
  wrap.addEventListener('keydown', e => {
    const card = e.target.closest?.('.cork-card');
    if (!card) return;
    // Plain keys belong to the text. Only act when the caret is NOT in the body.
    const editing = e.target.closest?.('.cork-body') && document.activeElement?.dataset?.editing;
    if (!/^Arrow|^Home$|^End$/.test(e.key)) return;
    const list = cardsOf();
    const i = list.indexOf(card);
    if (i < 0) return;
    if (e.altKey) {
      // MOVE the card. Ends clamp; a no-op move says nothing rather than pretending (P4).
      e.preventDefault();
      const to = cardMoveIndex(list.length, i, e.key, perRow());
      if (to === i) return;
      const kids = vp.children;
      const node = nodeById(card.dataset.id);
      const from = kids.indexOf(node);
      if (from < 0) return;
      pushUndo();
      kids.splice(to, 0, kids.splice(from, 1)[0]);
      markDirty(); render();
      requestAnimationFrame(() => {
        // Re-seed the SINGLE tab stop on the card that moved. Clearing the others is the whole
        // point: two cards carrying tabindex 0 is a broken roving group, and Tab would enter the
        // board twice.
        const el = document.querySelector(`.cork-card[data-id="${node.id}"]`);
        if (!el) return;
        document.querySelectorAll('.cork-card[tabindex="0"]').forEach(x => { if (x !== el) x.setAttribute('tabindex', '-1'); });
        el.setAttribute('tabindex', '0');
        el.focus();
      });
      announce(`Moved to position ${to + 1} of ${list.length}`);
      return;
    }
    if (editing) return;   // the caret owns plain arrows inside the text
    const to = roveIndex(e.key, i, list.length, []);
    if (to === i || to == null) return;
    e.preventDefault();
    roveTo(list[i], list[to]);
  });
}

// The Outline | Cards switch, in the zoom view. The `.ag-toggle` chip skin, the same one the graph
// scopes and the agenda use. It renders even in Cards mode with a search running, saying why the
// board is not showing rather than vanishing and leaving the reader to guess (P4).
function buildCorkToggle(vp, searching) {
  const wrap = document.createElement('div');
  wrap.className = 'zoom-view-toggle';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'How to show this point\u2019s children');
  for (const [key, lbl] of [['outline', 'Outline'], ['cards', 'Cards']]) {
    const on = (key === 'cards') === !!vp.cards;
    const b = document.createElement('button'); b.type = 'button';
    b.className = 'ag-toggle ag-view' + (on ? ' on' : '');
    b.textContent = lbl;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', key === 'cards'
      ? 'Show the children as cards you can rearrange'
      : 'Show the children as an outline');
    b.addEventListener('click', () => {
      const want = key === 'cards';
      if (!!vp.cards === want) return;
      pushUndo();
      vp.cards = want || undefined;   // absent when off, so an untouched document serialises clean
      markDirty(); render();
      (document.querySelector('.zoom-view-toggle .on') || document.querySelector('.zoom-title'))?.focus();   // back to Outline with one child, the switch is gone
      announce(want ? 'Cards' : 'Outline');
    });
    wrap.appendChild(b);
  }
  if (searching && vp.cards) {
    const note = document.createElement('span');
    note.className = 'zoom-view-note';
    note.textContent = 'Showing the outline while you search.';
    wrap.appendChild(note);
  }
  return wrap;
}

// The board. Each card holds a REAL `.node-content[data-id]` handed to the point editor, so undo,
// autosave, pills, links and the caret invariant are the outline's, not a second implementation.
// The bullet is the outline's bullet: drag handle, Shift+F10 menu and zoom door, unchanged.
function buildCorkboard(vp) {
  const wrap = document.createElement('div');
  wrap.className = 'corkboard gv-grid';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Cards');
  // Cards share the graph's label builder and its one-level link resolver, so a card for
  // `[[#maren|]] and [[#josse|]]: …` reads the names, not `and : …` (#1110).
  const cardLinkTitle = (id, docId) => {
    if (docId && docId !== (root.docId || '')) {
      const t = workspaceIndex?.titles?.get(docId)?.get(id);
      return t === undefined ? '' : graphNodeLabel(String(t).split('\n')[0]);
    }
    const tn = nodeById(id); return tn ? graphNodeLabel((tn.text || '').split('\n')[0]) : '';
  };
  const cards = corkboardCards(vp, { titleOf: n => graphNodeLabel((n.text || '').split('\n')[0], cardLinkTitle,
    (text) => flattenArtifacts(text, n, varMapAt(n))) });
  cards.forEach((cd, i) => {
    const node = nodeById(cd.id); if (!node) return;
    const card = document.createElement('div');
    card.className = 'gv-card cork-card';
    card.dataset.id = cd.id;
    card.setAttribute('tabindex', i === 0 ? '0' : '-1');   // one Tab stop for the board (roveIndex)
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', (cd.title || '(untitled)')
      + (cd.childCount ? `, ${cd.childCount} point${cd.childCount === 1 ? '' : 's'} inside` : ''));

    const bullet = document.createElement('div');
    bullet.className = 'bullet cork-bullet';
    const dot = document.createElement('div'); dot.className = 'bullet-dot';
    bullet.appendChild(dot);
    bullet.setAttribute('role', 'button');            // #1343: parity with the outline bullet (menu target)
    bullet.setAttribute('tabindex', '-1');
    bullet.setAttribute('aria-haspopup', 'menu');
    bullet.setAttribute('aria-label', 'Point actions');
    card.appendChild(bullet);

    const content = document.createElement('div');
    content.className = 'node-content cork-body';
    content.dataset.id = cd.id;
    content.contentEditable = 'true';
    content.spellcheck = true;
    content.innerHTML = renderContentHTML(node); applyPillTitlePolicy(content);
    attachContentEvents(content, node);   // the SAME editor the outline rows use
    card.appendChild(content);

    if (cd.synopsis) {
      const syn = document.createElement('div');
      syn.className = 'cork-syn' + (cd.fromNote ? ' cork-syn-note' : '');
      syn.textContent = cd.synopsis;
      card.appendChild(syn);
    }
    if (cd.childCount) {
      const cnt = document.createElement('div');
      cnt.className = 'cork-count';
      cnt.textContent = cd.childCount + (cd.childCount === 1 ? ' point inside' : ' points inside');
      card.appendChild(cnt);
    }
    attachBulletMenuGestures(bullet, node);              // #1343: click zooms in, hover / Enter opens the menu
    attachDragHandlers(bullet, card, node);              // desktop drag, the outline's own
    if (IS_TOUCH) attachBulletTouchGestures(bullet, node);
    wrap.appendChild(card);
  });

  // The add affordance, the board's twin of the outline's ghost row.
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'gv-card gv-card-add cork-add';
  add.setAttribute('aria-label', 'New card');
  add.innerHTML = '<span aria-hidden="true">+</span> New card';
  const addGo = () => {
    pushUndo();
    const n = mkNode('');
    vp.children.push(n);
    buildIndex(root); markDirty(); render();
    focusNode(n.id);
  };
  add.addEventListener('mousedown', e => { e.preventDefault(); addGo(); });
  add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addGo(); } });
  wrap.appendChild(add);

  wireCorkKeys(wrap, vp);
  return wrap;
}

// The corkboard: a zoomed point's children as index cards you can rearrange and write on (#955).
//
// The pure part is what each card SAYS. A card is the point's title plus a synopsis, and the
// synopsis is the point's own note when it has one — which is what a Scrivener index card IS, so
// the field already exists and needs no new sidecar. Failing that, a snippet of the scene's own
// prose, since an empty card tells a writer nothing.
const CORK_SNIPPET = 180;
function corkboardCards(node, opts) {
  const o = opts || {};
  const textOf = o.textOf || (n => String(n && n.text || ''));
  const noteOf = o.noteOf || (n => String(n && n.note || ''));
  return ((node && node.children) || []).map(ch => {
    const note = noteOf(ch).trim();
    const body = textOf(ch).trim();
    // The synopsis never repeats the title back at you: a one-line scene with no note gets a card
    // that is just its title, not the same words printed twice.
    const snippet = note || (body && body !== (o.titleOf ? o.titleOf(ch) : body) ? body : '');
    return {
      id: ch.id,
      title: (o.titleOf ? o.titleOf(ch) : body) || '',
      synopsis: snippet.length > CORK_SNIPPET ? snippet.slice(0, CORK_SNIPPET - 1).trimEnd() + '…' : snippet,
      fromNote: !!note,
      childCount: ((ch.children || []).length),
    };
  });
}

// Where a keyboard move lands. `Alt` is the movement modifier everywhere in this app, and a grid
// has two axes: left/right steps one position (the axis the eye reads), up/down jumps a whole row
// of the grid. Ends CLAMP rather than wrap, matching roveIndex — a card at the end that silently
// teleports to the start is not a move anyone asked for.
function cardMoveIndex(count, from, key, perRow) {
  if (!(count > 0) || !(from >= 0) || from >= count) return from;
  const step = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1
    : key === 'ArrowUp' ? -Math.max(1, perRow | 0) : key === 'ArrowDown' ? Math.max(1, perRow | 0) : 0;
  if (!step) return from;
  return Math.max(0, Math.min(count - 1, from + step));
}

// #953: the note's own inbound refs, in flow under its children. Same rows, same model, same
// keyboard behaviour as the strip — only the container and the navigate hooks differ.
function buildZoomBacklinks(nodeId) {
  const sec = document.createElement('section');
  sec.className = 'zoom-bl';
  sec.id = 'zoom-bl';        // #1465 C2: so the F6 ring can address it like the docked strips
  sec.setAttribute('role', 'region');
  const hd = document.createElement('div');
  hd.className = 'zoom-bl-hd';
  hd.id = 'zoom-bl-hd';
  sec.setAttribute('aria-labelledby', 'zoom-bl-hd');
  const inner = document.createElement('div');
  sec.append(hd, inner);
  // Two-stage, because this runs on EVERY render while zoomed and BOTH halves are O(document) on a
  // cold generation. Measured at 50k points, per edit: the mentions walk 256ms, and even the cheap
  // links half still cost 116ms — not in the gather (9ms) but in drawing the rows, because each
  // source title goes through displayText -> varMapAt, and the first such call after an edit
  // rebuilds the positional variable map for the whole document.
  //
  // So on a cold generation nothing is drawn here: the heading goes up and the rows arrive from an
  // idle callback, by which time varMapAt is warm anyway. A warm memo (any render that did not
  // change the document: a collapse, a view toggle, a scroll-driven rebuild) paints in full, so
  // the deferred path is only ever taken right after an edit.
  const warm = blGatherWarm(nodeId);
  renderBlRows(inner, hd, nodeId, warm || { sources: [], unlinked: [], cross: [], crossUnlinked: [] },
    { inflow: true, pending: !warm });
  if (!warm) scheduleZoomBlFill(nodeId, sec, inner, hd);
  // beforeNavigate is a no-op (nothing is docked to dismiss) and afterLink likewise: doLink already
  // calls render(), which rebuilds this section from scratch.
  return sec;
}

// Stage 2. Cancels any in-flight fill (a second render supersedes the first), and re-checks
// everything on arrival: still zoomed on the same point, and the element still in the document.
// It patches the section in place rather than calling render(), so it can never loop.
let _zblFill = null;
let _zblFull = null;   // the zoomed point last found to have something linking to it
function scheduleZoomBlFill(nodeId, sec, inner, hd) {
  if (_zblFill) (window.cancelIdleCallback || clearTimeout)(_zblFill);
  const run = () => {
    _zblFill = null;
    if (focusedId !== nodeId || !sec.isConnected) return;   // superseded: zoomed away, or re-rendered
    renderBlRows(inner, hd, nodeId, blGatherCached(nodeId), { inflow: true });
  };
  _zblFill = window.requestIdleCallback ? requestIdleCallback(run, { timeout: 400 }) : setTimeout(run, 0);
}

function blShowWith(nodeId, d) {
  blNodeId = nodeId;
  renderBlPanel(d.sources, d.unlinked, d.cross, d.crossUnlinked);
  document.getElementById('bl-panel').classList.add('on');
  // #1473: the header carries "Linked from · N" and is the panel's name, so it already says the
  // count a person cannot see when the strip slides up behind their caret.
  announcePanelOpen(document.getElementById('bl-panel'));
  syncBlPanelBottom();
  syncBodyPadBottom();
}
function showBlPanel(nodeId) {
  // #1399: the same guard showFnPanel has. A gathered
  // answer about a point that is not there is not an empty panel, it is a walk of the document
  // dereferencing null. Dismiss instead, exactly as the footnote panel does.
  if (!nodeById(nodeId)) { hideBlPanel(); return false; }
  const d = blGather(nodeId);
  blShowWith(nodeId, d);
  return d.has;
}

function hideBlPanel() {
  clearTimeout(blHideTimer);
  blNodeId = null;
  document.getElementById('bl-panel').classList.remove('on');
  forgetPanelSaid('bl-panel');   // #1473
  syncBlPanelBottom();
  syncBodyPadBottom();
}

// The bottom strip: a thin wrapper over the shared renderer.
function renderBlPanel(sources, unlinked, cross, crossUnlinked) {
  // #1399: capture the subject, do NOT close over the global. hideBlPanel nulls blNodeId, so a
  // callback that read it at fire time would be asking a dismissed panel who it was about. The rows
  // are already built for one subjectId; every callback on them must agree with that one.
  const subjectId = blNodeId;
  renderBlRows(document.getElementById('bl-list'), document.getElementById('bl-panel-hd'), subjectId,
    { sources, unlinked, cross, crossUnlinked },
    { beforeNavigate: hideBlPanel, afterLink: () => showBlPanel(subjectId) });
}

// #953: the shared row renderer, with three things parameterised so a second surface reuses it
// verbatim instead of forking it: WHERE the rows go (inner/hd), WHICH point they are about
// (subjectId), and what happens around
// navigation. The strip dismisses itself before navigating and re-shows itself after a Link; the
// in-flow section has nothing to dismiss and is rebuilt by the render() that Link already triggers.
function renderBlRows(inner, hd, subjectId, d, opts) {
  if (!inner) return;
  opts = opts || {};
  const before = opts.beforeNavigate || (() => {});
  const afterLink = opts.afterLink || (() => {});
  const sources = d.sources || [];
  const unlinked = d.unlinked || [];
  const cross = d.cross || [];
  const crossUnlinked = d.crossUnlinked || [];
  const model = blSectionModel({ sources, unlinked, cross, crossUnlinked }, opts);
  if (hd) { hd.style.display = ''; hd.textContent = model.header; }
  inner.innerHTML = '';
  sources.forEach(src => {
    const item = document.createElement('div');
    item.className = 'bl-item';
    item.dataset.blSrc = src.id;   // #1399: so a Link that promotes a mention can land on the row it became
    const t = stripCaptionTags(displayText(src)) || '(untitled)';   // #943: keep the row title tag-free
    item.textContent = t;
    item.title = 'Open this point';
    item.setAttribute('role', 'link');           // UXP-54: keyboard/AT-operable backlink rows
    item.setAttribute('tabindex', '0');
    // 4d: context preview — the source line around the link, so a row answers "what does it
    // say about this?" without a visit. Skipped when it would just repeat the title.
    const snip = stripCaptionTags(backlinkSnippet(src.text, subjectId));   // #943: tag-free context line
    item.setAttribute('aria-label', `Linked from "${t}"${snip && snip !== t ? ': ' + snip : ''}. Open`);
    if (snip && snip !== t) {
      const sn = document.createElement('div'); sn.className = 'bl-snippet'; sn.textContent = snip;
      item.appendChild(sn);
    }
    const go = () => { before(); zoomInto(src.id); };
    item.addEventListener('click', go);
    item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    inner.appendChild(item);
  });
  // CF-4: cross-doc inbound links — same "Linked from" list, each marked with its source doc
  // and a click that switches there (dirty-guarded) then zooms. Click is correct here (the
  // panel isn't a caret surface), matching the same-doc bl-item interaction model.
  cross.forEach(({ docId, nodeId, title, docName }) => {
    const item = document.createElement('div');
    item.className = 'bl-item bl-cross';
    const t = stripCaptionTags(linkText(title, 0, undefined, docId)) || '(untitled)';   // #943: tag-free (index title may hold link tokens — render legibly); #1528: anchored on the source doc
    item.textContent = t;
    const hint = document.createElement('span');
    hint.className = 'bl-doc-hint';
    hint.textContent = ` · ${displayName(docName || 'another document')}`;
    item.appendChild(hint);
    item.title = 'Open this document';
    item.setAttribute('role', 'link');           // UXP-54: keyboard/AT-operable cross-doc backlink rows
    item.setAttribute('tabindex', '0');
    // 4d: same context preview as the same-doc rows, read from the index's retained tree.
    const srcNode = findNodeInRoot(wsDocRoot(docId), nodeId);
    const snip = srcNode ? stripCaptionTags(backlinkSnippet(srcNode.text, subjectId)) : '';   // #943: tag-free context line
    item.setAttribute('aria-label', `Linked from "${t}" in ${displayName(docName || 'another document')}${snip && snip !== t ? ': ' + snip : ''}. Open`);
    if (snip && snip !== t) {
      const sn = document.createElement('div'); sn.className = 'bl-snippet'; sn.textContent = snip;
      item.appendChild(sn);
    }
    const go = () => {
      before();
      followLinkTarget(docId, nodeId);                          // open source note, or flash if it's gone (P4)
    };
    item.addEventListener('click', go);
    item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    inner.appendChild(item);
  });
  // 925a: the "Unlinked references" strip always shows its title (title-only when there are 0
  // matches, no empty content below), so the section is a permanent, discoverable affordance.
  // The separator above it only makes sense when there are linked references above to separate
  // from; when there are none, a lone divider reads as a broken UI.
  // In flow, a point nothing links to has no section. While the walk is pending the section shows only
  // if it last had rows, so neither an edit nor a first visit blinks it.
  if (opts.inflow) {
    if (!opts.pending) _zblFull = model.empty ? null : subjectId;
    inner.parentElement.hidden = _zblFull !== subjectId;
    if (model.empty) return;
  }
  const unlinkedSec = model.sections.find(x => x.kind === 'unlinked');
  if (!unlinkedSec) return;                      // pending: the mentions walk has not run yet
  const subhd = document.createElement('div');
  subhd.className = 'bl-subhd';
  subhd.textContent = unlinkedSec.heading;
  if (!unlinkedSec.divider) { subhd.style.borderTop = 'none'; subhd.style.marginTop = '2px'; subhd.style.paddingTop = '2px'; }
  inner.appendChild(subhd);
  const focusedTitle = textForDisplay(nodeById(subjectId)) || '';
  unlinked.forEach(({ id, title }) => {
    const row = document.createElement('div');
    row.className = 'bl-item bl-unlinked';
    const label = document.createElement('span');
    label.className = 'bl-unlinked-label';
    label.textContent = title;
    label.title = 'Open this point';
    label.setAttribute('role', 'link');          // UXP-54: the unlinked-ref title is keyboard-operable too
    label.setAttribute('tabindex', '0');
    label.setAttribute('aria-label', `Open "${title}"`);
    const goLabel = () => { before(); zoomInto(id); };
    label.addEventListener('click', goLabel);
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goLabel(); } });
    const btn = document.createElement('span');
    btn.className = 'bl-link-btn';
    btn.textContent = 'Link';
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');
    btn.setAttribute('aria-label', `Link this mention to "${focusedTitle}"`);
    const doLink = () => {
      const mentionNode = nodeById(id); if (!mentionNode) return;
      const hadFocus = document.activeElement === btn;   // #1399: keyboard path only, see below
      // #1406: and on the MOUSE path, where the caret was in a point. Both blPanelEl and this
      // button preventDefault their mousedown precisely so the caret survives the click -- and then
      // the render() below discards it anyway, so that protection bought nothing. Remember where it
      // was; putting it back is what makes a run of mentions linkable one after another, because the
      // strip only stays up while a .node-content holds focus (scheduleBlHide).
      const caretEl = document.activeElement?.closest?.('.node-content[data-id]');
      const caretId = caretEl ? caretEl.dataset.id : null;
      const caretOff = caretId ? caretOffsetIfEditing(caretId) : null;
      // The matched name may be an alias, not the title (§8): try each name the
      // focus point answers to and link whichever actually appears in this text.
      const target = nodeById(subjectId);
      const names = target ? nodeNames(target) : [focusedTitle];
      let next = null;
      for (const name of names) {
        next = linkifyMention(mentionNode.text, name, subjectId);
        if (next != null) break;
      }
      if (next == null) return;
      pushUndo();
      mentionNode.text = next; markDirty(); render();
      // #1399: say it BEFORE repainting. The refresh rebuilds this whole surface, so anything that
      // throws in it would swallow the one response the user gets for an edit that already
      // happened (P4).
      announce('Linked mention');
      afterLink();
      // #1399: the Link button destroys itself -- its row is rebuilt as a "Linked from" row. Land
      // on that row, so a keyboard user stays where they were working and the move IS the
      // confirmation. Gated on hadFocus rather than on "is activeElement <body>": the two surfaces
      // repaint differently (the strip re-renders inside afterLink, the in-flow section is rebuilt
      // by the render() above, which drops focus onto the outline CONTAINER, not <body>), and a
      // vacuum test that only knows about <body> misses that. hadFocus is also what keeps the mouse
      // path untouched -- the mousedown is preventDefault'd, so it is false there by construction.
      // Deferred a frame so the repaint has happened whichever path ran.
      // The retry is not belt-and-braces: MEASURED, the strip has its new row on the first frame
      // and the in-flow section on the second, because that one is filled by scheduleZoomBlFill's
      // idle callback. It gives up after 12 frames (~200ms) and after the user starts typing, so
      // the worst case is today's behaviour rather than a focus grab arriving late.
      if (hadFocus) {
        let tries = 12;
        const land = () => {
          const ae = document.activeElement;
          if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return;
          const fresh = document.querySelector(`.bl-item[data-bl-src="${CSS.escape(String(id))}"]`);
          if (fresh && fresh.isConnected) { try { fresh.focus(); } catch (_) {} return; }
          if (--tries > 0) requestAnimationFrame(land);
        };
        requestAnimationFrame(land);
      } else if (caretId && nodeById(caretId)) {
        // #1406: the caret goes back where it was, at the offset it was at. focusNodeAtOffset
        // re-enters edit and falls back to the end of the line if the offset no longer fits, which
        // is the only case that can arise here (the linked mention grew, if that WAS the caret's
        // point). One existing helper, no new focus machinery.
        focusNodeAtOffset(caretId, caretOff);
      }
    };
    btn.addEventListener('mousedown', e => { e.preventDefault(); doLink(); });
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doLink(); } });
    row.appendChild(label);
    row.appendChild(btn);
    inner.appendChild(row);
  });

  // backlog #3: unlinked mentions of this point in OTHER folder documents. View-only — a row
  // navigates (followLinkTarget switches the doc), with NO "Link" button, since linking would write
  // into an unopened file (the risky path the backlog fenced off). Marked with its source doc, like
  // the cross-doc backlink rows above.
  const xSec = model.sections.find(x => x.kind === 'crossUnlinked');
  if (!xSec) return;
  const xsub = document.createElement('div');
  xsub.className = 'bl-subhd';
  xsub.textContent = xSec.heading;
  inner.appendChild(xsub);
  crossUnlinked.forEach(({ docId, docName, nodeId, title }) => {
    const row = document.createElement('div');
    row.className = 'bl-item bl-unlinked bl-cross';
    const label = document.createElement('span');
    label.className = 'bl-unlinked-label';
    label.textContent = title;
    const hint = document.createElement('span');
    hint.className = 'bl-doc-hint';
    hint.textContent = ` · ${displayName(docName || 'another document')}`;
    label.appendChild(hint);
    label.setAttribute('role', 'link');
    label.setAttribute('tabindex', '0');
    label.setAttribute('aria-label', `Open "${title}" in ${displayName(docName || 'another document')}`);
    const go = () => { before(); followLinkTarget(docId, nodeId); };
    label.addEventListener('click', go);
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    row.appendChild(label);
    inner.appendChild(row);
  });
}

function updateBlPanel(nodeId) {
  // Visibility model (owner-directed): on the OUTLINE (not zoomed) the Linked/Unlinked footer shows
  // ONLY when the interacted point has inbound refs — no empty footer clutter on the plain view.
  //
  // Zoomed, the point's own refs are drawn IN FLOW under its
  // children, so the strip must NOT also answer for it: two copies of the same list, one of them
  // docked over the content, is worse than either alone. The strip's remaining job under a zoom is
  // the one thing the in-flow section cannot cover: a CHILD row that has inbound refs of its own (#953).
  const zoomed = focusedId != null;
  if (zoomed && nodeId === focusedId) { hideBlPanel(); return; }         // the note's own refs are in flow
  const d = blGather(nodeId);
  if (d.has) { blShowWith(nodeId, d); return; }                          // this point has inbound refs → show them
  hideBlPanel();                                                         // nothing inbound → hide (no empty footer)
}

// Keep the panel docked above the software keyboard on mobile. Crucially the
// offset is applied ONLY while the panel is open — otherwise bumping `bottom`
// up by the keyboard height would push the translateY(100%)-hidden panel back
// into view, which is the "empty footnote bar" bug on phones.
// #1518: how far a bottom-docked panel must lift to clear the bottom of the screen. The software
// keyboard and the touch quick bar are ALTERNATIVE floors, not stacked ones: `position:fixed`
// resolves against the LAYOUT viewport, so while the keyboard is up the bar sits behind it
// (measured on a 390x844 phone: bar 791..844, visual viewport ending at 544). Summing them would
// leave a 53px gap; taking the taller clears whichever floor is actually there. Pure.
function panelFloorPx(kbH, qbH) {
  const n = v => (Number.isFinite(+v) && +v > 0 ? +v : 0);
  return Math.max(n(kbH), n(qbH));
}

function currentBottomPanelFloorPx() {
  const kbH = window.visualViewport
    ? Math.max(0, window.innerHeight - window.visualViewport.height) : 0;
  return panelFloorPx(kbH, quickBarHeight());
}

function syncFnPanelBottom() {
  const panel = document.getElementById('fn-panel');
  if (!panel) return;
  const open = panel.classList.contains('on');
  // The keyboard inset and touch quick bar are alternative floors; all bottom panels use this
  // same floor, while the backlinks panel adds the open footnote panel's height above it.
  panel.style.bottom = (open ? currentBottomPanelFloorPx() : 0) + 'px';
}

function syncVarPanelBottom() {
  const panel = document.getElementById('var-panel');
  if (!panel) return;
  panel.style.bottom = (panel.classList.contains('on') ? currentBottomPanelFloorPx() : 0) + 'px';
}

function updateFnPanel(node) {
  if (fnNodeId !== node.id) {
    // new node — show if it has refs, otherwise hide
    const refs = getFnRefs(node.text);
    if (refs.length) { syncFnEntries(node); showFnPanel(node.id); }
    else hideFnPanel();
    return;
  }
  const refs = getFnRefs(node.text);
  if (!refs.length) { hideFnPanel(); return; }
  syncFnEntries(node);
  // only re-render if the key list changed (avoid disrupting edits in panel)
  const inner = document.getElementById('fn-list');
  const existing = Array.from(inner.querySelectorAll('.fn-item')).map(el => el.dataset.key);
  if (refs.join(',') !== existing.join(',')) renderFnPanel(node, refs);
}

function renderFnPanel(node, refs) {
  const inner = document.getElementById('fn-list');
  const hd = document.getElementById('fn-panel-hd');
  if (hd) hd.textContent = refs.length === 1 ? 'Footnote' : `Footnotes · ${refs.length}`;
  inner.innerHTML = '';
  refs.forEach(key => {
    // Phase A: `key` is the store id; the entry lives in the doc-level store, and the label shows the
    // document-order number so the panel reads [^1]/[^2] like the marker does.
    if (!Array.isArray(root.footnotes)) root.footnotes = [];
    let entry = root.footnotes.find(f => f.id === key);
    if (!entry) { entry = { id: key, text: '' }; root.footnotes.push(entry); }
    const num = footnoteOrder().get(key) ?? key;

    const item = document.createElement('div');
    item.className = 'fn-item';
    item.dataset.key = key;

    const keyEl = document.createElement('div');
    keyEl.className = 'fn-key';
    keyEl.setAttribute('role', 'button');
    keyEl.setAttribute('tabindex', '0');
    keyEl.setAttribute('aria-label', `Footnote [^${num}]. Jump to reference`);
    keyEl.textContent = `[^${num}]`;
    keyEl.title = 'Hover to highlight · click to jump to reference';
    keyEl.addEventListener('mouseenter', () => {
      // clear stale highlights from any previous hover
      document.querySelectorAll('.fn-ref.hi').forEach(el => el.classList.remove('hi'));
      document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
      // scope to the owning node only
      document.querySelectorAll(`.node[data-id="${fnNodeId}"] .fn-ref[data-key="${CSS.escape(key)}"]`).forEach(el => el.classList.add('hi'));
      keyEl.classList.add('hi');
    });
    keyEl.addEventListener('mouseleave', () => {
      document.querySelectorAll(`.node[data-id="${fnNodeId}"] .fn-ref[data-key="${CSS.escape(key)}"]`).forEach(el => el.classList.remove('hi'));
      keyEl.classList.remove('hi');
    });
    keyEl.addEventListener('mousedown', e => e.preventDefault());
    keyEl.addEventListener('click', () => returnToFnRef(key));
    keyEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); returnToFnRef(key); } });

    const contentEl = document.createElement('div');
    contentEl.className = 'fn-content';
    contentEl.contentEditable = 'true';
    // A footnote is prose, so it spellchecks like a point (the policy: prose surfaces underline,
    // syntax/query/data fields do not).
    contentEl.spellcheck = true;
    contentEl.innerText = entry.text;
    contentEl.addEventListener('focus', () => { clearTimeout(fnHideTimer); fnLocked = true; });
    contentEl.addEventListener('blur', () => { fnLocked = false; scheduleFnHide(); });
    contentEl.addEventListener('input', () => {
      entry.text = contentEl.innerText.replace(/\n$/, '');
      markDirty();
    });
    contentEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const sel = window.getSelection();
        if (!sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const br = document.createElement('br');
        range.insertNode(br);
        range.setStartAfter(br); range.collapse(true);
        sel.removeAllRanges(); sel.addRange(range);
      }
      if (e.key === 'Escape') { e.stopPropagation(); returnToFnRef(key); }
    });

    item.append(keyEl, contentEl);
    inner.appendChild(item);
  });
}

function convertToFootnote() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const selected = range.toString();
  if (!selected) return;
  const cnt = range.commonAncestorContainer?.parentElement?.closest('.node-content')
    || range.commonAncestorContainer?.closest?.('.node-content');
  if (!cnt) return;
  const nd = nodeById(cnt.dataset.id);
  if (!nd) return;
  const fid = newFootnote(selected);   // Phase A: the selection becomes a doc-store footnote, cited by id
  document.execCommand('insertText', false, `[^${fid}]`);
  nd.text = editableText(cnt); // serialize via tokens so artifact pills aren't flattened
  markDirty();
  showFnPanel(nd.id);
  // focus the new footnote content after panel renders
  setTimeout(() => {
    const contentEl = document.querySelector(`#fn-list .fn-item[data-key="${CSS.escape(fid)}"] .fn-content`);
    if (contentEl) contentEl.focus();
  }, 50);
  hideSelTb();
}

function returnToFnRef(key) {
  if (!fnNodeId) return;
  const contentEl = document.querySelector(`.node[data-id="${fnNodeId}"] .node-content`);
  if (!contentEl) return;
  contentEl.focus();
  setTimeout(() => {
    const target = `[^${key}]`;
    const text = contentEl.textContent;
    const idx = text.indexOf(target);
    if (idx < 0) return;
    const textNode = contentEl.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return;
    try {
      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, idx + target.length);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
    } catch(_) {}
  }, 0);
}

// hover [^key] in display mode → transient panel + highlight matching item
document.getElementById('outline').addEventListener('mouseover', e => {
  const ref = e.target.closest('.fn-ref');
  document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
  if (ref) {
    clearTimeout(fnHideTimer);
    const key = ref.dataset.key;
    const nodeEl = ref.closest('.node[data-id]');
    if (nodeEl) {
      // if not locked, show panel transiently for this node
      if (!fnLocked) showFnPanel(nodeEl.dataset.id);
      // highlight panel item only if panel is showing this node
      if (fnNodeId === nodeEl.dataset.id) {
        document.querySelectorAll(`#fn-list .fn-item[data-key="${CSS.escape(key)}"] .fn-key`).forEach(el => {
          el.classList.add('hi');
          el.closest('.fn-item')?.scrollIntoView({ block: 'nearest' });
        });
      }
    }
  }
});
document.getElementById('outline').addEventListener('mouseout', e => {
  const ref = e.target.closest('.fn-ref');
  if (ref && !e.relatedTarget?.closest('.fn-ref')) {
    document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
    if (!fnLocked) scheduleFnHide();
  }
});
// hovering the panel itself keeps it alive in transient mode
const fnPanelEl = document.getElementById('fn-panel');
fnPanelEl.addEventListener('mouseenter', () => clearTimeout(fnHideTimer));
fnPanelEl.addEventListener('mouseleave', () => { if (!fnLocked) scheduleFnHide(); });
// clicks on non-editable areas of the panel don't steal focus
fnPanelEl.addEventListener('mousedown', e => { if (!e.target.closest('.fn-content')) e.preventDefault(); });

// backlinks panel
const blPanelEl = document.getElementById('bl-panel');
blPanelEl.addEventListener('mouseenter', () => clearTimeout(blHideTimer));
blPanelEl.addEventListener('mouseleave', scheduleBlHide);
blPanelEl.addEventListener('mousedown', e => e.preventDefault());

// ─── variables overview panel ─────────────────────────────────────────────────
// Read-only list of every declared variable + its resolved value (UXP-9 / P2-4).
// Toggled with Ctrl/Cmd+Shift+V; re-renders on markDirty while open so it stays
// live. Mirrors the fn/bl slide-up panel pattern (z-index above both).

const varPanelEl = document.getElementById('var-panel');
function isVarPanelOpen() { return varPanelEl.classList.contains('on'); }
function openVarPanel() {
  updateVarPanelContent(); varPanelEl.classList.add('on'); syncVarPanelBottom(); syncBodyPadBottom();
  // #1473: it is asked for, but focus lands on <body>, so nothing announces it either. The other
  // five docked panels take focus and therefore must NOT speak here.
  announcePanelOpen(varPanelEl, document.querySelectorAll('#var-panel-list .vp-row').length);
}
function closeVarPanel() { varPanelEl.classList.remove('on'); syncVarPanelBottom(); forgetPanelSaid('var-panel'); syncBodyPadBottom(); }
function toggleVarPanel() { if (isVarPanelOpen()) closeVarPanel(); else openVarPanel(); }

// Variable-base panel groups: a base's ~rows×cols projections collapse under one header so
// hand-declared variables stay front and center. Session-only expand state (default collapsed).
const _vpExpandedGroups = new Set();
// #1353 Phase 3: the word for a variable's KIND in the Variables panel, or '' when it needs none.
// Without it, `a = 40` (a formula) and `b = 20` (a frozen 1d20) read identically, though
// one is stable and the other re-rolls on click: same presentation, different behaviour (P1). A
// distribution was already distinguished by its `≈` separator and headline (#952), and a formula is
// the unmarked default, so only the PICK needed a word. "Random" is the established user-facing term
// (the roll log is "Random results"), not a new piece of vocabulary. Pure; no DOM.
function varKindLabel(kind) {
  return kind === 'pick' ? 'random' : '';
}

function vpRow(nm, vars) {
  const row = document.createElement('div');
  row.className = 'vp-row';
  const nameEl = document.createElement('span'); nameEl.className = 'vp-name';
  // A dotted name (a variable-base projection) renders its prefix muted so the field
  // reads at a glance.
  const lastDot = nm.lastIndexOf('.');
  if (lastDot > 0) {
    const pre = document.createElement('span'); pre.className = 'vp-prefix'; pre.textContent = nm.slice(0, lastDot + 1);
    nameEl.appendChild(pre); nameEl.appendChild(document.createTextNode(nm.slice(lastDot + 1)));
  } else nameEl.textContent = nm;
  const eqEl   = document.createElement('span'); eqEl.className   = 'vp-eq';   eqEl.textContent = '=';
  row.appendChild(nameEl); row.appendChild(eqEl);
  if (_varCycles.has(nm)) {
    const cycleEl = document.createElement('span'); cycleEl.className = 'vp-cycle'; cycleEl.textContent = '↻ cycle';
    row.appendChild(cycleEl);
  } else {
    const val = vars[nm];
    // #952: a distribution is not in `vars` (it is not a number), so read the sibling lane
    // before falling back to '?' — a declared, working variable must never read as missing.
    const dist = val === undefined ? varDistHeadline(varDistRec(vars, nm), vars) : null;
    const valEl = document.createElement('span'); valEl.className = 'vp-val';
    // '≈', not '=': the row would otherwise read "cost = 145 (100 – 198)" and claim a certainty
    // the value does not have. Replacing the separator keeps it to one sign, not "= ≈".
    if (dist) { valEl.classList.add('vp-dist'); eqEl.textContent = '≈'; }
    valEl.textContent = dist ? dist
      : val === undefined ? '?'
      : typeof val === 'string' ? val   // random pick — frozen text, not a number
      : Number.isInteger(val) ? String(val) : String(+val.toPrecision(6));
    row.appendChild(valEl);
    // #1353 Phase 3: name the kind when the value alone cannot. Read from the ACTIVE expression, which
    // the panel already has — `vars[nm]` is a plain number for a formula and a frozen roll alike.
    const kindWord = dist ? '' : varKindLabel(varDeclKind(_varActiveExprs[nm] || '', vars));
    if (kindWord) {
      const k = document.createElement('span');
      k.className = 'vp-kind';
      k.textContent = kindWord;
      k.title = 'A random pick. Its value stays put until you re-roll the pill.';
      row.appendChild(k);
    }
  }
  return row;
}
function updateVarPanelContent() {
  const list = document.getElementById('var-panel-list');
  if (!list) return;
  const vars = collectVars();          // also refreshes _varActiveExprs/_varCycles
  const names = Object.keys(_varActiveExprs).sort();
  // Partition by OWNING variable base: each projecting base's name set becomes one
  // collapsible group; everything else (hand-declared vars) stays the flat list.
  const groups = [];   // [{ key, label, names: Set }]
  (function walk(n) {
    if (!n) return;
    if (n.type === 'base' && n.varbase && !n.qbase) {
      const defs = varBaseDefsMemo(n);
      if (defs.length) groups.push({ key: n.id, label: n.varbase.name || 'base', names: new Set(defs.map(d => d.name)) });
    }
    for (const c of n.children || []) walk(c);
  })(root);
  const owned = new Set(); for (const g of groups) for (const nm of g.names) owned.add(nm);
  const flat = names.filter(nm => !owned.has(nm));
  // Content signature: skip the rebuild when nothing a user would see has changed.
  // markDirty fires on every keystroke while the panel is open, and the list carries
  // aria-live="polite" — re-emitting an identical list on each keystroke would spam a
  // screen reader. Includes group membership + expand state so AT hears real changes only.
  // #952: a distribution's value is not in `vars`, so key its row on (expr, seed) — otherwise
  // every dist row signs as '?' and a re-seed leaves a stale summary on screen.
  // #1353 Phase 3: the row also shows a KIND word, derived from the active expression, so the
  // expression joins the signature. Without it, changing `{a := 40}` to `{a := 20 | 40}` and rolling
  // 40 leaves the value identical, the signature unchanged, and the row saying "formula" for a pick.
  // The raw string is used rather than varDeclKind: it changes whenever the kind could, and it costs
  // one compare instead of a sniff (which samples) per name per keystroke.
  const sig = JSON.stringify([names.map(nm =>
    [nm, _varActiveExprs[nm] || '', _varCycles.has(nm) ? '↻'
       : varDistRec(vars, nm) ? `≈${varDistRec(vars, nm).expr}#${varDistRec(vars, nm).seed}`
       : (vars[nm] === undefined ? '?' : vars[nm])]),
    groups.map(g => [g.key, g.label, g.names.size, _vpExpandedGroups.has(g.key)])]);
  if (list.dataset.sig === sig) return;
  list.dataset.sig = sig;
  list.innerHTML = '';
  if (!names.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size:var(--fs-sm);color:var(--muted);padding:4px 0;width:100%';
    empty.textContent = 'No variables declared.';
    list.appendChild(empty);
    return;
  }
  for (const nm of flat) list.appendChild(vpRow(nm, vars));
  for (const g of groups) {
    const shown = names.filter(nm => g.names.has(nm));
    if (!shown.length) continue;
    const open = _vpExpandedGroups.has(g.key);
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'vp-group';
    head.setAttribute('aria-expanded', String(open));
    head.innerHTML = `<span class="vp-group-chev" aria-hidden="true">${open ? '▾' : '▸'}</span> ${escHtml(g.label)} <span class="vp-group-count">${shown.length}</span>`;
    head.addEventListener('click', () => {
      if (_vpExpandedGroups.has(g.key)) _vpExpandedGroups.delete(g.key); else _vpExpandedGroups.add(g.key);
      list.dataset.sig = '';   // force the rebuild the toggle asks for
      updateVarPanelContent();
    });
    list.appendChild(head);
    if (open) for (const nm of shown) list.appendChild(vpRow(nm, vars));
  }
}

document.getElementById('var-panel-close').addEventListener('click', closeVarPanel);
varPanelEl.addEventListener('mousedown', e => e.stopPropagation());

// ─── agenda strip ──────────────────────────────────────────────────────────────
// A vertical stack inside the toolbar (no sidebar — stays mobile-friendly; the
// toolbar's ResizeObserver re-pads the body so the strip never overlaps the
// outline). The TOP bar holds the CONTROLS (a single Week/Month/Timeline view
// switcher + Done/Running filters) beside the always-present LIST. The switcher
// shows ONE deeper view at a time as a full-width bar below (clicking the active
// one again returns to List-only). All views read the same dated points
// (collectDueDates):
//   • List     — the permanent companion: status rows "Due" (deadlines not yet
//                started, most-overdue/soonest first) + "Running" (started points,
//                elapsed time + deadline). The urgency-ordered source of truth.
//   • Week     — a 7-day planner spread (Sun→Sat) with a leading "Earlier" column
//                for overdue/running items dated before the shown week.
//   • Month    — a month grid; each point sits on its day, with month nav.
//   • Timeline — a Gantt chart: each point a bar on a shared day axis (range bar
//                start→due, 1-day bar for a deadline, open-ended bar for a started
//                undeadlined point), horizontally scrollable with a "today" line.
// Re-renders on edit while open. The layout models (agendaGantt, agendaMonthCells)
// are pure cores.

let agendaOpen = false;
// The extra view shown as a full-width bar below the always-present List. One at a time
// (a single switcher, not additive stacked bars): '' = List only, or 'week'|'month'|
// 'timeline'. Clicking the active view again returns to List-only.
let agendaView = '';
let agendaShowRunning = true;   // List: bottom row visible by default
let agendaShowDone = false;     // completed dated points hidden by default
let agendaOverdueOnly = false;  // focus filter: when on, every view shows only overdue items
let agendaSort = 'date';        // UXP-132: 'date' (default) | 'priority' — List row ordering
let agendaFolderScope = false;  // #1099: read dated points from the whole folder, not just this doc
// Folder scope needs an open workspace (File System Access, Chromium-only). Kept as a named pair so
// the control, the gather and the message all ask the SAME question — a scope that silently fell
// back would be the silent-wrong-answer class this feature exists to avoid.
function agendaFolderScopeAvailable() { return !!(workspaceDir && workspaceIndex?.roots?.size); }
function agendaFolderUnavailableMessage() {
  return workspaceDir
    ? 'No other documents in this folder yet'
    : 'Open a folder first (File then Open folder). Folders need Chrome, Edge or a similar browser.';
}
let agendaMonth = null;         // Month/Week view: any epoch-day in the shown period (session-only)
let agendaWeek = null;          // Week view: any epoch-day in the shown week (session-only)
let ganttNamesW = null;         // Timeline: pinned width (px) of the titles column, null = CSS clamp default
let ganttResize = null;         // in-flight names-column resize gesture { startX, startW }

// #1385: the identity a chip keeps across a renderAgenda() rebuild. The LABEL is the default and is
// stable for most chips ('Week', 'Done'), but three of them relabel themselves as they toggle -- Sort
// flips date/priority, Scope flips document/folder, the clock shows a date -- so those pass an
// explicit key. Pure + Node-testable: a label-only identity would silently lose exactly the chips
// whose label is the thing that changed.
function agToggleKey(label, key) { return String(key || label || ''); }
// #1385: `key` is POSITIONAL and optional, so the six call sites that are happy with their label keep
// working untouched (the parseNumFmt / boardBlockReason precedent).
function mkAgToggle(label, on, onToggle, key) {
  const b = document.createElement('span');
  b.className = 'ag-toggle' + (on ? ' on' : '');
  b.setAttribute('role', 'button'); b.setAttribute('tabindex', '0');
  b.setAttribute('aria-pressed', String(on));
  b.dataset.ag = agToggleKey(label, key);
  b.textContent = label;
  // mousedown + preventDefault (caret invariant) so toggling doesn't blur an
  // active edit and rebuild the strip out from under the click; keydown is the
  // keyboard path (a role=button span has no native Enter/Space activation).
  b.addEventListener('mousedown', e => { e.preventDefault(); onToggle(); });
  // #1385: the keyboard path needs the same protection. Every onToggle calls renderAgenda(), which
  // replaces the strip, so the focused span is destroyed and focus would fall to <body>.
  //
  // Re-find the same chip in the fresh strip. This is also the P4 half with no new string: the
  // fresh chip carries aria-pressed, so landing on it is what tells a screen reader the toggle took.
  // Scope, which announces its own success, is the precedent, not the exception.
  b.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); agRefocusToggle(b.dataset.ag); }
  });
  return b;
}
// Only on the keyboard path: on the pointer path focus was deliberately never moved here, and pulling
// it into the strip would take the caret out of a point someone is editing (the caret invariant).
function agRefocusToggle(key) {
  if (!key) return;
  document.getElementById('agenda-strip')?.querySelector(`.ag-toggle[data-ag="${CSS.escape(key)}"]`)?.focus();
}

// A calendar/week nav arrow button (‹ › ‹‹ ››). onFire is wired by the caller (mousedown
// keeps the caret invariant; keydown is the keyboard path).
function mkAgNavBtn(glyph, aria) {
  const el = document.createElement('span'); el.className = 'agc-nav'; el.textContent = glyph;
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', aria);
  return el;
}

function mkAgRow(label) {
  const row = document.createElement('div');
  row.className = 'ag-row'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
  const l = document.createElement('span'); l.className = 'ag-rowlabel'; l.textContent = label; l.setAttribute('aria-hidden', 'true');
  row.appendChild(l);
  return row;
}

function agMini(text) {
  const s = document.createElement('span'); s.className = 'ag-mini'; s.textContent = text; return s;
}

// Spoken label for a dated point, shared by the Gantt bars and calendar items:
// title — due/starts <relative>[, running Nd][, done][· breadcrumb].
function agItemAria(it) {
  const pathStr = it.path.length ? ' · ' + it.path.join(' › ') : '';
  let s = it.title + ', ' + (it.due !== null ? 'due ' : it.start !== null ? 'starts ' : '') + agendaLabel(it);
  if (it.started && it.runningDays != null) s += it.runningDays === 0 ? ', started today' : ', running ' + it.runningDays + 'd';
  if (it.done && it.state !== 'overdue') s += ', done';  // agendaLabel already says "done" for a done+overdue item
  // #1099: a foreign row says which document it came from, and that the answer is as-saved. Without
  // this a screen reader hears a flat list and cannot tell that activating a row will switch docs.
  const dn = agDocLabel(it);
  return s + pathStr + (dn ? ` · in ${dn}, as saved` : '');
}

// The display name of the document a row belongs to, or null for this one. Reads the index's
// docId→name map, the same source the cross-doc link pills use.
function agDocLabel(it) {
  if (!it || !it.docId || it.docId === (root.docId || '')) return null;
  const n = workspaceIndex?.nameByDocId?.get(it.docId);
  return n ? displayName(n) : 'another document';
}

// Wire an agenda element to navigate (zoom) to its point. Clicking ZOOMS, never
// edits; navigate on mousedown+preventDefault (the caret invariant — a plain click
// would blur the active edit → markDirty → renderAgenda rebuilds the strip and
// destroys this element before its click lands, dropping the navigation), keydown
// is the keyboard path. zoomInto commits any in-progress edit (refold) first.
function wireAgNav(el, it, aria) {
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0');
  el.title = aria; el.setAttribute('aria-label', aria);
  // #1099: under folder scope a row may belong to ANOTHER document. followLinkTarget is the shared
  // cross-doc path (switch, then zoom) and already reports both failure modes — the document gone
  // from the folder, and the point gone from the document — so this needs no error handling of its
  // own. Same-document rows keep zoomInto. This is the one navigation chokepoint
  // for all four views, so scope costs one branch rather than four.
  const navigate = () => {
    if (it.docId && it.docId !== (root.docId || '')) followLinkTarget(it.docId, it.id);
    else zoomInto(it.id);
  };
  el.addEventListener('mousedown', e => { e.preventDefault(); navigate(); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(); } });
}

function mkAgChip(it, kind) {
  const chip = document.createElement('div');
  const pathStr = it.path.length ? ' · ' + it.path.join(' › ') : '';
  let aria;
  if (kind === 'run') {
    // started point: running duration + deadline (if any), deadline drives color.
    // agendaState collapses a done item's urgency to 'done', so it's never overdue-red.
    // UXP-162: a held (blocked) dated point ALSO gets the muted "Waiting" badge + .ag-waiting, but
    // the urgency class stays (added, not replaced) so a blocked-overdue task still glows red.
    chip.className = 'ag-chip ' + (it.due !== null || it.done ? agendaState(it) : 'none') + (it.waiting && !it.done ? ' ag-waiting' : '');
    const elapsed = it.runningDays === 0 ? 'today' : it.runningDays + 'd';
    const run = document.createElement('span'); run.className = 'ag-run'; run.textContent = '▶ ' + elapsed;
    chip.appendChild(run);
    if (it.waiting && !it.done) { const w = document.createElement('span'); w.className = 'ag-badge'; w.textContent = 'Waiting'; chip.appendChild(w); }
    let deadlineTxt = '';
    if (it.due !== null) {
      const dlLabel = agendaLabel(it);
      const dl = document.createElement('span'); dl.className = 'ag-badge deadline'; dl.textContent = 'due ' + dlLabel;
      chip.appendChild(dl); deadlineTxt = ', due ' + dlLabel;
    }
    const runTxt = it.runningDays === 0 ? 'started today' : 'running ' + it.runningDays + 'd';
    aria = it.title + (it.waiting && !it.done ? ', waiting' : '') + ', ' + runTxt + deadlineTxt + pathStr;
  } else if (kind === 'action') {
    // UXP-112: an undated next-action. No date badge; a done one reads muted, and a priority
    // marker (if any) leads so the row surfaces the most urgent action first. UXP-129: a #WAITING
    // point (blocked, not mine to act on) gets a muted "Waiting" badge so it reads as blocked.
    chip.className = 'ag-chip ' + (it.done ? 'done' : it.waiting ? 'none ag-waiting' : 'none');
    if (it.waiting) {
      const w = document.createElement('span'); w.className = 'ag-badge'; w.textContent = 'Waiting';
      chip.appendChild(w);
    }
    if (it.priority) {
      const pri = document.createElement('span'); pri.className = 'ag-badge deadline'; pri.textContent = '#' + it.priority;
      chip.appendChild(pri);
    }
    aria = it.title + (it.waiting ? ', waiting' : '') + (it.priority ? ', priority ' + it.priority : '') + (it.done ? ', done' : '') + pathStr;
  } else {
    // upcoming deadline (a done item collapses to 'done', never overdue-red). UXP-162: a held dated
    // point gets the muted "Waiting" badge + .ag-waiting added, but the urgency class stays so a
    // blocked-overdue task still reads red (do NOT under-signal a blocked missed deadline).
    chip.className = 'ag-chip ' + agendaState(it) + (it.waiting && !it.done ? ' ag-waiting' : '');
    if (it.waiting && !it.done) { const w = document.createElement('span'); w.className = 'ag-badge'; w.textContent = 'Waiting'; chip.appendChild(w); }
    const badge = document.createElement('span'); badge.className = 'ag-badge deadline'; badge.textContent = agendaLabel(it);
    chip.appendChild(badge);
    aria = it.title + (it.waiting && !it.done ? ', waiting' : '') + ', due ' + agendaLabel(it) + pathStr;
  }
  // #1099: a foreign row is marked in the chip itself, not only in its aria-label, so folder scope
  // never reads as a longer version of this document's list. Its own aria comes from agItemAria via
  // wireAgNav below, which appends the document name and "as saved".
  const dn = agDocLabel(it);
  if (dn) { const d = document.createElement('span'); d.className = 'ag-doc-badge'; d.textContent = dn; chip.appendChild(d); }
  const titleEl = document.createElement('span'); titleEl.className = 'ag-chip-title'; titleEl.textContent = it.title;
  chip.appendChild(titleEl);
  wireAgNav(chip, it, dn ? `${aria} · in ${dn}, as saved` : aria);
  return chip;
}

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

// Gantt timeline: fixed names column on the left; scrollable chart on the right.
// Range bars span start→due, deadline-only points are 1-day bars, started-but-
// undeadlined points are open-ended ('ongoing', dashed) bars to today.
// Names and chart share the same row heights and scroll together vertically.
// Titles-column width bounds: readable floor, and a ceiling so the chart keeps room.
const GANTT_NAMES_MIN = 70, GANTT_NAMES_MAX = 360, GANTT_NAMES_STEP = 16;
function clampGanttNamesW(w) { return Math.max(GANTT_NAMES_MIN, Math.min(GANTT_NAMES_MAX, Math.round(w))); }

function renderAgendaGantt(host, visible, totalDated) {
  if (!totalDated) { host.appendChild(agMini('No dated points. Set dates via /due or the bullet menu.')); return; }
  const layout = agendaGantt(visible);
  if (!layout.rows.length) { host.appendChild(agMini('Nothing to show. Adjust the toggles.')); return; }
  const today = dueDateToday();
  // #1198: a set spanning many centuries can't be charted day-per-column without freezing, so the
  // window is clamped around today. Say so (P4, never a silent drop) — every event is still in the
  // List and Month views, and off-window bars show as an edge marker.
  if (layout.clamped) {
    const yrs = Math.round(layout.trueDays / 365);
    host.appendChild(agMini(`These dates span about ${yrs} years, too wide to chart day by day. Showing the years around today; the ${layout.offWindow} event${layout.offWindow === 1 ? '' : 's'} outside this window stay in the List and Month views.`));
  }

  // two-panel layout: fixed names column + scrollable chart
  const outer = document.createElement('div'); outer.className = 'agg-outer';

  // left: item names (no scrollbar, driven by JS scroll sync)
  const namesCol = document.createElement('div'); namesCol.className = 'agg-names-col';
  if (ganttNamesW != null) namesCol.style.width = ganttNamesW + 'px';
  const namesInner = document.createElement('div'); namesInner.className = 'agg-names-inner';
  const spacer = document.createElement('div'); spacer.className = 'agg-axis-spacer';
  namesInner.appendChild(spacer);
  namesCol.appendChild(namesInner);
  outer.appendChild(namesCol);

  // drag handle BETWEEN the columns (its own flex item, so the names column's
  // overflow:hidden can't clip it) — resizes the titles column, persisted
  const nresize = document.createElement('div'); nresize.className = 'agg-names-resize';
  nresize.title = 'Drag or use ← → to resize · double-click / Enter to reset';
  // P3: a focusable, keyboard-operable separator (aria-valuenow tracks the px width)
  nresize.setAttribute('role', 'separator');
  nresize.setAttribute('aria-orientation', 'vertical');
  nresize.setAttribute('aria-label', 'Resize titles column');
  nresize.setAttribute('tabindex', '0');
  nresize.setAttribute('aria-valuemin', String(GANTT_NAMES_MIN));
  nresize.setAttribute('aria-valuemax', String(GANTT_NAMES_MAX));
  outer.appendChild(nresize);

  // right: scrollable chart
  const chartCol = document.createElement('div'); chartCol.className = 'agg-chart-col';
  const scroll = document.createElement('div'); scroll.className = 'ag-gantt';
  scroll.setAttribute('role', 'group'); scroll.setAttribute('aria-label', 'Timeline of dated points');
  chartCol.appendChild(scroll);
  outer.appendChild(chartCol);

  // Append the shell BEFORE sizing so we can measure the chart column's real width
  // and spread the days to fill it — otherwise a short range leaves the right half
  // of the chart empty. px/day: fill the available width, but never below a readable
  // floor (7px) so a long range still compresses-then-scrolls, nor so wide that a
  // 1-day range becomes absurd (cap 56px).
  host.appendChild(outer);
  const avail = scroll.clientWidth || 600;                       // measured; 600 fallback if hidden
  const fillPx = Math.floor((avail - 1) / layout.rangeDays);     // -1 so the last tick's border isn't clipped
  const px = Math.max(7, Math.min(56, fillPx));
  const totalW = layout.rangeDays * px;

  const inner = document.createElement('div'); inner.className = 'agg-inner'; inner.style.width = totalW + 'px';

  // axis: a date tick every `step` days (daily when the range is short, else weekly/monthly)
  const step = layout.rangeDays <= 24 ? 1 : layout.rangeDays <= 84 ? 7 : 30;
  const axis = document.createElement('div'); axis.className = 'agg-axis'; axis.setAttribute('aria-hidden', 'true');
  for (let d = 0; d < layout.rangeDays; d += step) {
    const ep = layout.rangeStart + d;
    const tick = document.createElement('div'); tick.className = 'agg-tick'; tick.style.left = (d * px) + 'px';
    // #527: month starts + labels in the ACTIVE calendar (calDayShort = "Jul 1" | "Hammer 1").
    // The 1/7/30-day step buckets stay: tick SPACING is raw day counts, calendar-neutral.
    const dom = calComponents(ep).day;
    tick.textContent = (dom === 1 || d === 0) ? calDayShort(ep) : String(dom);
    axis.appendChild(tick);
  }
  inner.appendChild(axis);

  // today line — full-height accent stripe with a "Today" label at the top
  const todayOff = today - layout.rangeStart;
  if (todayOff >= 0 && todayOff < layout.rangeDays) {
    const tl = document.createElement('div'); tl.className = 'agg-today'; tl.style.left = (todayOff * px + px / 2) + 'px';
    tl.setAttribute('aria-hidden', 'true');
    const todayLbl = document.createElement('span'); todayLbl.className = 'agg-today-lbl'; todayLbl.textContent = 'Today';
    tl.appendChild(todayLbl);
    inner.appendChild(tl);
  }

  // hover slice — a muted vertical line that snaps to the day under the cursor,
  // the same geometry as the today line (day d centered at d*px + px/2). Wired to
  // the scroll container below so it tracks the mouse across the whole chart.
  const hover = document.createElement('div'); hover.className = 'agg-hover'; hover.setAttribute('aria-hidden', 'true');
  const hoverLbl = document.createElement('span'); hoverLbl.className = 'agg-hover-lbl';
  hover.appendChild(hoverLbl);
  inner.appendChild(hover);

  for (const r of layout.rows) {
    // name row (left panel) — click/Enter also zooms in like the bar
    const nameRow = document.createElement('div');
    nameRow.className = 'agg-name-row' + (r.done ? ' done' : '');
    const barState = r.kind === 'ongoing' ? 'none' : r.state;     // matches the bar's urgency class
    const nameSpan = document.createElement('span'); nameSpan.textContent = urgencyMark(barState) + r.title; nameSpan.title = r.title;
    nameRow.appendChild(nameSpan);
    wireAgNav(nameRow, r, agItemAria(r));
    namesInner.appendChild(nameRow);

    // bar row (chart panel) — no inline label; name is in the left column
    const row = document.createElement('div'); row.className = 'agg-row';
    const bar = document.createElement('div');
    // ongoing (no deadline) reads neutral; bars with a deadline carry its urgency tint.
    // agendaState collapses a done bar's urgency to 'done', so it's never overdue-red.
    bar.className = 'agg-bar ' + r.kind + ' ' + ((r.kind === 'ongoing' || r.kind === 'pending') && !r.done ? 'none' : agendaState(r)) + (r.done ? ' done' : '');
    // #1198: when the span was clamped, a bar can start before / end after the drawn window. Pin it to
    // the nearest edge as a thin marker (never a negative-offset or million-px-wide bar) so the row
    // still shows and navigates, without breaking the axis. In-window bars are unchanged.
    const barEndOff = r.offsetDays + r.spanDays - 1;
    if (barEndOff < 0) { bar.classList.add('agg-off-before'); bar.style.left = '0px'; bar.style.width = '6px'; }
    else if (r.offsetDays > layout.rangeDays - 1) { bar.classList.add('agg-off-after'); bar.style.left = ((layout.rangeDays - 1) * px) + 'px'; bar.style.width = '6px'; }
    else {
      const clampedLeft = Math.max(0, r.offsetDays);
      const clampedRight = Math.min(layout.rangeDays - 1, barEndOff);
      bar.style.left = (clampedLeft * px) + 'px';
      bar.style.width = Math.max(6, (clampedRight - clampedLeft + 1) * px) + 'px';
    }
    wireAgNav(bar, r, agItemAria(r));
    row.appendChild(bar);
    inner.appendChild(row);
  }

  scroll.appendChild(inner);

  // vertical scroll sync: names column tracks the chart's scrollTop
  // right-fade shadow: visible when there is more content to the right
  const updateFade = () => {
    const canScrollRight = scroll.scrollWidth > scroll.clientWidth + 2 && scroll.scrollLeft < scroll.scrollWidth - scroll.clientWidth - 2;
    chartCol.classList.toggle('can-scroll', canScrollRight);
  };
  scroll.addEventListener('scroll', () => { namesInner.scrollTop = scroll.scrollTop; updateFade(); });
  requestAnimationFrame(updateFade);

  // hover slice: snap to the day under the cursor and label it (the axis's date format).
  scroll.addEventListener('mousemove', e => {
    const x = e.clientX - inner.getBoundingClientRect().left;     // inner-local X (scroll already folded in)
    const day = Math.max(0, Math.min(layout.rangeDays - 1, Math.floor(x / px)));
    hover.style.left = (day * px + px / 2) + 'px';
    hoverLbl.textContent = calDayShort(layout.rangeStart + day);   // #527: the active calendar's date, same format as the axis ticks
    hover.style.display = 'block';
  });
  scroll.addEventListener('mouseleave', () => { hover.style.display = 'none'; });

  // names-column resize: drag the border handle (live), commit + re-render on release
  // so the chart's width-aware px recomputes against the new available space.
  // Double-click resets to the CSS clamp default.
  nresize.addEventListener('mousedown', e => {
    e.preventDefault(); e.stopPropagation();
    ganttResize = { startX: e.clientX, startW: namesCol.getBoundingClientRect().width, col: namesCol, moved: false };
    document.body.classList.add('agg-resizing');
  });
  nresize.addEventListener('dblclick', e => {
    e.preventDefault(); e.stopPropagation();
    ganttNamesW = null; renderAgenda(); scheduleAutosave();
  });
  // P3-1: announce the current width to AT (the measured px, after layout)
  nresize.setAttribute('aria-valuenow', String(Math.round(namesCol.getBoundingClientRect().width)));
  // P3-2: keyboard operability beside the mouse path — ←/→ step, Home/End min/max,
  // Enter/Backspace reset to the CSS default. Re-renders so the chart refills.
  nresize.addEventListener('keydown', e => {
    const cur = Math.round(namesCol.getBoundingClientRect().width);
    let w = null;
    if (e.key === 'ArrowLeft')  w = cur - GANTT_NAMES_STEP;
    else if (e.key === 'ArrowRight') w = cur + GANTT_NAMES_STEP;
    else if (e.key === 'Home')  w = GANTT_NAMES_MIN;
    else if (e.key === 'End')   w = GANTT_NAMES_MAX;
    else if (e.key === 'Enter' || e.key === 'Backspace') { e.preventDefault(); ganttNamesW = null; _refocusGanttResize = true; renderAgenda(); scheduleAutosave(); return; }
    else return;
    e.preventDefault();
    ganttNamesW = clampGanttNamesW(w); _refocusGanttResize = true; renderAgenda(); scheduleAutosave();
  });
  ganttInitGlobal();
}

// One-time document-level move/up for the Timeline names-column resize (mirrors
// mtInitGlobal). Live-resizes via the in-flight gesture; commits ganttNamesW and
// re-renders the agenda on release so the chart refills the freed/taken width.
let ganttGlobalInit = false;
function ganttInitGlobal() {
  if (ganttGlobalInit) return; ganttGlobalInit = true;
  document.addEventListener('mousemove', e => {
    if (!ganttResize) return;
    if (Math.abs(e.clientX - ganttResize.startX) > 1) ganttResize.moved = true;
    const w = clampGanttNamesW(ganttResize.startW + (e.clientX - ganttResize.startX));
    ganttResize.col.style.width = w + 'px';                 // live; chart px refits on commit
    e.preventDefault();
  });
  document.addEventListener('mouseup', e => {
    if (!ganttResize) return;
    const { startX, startW, moved } = ganttResize;
    ganttResize = null;
    document.body.classList.remove('agg-resizing');
    if (moved) { ganttNamesW = clampGanttNamesW(startW + (e.clientX - startX)); renderAgenda(); scheduleAutosave(); }
  });
}

// Which day is currently expanded (epoch-day) in the Week/Month view — clicking an
// overflowing day pins it to show every item; a re-render (nav, edit) resets it. Scoped to
// the active view instance; null = none expanded.
let _agExpandedDay = null;

// Shared cell filler for Week columns and Month cells. Fills `box` with a "x · y" count
// summary and the day's items — active first (done sinks). When there are more items than
// `limit` and this day isn't the expanded one, it shows `limit` items + a clickable "+N"
// that expands THIS day (extends the box in place to show all, no floating popover). The
// expanded box stays within the view. `repaint` re-renders the whole view.
// The day box has a FIXED height (sized to the window). We render the count badge, then ALL
// items active-first into a flex region that CLIPS overflow (CSS), then let layout tell us
// whether anything got cut: if it did, we swap in a "+N more" expander. No magic per-cell
// limit — whatever fits, fits, at any cell size. Expanding removes the clip (agd-expanded).
// The agenda calendar "+" routes through the capture strip rather than committing a point
// itself (#463): capture already requires non-empty text (no empty-point
// litter), shows its inbox destination, opens the picker when no inbox is set, and never
// zooms the outline away from the calendar. We just pre-load the due date; doCapture stamps it.
function createDatedPointOnInbox(epochDay) {
  captureDue = epochDay;
  openCaptureDialog();          // opens (or re-focuses) the strip on its current/first inbox; picker if none. Always renders, so the due chip shows.
  flashHint('Type a point to schedule for ' + formatDateConcrete(epochDay) + '.');
}

function fillAgendaDay(box, epochDay, items, mkItem, { repaint, expandable = true }) {
  const { ordered, todo, done } = agendaDayStats(items);
  const expanded = expandable && _agExpandedDay === epochDay;
  if (todo || done) {
    const count = document.createElement('div'); count.className = 'agd-count'; count.setAttribute('aria-hidden', 'true');
    const parts = [];
    if (todo) parts.push(`<span class="agd-todo">${todo} to do</span>`);
    if (done) parts.push(`<span class="agd-done">${done} done</span>`);
    count.innerHTML = parts.join('<span class="agd-dot">·</span>');
    box.appendChild(count);
  }
  const list = document.createElement('div'); list.className = 'agd-list';
  for (const it of ordered) list.appendChild(mkItem(it));
  box.appendChild(list);
  if (expanded) {
    box.classList.add('agd-expanded');
    if (ordered.length) {
      const less = document.createElement('button');
      less.type = 'button'; less.className = 'agd-more agd-less';
      less.textContent = 'Show less'; less.setAttribute('aria-label', 'Collapse this day');
      // #1508: keyboard BESIDE mousedown, the same pair `.agc-add` uses twenty lines below in this
      // very file. A <button> fires `click` on Enter/Space, never `mousedown`, so a focusable button
      // carrying an aria-label that no key can operate is the #1021 shape.
      const collapse = () => { _agExpandedDay = null; repaint(); };
      less.addEventListener('mousedown', e => { e.preventDefault(); collapse(); });
      less.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); collapse(); } });
      box.appendChild(less);
    }
    return;
  }
  // After this frame, measure: did the clipped list cut anything off? If so, hide the
  // overflowing tail and show how many were hidden, with a click to expand.
  requestAnimationFrame(() => {
    if (!list.isConnected) return;
    const kids = [...list.children];
    if (list.scrollHeight <= list.clientHeight + 1) return;   // everything fits
    // walk from the top, keeping items whose bottom is within the visible area
    const top = list.getBoundingClientRect().top;
    const limit = list.clientHeight;
    let fit = 0;
    for (const k of kids) { if (k.getBoundingClientRect().bottom - top <= limit) fit++; else break; }
    fit = Math.max(0, fit - 1);                                // leave a row for the "+N more"
    const hidden = kids.length - fit;
    if (hidden <= 0) return;
    for (let i = fit; i < kids.length; i++) kids[i].style.display = 'none';
    // On non-expandable days (side months) the "+N" is just an inert marker — clicks fall
    // through to the month-switch. Elsewhere it's a button that expands the day in place.
    const more = document.createElement(expandable ? 'button' : 'div');
    more.className = 'agd-more';
    more.textContent = '+' + hidden + ' more';
    if (expandable) {
      more.type = 'button';
      more.setAttribute('aria-label', 'Show ' + hidden + ' more point' + (hidden !== 1 ? 's' : '') + ' for this day');
      const expand = () => { _agExpandedDay = epochDay; repaint(); };
      more.addEventListener('mousedown', e => { e.preventDefault(); expand(); });   // #1508: and its twin
      more.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expand(); } });
    } else { more.setAttribute('aria-hidden', 'true'); more.style.pointerEvents = 'none'; }
    box.appendChild(more);
  });
}

// Week view — the planner spread: 7 day columns (Sun→Sat) for the shown week, plus a
// leading "Earlier" column holding still-relevant overdue/running items dated before it.
// ‹ week › Today nav. Each item is a chip that zooms on click. Pure layout via agendaWeekCells.
function renderAgendaWeek(host, visible, totalDated) {
  const wrap = document.createElement('div'); wrap.className = 'ag-week';

  const head = document.createElement('div'); head.className = 'agc-head';
  // ‹‹ prev-month · ‹ prev-week · [title] · › next-week · >> next-month
  const jumpPrev = mkAgNavBtn('‹‹', 'Jump back one month');
  const prev = mkAgNavBtn('‹', 'Previous week');
  const title = document.createElement('div'); title.className = 'agc-title'; title.setAttribute('aria-live', 'polite');
  const next = mkAgNavBtn('›', 'Next week');
  const jumpNext = mkAgNavBtn('››', 'Jump forward one month');
  const todayBtn = document.createElement('span'); todayBtn.className = 'agc-today'; todayBtn.textContent = 'This week';
  todayBtn.setAttribute('role', 'button'); todayBtn.setAttribute('tabindex', '0'); todayBtn.setAttribute('aria-label', 'Jump to the current week');
  const nav = document.createElement('div'); nav.className = 'agc-monthnav'; nav.append(jumpPrev, prev, title, next, jumpNext);
  head.append(nav, todayBtn); wrap.appendChild(head);

  const grid = document.createElement('div'); grid.className = 'agw-grid'; grid.setAttribute('role', 'group');
  wrap.appendChild(grid); host.appendChild(wrap);

  const mkItem = (it) => {
    const ich = document.createElement('div');
    const itState = (it.due !== null || it.done) ? agendaState(it) : 'none';
    ich.className = 'agw-item ' + itState;
    // a started range in this week shows its ▶ elapsed like the List's running chips
    const badge = it.started && it.runningDays != null ? (it.runningDays === 0 ? '▶ today ' : '▶ ' + it.runningDays + 'd ') : '';
    ich.textContent = urgencyMark(itState) + badge + it.title;
    wireAgNav(ich, it, agItemAria(it));
    return ich;
  };

  function paint() {
    const anchor = agendaWeek != null ? agendaWeek : dueDateToday();
    const { start, days, earlier } = agendaWeekCells(visible, anchor);
    const endEp = start + days.length - 1;   // #527: the week is days.length long (a fiction week isn't 7)
    // #527: the span title through the label cores ("Jul 5 – 11" | "Hammer 5 – 11"); the end month
    // elides when the week stays inside one month.
    const cs = calComponents(start), ce = calComponents(endEp);
    const span = calDayShort(start) + ' – '
      + (cs.month === ce.month && cs.year === ce.year ? String(ce.day) : calDayShort(endEp));
    title.textContent = span;
    grid.setAttribute('aria-label', 'Week of ' + span);
    grid.innerHTML = '';
    // Earlier column (only when there's something overdue/running before the week)
    if (earlier.length) {
      const col = document.createElement('div'); col.className = 'agw-col agw-earlier';
      const h = document.createElement('div'); h.className = 'agw-colhead'; h.textContent = 'Earlier'; h.setAttribute('aria-hidden','true'); col.appendChild(h);
      col.setAttribute('role','group'); col.setAttribute('aria-label', 'Earlier, ' + earlier.length + ' point' + (earlier.length!==1?'s':''));
      for (const it of earlier) col.appendChild(mkItem(it));
      grid.appendChild(col);
    }
    const heads = calWeekHeads();   // #527: fiction weekday names
    for (const cell of days) {
      const st = agendaDayStats(cell.items);
      const col = document.createElement('div'); col.className = 'agw-col' + (cell.isToday ? ' today' : '') + (cell.isPast ? ' past' : '');
      col.setAttribute('role','group');
      const summary = (st.todo ? st.todo + ' to do' : '') + (st.todo && st.done ? ', ' : '') + (st.done ? st.done + ' done' : '');
      const label = heads[cell.dow].full + ' ' + cell.dom + (cell.isToday ? ' (today)' : '') + (summary ? ', ' + summary : ', nothing');
      col.setAttribute('aria-label', label);
      const h = document.createElement('div'); h.className = 'agw-colhead'; h.setAttribute('aria-hidden','true');
      h.innerHTML = `<span class="agw-dow">${escHtml(heads[cell.dow].short)}</span> <span class="agw-dom">${escHtml(String(cell.dom))}</span>`;   // #1894: weekday names are document data
      col.appendChild(h);
      fillAgendaDay(col, cell.epochDay, cell.items, mkItem, { repaint: paint });
      grid.appendChild(col);
    }
  }
  const cur = () => agendaWeek != null ? agendaWeek : dueDateToday();
  const navWeek = (delta) => { _agExpandedDay = null; agendaWeek = addWeeks(cur(), delta); paint(); };
  const jumpMonth = (delta) => { _agExpandedDay = null; agendaWeek = addMonths(cur(), delta); paint(); };   // ‹‹/›› = one month on the Week view
  const goThisWeek = () => { _agExpandedDay = null; agendaWeek = dueDateToday(); paint(); };
  prev.addEventListener('mousedown', e => { e.preventDefault(); navWeek(-1); });
  next.addEventListener('mousedown', e => { e.preventDefault(); navWeek(1); });
  jumpPrev.addEventListener('mousedown', e => { e.preventDefault(); jumpMonth(-1); });
  jumpNext.addEventListener('mousedown', e => { e.preventDefault(); jumpMonth(1); });
  todayBtn.addEventListener('mousedown', e => { e.preventDefault(); goThisWeek(); });
  for (const [el, fn] of [[jumpPrev, () => jumpMonth(-1)], [prev, () => navWeek(-1)], [next, () => navWeek(1)], [jumpNext, () => jumpMonth(1)], [todayBtn, goThisWeek]]) {
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }
  paint();
}

function renderAgendaCalendar(host, visible, totalDated) {
  const wrap = document.createElement('div'); wrap.className = 'ag-calendar';
  // #527: under a custom calendar the grid is week.length columns; the CSS var is set ONLY
  // when a calendar is active, so a Gregorian doc never leaves the stock 7-column path. Past
  // 8 columns the month scrolls horizontally (cal-wide) instead of shrinking below the fit floor.
  const agCols = calWeekLen();
  if (activeCalendar()) {
    wrap.style.setProperty('--cal-cols', String(agCols));
    wrap.classList.toggle('cal-wide', agCols > 8);
  }

  // month-nav header: ‹‹ ‹ Month YYYY › ›› [Today]   (‹‹/›› jump a whole year)
  const head = document.createElement('div'); head.className = 'agc-head';
  const jumpPrev = mkAgNavBtn('‹‹', 'Jump back one year');
  const prev = mkAgNavBtn('‹', 'Previous month');
  const title = document.createElement('div'); title.className = 'agc-title'; title.setAttribute('aria-live', 'polite');
  const next = mkAgNavBtn('›', 'Next month');
  const jumpNext = mkAgNavBtn('››', 'Jump forward one year');
  const todayBtn = document.createElement('span'); todayBtn.className = 'agc-today'; todayBtn.textContent = 'Today';
  todayBtn.setAttribute('role', 'button'); todayBtn.setAttribute('tabindex', '0');
  todayBtn.setAttribute('aria-label', 'Jump to current month');
  // centered month nav with Today anchored to the right
  const monthNav = document.createElement('div'); monthNav.className = 'agc-monthnav';
  monthNav.append(jumpPrev, prev, title, next, jumpNext);
  head.append(monthNav, todayBtn);
  wrap.appendChild(head);

  // No empty-state line here: unlike List/Timeline (which have nothing to render),
  // the calendar still draws a usable empty month grid, so a stray "No dated points"
  // line just adds dead space below the month nav. The /due hint lives in the List/
  // Timeline empty states, the / menu, and the ? panel.

  // Three side-by-side month blocks (prev · current · next). Each block is the SAME width
  // (a fixed flex-basis), so their cells match the centred month exactly. When the pane is
  // wide the sides peek in from the edges; when narrow they're clipped away by overflow, and
  // the centred month always fills the view (scrolled to centre after each paint). Clicking a
  // SIDE month switches to it. Only the CURRENT block is a keyboard grid.
  const months = document.createElement('div'); months.className = 'agc-months';
  wrap.appendChild(months);
  host.appendChild(wrap);

  const mkMonthBlock = (role) => {
    const block = document.createElement('div'); block.className = 'agc-month agc-month-' + role;
    const dow = document.createElement('div'); dow.className = 'agc-dow'; dow.setAttribute('aria-hidden', 'true');
    for (const hd of calWeekHeads()) { const s = document.createElement('span'); s.textContent = hd.short; dow.appendChild(s); }   // #527: fiction weekday eyebrows (Gregorian arm = CAL_DOW exactly)
    const grid = document.createElement('div'); grid.className = 'agc-grid';
    if (role === 'cur') grid.setAttribute('role', 'grid');
    block.append(dow, grid);
    months.appendChild(block);
    return { block, grid };
  };
  const prevBlk = mkMonthBlock('prev');
  const curBlk  = mkMonthBlock('cur');
  const nextBlk = mkMonthBlock('next');
  const grid = curBlk.grid;   // the keyboard/roving grid is the centred month

  // arrow-key roving-tabindex navigation within the grid (attached once, survives paint() redraws)
  grid.addEventListener('keydown', e => {
    // PageUp/PageDown page the month (parity with buildDatePicker), keeping focus
    // on the same 42-cell slot so the day-of-week/week position is stable.
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      const cells = [...grid.querySelectorAll('.agc-cell')];
      const idx = cells.indexOf(document.activeElement);
      if (idx === -1) return;
      e.preventDefault();
      navMonth(e.key === 'PageUp' ? -1 : 1);            // repaints the grid in place
      const after = [...grid.querySelectorAll('.agc-cell')];
      const tgt = after[idx] || after.find(c => c.getAttribute('tabindex') === '0') || after[0];
      if (tgt) { after.forEach(c => c.setAttribute('tabindex', '-1')); tgt.setAttribute('tabindex', '0'); tgt.focus(); }
      return;
    }
    if (!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp','Home','End'].includes(e.key)) return;
    const cells = [...grid.querySelectorAll('.agc-cell')];
    const idx = cells.indexOf(document.activeElement);
    if (idx === -1) return;
    e.preventDefault();
    let next = idx;   // #527: a row is one week of THIS calendar (agCols = 7 under Gregorian, unchanged)
    if (e.key === 'ArrowRight') next = idx + 1;
    if (e.key === 'ArrowLeft')  next = idx - 1;
    if (e.key === 'ArrowDown')  next = idx + agCols;
    if (e.key === 'ArrowUp')    next = idx - agCols;
    if (e.key === 'Home') next = Math.floor(idx / agCols) * agCols;
    if (e.key === 'End')  next = Math.floor(idx / agCols) * agCols + agCols - 1;
    if (next >= 0 && next < cells.length && next !== idx) {
      cells[idx].setAttribute('tabindex', '-1');
      cells[next].setAttribute('tabindex', '0');
      cells[next].focus();
    }
  });

  // one item chip. The centred month's chips zoom to their point on click (wireAgNav);
  // side-month chips are inert (nav: true) so a click bubbles up to the month-switch instead.
  const mkChip = (it, { nav }) => {
    const ich = document.createElement('div');
    const itState = (it.due !== null || it.done) ? agendaState(it) : 'none';
    ich.className = 'agc-item ' + itState;
    ich.textContent = urgencyMark(itState) + it.title;
    if (nav) wireAgNav(ich, it, agItemAria(it));
    else { ich.setAttribute('aria-hidden', 'true'); ich.style.pointerEvents = 'none'; }
    return ich;
  };
  // Fill ONE month grid from `anchor`. `side` (prev/next) months are display-only: their
  // cells aren't focusable and a whole-month click switches to that month.
  function paintMonth(gridEl, anchor, side) {
    const monthLabel = calMonthTitle(anchor);   // #527: "July 2026" | "Hammer 1005" (era-display year)
    gridEl.setAttribute('aria-label', (side ? side + ' month, ' : 'Calendar for ') + monthLabel);
    gridEl.innerHTML = '';
    let firstInMonth = null, week = null;
    const cells = agendaMonthCells(visible, anchor);
    // #527: fiction months vary in week count (uneven months + first-day offset), so the row
    // count is per-month, set on THIS grid. Gregorian never sets it (the CSS default 6 holds).
    if (activeCalendar()) gridEl.style.setProperty('--cal-rows', String(Math.ceil(cells.length / agCols)));
    cells.forEach((cell, ci) => {
      if (ci % agCols === 0) { week = document.createElement('div'); week.className = 'agc-week'; week.setAttribute('role', 'row'); gridEl.appendChild(week); }
      const st = agendaDayStats(cell.items);
      const c = document.createElement('div');
      c.className = 'agc-cell' + (cell.inMonth ? '' : ' oom') + (cell.isToday ? ' today' : '') + (cell.items.length ? ' has-items' : '');
      c.setAttribute('role', 'gridcell');
      if (!side) c.setAttribute('tabindex', cell.isToday ? '0' : '-1');
      const summary = (st.todo ? st.todo + ' to do' : '') + (st.todo && st.done ? ', ' : '') + (st.done ? st.done + ' done' : '');
      // #527: calDayLabel speaks the ACTIVE calendar ("Sul, Hammer 12, 1005"). Under Gregorian the
      // label also ends with the year (parity with the Schedule picker's cells), which the 3-month
      // spread genuinely needs at year boundaries.
      const cellLabel = calDayLabel(cell.epochDay)
        + (cell.isToday ? ' (today)' : '') + (summary ? ', ' + summary : '');
      c.setAttribute('aria-label', cellLabel);
      if (cell.inMonth && !firstInMonth) firstInMonth = c;

      const dom = document.createElement('span'); dom.className = 'agc-dom'; dom.textContent = String(cell.dom);
      dom.setAttribute('aria-hidden', 'true');
      c.appendChild(dom);

      // #463: an in-month cell carries a `+` to schedule a point for that day. It opens the
      // capture strip with the due date preloaded (routes through capture, not a direct create —
      // see createDatedPointOnInbox), a real button (not overloading the cell's expand/nav),
      // hover-revealed on desktop + always shown on touch (the .agc-add CSS), keyboard-reachable.
      // Side months are inert (they switch month on click), so no `+` there. mousedown+preventDefault
      // keeps the caret invariant.
      if (cell.inMonth && !side) {
        const add = document.createElement('button');
        add.type = 'button'; add.className = 'agc-add';
        add.textContent = '+';
        add.setAttribute('aria-label', 'Schedule a point for ' + cellLabel.split(',').slice(0, 2).join(','));
        add.title = 'Schedule a point for this day';
        const ep = cell.epochDay;
        add.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); createDatedPointOnInbox(ep); });
        add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); createDatedPointOnInbox(ep); } });
        c.appendChild(add);
        // #1508: and the CELL itself. It is a focusable role=gridcell inside a role=grid, the same
        // widget shape the Schedule dialog's day cells use -- and there Enter acts. Without this,
        // Enter here drops focus to <body> (the #1464 class).
        // It runs the action the cell's own visible `+` performs, so the mouse has it too (hover the
        // day, click `+`) and this is the keyboard's equivalent rather than a key-only power.
        // `e.target === c` only: a chip or the `+` inside the cell owns its own Enter, and this must
        // not fire a second time behind it.
        c.addEventListener('keydown', e => {
          if (e.target !== c || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault(); e.stopPropagation();
          createDatedPointOnInbox(ep);
        });
      }

      // Side months: items still render but are inert, so clicking anywhere on the month
      // (cell or chip) switches to that month rather than zooming an item or expanding a day.
      fillAgendaDay(c, cell.epochDay, cell.items, it => mkChip(it, { nav: !side }), { repaint: paint, expandable: !side });
      week.appendChild(c);
    });
    if (!side && !gridEl.querySelector('.agc-cell.today') && firstInMonth) firstInMonth.setAttribute('tabindex', '0');
    return monthLabel;
  }

  // Centre the current month within the scroller (so the side months peek symmetrically).
  function centreCurrent() {
    // Centre the current month within the scroller so the header's centred nav (which sits
    // on the pane centre) lines up with it. scrollLeft math accumulated a ~gap/2 offset;
    // measuring the two rects directly and correcting is exact.
    const c = curBlk.block;
    const mRect = months.getBoundingClientRect(), cRect = c.getBoundingClientRect();
    const delta = (cRect.left + cRect.right) / 2 - (mRect.left + mRect.right) / 2;
    months.scrollLeft += delta;
  }

  // paint() fills all three month blocks from agendaMonth. Month nav re-paints WITHOUT
  // rebuilding the strip so focus stays on the nav button (like buildDatePicker).
  function paint() {
    const anchor = agendaMonth != null ? agendaMonth : dueDateToday();
    title.textContent = paintMonth(grid, anchor, null);
    paintMonth(prevBlk.grid, addMonths(anchor, -1), 'previous');
    paintMonth(nextBlk.grid, addMonths(anchor, 1), 'next');
    requestAnimationFrame(centreCurrent);   // after layout, so offsets are real
  }

  const curM = () => agendaMonth != null ? agendaMonth : dueDateToday();
  // Switch guard: a side-month click (or nav) is ignored until the previous switch's cells
  // have settled (two frames: paint + fillAgendaDay's overflow-measure rAF), so rapid clicks
  // don't stack half-rendered repaints. `label` announces the arrival for AT.
  let _switching = false;
  function switchTo(nextAnchor) {
    if (_switching) return;
    _switching = true;
    _agExpandedDay = null;
    agendaMonth = nextAnchor;
    paint();
    // wait out the paint + the per-cell overflow-measure rAF before accepting the next switch
    requestAnimationFrame(() => requestAnimationFrame(() => { _switching = false; centreCurrent(); }));
  }
  const navMonth = (delta) => switchTo(addMonths(curM(), delta));
  const jumpYear = (delta) => switchTo(addMonths(curM(), delta * (activeCalendar()?.months.length ?? 12)));   // ‹‹/›› = one year OF THE ACTIVE CALENDAR (#527: 12 months is only a Gregorian year)
  const goToday  = () => switchTo(dueDateToday());
  // clicking a side month switches to it (guarded so it can't race a pending switch)
  prevBlk.block.addEventListener('mousedown', e => { e.preventDefault(); switchTo(addMonths(curM(), -1)); });
  nextBlk.block.addEventListener('mousedown', e => { e.preventDefault(); switchTo(addMonths(curM(), 1)); });
  prevBlk.block.setAttribute('role', 'button'); prevBlk.block.setAttribute('tabindex', '0'); prevBlk.block.setAttribute('aria-label', 'Go to the previous month');
  nextBlk.block.setAttribute('role', 'button'); nextBlk.block.setAttribute('tabindex', '0'); nextBlk.block.setAttribute('aria-label', 'Go to the next month');
  prevBlk.block.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTo(addMonths(curM(), -1)); } });
  nextBlk.block.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTo(addMonths(curM(), 1)); } });
  prev.addEventListener('mousedown', e => { e.preventDefault(); navMonth(-1); });
  next.addEventListener('mousedown', e => { e.preventDefault(); navMonth(1); });
  jumpPrev.addEventListener('mousedown', e => { e.preventDefault(); jumpYear(-1); });
  jumpNext.addEventListener('mousedown', e => { e.preventDefault(); jumpYear(1); });
  todayBtn.addEventListener('mousedown', e => { e.preventDefault(); goToday(); });
  for (const [el, fn] of [[jumpPrev, () => jumpYear(-1)], [prev, () => navMonth(-1)], [next, () => navMonth(1)], [jumpNext, () => jumpYear(1)], [todayBtn, goToday]]) {
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }

  paint();
}

function openAgenda() {
  agendaOpen = true;
  agendaMonth = dueDateToday();   // Calendar view always opens on the current month
  const strip = document.getElementById('agenda-strip');
  const btn = document.getElementById('btn-agenda');
  strip.classList.add('on');
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  renderAgenda();
  // #1464: move focus INTO the strip, the same rule openGraph already follows. The strip's own
  // keydown is what closes it on Escape, and that handler only ever fires when focus is inside --
  // so focus left on the toolbar button would make Escape do nothing here while it closes the
  // graph and the timeline on the first press (P1).
  requestAnimationFrame(() => {
    const first = strip.querySelector('.ag-toggle, [tabindex="0"]');
    if (first && strip.classList.contains('on')) first.focus();
  });
}

function closeAgenda() {
  agendaOpen = false;
  const strip = document.getElementById('agenda-strip');
  const btn = document.getElementById('btn-agenda');
  // #1464: if focus is still inside the strip we are about to hide, hand it back to the button that
  // opened it -- otherwise it lands on <body> and the next Tab restarts from the top of the page.
  if (strip.contains(document.activeElement)) toolbarDoor('btn-agenda').focus();
  strip.classList.remove('on');
  btn.classList.remove('active');
  btn.setAttribute('aria-pressed', 'false');
}

function toggleAgenda() { if (agendaOpen) closeAgenda(); else openAgenda(); }

document.getElementById('btn-agenda').addEventListener('click', toggleAgenda);
document.getElementById('agenda-strip').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeAgenda(); toolbarDoor('btn-agenda').focus(); }
  // keep chip/toggle focus from leaking keys to global shortcuts (Tab still navigates)
  if (e.key !== 'Tab') e.stopPropagation();
});

// ─── link graph (#516: the browsable recognition surface) ─────────────────────
// A full-viewport overlay drawing the document's internal links as a node-link web,
// so a long campaign / large note set is recallable by LOOKING, not only searching.
// SVG (not the app's usual divs) because edges are lines — the one place SVG earns
// its keep over positioned divs; it stays self-contained (no library, CSP-clean).
// The layout is the pure graphModel/graphLayout cores; this function is only paint +
// interaction. Click or Enter/Space a node to zoom the outline to that point.
const SVG_NS = 'http://www.w3.org/2000/svg';
let graphOpen = false, graphReturnFocus = null;
let graphScope = 'doc';   // 4b/#898: 'doc' | 'folder' | 'nearby' — session-only; the panel opens on the document view
let graphShowUnlinked = true;   // session-only; unlinked (textual-match) edges default ON
// Cap on how many unlinked edges the graph draws per open — see the GRAPH_UNLINKED_CAP comment
// at its declaration for the measured cost this bounds. Recomputed fresh on every openGraph() (the
// "only when summoned" contract); toggling graphShowUnlinked mid-open reuses this cached result
// (a cheap re-render), so it must be reset to null on close/reopen, never on a scope toggle.
let _graphUnlinkedCache = null;
// #898: the point the Nearby scope is rooted at, and the adjacency map it walks. The anchor is
// captured on the toolbar button's MOUSEDOWN, not here: by the time openGraph runs the button has
// taken focus and exitEdit has already cleared activeContentId, so reading the caret at open time
// finds nothing. Both are per-open, like _graphUnlinkedCache — the adjacency is O(all links) to
// build, so a scope toggle mid-open must reuse it rather than rebuild.
let graphAnchorId = null;
let _graphNearbyAdj = null;
// Resolve the point a Nearby graph should centre on. captureCurrentPointId is the established
// precedence (live edit → keyboard cursor → selection anchor); focusedId is the sensible last
// resort, since being zoomed into a point is also "where you are".
function graphAnchorNow() {
  const id = captureCurrentPointId() || focusedId || null;
  return id && nodeById(id) ? id : null;
}
let panelReturnCaret = null;   // where the caret stood in the point the graph or the timeline was opened from
function panelGiveFocusBack(el, btn) {
  if (!el || !el.isConnected) { btn.focus(); return; }
  focusReturnTarget(el);
  if (panelReturnCaret != null && el.dataset.editing) try { setCaretByOffset(el, panelReturnCaret); } catch (_) {}
}
function openGraph() {
  const back = document.getElementById('graph-back');
  const panel = document.getElementById('graph-panel');
  graphReturnFocus = document.activeElement; panelReturnCaret = caretOffsetIfEditing(activeContentId);
  graphOpen = true;
  _graphUnlinkedCache = null;
  _graphNearbyAdj = null;
  // The mousedown capture is the reliable one; this is the fallback for the paths that never see a
  // mousedown at all (a keyboard activation of the toolbar button, or a future command-menu door).
  if (!graphAnchorId) graphAnchorId = graphAnchorNow();
  back.classList.add('on');
  const btn = document.getElementById('btn-graph');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderGraph(panel);
  // move focus into the panel so Escape/Tab are trapped here (P3) and a keyboard user
  // starts on a control, not stranded on the now-hidden toolbar button
  requestAnimationFrame(() => panel.querySelector('.graph-close')?.focus());
}
function closeGraph() {
  graphOpen = false;
  graphAnchorId = null;
  document.getElementById('graph-back').classList.remove('on');
  setTimeout(replayTip, 300);
  const btn = document.getElementById('btn-graph');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const rf = graphReturnFocus; graphReturnFocus = null;
  panelGiveFocusBack(rf, btn);
}
function toggleGraph() { if (graphOpen) closeGraph(); else openGraph(); }

function renderGraph(panel) {
  panel.innerHTML = '';
  // 4b: the Folder scope is offered only when the folder actually has 2+ indexed docs —
  // a single-file session gets no toggle (it would be noise).
  const folderable = (workspaceIndex?.nameByDocId?.size || 0) > 1;
  // #898: a scope is offered only when it can actually answer — Folder needs 2+ indexed documents,
  // Nearby needs a point to centre on. A scope that cannot answer falls back to the document view
  // rather than rendering an empty panel.
  const nearbyable = !!(graphAnchorId && nodeById(graphAnchorId));
  if ((graphScope === 'folder' && !folderable) || (graphScope === 'nearby' && !nearbyable)) graphScope = 'doc';
  const folder = graphScope === 'folder';
  const nearby = graphScope === 'nearby';
  // header: title, scope toggle, live count, close
  const head = document.createElement('div'); head.className = 'graph-head';
  const ttl = document.createElement('div'); ttl.className = 'graph-title'; ttl.textContent = 'Link graph';
  head.appendChild(ttl);
  if (folderable || nearbyable) {
    const scope = document.createElement('div'); scope.className = 'graph-scope scroll-strip';
    scope.setAttribute('role', 'group'); scope.setAttribute('aria-label', 'Graph scope');
    const scopes = [['doc', 'This document']];
    if (folderable) scopes.push(['folder', 'Folder']);
    if (nearbyable) scopes.push(['nearby', 'Nearby']);
    for (const [key, lbl] of scopes) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'ag-toggle ag-view' + (graphScope === key ? ' on' : '');
      b.textContent = lbl;
      b.setAttribute('aria-pressed', graphScope === key ? 'true' : 'false');
      b.setAttribute('aria-label',
        key === 'doc' ? 'Show links within this document'
        : key === 'folder' ? 'Show links between the folder’s documents'
        : 'Show what links to the point you are on, within ' + GRAPH_NEARBY_HOPS + ' steps');
      b.addEventListener('click', () => { if (graphScope !== key) { graphScope = key; renderGraph(panel); panel.querySelector('.graph-scope .on')?.focus(); announceOverlayCount(panel); } });
      scope.appendChild(b);
    }
    head.appendChild(scope);
    wireScrollStrip(scope);   // the fade cue + focus-reveal, so a chip scrolled out is still reachable
  }
  // #1110: the resolver a caption-less `[[#id]]` reads through. It calls graphNodeLabel WITHOUT
  // a resolver, so resolution is exactly one level deep and an A<->B link cycle terminates.
  const own = root.docId || '';
  const linkTitleOf = (id, docId) => {
    if (!docId || docId === own) { const tn = nodeById(id); return tn ? graphNodeLabel((tn.text || '').split('\n')[0]) : ''; }
    const t = workspaceIndex?.titles?.get(docId)?.get(id);
    return t === undefined ? '' : graphNodeLabel(String(t).split('\n')[0]);
  };
  // #1140: artifact tokens resolve to the value the pill shows. varMapAt is the POSITIONAL map the
  // render itself uses (#767), so a label agrees with the point beside it; #953 measured warming it
  // across a whole document, which is why it is called per LABELLED node (a few dozen) and never
  // over the tree.
  const artifactsOf = (node) => (text) => flattenArtifacts(text, node, varMapAt(node));
  const titleOf = id => {
    const n = nodeById(id);
    return n ? (graphNodeLabel((n.text || '').split('\n')[0], linkTitleOf, artifactsOf(n)) || '(untitled)') : null;
  };
  // #898: the same lookup over a QUALIFIED id. The open document reads LIVE (nodeById); other
  // documents read the index's title map, which already holds every point — no wsDocRoot walk.
  // null means "no such point anywhere", which is what makes a node broken (the red dot).
  const nearbyTitleOf = q => {
    const [d, n] = unqid(q);
    if (d === own) return titleOf(n);
    const t = workspaceIndex?.titles?.get(d)?.get(n);
    // #1110: a foreign point's own links resolve too, and a bare `[[#id]]` inside one is
    // same-document to THAT document, so the resolver is anchored on its docId, not on ours.
    return t === undefined ? null
      : (graphNodeLabel(String(t).split('\n')[0], (id, dd) => linkTitleOf(id, dd || d)) || '(untitled)');
  };
  const linked = (folder || nearby) ? null : collectLinks();
  let model;
  if (folder) {
    model = docGraphModel(workspaceIndex.outgoing, id => workspaceIndex.nameByDocId.get(id), own);
  } else if (nearby) {
    if (!_graphNearbyAdj) _graphNearbyAdj = nearbyAdjacency({
      links: collectLinks(), wsOutgoing: workspaceIndex?.outgoing || [], ownDocId: own });
    model = nearbyGraphModel(qid(own, graphAnchorId), _graphNearbyAdj, { titleOf: nearbyTitleOf });
  } else {
    model = graphModel(linked, titleOf);
  }
  const realLinkCount = model.edges.length;
  // Same-doc scope only (v1 scope guard — folder-scope unlinked-matching is a deliberately
  // deferred follow-up, see cross-document-direction.md). Cached per-open (not per-render) so
  // toggling graphShowUnlinked is a cheap re-render, not a recompute.
  let unlinkedInfo = null;
  if (!folder && !nearby) {
    if (!_graphUnlinkedCache) _graphUnlinkedCache = graphUnlinkedEdges(root, linked, GRAPH_UNLINKED_CAP);
    unlinkedInfo = _graphUnlinkedCache;
    if (graphShowUnlinked && unlinkedInfo.edges.length) model = mergeUnlinkedEdges(model, unlinkedInfo.edges, titleOf);
  }
  if (!folder && !nearby && unlinkedInfo && unlinkedInfo.total) {
    const ut = document.createElement('button'); ut.type = 'button';
    ut.className = 'ag-toggle ag-view graph-unlinked-toggle' + (graphShowUnlinked ? ' on' : '');
    ut.textContent = 'Unlinked';
    ut.setAttribute('aria-pressed', graphShowUnlinked ? 'true' : 'false');
    ut.setAttribute('aria-label', graphShowUnlinked ? 'Hide unlinked references' : 'Show unlinked references');
    ut.addEventListener('click', () => { graphShowUnlinked = !graphShowUnlinked; renderGraph(panel); panel.querySelector('.graph-unlinked-toggle')?.focus(); announceOverlayCount(panel); });
    head.appendChild(ut);
  }
  const cnt = document.createElement('div'); cnt.className = 'graph-count';
  // #898: Nearby names its bound in the count line rather than hiding it. The hop distance is
  // fixed, so it has to be SAID or the view silently looks like the whole web; and when the cap
  // bites, "N of T" is the same honest form the unlinked cap already uses (P4, no silent
  // truncation). Cross-doc reach is counted too, so a folder user can tell the walk left the file.
  const nearbyDocs = nearby ? new Set(model.nodes.map(n => unqid(n.id)[0])).size : 0;
  // A Nearby model always contains at least the point you are on, so it never reaches the no-nodes
  // branch below — but one ringed dot with nothing around it answers nothing, so it takes the empty
  // state instead. The count line blanks with it, or it would read "1 points, 0 links" UNDER the
  // sentence saying nothing links here, and announceOverlayCount (which prefers .graph-count) would
  // read that instead of the sentence.
  const nearbyAlone = nearby && model.nodes.length === 1 && !model.edges.length;
  cnt.textContent = (!model.nodes.length || nearbyAlone) ? ''
    : folder ? `${model.nodes.length} documents, ${model.edges.length} connections`
    : nearby ? `${model.capped ? `${model.nodes.length} of ${model.total}` : model.nodes.length} point${model.nodes.length === 1 ? '' : 's'}`
      + (nearbyDocs > 1 ? ` across ${nearbyDocs} documents` : '')
      + `, ${model.edges.length} link${model.edges.length === 1 ? '' : 's'}, within ${model.hops} hops`
    : `${model.nodes.length} points, ${realLinkCount} links` + (unlinkedInfo && unlinkedInfo.total
      ? `, ${unlinkedInfo.capped ? `${unlinkedInfo.edges.length} of ${unlinkedInfo.total}` : unlinkedInfo.total} unlinked references`
      : '');
  const close = document.createElement('button'); close.type = 'button'; close.className = 'graph-close close-btn';
  close.setAttribute('aria-label', 'Close link graph'); setIcon(close, { fa: 'fa-solid fa-xmark', fb: '×' });
  close.addEventListener('click', closeGraph);
  head.append(cnt, close);
  panel.appendChild(head);

  const canvas = document.createElement('div'); canvas.className = 'graph-canvas';
  panel.appendChild(canvas);

  if (!model.nodes.length || nearbyAlone) {
    const empty = document.createElement('div'); empty.className = 'graph-empty';
    const et = document.createElement('div'); et.className = 'graph-empty-title';
    et.textContent = nearbyAlone ? 'Nothing links to this point yet'
      : folder ? 'No links between documents yet' : 'No links yet';
    const eh = document.createElement('div'); eh.className = 'graph-empty-hint';
    eh.textContent = nearbyAlone
      ? `Nearby shows the point you are on and everything within ${model.hops} steps of it, across your documents. Type [[ inside another point to link it here, or switch to This document to see the whole web.`
      : folder
      ? 'Link a point in one document to a point in another and the documents appear here as a web. Type [[ inside a point; the picker searches the whole folder.'
      : 'Link points together and they appear here as a web you can browse. Type [[ inside a point to link it to another, then reopen the graph. Points that mention each other by name, even without a link, also show up here as a dashed connection.';
    empty.append(et, eh); canvas.appendChild(empty);
    return;
  }

  // size the layout to the canvas box (measured after it is in the DOM)
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(rect.width, 320), H = Math.max(rect.height, 240);
  const pos = graphLayout(model, { width: W, height: H, margin: 40, iterations: 320 });

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', `Link graph: ${model.nodes.length} points`);

  // edges first (under the nodes). Folder edges carry a weight (cross-doc link count):
  // stroke width scales gently with it, and a hover <title> names the exact count.
  for (const e of model.edges) {
    const pa = pos.get(e.a), pb = pos.get(e.b);
    if (!pa || !pb) continue;
    const ln = document.createElementNS(SVG_NS, 'line');
    ln.setAttribute('x1', pa.x); ln.setAttribute('y1', pa.y);
    ln.setAttribute('x2', pb.x); ln.setAttribute('y2', pb.y);
    const na = model.nodes.find(n => n.id === e.a), nb = model.nodes.find(n => n.id === e.b);
    ln.setAttribute('class', 'graph-edge' + ((na?.broken || nb?.broken) ? ' graph-edge-broken' : '') + (e.kind === 'unlinked' ? ' graph-edge-unlinked' : ''));
    if (folder && e.weight > 1) ln.setAttribute('stroke-width', Math.min(4, 1.2 + Math.log2(e.weight)));
    if (folder) {
      const tip = document.createElementNS(SVG_NS, 'title');
      tip.textContent = `${e.weight} link${e.weight === 1 ? '' : 's'} between ${na?.title || e.a} and ${nb?.title || e.b}`;
      ln.appendChild(tip);
    }
    svg.appendChild(ln);
  }

  // nodes: radius scales gently with degree; label truncated to keep the web legible.
  // Folder mode: a node is a DOCUMENT — activating it opens that document (dirty-guarded
  // switch); the current document wears an accent ring so "you are here" is visible.
  const maxDeg = Math.max(...model.nodes.map(n => n.deg), 1);
  const near = nearestDistances(pos);   // UXP-243: how far each node's tap area may grow
  const labels = [];
  let nodeIdx = 0;   // UXP-240: roving tab stop, seeded over model.nodes = <g> document order
  // #898: a Nearby node is a qualified id, so ONE call routes it — followLinkTarget already handles
  // same-doc zoom, cross-doc switch-then-zoom, and both missing cases with their own P4 messages.
  const go = folder
    ? (id) => { const name = workspaceIndex?.nameByDocId?.get(id); if (!name) return; closeGraph(); switchWorkspaceDoc(name); }
    : nearby
    ? (id) => { const [d, n] = unqid(id); closeGraph(); followLinkTarget(d, n); }
    : (id) => { closeGraph(); zoomInto(id); };
  // The document a Nearby node lives in rides its accessible name and its tooltip, not the visible
  // label: labels are truncated at 28 characters, and in this scope the POINT is the node (in the
  // folder scope a document IS the node, which is why that one shows names on the canvas).
  const nearbyDocOf = (id) => {
    if (!nearby) return '';
    const d = unqid(id)[0];
    if (d === own) return '';
    const nm = workspaceIndex?.nameByDocId?.get(d);
    return nm ? displayName(nm) : '';
  };
  for (const n of model.nodes) {
    const p = pos.get(n.id); if (!p) continue;
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'graph-node' + (n.broken ? ' graph-node-broken' : '') + (n.current ? ' graph-node-current' : ''));
    g.setAttribute('transform', `translate(${p.x},${p.y})`);
    // UXP-240: one tab stop for the whole group; #graph-back's keydown walks DOCUMENT order,
    // which the pass measured as already close to the force-directed layout (mean 86px between
    // consecutive stops, 3 jumps over 200px across 41 nodes), so no spatial search is warranted.
    // Broken nodes stay in the order: whether they should be focusable at all is UXP-242, open.
    g.setAttribute('tabindex', nodeIdx === 0 ? '0' : '-1');
    nodeIdx++;
    g.setAttribute('role', 'button');
    const label = n.title.length > 28 ? n.title.slice(0, 27) + '…' : n.title;
    const docHint = nearbyDocOf(n.id);
    // #1110: the ellipsis is a CANVAS constraint. The tooltip and the accessible name carry the
    // whole title, so a screen reader is not read a truncation of a truncation.
    if (docHint) { const tt = document.createElementNS(SVG_NS, 'title'); tt.textContent = n.title + ' · ' + docHint; g.appendChild(tt); }
    else if (n.title !== label) { const tt = document.createElementNS(SVG_NS, 'title'); tt.textContent = n.title; g.appendChild(tt); }
    g.setAttribute('aria-label',
      (n.broken ? (folder ? 'Missing document' : 'Broken link target') : n.title)
      + (docHint ? ' in ' + docHint : '')
      + (n.current ? (nearby ? ' (the point you are on)' : ' (current document)') : '')
      + `, ${n.deg} link${n.deg === 1 ? '' : 's'}.`
      + (n.unlinkedDeg ? ` ${n.unlinkedDeg} unlinked reference${n.unlinkedDeg === 1 ? '' : 's'}.` : '')
      // UXP-242: a broken node DOES something, so its name says what.
      + (n.broken ? ' Activate to see what links here.' : folder ? ' Activate to open the document.'
         : docHint ? ' Activate to open it in that document.' : ' Activate to open.'));
    const r = 4 + Math.round((n.deg / maxDeg) * 7);
    // UXP-243: an invisible tap target, FIRST so the visible dot keeps its own hover/focus paint.
    // The label is not part of the target (`.graph-node text{pointer-events:none}`),
    // so the circle is the whole of it: 8-22px, under the 24px floor. Sized to the real gap, so a
    // crowded pair cannot end up with one dot swallowing its neighbour's tap.
    const hit = document.createElementNS(SVG_NS, 'circle');
    hit.setAttribute('class', 'graph-hit');
    hit.setAttribute('r', tapRadius(r, near.get(n.id) ?? Infinity));
    g.appendChild(hit);
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('r', r);
    g.appendChild(c);
    const t = document.createElementNS(SVG_NS, 'text');
    t.textContent = label;
    g.appendChild(t);
    labels.push({ id: n.id, x: p.x, y: p.y, r, t });
    // mousedown+preventDefault keeps the caret invariant; the click twin fires navigation
    g.addEventListener('mousedown', ev => ev.preventDefault());
    if (!n.broken) {
      g.addEventListener('click', () => go(n.id));
      g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(n.id); } });
    } else {
      // UXP-242: a broken node is exactly the thing you opened the graph to investigate, so it
      // names the missing target and where it is linked from instead of being an inert button.
      // Computed on activation, not per render: broken nodes are rare and this keeps the render
      // path unchanged. flashHint is the one feedback channel and also reaches #a11y-live (P3/P4).
      g.style.cursor = 'default';
      const say = () => {
        let label = '', sources = [];
        if (folder) {
          // folder scope: the missing thing is a DOCUMENT, and its neighbours in the model are the
          // documents that link to it. It has no author-written caption, so there is no label.
          sources = model.edges
            .filter(e => e.a === n.id || e.b === n.id)
            .map(e => workspaceIndex?.nameByDocId?.get(e.a === n.id ? e.b : e.a))
            .filter(Boolean)
            .map(displayName);
        } else {
          const rows = collectBrokenLinks(linked, titleOf, null, root.docId).filter(r => r.target === n.id);
          label = rows.find(r => r.label)?.label || '';
          sources = rows.map(r => r.srcTitle);
        }
        flashHint(brokenNodeMessage(label, sources, folder ? 'document' : 'target'));
      };
      g.addEventListener('click', say);
      g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); say(); } });
    }
    svg.appendChild(g);
  }
  canvas.appendChild(svg);
  // Labels are placed once the text is in the page and can be measured.
  const lines = model.edges.map(e => ({ a: pos.get(e.a), b: pos.get(e.b) })).filter(e => e.a && e.b)
    .map(({ a, b }) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
  const slots = placeGraphLabels(labels.map(l => ({ ...l, w: l.t.getComputedTextLength() })), lines, W, H);
  for (const l of labels) {
    const s = slots.get(l.id);
    if (!s) l.t.setAttribute('class', 'graph-label-crowded');
    const at = s || (l.x > W / 2 ? { anchor: 'end', x: -l.r - 6, y: 0 } : { anchor: 'start', x: l.r + 6, y: 0 });
    l.t.setAttribute('text-anchor', at.anchor); l.t.setAttribute('x', at.x); l.t.setAttribute('y', at.y);
  }
}

// #898: snapshot the point the caret is in BEFORE this mousedown moves focus and ends the edit.
// Added alongside the click handler, never in place of it (P3-3, the caret invariant) — and it
// deliberately does NOT preventDefault, because the button still needs its normal focus behaviour.
document.getElementById('btn-graph').addEventListener('mousedown', () => { if (!graphOpen) graphAnchorId = graphAnchorNow(); });
document.getElementById('btn-graph').addEventListener('click', toggleGraph);
document.getElementById('graph-back').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeGraph(); return; }
  // trap Tab within the panel (a modal), like the io-card dialogs
  if (e.key !== 'Tab') return;
  const panel = document.getElementById('graph-panel');
  // UXP-240: `:not([tabindex="-1"])` is load-bearing, not tidiness. A roved-out item is skipped by
  // native Tab, so counting it here would make `last` an element Tab can never reach — the wrap
  // would never fire and Tab would escape the modal. Bites the timeline (its rows are <button>s)
  // and is carried here too so the two traps stay identical.
  const focusable = [...panel.querySelectorAll('[tabindex="0"],button:not(:disabled):not([tabindex="-1"])')];
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
// UXP-240: arrow navigation WITHIN the node group (one tab stop for the whole web). Document order,
// per the owner decision: the pass measured it as already tracking the layout closely. All four
// arrows walk that one order — a graph LOOKS two-dimensional, so leaving Up/Down dead would be a
// silent no-op on the keys a user reaches for first. PageUp/PageDown are deliberately NOT claimed
// (the graph has no groups), so they keep scrolling the panel.
document.getElementById('graph-back').addEventListener('keydown', e => {
  if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
  const panel = document.getElementById('graph-panel');
  const nodes = [...panel.querySelectorAll('.graph-node')];   // read live: a re-render replaces them
  const from = e.target.closest?.('.graph-node') || (nodes.includes(e.target) ? e.target : null);
  const i = from ? nodes.indexOf(from) : -1;
  if (i < 0) return;
  e.preventDefault();
  const to = roveIndex(e.key, i, nodes.length);
  if (to != null) roveTo(from, nodes[to]);
});
// click the scrim (outside the panel) closes, matching the dialog dismissal idiom
document.getElementById('graph-back').addEventListener('mousedown', e => {
  if (e.target.id === 'graph-back') closeGraph();
});

// ─── timeline (#516: recognition-by-time) ─────────────────────────────────────
// The graph's chronological twin: a full-viewport overlay listing every dated point
// down a spine, grouped by month under the ACTIVE calendar, so a campaign or notebook
// is browsable as history ("that was around when the war started") instead of only by
// an exact date search. Distinct from the agenda Gantt, which schedules the near term;
// this spans the whole archive. The grouping/order is the pure timelineModel core.
let timelineOpen = false, timelineReturnFocus = null;
function openTimeline() {
  const panel = document.getElementById('timeline-panel');
  timelineReturnFocus = document.activeElement; panelReturnCaret = caretOffsetIfEditing(activeContentId);
  timelineOpen = true;
  document.getElementById('timeline-back').classList.add('on');
  const btn = document.getElementById('btn-timeline');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderTimeline(panel);
  requestAnimationFrame(() => panel.querySelector('.graph-close')?.focus());
}
function closeTimeline() {
  timelineOpen = false;
  document.getElementById('timeline-back').classList.remove('on');
  setTimeout(replayTip, 300);
  const btn = document.getElementById('btn-timeline');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const rf = timelineReturnFocus; timelineReturnFocus = null;
  panelGiveFocusBack(rf, btn);
}
function toggleTimeline() { if (timelineOpen) closeTimeline(); else openTimeline(); }

// #647: which of the three date-sources the timeline shows (session-only, like agendaMonth). All on
// by default — the timeline chronicles everything dated; toggles carve out a personal or world review.
const timelineSources = { task: true, journal: true, lore: true, chronicle: true };
const TL_SRC_LABELS = { task: 'Tasks', journal: 'Journal', lore: 'Lore', chronicle: 'Chronicle' };
function renderTimeline(panel) {
  panel.innerHTML = '';
  const items = collectTimelineItems(root, timelineSources);
  // month grouping, #653 coexistence-aware: each row resolves under ITS OWN calendar (a game-log
  // point uses the in-world calendar, journal/lore/tasks the document default). calComponents gives
  // the (era-adjusted) year + month for a stable key, calMonthTitle the header. The group key is
  // PREFIXED with the calendar id so two calendars' months never merge onto one axis; the sort key
  // interleaves them by epoch-day of the month via a shared origin so a mixed timeline still reads
  // chronologically.
  const monthOf = (ep, it) => {
    const n = it && it.id && nodeById(it.id);
    const cal = n ? calendarForNode(n) : activeCalendar();
    const c = calComponents(ep, cal);
    const cid = cal ? (cal.id || 'custom') : 'greg';
    // sort by the month's FIRST epoch-day (calComponents → back to an epoch anchor) so cross-calendar
    // months interleave in real time order, not by each calendar's own year*100+month numbering.
    return { key: cid + '|' + c.year + ':' + c.month, label: calMonthTitle(ep, cal), sort: ep - (calComponents(ep, cal).day - 1) };
  };
  const groups = timelineModel(items, monthOf);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  const head = document.createElement('div'); head.className = 'graph-head';
  const ttl = document.createElement('div'); ttl.className = 'graph-title'; ttl.textContent = 'Timeline';
  const cnt = document.createElement('div'); cnt.className = 'graph-count';
  cnt.textContent = total ? `${total} dated point${total === 1 ? '' : 's'}` : '';
  const close = document.createElement('button'); close.type = 'button'; close.className = 'graph-close close-btn';
  close.setAttribute('aria-label', 'Close timeline'); setIcon(close, { fa: 'fa-solid fa-xmark', fb: '×' });
  close.addEventListener('click', closeTimeline);
  head.append(ttl, cnt, close);
  panel.appendChild(head);

  // #647/#652: source toggles — show/hide tasks, journal, lore, and (when an in-world log is bound)
  // the chronicle. A personal review is journal + tasks with lore off; a world review is lore +
  // chronicle with tasks off. Same view, different chips. The Chronicle chip only appears when a game
  // log is bound (no dead toggle otherwise).
  const bar = document.createElement('div'); bar.className = 'tl-toggles'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Timeline sources');
  const srcKeys = ['task', 'journal', 'lore'];
  if (root.gamelog?.targetId) srcKeys.push('chronicle');
  for (const key of srcKeys) {
    const chip = document.createElement('button'); chip.type = 'button';
    chip.className = 'tl-toggle tl-src-' + key + (timelineSources[key] ? ' on' : '');
    chip.textContent = TL_SRC_LABELS[key];
    chip.setAttribute('aria-pressed', String(timelineSources[key]));
    // UXP-239: renderTimeline opens with `panel.innerHTML = ''`, so the re-render DESTROYS the chip
    // that was just pressed and focus falls to <body> — which puts it outside #timeline-back, where
    // both the Tab trap and Escape are bound, so Escape silently stops working until the user
    // presses Tab. Refocus the equivalent chip, exactly as the graph's own two toggles do below.
    // The selector must be `.tl-toggle.tl-src-KEY`, not the bare `.tl-src-KEY`: rows reuse that
    // class ('tl-item tl-src-' + it.source), and the bare form only works today because the chip
    // bar is appended before the body.
    chip.addEventListener('click', () => {
      timelineSources[key] = !timelineSources[key];
      renderTimeline(panel);
      panel.querySelector('.tl-toggle.tl-src-' + key)?.focus();
      announceOverlayCount(panel);
    });
    bar.appendChild(chip);
  }
  panel.appendChild(bar);

  if (!total) {
    const empty = document.createElement('div'); empty.className = 'graph-empty';
    const et = document.createElement('div'); et.className = 'graph-empty-title'; et.textContent = 'No dated points here yet';
    const eh = document.createElement('div'); eh.className = 'graph-empty-hint';
    eh.textContent = 'Scheduled points (a start or due date), your daily journal, and lore events (a point with a when or date property) all line up here in time order. Type /due to schedule, write a journal entry, or add a when property, then reopen the timeline. Check the source toggles above are on.';
    empty.append(et, eh); panel.appendChild(empty);
    return;
  }

  const body = document.createElement('div'); body.className = 'tl-body';
  const go = (id) => { closeTimeline(); zoomInto(id); };
  // UXP-240: ROVING TABINDEX. Rows are real <button>s, so without this each one would be a tab stop.
  // Exactly one row is (`tabindex="-1"` keeps the rest programmatically focusable); the #timeline-back
  // keydown handler moves within the group. Same pattern as the search legend and the calendar grid.
  let rowIdx = 0;
  for (const g of groups) {
    const grp = document.createElement('div'); grp.className = 'tl-group';
    const mh = document.createElement('div'); mh.className = 'tl-month'; mh.textContent = g.label;
    grp.appendChild(mh);
    for (const it of g.items) {
      const row = document.createElement('button'); row.type = 'button';
      let cls = 'tl-item tl-src-' + it.source;
      if (it.source === 'task') {
        // a due-only urgency tint (start-only points read as neutral "▸ begins" markers)
        const urg = it.due != null ? (it.state === 'overdue' ? ' tl-overdue' : it.state === 'today' ? ' tl-today' : '') : ' tl-start';
        cls += (it.done ? ' tl-done' : '') + urg;
      }
      // journal + lore are neutral history rows: no urgency, no done state, just when it happened.
      row.className = cls;
      // #653: date label under the row's own calendar (in-world for a game-log point, default else).
      const rowNode = it.id && nodeById(it.id);
      const rowCal = rowNode ? calendarForNode(rowNode) : activeCalendar();
      const dt = document.createElement('span'); dt.className = 'tl-date'; dt.textContent = calDayShort(it.epochDay, rowCal);
      const ti = document.createElement('span'); ti.className = 'tl-title'; ti.textContent = it.title;
      row.append(dt, ti);
      if (it.source !== 'task') { const sr = document.createElement('span'); sr.className = 'tl-src-tag'; sr.textContent = it.source; row.appendChild(sr); }
      const srcNote = it.source === 'task' ? (it.done ? ', done' : '') : `, ${it.source}`;
      row.setAttribute('aria-label', `${calDayLabel(it.epochDay, rowCal)}: ${it.title}${srcNote}. Activate to open.`);
      row.setAttribute('tabindex', rowIdx === 0 ? '0' : '-1');   // UXP-240: one stop for the group
      rowIdx++;
      row.addEventListener('mousedown', ev => ev.preventDefault());   // caret invariant
      row.addEventListener('click', () => go(it.id));
      grp.appendChild(row);
    }
    body.appendChild(grp);
  }
  panel.appendChild(body);
  // land the scroll near TODAY so a long history opens at "now", not year one
  requestAnimationFrame(() => {
    const todayGroup = groups.findIndex(g => g.items.some(it => it.epochDay >= dueDateToday()));
    if (todayGroup > 0) body.querySelectorAll('.tl-month')[todayGroup]?.scrollIntoView({ block: 'start' });
  });
}

document.getElementById('btn-timeline').addEventListener('click', toggleTimeline);
document.getElementById('timeline-back').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeTimeline(); return; }
  if (e.key !== 'Tab') return;
  const panel = document.getElementById('timeline-panel');
  // UXP-240: the `:not([tabindex="-1"])` clause is what keeps this trap correct once the rows rove.
  // Rows are real <button>s, so `button:not(:disabled)` would keep matching them at tabindex -1
  // while native Tab skips them — `last` would be unreachable, the wrap would never fire, and Tab
  // would walk straight out of the modal.
  const focusable = [...panel.querySelectorAll('[tabindex="0"],button:not(:disabled):not([tabindex="-1"])')];
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
// UXP-240: arrow navigation WITHIN the row group. Up/Down walk rows because the timeline is a
// VERTICAL list — the search legend uses Left/Right for the same step because its chips run
// horizontally in ragged rows. The invariant across both is that the arrows follow the visual
// layout and the secondary key jumps a group, not that a given arrow always means one thing.
//
// PageUp/PageDown jump to the adjacent MONTH's first row. That is not a new binding: ux-discipline
// §3 already reserves PageUp/PageDown for month paging in the agenda calendar grid and the Schedule
// date picker, and the timeline is grouped by month. Left/Right stay unbound (no horizontal axis).
document.getElementById('timeline-back').addEventListener('keydown', e => {
  if (!['ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key)) return;
  const panel = document.getElementById('timeline-panel');
  const rows = [...panel.querySelectorAll('.tl-item')];       // read live (a toggle re-renders them)
  const from = e.target.closest?.('.tl-item');
  const i = from ? rows.indexOf(from) : -1;
  if (i < 0) return;
  e.preventDefault();
  // group starts = the index of each month's first row, derived from the rendered DOM rather than
  // re-deriving the grouping, so the jump can never disagree with the headers on screen.
  const starts = [];
  let seen = 0;
  for (const grp of panel.querySelectorAll('.tl-group')) {
    starts.push(seen);
    seen += grp.querySelectorAll('.tl-item').length;
  }
  const to = roveIndex(e.key, i, rows.length, starts);
  if (to != null) roveTo(from, rows[to]);
});
document.getElementById('timeline-back').addEventListener('mousedown', e => {
  if (e.target.id === 'timeline-back') closeTimeline();
});
