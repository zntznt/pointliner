
import { tblfmGetAssign, tblfmSetAssign, mtBuildAggFormula, mtHasFooter, mtColAggKind, aggKindLabel } from '../../core/table-assignments.mjs';

// Pure (#1584): the text a base holds once colIdx (0-based) totals with `fn`. Adds/removes the
// footer row as needed and rewrites the #+TBLFM line; node is only read. mtApplyAggregate is its
// DOM door (undo, recompute, repaint, focus, the sentence), so the test of this is the test of
// what Calculate writes.
function mtAggregateText(node, colIdx, fn) {
  const col1 = colIdx + 1;
  const tblfm = extractTblfm(node.text);
  const newTblfm = mtBuildAggFormula(tblfm, col1, fn);
  const model = mtModel(node);
  if (!mtHasFooter(tblfm) && mtHasFooter(newTblfm)) {
    model.rows.push(Array(model.aligns.length).fill(''));
  } else if (mtHasFooter(tblfm) && !mtHasFooter(newTblfm) && model.rows.length > 2) {
    model.rows.pop();
  } else if (fn === 'none' && mtHasFooter(tblfm) && mtHasFooter(newTblfm)) {
    // Footer row stays (other columns still have aggregates) — blank the cleared
    // column's total cell so no stale computed value lingers as a literal.
    model.rows[model.rows.length - 1][colIdx] = '';
  }
  return serializeTable(model) + (newTblfm ? '\n#+TBLFM: ' + newTblfm : '');
}
// Apply an aggregate function to colIdx (0-based); calls mtRecompute + refreshTable to show
// computed values.
function mtApplyAggregate(node, colIdx, fn) {
  pushUndo();   // #1387: a base reshape is one undo step
  const label = mtColLabel(mtModel(node), colIdx);   // the header row, which a total never moves
  node.text = mtAggregateText(node, colIdx, fn);
  markDirty();
  mtRecompute(node);
  refreshTable(node);
  mtFocusCell(node, 0, colIdx);   // #1400: stay on the column you totalled
  flashHint(baseStructMessage('col-agg', { label, n: colIdx + 1,
    agg: fn === 'none' ? '' : fn[0].toUpperCase() + fn.slice(1) }));
}

// Set (or clear, when expr is empty) one TBLFM assignment and recompute (UXP-3
// Part B apply path). lhs is the canonical Org target ('$3' column, '@2$3' cell).
// Footer-row management stays with Calculate — this path never adds/removes rows.
function mtSetFormula(node, lhs, expr) {
  pushUndo();   // #1387: a base reshape is one undo step
  const tblfm = extractTblfm(node.text);
  const newTblfm = tblfmSetAssign(tblfm, lhs, expr);
  const model = mtModel(node);
  node.text = serializeTable(model) + (newTblfm ? '\n#+TBLFM: ' + newTblfm : '');
  markDirty();
  mtRecompute(node);
  refreshTable(node);
  flashHint((expr || '').trim() ? `Formula set: ${lhs} = ${expr.trim()}` : `Formula cleared (${lhs})`);
}

// The formula dialog (UXP-3 Part B): authors one column/cell formula with the
// reference picker as chips — each column by NAME inserts its `$N`, plus the
// relative forms — and a live computed preview of the target cell. The raw
// `#+TBLFM:` line (markdown edit) stays the power path. disp = {r, c} model
// coordinates of the cell whose computed value the preview shows.
function openFormulaDialog(node, lhs, kindLabel, disp) {
  const cur = tblfmGetAssign(extractTblfm(node.text), lhs);
  const model = mtModel(node);
  const colChips = model.rows[0].map((nm, i) => ({
    label: (nm || '').trim() ? `${(nm || '').trim()} $${i + 1}` : `$${i + 1}`,
    insert: `$${i + 1}`,
  }));
  const col1 = disp.c + 1;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-calculator', fb: '=' },
    guideId: 'math',   // #466
    title: `${kindLabel} formula for ${lhs}`,
    submitLabel: cur != null ? 'Save' : 'Set formula',
    fields: [{
      key: 'expr',
      label: 'Expression',
      placeholder: 'e.g. $1*$2, vsum(@2$' + col1 + '..@-1$' + col1 + '), $2+tax',
      value: cur || '',
      chips: [...colChips,
        { label: 'cell above @-1', insert: `@-1$${col1}` },
        { label: 'row № @#', insert: '@#' },
      ],
      hint: 'A column or row formula for this table. References like $N and @R$C are in the concept guide. Leave empty to clear the formula.',
      preview: src => {
        src = (src || '').trim();
        if (!src) return cur != null ? '<span class="io-preview-bad">Empty. Saving clears this formula</span>' : '';
        const probe = tblfmSetAssign(extractTblfm(node.text), lhs, src);
        const rows = computeTable(model, probe, collectVars());
        const val = rows[disp.r] ? rows[disp.r][disp.c] : '';
        const bad = /^#ERR/.test(val);
        return `<span class="${bad ? 'io-preview-bad' : ''}">${escHtml(lhs)} = ${escHtml(val)}</span>`;
      },
    }],
    onSubmit: v => mtSetFormula(node, lhs, v.expr),
  });
}
