
// ─── "@" insert menu inside base cells ───────────────────────────────────────
// Same INSERT_CMDS pool minus table (no table-in-base) and footnote (footnotes
// are node-level, not per-cell); block commands ("/") stay node-only.
const CELL_INSERT_EXCLUDE = new Set(['table', 'footnote', 'cite']);
function checkCellSlash(cell, node) {
  const pos = getCaretOffset(cell);
  const before = (cell.textContent || '').slice(0, pos);
  const m = before.match(/(^|[\s])@(\w*)$/);
  if (!m) { if (slashState?.cell) hideSlashMenu(); return; }
  const query = m[2].toLowerCase();
  const slashOffset = pos - query.length - 1;
  const matches = INSERT_CMDS.filter(c => !CELL_INSERT_EXCLUDE.has(c.id)).filter(c =>
    c.id.startsWith(query) || c.label.toLowerCase().includes(query)
  );
  if (!matches.length) { hideSlashMenu(); return; }
  slashState = { nodeId: node.id, content: cell, slashOffset, query, activeIdx: 0, matches, trigger: '@', cell: true };
  renderSlashMenu();
  positionSlashMenu(cell, slashOffset);
}

function cellSlashApply() {
  const { nodeId, content: cell, slashOffset, activeIdx, matches } = slashState;
  const cmd = matches[activeIdx];
  hideSlashMenu();
  const node = nodeById(nodeId);
  if (!node) return;
  // strip the @ trigger + the query the user typed after it
  const cur = cell.textContent;
  const afterTrigger = cur.slice(slashOffset + 1).match(/^\w*/)?.[0] ?? '';
  const newText = cur.slice(0, slashOffset) + cur.slice(slashOffset + 1 + afterTrigger.length);
  cell.textContent = newText; // doesn't fire 'input' — sync the model by hand
  const r = +cell.dataset.r, c = +cell.dataset.c;
  const m = mtModel(node);
  if (m.rows[r]) { m.rows[r][c] = newText; mtCommit(node, m); }
  try { setCaretByOffset(cell, slashOffset); } catch (_) {}
  insertCellArtifact(cmd.id, node, r, c, slashOffset);
}

// Cell flavor of insertInlineArtifact: records go on the node's sidecars as
// usual, but the token/markdown is spliced into one cell of the base model.
function insertCellArtifact(id, node, r, c, offset) {
  const nodeId = node.id;
  const splice = str => mtSpliceCell(nodeId, r, c, offset, offset, str);
  if (id === 'link') {
    openInsertDialog({
      icon: { fa:'fa-solid fa-link', fb:'⌘' },
      title: 'Insert link',
      submitLabel: 'Insert link',
      fields: [
        { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
        { key:'text', label:'Text to show', placeholder:'Link text (optional)' },
      ],
      onSubmit: v => splice(`[${v.text || v.url}](${v.url})`),
    });
  } else if (id === 'image') {
    openInsertDialog({
      icon: { fa:'fa-regular fa-image', fb:'🖼' },
      title: 'Insert image',
      submitLabel: 'Insert image',
      fields: imageDialogFields(),
      onSubmit: v => { splice(`![${v.alt || 'image'}](${v.url})`); maybeOfferWebImageConsent(v.url); },
    });
  } else if (id === 'dice') {
    openDiceDialog({
      title: 'Roll dice',
      submitLabel: 'Roll',
      onResult: roll => { (node.dice ||= []).push(roll); splice(`[[dice:${roll.key}]]`); },
    });
  } else if (id === 'markov') {
    openMarkovDialog({
      title: 'New Markov chain',
      submitLabel: 'Roll',
      onResult: roll => { (node.markov ||= []).push(roll); splice(`[[markov:${roll.key}]]`); },
    });
  } else if (id === 'rolltable') {
    // a roll table is a one-rule grammar — the table-flavored grammar dialog
    openGrammarDialog({
      title: 'New roll table',
      submitLabel: 'Roll',
      tableFlavor: true,
      onResult: roll => { (node.grammar ||= []).push(roll); splice(`[[grammar:${roll.key}]]`); },
    });
  } else if (id === 'rollpick') {
    // same anonymous-grammar record as the node-path rollpick branch
    openQueryDialog({
      title: 'Roll on your document',
      submitLabel: 'Roll',
      folderLabel: 'Roll on the whole folder',
      folderHint: 'Draws from every document of the connected folder, not just this one. Other documents count as saved on disk.',
      onResult: (expr, scope) => {   // #899: same folder modifier as the node-path branch
        // Scoped to the host point, like the typed path — a dialog submit is not a render either.
        const roll = withHostScope(node, () => makeGrammarRoll(`origin: {roll${scope === 'folder' ? ' folder' : ''}: ${expr}}`, 'origin'));
        if (!roll) return;
        roll.anon = true;
        (node.grammar ||= []).push(roll); splice(`[[grammar:${roll.key}]]`);
      },
    });
  } else if (id === 'grammar') {
    openGrammarDialog({
      title: 'New grammar',
      submitLabel: 'Roll',
      onResult: roll => { (node.grammar ||= []).push(roll); splice(`[[grammar:${roll.key}]]`); },
    });
  } else if (id === 'math') {
    openMathDialog({
      title: 'Insert math',
      submitLabel: 'Insert',
      node,
      onResult: roll => { (node.math ||= []).push(roll); splice(`[[math:${roll.key}]]`); },
    });
  } else if (id === 'var') {
    openVarDialog({
      title: 'Insert variable',
      submitLabel: 'Insert',
      onResult: v => { (node.vars ||= []).push(v); splice(`[[var:${v.key}]]`); },
    });
  }
}
