
// #520: the roll-template palette. A tap on a chip creates a new point, types the {…} template
// into it (execCommand, so it is a normal undoable edit that promotes on exit), then walks the
// caret back `caret` chars so it lands on the part worth editing. No new syntax: the chips are
// the grammar the app already has, so this only removes the soft-keyboard brace hunt.
const rollPalette = document.getElementById('roll-palette');
const qbRoll = document.getElementById('qb-roll');
function buildRollPalette() {
  rollPalette.innerHTML = '';
  for (const t of ROLL_TEMPLATES) {
    const chip = document.createElement('button');
    chip.className = 'rp-chip'; chip.type = 'button'; chip.setAttribute('role', 'menuitem');
    chip.dataset.ins = t.ins; chip.dataset.caret = String(t.caret);
    chip.setAttribute('aria-label', `Insert ${t.label} roll ${t.ins}`);
    const syn = document.createElement('span'); syn.className = 'rp-syn'; syn.textContent = t.ins;
    const lbl = document.createElement('span'); lbl.className = 'rp-lbl'; lbl.textContent = t.label;
    chip.append(syn, lbl); rollPalette.appendChild(chip);
  }
}
function openRollPalette() {
  buildRollPalette();
  rollPalette.hidden = false;
  qbRoll.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => rollPalette.querySelector('.rp-chip')?.focus());
}
function closeRollPalette() {
  rollPalette.hidden = true;
  qbRoll.setAttribute('aria-expanded', 'false');
}
function rollPaletteOpen() { return !rollPalette.hidden; }
function pickRollTemplate(ins, caret) {
  closeRollPalette();
  quickNewPoint(ins);
  if (caret > 0) requestAnimationFrame(() => requestAnimationFrame(() => {
    // quickNewPoint typed the template on the same double-rAF; walk the caret back into it.
    const sel = window.getSelection();
    for (let i = 0; i < caret; i++) sel.modify('move', 'backward', 'character');
  }));
}
// #1267: turn a PATTERN_RECIPES entry into model node(s). A line recipe is one point; a block recipe
// is a parent point over its nested example rows (props carried explicitly, so a sum/check reads them).
function recipeToNodes(recipe) {
  if (recipe.block) {
    const p = mkNode(recipe.block.parent);
    if (recipe.block.check) p.props = [...(p.props || []), { key: CHECK_KEY, val: recipe.block.check }];
    p.children = (recipe.block.rows || []).map(r => {
      const n = mkNode(r.text);
      if (r.props) n.props = r.props.map(x => ({ key: x.key, val: x.val }));
      return n;
    });
    return [p];
  }
  return [mkNode(recipe.line)];
}
// #1267: where a recipe's `sel` sits in its point's text, as [start, end), or null. The value to
// overtype always lives INSIDE the pill, so only an occurrence within a {…} run counts: "Party gold
// {= sum(gold)}" selects the `gold` in the sum, not the one in the label.
// Pure; null when there is no such occurrence (the caller then leaves the caret where it is).
function recipeSelRange(text, sel) {
  if (typeof text !== 'string' || typeof sel !== 'string' || !sel) return null;
  const inside = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') depth++;
    inside[i] = depth > 0 && text[i] !== '{' && text[i] !== '}';
    if (text[i] === '}' && depth > 0) depth--;
  }
  for (let at = text.indexOf(sel); at >= 0; at = text.indexOf(sel, at + 1)) {
    let ok = true;
    for (let k = at; k < at + sel.length; k++) if (!inside[k]) { ok = false; break; }
    if (ok) return [at, at + sel.length];
  }
  return null;
}
// #1267: drop a recipe as a working line/block. If the current point is empty it fills IN PLACE (no
// orphan blank line above); otherwise the recipe lands as the next sibling below. The subtree is
// promoted so its {…} render as live pills, then the caret selects the first value to overtype. One
// pushUndo, so a single Undo removes the whole drop.
// #1594: leave text-edit FIRST, the discipline stampTemplate, createBaseAt and qbaseCreateAt keep.
// closeBuilder hands focus back to the point the browser was opened from, which re-enters edit with
// the point's pre-recipe buffer. render() below commits a live edit before it redraws, so on an
// in-place fill exitEdit would read that empty buffer back over the recipe. Committing here, before the
// point is judged or written, means the commit sees only what the reader typed.
function insertRecipe(recipe, curId) {
  commitActiveEdit();
  const cur = (curId && nodeById(curId)) || (zoomRoot.id && nodeById(zoomRoot.id)) || null;
  const nodes = recipeToNodes(recipe);
  pushUndo();
  let focusId;
  const curEmpty = cur && cur !== root && isEmptyPoint(cur, { ignoreStamps: true });   // #1580: the shared predicate, so a note-only point is not overwritten; #1596: a fill looks past the stamps
  if (cur && curEmpty) {
    const src = nodes[0];
    cur.text = src.text; cur.props = src.props || []; cur.children = src.children || [];
    promoteLoadedShorthand(cur);
    focusId = cur.id;
  } else if (cur) {
    const parent = parentOf(cur.id) || root;
    const idx = parent.children.findIndex(c => c.id === cur.id);
    parent.children.splice(idx < 0 ? parent.children.length : idx + 1, 0, ...nodes);
    nodes.forEach(promoteLoadedShorthand);
    focusId = nodes[0].id;
  } else {
    root.children.push(...nodes);
    nodes.forEach(promoteLoadedShorthand);
    focusId = nodes[0].id;
  }
  // #1614: a recipe changes what the point says, as a pill inserted through the same browser does
  // (applyInlineReplace, #1596), and no commit ever sees it: focusNode below starts the edit from it.
  stampNewPoints(cur && curEmpty ? [cur] : nodes);
  buildIndex(root);   // register the spliced/filled node(s) in nodeMap/parentMap, or they render but never respond to edit/click
  markDirty();
  render();
  focusNode(focusId);
  // Only on the point focusNode put into edit mode: display mode shows each pill's RESULT, so a match
  // there is a coincidence ("Party gold sum(gold)=16") and there is nothing editable to select.
  // selectLogicalRange counts characters exactly as editableText does (pill = token, <br> = 1).
  if (recipe.sel) requestAnimationFrame(() => {
    try {
      const el = document.querySelector(`.node-content[data-id="${focusId}"][data-editing]`);
      if (!el) return;
      const r = recipeSelRange(editableText(el), recipe.sel);
      if (r) selectLogicalRange(el, r[0], r[1]);
    } catch (_) {}
  });
}
qbRoll.addEventListener('click', e => {
  e.stopPropagation();
  rollPaletteOpen() ? closeRollPalette() : openRollPalette();
});
rollPalette.addEventListener('click', e => {
  const chip = e.target.closest('.rp-chip');
  if (!chip) return;
  pickRollTemplate(chip.dataset.ins, Number(chip.dataset.caret) || 0);
});
rollPalette.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeRollPalette(); qbRoll.focus(); return; }
  const chips = [...rollPalette.querySelectorAll('.rp-chip')];
  const i = chips.indexOf(document.activeElement);
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); chips[(i + 1) % chips.length]?.focus(); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); chips[(i - 1 + chips.length) % chips.length]?.focus(); }
});
// tap-away / Escape-anywhere closes the palette (it is a transient popup, like the bullet menu)
document.addEventListener('click', e => {
  if (rollPaletteOpen() && !rollPalette.contains(e.target) && e.target !== qbRoll) closeRollPalette();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && rollPaletteOpen()) closeRollPalette(); });

updateQuickBar();
