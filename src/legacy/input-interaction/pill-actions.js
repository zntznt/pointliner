
// Build the inline-artifact (pill) action rows for a point's Shift+F10 menu (C4) — the
// keyboard front door to the pill wall. For each artifact record in the node's sidecars,
// emit a primary-action row (re-roll/advance/re-sample, or edit for non-generators) and,
// UXP-137: freeze ONE pill to its current shown value as plain text — a committed journal record
// that can't re-roll on a stray click. Replaces just this `[[type:key]]` occurrence in node.text
// with frozenTokenText() (the same value flattenArtifacts writes, so the two stay in lockstep),
// then pruneArtifacts drops the now-orphaned sidecar. Undoable + announced (P4). Display-mode only
// (the pill actions open from display mode), so it operates on node.text directly, not the unfold
// buffer. A no-op if the token is missing.
function freezePillToText(node, type, key) {
  if (!node) return;
  const token = `[[${type}:${key}]]`;
  if (!node.text.includes(token)) return;
  // #1116: the freeze must write exactly what the pill shows, in two respects:
  //
  // 1. varMapAt(node), not collectVars(). The pills RENDER from the positional map (#767,
  //    renderPosVarMaps), so collectVars() would resolve a name declared twice one way on screen
  //    and another way in the freeze (the one-value-two-displays class, #1115).
  // 2. The prose flag, so the freeze and the prose export agree: on a `para` point both write `3`,
  //    not `2d6 = 3` (a pick in a sentence is asking for words, not a recipe).
  const frozen = frozenTokenText(type, key, node, varMapAt(node), root, node.type === 'para');
  // #1146: read the name BEFORE the prune drops the record. Only a var DECLARATION (a non-empty
  // expr) can orphan anything; a reference, a dice pill or a grammar pill has no dependents.
  const declName = type === 'var' ? (node.vars?.find(v => v.key === key && v.expr)?.name || '') : '';
  pushUndo();
  node.text = node.text.replace(token, frozen);   // just this occurrence (a pill is a unique key)
  pruneArtifacts(node);                            // the record's token is gone → the prune drops it
  markDirty();
  // counted AFTER the prune, so it reflects the document the user now has, and so a second
  // declaration of the same name elsewhere correctly reports nothing broken.
  const orphaned = declName ? orphanedVarRefCount(root, declName) : 0;
  if (orphaned) render();                          // the orphans are elsewhere in the tree, not in this row
  else rerenderNode(node.id);
  const note = freezeOrphanNote(declName, orphaned);
  announce(`Frozen to text: ${frozen}.${note}`);
  flashHint('Pill frozen to text.' + note);
}

// where the pill has a separate editor, an edit row. A short suffix (expr/name/result)
// disambiguates when a point has several pills. Skips records whose token is gone (a
// dead sidecar pruned on exitEdit). Returns [] when the node has no live pills.
function collectPillActions(node, scopeText = null) {
  if (!node) return [];
  const rows = [];
  // scopeText narrows the haystack to ONE base cell's raw string (the cell context
  // menu), so only that cell's pills surface; default = the whole point.
  const hay = scopeText != null ? scopeText : node.text;
  const has = (type, key) => hay.includes(`[[${type}:${key}]]`);
  const tag = s => { s = String(s ?? '').trim(); return s ? ` (${s.length > 24 ? s.slice(0, 23) + '…' : s})` : ''; };
  const PEN = { fa:'fa-solid fa-pen', fb:'✎' };
  const FRZ = { fa:'fa-solid fa-snowflake', fb:'❄' };   // UXP-137: freeze-to-text (degrades to ❄)
  const DIST = { fa:'fa-solid fa-wave-square', fb:'📊' };   // "Show distribution" (reuses the estimate glyph)
  const freeze = (type, key) => ({ icon:FRZ, label:'Freeze to text', fn:() => freezePillToText(node, type, key) });
  // G4: with two or more random pills, one row rolls them all (a single pill already has its own row).
  if (scopeText == null && pointRerollPlan(node).length > 1) rows.push({ icon:{ fa:'fa-solid fa-dice-d20', fb:'🎲' }, label:'Re-roll this point', fn:() => rerollPoint(node) });
  for (const d of node.dice || []) if (has('dice', d.key)) {
    rows.push({ icon:{ fa:'fa-solid fa-dice-d20', fb:'🎲' }, label:'Re-roll dice' + tag(d.expr), fn:() => rerollDice(node, d.key) });
    rows.push({ icon:DIST, label:'Show distribution' + tag(d.expr), fn:() => openDistributionPanel(node, 'dice', d.key) });
    rows.push({ icon:PEN, label:'Edit dice' + tag(d.expr), fn:() => editDice(node, d.key) });
    rows.push(freeze('dice', d.key));
  }
  for (const g of node.grammar || []) if (has('grammar', g.key)) {
    const verb = g.mode ? (g.mode === 'shuffle' ? 'Draw next' : 'Advance deck') : 'Re-generate';
    // Match the pill's icon: a deck/sequence record renders as fa-clone (its @-door and pill
    // both use it), a plain grammar as fa-shuffle. The keyboard pill-action row must agree.
    const genIcon = g.mode ? { fa:'fa-solid fa-clone', fb:'🃏' } : { fa:'fa-solid fa-shuffle', fb:'❖' };
    rows.push({ icon:genIcon, label:verb + tag(g.mode ? g.mode : (g.origin || g.result)), fn:() => rerollGrammar(node, g.key) });
    rows.push({ icon:DIST, label:'Show distribution' + tag(g.mode ? g.mode : (g.origin || g.result)), fn:() => openDistributionPanel(node, g.mode ? 'deck' : 'grammar', g.key) });
    rows.push({ icon:PEN, label:(g.mode ? 'Edit deck' : oracleEditBody(g) != null ? 'Edit oracle' : 'Edit grammar') + tag(g.mode ? g.mode : g.origin), fn:() => editGrammar(node, g.key) });
    rows.push(freeze('grammar', g.key));
  }
  for (const m of node.math || []) if (has('math', m.key)) {
    // #1284: a child-rollup pill (sum/avg/count/min/max of a property) can explain itself — the rows it
    // added and the ones it silently left out. Only offered when auditAgg has a breakdown to show.
    if (auditAgg(node, m.expr)) rows.push({ icon:{ fa:'fa-solid fa-magnifying-glass', fb:'🔎' }, label:'Explain this number' + tag(m.expr), fn:() => openPillAudit(node, m.key) });
    rows.push({ icon:PEN, label:'Edit expression' + tag(m.expr), fn:() => editMath(node, m.key) });
    rows.push(freeze('math', m.key));
  }
  for (const e of node.est || []) if (has('est', e.key)) {
    rows.push({ icon:{ fa:'fa-solid fa-wave-square', fb:'≈' }, label:'Re-sample estimate' + tag(e.expr), fn:() => rerollEst(node, e.key) });
    rows.push({ icon:PEN, label:'Edit estimate' + tag(e.expr), fn:() => editEst(node, e.key) });
    rows.push(freeze('est', e.key));
  }
  for (const mk of node.markov || []) if (has('markov', mk.key)) {
    rows.push({ icon:{ fa:'fa-solid fa-route', fb:'⤳' }, label:'Re-walk chain' + tag(mk.name), fn:() => rerollMarkov(node, mk.key) });
    rows.push({ icon:PEN, label:'Edit chain' + tag(mk.name), fn:() => editMarkov(node, mk.key) });
    rows.push(freeze('markov', mk.key));
  }
  // Every pill's pencil is tabindex="-1", so each Edit row below IS its keyboard door (UXP-13/14).
  for (const v of node.vars || []) if (has('var', v.key)) {
    const VAR = { fa:'fa-solid fa-dollar-sign', fb:'$' };
    if (v.kind === 'pick') rows.push({ icon:VAR, label:'Re-roll pick' + tag(v.name), fn:() => rerollPickVar(node, v.key) });
    if (v.kind === 'dist') rows.push({ icon:VAR, label:'Re-sample value' + tag(v.name), fn:() => rerollDistVar(node, v.key) });
    rows.push({ icon:PEN, label:varEditLabel(v.kind) + tag(v.name), fn:() => editVar(node, v.key) });
    rows.push(freeze('var', v.key));
  }
  for (const sq of node.seq || []) if (has('seq', sq.key)) {
    rows.push({ icon:PEN, label:'Edit sequence' + tag(sq.name), fn:() => editSeq(node, sq.key) });
    rows.push(freeze('seq', sq.key));
  }
  for (const q of node.query || []) if (has('query', q.key)) {
    rows.push({ icon:PEN, label:'Edit query' + tag(q.expr), fn:() => editQuery(node, q.key) });
    rows.push(freeze('query', q.key));
  }
  // Manual clocks and spoilers are plain-text tokens (no sidecar), so surface them by their
  // ORDINAL in node.text — the same position-based targeting advanceClockAt uses. This is the
  // keyboard door for pills that carry tabindex="-1" (never in the Tab order): a sighted
  // keyboard-only user reaches them here, in the Shift+F10 hub, not by tabbing.
  if (scopeText != null) return rows;   // clocks/spoilers target node-text ordinals, not one cell
  manualClocksOf(node.text).forEach((c, i) => {
    const suffix = tag(`${c.done}/${c.total}`);
    rows.push({ icon:{ fa:'fa-solid fa-clock', fb:'◔' }, label:'Advance clock' + suffix, fn:() => advanceClockOrdinal(node, i, 1) });
    rows.push({ icon:{ fa:'fa-solid fa-clock', fb:'◔' }, label:'Step clock back' + suffix, fn:() => advanceClockOrdinal(node, i, -1) });
  });
  if (SPOILER_RE.test(node.text)) rows.push({ icon:{ fa:'fa-solid fa-eye-slash', fb:'🙈' }, label:'Reveal or hide spoiler', fn:() => toggleSpoilersOf(node.id) });
  return rows;
}
// The {done,total} of every MANUAL clock in text, in document order (computed [o /M] skipped
// so the index matches the .clock:not(.clock-computed) DOM order). Pure.
function manualClocksOf(text) {
  const out = [];
  String(text || '').replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (pc && !pc.computed) out.push({ done: pc.done, total: pc.total });
    return m;
  });
  return out;
}
