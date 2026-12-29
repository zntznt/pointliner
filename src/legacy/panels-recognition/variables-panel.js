
// ─── variables overview panel ─────────────────────────────────────────────────
// Read-only list of every declared variable + its resolved value (UXP-9 / P2-4).
// Toggled with Ctrl/Cmd+Shift+V; re-renders on markDirty while open so it stays
// live. Mirrors the fn/bl slide-up panel pattern (z-index above both).

const varPanelEl = document.getElementById('var-panel');
function isVarPanelOpen() { return varPanelEl.classList.contains('on'); }
function openVarPanel() {
  updateVarPanelContent(); varPanelEl.classList.add('on'); syncVarPanelBottom(); syncBodyPadBottom();
  // #1473: it is asked for, but focus lands on <body>, so nothing announces it either. The other
  // five docked panels take focus and therefore must NOT speak here.
  announcePanelOpen(varPanelEl, document.querySelectorAll('#var-panel-list .vp-row').length);
}
function closeVarPanel() { varPanelEl.classList.remove('on'); syncVarPanelBottom(); forgetPanelSaid('var-panel'); syncBodyPadBottom(); }
function toggleVarPanel() { if (isVarPanelOpen()) closeVarPanel(); else openVarPanel(); }

// Variable-base panel groups: a base's ~rows×cols projections collapse under one header so
// hand-declared variables stay front and center. Session-only expand state (default collapsed).
const _vpExpandedGroups = new Set();
// #1353 Phase 3: the word for a variable's KIND in the Variables panel, or '' when it needs none.
// Without it, `a = 40` (a formula) and `b = 20` (a frozen 1d20) read identically, though
// one is stable and the other re-rolls on click: same presentation, different behaviour (P1). A
// distribution was already distinguished by its `≈` separator and headline (#952), and a formula is
// the unmarked default, so only the PICK needed a word. "Random" is the established user-facing term
// (the roll log is "Random results"), not a new piece of vocabulary. Pure; no DOM.
function varKindLabel(kind) {
  return kind === 'pick' ? 'random' : '';
}

function vpRow(nm, vars) {
  const row = document.createElement('div');
  row.className = 'vp-row';
  const nameEl = document.createElement('span'); nameEl.className = 'vp-name';
  // A dotted name (a variable-base projection) renders its prefix muted so the field
  // reads at a glance.
  const lastDot = nm.lastIndexOf('.');
  if (lastDot > 0) {
    const pre = document.createElement('span'); pre.className = 'vp-prefix'; pre.textContent = nm.slice(0, lastDot + 1);
    nameEl.appendChild(pre); nameEl.appendChild(document.createTextNode(nm.slice(lastDot + 1)));
  } else nameEl.textContent = nm;
  const eqEl   = document.createElement('span'); eqEl.className   = 'vp-eq';   eqEl.textContent = '=';
  row.appendChild(nameEl); row.appendChild(eqEl);
  if (_varCycles.has(nm)) {
    const cycleEl = document.createElement('span'); cycleEl.className = 'vp-cycle'; cycleEl.textContent = '↻ cycle';
    row.appendChild(cycleEl);
  } else {
    const val = vars[nm];
    // #952: a distribution is not in `vars` (it is not a number), so read the sibling lane
    // before falling back to '?' — a declared, working variable must never read as missing.
    const dist = val === undefined ? varDistHeadline(varDistRec(vars, nm), vars) : null;
    const valEl = document.createElement('span'); valEl.className = 'vp-val';
    // '≈', not '=': the row would otherwise read "cost = 145 (100 – 198)" and claim a certainty
    // the value does not have. Replacing the separator keeps it to one sign, not "= ≈".
    if (dist) { valEl.classList.add('vp-dist'); eqEl.textContent = '≈'; }
    valEl.textContent = dist ? dist
      : val === undefined ? '?'
      : typeof val === 'string' ? val   // random pick — frozen text, not a number
      : Number.isInteger(val) ? String(val) : String(+val.toPrecision(6));
    row.appendChild(valEl);
    // #1353 Phase 3: name the kind when the value alone cannot. Read from the ACTIVE expression, which
    // the panel already has — `vars[nm]` is a plain number for a formula and a frozen roll alike.
    const kindWord = dist ? '' : varKindLabel(varDeclKind(_varActiveExprs[nm] || '', vars));
    if (kindWord) {
      const k = document.createElement('span');
      k.className = 'vp-kind';
      k.textContent = kindWord;
      k.title = 'A random pick. Its value stays put until you re-roll the pill.';
      row.appendChild(k);
    }
  }
  return row;
}
function updateVarPanelContent() {
  const list = document.getElementById('var-panel-list');
  if (!list) return;
  const vars = collectVars();          // also refreshes _varActiveExprs/_varCycles
  const names = Object.keys(_varActiveExprs).sort();
  // Partition by OWNING variable base: each projecting base's name set becomes one
  // collapsible group; everything else (hand-declared vars) stays the flat list.
  const groups = [];   // [{ key, label, names: Set }]
  (function walk(n) {
    if (!n) return;
    if (n.type === 'base' && n.varbase && !n.qbase) {
      const defs = varBaseDefsMemo(n);
      if (defs.length) groups.push({ key: n.id, label: n.varbase.name || 'base', names: new Set(defs.map(d => d.name)) });
    }
    for (const c of n.children || []) walk(c);
  })(root);
  const owned = new Set(); for (const g of groups) for (const nm of g.names) owned.add(nm);
  const flat = names.filter(nm => !owned.has(nm));
  // Content signature: skip the rebuild when nothing a user would see has changed.
  // markDirty fires on every keystroke while the panel is open, and the list carries
  // aria-live="polite" — re-emitting an identical list on each keystroke would spam a
  // screen reader. Includes group membership + expand state so AT hears real changes only.
  // #952: a distribution's value is not in `vars`, so key its row on (expr, seed) — otherwise
  // every dist row signs as '?' and a re-seed leaves a stale summary on screen.
  // #1353 Phase 3: the row also shows a KIND word, derived from the active expression, so the
  // expression joins the signature. Without it, changing `{a := 40}` to `{a := 20 | 40}` and rolling
  // 40 leaves the value identical, the signature unchanged, and the row saying "formula" for a pick.
  // The raw string is used rather than varDeclKind: it changes whenever the kind could, and it costs
  // one compare instead of a sniff (which samples) per name per keystroke.
  const sig = JSON.stringify([names.map(nm =>
    [nm, _varActiveExprs[nm] || '', _varCycles.has(nm) ? '↻'
       : varDistRec(vars, nm) ? `≈${varDistRec(vars, nm).expr}#${varDistRec(vars, nm).seed}`
       : (vars[nm] === undefined ? '?' : vars[nm])]),
    groups.map(g => [g.key, g.label, g.names.size, _vpExpandedGroups.has(g.key)])]);
  if (list.dataset.sig === sig) return;
  list.dataset.sig = sig;
  list.innerHTML = '';
  if (!names.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size:var(--fs-sm);color:var(--muted);padding:4px 0;width:100%';
    empty.textContent = 'No variables yet. Type {budget := 500} in a point to create one.';
    list.appendChild(empty);
    return;
  }
  for (const nm of flat) list.appendChild(vpRow(nm, vars));
  for (const g of groups) {
    const shown = names.filter(nm => g.names.has(nm));
    if (!shown.length) continue;
    const open = _vpExpandedGroups.has(g.key);
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'vp-group';
    head.setAttribute('aria-expanded', String(open));
    head.innerHTML = `<span class="vp-group-chev" aria-hidden="true">${open ? '▾' : '▸'}</span> ${escHtml(g.label)} <span class="vp-group-count">${shown.length}</span>`;
    head.addEventListener('click', () => {
      if (_vpExpandedGroups.has(g.key)) _vpExpandedGroups.delete(g.key); else _vpExpandedGroups.add(g.key);
      list.dataset.sig = '';   // force the rebuild the toggle asks for
      updateVarPanelContent();
    });
    list.appendChild(head);
    if (open) for (const nm of shown) list.appendChild(vpRow(nm, vars));
  }
}

document.getElementById('var-panel-close').addEventListener('click', closeVarPanel);
varPanelEl.addEventListener('mousedown', e => e.stopPropagation());
