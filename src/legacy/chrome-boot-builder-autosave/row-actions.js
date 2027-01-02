
// ── #1240 phase 4: the doors of the point you are LOOKING AT ─────────────────────────────────
// DOM-free. Every "+ Add" / "+ Total" / "+ Check" / "+ Variance" door hangs off its parent's
// rendered row. The point you are looking AT — the document root, or the point you zoomed into —
// rendered row. The point you are looking AT (the document root, or the point you zoomed into)
// has no row in its own view (its title is the masthead), so its doors need a host:
//   - a shaped list under "## Groceries"        -> + Add, + Total, + Check
//   - zoom INTO that same heading               -> hosted by the view
//   - the same rows at the top level of a doc   -> hosted by the view
// Zooming in to work on precisely that list must not make the doors disappear (P1), and a blank
// document must not gate them behind first creating a parent heading.
//
// Returns the node whose doors the VIEW should host, or null when a rendered row already carries
// them (or when this view is not an outline at all).
function viewDoorHost(vp, opts = {}) {
  if (!vp || !vp.children || vp.children.length < 2) return null;   // maybeAddRowAffordance needs 2+ rows
  if (opts.corkOn) return null;        // the corkboard replaces the row list; its cards are not a shaped list
  if (opts.searchQuery) return null;   // a filtered view is not the list you would be adding to
  if (vp.type === 'base') return null; // a zoomed base is a table widget with its own controls
  return vp;
}

// The DOM half: give the view parent's doors a home at the END of the list they belong to. It
// calls the SAME maybe*Affordance builders the row path uses — deliberately not a copy of their
// gating, so the two placements cannot drift apart (the sibling-divergence trap). The host is
// dropped when nothing lands in it, so an ordinary prose outline grows no chrome.
function renderViewDoors(vp, container, opts = {}) {
  const host = viewDoorHost(vp, opts);
  if (!host) return null;
  const bar = document.createElement('div');
  bar.className = 'view-doors';
  maybeAddRowAffordance(host, bar, { noWrite: !doorWritesShow(host) });
  maybeAddFieldAffordance(host, bar);
  maybeAddCardAffordance(host, bar);
  if (!bar.children.length) return null;   // earned no doors — add no bar
  // The row path announces these as chrome on a point; here they act on the view, so the group
  // says which point they act on (P3: the control must be self-describing out of row context).
  bar.setAttribute('role', 'group');
  // The heading markers are syntax, not the name of the thing — a screen reader saying "Add to
  // hash hash Groceries" is the marker leaking into speech. displayText drops them AND
  // resolves a pill to its value. (#1658)
  const title = displayText(host);
  bar.setAttribute('aria-label', 'Add to ' + (title || 'this document'));
  container.appendChild(bar);
  return bar;
}

// Keep the view bar honest after an edit that changes the shape (a new property makes a column
// totalable). refreshRowChrome finds its target by `.node[data-id]`, which the view parent has
// none of in its own view, so without this the bar keeps offering a stale door.
function refreshViewDoors() {
  const container = document.getElementById('outline');
  if (!container) return;
  for (const el of container.querySelectorAll(':scope > .view-doors')) el.remove();
  const vp = zoomRoot.id ? nodeById(zoomRoot.id) : root;
  if (!vp) return;
  const bar = renderViewDoors(vp, container, { corkOn: !!(zoomRoot.id != null && vp.cards && !searchQuery), searchQuery });
  // The bar belongs at the end of the list, not after the backlinks/empty-state that follow it.
  const anchor = container.querySelector(':scope > #search-empty');
  if (bar && anchor) container.insertBefore(bar, anchor);
}

// ponytail: prefix collision (cost vs costume) at worst hides a duplicate door; harmless.
function columnSummed(node, k) {
  return (node.math || []).some(m => String(m.expr || '').replace(/\s/g, '').toLowerCase().includes('sum(' + k.toLowerCase()));
}
// The + Total door the function below would draw for KEY if `rows` were the point's list, or null. Pure.
function totalDoorLabel(node, key, rows) {
  if (columnSummed(node, key) || richestStructuredSibling(rows)) return null;
  const cols = (inferRowShape(rows, knownStates(root))?.props || []).filter(p => p.type === 'number').map(p => p.key);
  const col = cols.find(c => c.toLowerCase() === key.toLowerCase());
  return !col ? null : cols.length === 1 ? '+ Total' : '+ Total ' + col;
}
function maybeAddRowAffordance(node, row, opts = {}) {
  // A section heading — derived from the TEXT, not node.type: a `## Groceries` point renders as an H2 via
  // the content markdown while its node.type stays 'ul', so deriveTypeFromText is the reliable check.
  const isHeading = /^h[1-6]$/.test(deriveTypeFromText(node.text) || '');
  if (!node.children || node.children.length < 2) return;  // inferRowShape needs 2+ rows; cheap early out
  // A plain-BULLET parent (the section container users actually make) earns the doors too, but only
  // when its rows form a real NUMBER column (gated below); this cheap pre-filter skips the shape walk for an
  // ordinary prose outline (no propertied/computed child), so a normal outline never sprouts a door. (#1330)
  // #1797: a list of "label number" lines is the other way in: it has no property yet, only numbers.
  const bare = bareNumberRows(node.children);
  if (!isHeading && !bare && !node.children.some(c => (c.props || []).length || (c.math || []).length)) return;
  const template = richestStructuredSibling(node.children);            // structured rows (pages) → stamp a scaffold
  const doc = root;
  const shape = template ? null : inferRowShape(node.children, knownStates(doc));  // flat rows → the values form
  // The "two number systems" nudge (#1317). If the rows carry a MATH PILL but no numeric property
  // column (so no + Total door can appear), teach the totalable form: a formula PROPERTY, which both shows
  // its result and rolls up. Fires once; only when every row has a math pill and none has a number column.
  if (!template && (!shape || !shape.props.some(p => p.type === 'number')) && node.children.every(c => (c.math || []).length))
    fireNudge('formula-prop', 'Tip: to total a column of computed values, write each line as a property, {prop cost: 60 * 3.50}, and a + Total door appears.');
  if (!template && !shape && !bare) return;                            // no usable shape either way → no door
  const numKeys = (shape ? shape.props : []).filter(p => p.type === 'number').map(p => p.key);
  // A heading earns the doors on ANY shape (a tag-only / to-do list still gets the + Add helper); a
  // plain bullet earns them only when there is a NUMBER column to total, so a tagged/checkbox outline stays
  // door-free unless the user deliberately made it a heading. (A structured-template list stays heading-only
  // too: template stamping is the #1240 heading behavior.) (#1330)
  if (!isHeading && !numKeys.length && (template || shape)) return;   // #1797: a bare-number list passes
  const noun = rowNoun(node, shape || { sharedTags: template ? rowContentTags(template.text) : [] });
  // One affordance builder so the caret-invariant guards (mousedown preventDefault+stopPropagation, a
  // keyboard path alongside) live in ONE place for the + Add and + Total doors alike. (#1278)
  const mkAff = (label, aria, onClick) => {
    const b = document.createElement('span');
    b.className = 'addrow-affordance';
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '-1');
    b.setAttribute('aria-label', aria);
    if (isGuided()) b.title = aria;
    b.textContent = label;
    b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener('click', e => { e.stopPropagation(); onClick(); });
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } });
    row.appendChild(b);
  };
  const writes = fn => opts.noWrite ? () => flashHint('The top of a document has no line to show this on. Indent these points under a heading first.') : fn;
  if (!template && !shape) {
    const target = bareTotalKey(node, '');
    if (target === null) return;
    const repair = !!target, column = target || 'amount';
    const signature = () => JSON.stringify([node.text, node.math, node.children.map(c => [c.id, c.text])]);
    const initial = signature();
    mkAff(repair ? `+ ${target} property` : '+ Total',
      repair ? `Store the number on each point below as ${target}` : 'Name the numbers in this list and total them',
      writes(() => {
        const preview = `${bare[0].label} keeps its name and gains ${target}: ${bare[0].num}. This applies to ${bare.length} points. Your calculation stays the same.`;
        openInsertDialog({
          icon: { fa: 'fa-solid fa-calculator', fb: '∑' },
          title: repair ? `Store these numbers as ${target}` : 'Total these numbers',
          lede: repair ? preview : '',
          submitLabel: repair ? 'Store' : 'Total',
          fields: [{ key: 'key', label: repair ? 'Property name (set by the calculation)' : 'Column name (each point keeps its number under this name)', value: column, required: true }],
          validate: v => repair ? v.key === target : bareColumnKey(v.key),
          onSubmit: v => {
            const key = v.key;
            const ok = row.isConnected && doc === root && signature() === initial && totalBareRows(node, key, pushUndo);
            if (ok) {
              if (!repair) promoteLoadedShorthand(node);
              buildIndex(doc, null); markDirty();
            }
            render();
            flashHint(!ok ? 'Nothing changed. Check the list and calculation, then try again.'
              : repair ? `Stored ${bare.length} numbers as ${key}` : 'Totalling ' + key);
          },
        });
        if (repair) {
          const field = document.getElementById('io-fld-key');
          field.readOnly = true;
          field.setAttribute('aria-description', preview);
        }
      }));
    return;
  }
  const onAdd = template ? () => { if (stampScaffold(node, template)) flashHint('Added to ' + noun); }
                         : () => openAddRowForm(node.id);
  mkAff('+ Add', 'Add to ' + noun, onAdd);
  // table-view-proposal.md slice 1: see the list as a grid. It inserts a point rather than writing onto
  // `node`, so unlike the doors below it works at the top of a document too (#1658 does not apply).
  const tv = !template && listTableSpec(node, knownStates(root));
  if (tv) mkAff('+ Table view', 'Show list as table view: ' + noun, () => createListTableView(node, tv.cols));
  fireNudge('addrow-affordance', 'Tip: the + Add on a section grows the list without typing tags or braces');
  // Every door below WRITES onto `node` (#1658) (a sum, a check, a variance). Where its text is never
  // rendered (the document root) the result would be invisible, so the door stays (P2) but refuses
  // with the way out instead of a "Totalling" toast over nothing (P4). (writes is defined above.)
  // "Add up a column here" (#1281): when the flat rows carry a number property, a
  // point-and-click door totals that column with a child-scoped {= sum(KEY)} (correct on THIS heading, no
  // scope recall, no braces typed). One number column -> "+ Total"; several -> one door each. Skip a
  // column already summed (checked against the promoted math records, since the text holds a token by then).
  // (numKeys computed above, since #1330 gates the plain-bullet case on it.)
  for (const key of numKeys) {
    if (columnSummed(node, key)) continue;
    mkAff(numKeys.length === 1 ? '+ Total' : '+ Total ' + key, 'Total the ' + key + ' column', writes(() => {
      node.text = node.text.replace(/\s+$/, '') + ' {= sum(' + key + ')}';
      promoteLoadedShorthand(node);      // {= sum(KEY)} -> a live math pill, the load path's promoter
      buildIndex(root, null); markDirty(); render();
      flashHint('Totalling ' + key);
    }));
  }
  // Check door: the sum/CHECK half ("trust the numbers"). One "+ Check" (#1281)
  // on the first number column opens the check dialog with the scary part already written (sum(KEY) <= ),
  // so the user supplies only the limit; the check then flags the heading when the column crosses it.
  // Skipped when the heading already carries a check, so the door never fights an existing one.
  if (numKeys.length && !checkExprOf(node)) {
    mkAff('+ Check', 'Add a check on the ' + numKeys[0] + ' column', writes(() => openCheckDialog(node.id, null, 'sum(' + numKeys[0] + ') <= ')));
  }
  // Variance door (#1312): quote-vs-actual. On a section with EXACTLY two
  // number columns, one click writes the over/under with no hand-authoring: a per-row {= B - A} (a
  // property is a variable, so each row reads its own two numbers) and a total {= sum(B) - sum(A)} on the
  // heading. Columns in document order are A (e.g. quote) then B (e.g. actual), so a positive result is
  // over. Skipped once a variance (any `- sum(` on the heading) exists, so the door never doubles up.
  if (numKeys.length === 2 && !shape.props.some(p => p.sparse) && !(node.math || []).some(m => /-\s*sum\(/.test(String(m.expr || '')))) {
    const [a, b] = numKeys;
    const has = (c, k) => (c.props || []).some(p => (p.key || '').trim().toLowerCase() === k.toLowerCase());
    mkAff('+ Variance', 'Add the ' + b + ' minus ' + a + ' variance (over or under)', writes(() => {
      for (const c of node.children) if (has(c, a) && has(c, b)) { c.text = c.text.replace(/\s+$/, '') + ' {= ' + b + ' - ' + a + '}'; promoteLoadedShorthand(c); }
      node.text = node.text.replace(/\s+$/, '') + ' {= sum(' + b + ') - sum(' + a + ')}';
      promoteLoadedShorthand(node);
      buildIndex(root, null); markDirty(); render();
      flashHint('Added ' + b + ' minus ' + a + ' variance');
    }));
  }
}
// #1240 phase 3 DOM half: append a card to a deck record + re-render (round-trips to the shuffle shorthand).
function addDeckCard(nodeId, card, answer) {
  const rec = findDeckRecord(nodeById(nodeId));
  const text = deckCardText(card, answer);
  if (!rec || !text) return false;
  rec.items.push(text);
  markDirty();
  render();
  return true;
}
function openAddCardForm(nodeId) {
  if (!findDeckRecord(nodeById(nodeId))) return;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-clone', fb: '🃏' },
    title: 'Add a card',
    draftKey: 'addcard:' + nodeId,
    submitLabel: 'Add',
    fields: [
      { key: 'card', label: 'Card', required: true },
      { key: 'answer', label: 'Answer (optional, shown in parentheses)' },
    ],
    onSubmit: vals => { if (addDeckCard(nodeId, vals.card, vals.answer)) flashHint('Card added'); },
  });
}
// The "+ Card" door on a line that carries a deck pill — same affordance class + verbosity gating as "+ Add".
function maybeAddCardAffordance(node, row) {
  if (!findDeckRecord(node)) return;
  const btn = document.createElement('span');
  btn.className = 'addrow-affordance';
  btn.setAttribute('role', 'button');
  btn.setAttribute('tabindex', '-1');
  btn.setAttribute('aria-label', 'Add a card to this deck');
  if (isGuided()) btn.title = 'Add a card';
  btn.textContent = '+ Card';
  // caret invariant: preventDefault stops focus theft; stopPropagation stops the press bubbling to the
  // point's own mousedown, which would enter edit mode on the deck line instead of opening the dialog.
  btn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
  btn.addEventListener('click', e => { e.stopPropagation(); openAddCardForm(node.id); });
  btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAddCardForm(node.id); } });
  row.appendChild(btn);
  fireNudge('addcard-affordance', 'Tip: + Card adds to a deck without editing the pipe list');
}
