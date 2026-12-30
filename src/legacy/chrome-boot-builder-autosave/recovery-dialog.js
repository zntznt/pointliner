function onlyOpfsUnavailable(issues) {
  return issues.length === 2 && ['opfs', 'v2-opfs'].every(store => issues.some(i =>
    i.store === store && i.reason === 'unavailable' && i.slot === undefined));
}

// Reading a browser copy must not attach its file or render its pills.
function recoveryHeads({ candidates, issues }) {
  const groups = new Map(), heads = new Set();
  // A downloaded copy can have localStorage but no OPFS. Offer a detached
  // local draft, never destructive actions, when both OPFS roots are absent.
  const localFile = location.protocol === 'file:' && onlyOpfsUnavailable(issues);
  if (issues.length && !localFile) return heads;
  for (const copy of candidates) {
    if (!copy.sources.some(s => s.kind === 'live')) continue;
    if (!groups.has(copy.docId)) groups.set(copy.docId, []);
    groups.get(copy.docId).push(copy);
  }
  for (const group of groups.values()) {
    if (group.some(c => !c.envelope || c.displaced)) continue;
    const older = new Set();
    for (const copy of group) {
      const r = JSON.parse(copy.envelope);
      older.add(r.parentRevisionId); older.add(r.checkpoint); older.add(r.resumedFrom);
    }
    const tips = group.filter(c => !older.has(c.sources[0].slot));
    if (tips.length === 1) heads.add(tips[0]);
  }
  return heads;
}

// Inventory verifies docId even for legacy copies. A displaced copy's
// claimed identity isn't proof of ownership; keep it on its own.
function groupBrowserDrafts(candidates, heads) {
  const groups = [], byId = new Map();
  for (const copy of candidates) {
    const docId = !copy.displaced && typeof copy.docId === 'string' && copy.docId.trim()
      ? copy.docId : null;
    let group = byId.get(docId);
    if (!group) {
      group = { docId, head: null, history: [] };
      groups.push(group);
      if (docId !== null) byId.set(docId, group);
    }
    if (docId !== null && heads.has(copy)) group.head = copy;
    else group.history.push(copy);
  }
  return groups;
}

function continueRevision(copy, row) {
  const current = () => (!row || (row.isConnected && row.open)) && _welcomeOpen && !diskTargetOpen() && docIsBlank(root);
  return withRecoveryLock('publish', async () => {
    const heads = recoveryHeads(await readBrowserCopies());
    if (!current()) return;
    if ((!row && heads.size !== 1) || ![...heads].some(c => c.envelope === copy.envelope)) {
      flashError('The browser copies changed. Reopen the list before continuing.'); return;
    }
    const data = decodeBootCopy(copy.raw), xml = browserCopyOpml(copy.raw);
    if (!xml) { flashError('Cannot resume safely. Download Original JSON to keep the original.'); return; }
    const tree = fromOpml(xml);
    tree.docId = copy.docId;
    adoptDoc(tree, { fileName: typeof data.fileName === 'string' ? data.fileName : 'unsaved',
      restoreFocusId: data.focusedId });
    resumedRevision = copy.sources[0].slot;
    applyRecoveredView(recoveryView(data, VERBOSITY_TIERS, ACCENT_PRESETS));
    render();
  });
}

function browserCopyRow(copy, openCopy = false, refresh = null, head = false) {
  const data = JSON.parse(copy.raw);
  const name = typeof data.fileName === 'string' && data.fileName !== 'unsaved' && data.fileName || 'Untitled';
  const labels = { local: 'Browser', opfs: 'Browser file', previous: 'Restore slot', 'v2-local': 'Browser revision', 'v2-opfs': 'Browser file revision' };
  const sources = [...new Set(copy.sources.map(s => (labels[s.store] || 'Browser') + (s.kind ? ' · ' + s.kind : '')))];
  if (copy.displaced) sources.push('Saved under another document');
  const date = new Date(typeof data.savedAt === 'number' ? data.savedAt : NaN);
  const time = Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unknown';
  const row = document.createElement('details'); row.className = 'browser-copy';
  const summary = document.createElement('summary'); summary.tabIndex = 0;
  const points = data.root.children;
  const first = points[0]?.text.trim().slice(0, 80);
  summary.textContent = first ? name + ' · ' + first : name;
  const meta = document.createElement('small');
  meta.textContent = [time, ...sources].join(' · ');
  summary.appendChild(meta);
  const preview = document.createElement('p');
  preview.textContent = points.slice(0, 5).map(n => n.text.slice(0, 160)).join('\n').trim() || 'No top-level text';
  if (points.length > 5) preview.textContent += '\n…';
  const save = document.createElement('button');
  save.className = 'io-btn'; save.type = 'button'; save.textContent = 'Download copy';
  save.addEventListener('click', () => exportBrowserCopy(copy.raw));
  const actions = document.createElement('div'); actions.className = 'io-foot';
  actions.append(browserBackupButton(copy.raw, 'Original JSON'), save);
  if (head) {
    meta.textContent = (location.protocol === 'file:' ? 'Browser draft · ' : 'Latest · ') + meta.textContent;
    if (openCopy) {
      const resume = document.createElement('button');
      resume.type = 'button'; resume.className = 'io-btn'; resume.textContent = 'Continue';
      resume.onclick = () => continueRevision(copy, row);
      actions.prepend(resume);
    }
  }
  if (openCopy) {
    const open = document.createElement('button');
    open.className = 'io-btn'; open.type = 'button'; open.textContent = 'Open as copy';
    open.addEventListener('click', () => {
      if (!row.isConnected || !_welcomeOpen || diskTargetOpen() || !docIsBlank(root)) return;
      try {
        const xml = browserCopyOpml(copy.raw);
        if (!xml) throw Error('lossy');
        adoptDoc(fromOpml(xml));
        markDirty();
      } catch { flashError('Could not open a complete copy. Download Original JSON to keep the original.'); }
    });
    actions.appendChild(open);
  }
  row.append(summary, preview, actions);
  if (refresh && copy.envelope && copy.docId !== root.docId && !JSON.parse(copy.envelope).bufferFor) {
    addRevisionRemoval(row, actions, copy, refresh);
  }
  return row;
}

function browserBackupButton(raw, label) {
  const backup = document.createElement('button');
  backup.className = 'io-btn'; backup.type = 'button'; backup.textContent = label;
  backup.addEventListener('click', () => exportBrowserBackup(raw));
  return backup;
}

// Browser metadata never supplies a save target. A separate gesture opens
// the current bytes from the remembered handle, not the preview beside it.
async function rememberedRecoveryTarget() {
  try {
    const folder = hasWorkspace && await idbGet(WORKSPACE_KEY);
    if (folder?.dir && folder.name) return folder;
    const file = await idbGet(LASTFILE_KEY);
    return file?.handle?.requestPermission && file.name ? file : null;
  } catch { return null; }
}

function recoveryTargetButton(target) {
  const button = document.createElement('button');
  button.className = 'io-btn'; button.type = 'button';
  const { dir, name } = target;
  button.textContent = (dir ? 'Reopen folder: ' + dir.name + ' / ' : 'Reopen file: ') + name;
  button.addEventListener('click', async () => {
    const same = folderConnectionGuard(), generation = documentEdits.generation;
    const current = () => button.isConnected && _welcomeOpen && same() && !diskTargetOpen() &&
      documentEdits.generation === generation && docIsBlank(root);
    if (!current() || button.disabled) return;
    button.disabled = true;
    try {
      const source = dir || target.handle;
      if (await source.requestPermission({ mode: 'readwrite' }) !== 'granted') throw Error('permission');
      if (!current()) return;
      const handle = dir ? await dir.getFileHandle(name) : source;
      if (!current()) return;
      const file = await handle.getFile();
      const text = await file.text();
      if (!current()) return;
      // A file changed outside the app can still be valid XML. Never give
      // a partial import or a non-outline an automatic write target.
      const xml = new DOMParser().parseFromString(text, 'application/xml');
      if (!xml.querySelector('opml > body') || xml.documentElement.tagName !== 'opml') throw Error('not OPML');
      const tree = fromOpml(text);
      if (tree.loadReport.newer || tree.loadReport.dropped.length) throw Error('incomplete');
      if (dir) docLocation.connect(dir, target.id);
      else fileVersions.recordText(handle, text);
      adoptDoc(tree, { fileName: file.name, fileHandle: handle, workspaceFile: dir ? handle : null });
      if (dir) {
        fileVersions.observe(file);
        startWorkspaceWatch();
        const revision = docLocation.folderRevision;
        await restoreOpenTabs(dir);
        if (docLocation.folderRevision !== revision || fileBinding.folderHandle !== handle) return;
        registerWorkspaceTab();
        refreshWorkspaceIndex();
        renderDocTabs();
      }
    } catch {
      if (current()) flashError('Could not reopen this file. Check access or choose a browser copy.');
    } finally { button.disabled = false; }
  });
  return button;
}

function browserDraftHistory(rows) {
  const history = document.createElement('details'); history.className = 'io-disclose draft-history';
  const summary = document.createElement('summary'); summary.tabIndex = 0;
  summary.textContent = 'Other copies of this draft (' + rows.length + ')';
  const list = document.createElement('div'); list.append(...rows);
  history.append(summary, list);
  history.addEventListener('toggle', () => {
    if (!history.open) for (const row of rows) row.open = false;
  });
  return history;
}

async function openBrowserCopies(fromWelcome = false, inventory = null) {
  closeFileMenu();
  const title = 'Recover browser copies';
  const cancel = fromWelcome ? () => openStarterGallery({ welcome: true }) : closeIo;
  ioCard.classList.remove('welcome');
  if (!fromWelcome) logoBtn.focus({ preventScroll: true });
  const _shell = openDialogShell({ icon: { fa: 'fa-solid fa-download', fb: '⇩' }, title, onCancel: cancel });
  const status = document.createElement('p');
  status.className = 'io-lede'; status.setAttribute('role', 'status');
  status.textContent = 'Looking for copies in this browser…';
  _shell.body.appendChild(status);
  ioCard.scrollTop = 0;
  ioCard.querySelector('.io-close').focus();
  try {
    const { candidates, issues } = inventory || await readBrowserCopies();
    if (!status.isConnected) return;
    const openCopy = USE_DOCUMENT_REVISIONS && fromWelcome && _welcomeOpen;
    if (openCopy) {
      const target = await rememberedRecoveryTarget();
      if (!status.isConnected) return;
      if (target) ioCard.appendChild(recoveryTargetButton(target));
    }
    status.textContent = openCopy && candidates.length
      ? 'Choose a browser revision. Continuing does not reconnect a file.'
      : candidates.length
      ? 'Choose a copy to preview and download. Your open document stays as it is.'
      : 'No readable copies found in this browser.';
    if (issues.length) status.textContent += ' Some storage or copies could not be read.';
    const refresh = USE_DOCUMENT_REVISIONS && !issues.length && navigator.locks?.request
      ? () => openBrowserCopies(fromWelcome) : null;
    const heads = recoveryHeads({ candidates, issues });
    const groups = groupBrowserDrafts(candidates, heads);
    groups.sort((a, b) => Number(!!b.head) - Number(!!a.head));
    for (const { head, history } of groups) {
      const rows = history.map(copy => browserCopyRow(copy, openCopy, refresh));
      if (!head) { ioCard.append(...rows); continue; }
      const latest = browserCopyRow(head, openCopy, refresh, true);
      latest.classList.add('draft-head');
      ioCard.appendChild(latest);
      if (rows.length) ioCard.appendChild(browserDraftHistory(rows));
    }
    let n = 0;
    for (const issue of issues) {
      if (typeof issue.raw === 'string') ioCard.appendChild(browserBackupButton(issue.raw, 'Download unreadable record ' + (++n)));
    }
  } catch {
    status.textContent = 'Could not read browser copies. Your document has not changed.';
  }
}
document.getElementById('btn-browser-copies').addEventListener('click', () => openBrowserCopies());

function addRevisionRemoval(row, actions, copy, refresh) {
  const remove = document.createElement('button');
  remove.type = 'button'; remove.className = 'io-btn'; remove.textContent = 'Remove…';
  actions.appendChild(remove);
  remove.onclick = () => {
    remove.disabled = true;
    const panel = document.createElement('div');
    const note = document.createElement('p');
    note.setAttribute('role', 'status');
    note.textContent = 'This may be the only copy. Download Original JSON above, then select that file to verify it locally.';
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json'; input.style.maxWidth = '100%';
    input.setAttribute('aria-label', 'Verify Original JSON');
    const foot = document.createElement('div'); foot.className = 'io-foot';
    const keep = document.createElement('button'), confirm = document.createElement('button');
    keep.type = confirm.type = 'button'; keep.className = 'io-btn'; confirm.className = 'io-btn danger';
    keep.textContent = 'Keep'; confirm.textContent = 'Remove this revision'; confirm.disabled = true;
    keep.onclick = () => { panel.remove(); remove.disabled = false; remove.focus(); };
    input.onchange = async () => {
      confirm.disabled = true;
      const file = input.files[0];
      let match = false;
      try { match = file?.size === new Blob([copy.raw]).size && await file.text() === copy.raw; }
      catch { /* unreadable backup */ }
      if (input.files[0] !== file) return;
      confirm.disabled = !match;
      note.textContent = match ? 'Backup verified. Remove only this revision from this browser?' : 'Select the matching Original JSON backup.';
    };
    confirm.onclick = async () => {
      if (confirm.disabled) return;
      input.disabled = keep.disabled = confirm.disabled = true;
      const current = () => panel.isConnected && !row.closest('details:not([open])') && root.docId !== copy.docId;
      const [{ store, slot }] = copy.sources;
      let removed = false;
      try {
        removed = await navigator.locks.request('pointliner-open:' + copy.docId, { ifAvailable: true }, lock =>
          lock && current() && withRecoveryLock('publish', async () => {
            const { candidates, issues } = await readBrowserCopies();
            if (issues.length || !candidates.some(c => c.envelope === copy.envelope && c.sources[0].store === store)) return false;
            return removeRevisionBytes(store, slot, copy.envelope, current);
          }));
      } catch { /* fail closed */ }
      if (!panel.isConnected) return;
      if (removed === true) return refresh();
      note.textContent = 'Could not remove this revision. Close other tabs using it and reopen the list.';
      keep.disabled = false; keep.focus();
    };
    foot.append(keep, confirm); panel.append(note, input, foot); row.appendChild(panel); input.focus();
  };
}
