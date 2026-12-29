
// Toggle every spoiler block rendered under a node — the keyboard twin of clicking one. A
// node's `>!` groups may render as more than one block; the menu reveals/hides them together
// (a single "read the hidden text on this point" action). Display-state only, like a click.
function toggleSpoilersOf(nodeId) {
  const content = document.querySelector(`.node-content[data-id="${nodeId}"]`);
  content?.querySelectorAll('.md-spoiler').forEach(toggleSpoiler);
}

function showBulletPopup(nodeId, bulletEl, opts = {}) {
  clearTimeout(bpopTimer);
  clearTimeout(bpopShowTimer);   // any pending hover-show is now moot
  const node = nodeById(nodeId);
  if (!node) return;
  // The Pills section is collected from node.text, and reaching a point with the KEYBOARD means
  // focusing it, which unfolds its pills (`[[dice:key]]` becomes `{2d6}`), so collectPillActions
  // would find no tokens and the keyboard door to the pill wall would be empty. Commit first, then
  // collect, so the rows are read from folded text.
  // Scoped to THIS point (activeContentId === nodeId): a hover over some OTHER point's bullet must
  // never commit an edit in progress somewhere else.
  if (activeContentId === nodeId) {
    commitActiveEdit();
    // exitEdit may rebuild the row, so re-resolve the anchor rather than positioning against a
    // detached element.
    bulletEl = document.querySelector(`.node-content[data-id="${nodeId}"]`)?.closest('.node-row')?.querySelector('.bullet') || bulletEl;
  }
  bpop.innerHTML = ''; bpop.dataset.id = nodeId; bpop.dataset.pill = opts.pillScope ? '1' : '';
  if (opts.keyboard || opts.pillScope) bpop.dataset.asked = nodeId;
  else if (bpop.dataset.asked !== nodeId) bpop.dataset.asked = '';   // it was asked for on another point
  // Which point to send focus back to when the menu is closed by keyboard (Escape).
  // Only set when opened from the keyboard — mouse hover must not steal focus.
  bpopReturnFocus = opts.keyboard ? nodeId : null;

  // A base is a special structured object: no type switcher (it can't be turned into
  // another block type), and its menu leads with the base ops before the shared
  // node actions.
  const isBase = node.type === 'base';

  // Full menu vs lean-hover: a keyboard / touch / Shift+F10 open, where this
  // menu is the user's whole toolbar — always shows everything. A GUIDED/STANDARD hover shows the
  // primary rows and remembers a "More actions" expand for the session (bpopExpanded). A LEAN hover
  // is severely reduced to the four lean-tier ops (Zoom/Collapse, Note, Dates, Delete); "More
  // actions" reveals the rest for THIS open only (opts.expand), never sticky, so lean stays lean.
  const full = opts.keyboard || IS_TOUCH || opts.expand || (bpopExpanded && !isLean());
  const leanCollapsed = isLean() && !full;

  // #1116: a menu opened FROM a pill is about that pill. The heading type-switcher and the
  // "More actions" expander are point-level chrome and would bury the three rows the user came for.
  if (!isBase && !leanCollapsed && !opts.pillScope) {
    // type switcher row
    const typeRow = document.createElement('div');
    typeRow.className = 'bpop-types';
    BLOCK_CMDS.filter(c => c.turn).forEach(cmd => {
      const btn = document.createElement('div');
      btn.className = 'bpop-type' + (node.type === cmd.id ? ' cur' : '');
      setIcon(btn, { fa:cmd.fa, fb:cmd.icon });
      btn.title = cmd.label;
      btn.setAttribute('role', 'menuitem');
      btn.setAttribute('tabindex', '-1');
      btn.setAttribute('aria-label', 'Turn into ' + cmd.label);
      // A type-switch from a MOUSE-opened menu is a display-mode gesture: it should show
      // the RESULT, not re-enter edit mode on the raw `- [ ]` / `#KW` source. Pass
      // display:true so applyBlockCmd renders without re-focusing. A KEYBOARD open keeps
      // the caret in the point (that flow navigates by keeping focus), so it re-enters.
      btn.addEventListener('mousedown', e => { e.preventDefault(); applyBlockCmd(cmd.id, nodeId, null, null, { display: !opts.keyboard }); hideBpop(); });
      typeRow.appendChild(btn);
    });
    bpop.appendChild(typeRow);
  }

  // Actions, grouped into labelled sections. Each row carries a `sec` (the section it
  // belongs to); rows are bucketed and rendered under a sticky, clickable heading
  // (grouping keeps the long list scannable — the felt density was structure, not
  // length). Section order is fixed so the menu reads the same on every point.
  //
  // `prim` marks the everyday actions. A HOVER open shows only the primary rows plus a
  // "More actions" expander (the desktop density fix); a keyboard / touch / Shift+F10
  // open — where this menu is the user's whole toolbar — always shows everything. The
  // pill rows are also always shown on a full open, since they're the only keyboard/AT
  // path to re-roll a pill.
  const actions = [
    node.type === 'para'
      ? { sec:'Navigate', prim:true, lean:true, icon:{ fa:'fa-solid fa-magnifying-glass-plus', fb:'⊙' }, label: node.folded ? 'Show the full paragraph' : 'Collapse to first line', fn: () => { toggleFold(nodeId); hideBpop(); } }
      : { sec:'Navigate', prim:true, lean:true, icon:{ fa:'fa-solid fa-magnifying-glass-plus', fb:'⊙' }, label:'Zoom into',  fn: () => { zoomInto(nodeId); hideBpop(); } },
    { sec:'Navigate', prim:true, icon:{ fa:'fa-solid fa-link', fb:'🔗' }, label:'Copy link', fn: () => { copyNodeLink(nodeId); hideBpop(); } },
    { sec:'Navigate', prim:true, icon:{ fa:'fa-solid fa-table-cells-large', fb:'▤' },
      label: node.cards ? 'Show children as an outline' : 'Show children as cards',
      // The board lives in the zoom view, so this zooms in as well: from the outline the useful
      // action is "put me on that board", not "set a flag I cannot see the effect of".
      fn: () => { hideBpop(); const n = nodeById(nodeId); if (!n) return;
                  pushUndo(); n.cards = !n.cards || undefined; markDirty();
                  if (zoomRoot.id !== nodeId) zoomInto(nodeId); else render(); } },
    { sec:'Annotate', prim:true, lean:true, icon:{ fa:'fa-solid fa-pen', fb:'≡' }, label: node.note ? 'Edit note' : 'Add note',
      fn: () => { hideBpop(); openNoteEditor(nodeId); } },
    { sec:'Annotate', prim:true, lean:true, icon: DUE_ICON, label: (node.props || []).some(p => { const k = p.key.toLowerCase(); return k === 'due' || k === 'start'; }) ? 'Edit dates' : 'Set dates',
      fn: () => { hideBpop(); openDueDateDialog(nodeId); } },
    { sec:'Annotate', icon:{ fa:'fa-solid fa-calendar-days', fb:'🗓' }, label:'Repeating dates…',   // #1297: generate a dated series (succession planting, recurring deadlines)
      fn: () => { hideBpop(); openDateSeriesDialog(nodeId); } },
    { sec:'Annotate', icon: CHECK_ICON, label: (node.props || []).some(p => p.key.trim().toLowerCase() === CHECK_KEY) ? 'Edit check' : 'Add check',
      fn: () => { hideBpop(); openCheckDialog(nodeId); } },
    { sec:'Annotate', icon: ALIAS_ICON, label: aliasesOf(node).length ? 'Edit aliases' : 'Add alias',
      fn: () => { hideBpop(); openAliasDialog(nodeId); } },
    { sec:'Annotate', prim:true, lean:true, icon: PROPS_ICON, label: node.props?.length ? 'Edit properties' : 'Add property',   // #1281: above the fold — the no-syntax "put a number on this bullet" door
      fn: () => { hideBpop(); openPropsDialog(nodeId); } },
    { sec:'Organize', icon:{ fa:'fa-solid fa-arrow-right-arrow-left', fb:'⇄' }, label:'Refile…',
      fn: () => { hideBpop(); openRefileDialog(nodeId); } },
    { sec:'Organize', prim:true, icon:{ fa:'fa-solid fa-arrow-up',   fb:'↑' }, label:'Move up',   fn: () => { moveNode(nodeId,-1, !IS_TOUCH); hideBpop(); } },   // #1881: a long-press move stays out of edit
    { sec:'Organize', prim:true, icon:{ fa:'fa-solid fa-arrow-down', fb:'↓' }, label:'Move down', fn: () => { moveNode(nodeId, 1, !IS_TOUCH); hideBpop(); } },
    { sec:'More', icon: TEMPLATE_ICON, label:'Save as template',
      fn: () => { hideBpop(); openSaveTemplateDialog(nodeId); } },
    { sec:'More', icon: PACK_ICON, label:'Add to a pack…',
      fn: () => { hideBpop(); openAddToPackDialog(nodeId); } },
    { sec:'More', icon:{ fa:'fa-solid fa-file-export', fb:'M' }, label:'Export to Markdown',
      fn: () => { hideBpop(); const n = nodeById(nodeId); if (n) exportNodesToMarkdown([n]); } },
    // #1310: on a section whose rows carry properties, offer a .csv export (the grid an accountant opens).
    // table-view-proposal.md slice 1: the keyboard door onto + Table view (that door is tabindex -1,
    // like + Add, whose keyboard route is /addrow). Same gate, same creator.
    ...((tv => tv ? [{ sec:'More', icon:{ fa:'fa-solid fa-table-cells', fb:'▦' }, label:'Show list as table view',
      fn: () => { hideBpop(); createListTableView(tv.list, tv.cols); } }] : [])(tableViewListFor(node, parentOf(nodeId), knownStates(root)))),
    ...(sectionToCsvRows(node, knownStates(root)) ? [{ sec:'More', icon:{ fa:'fa-solid fa-table-cells', fb:'⇥' }, label:'Export table to CSV',
      fn: () => { hideBpop(); exportSectionCsv(nodeId); } }] : []),
    // #954: keep scaffolding (variable declarations, planning notes) out of a SHARED copy. The flag
    // skips this point AND its subtree in all three lossy exports — Markdown and text skip inside
    // their own emit walks, the self-contained HTML export prunes the tree before toOpml sees it.
    // Only the OPML save (the canonical backup) and the in-app view keep everything, which is what
    // makes the flat label "Exclude from export" true as written.
    { sec:'More', icon:{ fa:'fa-solid fa-file-export', fb:'M' },
      label: node.noexport ? 'Include in export' : 'Exclude from export',
      fn: () => {
        hideBpop(); const n = nodeById(nodeId); if (!n) return;
        pushUndo();
        if (n.noexport) delete n.noexport; else n.noexport = true;
        markDirty(); render();
        flashHint(n.noexport ? 'Excluded from every export. Your OPML save still keeps it.' : 'Included in export');
      } },
    { sec:'More', icon:{ fa:'fa-solid fa-inbox', fb:'⤓' },
      label: (() => { const s = inboxSlotOf(nodeId); const next = (root.inboxes || []).length + 1;
        return s ? `Remove from inbox ${s === 10 ? '0' : s}` : (next <= MAX_INBOXES ? `Set as inbox ${next === 10 ? '0' : next}` : 'Inboxes full (10)'); })(),
      fn: () => {
        hideBpop();
        const s = inboxSlotOf(nodeId);
        if (s) { removeInboxSlot(s); flashHint(`Removed from inbox ${s === 10 ? '0' : s}`); }
        else { const next = (root.inboxes || []).length + 1; if (next <= MAX_INBOXES) { setInboxSlot(next, nodeId); flashHint(`Inbox ${next === 10 ? '0' : next} set to ` + crumbLabel(node)); } }
      } },
    { sec:'More', icon:{ fa:'fa-solid fa-book', fb:'📓' },
      label: root.journal?.targetId === nodeId ? 'Unset as journal home' : 'Set as journal home',
      fn: () => {
        hideBpop();
        if (root.journal?.targetId === nodeId) {
          root.journal = { mode: root.journal?.mode || 'append', targetId: null };
          markDirty(); flashHint('Journal home cleared');
        } else {
          root.journal = { mode: root.journal?.mode || 'append', targetId: nodeId };
          markDirty(); flashHint('Journal home set to ' + crumbLabel(node));
        }
      } },
    // #918: make THIS point the roll-log home, and turn logging on so rolls start landing here.
    { sec:'More', icon:{ fa:'', fb:'⚄' },
      label: root.rollLog?.targetId === nodeId ? 'Unset as roll-log home' : 'Log random results here',
      fn: () => {
        hideBpop();
        if (root.rollLog?.targetId === nodeId) {
          root.rollLog = { on: !!root.rollLog?.on, targetId: null };
          markDirty(); flashHint('Roll-log home cleared (logging stays ' + (root.rollLog.on ? 'on' : 'off') + ')');
        } else {
          root.rollLog = { on: true, targetId: nodeId };
          markDirty(); flashHint('Logging rolls to ' + crumbLabel(node));
        }
      } },
    // #653: bind this subtree as the IN-WORLD LOG — every date inside it reads the campaign's own
    // calendar, while the journal + rest of the doc stay Gregorian. Needs a custom calendar defined
    // first (File then Custom calendar); the row explains that when none exists. #652 builds the
    // dated game-log strip on top of this binding.
    { sec:'More', icon:{ fa:'fa-solid fa-hourglass-half', fb:'⧗' },
      label: root.gamelog?.targetId === nodeId ? 'Unset chronicle' : (activeCalendar() ? 'Set as chronicle' : 'Chronicle (needs a custom calendar)'),
      fn: () => {
        hideBpop();
        if (root.gamelog?.targetId === nodeId) {
          root.gamelog = null;
          markDirty(); render(); flashHint('Chronicle unset. Its dates read the regular calendar again.');
          return;
        }
        const cal = activeCalendar();
        if (!cal) { flashHint('Define a custom calendar first: File then Custom calendar.'); return; }
        pushUndo();
        const cid = cal.id || 'custom';
        root.calendars = { ...(root.calendars || {}), [cid]: cal };   // register the doc's calendar as a named one to bind against
        root.gamelog = { targetId: nodeId, calendarId: cid };
        markDirty(); render();
        flashHint('Chronicle set to ' + (cal.name || 'the custom calendar') + '. Its dates now read in that calendar.');
      } },
    { sec:'Danger', prim:true, lean:true, icon:{ fa:'fa-solid fa-trash-can',  fb:'✕' }, label:'Delete',
      fn: isBase ? () => { hideBpop(); deletePointConfirmed(nodeId); } : () => { deleteNode(nodeId); hideBpop(); },
      danger:true },
  ];
  if (isBase && node.qbase) {
    // Query base: the query is the source of truth, so 'Edit query' replaces the
    // markdown/TBLFM ops; Copy as Markdown freezes the computed grid (titles baked in).
    actions.unshift(
      { sec:'Base', icon:{ fa:'fa-solid fa-magnifying-glass', fb:'\u{1F50D}' }, label:'Edit query',
        fn: () => { hideBpop(); editQBase(node); } },
      { sec:'Base', icon:{ fa:'fa-solid fa-file-export', fb:'↧' }, label:'Copy as Markdown',
        fn: () => {
          const m = mtModel(node);
          const md = serializeTable({ aligns: m.aligns, rows: m.rows })
            .replace(/\[\[#([a-z0-9]+)\]\]/gi, (_, tid) => {
              const tn = nodeById(tid);
              return (tn && stripMd(textForDisplay(tn))) || '(untitled)';
            });
          copyTextToClipboard(md, 'Copied as Markdown', clipboardFailMessage('table')); hideBpop();
        } },
    );
  } else if (isBase) {
    // Base copy ops lead the menu, before the shared actions.
    actions.unshift(
      { sec:'Base', icon:{ fa:'fa-solid fa-pen', fb:'✎' }, label:'Edit as Markdown',
        fn: () => {
          hideBpop();
          const content = document.querySelector(`.node-content[data-id="${nodeId}"]`);
          if (content) { enterEdit(content, node); content.focus(); }
        } },
      { sec:'Base', icon:{ fa:'fa-solid fa-file-export', fb:'↧' }, label:'Copy as Markdown',
        fn: () => { copyTextToClipboard(baseFrozenMarkdown(node.text), 'Copied as Markdown', clipboardFailMessage('table')); hideBpop(); } },
      { sec:'Base', icon:{ fa:'fa-solid fa-calculator', fb:'∑' }, label:'Copy with formulas',
        fn: () => { copyTextToClipboard(baseRecipeMarkdown(node.text), 'Copied with formulas', clipboardFailMessage('table')); hideBpop(); } },
      // Variable base (bases-direction §7b): the front door for projecting rows as
      // document variables. Authored bases only (this arm never runs for a query base).
      { sec:'Base', icon:{ fa:'fa-solid fa-dollar-sign', fb:'$' },
        label: node.varbase ? 'Variable names' : 'Use rows as variables',
        fn: () => { hideBpop(); openVarBaseDialog(node); } },
      ...(node.varbase ? [{ sec:'Base', icon:{ fa:'fa-solid fa-xmark', fb:'✕' }, label:'Stop using rows as variables',
        fn: () => { hideBpop(); pushUndo(); delete node.varbase; markDirty(); refreshTable(node); flashHint('Rows no longer declare variables.'); } }] : []),
    );
  }
  // A non-base point that contains a static markdown table gets the §6 promote door
  // here too (the menu path, beside the table's hover "▦ base" button) so the action
  // is discoverable and rides the bullet popup's keyboard plan (UXP-14).
  if (!isBase) {
    const tr = findFirstTableRange(node.text);
    if (tr) actions.push({
      sec:'Organize', icon: { fa:'fa-solid fa-table-cells', fb:'▦' }, label: 'Convert table to base',
      fn: () => { hideBpop(); promoteStaticTable(node, tr.l0, tr.l1); },
    });
  } else {
    // The one settings surface: view + rows shown are chrome buttons on the widget, and
    // the menu hub lists them too, so every whole-base setting
    // is reachable from the base menu (prim so a hover open shows the door as well).
    actions.push({
      sec:'Base', prim:true, icon: { fa:'fa-solid fa-table-list', fb:'▤' },
      label: 'View & rows shown',
      fn: () => { hideBpop(); showBaseSettingsMenu(node, bulletEl); },
    });
    // IA-1 (identity §3b): the exit verb. A base can always become plain text again —
    // the reversible-structure guarantee. Primary + a clear icon so leaving is as
    // discoverable as entering (the way IN, "Convert table to base", is prominent).
    actions.push({
      sec:'Base', prim:true, icon: { fa:'fa-solid fa-file-lines', fb:'≡' },
      label: 'Convert to text',
      fn: () => { hideBpop(); convertBaseToText(nodeId); },
    });
    // #811: per-column ops from the bullet menu too. The header's own doors need a
    // pointer on the header; this one rides the menu every input method can open
    // (touch long-press on the bullet included). #1707: a query base too (showQColPanel).
    actions.push({
      sec:'Base', prim:true, icon: { fa:'fa-solid fa-table-cells', fb:'▥' },
      label: 'Column options',
      fn: () => { hideBpop(); showBaseColumnsMenu(node, bulletEl); },
    });
  }
  // Todo nodes: a "Set state…" action opens the same picker (so a plain/no-keyword
  // todo can become NEXT etc. — the badge target only exists once a keyword is set).
  if (node.type === 'todo') {
    actions.push({
      sec:'Annotate', icon: { fa:'fa-solid fa-square-check', fb:'◔' },
      label: 'Set state / priority…',
      fn: () => { showTodoPicker(nodeId, bulletEl); },
    });
  }
  if (node.children.length >= 2) {
    actions.push({
      sec:'Organize', icon: { fa:'fa-solid fa-arrow-down-wide-short', fb:'⇅' },
      label: 'Sort children by state / priority',
      fn: () => { pushUndo(); node.children.sort((a,b) => compareTodo(a.text, b.text)); markDirty(); render(); hideBpop(); },
    });
    // Sort children by date properties (only when ≥1 child carries the prop)
    for (const [key, icon] of [['due', '📅'], ['start', '📅']]) {
      if (node.children.some(c => (c.props || []).some(p => p.key.toLowerCase() === key))) {
        const label = key === 'due' ? 'Sort children by due date' : 'Sort children by start date';
        actions.push({
          sec:'Organize', icon: { fb:icon },
          label,
          fn: () => { pushUndo(); sortChildrenByProp(node, key); markDirty(); render(); hideBpop(); },
        });
      }
    }
    // Sort alphabetically
    actions.push({
      sec:'Organize', icon: { fa:'fa-solid fa-arrow-up-a-z', fb:'⇵' },
      label: 'Sort children A–Z',
      fn: () => { pushUndo(); node.children.sort((a,b) => (textForDisplay(a)||'').localeCompare(textForDisplay(b)||'')); markDirty(); render(); hideBpop(); },
    });
  }
  // Inline-artifact (pill) actions (C4): the pill wall is keyboard-reachable only by
  // landing focus on a tabindex=-1 pill, which a sighted keyboard-only user can't do. So
  // surface each pill's action (re-roll/advance/re-sample + edit) here, in the keyboard
  // hub that opens on Shift+F10. Generators get a primary re-roll row; everything gets an
  // edit row. A short label suffix (the expr/result) disambiguates multiple pills. Pill
  // fns don't self-dismiss, so wrap them to close the menu (every other action's fn
  // already calls hideBpop itself — and "Set state…" deliberately re-opens #bpop as a
  // picker, so it must NOT be auto-hidden).
  // #1116: opened FROM a pill, the menu shows only THAT pill's rows. collectPillActions already
  // takes a scope string (the base cell passes one), so a point holding three pills opens the menu
  // for the one under the pointer instead of a wall of nine rows.
  for (const r of collectPillActions(node, opts.pillScope || null)) actions.push({ sec:'Pills', prim:true, ...r, fn: () => { r.fn(); hideBpop(); } });

  // full / leanCollapsed were computed up top (they also gate the type-switcher row). A guided/
  // standard hover shows the primary rows; a lean hover shows only the four lean-tier rows.
  // #1116: a menu opened from a pill is ABOUT that pill, so its rows survive the lean filter -
  // otherwise right-clicking a pill in Lean would open a menu with the pill section missing.
  const shown = opts.pillScope ? actions.filter(a => a.sec === 'Pills')
    : full ? actions : (leanCollapsed ? actions.filter(a => a.lean) : actions.filter(a => a.prim));

  // Render section by section, each under a static uppercase heading. Fixed section
  // order; a section with no rows is skipped. Base ops lead ('Base' — the canonical
  // vocabulary term for the interactive grid object, ux-discipline §1; 'table' is the
  // static markdown form); 'Danger' (Delete) sits last, alone, so it's not adjacent
  // to Move down.
  const SECTION_ORDER = ['Base','Navigate','Annotate','Pills','Organize','More','Danger'];
  const bySec = new Map();
  for (const a of shown) { if (!bySec.has(a.sec)) bySec.set(a.sec, []); bySec.get(a.sec).push(a); }
  for (const sec of SECTION_ORDER) {
    const rows = bySec.get(sec);
    if (!rows || !rows.length) continue;
    const head = document.createElement('div');
    head.className = 'bpop-head';
    head.textContent = sec;
    head.setAttribute('aria-hidden', 'true');   // decorative label; rows carry the semantics
    bpop.appendChild(head);
    for (const { icon, label, fn, danger } of rows) {
      // #1464: each fn owns its own dismissal, but not where focus lands.
      // The row index is read BEFORE the action, because Delete removes the row this is about and
      // bpopRestoreFocus needs it to land on the surviving neighbour instead of <body>.
      const item = mkCmdItem(icon, label, '', () => {
        const back = bpopReturnFocus;
        const rowIdx = [...document.querySelectorAll('.node-content[data-id]')]
          .findIndex(el => el.dataset.id === String(nodeId));
        fn();
        bpopRestoreAfterAction(back, rowIdx < 0 ? null : rowIdx);
      });
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '-1');
      if (danger) item.classList.add('danger');
      bpop.appendChild(item);
    }
  }
  // On a reduced hover, a trailing "More actions" row reveals the rest in place. In guided/standard
  // that reveal is remembered for the session (bpopExpanded), so power users don't re-expand each
  // open; in LEAN it is deliberately transient so the menu returns to its four ops next time.
  if (!full && shown.length < actions.length && !opts.pillScope) {   // #1116: not on a pill-scoped menu
    // '⋯' isn't in the FA subset; use the unicode glyph directly (the conventional
    // "more" mark) rather than rebuild the font for one decorative icon.
    const more = mkCmdItem({ fa:'', fb:'⋯' }, 'More actions', '', () => {
      if (!isLean()) bpopExpanded = true;   // guided/standard: remember for the session; lean: this-open only
      showBulletPopup(nodeId, bulletEl, { ...opts, expand: true });   // re-render the same menu, now full
    });
    more.className += ' bpop-more';
    more.setAttribute('role', 'menuitem');
    more.setAttribute('tabindex', '-1');
    // No aria-expanded: this isn't a disclosure toggle for a child region — activating it
    // re-renders the whole menu full and the row itself is gone, so it's a plain action
    // that reveals more items, like any other menuitem.
    bpop.appendChild(more);
  }

  const rect = bulletEl.getBoundingClientRect();
  bpop.style.left = (rect.right + 4) + 'px';
  bpop.style.top  = rect.top + 'px';
  bpop.style.maxHeight = '';
  bpop.scrollTop = 0;   // reused element: start each open at the top
  bpop.classList.add('on');
  requestAnimationFrame(() => {
    bpop.style.left = '0px';   // its natural width, not one the edge squeezed
    const w = bpop.offsetWidth, right = rect.right + 4, left = rect.left - w - 4;
    // Beside the bullet. A phone may have room on neither side: then under or over it, never on it, or
    // the finger that opened the menu presses a row of it on the way up.
    if (right + w > window.innerWidth - 8 && left < 8) settlePopup(bpop, rect, 4);
    else {
      bpop.style.left = (right + w > window.innerWidth - 8 ? left : right) + 'px';
      // On touch the quick bar (or, mid-edit, the edit bar) owns the last ~53px, and Delete is the last
      // row and the only touch route to deleting a point.
      bpop.style.top = Math.max(8, Math.min(rect.top, usableBottom() - bpop.offsetHeight)) + 'px';
    }
    // Keyboard open: move focus into the menu (first item). Hover open never steals focus.
    if (opts.keyboard) bpop.querySelector('.bpop-type, .cmd-item')?.focus();
  });
}
function scheduleBpopHide() { bpopTimer = setTimeout(hideBpop, 300); }
function hideBpop() { bpop.classList.remove('on'); bpop.dataset.asked = ''; }
// The point whose menu someone is IN or asked for, for a shortcut pressed there. Not one that a resting mouse opened.
function menuPointId() {
  const id = bpop.classList.contains('on') && bpop.dataset.id;
  return id && (bpop.contains(document.activeElement) || bpop.dataset.asked === id) ? id : null;
}
// #1211: set by a mousedown inside #bpop (whose items act + hideBpop on the down-press). The trailing
// click then has no menu under it and would fall through to the toolbar/canvas; swallow exactly that
// one click in the capture phase, before any target handler (roll-log toggle, a point) can run. A
// one-shot flag, cleared on the click it consumes and by a timeout backstop for a mousedown that
// never produces a click (a drag off the menu).
let _bpopSwallowClick = false;
let _bpopSwallowTimer = 0;
document.addEventListener('mousedown', () => { clearTimeout(_bpopSwallowTimer); _bpopSwallowTimer = setTimeout(() => { _bpopSwallowClick = false; }, 800); }, true);
document.addEventListener('click', e => {
  if (_bpopSwallowClick && !e.target.closest('#bpop')) {   // the fall-through click from a just-acted menu item
    _bpopSwallowClick = false;
    e.preventDefault(); e.stopPropagation();
    return;
  }
  _bpopSwallowClick = false;   // a legitimate click inside #bpop (or any other) ends the one-shot
}, true);
document.addEventListener('click', e => {
  // .todo-state/.todo-prio open the picker on mousedown; ignore the trailing click
  // so it doesn't immediately dismiss the popover it just opened.
  // #node-sel-bar: the State / Turn-into buttons open the popover; ignore that click too.
  if (!e.target.closest('#bpop') && !e.target.closest('.bullet') && !e.target.closest('.todo-state,.todo-prio') && !e.target.closest('#node-sel-bar')) hideBpop();
});
