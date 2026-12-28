
// The document switcher (brief #5b): an io-card list of the connected folder's .opml docs.
// Click a row → switch; trash → delete (confirmed); "+ New document" → create. Rows are
// keyboard-operable (↑/↓ move, Enter switches, Delete removes). Re-renders in place after a
// delete (the list shrinks; deleting the current doc switches first). Mirrors the
// openTemplatePicker list pattern (same .tpl-* CSS), so it reads identically.
async function openWorkspaceSwitcher() {
  if (!docLocation.directory) return;
  let names;
  try { names = await listWorkspaceNames(docLocation.directory); }
  catch (e) { flashError('Could not read the folder: ' + (e.message || e)); return; }

  ioCard.innerHTML = '';
  ioCard.appendChild(dialogHead({ icon: { fa: 'fa-solid fa-folder-open', fb: '▣' }, title: 'Documents' }));

  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = 'Folder: ' + (docLocation.directory.name || 'folder');
  ioCard.appendChild(sub);

  if (names.length) {
    const tlist = document.createElement('div'); tlist.className = 'tpl-list';
    names.forEach(name => {
      const isCur = name === docLocation.name;
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button');
      pick.className = 'tpl-pick'; pick.type = 'button';
      pick.setAttribute('aria-label', 'Open ' + displayName(name) + (isCur ? ' (current document)' : ''));
      if (isCur) pick.setAttribute('aria-current', 'true');
      const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = displayName(name);
      const tag = document.createElement('span'); tag.className = 'tpl-count'; tag.textContent = isCur ? 'current' : '';
      pick.append(nm, tag);
      pick.addEventListener('click', async () => { closeIo(); await switchWorkspaceDoc(name); });
      const del = document.createElement('button');
      del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-trash-can', fb: '🗑' });
      del.title = 'Delete'; del.setAttribute('aria-label', 'Delete ' + displayName(name));
      del.addEventListener('click', async () => { if (await deleteWorkspaceDoc(name)) openWorkspaceSwitcher(); });
      row.append(pick, del);
      tlist.appendChild(row);
    });
    // ↑/↓ move between rows, Delete removes the focused row's doc (Enter is the button default).
    tlist.addEventListener('keydown', e => {
      const picks = [...tlist.querySelectorAll('.tpl-pick')];
      const i = picks.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); picks[Math.min(i + 1, picks.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); picks[Math.max(i - 1, 0)]?.focus(); }
      else if (e.key === 'Delete' && i >= 0) { e.preventDefault(); document.activeElement.closest('.tpl-row')?.querySelector('.io-btn')?.click(); }
    });
    ioCard.appendChild(tlist);
  } else {
    const empty = document.createElement('p');
    empty.className = 'io-lede';
    empty.textContent = 'No documents in this folder yet. Create one below.';
    ioCard.appendChild(empty);
  }

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const newBtn = document.createElement('button'); newBtn.className = 'io-btn'; newBtn.textContent = '+ New document';
  newBtn.setAttribute('aria-label', 'New document in the folder');
  newBtn.addEventListener('click', async () => { closeIo(); await newWorkspaceDoc(); });
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', closeIo);
  foot.append(closeBtn, newBtn); ioCard.appendChild(foot);

  dialogSession.open(closeIo, { keep: true });   // drawn again in place (UXP-81)
  ioCard.setAttribute('aria-label', 'Folder documents');
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick[aria-current]') || ioCard.querySelector('.tpl-pick') || newBtn).focus(); });
}

// #1243: view/set the document session seed. A seed makes on-action draws (dice, deck shuffles, a
// roll's pick) reproducible, so a shared copy on the same seed reproduces the session. Blank turns it
// off (back to fresh Math.random). Rides the shared openInsertDialog harness; prefills a fresh seed
// when off, so a click-through activates reproducible play.
function openSeedDialog() {
  const cur = root.seed;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-dice-d20', fb: '🎲' },
    title: 'Random seed',
    submitLabel: cur != null ? 'Update seed' : 'Set seed',
    fields: [
      { key: 'seed', label: 'Seed number', placeholder: 'A whole number, or blank to turn off',
        value: cur != null ? String(cur) : String(estNewSeed()) },
    ],
    validate: v => { const s = String(v.seed || '').trim(); return s === '' || /^\d+$/.test(s); },
    onSubmit: v => {
      const s = String(v.seed || '').trim();
      if (!s) { setDocSeed(null); flashHint('Random seed off. Rolls in this document use fresh randomness again.'); return; }
      setDocSeed(parseInt(s, 10));
      flashHint('Seed set. Dice, decks and rolls in this document now follow it, so a shared copy on the same seed reproduces the session.');
    },
  });
}
