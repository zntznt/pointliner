
function openInsertDialog(opts) {
  const root = dialogSession.form?.pane || ioCard;   // All commands shows the form in its own right pane
  const isNested = root !== ioCard;
  root.innerHTML = '';
  // UXP-246: the draft slot for this KIND of dialog, and whether the kept draft may be restored
  // into it. Seeds are captured before any field is built so the comparison sees the dialog as the
  // caller specified it, not as the user has since edited it.
  const _draftKey = opts.draftKey || opts.guideId || opts.title || 'insert';
  const _seeds = {};
  (opts.fields || []).forEach(f => { _seeds[f.key] = f.type === 'checkbox' ? String(!!f.value) : String(f.value ?? ''); });
  const _draft = _insertDrafts[_draftKey];
  const _useDraft = insertDraftMatches(_draft, _seeds);
  // UXP-247: head, footer, cancel wiring and the shell globals come from openDialogShell. The
  // draft is still read the same way (fields are built from `_useDraft` below, so this dialog does
  // its own restore rather than handing the shell an `apply`), and the shell is told how to READ
  // the fields so its `close` stashes the draft.
  const _shell = openDialogShell({
    root, nested: isNested, icon: opts.icon, title: opts.title, guideId: opts.guideId,
    draftKey: _draftKey, seeds: _seeds,
    read: () => rawVals(),
    apply: () => {},                      // fields self-restore from _useDraft as they are built
    onCancel: () => {
      if (isNested) { dialogSession.form?.cancel(); dialogSession.closeForm(); return; }
      closeIo(opts.place);
    },
  });
  if (opts.place) heldPlace = opts.place;   // where a cancel puts the caret, moved along when its point is reopened

  if (opts.lede) { const p = document.createElement('p'); p.className = 'io-lede'; p.textContent = opts.lede.replace(/\+ /g, '+\u00a0'); root.appendChild(p); }
  const inputs = {};
  const _previewFns = [];
  opts.fields.forEach((f, i) => {
    const wrap = document.createElement('div'); wrap.className = 'io-field';
    // UXP-246: a restorable draft supplies this field's opening value; otherwise the caller's seed.
    const _seedVal = _useDraft && _draft.values[f.key] !== undefined ? _draft.values[f.key] : null;
    if (f.type === 'checkbox') {
      wrap.classList.add('io-check');
      const cb = document.createElement('input'); cb.type = 'checkbox';
      cb.checked = _seedVal !== null ? _seedVal === 'true' : !!f.value;
      const _cid = 'io-fld-' + f.key; cb.id = _cid;
      const clab = document.createElement('label'); clab.textContent = f.label; clab.setAttribute('for', _cid);
      inputs[f.key] = cb;
      cb.addEventListener('change', () => { validate(); _previewFns.forEach(fn => fn()); });
      cb.addEventListener('keydown', e => {
        if (e.key !== 'Tab') e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        else if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      wrap.append(cb, clab);
      if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; wrap.appendChild(h); }
      root.appendChild(wrap);
      return;
    }
    // table-view slice 3: a GROUP of checkboxes that is a front door onto another field. It holds no
    // value of its own (it is not in `inputs`, so drafts and onSubmit never see it): each box shows
    // `checked(optKey, all)` and a toggle calls `onToggle`, which rewrites the field it fronts.
    if (f.type === 'checks') {
      const fs = document.createElement('fieldset'); fs.className = 'io-field io-checks';
      const lg = document.createElement('legend'); lg.textContent = f.label; fs.appendChild(lg);
      const opts = document.createElement('div'); opts.className = 'io-checks-opts';
      const boxes = f.options.map((o, j) => {
        const span = document.createElement('span'); span.className = 'io-checks-opt';
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = `io-fld-${f.key}-${j}`;
        const cl = document.createElement('label'); cl.textContent = o.label; cl.setAttribute('for', cb.id);
        // `input`, not `change`: a checkbox fires input first, and this target-phase listener must
        // rewrite the fronted field BEFORE the root's bubbling listener re-previews and re-syncs.
        cb.addEventListener('input', () => { f.onToggle(o.key, cb.checked, inputs); validate(); });
        cb.addEventListener('keydown', e => {
          if (e.key !== 'Tab') e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); cancel(); }
          else if (e.key === 'Enter') { e.preventDefault(); submit(); }
        });
        span.append(cb, cl); opts.appendChild(span);
        return [o.key, cb];
      });
      // Typing in the fronted field moves the boxes too, so the two never disagree.
      const sync = () => {
        const all = {}; for (const k in inputs) all[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
        for (const [k, cb] of boxes) cb.checked = f.checked(k, all);
      };
      _previewFns.push(sync);
      queueMicrotask(sync);   // the fronted field may be built after this one; tick once all exist
      fs.appendChild(opts);
      if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; fs.appendChild(h); }
      root.appendChild(fs);
      return;
    }
    // #1937: a select fronting another field, like `checks`: `pick(all)` names the option shown, and null
    // hides it and opens the fronted field; a choice calls `onPick`.
    if (f.type === 'pick') {
      const lab = document.createElement('label'); lab.textContent = f.label;
      const sel = document.createElement('select'); sel.id = 'io-fld-' + f.key; lab.setAttribute('for', sel.id);
      for (const o of f.options) sel.add(new Option(o, o));
      if (i === 0) sel.dataset.first = '1';
      sel.addEventListener('input', () => { f.onPick(sel.value, inputs); validate(); });
      sel.addEventListener('keydown', e => {
        if (e.key !== 'Tab') e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        else if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      const syncPick = () => {
        const v = f.pick({ [f.front]: inputs[f.front].value });
        wrap.hidden = v == null;
        if (v == null) { const d = inputs[f.front].closest('details'); if (d) d.open = true; return; }
        if (![...sel.options].some(o => o.value === v)) sel.add(new Option(v, v));
        sel.value = v;
      };
      _previewFns.push(syncPick); queueMicrotask(syncPick);   // the fronted field is built after this one
      wrap.append(lab, sel);
      if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; wrap.appendChild(h); }
      root.appendChild(wrap);
      return;
    }
    const lab = document.createElement('label'); lab.textContent = f.label;
    const area = f.type === 'textarea';
    const inp = document.createElement(area ? 'textarea' : 'input');
    if (!area) inp.type = 'text';
    if (area) { inp.rows = f.rows || 4; inp.className = 'io-mono'; }
    inp.placeholder = f.placeholder || ''; inp.value = _seedVal !== null ? _seedVal : (f.value || '');
    inp.spellcheck = false; inp.autocomplete = 'off';
    const _fid = 'io-fld-' + f.key;
    inp.id = _fid; lab.setAttribute('for', _fid);
    if (i === 0) inp.dataset.first = '1';
    // #1322: a field with chips is BUILT incrementally (the + Check door prefills `sum(KEY) <= ` and you
    // click a property chip to finish it), so it must open with the caret at the END, not fully selected.
    // The default select-all is for replace-oriented fields (a name, an alias); on a chip field it would make
    // the first chip click overwrite the whole prefilled expression, since a chip inserts over the current
    // selection. Marked here, honored by the focus rAF below.
    if (i === 0 && f.chips && f.chips.length) inp.dataset.caretEnd = '1';
    if (f.tapFirst) inp.dataset.tapFirst = '1';   // its chips alone can finish it (focusOnOpen)
    inputs[f.key] = inp;
    // #1175: two fields that are ALTERNATIVES, not a pair (Decimal places vs Significant figures).
    // Typing in one blanks the other, so the saved record only ever carries one and there is no
    // hidden precedence for a user to discover. Declared on BOTH fields so it works either way.
    // `inputs` is fully populated by the time any input event fires, so the partner always resolves.
    inp.addEventListener('input', () => {
      if (f.exclusiveWith && inp.value.trim() !== '') {
        const other = inputs[f.exclusiveWith];
        if (other && other.value !== '') { other.value = ''; }
      }
      validate();
    });
    inp.addEventListener('keydown', e => {
      if (e.key !== 'Tab') e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      else if (e.key === 'Enter' && (!area || e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
    });
    wrap.append(lab, inp);
    if (f.preview) {
      const prev = document.createElement('div'); prev.className = 'io-preview';
      // Named, not announced: `group` permits a name (a bare div is `generic`, which may not be named),
      // and no aria-live, since the preview re-renders on every keystroke (UXP-281).
      prev.setAttribute('role', 'group');
      prev.setAttribute('aria-label', 'Preview: ' + f.label);
      const updatePrev = () => {
        const all = {}; for (const k in inputs) all[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
        prev.innerHTML = f.preview(inp.value, all);
      };
      _previewFns.push(updatePrev);
      // #1178: NO per-field listener here. Every preview refreshes from the one root-level listener
      // below, because a preview reads its SIBLINGS through `all` and a per-field listener leaves it
      // stale. Registering both would also run each preview twice per keystroke, and the query
      // dialog's previews execute real searches (queryRows / queryRowsFolder).
      updatePrev();
      wrap.appendChild(prev);
    }
    if (f.chips) wrap.appendChild(buildChipRow(f.chips, inp, validate));
    if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; wrap.appendChild(h); }
    // The preview stays outside the disclosure, so the result shows while the formula is closed.
    if (f.disclose) { const d = document.createElement('details'); d.className = 'io-disclose'; const s = document.createElement('summary'); s.textContent = f.disclose; d.append(s, wrap); root.append(...wrap.querySelectorAll(':scope > .io-preview'), d); return; }
    root.appendChild(wrap);
  });
  // Nested in builder: skip chip buttons in Tab order so the user tabs
  // directly between text inputs and the Cancel/Insert buttons.
  if (isNested) root.querySelectorAll('.io-field button').forEach(b => { if (!b.classList.contains('io-btn')) b.setAttribute('tabindex', '-1'); });

  // UXP-247: the shell places these in the §7.6 order (dismiss first, commit last) and binds the
  // dismiss button to the same `close` that Escape and the backdrop use.
  _shell.mountFooter([
    { key: 'cancel', role: 'dismiss', label: 'Cancel' },
    { key: 'ok', role: 'commit', label: opts.submitLabel || 'Insert', onClick: () => submit() },
  ]);
  const okBtn = _shell.btns.ok;

  // GUIDE entry below the dialog form when nested in the builder
  if (isNested) {
    const guideAfter = document.createElement('div'); guideAfter.className = 'builder-guide-after';
    root.appendChild(guideAfter);
    renderBuilderPaneInto(dialogSession.form.cmd, guideAfter);
  }

  // UNCONDITIONAL: even a single preview may read its SIBLING fields through the second argument,
  // and must answer for the form as it stands, not for one field of it (#1178).
  // Runs during BUBBLING, so it lands after the target's own handlers — which is what makes `all`
  // correct in the exclusiveWith case (#1175 blanks the partner field with no input event of its own).
  root.addEventListener('input', () => _previewFns.forEach(fn => fn()));

  const vals = () => { const v = {}; for (const k in inputs) v[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value.trim(); return v; };
  // UXP-246: untrimmed, stringified, for the draft comparison — `vals()` trims, and comparing a
  // trimmed value against an untrimmed seed would read trailing whitespace as an edit worth keeping.
  const rawVals = () => { const v = {}; for (const k in inputs) v[k] = inputs[k].type === 'checkbox' ? String(inputs[k].checked) : inputs[k].value; return v; };
  const valid = () => opts.fields.every(f => !f.required || vals()[f.key]) && (!opts.validate || opts.validate(vals()));
  function validate() {
    okBtn.disabled = !valid();
    root.querySelector('.io-refusal-general')?.remove();
    for (const k in inputs) markFieldInvalid(inputs[k], false);   // a refusal's mark lasts until the next edit
  }
  function submit() {
    if (!valid()) {
      // #1777: the disabled button is silent to a keyboard Enter, so the refusal speaks; opts.validate
      // gives no reason, so only an empty required field can be named
      const miss = opts.fields.find(f => f.required && !vals()[f.key]);
      return refuseDialogSave(miss && inputs[miss.key], miss ? `Not saved. ${miss.label} is required.` : 'Not saved. Check the fields above.');
    }
    delete _insertDrafts[_draftKey];   // UXP-246: committed, so the kept draft has served its purpose
    opts.onSubmit(vals());
    if (isNested) { closeBuilderWindow(); return; }
    closeIo();
  }
  // UXP-247: `cancel` is the shell's `close` — stash then tear down — so the button, the backdrop
  // and global Escape are literally the same function rather than three copies that can drift.
  const cancel = _shell.close;
  if (isNested) {
    dialogSession.formReady(okBtn);
    // Nested in builder: builder manages its own scrim and focus; no global dialog state
  } else {
    validate();   // the rest of the non-nested setup (cancel, focus, aria, scrim) is the shell's
  }
  requestAnimationFrame(() => {
    const f = root.querySelector('[data-first]');
    if (!f) return;
    if (IS_TOUCH && f.dataset.tapFirst) { focusOnOpen(f, ioCard); return; }
    f.focus();
    // #1322: a chip field opens caret-at-end (incremental build); everything else select-alls (replace).
    if (f.dataset.caretEnd) { const p = f.value.length; f.setSelectionRange(p, p); } else f.select?.();   // a select has no select()
  });
}
