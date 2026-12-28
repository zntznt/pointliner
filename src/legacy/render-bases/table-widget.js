
function buildTableWidget(node, readOnly) {
  _longDecimalShown = null;   // #1584: the caller that puts this widget on screen says it (sayLongDecimalShown)
  const model = mtModelRead(node);   // paint-only — never mutated (views receive it read-only too)
  if (node.view?.kind === 'board') return buildBoardWidget(node, model, readOnly || !!node.qbase);
  if (node.view?.kind === 'cards') return buildCardsWidget(node, model, readOnly || !!node.qbase);
  if (node.view?.kind === 'calendar') return buildCalendarWidget(node, model, readOnly || !!node.qbase);
  const nc = model.aligns.length;
  const aCls = a => a==='center'?' mt-a-center':a==='right'?' mt-a-right':'';
  const ro = readOnly ? '' : ' contenteditable="true"';
  // Pin sized columns: width+min+max all = W overrides the default 64–340 auto range
  // (applied to every cell in the column so the column holds its width in auto layout).
  const colStyle = c => {
    const w = node.colW && node.colW[c];
    // border-box so the pinned px == measured (getBoundingClientRect) width — the
    // drag measures border-box, so set border-box too or presets/drag drift by ~25px.
    return (w > 0) ? ` style="box-sizing:border-box;width:${w}px;min-width:${w}px;max-width:${w}px"` : '';
  };
  const _colRoles = mtColRoles(node) || [];   // B4: inferred on query bases, hand-set on authored
  const lastData = mtLastDataRow(node, model);
  const align = model.aligns.map((a, c) => aCls(effectiveAlign(a, _colRoles[c], colIsNumeric(model.rows, c, lastData))));
  // Pre-compute which cells are formula-driven so they render read-only + Σ-tagged.
  const tblfmStr = readOnly ? '' : extractTblfm(node.text);
  const computedCells = new Set();
  if (tblfmStr) {
    const dims = { nrows: model.rows.length, ncols: nc };
    for (const f of parseTblfm(tblfmStr, dims)) {
      const t = f.target;
      if (t.kind === 'col')   { for (let r=1;r<model.rows.length;r++) computedCells.add(r+','+t.col); }
      else if (t.kind === 'row')   { for (let c=0;c<nc;c++) computedCells.add(t.row+','+c); }
      else if (t.kind === 'field') computedCells.add(t.row+','+t.col);
    }
  }
  // The Calculate "footer" is the last row when a @>$N= aggregate exists (there is no
  // separate footer construct — see mtApplyAggregate). Tag that row + its aggregate
  // cells so they style as a distinct summary footer and label each op by name.
  const totalRowIdx = mtHasFooter(tblfmStr) ? model.rows.length - 1 : -1;
  // Base header bar: the strip(s) atop the base (mtBaseChromeHtml). Whole-base ops live on the
  // base bullet's menu.
  let h = mtBaseChromeHtml(node, model, readOnly);
  // Inline (outline) collapse + row cap. When this base is the zoomed item, everything
  // shows; otherwise a collapsed base renders no grid and a capped one clamps the body.
  const _zoomed = zoomRoot.id === node.id;
  const _totalData = model.rows.length - 1 - (mtHasFooter(tblfmStr) ? 1 : 0);
  const _iv = baseInlineView(node.collapsed, node.baseRows, _totalData, _zoomed);
  if (_iv.collapsed) {
    // Collapsed: just the chrome + a summary/expand footer, no table at all.
    h += `<div class="mt-base-more" role="button" tabindex="0" aria-label="This base is collapsed. It has ${_totalData} row${_totalData === 1 ? '' : 's'}. Press Enter to zoom in and see it.">`
      + `<i class="fa-solid fa-table-cells" aria-hidden="true"></i> ${_totalData} row${_totalData === 1 ? '' : 's'} (collapsed)</div>`;
    const cHost = document.createElement('div');
    cHost.className = 'md-table-host mt-collapsed-host';
    cHost.dataset.id = node.id;
    cHost.innerHTML = h;
    mtWireBaseChrome(cHost, node);
    return cHost;
  }
  // One flat <table> (no thead/tbody) so the add-column cell's rowspan can cross
  // the whole grid — a rowspan can't span the thead↔tbody boundary.
  // UXP-19: the interactive base is role="grid" — HTML-AAM then maps its tr/th/td to
  // row/columnheader/gridcell for free, so the role is the only attribute needed for
  // the structure. The read-only render (search context) stays a native static table.
  h += '<div class="mt-scroll"><table class="md-table"' + (readOnly ? '' : ' role="grid" aria-label="Base"') + '>';
  // Header row: the column-control surface ("name-pill" model). The
  // editable name lives in a `.mt-name-pill`, which is ALSO the row-0 grid cell
  // (`.mt-cell` + data-r/data-c), so every cell nav/edit handler applies to it
  // unchanged. The surrounding `.mt-colhead` <th> is the menu+reorder zone — click
  // around the pill opens the Column menu, drag reorders — with the resize grip on its
  // right border. A computed (formula-targeted) header stays a plain read-only cell:
  // it can't be renamed.
  h += '<tr class="mt-headrow" data-r="0">';
  // The row-handle gutter is a pointer-only UI strip (drag/click), not data — hidden
  // from AT (the keyboard door to row ops is the cell context menu, Shift+F10).
  // Slice 4: a list table's rows are points, so it carries the same row handle as an authored base.
  const _qList = !!node.qbase && qbaseListScoped(node.qbase);
  const _rowh = !readOnly || _qList;
  if (_rowh) h += '<th class="mt-rowh mt-rowh-head" aria-hidden="true"></th>';
  const colComputed = c => { for (let r = 1; r <= lastData; r++) if (!computedCells.has(r+','+c)) return false; return lastData > 0; };
  for (let c=0;c<nc;c++) {
    const ch0 = computedCells.has('0,'+c);
    const nm = model.rows[0][c] || '';
    if (node.qbase) {
      // Slice 2: a query base's header is its sort door (mtWireQBaseSort). The state rides on the
      // <th> as aria-sort; the inner control keeps tabindex 0 because it is not a .mt-cell, so
      // the roving reset below never takes it out of the Tab order.
      const as = qbaseAriaSort(node.qbase.sort, c);
      h += `<th class="mt-cell mt-headcell${align[c]}" data-r="0" data-c="${c}"${as ? ` aria-sort="${as}"` : ''}${colStyle(c)}>`
         + `<span class="mt-qsort" data-c="${c}" role="button" tabindex="0" title="Sort by this column: ascending, descending, then document order. Right-click or Shift+F10 for column options">${mtInline(node, nm)}`
         + `<span class="mt-qsort-ind" aria-hidden="true">${as === 'ascending' ? ' ↑' : as === 'descending' ? ' ↓' : ''}</span></span></th>`;
    } else if (readOnly || ch0) {
      const ce = ch0 ? ' contenteditable="false" tabindex="0" aria-readonly="true"' : '';
      h += `<th class="mt-cell mt-headcell${align[c]}${ch0?' mt-computed':''}" data-r="0" data-c="${c}"${colStyle(c)}${ce}>${mtInline(node, nm)}</th>`;
    } else {
      h += `<th class="mt-colhead${align[c]}${colComputed(c) ? ' mt-col-computed' : ''}" data-c="${c}" draggable="true"${colStyle(c)} title="Drag to reorder · click for column options">`
         + `<span class="mt-cell mt-name-pill" data-r="0" data-c="${c}" contenteditable="true" role="textbox" aria-label="Column ${c+1} name" data-ph="Name">${mtInline(node, nm)}</span>`
         + `<span class="mt-col-open" aria-hidden="true" title="Column options">\u25be</span>`
         + `<span class="mt-col-resize" data-c="${c}" title="Drag to resize · double-click to auto-fit"></span>`
         + `</th>`;
    }
  }
  h += '</tr>';
  const _lastShown = _iv.shown;   // number of DATA rows to render inline (header excluded)
  // Phase C: a query base's plain-property columns write THROUGH to the source point, so
  // those cells (and only those) are editable inside the otherwise read-only grid.
  const _qFields = node.qbase ? qbaseColList(node.qbase.cols).map(x => x.field.trim()) : null;
  for (let r=1;r<model.rows.length;r++) {
    const isTotal = r === totalRowIdx;
    // clamp: skip data rows past the inline cap, but always keep the footer total row
    if (!isTotal && !_zoomed && r > _lastShown) continue;
    const nid = model.qids?.[r];
    h += `<tr data-r="${r}"${nid ? ` data-nid="${escQ(nid)}"` : ''}${isTotal ? ' class="mt-total-row"' : ''}>`;
    // The Calculate footer row is data-only (computed) and stays pinned last — no
    // reorder/menu handle; a plain inert stub keeps the column count aligned.
    if (_rowh) h += isTotal
      ? '<th class="mt-rowh mt-rowh-foot" aria-hidden="true"></th>'
      : `<th class="mt-rowh" data-r="${r}" draggable="true" title="Drag to reorder · click for row options" aria-hidden="true"></th>`;
    for (let c=0;c<nc;c++) {
      const cc = computedCells.has(r+','+c);
      // In the total row, an aggregated column's cell shows "<OpName> <value>" (the op
      // name via data-agg/CSS, value bold) instead of Σ; non-aggregated columns stay a
      // normal (blank) cell. Read-only is unchanged (it's still .mt-computed).
      const label = isTotal ? aggKindLabel(mtColAggKind(tblfmStr, c+1)) : '';
      if (label) {
        // ε: a formatted Number column formats its footer total too (money/measure/percent), so the
        // total reads like the cells above it. Display-only — the canonical aggregate lives in the
        // model/recompute and is never re-read from this HTML, so a formatted total is never persisted.
        const totRaw = model.rows[r][c] || '';
        const totFmt = node.colFmt?.[c];
        const totVal = totFmt != null && Number.isFinite(Number(String(totRaw).trim())) && String(totRaw).trim() !== ''
          ? escHtml(formatNumDisplay(Number(totRaw), totFmt)) : mtInline(node, totRaw);
        h += `<td class="mt-cell mt-computed mt-total-cell${align[c]}" data-r="${r}" data-c="${c}"${colStyle(c)} contenteditable="false" tabindex="0" aria-readonly="true" data-agg="${label}">${totVal}</td>`;
      } else if (isTotal) {
        // Footer row, non-aggregated column: data-only, never editable. Read-only like a
        // computed cell (so all the edit guards skip it) but blank and Σ-less.
        h += `<td class="mt-cell mt-computed mt-total-blank${align[c]}" data-r="${r}" data-c="${c}"${colStyle(c)} contenteditable="false" tabindex="0" aria-readonly="true"></td>`;
      } else {
        const qEdit = _qFields && qbaseFieldWritable(_qFields[c], node.qbase.scope);
        const qTitle = qEdit && _qFields[c] === 'title';   // slice 4: the Name cell renames its point
        const qTip = qTitle ? 'Edits rename the point' : `Edits write to the matching point's ${escQ(_qFields?.[c])} property`;
        h += `<td class="mt-cell${align[c]}${cc?' mt-computed' + (colComputed(c) ? '' : ' mt-computed-one'):''}${qEdit?' mt-qcell':''}" data-r="${r}" data-c="${c}"${colStyle(c)}${cc?' contenteditable="false" tabindex="0" aria-readonly="true"':(qEdit?` contenteditable="true" title="${qTip}"`:ro)}>${qTitle ? qbaseTitleHtml(nid) : mtCellHtml(node, model.rows[r][c]||'', c, _colRoles, r)}</td>`;
      }
    }
    h += '</tr>';
  }
  h += '</table></div>';
  if (_iv.clipped)
    h += `<div class="mt-base-more" role="button" tabindex="0" aria-label="${_iv.hidden} more row${_iv.hidden === 1 ? '' : 's'} not shown here. Press Enter to zoom in and see them all.">`
      + `<i class="fa-solid fa-angles-down" aria-hidden="true"></i> Zoom in to see ${_iv.hidden} more row${_iv.hidden === 1 ? '' : 's'}</div>`;

  const host = document.createElement('div');
  host.className = 'md-table-host';
  host.dataset.id = node.id;
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  mtWireQBaseEdit(host, node);   // Phase C: property cells write through (before the readOnly return)
  mtWireQBaseSort(host, node);   // slice 2: the header sorts (same readOnly-surviving placement)
  // Seed the roving tab stop (#443): exactly one cell carries tabindex 0 so Tab enters the
  // grid at a predictable cell (the first data cell, falling back to any cell — e.g. a
  // read-only query base whose only cells are computed). Applies to readOnly grids too.
  mtSetRovingCell(host, host.querySelector('.mt-cell[data-r="1"]') || host.querySelector('.mt-cell'));
  if (readOnly) return host;
  mtWireCells(host, node);
  mtInitGlobal();
  return host;
}
