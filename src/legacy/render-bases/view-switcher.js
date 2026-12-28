
// ── base view system (BV-1) ─────────────────────────────────────────────────
// node.view = { kind: 'board', groupBy: colIdx } (absent = table view;
// _view OPML). The switcher lives in the reserved .mt-base-views strip,
// the zone bases-direction §5 held for exactly this. Text-only buttons (no new
// icons; a glyph missing from the FA subset paints blank).
function mtViewSwitcherHtml(node) {
  const kind = node.view?.kind || 'table';
  // UXP-169: Board needs a Status column, Calendar a Date column (mtSetView flashHints the catch).
  // Dim + aria-disabled the button until an eligible column exists, so the control stops advertising
  // a view it will punt. The click still works (it fires the explaining flashHint). On an authored
  // base a role is a hint the user can override, not a schema (vision §3) — but #922 auto-detects
  // Status/Date columns from the data so the views light up without a manual trip; on a query base
  // roles are inferred from the projection (B4); its Column menu (#1707) has no Show as.
  const roles = mtColRoles(node) || [];
  const ready = { board: roles.includes('status'), calendar: roles.includes('date') };
  const btn = (k, label) => {
    const dimmed = (k === 'board' || k === 'calendar') && !ready[k];
    // #1114: the tooltip names its own door, like the flash on click: the dimmed button is the
    // thing a user reads FIRST, and often the only thing they read.
    const need = viewNeedHint(k, node.qbase);
    return `<button type="button" class="mt-view-btn${kind === k ? ' on' : ''}${dimmed ? ' mt-view-btn-dim' : ''}"`
      + ` data-view="${k}" aria-pressed="${kind === k}"${dimmed ? ` aria-disabled="true" title="${need}"` : ''}>${label}</button>`;
  };
  return `<div class="mt-base-views" role="group" aria-label="Base view">${btn('table', 'Table')}${btn('board', 'Board')}${btn('cards', 'Cards')}${btn('calendar', 'Calendar')}</div>`;
}

// #1707: what a dimmed Board/Calendar button needs, naming a door this base HAS. A query base's
// roles come from its projection, so its door is Edit query, never the authored Show as menu; and
// it can never offer a Status column (a point's state lives in its text, not a property). Pure.
function viewNeedHint(kind, qbase) {
  if (!qbase) return kind === 'board' ? 'Mark a column as Status to use Board (Column menu, Show as)'
                                      : 'Mark a column as Date to use Calendar (Column menu, Show as)';
  if (kind === 'board') return 'Board needs a Status column, and a query base shows properties, not states. Use Table or Cards here.';
  return `Show a date column like due to use Calendar (Edit query, ${qbaseListScoped(qbase) ? 'Show as columns' : 'Columns'})`;
}

// Wire the view-switcher buttons (mousedown + preventDefault per the caret invariant, Enter/Space
// for keyboard). Extracted so the initial chrome build AND the #939 in-place refresh share it.
function wireViewButtons(host, node) {
  host.querySelectorAll('.mt-view-btn').forEach(b => {
    b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); mtSetView(node, b.dataset.view); });
    b.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); mtSetView(node, b.dataset.view); }
    });
  });
}

// #939: repaint the view-switcher strip IN PLACE so Board/Calendar enable/disable follows the
// auto-inferred column roles (#922) after a cell edit. The cell focusout runs mtPatchCells (cell
// innerHTML only) and never rebuilds the chrome, so without this the switcher's dimmed state goes
// stale.
// Authored, inference-mode bases only (`!node.colRole`): an explicit role can't change on a cell
// edit, and a query base's switcher is projection-driven (rebuilt via refreshTable). The strip is
// separate from the cells, so replacing it never disturbs cell focus during cell-to-cell nav.
function mtRefreshViewSwitcher(node) {
  if (node.qbase || node.colRole) return;
  const host = mtHost(node.id); if (!host) return;
  const strip = host.querySelector('.mt-base-views'); if (!strip) return;
  const tmp = document.createElement('div'); tmp.innerHTML = mtViewSwitcherHtml(node);
  const fresh = tmp.firstElementChild; if (!fresh) return;
  strip.replaceWith(fresh);
  wireViewButtons(host, node);
}

// The unknown-values diagnostic for a Status column, shared by BOTH doors (#1401): Board's refusal
// (boardBlockReason, which says WHICH half is missing, #1114) and marking the column by hand.
// A column NAME is inert (the role inference reads data rows only).
// `seqs` is the DECLARED sequences (allSequences()); with it the message can name the vocabulary the
// author already has instead of inventing an example they must translate (#1148).
// `marked` picks the tail: telling someone who has just marked the column to "mark the column" is
// an instruction they believe they have already followed (#1114).
// Returns null when every value IS a state: it is a predicate as well as a message. Pure; no DOM.
function statusColWarning(headerName, cells, states, seqs = [], { marked = false } = {}) {
  const vals = [...new Set((cells || []).map(v => String(v ?? '').trim()).filter(Boolean))];
  const known = new Set([...(states || [])].map(normStateKey));
  const unknown = vals.filter(v => !known.has(normStateKey(v)));
  if (!unknown.length) return null;
  // #1148: THE SEQUENCE IS THE VOCABULARY. One unknown value collapses the whole column to no
  // role, so the chip picker that would show the vocabulary never appears.
  //
  // So name the sequence the author is evidently using: the declared one covering the most of the known
  // values (a measure, not a guess; ties fall to the first declared). Only then does the generic
  // "declare one" example make sense, and only when nothing is declared at all.
  //
  // This OFFERS and never constrains, which is what keeps it inside the base-views-vision §0.5
  // fence: that defers a role which "offers its known values AND constrains the editor", needing
  // "a knownStates-style collected cache". No editor is constrained, nothing is rejected, and no
  // cache is invented -- knownStates and collectSequences already exist and already feed the
  // inference. Freeform still wins: every value keeps landing, exactly as it does today.
  const declared = (seqs || []).filter(s => s && s.key !== 'default' && (s.states || []).length);
  const best = declared
    .map(s => ({ s, hits: vals.filter(v => (s.states || []).some(st => normStateKey(st) === normStateKey(v))).length }))
    .sort((a, b) => b.hits - a.hits)[0];
  const how = best && best.s
    ? `${best.s.name} offers ${best.s.states.join(', ')}. Use one of those, or add ${unknown.length === 1 ? 'it' : 'them'} to that sequence.`
    : marked
      ? `Declare them once, like {seq Flow: TODO IN_PROGRESS | DONE}, and Board groups by them.`
      : `Declare them once, like {seq Flow: TODO IN_PROGRESS | DONE}, then mark the column (Column menu, Show as).`;
  return { reason: 'unknown-values', samples: unknown.slice(0, 3), seqNamed: best ? best.s.name : null,
    msg: `\u201c${headerName}\u201d holds values that are not states yet: ${unknown.slice(0, 3).map(v => `\u201c${v}\u201d`).join(', ')}. ${how}` };
}

function boardBlockReason(headerRow, statusIdx, cells, states, seqs = []) {
  if (statusIdx >= 0) return null;
  const named = (headerRow || []).findIndex(h => /^(status|state)$/i.test(String(h ?? '').trim()));
  if (named >= 0) {
    // Named and filled, but every value is outside every sequence. Name
    // the values and the in-fence fix - declaring a sequence makes them first-class, and the
    // matcher folds case and spacing, so `in progress` answers to IN_PROGRESS.
    const w = statusColWarning(headerRow[named], cells, states, seqs);
    if (w) return w;
    return { reason: 'named-not-marked',
      msg: `“${headerRow[named]}” is not marked as a Status column yet. Column menu, Show as, Status - or Alt+R on a cell.` };
  }
  return { reason: 'none',
    msg: 'Mark a column as Status first (Column menu, Show as); its states become the lanes.' };
}

function mtSetView(node, kind) {
  if (kind === 'board') {
    const gi = (mtColRoles(node) || []).findIndex(r => r === 'status');
    if (gi < 0 && node.qbase) { flashHint(viewNeedHint('board', node.qbase)); return; }
    if (gi < 0) {
      // #1114: say which half is missing rather than repeating an instruction the user believes
      // they followed. The reason is decided by a pure core so it can be pinned per situation.
      const m = mtModelRead(node), rows = m.rows || [], hdr = rows[0] || [];
      const nm = hdr.findIndex(h => /^(status|state)$/i.test(String(h ?? '').trim()));
      const cells = nm >= 0 ? rows.slice(1).map(r => (r || [])[nm]) : [];
      // #1148: pass the declared sequences too, so the refusal names the vocabulary this document
      // already has rather than a generic example the reader has to translate.
      flashHint(boardBlockReason(hdr, gi, cells, knownStates(), allSequences()).msg);
      return;
    }
    node.view = { kind: 'board', groupBy: gi };
  } else if (kind === 'cards') {
    node.view = { kind: 'cards' };
  } else if (kind === 'calendar') {
    const di = (mtColRoles(node) || []).findIndex(r => r === 'date');
    if (di < 0) { flashHint(node.qbase ? viewNeedHint('calendar', node.qbase) : 'Mark a column as Date first (Column menu, Show as); its dates place the rows on the calendar.'); return; }
    node.view = { kind: 'calendar', dateBy: di };
  } else node.view = undefined;   // absent = table, so untouched bases serialize clean
  markDirty();
  // #1383: land on the button for the view just chosen. A switch legitimately destroys whatever was
  // focused (a cell has no twin in a board), so the generic restore in refreshTable cannot help here
  // and the control the user just acted on is the right place to be. Same move the collapse chevron
  // already makes for the same reason, three lines of chrome away.
  //
  // Gated on focus having been INSIDE this base: the pointer path is mousedown+preventDefault, which
  // deliberately leaves the caret wherever it was, and pulling it into the strip would break the caret
  // invariant for someone who clicked a view button while editing a point elsewhere.
  //
  // This is also the P4 half, with no new string: the fresh button carries aria-pressed="true", so
  // focus landing on it is what tells a screen reader the switch happened.
  const inside = mtHost(node.id)?.contains(document.activeElement);
  refreshTable(node);
  if (inside) mtHost(node.id)?.querySelector(`.mt-view-btn[data-view="${kind}"]`)?.focus();
}

// The strip(s) above a base's grid or board: the query strip (query bases) and the
// view switcher. Shared by both widgets so the chrome is identical across views.
function mtBaseChromeHtml(node, model, readOnly) {
  let h = '';
  if (node.qbase) {
    // Query base (QP-2 Phase A): the strip is the read-only grid's one affordance.
    // It names the query, shows the live count, and opens the edit dialog (mousedown
    // + preventDefault per the caret invariant, plus Enter/Space for keyboard).
    const qm = model.qmeta || { total: 0, shown: 0, truncated: false };
    const count = qm.truncated ? `${qm.shown} of ${qm.total}` : String(qm.total);
    // Phase B: when the default cap bites (or has been lifted), a real sibling button
    // toggles it — a sibling, not a child, because the head is itself role=button (the
    // editor door) and interactive-inside-interactive is an a11y fault.
    const capBtn = qm.truncated
      ? `<button type="button" class="mt-qbase-cap" aria-label="Show all ${escQ(String(qm.total))} matching points (currently capped at ${QBASE_ROW_CAP})">Show all ${escHtml(String(qm.total))}</button>`
      : (node.qbase.showAll && qm.total > QBASE_ROW_CAP
        ? `<button type="button" class="mt-qbase-cap" aria-label="Cap the list at ${QBASE_ROW_CAP} rows (currently showing all ${escQ(String(qm.total))})">Cap at ${QBASE_ROW_CAP}</button>`
        : '');
    const list = node.qbase.scope === 'siblings' ? parentOf(node.id) : null;
    const src = qbaseCaption(node);
    h += `<div class="mt-qbase-strip"><div class="mt-qbase-head" role="button" tabindex="0"`
      + ` aria-label="${list ? 'Table view' : 'Query base'}: ${escQ(src)}. ${escQ(count)} matching point${qm.total === 1 ? '' : 's'}. Press Enter to edit the query and columns."`
      + ` title="Edit query and columns">`
      + `<span class="mt-qbase-ico"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`
      + `<span class="mt-qbase-expr">${escHtml(src)}</span>`
      + (qm.total === 0 ? `<span class="mt-qbase-empty">no matches</span>` : '')
      + (node.qbase.sort && qbaseColList(node.qbase.cols)[node.qbase.sort.col]
        ? `<span class="mt-qbase-sort">by ${escHtml((qbaseColList(node.qbase.cols)[node.qbase.sort.col].name || qbaseColList(node.qbase.cols)[node.qbase.sort.col].field).trim())} ${node.qbase.sort.dir === 'desc' ? '↓' : '↑'}</span>`
        : '')
      + `<span class="mt-qbase-count">${escHtml(count)}</span></div>${capBtn}</div>`;
  }
  // Left controls (outline view only, not when this base is the zoomed item): a collapse
  // chevron and a rows-cap control. A collapsed base renders just this strip; a capped one
  // shows the cap. Both are session/persisted view state, never touch node.text.
  const zoomed = zoomRoot.id === node.id;
  let left = '';
  if (!zoomed) {
    const collapsed = !!node.collapsed;
    left += `<button type="button" class="mt-base-collapse" data-act="collapse" aria-expanded="${!collapsed}"`
      + ` aria-label="${collapsed ? 'Expand this base' : 'Collapse this base'}" title="${collapsed ? 'Expand' : 'Collapse'}">`
      + `<span class="col-chevron mt-base-chev${collapsed ? '' : ' mt-base-chev-open'}" aria-hidden="true">▶</span></button>`;
    if (!collapsed) {
      const capLabel = (Number.isFinite(node.baseRows) && node.baseRows > 0) ? `Rows: ${node.baseRows}` : 'Rows: all';
      left += `<button type="button" class="mt-base-rows" data-act="rows"`
        + ` aria-label="Set how many rows to show in the document (currently ${escQ(capLabel.slice(6))})" title="Rows shown in the document">${escHtml(capLabel)}</button>`;
    }
  }
  // Variable-base cue (bases-direction §7b): a small `$` badge whenever rows project as
  // variables. A real button (opens the naming dialog), always visible (never hover-gated,
  // so touch sees it), zoomed or not.
  if (isVarBase(node)) {
    const ns = node.varbase.name ? `under "${node.varbase.name}"` : 'like Orc.HP';
    left += `<button type="button" class="mt-varbase-badge"`
      + ` aria-label="Rows declare variables ${escQ(ns)}. Press Enter to edit the base name."`
      + ` title="Rows declare variables ${escQ(ns)}. Click to edit">`
      + `<i class="fa-solid fa-dollar-sign" aria-hidden="true"></i>${node.varbase.name ? ' ' + escHtml(node.varbase.name) : ''}</button>`;
  }
  const showSwitcher = (!readOnly || node.qbase) && !(node.collapsed && !zoomed);
  if (left || showSwitcher)
    h += `<div class="mt-baseheader"><div class="mt-base-left">${left}</div>${showSwitcher ? mtViewSwitcherHtml(node) : ''}</div>`;
  return h;
}
