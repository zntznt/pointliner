
// Land focus in a freshly-created base's HEADER cell (#441; #922 header half). focusNode()
// deliberately no-ops for a base (it manages its own cell focus), so a plain
// focusNode(baseId) after createBaseAt would leave focus on <body>. rAF-deferred like focusNode so the widget DOM exists; announces the grid
// for AT (there is otherwise no spoken signal the point became a base).
//
// #922 (header defaults): the caret lands on row 0, column 0 — the first HEADER cell —
// with its "Column 1" placeholder selected (mtFocusCell selects contents), so naming the
// columns is the first thing you do (the spreadsheet/database flow) and the generic
// Column 1/2/3 labels don't leak into Cards/Board. Tab moves across the header to name the
// rest, then into the data. Row 0 always exists (even a header-only 1×1 base).
function focusNewBase(baseId) {
  requestAnimationFrame(() => {
    ensureRowVisible(baseId);
    const base = nodeById(baseId);
    if (!base || base.type !== 'base') return;
    mtFocusCell(base, 0, 0);   // the first header cell — name the column first
    announce('Base added. A grid of cells; the first column name is selected, type to name it, Tab moves across the header, then arrow down to the rows.');
  });
}

// Create a base (interactive grid) from /base, NON-DESTRUCTIVELY.
// An EMPTY point becomes the base in place; a CONTENT-bearing point keeps its text
// and the base is inserted as the very next sibling. Reuses the node-insert pattern
// (splice + nodeMap/parentMap registration) from insertSiblingAfter.
function createBaseAt(nodeId, rows, cols) {
  const node = nodeById(nodeId);
  if (!node) return;
  // leave text-edit on this point first; the widget manages its own cell editing.
  if (activeContentId === nodeId) {
    const el = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (el) el.blur();
  }
  // A point that already CONTAINS a markdown table converts THAT
  // table in place (the same promoteStaticTable path as the table's own ▦ button) (#824).
  const tr = findFirstTableRange(node.text);
  if (tr) { promoteStaticTable(node, tr.l0, tr.l1); return; }
  const plan = planBaseConvert(node.text, starterTableText(rows, cols));
  pushUndo();
  if (plan.mode === 'in-place') {
    node.text = plan.text; node.type = 'base'; node.checked = false;
    markDirty(); render(); focusNewBase(nodeId);
    return;
  }
  // content-bearing: preserve the text as its own point, drop the base right after it
  const parent = parentOf(nodeId);
  if (!parent) { markDirty(); render(); return; }
  const idx = parent.children.findIndex(c => c.id === nodeId);
  const base = mkNode(plan.insert, 'base');
  parent.children.splice(idx + 1, 0, base);
  nodeMap.set(base.id, base); parentMap.set(base.id, parent);
  markDirty(); render(); focusNewBase(base.id);
}

// "Convert to base" on a static table (§6 promote). Splits the point around the table
// block: prose-before stays in the point, the table becomes a NEW base sibling, and
// prose-after becomes its own point after the base — point · base · point. A point that
// IS just the table converts in place (mirroring planBaseConvert's empty case); a
// leading table converts in place with the trailing prose split off. Children always
// stay attached to the node that keeps the original id. Non-destructive: every line of
// the original text lands somewhere, and the whole move is one undo step.
function promoteStaticTable(node, l0, l1) {
  const plan = planTablePromote(node.text, l0, l1);
  if (!plan) { flashError('Couldn’t locate that table. Edit the point and try again.'); return; }
  // normalize the grid + bake computed cells, exactly like the markdown-editor exit path
  const tblfm = extractTblfm(plan.table);
  const baseText = serializeTable(parseTable(stripTblfm(plan.table))) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
  const parent = parentOf(node.id);
  if (!parent) { flashError('Couldn’t convert that table because its point is no longer in the outline.'); return; }
  pushUndo();
  if (plan.before === '') {
    // table leads the point → the point itself becomes the base (keeps id + children)
    node.text = baseText; node.type = 'base'; node.checked = false;
    mtRecompute(node);
  }
  const idx = parent.children.findIndex(c => c.id === node.id);
  let focusId = node.id, at = idx + 1;
  if (plan.before !== '') {
    node.text = plan.before;               // prose keeps the original point
    const base = mkNode(baseText, 'base');
    mtRecompute(base);
    parent.children.splice(at++, 0, base);
    nodeMap.set(base.id, base); parentMap.set(base.id, parent);
    focusId = base.id;
  }
  if (plan.after !== '') {
    const tail = mkNode(plan.after, deriveTypeFromText(plan.after) || 'ul');
    parent.children.splice(at, 0, tail);
    nodeMap.set(tail.id, tail); parentMap.set(tail.id, parent);
  }
  markDirty(); render(); focusNewBase(focusId);   // focusId is always the base node (#441)
}

// IA-1 (product-identity §3b, freedom of form): the inverse of "Convert table to base".
// Turns a base back into freeform content — a static markdown table in this SAME point,
// which renders read-only but edits as raw markdown, so the point is fully freeform again
// (the "one way of organizing thought, never THE way, opt-in AND reversible" guarantee;
// entering structure was one verb, so leaving it must be too). Authored/variable bases
// keep their cell literals + the `#+TBLFM:` recipe, so the static table still computes and
// round-trips; a query base freezes its CURRENT projection into a static snapshot (a query
// base is a rendering of the live outline, so leaving structure necessarily freezes it —
// the title cells stay `[[#id]]` links, so they still navigate). Frozen cell pills survive
// via the node's kept sidecars. Pure for the authored case; the query case reads the live
// projection. See `baseToStaticText`'s two arms.
function baseToStaticText(node) {
  return node.qbase ? serializeTable(mtModel(node)) : baseRecipeMarkdown(node.text);
}
// #1708: what a base exports as. An authored base's text IS its table; a query base's text is empty
// (its rows are a live projection), so it freezes to its current grid, as a pill freezes to its value.
function baseExportText(node) {
  return node.qbase ? baseToStaticText(node) : node.text;
}
function convertBaseToText(nodeId) {
  const node = nodeById(nodeId);
  if (!node || node.type !== 'base') return;
  const wasQuery = !!node.qbase, wasVar = !!node.varbase && !node.qbase;
  pushUndo();
  node.text = baseToStaticText(node);
  node.type = deriveTypeFromText(node.text) || 'ul';
  // Drop every base view-state field (they OPML-round-trip only on a base): the node is a
  // normal point now. Sidecars (dice/grammar/…) stay — they back the frozen pills in the
  // static table; pruneArtifacts sheds any with no surviving token.
  delete node.qbase; delete node.varbase; delete node.view;
  delete node.colRole; delete node.colW; delete node.colFmt; delete node.baseRows;
  node.collapsed = false;
  node.checked = todoDoneFromText(node.text);   // re-derive the cache (a text table is never done)
  pruneArtifacts(node);
  markDirty(); render();
  // Land in DISPLAY mode showing the rendered static table (the "here's the result" the
  // user asked for) — NOT edit mode. focusNode would enterEdit, which unfolds the frozen
  // pills to {…} source and hides the table; instead focus the row's bullet (the point we
  // just acted on), keyboard-reachable, caret-invariant-safe.
  requestAnimationFrame(() => {
    ensureRowVisible(node.id);
    document.querySelector(`.node-content[data-id="${node.id}"]`)?.closest('.node-row')?.querySelector('.bullet')?.focus();
  });
  flashHint('Converted to a text table. Edit it as plain Markdown; undo restores the base.'
    + (wasQuery ? ' The query result is now a static snapshot.' : '')
    + (wasVar ? ' Rows no longer declare variables.' : ''));
}

// Find the FIRST static pipe-table block in a point's text, returning its [l0, l1)
// line range (same shape mdToHtml stamps on the rendered table) or null if there is
// none. Mirrors mdToHtml's detection (a non-list line whose next line is a matching
// delimiter row) so the bullet-menu "Convert to base" door targets the same block the
// hover button does. Pure; reuses mtSplitRow + tableDelimCells.
function findFirstTableRange(text) {
  const lines = (text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const end = tableBlockEnd(lines, i); // shared GFM detector
    if (end !== -1) return { l0: i, l1: end };
  }
  return null;
}
