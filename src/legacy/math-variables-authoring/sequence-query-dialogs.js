
// Declare/edit dialog on the shared openInsertDialog harness. Validation and the
// live preview both run through parseSequence — the dialog can't write garbage.
function openSeqDialog({ title, submitLabel, name = '', def = '', onResult }) {
  openInsertDialog({
    icon: { fa: 'fa-solid fa-list-check', fb: '⇶' },
    title,
    guideId: 'sequences',   // #466; not 'sequence', which has no entry (#1144)
    submitLabel,
    fields: [
      { key: 'name', label: 'Name', placeholder: 'e.g. Flow, Pipeline, Review', value: name, required: true,
        hint: 'Shown in the / menu as this sequence\'s section.' },
      { key: 'def', label: 'States (active | done, or active | held | done)', placeholder: 'BACKLOG DOING | SHIPPED', value: def, required: true,
        preview: (v) => {
          const p = parseSequence(v);
          if (!p) return '<span class="io-preview-bad">Need states in each band of one or two “|” (e.g. BACKLOG DOING | SHIPPED, or DOING | BLOCKED | SHIPPED)</span>';
          const hf = p.heldFrom != null && p.heldFrom < p.doneFrom ? p.heldFrom : p.doneFrom;
          const chips = p.states.map((st, i) => {   // UXP-158: held states read muted, done struck
            const cls = i >= p.doneFrom ? ' todo-state-isdone' : (i >= hf ? ' ag-waiting' : '');
            return `<span class="todo-state${cls}">${escHtml(st)}</span>`;
          }).join(' ');
          const note = sequenceLint(v);   // C5: surface the whitespace state-split (P4 — never silent)
          return chips + (note ? `<div class="io-preview-note">${escHtml(note)}</div>` : '');
        },
        hint: 'Each space-separated word is its own state; left of the | is active, right of it counts as done. Add a second | for a held (blocked) band that reads as “waiting, not actionable”, like DOING | BLOCKED | SHIPPED. For a multi-word state, join the words (IN_PROGRESS).' },
    ],
    validate: (v) => !!v.name && !!parseSequence(v.def),
    onSubmit: (v) => {
      const p = parseSequence(v.def);
      if (!p) return;
      // Forward heldFrom too, or a dialog-authored `A | B | C` loses its held band (UXP-160).
      // editSeq's Object.assign(sq, result) carries it, so this covers create AND edit; editing down to
      // one pipe re-derives heldFrom === doneFrom, clearing any stale held band.
      onResult({ name: v.name, states: p.states, doneFrom: p.doneFrom, heldFrom: p.heldFrom });
    },
  });
}

// The search-operator chips shared by the query and query-base dialogs: TEACH chips that insert
// an example of each operator in the closed search vocabulary (parseSearchQuery), with the value
// part selected for editing, like every other authoring dialog's insert chips.
const QUERY_CHIPS = [
  { label:'is:',  title:'Filter by state: is:todo, is:done, is:note',        insert: el => insertAndSelect(el, 'is:', 'todo', '') },
  { label:'#tag', title:'Match a hashtag (nested tags too: #thread/torn)',   insert: el => insertAndSelect(el, '#', 'tag', '') },
  { label:'due:', title:'Filter by date: due:today, due:week, due:overdue',  insert: el => insertAndSelect(el, 'due:', 'week', '') },
  { label:'key:', title:'Match a property value',                            insert: el => insertAndSelect(el, '', 'key', ':value') },
  { label:'| OR', title:'Match either side (a spaced | is OR)',              insert: el => insertAtCaret(el, ' | ') },
];

function openQueryDialog({ title, submitLabel, expr = '', scope = '', folderOption = true,
                          folderLabel = 'Search the whole folder',
                          folderHint = 'Matches in every document of the connected folder. Other documents count as saved on disk.',
                          onResult }) {
  // 4c: the folder checkbox is offered only where the capability exists (a connected folder).
  // The preview follows the toggle live. The {roll:} door takes it too (#899; its scope
  // rides the `folder` modifier in the roll's own source text), with its own verb in the label —
  // the checkbox is shared, the wording is the caller's, so a roll never says "search".
  const offerFolder = folderOption && !!docLocation.directory;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-magnifying-glass', fb: '🔍' },
    title,
    submitLabel,
    fields: [
      { key: 'expr', label: 'Search', placeholder: 'is:todo | due:week', value: expr, required: true, chips: QUERY_CHIPS,
        preview: (v, all) => {
          if (!v.trim()) return '<span class="io-preview-bad">Type a search, like is:todo or #idea -is:done</span>';
          const useFolder = offerFolder && all?.folder;
          const { total } = useFolder ? queryRowsFolder(v, null) : queryRows(v, root, null);
          return `<span class="io-preview-ok">${total} matching point${total === 1 ? '' : 's'}${useFolder ? ' across the folder' : ''} right now</span>`;
        },
        hint: 'Any search the box accepts: words, #tag, is:todo, due:week, key:value and | for OR. The list updates itself as the document changes.' },
      ...(offerFolder ? [{
        key: 'folder', type: 'checkbox', label: folderLabel, value: scope === 'folder',
        hint: folderHint,
      }] : []),
    ],
    validate: (v) => !!v.expr.trim(),
    onSubmit: (v) => onResult(v.expr.trim(), offerFolder && v.folder ? 'folder' : undefined),
  });
}

// parseQBaseCols(text) — one column per line: 'Name: field' or just 'field' (the
// name defaults to the field). A field is 'title', a property key, or '= expr'.
// The split is skipped when the left side contains '=', so a bare ternary formula
// line ('= a > 2 ? 1 : 0') stays one field. Returns [{name, field}] or null. Pure.
function parseQBaseCols(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    const i = s.indexOf(':');
    if (i > 0 && !s.slice(0, i).includes('=') && s.slice(i + 1).trim())
      out.push({ name: s.slice(0, i).trim(), field: s.slice(i + 1).trim() });
    else out.push({ name: s, field: s });
  }
  return out.length ? out : null;
}
// table-view-proposal.md slice 3: the column picker is a front door onto the columns textarea, so
// the TEXT stays the one store and these three read and rewrite it line by line. A key matches a
// column the way queryTableRows projects one: trimmed, case-insensitive. Pure.
function qbaseColsHave(text, key) {
  const k = String(key || '').trim().toLowerCase();
  return !!k && (parseQBaseCols(text) || []).some(cd => cd.field.trim().toLowerCase() === k);
}
// Tick appends a bare `key` line (its name defaults to the key); untick drops every line projecting
// it. Every other line, a formula or a renamed column, keeps its exact text and place. Pure.
function qbaseColsToggle(text, key, on) {
  const k = String(key || '').trim();
  const lines = String(text || '').split('\n');
  if (!k || on === qbaseColsHave(text, k)) return String(text || '');
  if (on) { const kept = String(text || '').replace(/\s+$/, ''); return kept ? kept + '\n' + k : k; }
  return lines.filter(l => !qbaseColsHave(l, k)).join('\n');
}
// The keys a list-scoped base offers as checkboxes: the row shape's columns in its order, then any
// other key a row carries (dataPropKeys: a one-off `note` is still pickable, bookkeeping never is).
function listColumnKeys(kids, states) {
  const out = [], seen = new Set();
  const add = k => { const lk = String(k || '').trim().toLowerCase(); if (lk && !seen.has(lk)) { seen.add(lk); out.push(String(k).trim()); } };
  for (const p of (inferRowShape(kids, states)?.props || [])) add(p.key);
  for (const n of (kids || [])) if (n && !n.qbase) dataPropKeys(n).forEach(add);
  return out;
}

function openQBaseDialog({ title, submitLabel, expr = '', colsText = 'Title: title', sortText = '', scope, pickKeys = [], onResult }) {
  const offerList = scope !== undefined;   // editing offers the list scope; creating from / does not
  openInsertDialog({
    icon: { fa: 'fa-solid fa-magnifying-glass', fb: '\u{1F50D}' },
    guideId: 'querybase',   // #466
    title, submitLabel,
    fields: [
      { key: 'expr', label: 'Search', placeholder: 'is:todo | due:week', value: expr, required: !offerList, chips: QUERY_CHIPS,
        preview: (v, all) => {
          if (!v.trim() && all?.inList) return '<span class="io-preview-ok">Every point in this list</span>';
          if (!v.trim()) return '<span class="io-preview-bad">Type a search, like is:todo or #project -is:done</span>';
          const { total } = queryRows(v, root, null, 1);
          return `<span class="io-preview-ok">${total} matching point${total === 1 ? '' : 's'} right now</span>`;
        },
        hint: 'Any search the box accepts. The rows update themselves as the document changes.' },
      ...(offerList ? [{ key: 'inList', type: 'checkbox', label: 'Only the points in this list', value: scope === 'siblings',
        hint: 'Rows are the points beside this table, under the same parent. A search here narrows them; leave it blank for all of them.' }] : []),
      ...(pickKeys.length ? [{ key: 'pick', type: 'checks', label: 'Show as columns',
        options: pickKeys.map(k => ({ key: k, label: k })),
        checked: (k, all) => qbaseColsHave(all.cols, k),
        onToggle: (k, on, inputs) => { inputs.cols.value = qbaseColsToggle(inputs.cols.value, k, on); },
        hint: 'Tick a property to add its column, untick to remove it. The lines below change to match; formulas stay there.' }] : []),
      { key: 'cols', label: 'Columns (one per line)', type: 'textarea', value: colsText, required: true,
        placeholder: 'Title: title\ndue\nCost: = sum(cost)',
        preview: v => {
          const cols = parseQBaseCols(v);
          if (!cols) return '<span class="io-preview-bad">One column per line: title, a property key or = a formula</span>';
          return cols.map(cd => `<span class="todo-state">${escHtml(cd.name)}</span>`).join(' ');
        },
        hint: 'Each line is a column: "title" shows the point (clickable), a property key like due or cost shows that value, and "= formula" computes per point (rollups like sum(cost) work). Put "Name:" in front to label a column.' },
      // SV-2: sort as config — a column name, optionally with desc. Blank = document order.
      { key: 'sort', label: 'Sort rows (optional)', placeholder: 'Due desc', value: sortText,
        preview: (v, all) => {
          const cols = parseQBaseCols(all?.cols ?? '');
          if (!v.trim()) return '<span class="io-preview-ok">Document order</span>';
          if (!cols) return '<span class="io-preview-bad">Fix the columns first</span>';
          const srt = parseQBaseSort(v, cols);
          if (srt === undefined) return '<span class="io-preview-bad">No column by that name. Use a column label or field from above.</span>';
          const cd = qbaseColList(cols)[srt.col];
          return `<span class="io-preview-ok">Sorted by ${escHtml((cd.name || cd.field).trim())}, ${srt.dir === 'desc' ? 'descending' : 'ascending'}</span>`;
        },
        hint: 'A column from above, plus desc for high-to-low: "Due desc", "cost". Formula columns sort too. Blank keeps document order.' },
    ],
    validate: v => (!!v.expr.trim() || (offerList && !!v.inList)) && !!parseQBaseCols(v.cols)
      && parseQBaseSort(v.sort, parseQBaseCols(v.cols)) !== undefined,
    onSubmit: v => { const cols = parseQBaseCols(v.cols); onResult(v.expr.trim(), cols, parseQBaseSort(v.sort, cols), offerList && v.inList ? 'siblings' : undefined); },
  });
}

// #1707: the columns textarea has no format syntax, so a Save re-parses columns without one. Carry
// each column's format over by field (a rename or a move keeps it; a new column starts plain). Pure.
function qbaseCarryFmt(oldCols, cols) {
  const norm = f => String(f || '').replace(/\s+/g, ' ').trim();
  return cols.map(cd => {
    const was = (oldCols || []).find(o => o && o.fmt && norm(o.field) === norm(cd.field));
    return was ? { ...cd, fmt: was.fmt } : cd;
  });
}
function editQBase(node) {
  if (!node?.qbase) return;
  const cur = node.qbase.sort;
  const curList = qbaseColList(node.qbase.cols);
  openQBaseDialog({
    title: 'Edit query base', submitLabel: 'Save',
    expr: node.qbase.expr,
    colsText: node.qbase.cols.map(cd => (cd.name && cd.name !== cd.field) ? `${cd.name}: ${cd.field}` : cd.field).join('\n'),
    sortText: cur && curList[cur.col] ? `${(curList[cur.col].name || curList[cur.col].field).trim()}${cur.dir === 'desc' ? ' desc' : ''}` : '',
    scope: node.qbase.scope || '',
    pickKeys: node.qbase.scope === 'siblings' ? listColumnKeys(parentOf(node.id)?.children, knownStates(root)) : [],
    onResult: (expr, cols, sort, scope) => {
      const next = { expr, cols: qbaseCarryFmt(node.qbase.cols, cols),
        ...(node.qbase.showAll ? { showAll: true } : {}),
        ...(sort ? { sort } : {}),
        ...(scope ? { scope } : {}) };
      if (JSON.stringify(next) === JSON.stringify(node.qbase)) return;   // an unchanged Save is no undo step
      pushUndo();   // #1691: a Save (the column ticks land here) is its own undo step
      node.qbase = next;
      markDirty(); refreshTable(node);
    },
  });
}

// Variable base: turn a base's rows into document variables (bases-direction §7b). The
// dialog is the one config surface — an optional namespace name plus a live preview of
// every addressable name (P4: nothing silently unreachable or mysteriously renamed).
const VARBASE_PREVIEW_CAP = 12;
function varBasePreviewHtml(node, name) {
  const p = varBasePreview(node, name, collectVars());
  if (!p.names.length) {
    return '<span class="io-preview-bad">No rows project yet. The first column holds each row\'s name; every other column becomes Row.Column.</span>';
  }
  const shown = p.names.slice(0, VARBASE_PREVIEW_CAP);
  let h = shown.map(n => {
    const val = n.val === undefined ? '?' : formatVarValue(n.val);
    return `<span class="todo-state${n.ok ? '' : ' todo-state-isheld'}" title="${escQ(n.kind)}">${escHtml(n.name)} = ${escHtml(String(val))}</span>`;
  }).join(' ');
  if (p.names.length > shown.length) h += ` <span class="io-preview-ok">and ${p.names.length - shown.length} more</span>`;
  for (const w of p.warnings.slice(0, 6)) h += `<div class="io-preview-bad">${escHtml(w)}</div>`;
  if (p.warnings.length > 6) h += `<div class="io-preview-bad">and ${p.warnings.length - 6} more warnings</div>`;
  return h;
}
function openVarBaseDialog(node) {
  if (!node || node.type !== 'base' || node.qbase) return;
  const on = !!node.varbase;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-dollar-sign', fb: '$' },
    guideId: 'varbase',
    title: on ? 'Variable names' : 'Use rows as variables',
    submitLabel: on ? 'Save' : 'Turn on',
    fields: [
      { key: 'name', label: 'Base name (optional)', placeholder: 'e.g. Monsters',
        value: node.varbase?.name || '',
        preview: v => varBasePreviewHtml(node, v),
        hint: 'Each row becomes variables you can use anywhere: {Orc.HP} in text, {= Orc.HP + 5} in math. A cell starting with = computes (it can reference other variables); a number is a number; anything else is text. For a rolled, re-rollable value, make the cell a pill: type {2d6} in it and click the pill to re-roll. Naming the base puts every row under that name, like Monsters.Orc.HP, and lets you total a column with {= sum(Monsters.HP)}.' },
    ],
    onSubmit: v => {
      pushUndo();
      node.varbase = { name: varBaseName(v.name) || undefined };
      markDirty();
      refreshTable(node);
      flashHint(on ? 'Variable names updated.' : 'Rows now declare variables. Use them like {Orc.HP} or {= Orc.HP + 5}.');
    },
  });
}

// Create a query base at a point, mirroring createBaseAt's non-destructive rule:
// an empty point becomes the query base in place; a content-bearing point keeps
// its text and the base lands as the next sibling.
function qbaseCreateAt(nodeId, expr, cols, sort = null) {
  const node = nodeById(nodeId); if (!node) return;
  if (activeContentId === nodeId)
    document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`)?.blur();
  pushUndo();
  const cfg = { expr, cols, ...(sort ? { sort } : {}) };
  if (!node.text.trim()) {
    node.text = ''; node.type = 'base'; node.checked = false; node.qbase = cfg;
    markDirty(); render(); focusNode(nodeId); return;
  }
  const parent = parentOf(nodeId); if (!parent) { markDirty(); render(); return; }
  const idx = parent.children.findIndex(k => k.id === nodeId);
  const base = mkNode('', 'base'); base.qbase = cfg;
  parent.children.splice(idx + 1, 0, base);
  nodeMap.set(base.id, base); parentMap.set(base.id, parent);
  markDirty(); render(); focusNode(base.id);
}

// table-view-proposal.md slice 1: a list's table view is a query base that reads the points beside
// it (scope 'siblings'), inserted as the list's FIRST point (the "total on top, list beneath" shape),
// so it shows in the outline and when zoomed into the list, and travels with the list. One undo.
function createListTableView(list, cols) {
  if (!list || !Array.isArray(list.children) || !cols) return;
  document.querySelector('.node-content[data-editing]')?.blur();   // commit an open point first
  pushUndo();
  const base = mkNode('', 'base');
  base.qbase = { expr: '', cols, scope: 'siblings' };
  list.children.unshift(base);
  nodeMap.set(base.id, base); parentMap.set(base.id, list);
  list.collapsed = false;
  markDirty(); render(); focusNode(base.id);
  flashHint('Showing these points as a table view. Edit a value in it and the point changes too.');
}

function editQuery(node, key) {
  const q = node?.query?.find(x => x.key === key);
  if (!q) return;
  openQueryDialog({
    title: 'Edit query',
    submitLabel: 'Save',
    expr: q.expr,
    scope: q.scope || '',
    onResult: (expr, scope) => {
      q.expr = expr;
      if (scope) q.scope = scope; else delete q.scope;   // 4c: reflect the toggle both ways
      markDirty();
      // repaint the host point so the new results show; in edit mode it unfolds to {query: expr} text
      // (LEAN FLOOR: query is inline-editable), reflecting the just-saved expr.
      const content = document.querySelector(`.node-content[data-id="${CSS.escape(node.id)}"]`);
      if (content) content.innerHTML = content.dataset.editing ? editModeHTML(node) : renderContentHTML(node);
      else render();
    },
  });
}

function editSeq(node, key) {
  const sq = node?.seq?.find(x => x.key === key);
  if (!sq) return;
  openSeqDialog({
    title: 'Edit sequence',
    submitLabel: 'Save',
    name: sq.name, def: seqDefString(sq),
    onResult: (result) => {
      Object.assign(sq, result);
      markDirty();
      repaintNodeContent(node);
    },
  });
}
