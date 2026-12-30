// Point and base commands. Pill commands are collected separately after the active edit folds.
function bulletPointActions(node, bulletEl) {
  const nodeId = node.id, isBase = node.type === 'base';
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
    { sec:'More', icon: node.noexport ? { fa:'fa-solid fa-plus', fb:'+' } : { fa:'fa-solid fa-minus', fb:'−' },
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
    { sec:'More', icon:{ fa:'fa-solid fa-scroll', fb:'⚄' },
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
    for (const key of ['due', 'start']) {
      if (node.children.some(c => (c.props || []).some(p => p.key.toLowerCase() === key))) {
        const label = key === 'due' ? 'Sort children by due date' : 'Sort children by start date';
        actions.push({
          sec:'Organize', icon: { fa:'fa-solid fa-calendar-day', fb:'📅' },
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
  return actions;
}
