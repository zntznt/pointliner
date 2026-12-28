
// ─── templates ─────────────────────────────────────────────────────────────────
// Save a point's subtree as a named, reusable template (doc-level config on
// root.templates), then stamp fresh copies elsewhere via the /template picker.
const TEMPLATE_ICON = { fa: 'fa-solid fa-stamp', fb: '⧉' };   // #412: template wears its own glyph; fa-clone is deck-only (DL §1 one-glyph-one-meaning)

// Save-as-template door (bullet menu): name dialog defaulting to the point's text.
function openSaveTemplateDialog(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  const dflt = (textForDisplay(node) || '').split('\n')[0].trim().slice(0, 40);
  const exists = name => isSavedTemplateName(name);
  openInsertDialog({
    icon: TEMPLATE_ICON,
    title: 'Save as template',
    submitLabel: 'Save',
    fields: [
      { key: 'name', label: 'Template name', placeholder: 'e.g. Weekly review', value: dflt,
        hint: 'Saving over an existing name updates that template.' },
    ],
    validate: v => !!v.name,
    onSubmit: v => {
      const name = v.name.trim();
      const updating = exists(name);
      pushUndo();
      root.templates = upsertTemplate(root.templates, name, deepCloneNodeNewIds(node));
      markDirty();
      flashHint(`${updating ? 'Updated' : 'Saved'} template “${name}” (${ptsLabel(countPoints(node))})`);
    },
  });
}
function isSavedTemplateName(name) { return !!findTemplate(mergedTemplates(), name); }   // #583: a name colliding with a pack template is flagged too (the doc save shadows it)

// #518: "Add to data pack" — capture a subtree into a shareable pack (the authoring lever). It
// mirrors "Save as template" but the destination is a PACK's templates array, not the document's,
// so a whole game system (a sheet + an oracle + a deck) can be built as points and exported as one
// .json. Two fields: the template name + the pack name. An existing pack name ADDS to that pack; a
// new pack name creates one (the same collision-updates contract as Save-as-template). The subtree
// is deep-cloned with fresh ids, so its pills (incl. a stateful deck) ride the pack correctly.
function openAddToPackDialog(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  const dfltTpl = (textForDisplay(node) || '').split('\n')[0].trim().slice(0, 40);
  const packNames = (root.plugins || []).map(packLabel).filter(n => n && n !== '(unnamed)');
  const packHint = packNames.length
    ? `Existing packs: ${packNames.join(', ')}. A new name starts a new pack.`
    : 'This starts your first pack. Export it from File then Reusable packs to share.';
  openInsertDialog({
    icon: PACK_ICON,
    title: 'Add to a pack',
    submitLabel: 'Add',
    fields: [
      { key: 'tpl',  label: 'Template name', placeholder: 'e.g. Character sheet', value: dfltTpl,
        hint: 'How this subtree is listed in the pack, and in the /template picker.' },
      { key: 'pack', label: 'Pack name', placeholder: 'e.g. My game system',
        hint: packHint },
    ],
    validate: v => !!(v.tpl && v.tpl.trim() && v.pack && v.pack.trim()),
    onSubmit: v => {
      const tplName = v.tpl.trim(), packName = v.pack.trim();
      // find an existing pack by its display label, else create one
      let pack = (root.plugins || []).find(p => packLabel(p) === packName);
      pushUndo();
      if (!pack) { pack = newPluginPack(packName); root.plugins = [...(root.plugins || []), pack]; }
      root.plugins = upsertPackTemplate(root.plugins, pack.id, tplName, deepCloneNodeNewIds(node));
      markDirty();
      flashHint(`Added “${tplName}” to pack “${packName}” (${ptsLabel(countPoints(node))})`);
    },
  });
}

// /template door: a picker dialog listing saved templates; click stamps one here.
function openTemplatePicker(nodeId) {
  const list = mergedTemplates();   // #583: pack templates + doc templates (doc wins on a name tie)
  ioCard.innerHTML = '';

  // #1144: the GUIDE entry id is 'templates', not 'template'. openGuide matches on the entry id
  // alone (no covers fallback), so a near-miss silently opened the first entry, Shortcuts.
  ioCard.appendChild(dialogHead({ icon: TEMPLATE_ICON, title: 'Stamp a template', guideId: 'templates' }));

  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'io-lede';
    empty.textContent = 'No templates yet. Save a point as a template from its bullet menu, then stamp copies here.';
    ioCard.appendChild(empty);
  } else {
    const tlist = document.createElement('div'); tlist.className = 'tpl-list';
    list.forEach(tpl => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const pick = document.createElement('button');
      pick.className = 'tpl-pick'; pick.type = 'button';
      pick.setAttribute('aria-label', `Stamp template ${tpl.name}${tpl._pack ? ' (from a data pack)' : ''}`);
      const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = tpl.name;
      // #583: a pack template reads with a small "pack" badge so it's clear where it came from
      // (and, below, has no Forget button — it's managed in the data-pack manager, not here).
      if (tpl._pack) { const badge = document.createElement('span'); badge.className = 'tpl-pack-badge'; badge.textContent = 'pack'; nm.append(' ', badge); }
      const cnt = document.createElement('span'); cnt.className = 'tpl-count';
      cnt.textContent = ptsLabel(countPoints(tpl.node));
      pick.append(nm, cnt);
      pick.addEventListener('click', () => { closeIo(); stampTemplate(nodeId, tpl.name); });
      row.append(pick);
      if (!tpl._pack) {   // only a DOCUMENT template can be forgotten here (writes stay doc-only)
        const del = document.createElement('button');
        del.className = 'io-btn xsm'; del.type = 'button';
        setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' });
        del.title = 'Forget'; del.setAttribute('aria-label', `Forget template ${tpl.name}`);
        del.addEventListener('click', () => {
          pushUndo();
          root.templates = removeTemplate(root.templates, tpl.name);
          markDirty();
          flashHint(`Forgot template “${tpl.name}”`);
          openTemplatePicker(nodeId); // re-render the picker in place
        });
        row.append(del);
      }
      tlist.appendChild(row);
    });
    ioCard.appendChild(tlist);
  }

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', closeIo);
  foot.append(closeBtn); ioCard.appendChild(foot);

  dialogSession.open(closeIo, { keep: true });   // drawn again in place (UXP-81)
  ioCard.setAttribute('aria-label', 'Stamp a template');
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || closeBtn).focus(); });
}
