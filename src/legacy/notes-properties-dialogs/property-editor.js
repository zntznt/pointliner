
// A claimed key or an IME candidate belongs to the field, not the dialog.
function onDialogCommandKey(target, act) {
  target.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    act(e);
  });
}

// Properties editor dialog — opens from bullet menu or chip click.
function openPropsDialog(nodeId, targets = null, focusKey = null) {
  const node = targets ? targets[0] : nodeById(nodeId);
  if (!node) return;
  const applyList = targets || [node];
  // Reserved properties (due/start → Schedule dialog; check → Check dialog;
  // aliases → Aliases dialog; repeat → Schedule dialog) are managed by their own
  // editors, not here — hide them from the generic editor and merge them back
  // untouched on save.
  const reserved = k => DATE_KEYS.has(k) || k === CHECK_KEY || k === ALIAS_KEY || k === REPEAT_KEY || TIMESTAMP_KEYS.has(k);
  // bulk over many points: start blank — what you type is merged onto every point.
  // single point: prefill its own (non-reserved) props for editing.
  let props = applyList.length > 1 ? [{ key: '', val: '' }]
    : (node.props || []).filter(p => !reserved(p.key.trim().toLowerCase())).map(p => ({ key: p.key, val: p.val }));
  if (!props.length) props.push({ key: '', val: '' });   // #948: always show one empty row (a type/paste target, not an empty void)
  const reservedProps = (node.props || []).filter(p => reserved(p.key.trim().toLowerCase()));

  // UXP-247: shell owns head, footer, cancel and the globals. The body stays a repeating key/value
  // row list, a shape no field vocabulary expresses.
  const _pKey = 'props-dialog:' + (targets ? applyList.map(t => t.id).join(',') : nodeId);
  const _shell = openDialogShell({
    icon: PROPS_ICON, title: 'Properties', guideId: 'properties',
    draftKey: _pKey, seeds: { rows: JSON.stringify(props) },
  });

  const list = document.createElement('div'); list.className = 'props-list';
  ioCard.appendChild(list);

  // UXP-246: this editor's content is a ROW LIST, not fixed fields, so the draft carries the rows
  // serialized. Wired before the first renderRows() so a restored list is what gets painted.
  _shell.wireDraft(
    () => ({ rows: JSON.stringify(props) }),
    v => { try { const r = JSON.parse(v.rows); if (Array.isArray(r) && r.length) props = r; } catch (_) {} });

  function renderRows(focusLast = false) {
    list.innerHTML = '';
    // #1281: native <datalist> of keys already used in the doc, so rows reuse ONE key (`cost`, not
    // cost/Cost/price) — otherwise a {= sum(cost)} silently misses the odd row.
    const dl = document.createElement('datalist'); dl.id = 'propkey-suggest';
    for (const k of collectPropKeys(root)) { const o = document.createElement('option'); o.value = k; dl.appendChild(o); }
    list.appendChild(dl);
    props.forEach((p, i) => {
      const wrap = document.createElement('div'); wrap.className = 'props-row-wrap';
      const row = document.createElement('div'); row.className = 'props-list-row';
      const keyIn = document.createElement('input');
      keyIn.className = 'props-input key-in'; keyIn.type = 'text';
      keyIn.placeholder = 'key'; keyIn.value = p.key;
      keyIn.setAttribute('list', 'propkey-suggest');
      keyIn.setAttribute('aria-label', 'Property key');
      keyIn.addEventListener('input', () => { props[i].key = keyIn.value; });
      onDialogCommandKey(keyIn, e => { if (e.key === 'Enter') { e.preventDefault(); valIn.focus(); } });
      // #948: paste a multi-line `key: value` block into the key field to add several at once (a stat
      // block, a line-item set). A single-line paste falls through to the normal input.
      keyIn.addEventListener('paste', e => {
        const txt = e.clipboardData?.getData('text') || '';
        if (!/\r?\n/.test(txt)) return;                       // one line → ordinary paste
        const parsed = parsePropLines(txt);
        if (!parsed.length) return;                           // nothing key:value-shaped → ordinary paste
        e.preventDefault();
        if (!props[i].key && !props[i].val) props.splice(i, 1);   // drop the empty row we pasted into
        props.push(...parsed);
        renderRows(true);
      });
      const sep = document.createElement('span'); sep.className = 'props-list-sep'; sep.textContent = ':';
      const valIn = document.createElement('input');
      valIn.className = 'props-input val-in'; valIn.type = 'text';
      valIn.placeholder = 'value'; valIn.value = p.val;
      valIn.setAttribute('aria-label', 'Property value');
      valIn.addEventListener('input', () => { props[i].val = valIn.value; });
      onDialogCommandKey(valIn, e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (i === props.length - 1) { props.push({ key: '', val: '' }); renderRows(true); }
          else list.querySelectorAll('.props-list-row')[i + 1]?.querySelector('.key-in')?.focus();
        }
      });
      const del = document.createElement('button');
      del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' });
      del.setAttribute('aria-label', 'Remove property');
      del.addEventListener('click', () => { props.splice(i, 1); renderRows(); });
      row.append(keyIn, sep, valIn, del);
      wrap.appendChild(row);
      list.appendChild(wrap);
    });
    if (focusLast) {
      requestAnimationFrame(() => list.querySelector('.props-row-wrap:last-child .key-in')?.focus());
    }
  }
  renderRows();

  const addBtn = document.createElement('button');
  addBtn.className = 'io-btn'; addBtn.type = 'button';
  addBtn.style.cssText = 'margin-bottom:12px;display:flex;align-items:center;gap:6px;font-size:var(--fs-sm);padding:5px 11px';
  setIcon(addBtn, { fa: 'fa-solid fa-plus', fb: '+' });
  addBtn.append(document.createTextNode(' Add property'));
  addBtn.addEventListener('click', () => { props.push({ key: '', val: '' }); renderRows(true); });
  ioCard.appendChild(addBtn);

  // #948: teach the batch-paste path (a stat block / line-item set in one go)
  const tip = document.createElement('div');
  tip.className = 'props-tip'; tip.style.cssText = 'font-size:var(--fs-xs);color:var(--muted);margin:-6px 0 12px';
  tip.textContent = 'Tip: paste a list of "key: value" lines to add several at once.';
  ioCard.appendChild(tip);

  const errDiv = document.createElement('div');
  errDiv.style.cssText = 'display:none;color:var(--bad);font-size:var(--fs-xs);padding-bottom:8px';
  nameFieldPreview(errDiv, 'Properties');   // a named region, not loose text (#1506)
  ioCard.appendChild(errDiv);

  _shell.mountFooter([
    { key: 'cancel', role: 'dismiss', label: 'Cancel' },
    { key: 'save', role: 'commit', label: 'Save', onClick: () => save() },
  ]);

  function save() {
    const cleaned = props.map(p => ({ key: p.key.trim(), val: p.val.trim() })).filter(p => p.key);
    const badIdx = props.findIndex(p => DATE_KEYS.has(p.key.trim().toLowerCase()) && p.val.trim() && parseDueDate(p.val.trim()) === null);
    if (badIdx >= 0) {
      // Announce the refusal too, naming the offending KEY: this dialog can hold several date
      // properties and "not a valid date" alone does not say which one (#1506).
      const badKey = (props[badIdx].key || '').trim() || 'date';
      errDiv.textContent = 'Not a valid date. ' + dateFormsHint();
      errDiv.style.display = '';
      return refuseDialogSave(list.querySelectorAll('.val-in')[badIdx],
        `Not saved. The ${badKey} value is not a valid date. ` + dateFormsHint());
    }
    errDiv.style.display = 'none';
    for (const el of list.querySelectorAll('.val-in')) markFieldInvalid(el, false);   // #1506: the refusal is over
    pushUndo();
    if (applyList.length === 1) {
      // single point: the dialog showed its full prop set, so replace wholesale.
      // merge the preserved reserved props (dates + check) back; a reserved key typed
      // into the generic editor overrides the preserved one (kept = those NOT re-typed)
      const typed = new Set(cleaned.filter(p => reserved(p.key.toLowerCase())).map(p => p.key.toLowerCase()));
      const keptReserved = reservedProps.filter(p => !typed.has(p.key.toLowerCase()));
      node.props = [...keptReserved, ...cleaned];
    } else {
      // bulk: the points have differing props, so MERGE — set the keys typed here on
      // every point, leaving each point's other (untouched) props alone. An empty value
      // removes that key. (The dialog started blank for bulk, so `cleaned` is only what
      // the user entered.)
      const setKeys = new Set(cleaned.map(p => p.key.toLowerCase()));
      for (const t of applyList) {
        const kept = (t.props || []).filter(p => !setKeys.has(p.key.trim().toLowerCase()));
        t.props = [...kept, ...cleaned.filter(p => p.val !== '')];
      }
    }
    delete _insertDrafts[_pKey];   // UXP-246: committed
    markDirty(); render(); closeIo();
    // #519: after the render, if a numeric property just became rollup-able (a sibling or
    // child shares it), nudge once that {= sum(key)} can total it. Single-point edits only
    // (a bulk edit is a different intent); Guided-only + once-ever enforced inside.
    if (applyList.length === 1) for (const p of cleaned) maybeNudgeSum(node, p.key);
  }
  requestAnimationFrame(() => {
    // #1777: a value chip opens on ITS value (chips carry the key lowercased), the thing it was clicked to change
    const at = focusKey ? props.findIndex(p => p.key.trim().toLowerCase() === focusKey) : -1;
    const val = at >= 0 && list.querySelectorAll('.val-in')[at];
    if (val) { val.focus(); val.select(); }
    else if (!props.length) addBtn.focus();
    else list.querySelector('.props-input')?.focus();
  });
}
