
function varKey() { return 'v' + Math.random().toString(36).slice(2, 9); }

function renderVarPill(key, v) {
  const fmt = (v && v.fmt) || null;   // #1115: a dist variable carries the same fmt record a math pill does
  if (!v) return `<span class="var-pill var-bad" data-key="${escQ(key)}" aria-label="Variable (missing data)">$ ?</span>`;
  // Random pick declaration: shows the FROZEN rolled value (never re-expanded at
  // render — the engine runs only at declaration/re-roll). Generative-pill
  // interaction: body-click re-rolls, pencil edits (like dice/grammar).
  if (v.kind === 'pick') {
    const shadowed = _varShadowedKeys.has(key);
    const rolled = String(v.rolled ?? '');
    const vs = v.versus;   // #1243: a contest pick carries its two-sided display record
    const anon = !v.name;  // #1243: a BARE `{A vs B}` contest has no name (feeds no math); drop the `$name =` prefix
    const signed = (n) => (n >= 0 ? '+' : '') + n;
    let cls = 'var-pill var-pick';
    if (vs) cls += ' var-versus';
    if (vs && vs.mismatch) cls += ' var-versus-mismatch';
    if (anon) cls += ' var-anon';
    if (shadowed) cls += ' var-shadowed';
    // #1243: state the WINNER and label the gap, so the pill never reads like a bare dice modifier.
    // The signed margin still lives in the title/aria (and, for a NAMED contest, feeds math).
    // A roll against ONE fixed target (a DC / a variable) reads from the ROLL's point of view — "beat by"
    // / "short by" — since a static target does not "win". Two rolls (or two fixed values) read "won by".
    // One source for the verdict, shared with the export (#1571). versusVerdict reads the totals,
    // which never flip; the MARGIN points the roll's way on a left-fixed contest and would
    // emphasise the losing side.
    const verdict = versusVerdict(vs) || {};
    const who = verdict.who, marginLabel = verdict.marginLabel;
    const leftWin = !!verdict.leftWin, rightWin = !!verdict.rightWin;
    const marginWord = verdict.pov ? "the roll's margin" : 'margin';   // G7: the words read from your side, the number stays the roll's
    // A pick FREEZES one draw, so `{w := {weapon}}` written above the weapon rule freezes the
    // marker with it and every later `{w}` reads it. Same note as the grammar pill, same words as
    // plain text, and the pill wears .var-stale so the tip is not the only signal.
    const pickNote = vs ? '' : unresolvedNote(rolled, collectRules(), collectVars(), 're-roll');
    if (pickNote) cls += ' var-stale';
    const title = shadowed ? 'Shadowed by a later declaration of this name'
      : pickNote ? pickNote
      : vs ? `Contest: ${who}${anon ? '' : ` (${marginWord} ${signed(vs.margin)}, which feeds math)`}. Click to re-roll${anon ? '' : ' · pencil to edit'}`
      : 'Click to re-roll · pencil to edit';
    const faces = vs ? null : capturedRollFaces(v);   // #1779: the dice face() reads, in the tooltip and the name
    const recipe = shadowed || pickNote ? title : vs ? title.split('. ')[0] : faces ? `${v.name}: ${faces.join(', ')} = ${rolled}` : '';
    // The value cell: a plain frozen pick shows its value; a contest shows both totals with the winner
    // emphasized and the gap spelled out ("won by 2" / "tie" / "mixed").
    const valHtml = vs
      ? `<span class="vs-side${leftWin ? ' vs-win' : ''}">${escHtml(String(vs.leftTotal))}</span>`
        + `<span class="vs-op"> vs </span>`
        + `<span class="vs-side${rightWin ? ' vs-win' : ''}">${escHtml(String(vs.rightTotal))}</span>`
        + `<span class="vs-sep"> · </span>`
        + `<span class="vs-margin${vs.mismatch ? ' vs-mixed' : ''}">${escHtml(marginLabel)}</span>`
      : escHtml(rolled);
    const aria = vs
      ? `Contest${anon ? '' : ' ' + v.name}: ${vs.leftTotal} versus ${vs.rightTotal}, ${who}${anon ? '' : `, ${marginWord} ${signed(vs.margin)}`}. Click to re-roll`
      : `Random variable ${v.name} = ${rolled}${faces ? `, dice ${faces.join(', ')}` : ''}. ${pickNote || 'Click to re-roll'}`;
    // escQ the title: braceAttemptReason QUOTES the name it reports ("No rule or variable named
    // \"adjective\"…"), which ends the attribute early if it goes in raw (as on the grammar pill,
    // #1361). The aria is
    // escaped once at the sink too: the contest totals come straight from the file's _vars record.
    return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(title)}"${recipe ? ` data-recipe="${escQ(recipe)}"` : ''}`
      + ` aria-label="${escQ(aria)}">`
      + (anon ? '' : `<span class="var-ico"><i class="fa-solid fa-dollar-sign"></i></span>`
        + `<span class="var-name">${escHtml(v.name)}</span>`
        + `<span class="var-eq">=</span>`)
      + `<span class="var-val">${valHtml}</span>`
      + `<span class="var-edit" role="button" tabindex="-1" aria-label="${anon ? 'Edit contest' : 'Edit random variable'}" title="${anon ? 'Edit contest' : 'Edit random variable'}"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  // #952: a DISTRIBUTION declaration renders as an estimate pill, because it is one — the same
  // mean, (p5 – p95) and sparkline a {5 to 10} shows (P1: one display for one thing). Body-click
  // re-seeds; every reference of this name below follows, because they all derive from this seed.
  if (v.kind === 'dist') {
    const shadowed = _varShadowedKeys.has(key);
    const vars = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;
    const samples = varDistDraw(v, EST_N, vars);
    const head = distSummary(samples || []);
    let cls = 'var-pill var-dist';
    if (shadowed) cls += ' var-shadowed';
    if (!head) {
      return `<span class="var-pill var-dist var-cycle" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Invalid uncertain value. Click to edit" data-recipe="Invalid uncertain value"`
        + ` aria-label="Uncertain variable ${escQ(v.name)} shows #ERR. Click to edit">`
        + `<span class="var-ico" aria-hidden="true"><i class="fa-solid fa-dollar-sign"></i></span>`
        + `<span class="var-name">${escHtml(v.name)}</span>`
        + `<span class="var-eq">=</span>`
        + `<span class="var-val">#ERR</span>`
        + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit uncertain variable" title="Edit uncertain variable"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
        + `</span>`;
    }
    const headline = distHeadline(head, fmt);
    const title = shadowed ? 'Shadowed by a later declaration of this name' : 'Uncertain value. Click to re-sample · pencil to edit';
    return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${title}" data-recipe="${escQ(shadowed ? title : `${v.name} ≈ ${v.expr}`)}"`
      + ` aria-label="Uncertain variable ${escQ(v.name)}: mean ${escQ(headline)}${shadowed ? ' (shadowed by a later declaration)' : ''}. Click to re-sample">`
      + `<span class="var-ico" aria-hidden="true"><i class="fa-solid fa-dollar-sign"></i></span>`
      + `<span class="var-name">${escHtml(v.name)}</span>`
      + `<span class="var-eq">≈</span>`
      + `<span class="var-val">${escHtml(headline)}</span>`
      + `<span class="est-spark" aria-hidden="true">${distCurveSvg(samples)}</span>`
      + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit uncertain variable" title="Edit uncertain variable"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  // Display-only mode: empty expr — read value from the positional map (vars visible AT this
  // node), so {name} reads the nearest declaration above it (Stage B), not the global last-win.
  if (!v.expr) {
    const vmap = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;
    // #952: a reference to a distribution reads the SAME array its declaration does — the
    // correlation the whole feature exists for, visible as an identical readout.
    const dRec = varDistRec(vmap, v.name);
    if (dRec) {
      const samples = varDistDraw(dRec, EST_N, vmap);
      const sm = distSummary(samples || []);
      const display = sm ? `${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : '#ERR';
      return `<span class="var-pill var-ref var-dist" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escAttr(`$${v.name} ≈ ${display}. Click to edit`)}"`
        + ` aria-label="Uncertain variable ${escQ(v.name)}: mean ${escQ(display)}. Click to edit">`
        + `<span class="var-ico" aria-hidden="true"><i class="fa-solid fa-dollar-sign"></i></span>`
        + `<span class="var-name">${escHtml(v.name)}</span>`
        + `<span class="var-eq">≈</span>`
        + `<span class="var-val">${escHtml(display)}</span>`
        + `<span class="est-spark" aria-hidden="true">${distCurveSvg(samples || [])}</span>`
        + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit variable reference" title="Edit variable reference"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
        + `</span>`;
    }
    const val = vmap[(v.name || '').toLowerCase()];   // #767: positional
    const display = val !== undefined ? formatVarValue(val) : '—';
    const cls = `var-pill var-ref${val === undefined ? ' var-undef' : ''}`;
    const title = val === undefined ? 'Variable not found. Click to edit' : escAttr(`$${v.name} = ${display}. Click to edit`);
    const refLabel = val === undefined ? `Variable ${escQ(v.name)} not found. Click to edit`
      : `Variable ${escQ(v.name)} = ${escQ(display)}. Click to edit`;
    return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${title}" aria-label="${refLabel}">`
      + `<span class="var-ico"><i class="fa-solid fa-dollar-sign"></i></span>`
      + `<span class="var-name">${escHtml(v.name)}</span>`
      + `<span class="var-val">${escHtml(display)}</span>`
      + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit variable reference" title="Edit variable reference"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
      + `</span>`;
  }
  const cyclic   = declInCycle(v.name, v.expr, _varCycles);   // #1870
  const shadowed = _varShadowedKeys.has(key);
  const declVars = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;   // #767: positional
  // #1657: a declaration reads its point's own + ancestor props, as a {= } pill beside it does
  const fresh    = cyclic ? null : evalMath(v.expr, cookieNode ? resolveNodeScope(cookieNode, ancestorsOf(cookieNode), declVars) : declVars);
  const display  = fresh !== null ? formatVarValue(fresh) : (cyclic ? '↻' : '?');
  let cls = 'var-pill';
  if (cyclic)   cls += ' var-cycle';
  if (shadowed) cls += ' var-shadowed';
  const title = cyclic   ? 'Circular reference. Click to edit'
    : shadowed ? 'Shadowed by a later declaration of this name'
    : 'Click to edit';
  const recipe = cyclic ? 'Circular reference' : shadowed ? title : isNaN(v.expr) ? `${v.name} = ${v.expr}` : '';   // a plain number is its own recipe
  const declLabel = cyclic ? `Variable ${escQ(v.name)}: circular reference. Click to edit`
    : `Variable ${escQ(v.name)} = ${escQ(display)}${shadowed ? ' (shadowed by a later declaration)' : ''}. Click to edit`;
  return `<span class="${cls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${title}"${recipe ? ` data-recipe="${escQ(recipe)}"` : ''} aria-label="${declLabel}">`
    + `<span class="var-ico"><i class="fa-solid fa-dollar-sign"></i></span>`
    + `<span class="var-name">${escHtml(v.name)}</span>`
    + `<span class="var-eq">=</span>`
    + `<span class="var-val">${escHtml(display)}</span>`
    + `<span class="var-edit" role="button" tabindex="-1" aria-label="Edit variable" title="Edit variable"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

function pruneVars(node) {
  if (!node.vars?.length) return;
  node.vars = node.vars.filter(v => node.text.includes(`[[var:${v.key}]]`));
}
