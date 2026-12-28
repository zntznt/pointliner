
// Re-roll a dice token in place (click handler), keeping its formula.
// B1 (bases round 1): a projecting variable base's TEXT edit also changes variable values,
// so referencing points elsewhere must repaint — but the cell focusout handler must never
// render() synchronously (it would steal focus from the next-clicked cell). Also the
// deferred-repaint path for a query base's write-through commits (Phase C). Defer one tick:
// if focus is still inside the base (cell-to-cell nav) skip — the NEXT focusout re-schedules;
// if another editor went live, hand off to its exitEdit via the pending flag; else render now.
let _pendingVarBaseRender = false;
function scheduleVarBaseRender(host) {
  setTimeout(() => {
    if (host && host.contains(document.activeElement)) return;
    if (activeContentId != null) { _pendingVarBaseRender = true; return; }
    render();
  }, 0);
}

// Repaint after a roll/edit changed a pill's frozen value. A PROJECTING variable base's
// cell pill IS a variable value ({Orc.HP}), so every referencing point must repaint —
// full render(), the rerollPickVar idiom; any other node keeps the cheap single-node
// repaint. Returns the node's content element (for the celebratory flash class).
function repaintAfterRoll(node) {
  // A logged roll appended an entry on the log-home subtree; a varbase re-roll
  // changes document-wide projections — both need a full render, not a single-node repaint.
  const logged = _rollLogged; _rollLogged = false;
  if (logged || isVarBase(node)) {
    render();
    return document.querySelector(`.node-content[data-id="${CSS.escape(node.id)}"]`);
  }
  return repaintNodeContent(node);
}

function rerollDice(node, key) {
  const d = node?.dice?.find(x => x.key === key);
  if (!d) return;
  const terms = parseDice(d.expr, collectVars());
  if (!terms) return;
  if (activeContentId == null) pushUndo();   // display-mode re-roll is undoable (E2); in edit
                                             // mode the text-edit undo machinery owns the stack
  const { total, parts } = rollParsed(terms);
  d.total = total; d.parts = parts;
  markDirty();
  announce(`${d.expr} re-rolled: ${diceTotalStr(d)}`);
  logRoll(node, d.expr, diceTotalStr(d));   // #918
  const el = repaintAfterRoll(node);
  el?.querySelector(`.dice-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('dice-rolled');
}

// Open the editor for an existing dice token; on submit, replace its formula
// and re-roll (mirrors editMarkov / editGrammar).
function editDice(node, key) {
  const d = node?.dice?.find(x => x.key === key);
  if (!d) return;
  openDiceDialog({
    title: 'Edit dice',
    submitLabel: 'Save',
    expr: d.expr, existing: key, last: diceRecipe(d),
    onResult: roll => {
      Object.assign(d, { expr: roll.expr, total: roll.total, parts: roll.parts });
      markDirty();
      repaintAfterRoll(node);
    },
  });
}

// Drop every sidecar record whose inline token no longer appears in node.text — the
// exit-edit cleanup, reused by the caret-split (UXP-60) so each half sheds the other
// half's orphaned artifact records.
// The sidecar arrays prune walks. This is ARTIFACT_SIDECARS (the split/merge carry list, declared
// below) MINUS `footnotes`, which is deliberately absent: footnotes are a DOCUMENT store, so an
// orphan persists and is deleted only through the manager. A test pins that relationship, because
// two hand-maintained lists of the same family is how a sidecar gets left out of one of them.
const PRUNABLE_SIDECARS = ['dice', 'markov', 'math', 'est', 'vars', 'grammar', 'seq', 'query'];
// This is the one place that knows which pills are about to stop existing, and undo needs them, or it restores the
// token with nothing behind it (#1507): removedPills keeps them.
function pruneArtifacts(node) {
  const before = {};
  for (const k of PRUNABLE_SIDECARS) if (node[k]?.length) before[k] = node[k];
  pruneDice(node); pruneMarkov(node); pruneMath(node); pruneEst(node);
  pruneVars(node); pruneGrammar(node); pruneSeqs(node); pruneQueries(node);   // Phase A: footnotes are NOT pruned (doc store; orphans persist, deleted only via the manager)
  for (const k of Object.keys(before)) {
    // each prune* rebuilds its array with filter(), so `before[k]` still holds the originals. Reversed: of two with one key, the first shows
    const kept = new Set((node[k] || []).map(r => r.key));
    for (const r of [...before[k]].reverse()) if (!kept.has(r.key)) removedPills.set(node.id + ' ' + r.key, { k, r });
  }
}
// Every pill removed since the undo history began, as it last was. A step names pills only by key, and not every change
// to one is a step (a pencil edit, say), so its own copy can be missing or old. Kept by point too: in older documents a
// copied point shares its pills' keys.
const removedPills = new Map();
function lastRecordsFor(node) {
  const out = {};
  for (const [, key] of node.text.matchAll(/\[\[[a-z]+:([a-z0-9]+)\]\]/gi)) { const p = removedPills.get(node.id + ' ' + key); if (p) (out[p.k] ||= []).push(p.r); }
  return out;
}
// Put records back, skipping any key the point already carries. The caller prunes straight after, so
// only the ones the restored TEXT actually names survive -- which makes undo and redo the same code.
function restoreArtifacts(node, dropped) {
  for (const k of Object.keys(dropped || {})) {
    const have = new Set((node[k] || []).map(r => r.key));
    node[k] = [...(node[k] || []), ...dropped[k].filter(r => !have.has(r.key))];
  }
}
// Drop dice records whose [[dice:KEY]] token no longer appears in the text.
function pruneDice(node) {
  if (!node.dice?.length) return;
  node.dice = node.dice.filter(d => node.text.includes(`[[dice:${d.key}]]`));
}

// Re-walk a markov chain in place (click handler), keeping its definition.
function rerollMarkov(node, key) {
  const mk = node?.markov?.find(x => x.key === key);
  if (!mk) return;
  const parsed = parseMarkov(mk.def);
  if (!parsed) return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  mk.path = walkMarkov(parsed, mk.start, mk.steps);
  markDirty();
  announce(`${mk.name || 'Chain'} re-rolled: ${mk.path.join(' → ')}`);
  logRoll(node, mk.name || 'chain', mk.path.join(' → '));   // #918
  const el = repaintAfterRoll(node);   // full-render when the roll logged, so the log shows live
  el?.querySelector(`.mk-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('mk-rolled');
}

// Open the editor for an existing chain; on submit, replace its def + re-walk.
function editMarkov(node, key) {
  const mk = node?.markov?.find(x => x.key === key);
  if (!mk) return;
  openMarkovDialog({
    title: 'Edit Markov chain',
    submitLabel: 'Save',
    def: mk.def, start: mk.start, steps: mk.steps, name: mk.name || '', existing: key,
    onResult: roll => {
      Object.assign(mk, { def: roll.def, start: roll.start, steps: roll.steps, name: roll.name, path: roll.path });
      markDirty();
      repaintNodeContent(node);
    },
  });
}

// Drop markov records whose [[markov:KEY]] token no longer appears in the text.
function pruneMarkov(node) {
  if (!node.markov?.length) return;
  node.markov = node.markov.filter(m => node.text.includes(`[[markov:${m.key}]]`));
}

function rerenderNode(id) {
  const node = nodeById(id);
  render();
  if (node && node.type === 'divider') {
    if (document.activeElement?.blur) document.activeElement.blur();
    window.getSelection()?.removeAllRanges();
  } else if (node) focusNode(id);
}
