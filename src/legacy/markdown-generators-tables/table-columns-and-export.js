
// Split a table node's text into the grid portion and its trailing `#+TBLFM:` recipe.
// The formula line lives in node.text (Org-style) so it round-trips through every
// serializer for free — parseTable already ignores pipe-less lines, so the grid parser
// never sees it. extractTblfm → the formula string (or ''); stripTblfm → grid only.
const TBLFM_LINE_RE = /^[ \t]*#\+TBLFM:(.*)$/im;
function extractTblfm(text) {
  const m = (text || '').match(TBLFM_LINE_RE);
  return m ? m[1].trim() : '';
}
function stripTblfm(text) {
  return (text || '').replace(TBLFM_LINE_RE, '').replace(/\n+$/, '');
}

// Remap a stored 0-based column index across a structural column op, so metadata that
// points at a column by index (a board's view.groupBy, a calendar's view.dateBy, a
// #+TBLFM $N ref) follows the column instead of pointing at whatever slid into its slot.
// op ∈ {kind:'insert', at} | {kind:'delete', at} | {kind:'move', from, to} — all 0-based;
// the move semantics mirror mtMoveItem (splice out `from`, splice in at `to`). Returns the
// new index, or null when the referenced column was the one deleted. Pure, Node-testable.
function remapColIndex(idx, op) {
  if (idx == null) return idx;
  if (op.kind === 'insert') return idx >= op.at ? idx + 1 : idx;
  if (op.kind === 'delete') return idx === op.at ? null : idx > op.at ? idx - 1 : idx;
  if (op.kind === 'move') {
    if (idx === op.from) return op.to;
    if (op.from < op.to) return (idx > op.from && idx <= op.to) ? idx - 1 : idx;
    return (idx >= op.to && idx < op.from) ? idx + 1 : idx;
  }
  return idx;
}

// Reindex the absolute 1-based $N column refs in a #+TBLFM recipe across a column op.
// Relative refs ($</$>/$#/$±n) and every @row ref are unaffected by a column op and pass
// through untouched. On a DELETE, a clause that targets or references the removed column is
// dropped whole: its column is gone, and the engine reads a dangling ref as 0 (a silent
// wrong total), so dropping the clause — the total simply stops recomputing — is the visible,
// honest degrade. Returns the rewritten recipe ('' if every clause was dropped). Pure.
function reindexTblfmCols(recipe, op) {
  if (!recipe) return recipe;
  const kept = [];
  for (const part of recipe.split('::').map(p => p.trim()).filter(Boolean)) {
    let broken = false;
    const next = part.replace(/\$(\d+)/g, (m, d) => {
      const n = remapColIndex(parseInt(d, 10) - 1, op);   // org 1-based → 0-based → remap
      if (n == null) { broken = true; return m; }
      return '$' + (n + 1);                                // back to 1-based
    });
    if (!broken) kept.push(next);
  }
  return kept.join(' :: ');
}

// Keep a base's column-associated metadata aligned when a column is inserted, deleted, or
// moved: the board/calendar view's stored column index and the #+TBLFM recipe's $N refs.
// (colW/colRole are spliced inline by each caller; this covers the other two.)
// If the view's own key column is deleted the view reverts to the plain table (a headless
// board/calendar would group by nothing) rather than silently mis-grouping. DOM-free.
function remapNodeColumns(node, op) {
  if (node.view) {
    const key = node.view.kind === 'board' ? 'groupBy' : node.view.kind === 'calendar' ? 'dateBy' : null;
    if (key && node.view[key] != null) {
      const n = remapColIndex(node.view[key], op);
      if (n == null) node.view = undefined;   // its column was deleted → back to table view
      else node.view[key] = n;
    }
  }
  const recipe = extractTblfm(node.text);
  if (recipe) {
    const next = reindexTblfmCols(recipe, op);
    node.text = stripTblfm(node.text) + (next ? '\n#+TBLFM: ' + next : '');
  }
}

// Detect a *spreadsheet-style* formula a user typed straight into a base cell —
// `=A1+B1`, `=$1*$2`, `=SUM(...)`. Bases don't compute cell-level `=` formulas (Org's
// #+TBLFM: recipe + the Calculate menu own that, by design), so such a cell stays
// dead literal text; this lets the commit path flash a signpost to the real door
// instead of swallowing the attempt silently (P4). Pure, Node-testable. Tight on
// purpose: must START with `=` and the body must carry a ref/arithmetic signal, so a
// plain literal that merely begins with `=` (e.g. an emoticon, "=)") never trips it.
function looksLikeCellFormula(text) {
  const s = String(text || '').trim();
  if (s[0] !== '=' || s.length < 2) return false;
  const body = s.slice(1);
  return /[A-Za-z]+\d+/.test(body)          // A1-style cell ref (Excel/Sheets habit)
      || /[@$][<>#]|[@$][+-]?\d/.test(body) // Org @row/$col ref typed with a leading =
      || /\w[ ]*[-+*/][ ]*\w/.test(body)    // arithmetic between operands (=2*3, =cost+tax)
      || /^[A-Za-z]+\s*\(/.test(body);      // a function call (=SUM(...), =avg(...))
}

// ─── static markdown tables (render-anywhere, read-only) ─────────────────────
// A pipe table written in ANY point renders the same way a `#` renders a heading:
// `mdToHtml` detects it and emits a static <table>. This is purely a RENDER path —
// node.text is never modified; edit mode still shows the raw markdown (recipe line
// included). The interactive base widget (node.type==='base') is a separate object
// and is untouched by this.

// GFM table delimiter row detector — the false-positive guard. Returns the cell
// count when `line` is a valid delimiter (every cell is `:?-+:?` AND the row has at
// least one pipe, so prose like a `---` thematic break is NOT swallowed), else -1.
function tableDelimCells(line) {
  if (line == null) return -1;
  const t = String(line).trim();
  if (!t.includes('|')) return -1;
  const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  if (!cells.length) return -1;
  for (const c of cells) if (!/^:?-+:?$/.test(c)) return -1;
  return cells.length;
}

// Render a detected pipe-table block (grid lines + an optional trailing #+TBLFM:
// recipe) to a static, read-only <table>, REUSING the base widget's CSS so the two
// look identical. The #+TBLFM line is COMPUTED and HIDDEN — never emitted as text.
// Cell content goes through mdInline (emphasis/links/code/emoji; artifact tokens
// render as frozen read-only pills against the active render-context globals). No
// new parse/formula logic: reuses parseTable / parseTblfm / computeTable / extractTblfm.
// When the caller knows the block's line range in the source text (l0/l1, as mdToHtml
// does), it's stamped as data-l0/data-l1 and a hover-revealed "Convert to base" button
// is emitted — the §6 promote front door. Range-less calls render no promote chrome.
function renderStaticTable(block, l0, l1) {
  const tblfm = extractTblfm(block);
  const model = parseTable(stripTblfm(block));
  if (!model) return '';
  const nc = model.aligns.length;
  let rows = model.rows;
  const computed = new Set();          // "r,c" keys of formula-driven cells → Σ-tagged
  if (tblfm) {
    const dims = { nrows: model.rows.length, ncols: nc };
    for (const f of parseTblfm(tblfm, dims)) {
      const t = f.target;
      if (t.kind === 'col')        { for (let r = 1; r < model.rows.length; r++) computed.add(r + ',' + t.col); }
      else if (t.kind === 'row')   { for (let c = 0; c < nc; c++) computed.add(t.row + ',' + c); }
      else if (t.kind === 'field') computed.add(t.row + ',' + t.col);
    }
    rows = computeTable(model, tblfm, collectVars());    // literals + computed values (#ERR on cycle/invalid)
  }
  const aCls = a => a === 'center' ? ' mt-a-center' : a === 'right' ? ' mt-a-right' : '';
  const cCls = key => computed.has(key) ? ' mt-computed' : '';
  const ranged = Number.isInteger(l0) && Number.isInteger(l1);
  let h = `<div class="md-table-static"${ranged ? ` data-l0="${l0}" data-l1="${l1}"` : ''}>`;
  if (ranged) h += '<button class="mt-promote" contenteditable="false" title="Convert to base" aria-label="Convert to base"><i class="fa-solid fa-table-cells"></i> base</button>';
  // A computed #ERR cell renders as plain text, not a live #ERR hashtag (see mtInline).
  const cellMd = (raw) => /^#ERR\b/.test(String(raw || '').trim()) ? escHtml(raw) : mdInline(raw || '');
  // #1694: a computed cell holds full precision; painting rounds it like every other number
  const paint = (key, raw) => computed.has(key) && /^-?[\d.]+(e[-+]?\d+)?$/i.test(String(raw || '').trim()) ? escHtml(formatMathResult(+raw)) : cellMd(raw);
  h += '<div class="mt-scroll"><table class="md-table"><tr class="mt-headrow">';
  for (let c = 0; c < nc; c++)
    h += `<th class="mt-cell mt-headcell${aCls(model.aligns[c])}${cCls('0,' + c)}">${paint('0,' + c, rows[0] && rows[0][c])}</th>`;
  h += '</tr>';
  for (let r = 1; r < rows.length; r++) {
    h += '<tr>';
    for (let c = 0; c < nc; c++)
      h += `<td class="mt-cell${aCls(model.aligns[c])}${cCls(r + ',' + c)}">${paint(r + ',' + c, rows[r] && rows[r][c])}</td>`;
    h += '</tr>';
  }
  return h + '</table></div></div>';
}
