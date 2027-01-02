
// Math chips: constants + operators that are tedious to type, plus the most
// common functions with a placeholder so the user types straight through.
const MATH_CHIPS = [
  { label:'π',     insert: 'π' },
  { label:'e',     insert: 'e' },
  { label:'^',     insert: '^' },
  { label:'√',     insert: '√' },
  { label:'()',    insert: el => insertAndSelect(el, '(', 'expr', ')') },
  { label:'if',    insert: el => insertAndSelect(el, 'if(', 'cond', ', then, else)') },
  { label:'? :',   insert: el => insertAndSelect(el, '', 'cond', ' ? then : else') },
  { label:'sin',   insert: el => insertAndSelect(el, 'sin(', 'x', ')') },
  { label:'cos',   insert: el => insertAndSelect(el, 'cos(', 'x', ')') },
  { label:'log',   insert: el => insertAndSelect(el, 'log(', 'x', ')') },
  { label:'abs',   insert: el => insertAndSelect(el, 'abs(', 'x', ')') },
  { label:'round', insert: el => insertAndSelect(el, 'round(', 'x', ')') },
];

// #1281 residual: the rollup reducers as click chips, so a total is built without typing a function
// name (avg/count/min/max, not just sum). Each inserts fn(prop) with `prop` selected, ready for a
// property-key chip to replace it — click sum, then click cost, and you have sum(cost), no keyboard.
const REDUCER_CHIPS = ['sum', 'avg', 'count', 'min', 'max'].map(fn =>
  ({ label: fn + '( )', title: 'Roll up a number property over the children', insert: el => insertAndSelect(el, fn + '(', 'prop', ')') }));

// Clickable chips give date math ("30 days from today", "days until the deadline") the same front door
// the reducers have (P2, #1323), reusing the existing functions, no new syntax (P5).
// asdate() wraps a number as a calendar date; the rest read as their question. Each seeds a selected
// placeholder so the next click/keystroke replaces it, exactly like the reducer + property chips.
const DATE_CHIPS = [
  { label: 'today',          title: 'Insert today (dates are numbers, so today does date math)', insert: 'today' },
  { label: 'asdate( )',      title: 'Show a number as a calendar date', insert: el => insertAndSelect(el, 'asdate(', 'today + 30', ')') },
  { label: 'daysbetween( )', title: 'Count the days from one date to another', insert: el => insertAndSelect(el, 'daysbetween(', 'today, due', ')') },
  { label: 'addmonths( )',   title: 'Shift a date by whole months', insert: el => insertAndSelect(el, 'addmonths(', 'today, 1', ')') },
];
// #1281 residual: the document's own property keys as chips, so a key is PICKED, never typed — the last
// mile of "put a number on this bullet, then total it." Replaces the `prop` placeholder a reducer chip
// leaves selected. Capped so the row never floods; empty (no chips) when the doc has no properties yet.
function propKeyChips() {
  return collectPropKeys(root).slice(0, 8).map(k =>
    ({ label: k, title: 'Insert the property ' + k, insert: el => insertAndSelect(el, '', k, '') }));
}
// #1937: the roll-up the no-syntax doors write (+ Total: sum(KEY)) as { fn, key }, else null.
function plainRollup(expr) {
  const m = /^\s*(sum)\s*\(\s*([A-Za-z_]\w*)\s*\)\s*$/.exec(String(expr ?? ''));
  return m ? { fn: m[1], key: m[2] } : null;
}
function rollupExpr(parts) { return parts.fn + '(' + parts.key + ')'; }
// The property keys on the points a child roll-up reads, current key first, each once whatever its case.
function rollupKeyChoices(children, current) {
  const keys = [];
  const add = k => { k = String(k || '').trim(); if (k && !keys.some(x => x.toLowerCase() === k.toLowerCase())) keys.push(k); };
  add(current);
  for (const c of children || []) for (const p of c.props || []) add(p.key);
  return keys;
}

function openMathDialog({ title, submitLabel, expr = '', existing = null, node = null, bare = false, fmt = null, lede = '', onResult }) {
  const saveScope = () => node ? resolveNodeScope(node, ancestorsOf(node), collectVars()) : collectVars();   // #1657
  // #946: assemble a fmt from the dialog's three format fields (or null) — thousands separators are
  // the default, so an ordinary pill needs none of these.
  const fmtOf = all => all ? parseNumFmt(all.decimals, all.prefix, all.suffix, all.sigfigs, all.time) : null;
  // #1666: a rollup that inherits h:mm opens with the box ticked, so the dialog shows what the pill does,
  // and unticking it stores { time: false } so the opt-out sticks (an empty fmt would inherit again).
  // Keyed on what the rollup WOULD inherit, so re-saving an opted-out pill keeps its opt-out.
  const inherits = !!rollupFmt(node, expr, null)?.time;
  // #1937: in Guided, the shape + Total writes is edited through a picker; the formula waits behind a disclosure.
  const plain = isGuided() && node && plainRollup(expr);
  openInsertDialog({
    icon: { fa:'fa-solid fa-calculator', fb:'🖩' },
    title, lede,
    guideId: 'math',   // #466
    submitLabel: submitLabel || 'Insert',
    fields: [
      ...(plain ? [{ key: 'rollkey', type: 'pick', front: 'expr', label: 'What to add up', options: rollupKeyChoices(node.children, plain.key),
        pick: all => plainRollup(all.expr)?.key ?? null,
        onPick: (key, inputs) => { inputs.expr.value = rollupExpr({ fn: plain.fn, key }); },
        hint: 'The property on the points below to total.' }] : []),
      {
        key: 'expr',
        label: 'Expression',
        disclose: plain && 'Edit as a formula',
        placeholder: 'e.g. 2+2, sqrt(16), 2*pi*r, x > 0 ? x : 0, c2f(20), sum(cost), words(subtree)',
        value: expr,
        chips: [...MATH_CHIPS, ...REDUCER_CHIPS, ...DATE_CHIPS, ...propKeyChips()],
        hint: 'A live calculation over variables and child points. Full reference in the concept guide.',
        // live preview rendered right below the input as the user types. Reads the other fields
        // (second arg) so the preview pill matches how it will render (value-only + number format).
        preview: (v, all) => {
          if (!v) return '';
          const vars = pillScopeAt(node, existing, collectVars());   // #1657: the pill's scope, props and position included
          const r = evalMath(expandAggExpr(v, node, vars), vars); // node → sum/avg/count(prop) preview against real children
          if (r === null) {
            const ex = expandAggExpr(v, node, vars), why = mathErrorReason(ex, vars, _varCycles, collectVars());   // doc-wide map: names "declared later" as the pill does
            const phrase = mathHabitPhrase(ex, why) || mathReasonPhrase(why, ex, mathUnknownName(ex, vars));   // #1872: name the habit, quote the name
            return `<span class="io-preview-bad">Invalid expression${phrase ? ': ' + phrase : ''}</span>`;
          }
          const f = fmtOf(all);
          // node as the host so the preview pill's own aggregation resolves too, and #1657: its
          // recompute reads the same positional vars. `{ preview: true }` strips the pill's
          // interactive chrome (#1181), which would be inert inside the very dialog that click opens.
          return withRenderContext(node, { vars: pillVarsAt(node, existing, renderVarMap) },
            () => renderMathPill('preview', { key:'preview', expr:v, result:formatMathDisplay(r, v, f), bare: !!(all && all.bare), fmt: f }, { preview: true }));
        },
      },
      {
        key: 'bare',
        type: 'checkbox',
        label: 'Show as plain text (no pill)',
        value: bare,
        hint: 'The number reads as part of the sentence. Click it to edit.',
      },
      {
        key: 'decimals',
        label: 'Decimal places',
        value: (fmt && Number.isInteger(fmt.decimals)) ? String(fmt.decimals) : '',
        placeholder: 'auto (e.g. 2 for money)',
        exclusiveWith: 'sigfigs',
        hint: 'How many digits after the point. Blank rounds automatically; big numbers always group thousands.',
      },
      {
        key: 'sigfigs',
        label: 'Significant figures',
        value: (fmt && Number.isInteger(fmt.sigfigs)) ? String(fmt.sigfigs) : '',
        placeholder: 'e.g. 3',
        hint: 'Digits that count, ignoring leading zeros. Unlike decimal places it holds across scales: 3 gives 0.0124 and 1,240. An alternative to decimal places, not an addition.',
        exclusiveWith: 'decimals',
      },
      {
        key: 'prefix',
        label: 'Prefix',
        value: (fmt && fmt.prefix) || '',
        placeholder: 'e.g. $',
      },
      {
        key: 'suffix',
        label: 'Suffix',
        value: (fmt && fmt.suffix) || '',
        placeholder: 'e.g. kg or %',
      },
      { key: 'time', type: 'checkbox', label: 'Show as hours and minutes (h:mm)', value: fmt ? !!fmt.time : inherits,
        hint: 'Reads a number of hours as a duration: 2.0833 shows as 2:05. Type durations as 1:15 in a property and they total as hours.' },
    ],
    // Save accepts what typing {= …} promotes (makeBraceArtifact's scope: doc-wide vars + props), so a
    // formula ahead of its declaration saves and then reads "declared later", as the typed one does.
    validationField: 'expr',
    validate: v => { const vars = saveScope(); return evalMath(expandAggExpr(v.expr, node, vars), vars) !== null; },
    onSubmit: v => {
      const vars = saveScope();
      const r = evalMath(expandAggExpr(v.expr, node, vars), vars);
      if (r === null) return;
      const roll = { key: existing || mathKey(), expr: v.expr, result: formatMathResult(r) };
      if (v.bare) roll.bare = true;   // absent unless on, so ordinary records stay lean
      let f = parseNumFmt(v.decimals, v.prefix, v.suffix, v.sigfigs, v.time);
      if (inherits && !v.time) f = Object.assign(f || {}, { time: false });   // #1666: the opt-out
      if (f) roll.fmt = f;            // absent unless the user set a format
      onResult(roll);
    },
  });
}

// ε: the base-column twin of the math pill's number format. The same three fields
// (Decimal places / Prefix / Suffix, copied from openMathDialog) set node.colFmt for a
// column, so a Number column can read as money/measure/percent. onSubmit routes through
// parseNumFmt → mtSetColFmt (drop-when-all-null); a live preview shows a sample number.
function openColFmtDialog(node, colIdx) {
  const cur = (node.qbase ? qbaseColList(node.qbase.cols)[colIdx]?.fmt : node.colFmt?.[colIdx]) || null;
  openInsertDialog({
    icon: { fa:'fa-solid fa-hashtag', fb:'#' },
    title: 'Number format',
    guideId: 'number-format',   // #466: deep-link the ? to the Formatting numbers guide
    submitLabel: 'Apply',
    fields: [
      {
        key: 'decimals',
        label: 'Decimal places',
        value: (cur && Number.isInteger(cur.decimals)) ? String(cur.decimals) : '',
        placeholder: 'auto (e.g. 2 for money)',
        exclusiveWith: 'sigfigs',
        hint: 'How many digits after the point. Blank rounds automatically; numbers always group thousands.',
        // live sample so the format is visible before Apply (reads all three fields via `all`).
        preview: (v, all) => {
          const f = parseNumFmt(all.decimals, all.prefix, all.suffix, all.sigfigs, all.time);
          // The class is NOT repeated here (#1184): this span renders INSIDE the div that already
          // carries it, and a second `.io-preview` would make the named group above ambiguous to
          // read, and a selector-based guard cannot tell the two apart.
          return `<span>1200 reads <strong>${escHtml(formatNumDisplay(1200, f))}</strong></span>`;
        },
      },
      {
        key: 'sigfigs',
        label: 'Significant figures',
        value: (cur && Number.isInteger(cur.sigfigs)) ? String(cur.sigfigs) : '',
        placeholder: 'e.g. 3',
        hint: 'Digits that count, ignoring leading zeros. Unlike decimal places it holds across scales: 3 gives 0.0124 and 1,240. An alternative to decimal places, not an addition.',
        exclusiveWith: 'decimals',
      },
      { key: 'prefix', label: 'Prefix', value: (cur && cur.prefix) || '', placeholder: 'e.g. $' },
      { key: 'suffix', label: 'Suffix', value: (cur && cur.suffix) || '', placeholder: 'e.g. kg or %' },
      { key: 'time', type: 'checkbox', label: 'Show as hours and minutes (h:mm)', value: !!(cur && cur.time),
        hint: 'Reads a number of hours as a duration: 2.0833 shows as 2:05. Type durations as 1:15 in a property and they total as hours.' },
    ],
    onSubmit: v => mtSetColFmt(node, colIdx, parseNumFmt(v.decimals, v.prefix, v.suffix, v.sigfigs, v.time)),
  });
}

// Edit an existing math expression in-place; re-evaluates and updates the pill.
// Re-roll a generative math pill ({= 1d6+2}): re-freeze its dice, recompute, repaint. A document edit
// like a dice re-roll — pushUndo (one Undo reverts it), markDirty, announce the new value (P4). Local
// repaint (a math pill's value is not referenced by name, so only its own point changes).
function rerollMath(node, key, _opts = {}) {
  const m = node?.math?.find(x => x.key === key);
  if (!m || !m.gen) return;
  pushUndo();
  m.rolled = freezeDiceInExpr(m.expr);
  markDirty();
  repaintNodeContent(node);
  const sc = pillScopeAt(node, key, collectVars());
  const v = evalMath(expandAggExpr(m.rolled, node, sc), sc);
  if (v !== null && Number.isFinite(v)) announce(m.expr + ' is now ' + formatMathResult(v));
}
function editMath(node, key) {
  const m = node?.math?.find(x => x.key === key);
  if (!m) return;
  const empty = firstEmptyRollup(m.expr, node, { extrema: true });
  const docTip = document.querySelector(`.math-roll[data-doc-inputs][data-key="${CSS.escape(key)}"]`)?.dataset.recipe;
  openMathDialog({
    title: 'Edit expression',
    // The pill's own reason, for whoever clicked it to find out: hover is not there on touch.
    lede: empty ? totalBesideTip(m.expr, node, empty, parentOf(node.id)) || emptyRollupTip(m.expr, node, empty) : docTip || '',
    submitLabel: 'Save',
    expr: m.expr, existing: key, node, bare: !!m.bare, fmt: m.fmt || null,
    onResult: roll => {
      Object.assign(m, { expr: roll.expr, result: roll.result });
      if (roll.bare) m.bare = true; else delete m.bare;   // reflect the toggle both ways
      if (roll.fmt) m.fmt = roll.fmt; else delete m.fmt;   // #946: reflect the format both ways
      markDirty();
      const el = repaintNodeContent(node);
      repaintComputedDependents(node.id);   // #1109: sidecar-only edit; the text gate never fires
      el?.querySelector(`.math-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('math-edited');
    },
  });
  if (!isAuditableAgg(m.expr)) return;
  const explain = document.createElement('button');   // the magnifier needs hover; this is its door on touch
  explain.type = 'button'; explain.className = 'io-btn'; explain.textContent = 'Explain'; explain.style.marginRight = 'auto';
  explain.title = 'See every point that went into this number';
  explain.addEventListener('click', () => openPillAudit(node, key));
  ioCard.querySelector('.io-foot')?.prepend(explain);
}

function pruneMath(node) {
  if (!node.math?.length) return;
  node.math = node.math.filter(m => node.text.includes(`[[math:${m.key}]]`));
}
