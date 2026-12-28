
function checkMdBlockPrefix(content, node) {
  // A PARAGRAPH is an explicit mode, not a derived hint — markdown on ANY line (a `# `
  // heading, a `> ` quote, a task) renders inside the prose via mdToHtml without changing
  // what the node IS. Deriving here would make the FIRST line special (line 2+ never
  // re-derives), silently flipping the paragraph to a heading/bullet node the moment its
  // prose opens with styled markdown. Only /para, the type switcher, or the menu leave para.
  if (node.type === 'para') return false;
  const text = editableText(content);
  // Divider still converts immediately (its row hides the content element, so
  // staying in edit mode isn't useful) — but the break now STAYS in node.text
  // (markdown-first, UXP-26): the text is the source, the type a derived hint.
  if (node.type !== 'divider' && HR_RE.test(text)) {
    node.type = 'divider'; node.text = text.trimEnd();
    delete content.dataset.editing;
    rerenderNode(node.id);
    return true;
  }
  // For all other block types: prefix stays in text, just update type + CSS live
  const newType = deriveTypeFromText(text)
    ?? (node.type in BLOCK_PREFIX_MAP || node.type === 'todo' || node.type === 'divider' ? 'ul' : node.type);
  if (newType !== node.type) {
    const nodeEl = content.closest('.node');
    if (nodeEl) { nodeEl.classList.remove(`nt-${node.type}`); nodeEl.classList.add(`nt-${newType}`); }
    node.type = newType;
    markDirty();
  }
  return false;
}

// Point-level command: change the node's type (or insert a table). Inline
// formatting and inline inserts are handled elsewhere (selection toolbar / "@").
function applyBlockCmd(id, nodeId, node, content, opts = {}) {
  node = node || nodeById(nodeId);
  if (!node) return;
  // display:true (a mouse type-switch from the bullet menu) renders the RESULT instead of
  // re-entering edit mode on the raw source. finishBlockCmd is the shared tail for the
  // todo/state/block branches: it repaints and either exits edit (display) or re-focuses.
  const finishBlockCmd = () => {
    if (node.type !== 'para') node.folded = false;   // the first-line fold is a paragraph state; never leave it dormant on another type
    if (node.type === 'base') node.cards = false;   // #955: a base is its own widget, never a corkboard
    markDirty();
    if (opts.display) {
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      if (ed) { const n = nodeById(nodeId); if (n) exitEdit(ed, n); }
      render();
    } else rerenderNode(nodeId);
  };
  // A base is a special structured object — it cannot be converted into another block
  // type (its grid/cell data doesn't translate to prose). The only way "out" is the
  // base menu's Copy-as-markdown + Delete. Nothing turns a base into anything else.
  if (node.type === 'base' && id !== 'base') return;
  // to-do state keyword: WRITE the Org keyword into the text (stripping any block
  // prefix first) — equivalent to typing `NEXT ` at the line start. The type and
  // checked flags then DERIVE from the text (markdown-first; no type forcing).
  if (id.startsWith('state:')) {
    const kw = id.slice(6);
    const wasDone = node.checked;
    const oldPrefix = textBlockPrefix(node.text);   // #1463: the TEXT, not the derived type
    if (oldPrefix) node.text = node.text.slice(oldPrefix.length);
    node.text = setTodoState(node.text, kw);
    node.type = deriveTypeFromText(node.text) || 'ul';
    commitTodoDone(node, wasDone, flashHint);   // #1502: the row cursor must mean what edit mode means
    const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (activeEl) activeEl.innerHTML = editModeHTML(node);
    finishBlockCmd();
    flashHiddenIfDone(node, wasDone);   // P4: setting DONE while show-done is off hides the row; say so
    return;
  }
  // /todo: a markdown-writing helper, not a type. Ensure the node's text starts
  // with the task marker (unless it's already a to-do in either form).
  if (id === 'todo') {
    const oldPrefix = textBlockPrefix(node.text);   // #1463
    let t = oldPrefix ? node.text.slice(oldPrefix.length) : node.text;
    const before = t;
    if (!isTaskFirst(t) && !parseTodo(t).keyword) t = '- [ ] ' + t;
    node.text = t;
    node.type = 'todo';
    // #1502: through the one writer as well. Converting a point INTO a to-do can never be a
    // done-flip (the marker it adds is unchecked), so nothing rolls -- but keeping every
    // `checked` re-derive in this function on one path is what lets the census say "no door
    // sets checked itself", which is the assertion that catches the next door drifting out.
    commitTodoDone(node, node.checked, flashHint);
    const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (activeEl) activeEl.innerHTML = editModeHTML(node);
    const addedTodo = Math.max(0, node.text.length - before.length);   // #1463: caret past the marker
    finishBlockCmd();
    if (!opts.display) requestAnimationFrame(() => focusNodeAtOffset(nodeId, addedTodo));   // see the block arm
    return;
  }
  // base: create the interactive grid, NON-DESTRUCTIVELY (see createBaseAt). The
  // /base slash verb routes through the shared size picker; this direct path (e.g.
  // a future menu entry) uses the default size.
  if (id === 'base') { createBaseAt(nodeId, 3, 3); return; }
  if (id === 'querybase') {
    openQBaseDialog({ title: 'New query base', submitLabel: 'Create',
      onResult: (expr, cols, sort) => qbaseCreateAt(nodeId, expr, cols, sort) });
    return;
  }
  // block type — swap prefix in node.text to match the new type. Converting away
  // from a to-do also strips its task marker / keyword (otherwise the node would
  // just derive back to 'todo' on the next edit).
  const newPrefix = BLOCK_PREFIX_MAP[id] ?? '';
  const oldPrefix = textBlockPrefix(node.text);   // #1463
  let cleanText = oldPrefix ? node.text.slice(oldPrefix.length) : node.text;
  cleanText = cleanText.replace(TASK_STRIP_RE, '');
  const pt = parseTodo(cleanText);
  if (pt.keyword) cleanText = pt.body;
  // converting away from a divider strips its break line (like to-do markers above —
  // otherwise the node would just derive back to 'divider' on the next edit)
  if (HR_RE.test(cleanText.split('\n', 1)[0])) {   // #1463: the text, not the derived type
    cleanText = cleanText.split('\n').slice(1).join('\n');
  }
  // converting away from an ol strips its N. list prefix (UXP-25 — otherwise the node
  // would derive back to 'ol' from its text on the next edit)
  if (id !== 'ol') {   // #1463: strip an EXISTING number prefix off the text whatever the type says
    const om = cleanText.match(/^\s*\d+\.\s+([\s\S]*)/);
    if (om) cleanText = om[1];
  }
  // → divider is NON-destructive (UXP-26): existing content becomes the section
  // label below the break, never erased.
  // → ol gets a 1. prefix unless text is already a list item (UXP-25)
  node.text = id === 'ol'
    ? (OL_RE.test(cleanText.split('\n', 1)[0]) ? cleanText : '1. ' + cleanText)
    : id === 'divider' ? (cleanText.trim() ? '---\n' + cleanText : '---')
    : newPrefix + cleanText;
  node.type = id;
  node.checked = false;
  // if currently editing this node, sync the live contenteditable
  const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
  if (activeEl) activeEl.innerHTML = editModeHTML(node);
  // Park the caret where the user's OWN content starts, i.e. just past the marker we wrote (#1463),
  // never INSIDE the syntax (typing `milk` there would give `-milk [ ] `). Measured as the length
  // actually prepended, so it is right for every marker
  // ('# ', '## ', '> ', '1. ', '- [ ] ') without a second table to keep in sync.
  // AFTER finishBlockCmd, not before: that repaints the row (rerenderNode), which discards any
  // caret set on the element it replaces.
  const added = Math.max(0, node.text.length - cleanText.length);
  finishBlockCmd();
  // focusNodeAtOffset, not a hand-rolled setCaretByOffset: finishBlockCmd repaints and then focuses
  // through _focusNodeGo, which owns the "element may not exist yet" rAF; this asks the same
  // primitive for the offset we want instead of racing it.
  // NOT gated on activeEl: on the builder door the point has already refolded and lost
  // [data-editing] by the time we get here (#1396). finishBlockCmd's own non-display path focuses
  // the row anyway; this only asks for an offset instead of end-of-line.
  // ONE FRAME LATER. _focusNodeGo runs enterEdit() when the row is not already in edit mode, and
  // enterEdit rewrites the element's content after we ask for the offset, so a same-tick call
  // lands at 1. Asking on the next frame lets edit mode settle first.
  if (!opts.display) requestAnimationFrame(() => focusNodeAtOffset(nodeId, added));
}
