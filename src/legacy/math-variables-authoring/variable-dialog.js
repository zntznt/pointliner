
// ─── variables ───────────────────────────────────────────────────────────────
// A node carries a `vars` array of {key, name, expr}; the text holds [[var:KEY]]
// tokens resolved via collectVars() at render time. The name becomes available
// as an identifier in evalMath and parseDice throughout the document.

// Validate an identifier: a-z, 0-9, underscore, must start with a letter/underscore.
const VAR_NAME_RE = /^[a-z_][a-z0-9_]*$/i;

// #1777: why the variable dialog cannot save, and which field that is about; null when it can.
// The Save button's disabled state and a keyboard Enter both read this, so they cannot disagree.
function varDialogRefusal(name, expr, mode, vars) {
  const nm = String(name).trim(), ex = String(expr).trim();
  if (!VAR_NAME_RE.test(nm)) return { field: 'name', why: nm
    ? `Not saved. "${nm}" is not a variable name. Use letters, digits and _, starting with a letter or _.`
    : 'Not saved. The variable needs a name.' };
  if (mode === 'pick') return ex ? null : { field: 'expr', why: 'Not saved. A random pick needs something to pick from.' };
  // #952: an uncertain value is a valid Formula-lane value too (evalMath cannot parse `to`)
  if (ex === '' || evalMath(ex, vars) !== null || varDeclKind(ex, vars) === 'dist') return null;
  return { field: 'expr', why: 'Not saved. The value is not a valid expression.' };
}

// Chips that insert common values/expressions into the variable dialog.
const VAR_CHIPS = [
  { label:'π',   insert: 'π' },
  { label:'e',   insert: 'e' },
];

function openVarDialog({ title, submitLabel, name = '', expr = '', kind = undefined, seed = undefined, existing = null, onResult }) {
  const varMap  = collectVars();
  // Dotted names (variable-base projections) are excluded: a card would seed a name that
  // can never pass VAR_NAME_RE validation here — those are edited on their base instead.
  const allDefs = Object.keys(_varActiveExprs).filter(nm => !nm.includes('.')).sort().map(nm => ({
    name: nm, expr: _varActiveExprs[nm], val: varMap[nm],
  }));
  let mode = kind === 'pick' ? 'pick' : 'formula'; // value type: formula | random pick

  ioCard.innerHTML = '';

  // The shell owns head, footer, cancel and the globals (UXP-247). The body keeps its picker grid and
  // its io-seg mode control, the two things the field-vocabulary plan cannot express.
  const _shell = openDialogShell({
    // #1144: 'variables' is the entry id; 'var' is only a covers token, which openGuide never reads
    icon: { fa:'fa-solid fa-dollar-sign', fb:'$' }, title, guideId: 'variables', ariaLabel: 'Variable',
    draftKey: 'var-dialog',
    // the MODE is part of the seed: restoring text without the toggle it was typed under would hand
    // back a value the dialog then validates by the wrong rule
    seeds: { name: String(name || ''), expr: String(expr || ''), mode: String(kind === 'pick' ? 'pick' : 'formula') },
  });

  // Known-variable picker (only when vars exist)
  // The cards keep their click (the keyboard is added beside the mouse path, never by
  // converting the control) and carry the Phase 1 kit (#1586): role=button, a name, aria-pressed for the pick,
  // and Enter/Space through the SAME closure as the click. The grid is ONE roving Tab stop with the
  // arrows inside it (roveIndex/roveTo), because a document can declare dozens of variables and a
  // Tab stop per card would stand between the user and the Name field.
  let cardEls = [];
  // the pick, said three ways that must not drift apart: the ring, aria-pressed, and the Tab stop
  const markPicked = card => cardEls.forEach(c => {
    const on = c === card;
    c.classList.toggle('selected', on);
    c.setAttribute('aria-pressed', String(on));
    c.setAttribute('tabindex', on ? '0' : '-1');
  });
  if (allDefs.length > 0) {
    const sec = document.createElement('div'); sec.className = 'io-field';
    const lab = document.createElement('label'); lab.textContent = 'Known variables';
    const grid = document.createElement('div'); grid.className = 'var-pick-grid';
    grid.setAttribute('role', 'group'); grid.setAttribute('aria-label', 'Known variables');
    allDefs.forEach(({ name: nm, expr: ex, val }, i) => {
      const card = document.createElement('div'); card.className = 'var-pick-card';
      card.title = `${nm} = ${ex}`;
      const shown = val !== undefined ? formatVarValue(val) : '?';
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', i === 0 ? '0' : '-1');   // one Tab stop for the grid (roveIndex)
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', `Use variable ${nm}` + (val !== undefined ? `, value ${shown}` : ''));
      const nameEl = document.createElement('div'); nameEl.className = 'var-pick-name'; nameEl.textContent = '$' + nm;
      const valEl  = document.createElement('div'); valEl.className  = 'var-pick-val';  valEl.textContent  = shown;
      card.append(nameEl, valEl);
      const pick = () => {
        markPicked(card);
        setMode(typeof val === 'string' ? 'pick' : 'formula'); // pick values are strings
        nameInp.value = nm; exprInp.value = ex;
        nameInp.dispatchEvent(new Event('input')); exprInp.dispatchEvent(new Event('input'));
        validate();
      };
      card.addEventListener('click', pick);
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      cardEls.push(card);
      grid.appendChild(card);
    });
    grid.addEventListener('keydown', e => {
      const at = cardEls.indexOf(document.activeElement);
      const to = roveIndex(e.key, at, cardEls.length);   // shared core: arrows step, Home/End, ends clamp
      if (to === null) return;
      e.preventDefault();
      roveTo(cardEls[at], cardEls[to]);
    });
    sec.append(lab, grid); ioCard.appendChild(sec);
  }

  // Name field
  const nameWrap = document.createElement('div'); nameWrap.className = 'io-field';
  const nameLab  = document.createElement('label'); nameLab.textContent = 'Name';
  const nameInp  = document.createElement('input'); nameInp.type = 'text';
  nameInp.placeholder = 'e.g. r, str_mod, dmg_bonus'; nameInp.value = name;
  nameInp.spellcheck = false; nameInp.autocomplete = 'off';
  const nameHint = document.createElement('div'); nameHint.className = 'io-hint';
  nameHint.textContent = 'Used in math (2*pi*r) and dice (2d6+str_mod) throughout this document.';
  nameWrap.append(nameLab, nameInp, nameHint); ioCard.appendChild(nameWrap);

  // Value-type selector: Formula (math expression) | Random pick (grammar source)
  const segWrap = document.createElement('div'); segWrap.className = 'io-field';
  const segLab  = document.createElement('label'); segLab.textContent = 'Value type';
  const segRow  = document.createElement('div'); segRow.className = 'io-seg';
  segRow.setAttribute('role', 'group'); segRow.setAttribute('aria-label', 'Value type');
  const segFormula = document.createElement('button'); segFormula.type = 'button';
  segFormula.className = 'io-seg-btn'; segFormula.textContent = 'Formula';
  const segPick = document.createElement('button'); segPick.type = 'button';
  segPick.className = 'io-seg-btn'; segPick.textContent = 'Random pick';
  segRow.append(segFormula, segPick);
  segWrap.append(segLab, segRow); ioCard.appendChild(segWrap);
  segFormula.addEventListener('click', () => { setMode('formula'); exprInp.focus(); });
  segPick.addEventListener('click', () => { setMode('pick'); exprInp.focus(); });

  // Expression field (label/placeholder/hint/preview swap with the value type)
  const exprWrap = document.createElement('div'); exprWrap.className = 'io-field';
  const exprLab  = document.createElement('label'); exprLab.textContent = 'Value (optional)';
  const exprInp  = document.createElement('input'); exprInp.type = 'text';
  exprInp.placeholder = 'e.g. 5, 2*pi, sqrt(16); leave blank to just display';
  exprInp.value = expr; exprInp.spellcheck = false; exprInp.autocomplete = 'off';
  // #1184: this dialog builds its fields by hand rather than through openInsertDialog's descriptors,
  // so it needs the same naming applied here or it stays the one unlabelled preview in the app.
  const prev = document.createElement('div'); prev.className = 'io-preview';
  prev.setAttribute('role', 'group');
  prev.setAttribute('aria-label', 'Preview: ' + exprLab.textContent);
  const updatePrev = () => {
    const v = exprInp.value.trim(); if (!v) { prev.innerHTML = ''; return; }
    if (mode === 'pick') {
      // sample expansion — display only; the real roll happens once, on submit
      const sample = rollPickSource(v);
      prev.innerHTML = sample === null ? ''
        : `<span class="var-preview-result">${escHtml(sample)}</span> <span class="io-hint" style="display:inline">(sample; rolls fresh on ${existing ? 'save' : 'insert'})</span>`;
      return;
    }
    // #952: an uncertain value ({100 to 200}) is a valid Formula-lane value; preview it the way
    // the estimate dialog does (fixed seed, so it stays still while typing) rather than calling
    // it invalid. The real seed is minted on submit.
    if (varDeclKind(v, collectVars()) === 'dist') {
      const draw = sampleUncertain(v, EST_N, 0x9e3779b9, null, collectVars()) || [];
      const sm = distSummary(draw);
      if (!sm) { prev.innerHTML = '<span class="io-preview-bad">No finite samples</span>'; return; }
      // #1101 P2 DOOR. percentile()/chanceover() take a NAMED distribution, so this dialog — not the
      // estimate dialog, whose pills are anonymous and have nothing to reference — is where they are
      // discoverable. Shown with THIS variable's name and a threshold drawn from its own middle, so
      // the line is copy-pasteable rather than an abstract example the reader has to translate.
      const nm = (nameInp.value.trim() || 'name').toLowerCase();
      const mid = distQuantile(draw, 0.5);
      // Derived from the NUMBER, never from the formatted string (#1177): estNumFmt groups thousands,
      // so `Number("700,000")` is NaN. A display string is not a number.
      // toPrecision(3) matches the precision shown beside it and rounds to something a reader would
      // actually type: a median of 149823.4 teaches 150000, not 149823.
      const t = Number.isFinite(mid) ? +(+mid.toPrecision(3)) : 0;
      prev.innerHTML =
          `<span class="var-preview-result">${escHtml(`${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})`)}</span>`
        + ` <span class="io-hint" style="display:inline">(uncertain; every reference to this name shows the same draw)</span>`
        + `<div class="io-hint" style="margin-top:5px">Ask more of it anywhere in the document:`
        + ` <code>{= percentile(${escHtml(nm)}, 90)}</code> is ${escHtml(estNumFmt(distQuantile(draw, 0.9)))},`
        + ` <code>{= chanceover(${escHtml(nm)}, ${escHtml(String(t))})}</code> is ${escHtml(estNumFmt(distChanceOver(draw, t)))}% </div>`;
      return;
    }
    const r = evalMath(v, collectVars());
    prev.innerHTML = r === null ? '<span class="io-preview-bad">Invalid expression</span>'
      : `<span class="var-preview-result">${escHtml(formatMathResult(r))}</span>`;
  };
  const chipsRow = buildChipRow(VAR_CHIPS, exprInp, validate);
  const exprHint = document.createElement('div'); exprHint.className = 'io-hint';
  exprHint.textContent = 'Leave blank to display an existing variable without redefining it. May reference other variables (area = pi*r^2), or hold an uncertain value (100 to 200) that every reference draws from together.';
  exprWrap.append(exprLab, exprInp, prev, chipsRow, exprHint); ioCard.appendChild(exprWrap);

  // Swap the expression field between the two value types. A random pick's value
  // is text rolled ONCE from a grammar source and frozen until re-rolled; it is
  // not usable in math.
  function setMode(m) {
    mode = m;
    const pick = m === 'pick';
    segFormula.classList.toggle('on', !pick); segFormula.setAttribute('aria-pressed', String(!pick));
    segPick.classList.toggle('on', pick);     segPick.setAttribute('aria-pressed', String(pick));
    exprLab.textContent = pick ? 'Pick from' : 'Value (optional)';
    exprInp.placeholder = pick
      ? 'e.g. dragon|wyrm 2|drake · 2d6 · {color} {beast} · a table name'
      : 'e.g. 5, 2*pi, sqrt(16); leave blank to just display';
    exprHint.textContent = pick
      ? 'Options split on | (weights: dragon 2), dice (2d6), a rule/table name or a template like {color} {beast}. Rolled once; every {name} reference shows the same value until you re-roll the pill.'
      : 'Leave blank to display an existing variable without redefining it. May reference other variables (area = pi*r^2), or hold an uncertain value (100 to 200) that every reference draws from together.';
    chipsRow.style.display = pick ? 'none' : '';
    // D2 two-verb rule: a random-pick var is generative → create=Roll, edit=Save;
    // a formula var is static → its submitLabel (Insert / Save).
    okBtn.textContent = pick ? (existing ? 'Save' : 'Roll') : (submitLabel || 'Insert');
    updatePrev(); validate();
  }

  _shell.wireDraft(
    () => ({ name: nameInp.value, expr: exprInp.value, mode }),
    v => { nameInp.value = v.name ?? ''; exprInp.value = v.expr ?? ''; if (v.mode === 'pick' || v.mode === 'formula') mode = v.mode; });
  const _cancelVar = _shell.close;

  _shell.mountFooter([
    { key: 'cancel', role: 'dismiss', label: 'Cancel' },
    { key: 'ok', role: 'commit', label: submitLabel || 'Insert', onClick: () => submit() },
  ]);
  // setMode() below rewrites this button's text (the D2 two-verb rule: a random-pick var creates
  // with "Roll", a formula var with its submitLabel), which is exactly why the shell hands the
  // element back rather than owning the label.
  const okBtn = _shell.btns.ok;

  const valid = () => varDialogRefusal(nameInp.value, exprInp.value, mode, collectVars()) === null;
  function validate() {
    okBtn.disabled = !valid();
    markFieldInvalid(nameInp, false); markFieldInvalid(exprInp, false);   // a refusal's mark lasts until the next edit
  }
  function submit() {
    // #1777: the button disables, but Enter in a field still arrives here, so a refusal must speak
    const no = varDialogRefusal(nameInp.value, exprInp.value, mode, collectVars());
    if (no) return refuseDialogSave(no.field === 'name' ? nameInp : exprInp, no.why);
    delete _insertDrafts['var-dialog'];   // UXP-246: committed, so the kept draft has served its purpose
    const nm = nameInp.value.trim(), ex = exprInp.value.trim();
    if (mode === 'pick') {
      const pr = rollPickRecord(ex);                        // THE roll — once, here (contest-aware)
      if (pr === null) return;
      closeIo();
      onResult({ key: existing || varKey(), name: nm, kind: 'pick', expr: ex, rolled: pr.rolled, versus: pr.versus, faces: pr.faces });
      return;
    }
    closeIo();
    // #952: the Formula lane covers uncertain values too. Classify with the SAME varDeclKind the
    // typed {name := expr} path uses, so the dialog and the text syntax can never disagree about
    // what a body means. A pre-existing seed is kept (editing the name must not re-draw); a new
    // declaration mints one.
    if (varDeclKind(ex, collectVars()) === 'dist') {
      onResult({ key: existing || varKey(), name: nm, expr: ex, kind: 'dist', seed: seed || estNewSeed(), rolled: undefined });
      return;
    }
    // kind/rolled explicitly undefined so editing a pick into a formula clears them
    onResult({ key: existing || varKey(), name: nm, expr: ex, kind: undefined, rolled: undefined, seed: undefined });
  }

  [nameInp, exprInp].forEach(inp => {
    inp.addEventListener('input', () => { if (inp === exprInp) updatePrev(); validate(); });
    inp.addEventListener('keydown', e => {
      if (e.key !== 'Tab') e.stopPropagation(); // protect global shortcuts; Tab bubbles to the focus trap
      if (e.key === 'Escape') { e.preventDefault(); _cancelVar(); }   // UXP-246: keep the draft
      else if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
  });

  // Highlight the card matching the pre-filled name (edit mode)
  if (name) {
    const match = cardEls.find(c => c.title.startsWith(name.toLowerCase() + ' ') || c.title.startsWith(name + ' '));
    if (match) markPicked(match);   // #1586: pressed, and the group's Tab stop, not only the ring
  }

  setMode(mode); // applies label/placeholder/hint/button text, then validates + previews
  // #1777: editing an existing variable is almost always changing its value; the name is its identity
  const first = existing ? exprInp : nameInp;
  requestAnimationFrame(() => { first.focus(); first.select(); });
}

// ONE name for one door (#1403): the bullet-menu row, the dialog it opens and the pill's own pencil
// all read the same words.
function varEditLabel(kind) {
  return kind === 'pick' ? 'Edit random variable' : kind === 'dist' ? 'Edit uncertain variable' : 'Edit variable';
}

function editVar(node, key) {
  const v = node?.vars?.find(x => x.key === key);
  if (!v) return;
  openVarDialog({
    title: varEditLabel(v.kind),
    submitLabel: 'Save',
    name: v.name, expr: v.expr, kind: v.kind, seed: v.seed, existing: key,
    onResult: result => {
      // assign the full shape: a pick→formula save must clear kind+rolled
      // (undefined fields drop out of the JSON sidecar on serialize). #952 adds `seed`, which
      // must be assigned on BOTH arms so a dist→formula save clears it and a formula→dist mints it.
      Object.assign(v, { name: result.name, expr: result.expr, kind: result.kind, rolled: result.rolled, seed: result.seed, faces: result.faces });
      markDirty();
      // A variable's value is document-wide: {name} / {= name * …} references in OTHER points
      // depend on it, so a dialog Save must re-render everything, not just the declaring node.
      render();
    },
  });
}

// Re-roll a random-pick variable from its declaration pill: re-expand the stored
// source ONCE, freeze the new value, and repaint so every {name} reference
// document-wide shows it. This is the only place besides declaration/dialog-save
// where the grammar engine runs for a pick.
function rerollPickVar(node, key, opts) {
  const v = node?.vars?.find(x => x.key === key);
  if (!v || v.kind !== 'pick') return;
  const pr = rollPickRecord(v.expr);
  if (pr === null) return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  v.rolled = pr.rolled;
  v.versus = pr.versus;   // #1243: carry (or clear) the contest's two-sided display record
  v.faces = pr.faces;     // G5: carry (or clear) the dice face(c, n) reads
  const shown = v.versus ? `${v.versus.leftTotal} vs ${v.versus.rightTotal} = ${pr.rolled}` : pr.rolled;
  markDirty();
  const label = v.name || 'Contest';   // #1243: a bare `{A vs B}` contest has no name
  announce(`${label} re-rolled: ${shown}`);
  logRoll(node, label, shown);   // #918
  if (opts?.repaintAll === false) return; // edit-mode caller swaps its own buffer
  render();
  document.querySelector(`.var-pill[data-key="${CSS.escape(key)}"]`)?.classList.add('var-rolled');
}

// #952: re-seed a DISTRIBUTION variable in place. The gesture is the existing one (body-click
// re-rolls a generative pill); what makes it different from rerollEst is reach — every reference
// below this declaration derives from this seed, so all of them move together on one click. That
// correlation is the feature, and this is where a user sees it happen.
function rerollDistVar(node, key, opts) {
  const v = node?.vars?.find(x => x.key === key);
  if (!v || v.kind !== 'dist') return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  v.seed = estNewSeed();
  markDirty();
  const head = varDistHeadline(v, collectVars());
  announce(head ? `${v.name} re-sampled: ${head}` : `${v.name} re-sampled`);
  logRoll(node, v.name, head || '');   // #918
  if (opts?.repaintAll === false) return; // edit-mode caller swaps its own buffer
  render();
  document.querySelector(`.var-pill[data-key="${CSS.escape(key)}"]`)?.classList.add('var-rolled');
}
