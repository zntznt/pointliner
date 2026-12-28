
// ─── sequence pill + dialog (declaring a state set; parallels @var) ───────────

function seqKey() { return 'q' + Math.random().toString(36).slice(2, 9); }

function pruneSeqs(node) {
  if (!node.seq?.length) return;
  node.seq = node.seq.filter(q => node.text.includes(`[[seq:${q.key}]]`));
}
function pruneQueries(node) {
  if (!node.query?.length) return;
  node.query = node.query.filter(q => node.text.includes(`[[query:${q.key}]]`));
}

// Re-serialize a sequence record's states back to the "A B | C" definition form
// (the dialog's editable representation; doneFrom is the pipe position).
function seqDefString(sq) {
  // UXP-158: render the held band as a middle pipe when the sequence has one (heldFrom < doneFrom).
  const active = sq.states.slice(0, sq.heldFrom ?? sq.doneFrom).join(' ');
  const done = sq.states.slice(sq.doneFrom).join(' ');
  if (sq.heldFrom != null && sq.heldFrom < sq.doneFrom) {
    const held = sq.states.slice(sq.heldFrom, sq.doneFrom).join(' ');
    return active + ' | ' + held + ' | ' + done;
  }
  return active + ' | ' + done;
}

function renderSeqPill(key, sq) {
  if (!sq) return `<span class="seq-pill seq-bad" data-key="${escQ(key)}" aria-label="Sequence (missing data)"><span class="seq-ico"><i class="fa-solid fa-list-check" aria-hidden="true"></i></span> ?</span>`;
  // UXP-158: render the held band with its own pipe when present (active | held | done).
  const hf = sq.heldFrom != null && sq.heldFrom < sq.doneFrom ? sq.heldFrom : sq.doneFrom;
  const pipe = '<span class="seq-pipe">|</span>';
  const seg = (a, b) => sq.states.slice(a, b).map(escHtml).join(' ');
  const heldSeg = hf < sq.doneFrom ? seg(hf, sq.doneFrom) + pipe : '';
  const states = seg(0, hf) + pipe + heldSeg + seg(sq.doneFrom);
  const heldAria = hf < sq.doneFrom ? `held: ${escQ(sq.states.slice(hf, sq.doneFrom).join(' '))}; ` : '';
  return `<span class="seq-pill" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Sequence ${escQ(sq.name)}. Click to edit"`
    + ` aria-label="Sequence ${escQ(sq.name)}. Active: ${escQ(sq.states.slice(0, hf).join(' '))}; ${heldAria}done: ${escQ(sq.states.slice(sq.doneFrom).join(' '))}. Click to edit">`
    + `<span class="seq-ico"><i class="fa-solid fa-list-check"></i></span>`
    + `<span class="seq-name">${escHtml(sq.name)}</span>`
    + `<span class="seq-states">${states}</span>`
    + `<span class="seq-edit" role="button" tabindex="-1" aria-label="Edit sequence" title="Edit sequence"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

// renderQueryPill(key, q) — a live embedded search: runs q.expr over the current document
// and lists matching points as links, capped with a "+N more". Recomputes every render
// (no stored results), so it stays live like the math/cookie pills. It renders point
// TITLES only (never re-enters mdInline), so it needs no mirror-style re-entrancy guard;
// the host point excludes itself (queryRows), so a query never lists its own point.
function renderQueryPill(key, q) {
  if (!q) return `<span class="query-pill query-bad" data-key="${escQ(key)}" aria-label="Query (missing data)"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> ?</span>`;
  const expr = q.expr || '';
  // 4c: a folder-scoped pill (q.scope === 'folder') searches the whole reading set — own doc
  // live, other documents as saved — via the gen-memoized queryRowsFolder. With no workspace
  // connected the reading set IS the current document (a folder of one); the pill still says
  // it is folder-scoped so the narrowing is visible, never silent (query-folder-off, P4).
  // 4a: inside a cross-doc mirror the pill queries ITS OWN doc's retained tree (queryRows takes
  // an explicit root and computes that doc's seqs/vars/links itself) — never the live doc, which
  // would be a silently wrong result set. Rows carry data-doc so clicks navigate cross-doc.
  // A folder pill takes the folder path even inside a mirror: its answer is doc-independent.
  const folderScope = q.scope === 'folder';
  const folderLive = folderScope && !!workspaceIndex?.roots;
  const foreignRoot = !folderScope && _inlineDocId ? wsDocRoot(_inlineDocId) : null;
  const runQuery = () => folderScope ? queryRowsFolder(expr, cookieNode?.id)
    : foreignRoot ? queryRows(expr, foreignRoot, cookieNode?.id) : queryRowsMemo(expr, cookieNode?.id);
  const scopeCls = folderScope ? (folderLive ? ' query-folder' : ' query-folder-off') : '';
  const scopeTip = !folderScope ? '' : folderLive
    ? ' Searches the whole folder; other documents count as saved.'
    : ' Folder search: no folder is connected, so this shows the current document only.';
  // An unreadable filter inside the expression. No `typing` flag: a pill is COMMITTED text sitting
  // in a document, so there is no half-typed state to protect and a prefix miss ({count: is:tod})
  // should say so. This is why a 0 here is trustworthy now: either the search ran, or it explains.
  const probs = expr.trim() ? searchTermProblems(parseSearchQuery(expr), { states: [...knownStates()] }) : [];
  const probTip = probs.length ? ' ' + probs.map(p => p.message).join(' ') : '';
  // #541: the count variant is a compact INLINE number, not the block list — same record,
  // same live recompute, only the render differs. 0 is a valid, visible answer (P4).
  if (q.show === 'count') {
    const total = expr.trim() ? runQuery().total : 0;
    return `<span class="query-pill query-pill-count${scopeCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1"`
      + ` title="Count of: ${escQ(expr || 'empty query')}.${escQ(scopeTip)}${escQ(probTip)} Click to edit"`
      + ` aria-label="Count of ${escQ(expr || 'empty query')}: ${total} matching point${total === 1 ? '' : 's'}.${escQ(scopeTip)}${escQ(probTip)} Click to edit the search">`
      + `<span class="query-ico"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`
      + `<span class="query-count">${total}</span>`
      + `<span class="query-edit" role="button" tabindex="-1" aria-label="Edit query" title="Edit query"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  const { rows, total, truncated } = runQuery();
  const head = `<span class="query-head" contenteditable="false"><span class="query-ico"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`
    + `<span class="query-expr">${escHtml(expr || 'empty query')}</span>`
    + `<span class="query-count">${total}</span>`
    + `<span class="query-edit" role="button" tabindex="-1" aria-label="Edit query" title="Edit query"><i class="fa-solid fa-pen" aria-hidden="true"></i></span></span>`;
  let body;
  if (!expr.trim()) body = `<span class="query-empty">No query yet. Click to edit.</span>`;
  // The reason REPLACES "No matching points." rather than joining it: an unreadable filter did not
  // find zero, it never ran. Saying both would keep the confidently-wrong half on screen.
  else if (probs.length) body = `<span class="query-empty">${escHtml(probs.map(p => p.message).join(' '))}</span>`;
  else if (!total) body = `<span class="query-empty">No matching points.</span>`;
  else {
    const items = rows.map(r => {
      // 4c: a folder row from ANOTHER doc navigates cross-doc (data-doc) and names its document.
      const cross = folderLive && r.docId !== (root.docId || '');
      const docAttr = cross ? ` data-doc="${escQ(r.docId)}"` : (foreignRoot ? ` data-doc="${escQ(_inlineDocId)}"` : '');
      const hint = cross ? `<span class="query-doc"> · ${escHtml(displayName(workspaceIndex.nameByDocId.get(r.docId) || 'another document'))}</span>` : '';
      return `<a class="query-row node-link"${docAttr} data-target="${escQ(r.id)}" href="#" tabindex="-1">${escHtml(r.title)}${hint}</a>`;
    }).join('');
    const more = truncated ? `<span class="query-more">+${total - rows.length} more</span>` : '';
    body = `<span class="query-rows">${items}${more}</span>`;
  }
  return `<span class="query-pill${scopeCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1"`
    + (scopeTip ? ` title="${escQ(scopeTip.trim())}"` : '')
    + ` aria-label="Query ${escQ(expr)}: ${total} matching point${total === 1 ? '' : 's'}.${escQ(scopeTip)}${escQ(probTip)} Click a result to jump, or click the pill to edit its search.">`
    + head + body + `</span>`;
}
