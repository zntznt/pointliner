function mtModel(node) { return node.qbase ? qbaseModel(node) : mtModelText(node.text); }
// Read-only twin of mtModel for PAINT paths (widget build, cell patch, focusin): they
// re-parse the SAME committed text several times per render pass. Self-invalidating
// per-node Map in the varMapAt/varBaseDefsMemo family (ver-guarded, per-node, NOT a
// collector — the collector-identity test does not cover it), with a text check on top
// so even a bump-free mutation can never serve a stale grid. The returned model is
// SHARED and must be treated as immutable — every path that mutates rows then
// mtCommit()s stays on mtModel() (a fresh parse, safe to mutate).
let _mtModelReadCacheVer = -1, _mtModelReadCache = new Map(); // doc-cache: mtModelRead (per-node; see DOC_CACHES)
regDocCache('mtModelRead', {});
let _mtEditSession = null;   // {id, model, text} — the cell input handler's last-commit parse (self-invalidating via the text key)
let _mtCellEditStart = null; // #1387: {id, text} — the base's text when the current cell edit began
function mtModelRead(node) {
  if (node.qbase) return qbaseModel(node);   // already generation+config memoized
  if (node.id == null) return mtModelText(node.text);
  if (_mtModelReadCacheVer !== _varsVer) { _mtModelReadCache = new Map(); _mtModelReadCacheVer = _varsVer; }
  const hit = _mtModelReadCache.get(node.id);
  if (hit && hit.text === node.text) return hit.model;
  const model = mtModelText(node.text);
  _mtModelReadCache.set(node.id, { text: node.text, model });
  return model;
}
// Serialize the grid back to node.text, preserving the trailing #+TBLFM: recipe (Org
// keeps formulas beside the table; cells hold the literal/computed values). Without
// this, any cell edit would drop the formula line.
function mtCommit(node, model) {
  const tblfm = extractTblfm(node.text);
  node.text = serializeTable(model) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
  markDirty();
}
// Re-run the table's formulas, baking computed display values into the target cells of
// node.text ('#ERR' on cycle/invalid). No-op (returns false) when there is no recipe.
function mtRecompute(node) {
  if (node.qbase) return false;   // a query base's model is computed, never written to text
  const tblfm = extractTblfm(node.text);
  if (!tblfm) return false;
  const model = mtModel(node);
  node.text = serializeTable({ aligns: model.aligns, rows: computeTable(model, tblfm, collectVars()) })
    + '\n#+TBLFM: ' + tblfm;
  markDirty();
  return true;
}
// Repaint every computed (non-focused) cell from the current model without rebuilding
// the widget — keeps DOM identity so cell-to-cell focus survives a recompute.
// The shared tail of BOTH base commit chokepoints — the cell focusout and exitEdit's
// markdown branch (extracted from their near-twin sequences): shed sidecar records
// whose token left the table, re-bump the generation (a cell promotion's brace
// classification reads collectVars, which may have cached varBaseDefsMemo from
// pre-promotion text — without a fresh bump a projecting base serves that stale
// projection until the next edit), then re-run the recipe. Returns true when sibling
// cells are due a repaint (a recipe recomputed, or a projecting variable base whose
// values feed in-base total pills).
function mtCommitEpilogue(node) {
  pruneArtifacts(node);
  markDirty();
  const recomputed = mtRecompute(node);
  // 'full' — a recipe recomputed, target cells changed; 'tokens' — a projecting varbase
  // whose values feed in-base pill cells only; false — nothing to repaint.
  return recomputed ? 'full' : (isVarBase(node) ? 'tokens' : false);
}

function mtPatchCells(node, exceptCell, onlyTokenCells = false) {
  const host = mtHost(node.id); if (!host) return;
  const m = mtModelRead(node);
  host.querySelectorAll('.mt-cell').forEach(cell => {
    if (cell === exceptCell) return;
    if (cell === document.activeElement && !cell.classList.contains('mt-computed')) return;
    const raw = m.rows[+cell.dataset.r]?.[+cell.dataset.c] || '';
    // Token scope (measured): on a projecting varbase with NO recipe, the only
    // sibling cells a value edit can change are the ones holding pill tokens (an in-base
    // {= sum(...)} total); a plain cell's paint depends on its own string alone. Patching
    // all N×C cells cost ~870ms at 5k rows — token cells only is O(pills).
    if (onlyTokenCells && !raw.includes('[[')) return;
    cell.innerHTML = mtCellHtml(node, raw, +cell.dataset.c, null, +cell.dataset.r);
  });
}

// Put focus back on the SAME control after a base rebuild (#1383). refreshTable replaces the whole
// widget, so every focused element inside it is destroyed, and focus would drop to <body>.
//
// Pure + Node-testable: takes a descriptor of what had focus, returns the selector that finds its twin
// in the rebuilt widget, or null when it has no stable identity (no restore). The
// arms are ordered so the row-link case stays first and unchanged. Every interpolated value is from a
// fixed set or a non-negative integer, so this can never assemble a selector out of arbitrary text;
// `nid` is the one caller-supplied value and arrives ALREADY ESCAPED, because CSS.escape is a DOM API
// and does not belong in a pure core.
const BASE_VIEW_KINDS = ['table', 'board', 'cards', 'calendar'];
const BASE_CHROME_CLASSES = ['mt-base-collapse', 'mt-base-rows', 'mt-base-more', 'mt-qbase-head'];   // #1705: the query strip's editor door
const BASE_CARD_CLASSES = ['bv-card', 'gv-card'];
function baseRefocusSelector(d) {
  if (!d) return null;
  const int = v => Number.isInteger(v) && v >= 0;
  // slice 4: a list table's cells (its Name cell has no link) come back to the same column of the same point
  if (d.nid) return int(d.qc) ? `tr[data-nid="${d.nid}"] .mt-cell[data-c="${d.qc}"]` : `tr[data-nid="${d.nid}"] .node-link`;
  if (BASE_VIEW_KINDS.includes(d.view)) return `.mt-view-btn[data-view="${d.view}"]`;
  if (BASE_CHROME_CLASSES.includes(d.chrome)) return `.${d.chrome}`;
  if (int(d.r) && int(d.c)) return `.mt-cell[data-r="${d.r}"][data-c="${d.c}"]`;
  if (int(d.r) && BASE_CARD_CLASSES.includes(d.card)) return `.${d.card}[data-r="${d.r}"]`;
  return null;
}
// The DOM half: read the descriptor off the element that has focus. Escapes `nid` here so the core
// above stays DOM-free. ANY element inside a stamped row counts.
function baseFocusDescriptor(el) {
  if (!el || !el.closest) return null;
  const row = el.closest('tr[data-nid]');
  if (row && row.dataset.nid) {
    const qc = !el.closest('.node-link') && el.closest('td.mt-cell[data-c]');
    return qc ? { nid: CSS.escape(row.dataset.nid), qc: +qc.dataset.c } : { nid: CSS.escape(row.dataset.nid) };
  }
  const vb = el.closest('.mt-view-btn');
  if (vb && vb.dataset.view) return { view: vb.dataset.view };
  for (const c of BASE_CHROME_CLASSES) if (el.closest('.' + c)) return { chrome: c };
  const cell = el.closest('.mt-cell[data-r][data-c]');
  if (cell) return { r: +cell.dataset.r, c: +cell.dataset.c };
  for (const c of BASE_CARD_CLASSES) {
    const card = el.closest('.' + c + '[data-r]');
    if (card) return { r: +card.dataset.r, card: c };
  }
  return null;
}

function refreshTable(node) {
  mtRecompute(node); // computed cells reflect the latest source values
  const host = mtHost(node.id);
  if (!host) { render(); return; }
  // Phase B row identity: if focus is inside this widget on a row stamped with its
  // source node id (a query base's link), restore it to the SAME source row after the
  // rebuild: result order may have shifted, so re-find by id, not by index. The same
  // holds for every control the widget stamps with a stable key (#1383).
  const sel = host.contains(document.activeElement)
    ? baseRefocusSelector(baseFocusDescriptor(document.activeElement)) : null;
  const fresh = buildTableWidget(node, isQueryBase(node));
  host.replaceWith(fresh); sayLongDecimalShown();
  if (sel) fresh.querySelector(sel)?.focus();
  scheduleReconcile();
}

// Repaint a node's display after an artifact record changed. Base nodes hold a
// widget, not renderContentHTML output, so they rebuild the grid instead.
function repaintNodeContent(node) {
  const el = document.querySelector(`.node-content[data-id="${node.id}"]`);
  if (!el || el.dataset.editing) return null;
  if (node.type === 'base') { refreshTable(node); return el; }
  el.innerHTML = renderContentHTML(node); applyPillTitlePolicy(el);
  return el;
}

// Display-mode pill click inside a base cell: pencil opens the editor, body
// re-rolls in place (same semantics as pills in regular node content).
function handleCellPill(node, pill, target) {
  const key = pill.dataset.key;
  if (pill.classList.contains('dice-roll') && !pill.classList.contains('dice-bad')) {
    if (target.closest('.dice-edit')) editDice(node, key); else rerollDice(node, key);
  } else if (pill.classList.contains('mk-roll') && !pill.classList.contains('mk-bad')) {
    if (target.closest('.mk-edit')) editMarkov(node, key); else rerollMarkov(node, key);
  } else if (pill.classList.contains('gr-roll') && !pill.classList.contains('gr-bad')) {
    if (target.closest('.gr-edit')) editGrammar(node, key); else rerollGrammar(node, key);
  } else if (pill.classList.contains('math-roll') && !pill.classList.contains('math-bad')) {
    if (target.closest('.math-explain')) openPillAudit(node, key); else editMath(node, key);   // #1321: magnifier → breakdown
  } else if (pill.classList.contains('est-pill') && !pill.classList.contains('est-bad')) {
    if (target.closest('.est-edit')) editEst(node, key); else rerollEst(node, key);
  } else if (pill.classList.contains('var-pill') && !pill.classList.contains('var-bad')) {
    const vRec = node.vars?.find(x => x.key === key);
    if (vRec?.kind === 'pick' && !target.closest('.var-edit')) rerollPickVar(node, key);
    else if (vRec?.kind === 'dist' && !target.closest('.var-edit')) rerollDistVar(node, key);   // #952
    else editVar(node, key);
  }
}
