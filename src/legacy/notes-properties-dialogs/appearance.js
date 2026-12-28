
// ─── appearance config dialog (#464) ───────────────────────────────────────────
// One "Appearance" dialog (File menu) to give a tag an on-brand color and a property key an
// icon. Display-only, keyed by name, stored on root.appearance (round-trips as <_appearance>).
// Two sections: Tags (name + 8 swatches) and Properties (key + the curated icon shortlist).
const APPEARANCE_ICON = { fa: 'fa-solid fa-image', fb: '🎨' };
let _apprFocus = 'tag'; // which section's input to focus after an in-place re-render ('tag' | 'prop') (#464)
function openAppearanceDialog() {
  root.appearance = root.appearance || { tags: {}, props: {} };
  const ap = root.appearance;
  // UXP-247: this dialog re-renders itself after every swatch/icon commit, and `freshOnly`
  // tells the shell that a draft may be restored on a FIRST open only — restoring mid-rebuild would
  // push a stale name over the input being typed into.
  const _shell = openDialogShell({
    icon: APPEARANCE_ICON, title: 'Tag & property styling', guideId: 'appearance',
    ariaLabel: 'Tag and property styling',
    draftKey: 'appearance-dialog',
    // lookups, not stored state, so the seeds are blank and "matches" reduces to "was anything typed"
    seeds: { tag: '', prop: '' }, freshOnly: true,
  });

  const commit = (msg) => { markDirty(); render(); if (msg) flashHint(msg); openAppearanceDialog(); };

  // ── Tags → color ──
  const tagField = document.createElement('div'); tagField.className = 'io-field';
  const tagLbl = document.createElement('label'); tagLbl.textContent = 'Tag color';
  const tagIn = document.createElement('input'); tagIn.type = 'text'; tagIn.placeholder = 'a tag name, e.g. urgent';
  tagIn.spellcheck = false; tagIn.autocomplete = 'off'; tagIn.setAttribute('aria-label', 'Tag name to color');
  tagField.append(tagLbl, tagIn);
  const swatches = document.createElement('div'); swatches.className = 'io-chips appr-swatches';
  APPEARANCE_COLORS.forEach(col => {
    const sw = document.createElement('button'); sw.type = 'button'; sw.className = 'appr-swatch'; sw.dataset.color = col;
    sw.setAttribute('aria-label', `Color the tag ${col}`); sw.title = col;
    sw.addEventListener('click', () => {
      const name = tagIn.value.trim().replace(/^#/, '');
      if (!name) { tagIn.focus(); flashHint('Type a tag name first'); return; }
      // must be a real hashtag name (else the color is stored but never renders, P4) (#464)
      if (!isValidTagName(name)) { tagIn.focus(); flashHint('Not a tag name. Use letters, numbers, - and / (like urgent or thread/idea).'); return; }
      _apprFocus = 'tag'; // keep focus in this section after the re-render
      pushUndo(); setTagColor(ap, name, col); commit(`#${name} is now ${col}`);
    });
    swatches.appendChild(sw);
  });
  tagField.appendChild(swatches);
  ioCard.appendChild(tagField);
  // existing tag colors, each removable
  const tagKeys = Object.keys(ap.tags || {});
  if (tagKeys.length) {
    const list = document.createElement('div'); list.className = 'tpl-list appr-list';
    tagKeys.sort().forEach(name => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const chip = document.createElement('span'); chip.className = 'hashtag'; chip.dataset.color = ap.tags[name]; chip.textContent = '#' + name;
      chip.style.cursor = 'default';
      const spacer = document.createElement('span'); spacer.style.flex = '1';
      const del = document.createElement('button'); del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' }); del.title = 'Remove'; del.setAttribute('aria-label', `Remove the color from #${name}`);
      del.addEventListener('click', () => { _apprFocus = 'tag'; pushUndo(); setTagColor(ap, name, ''); commit(`Cleared #${name}`); });
      row.append(chip, spacer, del); list.appendChild(row);
    });
    ioCard.appendChild(list);
  }

  // ── Properties → icon ──
  const propField = document.createElement('div'); propField.className = 'io-field'; propField.style.marginTop = '10px';
  const propLbl = document.createElement('label'); propLbl.textContent = 'Property icon';
  const propIn = document.createElement('input'); propIn.type = 'text'; propIn.placeholder = 'a property key, e.g. cost';
  propIn.spellcheck = false; propIn.autocomplete = 'off'; propIn.setAttribute('aria-label', 'Property key to give an icon');
  propField.append(propLbl, propIn);
  const icons = document.createElement('div'); icons.className = 'io-chips appr-icons';
  APPEARANCE_ICONS.forEach(icon => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'appr-icon';
    b.setAttribute('aria-label', `Icon ${icon.replace('fa-', '')} for the property`); b.title = icon.replace('fa-', '');
    const ig = document.createElement('span'); ig.setAttribute('aria-hidden', 'true'); setIcon(ig, { fa: 'fa-solid ' + icon, fb: '□' });
    b.appendChild(ig);
    b.addEventListener('click', () => {
      const key = propIn.value.trim();
      if (!key) { propIn.focus(); flashHint('Type a property key first'); return; }
      _apprFocus = 'prop'; // stay in the Properties section after the re-render
      pushUndo(); setPropIcon(ap, key, icon); commit(`${key} now shows an icon`);
    });
    icons.appendChild(b);
  });
  propField.appendChild(icons);
  ioCard.appendChild(propField);
  const propKeys = Object.keys(ap.props || {});
  if (propKeys.length) {
    const list = document.createElement('div'); list.className = 'tpl-list appr-list';
    propKeys.sort().forEach(key => {
      const row = document.createElement('div'); row.className = 'tpl-row';
      const ig = document.createElement('span'); ig.className = 'prop-icon'; ig.setAttribute('aria-hidden', 'true'); setIcon(ig, { fa: 'fa-solid ' + ap.props[key], fb: '□' });
      const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = key;
      const spacer = document.createElement('span'); spacer.style.flex = '1';
      const del = document.createElement('button'); del.className = 'io-btn xsm'; del.type = 'button';
      setIcon(del, { fa: 'fa-solid fa-xmark', fb: '✕' }); del.title = 'Remove'; del.setAttribute('aria-label', `Remove the icon from ${key}`);
      del.addEventListener('click', () => { _apprFocus = 'prop'; pushUndo(); setPropIcon(ap, key, ''); commit(`Cleared ${key}`); });
      row.append(ig, nm, spacer, del); list.appendChild(row);
    });
    ioCard.appendChild(list);
  }

  // UXP-246: the two lookup inputs are typed input like any other, so they survive dismissal.
  // Seeds are always blank here (the fields are lookups, not seeded from stored state), so the
  // match test reduces to "was anything typed".
  _shell.wireDraft(
    () => ({ tag: tagIn.value, prop: propIn.value }),
    v => { tagIn.value = v.tag ?? ''; propIn.value = v.prop ?? ''; });   // freshOnly gates this

  // A settings surface: no submit, so Close is the only button. It is the DISMISS role, which is
  // why it can carry the shell's `close` and keep the typed lookup on the way out.
  _shell.mountFooter([{ key: 'close', role: 'dismiss', label: 'Close' }]);
  // after an in-place rebuild, return focus to the section the user was acting in
  // (not always the Tag input), so configuring several properties in a row doesn't jump to the top.
  requestAnimationFrame(() => (_apprFocus === 'prop' ? propIn : tagIn).focus());
}
