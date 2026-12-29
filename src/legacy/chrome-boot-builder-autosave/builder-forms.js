
// ─── builder embedded forms ──────────────────────────────────────────────────
// Commands that need a dialog get a mini-form rendered in the builder's right
// pane instead. The form replaces the GUIDE entry. On submit: strips the trigger
// text, inserts/applies the result, and closes the builder.

const BUILDER_FORMS = {
  // @link: URL + display text
  'link': { fields: [
    { name:'url', label:'URL', type:'text', required:true },
    { name:'text', label:'Display text', type:'text' },
  ], insert: vals => '[' + (vals.text || vals.url) + '](' + vals.url + ')' },
  // @image: URL + alt text + width (#992). The width modes live on the markdown title field;
  // the SELECT here is the door (P2-3: no syntax-only capability), and its options are the
  // literal title keywords, so using the form teaches the syntax. `point` is the default and
  // emits no title at all, keeping the plain insert unchanged.
  'image': { fields: [
    { name:'url', label:'Image URL', type:'text', required:true },
    { name:'alt', label:'Alt text', type:'text' },
    { name:'width', label:'Width', type:'select', options:['point','wide','full'] },
    { name:'scale', label:'Scale (of the point width)', type:'select', options:['','50%','75%','100%','125%','150%','200%'] },
  ], insert: vals => {
    const w = (vals.width && vals.width !== 'point') ? vals.width : '';
    const sc = String(vals.scale || '').trim();
    const t = [w, sc].filter(Boolean).join(' ');
    return '![' + (vals.alt || '') + '](' + vals.url + (t ? ' "' + t + '"' : '') + ')';
  } },
  // @table: rows × cols number inputs (insert path only; /table uses slash-menu size picker)
  '@table': { fields: [
    { name:'rows', label:'Rows', type:'number', min:1, max:8 },
    { name:'cols', label:'Columns', type:'number', min:1, max:8 },
  ], block: true, insert: vals => starterTableText(+(vals.rows||3), +(vals.cols||3)) },
  // @convert: amount + from/to units → a live {= convert()} math pill (built-in units, or /units-defined).
  // An unknown unit resolves to null → the existing #ERR pill (P4), so no client-side validation here.
  'convert': { fields: [
    { name:'amount', label:'Amount', type:'number', required:true },
    { name:'from', label:'From unit', type:'text', required:true, placeholder:'km' },
    { name:'to', label:'To unit', type:'text', required:true, placeholder:'mi' },
  ], insert: vals => '{= convert(' + (vals.amount || '0') + ', ' + String(vals.from).trim() + ', ' + String(vals.to).trim() + ')}' },
  // @meter: value/max (each a literal, a child-property name, a {var} ref, or a live expression like
  // words(subtree)) + a style. max blank → out of 100. Style is a SELECT, not free text: an unknown
  // trailing word invalidates the whole meter (parseMeter → null → {meter?}), so it must be
  // constrained. Surfaces the prop/var-backed forms, the writing-goal expression form, and the seven
  // icon styles.
  'meter': { fields: [
    { name:'value', label:'Value', type:'text', required:true, placeholder:'8, hp, or words(subtree)' },
    { name:'max', label:'Max (blank = out of 100)', type:'text', placeholder:'12, hpmax, or a goal like 1000' },
    { name:'style', label:'Style', type:'select', options:['bar','dots','boxes','hearts','skulls','stars','shields','droplets'] },
  ], insert: vals => {
    const v = String(vals.value).trim();
    const m = String(vals.max || '').trim();
    const s = (vals.style && vals.style !== 'bar') ? ' ' + vals.style : '';
    return '{meter: ' + v + (m ? '/' + m : '') + s + '}';
  } },
};

function builderFormConfig(cmd) {
  if (!cmd || cmd.type === 'callable') return null;
  return Object.hasOwn(BUILDER_FORMS, cmd.id) ? BUILDER_FORMS[cmd.id] : BUILDER_FORMS['@' + cmd.id];
}

function saveBuilderDraft(pane) {
  const cmd = _builderFormCmd;
  const cfg = builderFormConfig(cmd);
  if (!cfg || !pane.querySelector('.builder-form')) return;
  const values = {};
  for (const field of cfg.fields) {
    const value = pane.querySelector('[data-bf="' + field.name + '"]')?.value.trim();
    if (value) values[field.name] = value;
  }
  if (Object.keys(values).length) _builderFormDrafts[cmd.id] = values;
  else delete _builderFormDrafts[cmd.id];
  _builderFormCmd = null;
}

function showBuilderForm(cmd, pane) {
  const cfg = builderFormConfig(cmd);
  if (!cfg) return false;
  let html =
    '<div class="builder-form">' +
      '<div class="builder-form-title">' + escHtml(cmd.label) + '</div>' +
      '<div class="builder-form-desc">' + escHtml(cmd.desc || '') + '</div>';
  for (const f of cfg.fields) {
    const fid = 'bf-' + f.name;   // associate <label for> ↔ <input id> so the field is named (P3-1)
    // A `select` field constrains the value to a fixed option set (e.g. meter style, where a free-text
    // typo would invalidate the whole pill). Reads back through the same [data-bf]/.value path as an
    // input, so builderFormApply and the UXP-180 draft-save need no change.
    const control = f.type === 'select'
      ? '<select class="builder-field-input" id="' + fid + '" data-bf="' + f.name + '"' + (f.required ? ' aria-required="true"' : '') + '>' +
          (f.options || []).map(o => '<option value="' + escAttr(o) + '">' + escHtml(o) + '</option>').join('') +
        '</select>'
      : '<input class="builder-field-input" id="' + fid + '" type="' + (f.type || 'text') + '" placeholder="' + escAttr(f.placeholder || f.label) + '" data-bf="' + f.name + '"' + (f.required ? ' aria-required="true" required' : '') + '>';
    html += '<div class="builder-field io-field">' +
      '<label class="builder-field-label" for="' + fid + '">' + escHtml(f.label) + (f.required ? ' <span class="builder-field-req" aria-hidden="true">*</span>' : '') + '</label>' +
      control +
    '</div>';
  }
  html += '<div class="builder-form-actions">' +
    '<button class="builder-form-cancel io-btn" type="button">Cancel</button>' +
    '<button class="builder-form-submit io-btn primary" type="button">Insert</button>' +
  '</div></div>';
  pane.innerHTML = html;
  // Focus first input
  const first = pane.querySelector('.builder-field-input');
  if (first) first.focus();
  _builderFormCmd = cmd;
  // UXP-180: pre-populate fields from saved drafts
  const drafts = _builderFormDrafts[cmd.id];
  if (drafts) {
    for (const f of cfg.fields) {
      if (drafts[f.name] !== undefined) {
        const input = pane.querySelector('[data-bf="' + f.name + '"]');
        if (input) input.value = drafts[f.name];
      }
    }
  }
  // Submit handler
  pane.querySelector('.builder-form-submit').addEventListener('click', () => builderFormApply(cmd, pane));
  pane.querySelector('.builder-form-cancel').addEventListener('click', () => {
    saveBuilderDraft(pane);
    renderBuilderPane(cmd);
    // #1877: the form held focus and is gone now, so hand it to the builder search, as the form's cancel does
    const searchEl = ioCard.querySelector('.builder-search');
    if (searchEl && searchEl.isConnected) focusOnOpen(searchEl, ioCard);
  });
  return true;
}

function builderFormApply(cmd, pane) {
  const cfg = builderFormConfig(cmd);
  if (!cfg) return;
  const vals = {};
  for (const f of cfg.fields) {
    const el = pane.querySelector('[data-bf="' + f.name + '"]');
    const v = (el?.value || '').trim();
    if (f.required && !v) return refuseDialogSave(el, 'Not inserted. ' + f.label + ' is required.');
    vals[f.name] = v;
  }
  const st = builderState;
  const node = nodeById(st.nodeId);
  if (!node || !st.content) { closeBuilder(); return; }
  const result = cfg.insert(vals);
  // Cut the trigger from node.text, never from the DOM (builderSpliceText), then insert as every @ command does.
  node.text = stripTriggerRun(builderSpliceText(node), builderSpliceOffset(node, st.offset), st.query.length).text;
  st.content.innerHTML = editModeHTML(node);
  markDirty();
  heldPlace = st;
  closeBuilder();
  (cfg.block ? applyBlockInsertion : applyInlineInsertion)(st.nodeId, st.offset, result);
}
