
// Re-roll a pill while its point is in EDIT mode (#450): capture the caret, run the reroll,
// refresh the var maps the pills read, repaint the edit HTML, and restore the caret. The five
// edit-mode reroll sites (the four REROLL_PILLS branches + the var pill) share it.
function rerollInEdit(content, node, doReroll) {
  const off = getCaretOffset(content);
  doReroll();
  content.innerHTML = withRenderContext(node, { docVars: collectVars(), vars: varMapAt(node), posVars: renderPosVarMaps(node) },
    () => editModeHTML(node));
  try { setCaretByOffset(content, off); } catch (_) {}
}

// #1116: which artifact type a rendered pill element is, so a DOM element can name the token it
// draws. Pure + Node-testable; the DOM half below just reads classList and dataset.key.
const PILL_CLASS_TYPE = [
  ['dice-roll', 'dice'], ['est-pill', 'est'], ['mk-roll', 'markov'], ['gr-roll', 'grammar'],
  ['math-roll', 'math'], ['var-pill', 'var'], ['seq-pill', 'seq'], ['query-pill', 'query'],
];
function pillTokenFor(classes, key) {
  if (!key || !classes) return null;
  const list = Array.isArray(classes) ? classes : String(classes).split(/\s+/);
  for (const [cls, type] of PILL_CLASS_TYPE) if (list.includes(cls)) return `[[${type}:${key}]]`;
  return null;
}

// #1116: the second half of the pill's tooltip in Guided. AP punctuation, no em dash.
const PILL_MENU_TIP = '. Right-click for more, including Freeze to text';

// #1373: join a pill's own tooltip to the menu tip WITHOUT doubling the sentence break. The tip opens
// with its own '. ', and several base titles already end in a period ("…or number format.", and the
// empty-rollup tip's "…))."), so a bare concatenation would print "format.. Right-click" on screen. Pure;
// idempotent, so re-applying the policy to an element that already carries the tip is a no-op.
function pillTitleWithMenu(title) {
  const t = String(title == null ? '' : title);
  if (!t || t.includes(PILL_MENU_TIP)) return t;
  return t.replace(/\s*\.\s*$/, '') + PILL_MENU_TIP;
}

// The pill-tooltip policy for a DOM subtree. Standard and Lean strip the "Click to re-roll/edit"
// teaching (ux.md's dial: Pill tooltips → minimal); Guided keeps it and adds the #1116 pointer to the
// pill's other door. Scoped to the PILL classes only — a link's title (a cross-doc target name, an
// external URL) is FUNCTIONAL, not a helper, so it is left alone. Each pill keeps its aria-label twin,
// so nothing accessible is lost, only the redundant native hover tooltip.
//
// `scope` lets every incremental repaint apply the policy: the title lives in each renderer's HTML
// string, so a post-render sweep over vlist would miss repaints and the same pill would behave
// differently depending on whether you had edited nearby (a P1 break).
const PILL_TITLE_SEL = '.node-content .dice-roll[title], .node-content .mk-roll[title], .node-content .gr-roll[title], .node-content .math-roll[title], .node-content .seq-pill[title], .node-content .est-pill[title], .node-content .var-pill[title], .node-content [class$="-edit"][title]';
function applyPillTitlePolicy(scope) {
  if (!scope) return;
  const isContent = !!(scope.matches && scope.matches('.node-content'));
  // #1822: every in-place repaint of a point runs this, so its tree row's name follows the new text
  // (a re-roll, an edit committed) instead of keeping the words the row was built with.
  if (isContent) scope.closest('[role="treeitem"]')?.setAttribute('aria-label', rowSpokenName(nodeById(scope.dataset.id)));
  // a repaint hands us the .node-content itself, which the selector expects as an ANCESTOR
  const roots = isContent ? [scope.parentElement || scope] : [scope];
  for (const r of roots) {
    if (!r || !r.querySelectorAll) continue;
    for (const el of r.querySelectorAll(PILL_TITLE_SEL)) {
      const recipe = el.dataset.recipe || '';   // not teaching: with the formula off the pill, this is where it reads
      if (isStandardOrLean()) { if (recipe) el.title = recipe; else el.removeAttribute('title'); continue; }
      // the `-edit` pencils are their own door already, so they never gain the pointer
      if (/-edit$/.test(el.className)) continue;
      const t = pillTitleWithMenu(el.title);
      el.title = recipe && !t.startsWith(recipe) ? `${recipe}\n${t}` : t;
    }
  }
}

// The generative re-rollable pills, data-driving the four identical mousedown branches (#450).
// sel = pill hit-target, bad = its error class (a bad pill is inert), editSel = the pencil,
// edit/reroll = the pill's two actions. Order is dice → est → markov → grammar (unchanged).
const REROLL_PILLS = [
  { sel: '.dice-roll', bad: 'dice-bad', editSel: '.dice-edit', edit: (n, k) => editDice(n, k),    reroll: (n, k) => rerollDice(n, k) },
  { sel: '.est-pill',  bad: 'est-bad',  editSel: '.est-edit',  edit: (n, k) => editEst(n, k),     reroll: (n, k) => rerollEst(n, k) },
  { sel: '.mk-roll',   bad: 'mk-bad',   editSel: '.mk-edit',   edit: (n, k) => editMarkov(n, k),  reroll: (n, k) => rerollMarkov(n, k) },
  { sel: '.gr-roll',   bad: 'gr-bad',   editSel: '.gr-edit',   edit: (n, k) => editGrammar(n, k), reroll: (n, k) => rerollGrammar(n, k) },
];

// G4: the random pills of ONE point, in reading order, for "Re-roll this point". A pill counts when
// its token is live in the text and it draws something new each time: a math pill only with dice,
// a variable only as a pick or a distribution, a deck only when shuffled (cycle, once and stopping
// step in a fixed order). Reading order matters: `{a := 1d6}` re-rolls before the `{= a + 1}` after
// it. Pure; a missing node or empty text gives [].
function pointRerollPlan(node) {
  const text = String(node?.text ?? ''), out = [], seen = new Set();
  const add = (type, list, random) => {
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || r.key == null || !random(r)) continue;
      const tok = `[[${type}:${r.key}]]`, at = text.indexOf(tok);
      if (at < 0 || seen.has(tok)) continue;
      seen.add(tok); out.push({ type, key: r.key, at });
    }
  };
  add('var', node?.vars, v => v.kind === 'pick' || v.kind === 'dist');
  add('dice', node?.dice, () => true);
  add('est', node?.est, () => true);
  add('markov', node?.markov, () => true);
  add('grammar', node?.grammar, g => !g.mode || g.mode === 'shuffle');
  add('math', node?.math, m => !!m.gen);
  return out.sort((a, b) => a.at - b.at).map(({ type, key }) => ({ type, key }));
}

// G4: re-roll every random pill in a point as ONE undo step and ONE roll-log group. Each pill goes
// through its own reroll function (no shared reroll(), #513); the batch only holds the undo stack to
// the single step it pushes first and files the log lines under one heading. A point being edited
// is left first, as /note does: its text is the unfolded {…} buffer until exitEdit refolds it, so a
// pill typed a moment ago is a pill (and rolls) only after that. The caret then returns to the point.
const REROLL_BY_TYPE = {
  dice: rerollDice, est: rerollEst, markov: rerollMarkov, grammar: rerollGrammar, math: rerollMath,
  var: (n, k, o) => (n.vars.find(v => v.key === k)?.kind === 'pick' ? rerollPickVar : rerollDistVar)(n, k, o),
};
function rerollPoint(node) {
  const ed = document.querySelector(`.node-content[data-id="${CSS.escape(node.id)}"][data-editing]`);
  if (ed) ed.blur();
  const plan = pointRerollPlan(node);
  if (!plan.length) { flashHint('No random pills in this point to re-roll.'); if (ed) focusNode(node.id); return; }
  pushUndo();
  _undoHeld = true; _rollLogGroup = { label: crumbLabel(node), pt: null };
  try { for (const p of plan) REROLL_BY_TYPE[p.type](node, p.key, { repaintAll: false }); }
  finally { _undoHeld = false; _rollLogGroup = null; }
  _rollLogged = false; render();
  if (ed) focusNode(node.id);
  const msg = plan.length === 1 ? 'Re-rolled 1 pill in this point.' : `Re-rolled ${plan.length} pills in this point.`;
  announce(msg); flashHint(msg);
}
