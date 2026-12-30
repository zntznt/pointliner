
// (_showingExamples / _adoptingExamples are declared above the boot restore — see the
// hoist note beside restoreAutosave, #854.)
function startBlankOutline() {
  _blankInviteDismissed = true;   // Both explicit choices waive the invite; closing Welcome does not.
  _showingExamples = false;
  hideExamplesBanner();
  adoptDoc(mkRoot());
  flashHint('New blank document');   // UXP-185: document, not the banned document-sense "outline"
}
// Load the Welcome tour AS the whole document: one explicit pick in the Welcome chooser ("Poke a
// live example"), plus the safety fallback below. Pristine and non-persisting
// (_showingExamples), with the Start-blank banner beside it. Returns false if the embedded OPML
// will not parse, so a caller can fall back rather than land the user on nothing.
function showExamplesDoc() {
  try {
    const parsed = fromOpml(FIRST_RUN_EXAMPLES);
    if (!parsed) return false;
    _adoptingExamples = true;
    _showingExamples = true;                      // set BEFORE adoptDoc so its scheduleAutosave is suppressed
    adoptDoc(parsed, { fileName: 'unsaved' });   // promotes the {…} to live pills; markClean inside
    _adoptingExamples = false;
    showExamplesBanner();                        // UXP-126: the Start-blank door beside the examples
    return true;
  } catch (_) { _adoptingExamples = false; _showingExamples = false; return false; }
}
function maybeShowFirstRun() {
  // Fresh boot = nothing restored synchronously (no autosave) and not a snapshot. A STORED
  // workspace/single-file is reopened async by the reopen IIFEs below; if one exists it will
  // adoptDoc a real doc, clear _showingExamples and close the chooser, so the welcome shows only
  // until (and unless) a stored doc rehydrates. Do NOT gate on `hasWorkspace` — that is the FSA
  // *capability*, not a connected folder, and would suppress the welcome on every Chromium browser.
  if (_restoredFromAutosave || loadedFromEmbed) return;   // returning user / snapshot
  // A brand-new user opens on a blank document with the Welcome chooser over it, so the first act is
  // picking a domain you recognize rather than reading a forced demo. (#1192/#1193)
  //
  // _showingExamples stays TRUE over that blank document, and it is load-bearing three ways: it is
  // the "pristine, do not persist" gate (scheduleAutosave bails), it suppresses the boot rAF's
  // focus-the-first-point so the caret cannot sit in the document behind the modal, and it keeps
  // the blank-canvas invite off the surface the chooser already owns. EVERY exit from the chooser
  // clears it (dismissWelcome, startBlankOutline, adoptDoc, and the starter picks), so the moment
  // the user acts, the resulting document is theirs and autosaves.
  // The chooser opens FIRST, before the blank document is adopted, and that order is load-bearing:
  // mkRoot carries docId null, so adoptDoc mints one and calls scheduleAutosave, and _welcomeOpen
  // has to already be up for that gate to catch it.
  //
  // _welcomeOpen (set by openStarterGallery, cleared by closeIo on every exit) is what holds BOTH
  // halves of "pristine": scheduleAutosave bails while it is up, so a first run nobody touched never
  // becomes a saved document, and the boot rAF skips focusing the point BEHIND the modal.
  //
  // It deliberately does NOT reuse _showingExamples. That flag means "the tour document is on
  // screen", and markDirty clears it on ANY mutation by design, including the internal ones that
  // building a blank document performs (render mints the first empty point through createChildModel,
  // and the following render blurs it through commitActiveEdit). It would be false by the end of
  // boot, the caret would land behind the modal, and Escape (whose listener lives on the overlay)
  // would do nothing.
  try {
    openStarterGallery({ welcome: true });
    adoptDoc(mkRoot(), { fileName: 'unsaved', keepWelcome: true });
  } catch (_) {
    // Never strand a first-run user on a blank screen with no door: fall back to the pre-chooser
    // path (the tour as the document, with its Start-blank banner).
    closeIo();
    showExamplesDoc();
  }
}

// Append OPML subtree(s) additively: a non-destructive append-and-zoom that never
// adoptDoc's (that would replace the whole document). It appends the subtree(s) (#565/#518)
// so the user can explore the live pills, then delete them when done. Undo-able, and it zooms to the
// FIRST inserted tree so it's obvious where it landed. Returns false if the OPML won't parse or
// carries no points. `opts.all` appends EVERY top-level point (the "Import points" door, where a
// shared file has many); the starter gallery passes {all:false} to take just the one `# heading`
// root. `opts.announce` surfaces a malformed/empty message — ON for user input (Import), OFF for the
// trusted embedded starters (a bad embedded starter must no-op silently, never toast).
function appendOpmlSubtrees(opml, label, opts = {}) {
  let tops, srcFootnotes = [];
  if (opts.trees) {
    // Pre-parsed point trees (a Markdown import), skipping the OPML round-trip so legacy
    // per-node footnotes survive to be lifted below (toOpml does not emit them). (#1265)
    tops = opts.trees;
  } else {
    let parsed;
    try { parsed = fromOpml(opml); }
    catch (_) { if (opts.announce) flashError('That does not look like a Pointliner .opml file.'); return false; }
    tops = (parsed && parsed.children) || [];
    srcFootnotes = (parsed && parsed.footnotes) || [];   // #1787: the file's head store
  }
  const pick = opts.all ? tops : tops.slice(0, 1);
  if (!pick.length) { if (opts.announce) flashHint('No points found to import.'); return false; }
  if (activeContentId != null) {   // blur a mid-edit point first (a render-time blur must not clobber it)
    const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
    if (el) el.blur();
  }
  // (#1265) A vault import already carries fresh mkNode ids and cross-section [[#id]] links wired
  // to them; cloning would re-id each top-level section separately and orphan the links BETWEEN them,
  // so noClone appends the trees as-is (ids are unique, no collision to fix).
  const clones = opts.noClone ? pick : pick.map(deepCloneNodeNewIds);
  pushUndo();   // exactly once: one undo reverts the whole import together
  // #1875: a blank document's empty point holds nothing, so the appended tree replaces it instead of
  // sitting under a stray empty bullet. docIsBlank, so any typed text or doc config keeps it.
  if (docIsBlank(root)) root.children = [];
  for (const cl of clones) root.children.push(cl);
  // The OPML source carries typed {…} shorthand ({roll:}, {2d6}, {level := 3}); fromOpml does
  // NOT promote it (only adoptDoc's load path does, via promoteLoadedShorthand). Promote each
  // inserted subtree here or its pills render as raw source. Run AFTER every append so a name
  // declared in one imported subtree resolves for a reference in another, and so doc-wide names
  // resolve against the full tree. Idempotent: a live pill is already a brace-free [[type:key]]
  // token, so re-walking already-promoted content is a no-op.
  for (const cl of clones) promoteLoadedShorthand(cl);
  // Phase A: an inserted subtree's legacy per-node footnotes merge into the LIVE doc store, and its
  // [^key] markers remap to fresh store ids — so a starter/import's footnotes join this document's
  // footnote set (and never collide with an existing [^1]).
  if (!Array.isArray(root.footnotes)) root.footnotes = [];
  for (const cl of clones) migrateFootnotesToStore(cl, root.footnotes);
  carryFootnotes(clones, srcFootnotes, root.footnotes, fnId);   // #1787
  buildIndex(root, null);
  markDirty();
  render();
  // #1875: a starter lands on its rendered title (row cursor), not its raw `# ` source in edit mode
  if (opts.all) focusNode(clones[0].id); else moveRowCursor(clones[0].id);
  const total = clones.reduce((n, cl) => n + countPoints(cl), 0);
  const successMessage = opts.successMessage || (opts.all
    ? `Imported ${ptsLabel(total)} from "${label}". Undo removes it in one step.`
    : starterReadySay(label, total));
  if (opts.successError) flashError(successMessage);
  else flashHint(successMessage);
  return true;
}
// #1875: the toast after a starter pick. The user chose it as their starting point, so it is not
// framed as a demo to delete. Pure.
function starterReadySay(label, total) {
  return `"${label}" is ready (${ptsLabel(total)}). Every pill in it is live: click one to see it work.`;
}
// The starter gallery's additive insert (#565): one `# heading` root subtree, and no toast on a
// malformed embedded starter (announce off). Delegates so there is ONE promote/undo/focus path.
function insertStarterSubtree(opml, label) {
  return appendOpmlSubtrees(opml, label, { all: false });
}

// The "Import points" door (#518). Bring the points from another Pointliner .opml file (or pasted
// .opml text) INTO the current document, appended and live, without replacing anything (File → Open
// REPLACES the document; this ADDS to it). Built on appendOpmlSubtrees (the additive insert the
// starter gallery uses), so imported {…} pills promote to live exactly like a loaded document.
// Data-only and inside the plugin gate: fromOpml never runs code, and only the body points
// (parsed.children) are read — the imported file's own packs/calendar/templates in its head are
// ignored, so an import can never inject a data pack. One plain file input serves both the
// File-System-Access and the download tiers (import keeps no file handle), like importDataPacks.
const IMPORT_ICON = { fa: 'fa-solid fa-file-import', fb: '📥' };
function openImportDialog() {
  const _shell = openDialogShell({
    icon: IMPORT_ICON, title: 'Import points', guideId: 'import',
    ariaLabel: 'Import points from a file or pasted text',
  });
  const intro = document.createElement('p');
  intro.className = 'io-lede';
  intro.textContent = 'Bring points into this document from a Pointliner .opml file, a Markdown (.md) file, a spreadsheet (paste from Excel or Sheets, or a .csv), or a BibTeX (.bib) bibliography. A spreadsheet comes in as a section of rows with each number column ready to total. A .bib comes in as a section of references, each citation kept as a footnote. Pick several Markdown files at once and each becomes a section, with the links between them wired up live. They are added below what you have now, live and editable, and you can undo in one step. Nothing here is replaced.';
  ioCard.appendChild(intro);

  // Both paths route here. Clear the pristine first-run gate exactly as a starter pick does (#1192),
  // or an import over the untouched welcome document would never autosave. announce:true surfaces a
  // malformed/empty file (this is user input, unlike the trusted embedded starters).
  // The FORMAT is sniffed, not asked. OPML (our own file) imports as
  // OPML; anything else is parsed as Markdown (markdownToPoints -> a temp root -> toOpml -> the same
  // appendOpmlSubtrees, so promote/undo/guard/footnote-lift are all reused). A vendor-neutral format,
  // never a per-product importer. (#1265)
  const doImport = (text, label) => {
    if (typeof _showingExamples !== 'undefined' && _showingExamples) { _showingExamples = false; hideExamplesBanner(); }
    let ok, skippedNote = '', tblDelim;
    if (/^\s*(<\?xml|<opml\b)/i.test(text)) {
      ok = appendOpmlSubtrees(text, label, { all: true, announce: true });
    } else if (sniffBibtex(text)) {
      // A .bib database: each entry becomes a point whose [^key] footnote holds the citation. (#1265)
      // Sniffed BEFORE the table on purpose: one field per line is rectangular under a comma split, so
      // sniffDelimited would claim a .bib and land every citation as a spreadsheet row.
      const { points, skipped } = bibToPoints(text);
      if (!points.length) { flashError('Nothing to import: no references found in that BibTeX file.'); return false; }
      if (skipped.length) skippedNote = ` (${skipped.join(', ')} simplified)`;
      ok = appendOpmlSubtrees(null, label, {
        all: true, announce: true, trees: points,
        successMessage: `Imported ${points[0].children.length} reference${points[0].children.length === 1 ? '' : 's'}${skippedNote}. Each citation is a footnote: open File then Footnotes to see them all. Undo removes it in one step.`,
      });
    } else if ((tblDelim = sniffDelimited(text))) {
      // A pasted/opened spreadsheet (#1296): rows become points with number columns as properties,
      // under one heading so the + Total door can total a column. Rides the same append path.
      const { points } = tableToPoints(text, tblDelim);
      if (!points.length) { flashError('Nothing to import: no rows found in that table.'); return false; }
      ok = appendOpmlSubtrees(null, label, {
        all: true, announce: true, trees: points,
        successMessage: 'Imported the table. Open the section and click + Total to sum a number column. Undo removes it in one step.',
      });
    } else {
      const { points, skipped } = markdownToPoints(text);
      if (!points.length) { flashError('Nothing to import: no points found in that Markdown.'); return false; }
      if (skipped.length) skippedNote = ` (${skipped.join(', ')} simplified)`;
      // pass the trees straight through so their footnotes survive to the doc store (see appendOpmlSubtrees)
      ok = appendOpmlSubtrees(null, label, {
        all: true, announce: true, trees: points,
        successMessage: `Imported from Markdown${skippedNote}. Undo removes it in one step.`,
      });
    }
    if (ok) closeIo();
    return ok;
  };

  // Import several Markdown files at once as ONE linked document (#1265). Each file becomes a top-
  // level section and [[wikilinks]] between them come in live (a note vault keeps its cross-references).
  const doVaultImport = (files, failures = []) => {
    const md = files.filter(f => /\.(md|markdown)$/i.test(f.name));
    if (!md.length) { flashError('Select Markdown (.md) files to import as a linked set.'); return false; }
    if (typeof _showingExamples !== 'undefined' && _showingExamples) { _showingExamples = false; hideExamplesBanner(); }
    const { points, skipped } = markdownVaultToPoints(md);
    const failureNote = failures.length ? ` Could not read: ${failures.map(f => f.name).join(', ')}.` : '';
    if (!points.length) { flashError(`Nothing to import: those files have no points.${failureNote}`); return false; }
    const what = `${md.length} Markdown file${md.length === 1 ? '' : 's'}`;
    const ok = appendOpmlSubtrees(null, what, {
      all: true, announce: true, trees: points, noClone: true,
      successMessage: `Imported ${what} with their links resolved${skipped.length ? ` (${skipped.join(', ')} simplified)` : ''}. Undo removes it in one step.${failureNote}`,
      successError: failures.length > 0,
    });
    if (ok) closeIo();
    return ok;
  };

  // ── from a file ──
  const fileField = document.createElement('div'); fileField.className = 'io-field';
  const fileBtn = document.createElement('button'); fileBtn.type = 'button'; fileBtn.className = 'io-btn';
  fileBtn.dataset.first = '1';
  const fbIc = document.createElement('span'); fbIc.setAttribute('aria-hidden', 'true'); setIcon(fbIc, { fa: 'fa-solid fa-folder-open', fb: '↑' });
  const fbLbl = document.createElement('span'); fbLbl.textContent = 'Choose a file';
  fileBtn.append(fbIc, fbLbl);
  fileBtn.setAttribute('aria-label', 'Choose an .opml, Markdown, .csv, or BibTeX .bib file to import points from; pick several Markdown files to bring them in as linked sections');
  fileBtn.addEventListener('click', () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
    inp.accept = '.opml,text/x-opml,application/xml,text/xml,.md,.markdown,text/markdown,.csv,.tsv,text/csv,text/tab-separated-values,.bib,.bibtex,text/x-bibtex,application/x-bibtex';
    inp.addEventListener('change', () => {
      const files = [...(inp.files || [])]; if (!files.length) return;
      // several files -> a linked vault (each a section, wikilinks resolved); one file -> the sniffed path
      if (files.length > 1) {
        const read = (file) => new Promise(resolve => {
          const r = new FileReader();
          r.onload = () => resolve({ ok: true, name: file.name, text: String(r.result || '') });
          r.onerror = () => resolve({ ok: false, name: file.name });
          r.readAsText(file);
        });
        Promise.all(files.map(read)).then(results => {
          const failures = results.filter(r => !r.ok);
          const readable = results.filter(r => r.ok).map(({ name, text }) => ({ name, text }));
          if (failures.length && !readable.length) {
            flashError(`Could not read any selected Markdown files: ${failures.map(f => f.name).join(', ')}.`);
            return;
          }
          doVaultImport(readable, failures);
        });
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => flashError(`Could not read "${files[0].name}". Try choosing the file again.`);
      reader.onload = () => doImport(String(reader.result || ''), files[0].name);
      reader.readAsText(files[0]);
    });
    inp.click();
  });
  fileField.appendChild(fileBtn);
  ioCard.appendChild(fileField);

  // ── or paste ──
  const pasteField = document.createElement('div'); pasteField.className = 'io-field'; pasteField.style.marginTop = '10px';
  const pasteLbl = document.createElement('label'); pasteLbl.textContent = 'Or paste an .opml file, Markdown, spreadsheet rows, or BibTeX entries';
  const ta = document.createElement('textarea'); ta.className = 'io-mono'; ta.rows = 5;
  ta.placeholder = '<opml>…</opml>   #·Markdown   Item⇥Cost  (paste from a sheet)   or   @article{…}'; ta.spellcheck = false; ta.autocomplete = 'off';
  const _tid = 'io-import-paste'; ta.id = _tid; pasteLbl.setAttribute('for', _tid);
  pasteField.append(pasteLbl, ta);
  ioCard.appendChild(pasteField);

  _shell.mountFooter([
    { key: 'close', role: 'dismiss', label: 'Close' },
    { key: 'add', role: 'commit', label: 'Add pasted points', onClick: () => {
        const txt = ta.value.trim();
        if (!txt) { ta.focus(); flashHint('Paste an .opml file first, or choose a file above.'); return; }
        doImport(txt, 'pasted points');
      } },
  ]);
  requestAnimationFrame(() => fileBtn.focus());
}

// The "Start from an example" gallery (#565). A picker over the embedded STARTERS (each inserts
// its subtree additively via insertStarterSubtree) plus a link to the full worked-examples set
// online. Reuses the openTemplatePicker component shape (io-card head + pick rows + footer) so it
// looks and keyboard-behaves like every other picker. The link is the sanctioned egress that
// already exists as the File menu's "Full guide online" row.

// The six starters the Welcome chooser leads with. Everyday domains a stranger
// recognizes on sight (IA-3: speak in problems, not in features). The LEAD row is entirely
// everyday, so RPG framing does not set the tone for someone here to plan dinner. The origin is
// NOT removed or down-weighted in the gallery; it still shows in "More templates" directly under
// this row (IA-8's ratio is unchanged; this is ordering only). (#1192/#1214)
// Research-notes is here so the prose/research audience meets its own lead features ({roll:#tag}
// on their notes + written footnotes) in the first-run path. (#1196)
// The lead row opens with the money/decision/sources starters, since the compute half (costing,
// decisions, sources, plans) is what convinces a non-game first-timer. Still zero origin starters
// here (the #1214 rule); games keep their own labelled group below. (#1283)
const WELCOME_QUICK_PICKS = ['freelance-costing', 'decision-helper', 'research-notes', 'project-tracker', 'life-dashboard', 'meal-planner'];
// var (hoisted, #854's rule): closeIo and adoptDoc are declared thousands of lines ABOVE this and
// both run during the boot restore, before this line is reached. A `let` would put them in the TDZ
// and crash the restore; a hoisted var reads `undefined` (falsy) until first-run sets it.
var _welcomeOpen = false;

// Welcome precedes the first real save. Test a disposable key, never the document slot;
// a failed probe changes only the advice, not whether a future autosave can run.
async function welcomeStorageBlocked() {
  if (fileBinding.folderHandle) return false;
  if (!autosaveDisabled) {
    try {
      const key = 'pointliner_probe_' + uid();
      if (localStorage.getItem(key) != null) return false;
      localStorage.setItem(key, '1');
      localStorage.removeItem(key);
      return false;
    } catch (_) {}
  }
  if (!opfsOk) return true;
  try { await navigator.storage.getDirectory(); return false; }
  catch (_) { return true; }
}

function openStarterGallery(opts = {}) {
  const welcome = !!opts.welcome;   // #1192: the first-run front door, same card and same rows
  closeFileMenu();
  ioCard.innerHTML = '';
  _welcomeOpen = welcome;
  // Welcome mode (#1192) is a wider, grid + sectioned card; the class scopes those CSS rules
  // so the menu gallery and the pack editor's own .tpl-list are untouched.
  ioCard.classList.toggle('welcome', welcome);

  const title = welcome ? 'Welcome to Pointliner' : 'Templates & examples';
  ioCard.appendChild(dialogHead({ icon: TEMPLATE_ICON, title }));

  const intro = document.createElement('p');
  intro.className = 'io-lede';
  // Browser storage is not a backup or a version history.
  const identity = 'Notes that compute. Pick a starting point or start blank. Your file, offline, no account. ';
  const unavailable = 'Browser saving is unavailable. Save to a file to keep your work.';
  const saving = 'Edits save automatically when browser storage is available. You can roll back if an earlier copy is available. Save to a file for backup.';
  intro.textContent = welcome
    ? identity + saving
    : 'Drop a ready-made, fully live example into this document. Click any pill inside it to play, then delete it when you are done.';
  if (welcome) welcomeStorageBlocked().then(blocked => {
    if (blocked && intro.isConnected && _welcomeOpen && !fileBinding.folderHandle) intro.textContent = identity + unavailable;
  });
  ioCard.appendChild(intro);

  const tlist = document.createElement('div'); tlist.className = 'tpl-list';
  // One row builder for all three kinds of pick (a starter, blank, the tour) so they keyboard-behave
  // identically and every row carries an accessible name (P3). `into` is the container the pick lands
  // in: the flat list in menu mode, or a specific grid/group in the sectioned welcome layout.
  const addPick = (name, desc, aria, onPick, into = tlist) => {
    const pick = document.createElement('button');
    pick.className = 'tpl-pick'; pick.type = 'button';
    // align-items:stretch (not flex-start): in a column flex, flex-start sizes each child to its
    // max-content width, so a long description would grow past the button's right edge. Stretch
    // bounds both children to the button width, so the name ellipsizes and the description wraps.
    // justify-content:flex-start (#1214): the base .tpl-pick rule sets space-between (correct for the
    // flat-list ROW layout), which on this COLUMN card would leave a gap between title and a
    // description shorter than its grid row-mate's. Packing from the top puts the slack below.
    pick.style.cssText = 'display:flex;flex-direction:column;justify-content:flex-start;align-items:stretch;gap:2px;width:100%';
    pick.setAttribute('aria-label', aria);
    const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = name;
    const ds = document.createElement('span');
    ds.style.cssText = 'font-size:var(--fs-sm);color:var(--muted);line-height:1.4;font-weight:400;white-space:normal;overflow-wrap:anywhere';
    ds.textContent = desc;
    pick.append(nm, ds);
    pick.addEventListener('click', onPick);
    into.appendChild(pick);
    return pick;
  };
  // A starter pick clears the pristine first-run gate BEFORE inserting. insertStarterSubtree appends
  // to the CURRENT root rather than adopting a new document, so nothing downstream would clear
  // _showingExamples and the domain the user just chose would never autosave (#1192). Same for the
  // gallery opened from the File menu during the tour.
  const pickStarter = st => { _showingExamples = false; hideExamplesBanner(); closeIo(); insertStarterSubtree(st.opml, st.name); };

  if (welcome) {
    // A wider card with three labelled, grid-laid groups, with the two structural doors
    // (blank / tour) set apart from the templates. A group = an eyebrow
    // header + a responsive grid (2-col desktop, 1-col mobile via CSS). Returns the grid to fill. (#1192)
    const addGroup = label => {
      const h = document.createElement('div'); h.className = 'tpl-group-head'; h.textContent = label;
      const g = document.createElement('div'); g.className = 'tpl-grid';
      tlist.append(h, g);
      return g;
    };
    // The two structural doors, set apart from the templates so a user who wants to just start writing
    // or take the tour finds them at a glance. FIRST, above the templates (#1874): below them they sat
    // past the card's bottom edge on every common laptop screen.
    const doors = addGroup('Start here');
    addPick('Start with a blank document', 'An empty page. Write a point, press Enter for the next one.',
      'Start with a blank document', () => { closeIo(); startBlankOutline(); }, doors);
    addPick('Poke a live example', 'The guided tour of what a point can do, as a document you can play with.',
      'Open the Welcome tour as a live example', () => { closeIo(); showExamplesDoc(); }, doors);
    const quick = WELCOME_QUICK_PICKS.map(id => STARTERS.find(s => s.id === id)).filter(Boolean);
    const popular = addGroup('Popular');
    quick.forEach(st => addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st), popular));
    // The rest is grouped BY LIFE-AREA (not one flat "More templates"), so a work/money or creative
    // person scans straight to their starter instead of digging a flat list. (#1241)
    // Popular stays the everyday lead (IA-8/#1214: no origin sets
    // the tone there); the origins live under "Creative & games", a minority of the whole gallery.
    const placed = new Set(WELCOME_QUICK_PICKS);
    const CHOOSER_GROUPS = [
      ['Money & work', ['household-budget', 'home-inventory', 'freelance-costing', 'decision-helper']],
      ['Creative & games', ['series-bible', 'game-workbench', 'campaign-oracle', 'character-sheet']],
    ];
    for (const [label, ids] of CHOOSER_GROUPS) {
      const g = addGroup(label);
      for (const id of ids) {
        const st = STARTERS.find(s => s.id === id);
        if (st && !placed.has(id)) { addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st), g); placed.add(id); }
      }
    }
    // Safety net: any starter not in Popular or a named group still shows — a new starter is never dropped.
    const leftover = STARTERS.filter(st => !placed.has(st.id));
    if (leftover.length) { const moreG = addGroup('More'); leftover.forEach(st => addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st), moreG)); }
  } else {
    // Menu mode: the plain gallery, one flat list in the gallery's own order, unchanged.
    STARTERS.forEach(st => addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st)));
  }
  ioCard.appendChild(tlist);
  if (welcome) {
    const recover = document.createElement('button');
    recover.type = 'button'; recover.className = 'io-btn';
    recover.textContent = 'Recover browser copies…';
    recover.addEventListener('click', () => openBrowserCopies(true));
    ioCard.appendChild(recover);
  }

  const more = document.createElement('a');
  more.href = 'https://github.com/zntznt/pointliner/tree/main/guide/solo-rpg';
  more.target = '_blank'; more.rel = 'noopener';
  more.style.cssText = 'display:block;font-size:var(--fs-sm);color:var(--muted);margin:12px 0 2px;line-height:1.5;text-decoration:none';
  // The link goes to guide/solo-rpg/ (solo-RPG worked examples only), so the copy must not
  // promise non-RPG content that isn't there, and must frame it as ONE specialized corner for
  // enthusiasts, not the app's identity: name solo-RPG plainly, no jargon roll-call. (#1214)
  more.textContent = 'Going deeper with solo tabletop RPGs? See the in-depth worked examples ↗';
  ioCard.appendChild(more);

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  // §3c: the welcome is an invitation, never a gate. Escape and the backdrop route through the session,
  // so pointing all three dismissals at the same handler means none of them can become a wall.
  const dismiss = welcome ? dismissWelcome : closeIo;
  closeBtn.addEventListener('click', dismiss);
  foot.append(closeBtn); ioCard.appendChild(foot);

  dialogSession.open(dismiss);
  ioCard.setAttribute('aria-label', title);
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || closeBtn).focus(); });
}
// Dismissing the Welcome chooser is a real exit (#1192), not a deferral (§3c). Clear the pristine
// gate so the blank document becomes the user's own (and starts autosaving), repaint so the
// blank-canvas invite offers the tour and the gallery again (P2), and put the caret in the first
// point so they can simply start writing. Desktop only, matching the boot focus rule: on touch,
// focusing a contenteditable throws the soft keyboard over half the screen unasked.
function dismissWelcome() {
  closeIo();   // clears _welcomeOpen, so the blank document is the user's from here and autosaves
  render();    // repaints, and syncBlankInvite now offers the tour and the gallery again (P2)
  if (!IS_TOUCH && flatRows.length) focusNode(flatRows[0].node.id);
}
maybeShowFirstRun();
