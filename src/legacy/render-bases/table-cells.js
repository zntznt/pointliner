
// ─── interactive table widget ────────────────────────────────────────────────
let mtSel = null;   // rectangular cell selection { nodeId, r0,c0, r1,c1 }
let mtDrag = null;  // in-flight range-select gesture
let mtReorder = null; // { kind:'col'|'row', from }
let mtColResize = null; // in-flight column-resize gesture { nodeId, c, startX, startW }
let mtGlobalInit = false;
let mtNavSel = null;        // cell whose full selection came from navigation (suppresses the selection toolbar)
let mtPointerFocus = false; // next cell focusin came from a pointer press (keep the click caret, no select-all)

// Column width is a base view-property (node.colW: [px|null]) — markdown pipe-tables
// have no width syntax, so it rides the node like the artifact sidecars, NOT node.text.
// null/undefined = auto-size (the default). Pure so the bounds can be pinned in tests.
const MIN_COL_W = 56, MAX_COL_W = 900;
function clampColW(w) {
  w = Math.round(+w);
  if (!Number.isFinite(w)) return null;
  return Math.max(MIN_COL_W, Math.min(MAX_COL_W, w));
}

// LEAN FLOOR phase 3: the keyed column-resize step — the keyboard twin of the fine resize DRAG (the
// coarse Narrow/Medium/Wide/Fit already have a Width menu). Given a base width (the pinned colW, or the
// measured rendered width when the column is auto/unpinned) and a direction, step by COL_W_STEP and
// clamp to [MIN_COL_W, MAX_COL_W]. Returns null (no change) when a step would leave it unchanged at an
// edge, so the caller can flash. Pure, Node-testable.
const COL_W_STEP = 24;
function stepColW(base, dir) {
  const b = Math.round(+base);
  if (!Number.isFinite(b)) return null;
  const next = clampColW(b + dir * COL_W_STEP);
  return next === Math.max(MIN_COL_W, Math.min(MAX_COL_W, b)) ? null : next;   // already at the edge → no change
}

function mtHost(id) { return document.querySelector(`.md-table-host[data-id="${id}"]`); }
// Render one cell's raw text through mdInline, inside mtInline's render context.
// The #ERR guard is downstream (mdInline handles it via escHtml).
function mtInlineRaw(raw) {
  if (/^#ERR\b/.test(String(raw || '').trim())) return escHtml(raw);
  return mdInline(raw || '');
}
// One cell render. #1832: through withRenderContext, so a cell puts back the scope of any render it
// runs inside (and the document map outside one), and its pills get the point's per-pill maps.
function mtInline(node, raw) {
  const suppress = _mirrorBlockSuppress;
  _mirrorBlockSuppress = true;          // #917: a solo-mirror CELL keeps the single-line form (no block in a grid cell)
  try {
    return withRenderContext(node, { docVars: collectVars(), rules: collectRules(), vars: varMapAt(node), posVars: renderPosVarMaps(node) },
      () => mtInlineRaw(raw));
  } finally { _mirrorBlockSuppress = suppress; }
}
// Select a cell's whole contents (type-to-overwrite) and remember the cell so the
// selection toolbar knows this selection was navigation-placed, not intentional.
function mtSelectCellContents(cell) {
  const range = document.createRange();
  range.selectNodeContents(cell);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  mtNavSel = cell;
}
// Replace the [start,end) span of one cell's raw text, then repaint that cell.
function mtSpliceCell(nodeId, r, c, start, end, str) {
  const node = nodeById(nodeId); if (!node) return;
  const m = mtModel(node);
  if (!m.rows[r] || c >= m.aligns.length) return; // row/col gone (deleted mid-dialog)
  const cur = m.rows[r][c] ?? '';
  const a = Math.min(Math.max(Math.min(start, end), 0), cur.length);
  const b = Math.min(Math.max(Math.max(start, end), 0), cur.length);
  m.rows[r][c] = cur.slice(0, a) + str + cur.slice(b);
  mtCommit(node, m);
  const cell = mtHost(nodeId)?.querySelector(`.mt-cell[data-r="${r}"][data-c="${c}"]`);
  if (cell && cell !== document.activeElement) cell.innerHTML = mtCellHtml(node, m.rows[r][c], c, null, r);
  if (mtRecompute(node)) mtPatchCells(node);
  scheduleReconcile();
}
function mtMoveItem(arr, from, to) { const x = arr.splice(from, 1)[0]; arr.splice(to, 0, x); }

// #955: the two shared cores behind card reordering. Both surfaces that reorder cards — the gallery
// (rows of a base) and the corkboard (child points) — need the same two answers, and neither answer
// has anything to do with what the cards represent, so both are pure and Node-tested.

// Which side of a card the pointer is on. A grid reads left to right, so the horizontal midline is
// the insertion axis; the vertical one only decides when the pointer is below the card entirely
// (dragging into the gap under the last row of a grid).
function cardDropAfter(rect, x, y) {
  if (y > rect.bottom) return true;
  if (y < rect.top) return false;
  return x > rect.left + rect.width / 2;
}

// Where an item lands when dropped on a target. The subtlety this exists to get right: removing the
// item before re-inserting it shifts every index above it down by one, so dropping "after" a target
// that sits BELOW the source lands on the target's index, not one past it. Off-by-one here means a
// card that refuses to move to the very end, which is the case a manual test always misses.
function reorderIndex(from, target, after) {
  if (!Number.isFinite(from) || !Number.isFinite(target)) return from;
  const to = after ? target + 1 : target;
  return to > from ? to - 1 : to;
}
// Parse a base's stored text into its {aligns, rows} grid model (sans the #+TBLFM
// recipe). Split text-pure (mtModelText) so the portable-copy serializers stay
// DOM-free and unit-testable; mtModel is the node-taking convenience wrapper.
// mtCellHtml(node, raw, c) — the role-aware data-cell paint (FR-1, field roles).
// A column role is a DISPLAY hint over the untouched cell string (base-views-vision
// §3a: the text is the truth; the role only shapes the paint). Editing always shows
// the raw string; a value that does not conform to its role falls through to the
// plain render, never an error:
//   status -> a known state keyword renders as its colored chip (sequence-aware,
//             done-side states get the muted done styling — the future kanban lanes)
//   date   -> a date-shaped value renders as the agenda's urgency chip
//   number -> a numeric value renders through the math formatter
// B4: a QUERY base's column roles are INFERRED from its projection,
// not set by hand: read-only headers never render the Column menu, so `colRole`
// is unreachable there. The projection
// already knows: a `due`/`start` field is a date column, a `= expr` field is a
// number column; `title` and other property keys carry no role. Filtered + aligned
// exactly like queryTableRows' colList so roles line up with the rendered columns.
// (No status inference: a point's state keyword lives in its text, which a query
// column can't project, so Board correctly stays gated on query bases.) Pure.
function qbaseColRoles(cols) {
  return qbaseColList(cols).map(c => {
    const f = c.field.trim().toLowerCase();
    if (f[0] === '=') return 'number';
    if (DATE_KEYS.has(f)) return 'date';
    return null;
  });
}

// #922: infer a display role for each column of an AUTHORED base from its data, so Board
// and Calendar light up without the manual Column-menu trip a database user expects to skip.
// A column is 'status' when EVERY non-empty data cell is a recognized sequence keyword, and
// 'date' when every one parses as a date; a mixed or free-text column stays null. Number is
// deliberately NOT inferred (an id/year column shouldn't silently reformat) — it stays an
// explicit choice. Strict "all non-empty cells match" keeps the false-positive rate near zero.
// Pure: the state set + calendar are passed in (states = an iterable of keyword strings).
function inferColRolesFromModel(model, hasFooter, states, cal) {
  if (!model || !model.rows || model.rows.length < 2) return [];
  const ncol = model.aligns ? model.aligns.length : (model.rows[0] || []).length;
  const last = hasFooter ? model.rows.length - 2 : model.rows.length - 1;   // inclusive last data-row index
  const lc = new Set([...(states || [])].map(normStateKey));   // #1114: fold case AND space/underscore
  const out = [];
  for (let c = 0; c < ncol; c++) {
    let seen = 0, allState = true, allDate = true;
    for (let r = 1; r <= last; r++) {
      const cell = String((model.rows[r] || [])[c] ?? '').trim();
      if (!cell) continue;
      seen++;
      if (allState && !lc.has(normStateKey(cell))) allState = false;
      if (allDate && parseDueDate(cell, cal) === null) allDate = false;
      if (!allState && !allDate) break;
    }
    out[c] = seen === 0 ? null : allState ? 'status' : allDate ? 'date' : null;
  }
  return out;
}
// Memoized wrapper over the live node (authored bases only). Keyed like mtModelRead — a
// per-node cache, ver-guarded with a text check on top — so the O(rows·cols) scan runs once
// per (generation, text), not per cell paint (mtColRoles is read for every cell). Self-invalidated
// by the _varsVer bump, like mtModelRead (no explicit clear needed in resetDocCaches).
let _mtInferRoleCacheVer = -1, _mtInferRoleCache = new Map(); // doc-cache: inferredColRoles (per-node; see DOC_CACHES)
regDocCache('inferredColRoles', {});
function inferredColRoles(node) {
  if (!node || node.qbase || node.id == null) return [];
  if (_mtInferRoleCacheVer !== _varsVer) { _mtInferRoleCache = new Map(); _mtInferRoleCacheVer = _varsVer; }
  const hit = _mtInferRoleCache.get(node.id);
  if (hit && hit.text === node.text) return hit.roles;
  const roles = inferColRolesFromModel(mtModelRead(node), mtHasFooter(extractTblfm(node.text)), knownStates(), activeCalendar());
  _mtInferRoleCache.set(node.id, { text: node.text, roles });
  return roles;
}

// The one accessor every colRole READ site consults: authored bases keep the hand-set
// node.colRole and fall back to inference (#922) only while the user has set NO roles yet;
// query bases derive from the projection. Write sites (mtSetColRole, the cycleColRole
// keyboard chord) stay authored-only — a query base's roles are a consequence of its columns,
// not a stored hint. Once the user sets any role, mtSetColRole seeds the array FROM the current
// inference (so nothing visually shifts on first touch) and the base is in explicit mode from
// then on: node.colRole present → returned verbatim, absent → inferred.
function mtColRoles(node) {
  if (node.qbase) return qbaseColRoles(node.qbase.cols);
  return (node.colRole && node.colRole.length) ? node.colRole : inferredColRoles(node);
}

// A past date is only LATE where the column is a deadline and the row is still open. Elsewhere it is
// history, and reads "13d ago" the way a finished point's own chip does. `header` names the column,
// `status` is the row's status cell, or null when the base has no status column. Pure.
function cellDateLate(header, status) {
  if (status && keywordIsDone(status)) return false;
  const h = String(header || '');
  return /\b(due|deadline)\b/i.test(h) || (status !== null && !/\b(start|began|begin|creat|added|done|finish|clos)/i.test(h));
}
function mtCellHtml(node, raw, c, _colRoles = null, r = null) {
  const roles = _colRoles || mtColRoles(node);
  const role = roles && roles[c];
  const s = String(raw || '').trim();
  if (role && s) {
    if (role === 'status') {
      const kw = [...knownStates()].find(k => k.toLowerCase() === s.toLowerCase());
      if (kw) {
        const doneCls = keywordIsDone(kw) ? ' todo-state-isdone' : '';
        const heldCls = !doneCls && keywordIsHeld(kw) ? ' todo-state-isheld' : '';   // UXP-161
        return `<span class="todo-state todo-state-${escQ(kw.toLowerCase())}${doneCls}${heldCls}">${escHtml(kw)}</span>`;
      }
    } else if (role === 'date') {
      const d = parseDueDate(s);
      if (d !== null) {
        const f = formatDueDate(d);
        if (f.state === 'overdue' && r !== null) {
          const m = mtModelRead(node), sc = roles.indexOf('status');
          const kw = sc < 0 ? null : String(m.rows[r]?.[sc] || '').trim();
          const point = nodeById(m.qids?.[r]);   // a query base's row IS a point, so the point knows
          if (!cellDateLate(m.rows[0]?.[c], kw) || (point && todoDoneFromText(point.text))) { f.state = 'none'; f.label = f.label.replace(/(\d+)d overdue/, '$1d ago'); }
        }
        return `<span class="ag-chip ${escQ(f.state)}" title="${escQ(formatEpochDays(d))}">${escHtml(f.label)}</span>`;
      }
    } else if (role === 'number') {
      const n = Number(s);
      if (Number.isFinite(n)) return escHtml(formatNumDisplay(n, node.colFmt?.[c]));   // #946: group thousands; ε: per-column money/measure/percent format (display only; cell text unchanged)
    }
  }
  return mtInline(node, raw);
}

function mtModelText(text) { return parseTable(stripTblfm(text)) || parseTable(starterTableText()); }
