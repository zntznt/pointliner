
// Does EVERY non-empty cell in this column read as a number? The gate Sort gates its
// numeric comparison on. Deliberately all-or-nothing: one word in the column and the
// whole column sorts as text, where alphabetical is the defensible answer.
function colIsNumeric(rows, col, lastDataRow) {
  let seen = 0;
  for (let i = 1; i <= lastDataRow; i++) {
    const v = (rows[i] || [])[col];
    if ((v == null ? '' : String(v)).trim() === '') continue;
    if (readNumber(v) === null) return false;
    seen++;
  }
  return seen > 0;
}

// Apply TBLFM formulas to a table model, returning a new rows grid with every
// formula target replaced by its computed display value ('#ERR (reason)' on
// cycle / bad ref / non-numeric / invalid).
function computeTable(model, tblfm, vars = {}) {
  const rows = (model.rows || []).map(r => r.slice());
  const nrows = rows.length, ncols = rows[0] ? rows[0].length : 0;
  const dims = { nrows, ncols };

  // target cell "r,c" → expr. Column formulas skip the header (data rows = 1…).
  // Org rule: field formulas take precedence over column/row formulas regardless of
  // source order, so apply col/row first and let field formulas override in a 2nd pass
  // (the footer-total idiom: `$4=$2*$3 :: @>$4=vsum(…)` overrides just the total cell).
  const fmap = new Map();
  const fieldFormulas = [];
  for (const f of parseTblfm(tblfm, dims)) {
    const t = f.target;
    if (t.kind === 'col') { for (let r = 1; r < nrows; r++) fmap.set(r + ',' + t.col, f.expr); }
    else if (t.kind === 'row') { for (let c = 0; c < ncols; c++) fmap.set(t.row + ',' + c, f.expr); }
    else if (t.kind === 'field') fieldFormulas.push(f);
  }
  for (const f of fieldFormulas) fmap.set(f.target.row + ',' + f.target.col, f.expr);

  const memo = new Map();      // "r,c" -> number | null | ERR_OWN | ERR_UP
  const stack = new Set();     // targets currently evaluating (cycle detection)
  // Two error sentinels so the output loop can distinguish source vs. propagated errors
  // even when a dependent cell was memoized before the output loop reached it.
  // ERR_OWN: this cell's formula itself returned null/non-finite (e.g. bad ref).
  // ERR_UP:  this cell's formula threw UPSTREAM — it referenced an already-errored cell.
  const ERR_OWN = Object.create(null);
  const ERR_UP  = Object.create(null);
  // #1742: ERR_NN: this cell's formula read a literal cell holding a word. Blank stays null (read as
  // 0, Org's rule for EMPTY fields); a word is not empty, so it errors as a property rollup does (#809).
  const ERR_NN  = Object.create(null);
  const NON_NUM = Object.create(null);   // a literal cell's own value: non-empty, not a number
  const isErrCell = v => v === ERR_OWN || v === ERR_UP || v === ERR_NN;
  const literal = (r, c) => readNumber(rows[r] && rows[r][c]);   // #1469: shared with Sort
  function valueAt(r, c) {
    if (r < 0 || c < 0 || r >= nrows || c >= ncols) return null;
    const key = r + ',' + c;
    if (memo.has(key)) return memo.get(key);
    if (!fmap.has(key)) {
      const v = literal(r, c) ?? (String(rows[r][c] ?? '').trim() ? NON_NUM : null);
      memo.set(key, v); return v;
    }
    if (stack.has(key)) throw new Error('CYCLE');
    stack.add(key);
    let v;
    try {
      v = evalOrgFormula(fmap.get(key), { row: r, col: c });
    } catch (err) {
      // Memoize upstream errors so later refs to this cell skip recomputation.
      if (err && err.message === 'UPSTREAM') memo.set(key, ERR_UP);
      if (err && err.message === 'NONNUM') { memo.set(key, ERR_NN); return ERR_NN; }
      throw err;
    } finally { stack.delete(key); }
    // A formula cell returning null or non-finite is itself the error source.
    // Blank literal cells stay null (Org convention: read as 0).
    if (v === null || !isFinite(v)) { memo.set(key, ERR_OWN); return ERR_OWN; }
    memo.set(key, v);
    return v;
  }

  function rangeValues(rangeStr, ctx) {
    const [aTok, bTok] = rangeStr.split('..');
    const a = parseOrgRef(aTok, ctx, dims), b = parseOrgRef(bTok, ctx, dims);
    if (!a || !b) return [];
    const vals = [];
    for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r++)
      for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c++) {
        const v = valueAt(r, c);
        if (isErrCell(v)) throw new Error('UPSTREAM'); // never sum around an errored cell
        if (v === NON_NUM) throw new Error('NONNUM');  // #1742: nor around a word
        if (v !== null) vals.push(v);       // Org suppresses empty fields in ranges
      }
    return vals;
  }

  function aggregate(fn, vals) {
    const sum = snappedSum(vals);   // #1694
    if (fn === 'vsum') return sum;
    if (fn === 'vcount') return vals.length;
    if (fn === 'vmean') return vals.length ? sum / vals.length : 0;
    if (fn === 'vmax') return vals.length ? Math.max(...vals) : 0;
    if (fn === 'vmin') return vals.length ? Math.min(...vals) : 0;
    if (fn === 'vmedian') {
      if (!vals.length) return 0;
      const s = vals.slice().sort((a, b) => a - b), m = s.length >> 1;
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }
    return 0;
  }

  function evalOrgFormula(expr, ctx) {
    // 1. @# / $# → current Org row/column NUMBER (1-based)
    let e = expr.replace(/@#/g, '(' + (ctx.row + 1) + ')').replace(/\$#/g, '(' + (ctx.col + 1) + ')');
    // 2. range aggregates vFN(@..$..) → number
    const RANGE = TBLFM_REF + '\\.\\.' + TBLFM_REF;
    e = e.replace(new RegExp('\\b(vsum|vmean|vmax|vmin|vcount|vmedian)\\s*\\(\\s*(' + RANGE + ')\\s*\\)', 'g'),
      (_, fn, range) => '(' + aggregate(fn, rangeValues(range, ctx)) + ')');
    // 3. scalar field references → number (blank → 0; errored cell → propagate)
    e = e.replace(new RegExp(TBLFM_REF, 'g'), (tok) => {
      const ref = parseOrgRef(tok, ctx, dims);
      if (!ref) return tok;
      const v = valueAt(ref.row, ref.col);
      if (isErrCell(v)) throw new Error('UPSTREAM');
      if (v === NON_NUM) throw new Error('NONNUM');   // #1742: a word is not a blank, so not 0
      return '(' + (v === null ? 0 : v) + ')';
    });
    // The full math grammar — including document variables — is available in cell
    // formulas (e.g. `$2=$1*tax` with `tax` declared elsewhere).
    return evalMath(e, vars);
  }

  // #1672: a lone vsum/vmean/vmin/vmax/vmedian over a range of h:mm literals is written back h:mm,
  // as rollupFmt shows a property total over the same values (a count, or arithmetic on it, is not).
  const DUR_AGG = new RegExp('^\\s*(?:vsum|vmean|vmax|vmin|vmedian)\\s*\\(\\s*(' + TBLFM_REF + ')\\.\\.(' + TBLFM_REF + ')\\s*\\)\\s*$');
  function durationAgg(expr, ctx) {
    const m = DUR_AGG.exec(expr);
    const a = m && parseOrgRef(m[1], ctx, dims), b = m && parseOrgRef(m[2], ctx, dims);
    if (!a || !b) return false;
    let seen = 0;
    for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r++)
      for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c++) {
        const v = String((rows[r] || [])[c] ?? '').trim();
        if (v === '') continue;
        if (fmap.has(r + ',' + c) || parseDuration(v) === null) return false;
        seen++;
      }
    return seen > 0;
  }
  const out = rows.map(r => r.slice());
  for (const key of fmap.keys()) {
    const [r, c] = key.split(',').map(Number);
    let disp;
    try {
      const v = valueAt(r, c);
      if (v === ERR_OWN) {
        // This cell's formula is itself the error source — show the specific reason.
        const reason = mathErrorReason(fmap.get(key), vars);
        disp = reason ? `#ERR (${reason})` : '#ERR';
      } else if (v === ERR_UP) {
        disp = '#ERR (another cell)';
      } else if (v === ERR_NN) {
        disp = '#ERR (non-numeric)';   // #1742
      } else {
        disp = durationAgg(fmap.get(key), { row: r, col: c }) ? formatDuration(v)   // #1672
          : formatCellValue(v);   // #1694: persisted, so never the 8 s.f. display cut
      }
    } catch (e) {
      if (e && e.message === 'CYCLE') disp = '#ERR (loops on itself)';
      else if (e && e.message === 'UPSTREAM') disp = '#ERR (another cell)';
      else disp = '#ERR';
    }
    if (out[r]) out[r][c] = disp;
  }
  return out;
}
