
// ─── outline constraint / lint dialog (F2) ───────────────────────────────────
const CHECK_ICON = { fa: 'fa-solid fa-clipboard-check', fb: '✓' };   // #413: the Check verb's own identity — door, dialog and bullet-menu row agree; the check FAMILY stays the task pair's

// Edit a point's `check` constraint with a live preview that runs evalCheck against
// THIS point's children + own props. Save writes the `check` property; clearing it
// removes the check. Reached by /check, the bullet menu, or clicking the chip —
// mirrors the dates feature. Zero new syntax: the value is the existing evalMath
// language + B1 aggregation.
function openCheckDialog(nodeId, targets = null, prefill = '') {
  const node = targets ? targets[0] : nodeById(nodeId);
  if (!node) return;
  const applyList = targets || [node];   // captured in onSubmit's closure — no global race with closeIo
  // #1281 check door: a caller may seed a fresh check (the + Check affordance prefills `sum(KEY) <= `,
  // so the user supplies only the threshold). An EXISTING check always wins, so the door never
  // overwrites one the user already wrote.
  const cur = checkExprOf(node) || prefill;
  // a node mirror whose `check` is the typed expr, for the live preview
  const previewNode = expr => ({
    props: [...(node.props || []).filter(p => p.key.trim().toLowerCase() !== CHECK_KEY), { key: CHECK_KEY, val: expr }],
    children: node.children,
  });
  openInsertDialog({
    icon: CHECK_ICON,
    guideId: 'check',   // #466
    title: 'Check',
    submitLabel: 'Save',
    fields: [
      { key: 'expr', label: 'Constraint', value: cur,
        placeholder: 'e.g. sum(cost) <= budget',
        chips: [
          { label: 'sum( )',   insert: el => insertAndSelect(el, 'sum(', 'prop', ')') },
          { label: 'count( )', insert: el => insertAndSelect(el, 'count(', 'prop', ')') },
          { label: '<=',       insert: ' <= ' },
          { label: '==',       insert: ' == ' },
          { label: 'and( )',   insert: el => insertAndSelect(el, 'and(', 'test, test', ')') },
          { label: 'count("")', insert: el => insertAndSelect(el, 'count("', 'is:todo', '")') },
          { label: 'words( )',  insert: el => insertAndSelect(el, 'words(', 'subtree', ')') },
          ...propKeyChips(),   // #1281: pick a property key, never type it
        ],
        hint: 'A true/false test over this point and its children. Must contain a comparison (> >= < <= == !=); a bare value is not a test. Point it at numbers or at your words: count("#claim -has:footnote") == 0 flags a claim with no source, words(subtree) >= 500 checks length. Combine with and/or/not, see the concept guide. e.g. sum(cost) <= budget',
        preview: expr => {
          const v = (expr || '').trim();
          if (!v) return '<span style="color:var(--muted)">Leave blank to remove the check.</span>';
          // The live map, not the render snapshot, which a filter showing no rows leaves stale (#1581).
          const vars = collectVars();
          const verdict = evalCheck(previewNode(v), vars);
          const expanded = escHtml(expandAggExpr(v, node));
          if (verdict === 'pass') return `<span style="color:var(--ok)">✓ passes</span> <span style="color:var(--muted)">· ${expanded}</span>`;
          if (verdict === 'fail') return `<span style="color:var(--bad)">✗ fails</span> <span style="color:var(--muted)">· ${expanded}</span>`;
          const scope = Object.assign(Object.create(null), vars, nodePropVars(node));
          const why = mathErrorReason(expandAggExpr(v, node), scope);
          const reason = mathReasonPhrase(why, expandAggExpr(v, node)) || 'a syntax error';
          return `<span style="color:var(--warn)">⚠ can’t evaluate</span> <span style="color:var(--muted)">· ${reason}</span>`;
        },
      },
    ],
    validate: () => true, // empty clears; a non-empty invalid value renders as an error chip (the {…} escape-hatch rule)
    onSubmit: v => {
      pushUndo();
      const expr = (v.expr || '').trim();
      for (const t of applyList) setCheckProp(t, expr);  // shared with the /check:expr path
      markDirty(); render();
    },
  });
}

// ─── aliases dialog ──────────────────────────────────────────────────────────
const ALIAS_ICON = { fa: 'fa-solid fa-signature', fb: '≡' };

// Edit a point's alternate names (the reserved `aliases` property, comma-separated).
// Reached by /alias, the bullet menu, or clicking the alias chip — mirrors the
// dates/check dialogs. Empty input removes the property (clearing deletes, like the
// note editor). Aliases broaden link-picker + unlinked-reference MATCHING only; the
// link still renders the canonical title. Zero new syntax.
function openAliasDialog(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  // Rides the shared openInsertDialog harness. setAliasProp stays the shared core (blank clears the
  // property). The name + signature are kept (called by the alias chip, the bullet menu, and the /alias path).
  openInsertDialog({
    icon: ALIAS_ICON,
    guideId: 'aliases',
    title: 'Aliases',
    submitLabel: 'Save',
    fields: [{
      key: 'aliases',
      label: 'Aliases (comma-separated)',
      value: aliasesOf(node).join(', '),
      placeholder: 'e.g. wyrm, drake',
      hint: 'Alternate names so links and mentions find this point. The link still shows its title.',
    }],
    validate: () => true,
    onSubmit: v => { pushUndo(); setAliasProp(node, v.aliases); markDirty(); render(); },
  });
}
