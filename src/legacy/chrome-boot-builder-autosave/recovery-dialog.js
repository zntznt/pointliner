// Reading a browser copy must not attach its file or render its pills.
function browserCopyRow(copy, openCopy = false) {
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
  return row;
}

function browserBackupButton(raw, label) {
  const backup = document.createElement('button');
  backup.className = 'io-btn'; backup.type = 'button'; backup.textContent = label;
  backup.addEventListener('click', () => exportBrowserBackup(raw));
  return backup;
}

async function openBrowserCopies(fromWelcome = false) {
  closeFileMenu();
  const title = 'Recover browser copies';
  const cancel = fromWelcome ? () => openStarterGallery({ welcome: true }) : closeIo;
  ioCard.classList.remove('welcome');
  if (!fromWelcome) logoBtn.focus({ preventScroll: true });
  const _shell = openDialogShell({ icon: { fa: 'fa-solid fa-copy', fb: '⧉' }, title, onCancel: cancel });
  const status = document.createElement('p');
  status.className = 'io-lede'; status.setAttribute('role', 'status');
  status.textContent = 'Looking for copies in this browser…';
  _shell.body.appendChild(status);
  ioCard.scrollTop = 0;
  ioCard.querySelector('.io-close').focus();
  try {
    const { candidates, issues } = await readBrowserCopies();
    if (!status.isConnected) return;
    const openCopy = USE_DOCUMENT_REVISIONS && fromWelcome && _welcomeOpen;
    status.textContent = openCopy && candidates.length
      ? 'Open an independent copy or download it. Original files stay unchanged.'
      : candidates.length
      ? 'Choose a copy to preview and download. Your open document stays as it is.'
      : 'No readable copies found in this browser.';
    if (issues.length) status.textContent += ' Some storage or copies could not be read.';
    for (const copy of candidates) ioCard.appendChild(browserCopyRow(copy, openCopy));
    let n = 0;
    for (const issue of issues) {
      if (typeof issue.raw === 'string') ioCard.appendChild(browserBackupButton(issue.raw, 'Download unreadable record ' + (++n)));
    }
  } catch {
    status.textContent = 'Could not read browser copies. Your document has not changed.';
  }
}
document.getElementById('btn-browser-copies').addEventListener('click', () => openBrowserCopies());
