// ── query base (QP-2 Phase A) ───────────────────────────────────────────────
// A base carrying node.qbase = { expr, cols:[{name, field}] } sources its rows from
// a live search instead of node.text. Read-only in v1 (bases-direction §4): the
// query + column projections are the config, the rows recompute from the document.
// The synthesized model is memoized per generation + config, so an unchanged query
// base does ZERO tree work on a plain re-render (base-views-vision §0.3 — this is
// what keeps the no-eager-reactive-query-layer property performance.md relies on).
const _qbaseCache = new Map(); // doc-cache: qbaseCache — nodeId -> {ver, cfg, model}; cleared on doc swap (see DOC_CACHES)
regDocCache('qbaseCache', { reset: () => _qbaseCache.clear() });
// Query-PILL row cache (#451 item 4): renderQueryPill runs a full-document queryRows on
// EVERY render of a node containing a [[query:]] token — re-searching the whole tree each
// frame. Results depend on (expr, hostId, whole-doc state); _varsVer tracks doc state, so
// key on `expr\0hostId` + a _varsVer guard, mirroring _qbaseCache. Cleared in resetDocCaches.
const _queryPillCache = new Map(); // doc-cache: queryPillCache — `expr\0hostId` -> {ver, result:{rows,total,truncated}} (see DOC_CACHES)
regDocCache('queryPillCache', { reset: () => _queryPillCache.clear() });
function queryRowsMemo(expr, hostId) {
  const k = (expr || '') + '\0' + (hostId || '');
  const hit = _queryPillCache.get(k);
  if (hit && hit.ver === _varsVer) return hit.result;
  const result = queryRows(expr, root, hostId);
  _queryPillCache.set(k, { ver: _varsVer, result });
  return result;
}
const QBASE_ROW_CAP = 100;
import { parseQBaseSort, qbaseNextSort, qbaseAriaSort, isQueryBase, qbaseSourceText, qbaseColList, qbaseFieldWritable, qbaseListScoped, qbaseMoveBlock, listMoveIndices, qbaseRowAfterDelete } from '../../core/query-base.mjs';
// The part of a point's text its Name cell renames: after the block prefix, checkbox and leading
// state word (head), up to the first pill token, #tag or line break (tail, kept verbatim). Pure.
function pointTitleParts(text, states) {
  const t = String(text ?? '');
  let head = textBlockPrefix(t);
  head += (t.slice(head.length).match(/^\s*(?:[-*+] )?\[[ xX/\-]\]\s*/) || [''])[0];
  const st = rowLeadState(t.slice(head.length), states);
  if (st) head += t.slice(head.length).match(/^\s*#[A-Z][A-Z0-9_-]*\s*/)[0];
  const body = t.slice(head.length);
  const m = /\[\[|(?<![a-zA-Z0-9\[])#[\w-]|\n/.exec(body);
  const cut = m ? m.index : body.length;
  return { head, title: body.slice(0, cut).trim(), tail: body.slice(cut) };
}
// The text with its title part replaced; pills, tags, the prefix and later lines stay as they were. Pure.
function retitleText(text, title, states) {
  const { head, tail } = pointTitleParts(text, states);
  const t = String(title ?? '').replace(/\s+/g, ' ').trim();
  return head + t + (t && tail && tail[0] !== '\n' ? ' ' : '') + tail;
}
function qbaseModel(node) {
  const cfg = JSON.stringify(node.qbase);
  const hit = _qbaseCache.get(node.id);
  if (hit && hit.ver === _varsVer && hit.cfg === cfg) return hit.model;
  // Phase B: the default cap keeps a broad query from painting thousands of rows; an
  // explicit, persisted opt-out (qbase.showAll, riding the _qbase JSON) lifts it — the
  // user's deliberate choice, priced honestly in guidance/performance.md §Bases.
  const cap = node.qbase.showAll ? Infinity : QBASE_ROW_CAP;
  const q = queryTableRows(node.qbase.expr, node.qbase.cols, root, node.id, cap, node.qbase.scope);
  let rows = [q.header, ...q.rows.map(r => r.cells)];
  let qids = [null, ...q.rows.map(r => r.id)];
  // SV-2: the configured sort orders the RENDERING (nothing hidden, no data moved) —
  // role-aware via the shared order core, formula columns included; applied once per
  // generation inside this memo, so a plain re-render does zero sort work.
  const srt = node.qbase.sort;
  if (srt && Number.isInteger(srt.col) && srt.col >= 0 && srt.col < rows[0].length) {
    const role = qbaseColRoles(node.qbase.cols)[srt.col];
    const order = mtSortOrder(rows, srt.col, srt.dir === 'desc' ? 'desc' : 'asc', role, allSequences(), rows.length - 1);
    rows = [rows[0], ...order.map(i => rows[i])];
    qids = [null, ...order.map(i => qids[i])];
  }
  const model = { aligns: q.header.map(() => null),
                  rows,
                  // row identity (Phase B): the matched node id per data row, header slot null —
                  // index-aligned with rows so the widget can stamp each <tr> with its source.
                  qids,
                  qmeta: { total: q.total, shown: q.rows.length, truncated: q.truncated } };
  _qbaseCache.set(node.id, { ver: _varsVer, cfg, model });
  return model;
}
