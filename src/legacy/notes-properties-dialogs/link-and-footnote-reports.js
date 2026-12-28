
// Broken-links report (backlog #4): a maintenance view of every dangling link: same-doc AND, when a
// folder is connected, cross-doc. The first consumer of the pure collectBrokenLinks. Mirrors the
// openWorkspaceSwitcher io-card list idiom (same .tpl-* rows + keyboard nav). A row navigates to the
// SOURCE point (where the broken link lives, so you can fix it): zoomInto same-doc, followLinkTarget
// cross-doc (which switches the file first). Clean report → a reassuring empty state, not a dead panel.
function showBrokenLinksReport() {
  const titleOf = (id) => { const n = nodeById(id); return n ? pickerTitle(n) : ''; };
  const rows = collectBrokenLinks(collectLinks(), titleOf, workspaceIndex, root.docId);

  ioCard.innerHTML = '';
  ioCard.appendChild(dialogHead({ icon: { fa: 'fa-solid fa-link-slash', fb: '⚠' }, title: 'Broken links', guideId: 'broken-links' }));

  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = rows.length
    ? `${rows.length} link${rows.length === 1 ? '' : 's'} point at a missing target. Click one to jump to the point that holds it.`
    : (workspaceIndex ? 'No broken links in this document or across the folder.' : 'No broken links in this document.');
  ioCard.appendChild(sub);

  // #845: files the folder scan skipped for lacking an identity mark cause exactly the breakage
  // this report is opened to diagnose (links read broken, folder search misses them), so the
  // explanation and the remedy are named here rather than skipped in silence.
  const unmarkedMsg = unmarkedFilesNote(workspaceIndex ? workspaceIndex.unmarked : 0);
  if (unmarkedMsg) {
    const um = document.createElement('p');
    um.className = 'io-lede';
    um.textContent = unmarkedMsg;
    ioCard.appendChild(um);
  }

  if (rows.length) {
    const list = document.createElement('div'); list.className = 'tpl-list';
    rows.forEach(r => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button'); pick.className = 'tpl-pick'; pick.type = 'button';
      const nm = document.createElement('span'); nm.className = 'tpl-name';
      nm.textContent = r.srcTitle;
      const tag = document.createElement('span'); tag.className = 'tpl-count';
      // the target id is opaque; the cross-doc name is the useful locator, so show it when we have it
      tag.textContent = r.scope === 'cross' ? ('in ' + (r.dstDocName || 'another document')) : 'missing';
      pick.append(nm, tag);
      const where = r.scope === 'cross' ? (r.dstDocName ? ' in ' + r.dstDocName : ' in another document') : '';
      pick.setAttribute('aria-label', `Broken link in “${r.srcTitle}” pointing to a missing target${where}. Jump to the source point.`);
      pick.addEventListener('click', () => {
        closeIo();
        if (r.scope === 'cross') followLinkTarget(root.docId, r.srcId);   // source is in THIS doc; just zoom to it
        else zoomInto(r.srcId);
      });
      row.append(pick);
      list.appendChild(row);
    });
    list.addEventListener('keydown', e => {
      const picks = [...list.querySelectorAll('.tpl-pick')];
      const i = picks.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
    });
    ioCard.appendChild(list);
  }

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', closeIo);
  foot.append(closeBtn); ioCard.appendChild(foot);

  dialogSession.open(closeIo, { keep: true });
  ioCard.setAttribute('aria-label', 'Broken links report');
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || closeBtn).focus(); });
}

// Phase B: remove a footnote from the doc store. Undoable (pushUndo). Deleting a REFERENCED footnote
// leaves its [^id] markers, which then render as the unwritten cue (recoverable by undo) — the manager
// highlights unreferenced ones because those are the intended cleanup target.
function deleteFootnote(id) {
  if (!Array.isArray(root.footnotes)) return false;
  const i = root.footnotes.findIndex(f => f.id === id);
  if (i < 0) return false;
  pushUndo();
  root.footnotes.splice(i, 1);
  markDirty();
  render();
  return true;
}

// Phase B: the Footnotes manager. A File-menu report (the Broken-links family), built on the shared
// dialog shell so it inherits every shell fix. Lists every footnote with its document-order number
// (orphans last), jumps to a footnote's first reference (and opens its editor), copies a footnote's
// link to paste and cite it again, and deletes one (orphans highlighted). This is where footnotes are
// deleted — nothing prunes them automatically (Phase A).
function showFootnotesReport() {
  const rows = footnoteReport(root);
  const orphans = rows.filter(r => r.number == null).length;
  const _shell = openDialogShell({
    icon: { fa: 'fa-solid fa-superscript', fb: '†' },
    title: 'Footnotes',
    ariaLabel: 'Footnotes manager',
    guideId: 'footnotes',
  });

  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = rows.length
    ? `${rows.length} footnote${rows.length === 1 ? '' : 's'} in this document${orphans ? `, ${orphans} unreferenced` : ''}. Copy a link to cite one again; delete an unreferenced one.`
    : 'No footnotes yet. Select some text in a point and choose Footnote to add one.';
  _shell.body.appendChild(sub);

  if (rows.length) {
    const list = document.createElement('div'); list.className = 'tpl-list';
    rows.forEach(r => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button'); pick.className = 'tpl-pick'; pick.type = 'button';
      const nm = document.createElement('span'); nm.className = 'tpl-name';
      nm.textContent = (r.number != null ? `[${r.number}] ` : '') + (r.text || '(empty)');
      const tag = document.createElement('span'); tag.className = 'tpl-count';
      tag.textContent = r.refCount === 0 ? 'unreferenced' : `${r.refCount} use${r.refCount === 1 ? '' : 's'}`;
      pick.append(nm, tag);
      pick.setAttribute('aria-label', r.firstRefId
        ? `Footnote ${r.number}: ${r.text || 'empty'}. ${r.refCount} reference${r.refCount === 1 ? '' : 's'}. Jump to the first and edit it.`
        : `Unreferenced footnote: ${r.text || 'empty'}. Copy its link to cite it, or delete it.`);
      pick.addEventListener('click', () => {
        if (!r.firstRefId) { flashHint('This footnote is not cited anywhere. Copy its link to cite it, or delete it.'); return; }
        closeIo();
        focusNode(r.firstRefId);      // land the caret in the citing point, scrolled into view
        showFnPanel(r.firstRefId);    // open the footnote editor on it
      });

      const copy = document.createElement('button'); copy.className = 'io-btn xsm'; copy.type = 'button';
      copy.textContent = 'Copy';
      copy.title = 'Copy this footnote’s link';
      copy.setAttribute('aria-label', `Copy the link for footnote ${r.number != null ? r.number : '(unreferenced)'} to paste and cite it again`);
      copy.addEventListener('click', () => copyTextToClipboard(`[^${r.id}]`, 'Footnote link copied. Paste it into a point to cite this footnote again.', clipboardFailMessage('footnote')));

      const del = document.createElement('button'); del.className = 'io-btn xsm' + (r.number == null ? ' danger' : ''); del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-trash-can', fb: '🗑' });
      del.title = 'Delete this footnote';
      del.setAttribute('aria-label', `Delete footnote ${r.number != null ? r.number : '(unreferenced)'}`);
      del.addEventListener('click', () => { if (deleteFootnote(r.id)) showFootnotesReport(); });

      row.append(pick, copy, del);
      list.appendChild(row);
    });
    // ↑/↓ move between rows; Delete removes the focused row's footnote (mirrors openWorkspaceSwitcher).
    list.addEventListener('keydown', e => {
      const picks = [...list.querySelectorAll('.tpl-pick')];
      const i = picks.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
      else if (e.key === 'Delete' && i >= 0) { e.preventDefault(); document.activeElement.closest('.tpl-row')?.querySelector('.io-btn:last-child')?.click(); }
    });
    _shell.body.appendChild(list);
  }

  _shell.mountFooter([{ label: 'Close', role: 'dismiss' }]);
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || ioCard.querySelector('.io-btn')).focus(); });
}

// Phase C: the "cite an existing footnote" picker — a P2 front door for reuse from the @ menu. Lists
// every WRITTEN footnote (an empty one is not worth citing) and, on pick, drops a [^id] marker at the
// caret so the SAME store footnote is cited again. Built on the shared shell (like the manager). The
// caret splice point is captured before the dialog opens (offset), exactly as the link/image dialogs do.
function openCitePicker(nodeId, place) {
  const rows = footnoteReport(root).filter(r => r.text.trim());
  if (!rows.length) {
    dialogSession.form?.cancel();   // from All commands: back to the window, not to the point behind it
    flashHint('No footnotes to cite yet. Choose Footnote to write one first.');
    return;
  }
  const _shell = openDialogShell({
    icon: { fa: 'fa-solid fa-superscript', fb: '†' },
    title: 'Cite a footnote',
    ariaLabel: 'Cite an existing footnote',
    guideId: 'footnotes',
  });
  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = 'Pick a footnote to cite here. The same source can be cited more than once.';
  _shell.body.appendChild(sub);

  const list = document.createElement('div'); list.className = 'tpl-list';
  rows.forEach(r => {
    const row = document.createElement('div'); row.className = 'tpl-row';
    const pick = document.createElement('button'); pick.className = 'tpl-pick'; pick.type = 'button';
    const nm = document.createElement('span'); nm.className = 'tpl-name';
    nm.textContent = (r.number != null ? `[${r.number}] ` : '') + r.text;
    const tag = document.createElement('span'); tag.className = 'tpl-count';
    tag.textContent = r.refCount === 0 ? 'unreferenced' : `${r.refCount} use${r.refCount === 1 ? '' : 's'}`;
    pick.append(nm, tag);
    pick.setAttribute('aria-label', `Cite footnote ${r.number != null ? r.number : '(unreferenced)'}: ${r.text}`);
    pick.addEventListener('click', () => { closeIo(); applyInlineInsertion(nodeId, place.offset, `[^${r.id}]`); });
    row.append(pick);
    list.appendChild(row);
  });
  list.addEventListener('keydown', e => {
    const picks = [...list.querySelectorAll('.tpl-pick')];
    const i = picks.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
  });
  _shell.body.appendChild(list);

  _shell.mountFooter([{ label: 'Cancel', role: 'dismiss' }]);
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || ioCard.querySelector('.io-btn')).focus(); });
}

// Stamp a fresh copy of a saved template as a new point. Replaces the invoking
// point when it's empty and childless (typed /template on a blank line); otherwise
// inserts as the next sibling. Mirrors createBaseAt's blur-before-mutate discipline.
// "Empty" is isEmptyPoint, so a point with a note or properties is never replaced (#1580). It
// ignores the edit stamps, which a point typed into and cleared again still carries (see
// pointHasOwnContent).
function stampTemplate(nodeId, name) {
  const tpl = findTemplate(mergedTemplates(), name);   // #583: pack templates are stampable too (doc wins on a name tie)
  if (!tpl) return;
  const node = nodeById(nodeId);
  if (!node) return;
  // leave text-edit first; a still-editing node's blur-during-render would clobber text
  if (activeContentId === nodeId) {
    const el = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (el) el.blur();
  }
  const cur = nodeById(nodeId); if (!cur) return;
  const parent = parentOf(nodeId);
  if (!parent) return;
  const clone = deepCloneNodeNewIds(tpl.node);
  pushUndo();
  const idx = parent.children.findIndex(c => c.id === nodeId);
  if (idx === -1) return; // invoking point not under its parent (shouldn't happen) — don't splice blind
  if (isEmptyPoint(cur, { ignoreStamps: true })) parent.children.splice(idx, 1, clone); // replace an empty point (its stamps are not content)
  else parent.children.splice(idx + 1, 0, clone);                                       // else insert after
  buildIndex(root, null); // re-index the whole stamped subtree (clone + descendants)
  markDirty();
  render();
  focusNode(clone.id);
  flashHint(`Stamped “${tpl.name}” (${ptsLabel(countPoints(clone))})`);
}
