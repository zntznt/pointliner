
// ─── data-pack manager (#487) ──────────────────────────────────────────────────
// The front door for declarative data packs (root.plugins + mergePackRules + packVarDefs).
// Two in-place views in one
// io-card: a LIST (each pack: enable toggle · name · Edit · Remove) with New / Import / Export in
// the footer, and an EDIT view (name + a rules textarea + a vars textarea, live-validated).
// Every mutation writes root.plugins + markDirty() so the _varsVer-cached collectRules/collectVars
// pick it up on the next render. Packs are pure DATA (parseRules + evalMath), so the code-execution
// gate (plugins-direction.md) stays intact — this adds no new authoring syntax.
const PACK_ICON = { fa: 'fa-solid fa-box', fb: '📦' };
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
// (the Back button and the session's cancel, which Escape and the backdrop route through) stash through this,
// so no dismissal path can quietly skip the draft.
let _packReadFields = null;
// Which slot a pack's draft lives in. A SAVED pack keys by its own id. An uncommitted new pack
// keys by a constant, because "New pack" mints a fresh id on every click: keying by that id would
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
  ioCard.appendChild(dialogHead({ icon: PACK_ICON, title: _packEditId ? 'Edit pack' : 'Reusable packs', guideId: 'datapacks' }));

  if (_packEditId) buildPackEditView(); else buildPackListView();

  // UXP-244: stash what was typed BEFORE dropping the in-memory pack. _packDraft is the unsaved
  // pack shell (which must not be persisted — BUG-1); _packDrafts holds the typed text (which must
  // not be lost). Dropping one must not lose the other.
  dialogSession.open(() => { stashPackDraft(); _packEditId = null; _packDraft = null; closeIo(); }, { keep: true });
  ioCard.setAttribute('aria-label', _packEditId ? 'Edit pack' : 'Reusable packs');
}

function buildPackListView() {
  _packReadFields = null;   // UXP-244: no edit fields on screen; nothing for stashPackDraft to read
  const list = root.plugins || [];
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'io-lede';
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
  const newBtn = document.createElement('button'); newBtn.className = 'io-btn primary'; newBtn.textContent = 'New pack';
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
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => { _packEditId = null; closeIo(); });
  foot.append(closeBtn, impBtn, expBtn, newBtn); ioCard.appendChild(foot);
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
