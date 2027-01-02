
// Sniff a {…} body that should promote to an estimate pill: an uncertain
// CONSTRUCTOR — `lo to hi`, normal( ), uniform( ). (sum/avg rollups are authored
// via the @estimate dialog, so a bare {sum(cost)} never silently diverges from the
// {= sum(cost)} deterministic-math form.) `vars` (SR-7 / #876) lets a constructor's
// bounds be declared variables (`{cost_low to cost_high}`); parseUncertain(b, vars) is
// the real gate, so an unknown word never promotes regardless of the sniff. Returns the
// trimmed expr, or null.
// #952: a body that USES a distribution variable in an expression ({cost * 2}) is an uncertain
// expression even with no `to` / normal( / uniform( of its own — the uncertainty comes from the
// name. A body that is JUST the name is deliberately excluded: {cost} is a variable REFERENCE and
// renders as one (P1, one display for one thing), so it must fall through to the bare-name branch
// rather than becoming an anonymous estimate pill that drops the name.
function usesDistVar(body, vars) {
  const b = String(body || '').trim();
  if (!b || !varDistsOf(vars)) return false;
  if (/^[a-z_]\w*$/i.test(b)) return false;
  return (b.toLowerCase().match(/[a-z_]\w*/g) || []).some(id => !!varDistRec(vars, id));
}

function estParts(body, vars = null) {
  const b = String(body || '').trim();
  const low = b.toLowerCase();
  // The digit requirement is dropped: parseUncertain is the truth (a `to` form with
  // unknown/non-variable words fails there), so a var-driven `{lo to hi}` can promote.
  const sniff = /\bto\b/.test(low) || /^(normal|uniform)\s*\(/.test(low) || usesDistVar(b, vars);
  if (!sniff) return null;
  return parseUncertain(b, vars) ? b : null;
}

function estKey() { return 'u' + Math.random().toString(36).slice(2, 9); }

// Build an estimate record from an uncertain expression, or null if it won't parse.
// The record is tiny — {key, expr, seed}; the distribution is re-derived on render.
// `vars` (SR-7 / #876) lets the expression reference declared variables and still validate.
function makeEstRoll(input, vars = null) {
  const expr = String(input || '').trim();
  if (!expr || !parseUncertain(expr, vars)) return null;
  return { key: estKey(), expr, seed: estNewSeed() };
}

// Display-mode estimate pill. Re-samples from {expr, seed} against the render node
// (cookieNode) so Phase-2 sum/avg(prop) rollups stay live as children change. The
// aria-label is the mean±CI text; the sparkline is decorative (aria-hidden) — P3.
function renderEstPill(key, e) {
  if (!e) return `<span class="est-pill est-bad" data-key="${escQ(key)}" aria-label="Estimate (missing data)">≈ ?</span>`;
  // The render-set variable map: POSITIONAL, like every other pill (#767 / Stage B). An estimate
  // referencing a redeclared name has to read the nearest declaration ABOVE it, the same rule its
  // neighbours follow (#952). renderVarMap defaults to globalVarMap outside a node render, so nothing loses scope.
  const vmap = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap || globalVarMap;
  const samples = sampleUncertain(e.expr, EST_N, e.seed, cookieNode, vmap);
  const sm = samples && distSummary(samples);
  const fmt = e.fmt || null;   // #1115: same {decimals, prefix, suffix} record a math pill carries
  if (!sm) {
    return `<span class="est-pill est-err" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Invalid expression. Click to edit" data-recipe="Invalid expression"`
      + ` aria-label="Estimate ${escQ(e.expr)} shows #ERR. Click to edit">`
      + `<span class="est-ico" aria-hidden="true"><i class="fa-solid fa-wave-square"></i></span>`
      + `<span class="est-expr">${escHtml(e.expr)}</span>`
      + `<span class="est-summary">#ERR</span>`
      + `<span class="est-edit" role="button" tabindex="-1" aria-label="Edit estimate" title="Edit estimate"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  const headline = distHeadline(sm, fmt);
  return `<span class="est-pill" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Uncertain estimate. Click to re-sample" data-recipe="${escQ(`${e.expr} ≈ ${headline}`)}"`
    + ` aria-label="Estimate ${escQ(e.expr)}: mean ${escQ(headline)}. Click to re-sample">`
    + `<span class="est-ico" aria-hidden="true"><i class="fa-solid fa-wave-square"></i></span>`
    + `<span class="est-expr">${escHtml(e.expr)}</span>`
    + `<span class="est-eq">≈</span>`
    + `<span class="est-summary">${escHtml(headline)}</span>`
    + `<span class="est-spark" aria-hidden="true">${distCurveSvg(samples)}</span>`
    + `<span class="est-edit" role="button" tabindex="-1" aria-label="Edit estimate" title="Edit estimate"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

const EST_CHIPS = [
  { label:'to',        insert: el => insertAndSelect(el, '', '5 to 10', '') },
  { label:'normal()',  insert: el => insertAndSelect(el, 'normal(', '8, 2', ')') },
  { label:'uniform()', insert: el => insertAndSelect(el, 'uniform(', '0, 10', ')') },
  { label:'sum()',     insert: el => insertAndSelect(el, 'sum(', 'cost', ')') },
  { label:'avg()',     insert: el => insertAndSelect(el, 'avg(', 'cost', ')') },
];

function openEstimateDialog({ title, submitLabel, expr = '', existing = null, node = null, onResult }) {
  // #1115: the format of the estimate being edited, so the dialog opens showing what is set.
  const curFmt = (existing && node?.est?.find(x => x.key === existing)?.fmt) || null;
  const dlgVars = collectVars();   // SR-7: preview/validate/build against the doc's declared variables
  openInsertDialog({
    icon: { fa:'fa-solid fa-wave-square', fb:'≈' },
    title: title || 'Estimate (uncertain value)',
    submitLabel: submitLabel || 'Add',
    fields: [
      { key:'expr', label:'Uncertain value', placeholder:'e.g. 5 to 10  ·  normal(8, 2)  ·  sum(cost)', value: expr, chips: [...EST_CHIPS, ...propKeyChips()],   // #1281 residual: pick a property key; sum/avg are dialog-only (estParts rejects them), which is why they are shown HERE and not on the @ card
        hint:'An uncertain value: a 90% range lo to hi, normal(mean, sd) or uniform(lo, hi). Reference declared variables and combine with + − × ÷. Shown as the average (low – high) with its curve; click to re-sample. The concept guide covers how estimates combine.',
        // Takes the VALUE as its first parameter, like every other preview in the file: the shared
        // runner passes `f.preview(inp.value, all)` (#1178).
        preview: (v, all) => {
          const ex = (v || '').trim();
          if (!ex) return '';
          if (!parseUncertain(ex, dlgVars)) return `<span class="io-preview-bad">Not a valid uncertain expression</span>`;
          return withHostScope(node, () => {   // so a sum(prop) preview resolves against this point's children
            const samples = sampleUncertain(ex, EST_N, 0x9e3779b9, cookieNode, dlgVars);  // fixed preview seed → stable while typing
            const sm = samples && distSummary(samples);
            if (!sm) return `<span class="io-preview-bad">No finite samples</span>`;
            // The format fields sit just beneath, so honour them.
            const f = parseNumFmt(all?.decimals, all?.prefix, all?.suffix, all?.sigfigs, all?.time);
            // renderEstPill's own display functions, so the two cannot diverge (#1115). Not the pill
            // itself: its pencil would do nothing inside a dialog.
            return `<span class="est-preview">${escHtml(distHeadline(sm, f))} `
              + `<span class="est-preview-spark">${distCurveSvg(samples)}</span></span>`;
          });
        } },
      // #1115: the same three fields the math pill and base columns already use, verbatim, so a
      // costing memo can read £700,000 instead of 7.00e+5. Deliberately NOT a new format model --
      // parseNumFmt gives the identical {decimals, prefix, suffix} record, currency is a prefix and
      // a percent is a suffix.
      {
        key: 'decimals',
        label: 'Decimal places',
        value: (curFmt && Number.isInteger(curFmt.decimals)) ? String(curFmt.decimals) : '',
        placeholder: 'auto (e.g. 2 for money)',
        exclusiveWith: 'sigfigs',
        hint: 'How many digits after the point. Blank rounds automatically; big numbers always group thousands.',
      },
      {
        key: 'sigfigs',
        label: 'Significant figures',
        value: (curFmt && Number.isInteger(curFmt.sigfigs)) ? String(curFmt.sigfigs) : '',
        placeholder: 'e.g. 3',
        hint: 'Digits that count, ignoring leading zeros. Unlike decimal places it holds across scales: 3 gives 0.0124 and 1,240. An alternative to decimal places, not an addition.',
        exclusiveWith: 'decimals',
      },
      {
        key: 'prefix',
        label: 'Prefix',
        value: (curFmt && curFmt.prefix) || '',
        placeholder: 'e.g. £',
      },
      {
        key: 'suffix',
        label: 'Suffix',
        value: (curFmt && curFmt.suffix) || '',
        placeholder: 'e.g. kg or %',
      },
      { key: 'time', type: 'checkbox', label: 'Show as hours and minutes (h:mm)', value: !!(curFmt && curFmt.time),
        hint: 'Reads a number of hours as a duration: 2.0833 shows as 2:05. Type durations as 1:15 in a property and they total as hours.' },
    ],
    validationField: 'expr',
    validate: v => !!(v.expr && parseUncertain(v.expr, dlgVars)),
    onSubmit: v => {
      const rec = makeEstRoll(v.expr, dlgVars);
      // #1115: attach the format, using the SAME parser the math dialog uses. A lean record or
      // nothing at all, so an ordinary estimate carries no fmt and round-trips unchanged.
      if (rec) { const f = parseNumFmt(v.decimals, v.prefix, v.suffix, v.sigfigs, v.time); if (f) rec.fmt = f; }
      if (!rec) return;
      if (existing) rec.key = existing;
      onResult(rec);
    },
  });
}

// Re-sample an estimate in place (click handler): a fresh seed, new draws.
function rerollEst(node, key) {
  const e = node?.est?.find(x => x.key === key);
  if (!e) return;
  if (pointEdit.id == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  e.seed = estNewSeed();
  markDirty();
  const sm = (() => { const s = sampleUncertain(e.expr, EST_N, e.seed, node, collectVars()); return s && distSummary(s); })();
  announce(sm ? `${e.expr} re-sampled: ${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : `${e.expr} re-sampled`);
  logRoll(node, e.expr, sm ? `${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : '');   // #918
  const el = repaintAfterRoll(node);   // full-render when the roll logged, so the log shows live
  // #1109: a re-sample changes a number OTHER points read (a {= percentile(x, 90)} elsewhere, a
  // rollup over this subtree). repaintAfterRoll only covers this node unless the roll logged, so
  // sweep the dependents too or they keep the previous draw with nothing saying so.
  repaintComputedDependents(node.id);
  el?.querySelector(`.est-pill[data-key="${CSS.escape(key)}"]`)?.classList.add('est-rolled');
}

// Open the editor for an existing estimate; on submit, replace its expression.
function editEst(node, key) {
  const e = node?.est?.find(x => x.key === key);
  if (!e) return;
  openEstimateDialog({
    title: 'Edit estimate',
    submitLabel: 'Save',
    expr: e.expr, existing: key, node,
    onResult: rec => {
      Object.assign(e, { expr: rec.expr, seed: rec.seed });
      markDirty();
      repaintNodeContent(node);
      // #1109: a pill edit rewrites the SIDECAR record and leaves node.text byte-identical, so
      // exitEdit's `node.text !== prevText` gate never fires for it. Sweep dependents here.
      repaintComputedDependents(node.id);
    },
  });
}

// Drop estimate records whose [[est:KEY]] token no longer appears in the text.
function pruneEst(node) {
  if (!node.est?.length) return;
  node.est = node.est.filter(e => node.text.includes(`[[est:${e.key}]]`));
}
