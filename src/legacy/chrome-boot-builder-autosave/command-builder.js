// ─── builder window ───────────────────────────────────────────────────────────
// Guided-only: a unified command browser that absorbs the /, @ and { inline menus.
// Two-pane: commands on the left (three sections, reordered by trigger), the
// selected command's guide entry on the right.
let builderState = null; // { nodeId, content, trigger, offset, query, rawArg }

// The sentence that names a selected builder command (UXP-173, #1660). Pure, so the caller can compare
// it with what it last said: the selection holding still while an argument is typed is not news.
function builderCmdSay(cmd) {
  return cmd.desc ? cmd.label + ': ' + cmd.desc : cmd.label;
}

// The builder's search is the COMMAND LINE in Guided (the default tier): `/` matches every
// command, so the window opens on the trigger char alone and every keystroke after it lands in the
// search box, not in the point. It therefore has to speak the same `verb:value` grammar the inline
// menu does, or a documented form like /prop:owner=zeo filters to nothing and Insert greys out.
// Reuse parseSlashQuery rather than re-splitting: ONE splitter, or the two doors drift apart.
// `id` joins the haystack too. Pure (pool in, pool out), so it is pinned
// DOM-free rather than only source-pinned. (#1106)
function builderFilterCmds(cmds, rawQuery, trigger) {
  const raw = String(rawQuery || '').trim();
  if (!raw) return cmds;
  const { matchWord } = parseSlashQuery(raw, trigger || '/');
  const q = (matchWord || raw).toLowerCase();
  return cmds.filter(c => {
    const hay = (c.id||'') + ' ' + (c.label||'') + ' ' + (c.desc||'') + ' ' + (c._section||'') + ' ' + ((c.keys||[]).join(' '));
    return hay.toLowerCase().includes(q);
  });
}
// Which row Enter actually fires. The list keeps POOL order so renderNav's section headers
// stay contiguous, so the pick cannot just be "the first row" (typing `prop` would match querybase,
// math and meter first, whose descriptions mention properties). Prefer the command whose own id IS
// what you typed, then an id prefix, then a hidden `keys` synonym, then a label prefix. Generalises
// checkSlash's exact-id preselect to the bare verb. Pure. (#1106)
function builderBestIdx(vis, rawQuery, trigger) {
  const raw = String(rawQuery || '').trim();
  const { matchWord } = parseSlashQuery(raw, trigger || '/');
  const q = (matchWord || raw).toLowerCase();
  if (!q) return 0;
  // A command's whole NAME beats a prefix of someone else's id: typing the full word `Variable`
  // must select the command named Variable (id `var`), not `Variables panel` (id `variables`).
  // Typing a thing's whole name is the strongest signal a person can send. (#1472)
  //
  // Exact id still wins outright, which is what keeps `/todo` selecting the To-do command ahead of
  // a document's own `#TODO` state row (measured: that pair is the only exact-label collision left
  // in the pool, and exact-id is the right answer for it).
  //
  // `keys` deliberately stay BELOW an id prefix, exactly where they were. They are hidden synonyms,
  // not names, and promoting an exact key over an id prefix reorders five unrelated queries that
  // nobody reported (`state`, `stat`, `item`, `unit`, `like` — measured across 1818 queries). One
  // inversion is the bug; the rest is a separate judgement call and is left alone.
  // #1878: `owns` is the one everyday word a command answers ahead of any id. At a table "roll"
  // means dice, but the {roll:} form's id is the word itself. Not in the { menu, where it is that form.
  const rank = c => {
    const id = (c.id || '').toLowerCase();
    const label = (c.label || '').toLowerCase();
    if (c.owns === q && trigger !== '{') return -1;
    if (id === q) return 0;
    if (label === q) return 1;
    if (id.startsWith(q)) return 2;
    if ((c.keys || []).some(k => String(k).toLowerCase().startsWith(q))) return 3;
    if (label.startsWith(q)) return 4;
    return 5;
  };
  let best = 0, bestRank = 6;
  (vis || []).forEach((c, i) => { const r = rank(c); if (r < bestRank) { bestRank = r; best = i; } });
  return best;
}

function builderCmdPool(trigger) {
  const cmds = [];
  // / — point commands (BLOCK_CMDS + dynamic per-sequence states)
  for (const c of blockCmdsPool()) {
    cmds.push({ ...c, trigger: '/', type: 'block', _section: c.section || 'Format' });
  }
  // @ — insert commands
  for (const c of INSERT_CMDS) {
    cmds.push({ ...c, trigger: '@', type: 'insert', _section: c.section || 'Insert' });
  }
  // #1267: ready-to-use {…} recipe lines. A pattern drops a COMPLETE working line/block (see
  // insertRecipe), not a pill to author, so a person lifts syntax instead of typing it cold. Rides
  // the @ trigger so it also surfaces in the @ menu; applyBuilder routes type:'pattern' to insertRecipe.
  for (const r of PATTERN_RECIPES) {
    cmds.push({ id: r.id, icon: '✦', fa: 'fa-solid fa-wand-magic-sparkles', keys: r.keys || [], label: r.label, desc: r.desc || '', ex: r.line || (r.block && r.block.parent) || '', trigger: '@', type: 'pattern', _section: 'Patterns', _recipe: r });
  }
  // { — brace forms (constant set) + dynamic doc callables (variables, rules, chains)
  for (const f of BRACE_FORM_ROWS) {
    cmds.push({ id: f.name, icon: '{', fa: '', label: f.name, desc: f.desc || '', ex: f.insert, trigger: '{', type: 'brace', _section: 'Grammar', _brace: f });
  }
  // Create doors — ALWAYS present, so a fresh document shows how to define its first name (the
  // reference rows below only exist once names do). Each reuses a real @-command's id, so
  // applyBuilder's @-insert path opens its define-dialog with no special dispatch. One per {}-callable
  // group Your names lists (var / rule / chain) — sequences are named via /state, not {name}, so they
  // stay out of this { section.
  cmds.push({ id: 'var',     icon: '$', fa: '', label: 'Define a variable',     desc: 'A named value or pick you can reuse with {name}.', trigger: '@', type: 'insert', _section: 'Your names', _create: true });
  cmds.push({ id: 'grammar', icon: '❖', fa: '', label: 'Define a rule',         desc: 'A named list the generators can call with {name}.', trigger: '@', type: 'insert', _section: 'Your names', _create: true });
  cmds.push({ id: 'markov',  icon: '⛓', fa: '', label: 'Define a Markov chain', desc: 'A named chain you can walk with {name}.',            trigger: '@', type: 'insert', _section: 'Your names', _create: true });
  for (const c of collectCallables()) {
    const icon = c.group === 'var' ? '$' : c.group === 'rule' ? '❖' : '⛓';
    // `c.val` is the variable's LIVE value (`{rate := 85}` gives a Number), and every consumer
    // treats this field as text. Coerce at the source too, not only in escHtml: a
    // command's desc is also searched, measured and truncated elsewhere, and those paths have no
    // reason to re-learn this. (UXP-262)
    cmds.push({ id: c.name, icon, fa: '', label: c.name, desc: String(c.hint || c.val || ''), trigger: '{', type: 'callable', _section: 'Your names', _brace: { name: c.name, group: c.group, insert: '{' + c.name + '}', sel: [c.name.length + 1, c.name.length + 1] } });
  }
  // Reorder sections so the summoning trigger's section appears first. At the FRONT DOOR
  // (trigger === null — the toolbar "All commands", the /builder verb, Ctrl/Cmd+K) no command's
  // trigger matches, so lead with the generative + computational sections rather than insertion
  // order (product-identity §1/§8b: the {…} engine IS the product), the same thesis the @ menu
  // opens on (#915); block types are one short scroll down. The /,
  // @ and { menus keep hoisting their own summoning section (their filter still matches). (#1202)
  const FRONT = trigger == null ? ['Patterns', 'Generate', 'Compute', 'Trackers'] : [];
  // One Set over the whole sequence so the FIRST occurrence of each section sets its rank: a section
  // named in FRONT (or in the summoning-trigger group) must not have its rank overwritten by a later
  // appearance in the trigger!==trigger tail (Object.fromEntries keeps the LAST index, so a per-spread
  // Set would let the tail win and undo the lead, hiding Generate at rank 32). (#1202)
  const order = [...new Set([
    ...FRONT,
    ...cmds.filter(c => c.trigger === trigger).map(c => c._section),
    ...cmds.filter(c => c.trigger !== trigger).map(c => c._section),
  ])];
  const secRank = Object.fromEntries(order.map((s, i) => [s, i]));
  cmds.sort((a, b) => (secRank[a._section] ?? 99) - (secRank[b._section] ?? 99) || a._section.localeCompare(b._section));
  return cmds;
}

// Find the GUIDE entry that covers a command. BLOCK_CMDS/INSERT_CMDS ids are
// matched via the `covers` field; brace forms have an explicit `guide` field.
function builderGuideEntry(cmd) {
  if (!cmd) return null;
  if (cmd._brace && cmd._brace.guide) {
    return GUIDE.find(e => e.id === cmd._brace.guide) || null;
  }
  // Dynamic per-sequence state commands (state:TODO, state:NEXT, …) carry ids that can't live in a
  // static covers[]; route them to the to-do guide, the same entry the /todo block command uses.
  if (typeof cmd.id === 'string' && cmd.id.startsWith('state:')) {
    return GUIDE.find(e => e.id === 'todo-syntax') || null;
  }
  return GUIDE.find(e => e.covers && e.covers.includes(cmd.id)) || null;
}

// Curated, self-contained sample expressions for the builder pane's live preview — one runnable
// one-liner per previewable generator (NOT cmd.ex, which is often a `·`-list or a non-runnable
// illustration). Keyed by command id (both the @ command and its { brace form share the id).
const PREVIEW_SAMPLES = {
  dice:   { kind: 'pick', expr: '2d6+3' },              // rollPickSource sniffs dice
  pick:   { kind: 'pick', expr: 'red | blue | green' },
  deck:   { kind: 'pick', expr: 'shuffle: a | b | c' },
  oracle: { kind: 'pick', expr: 'oracle: likely' },
  math:   { kind: 'math', expr: 'sqrt(16) + 2' },
  meter:  { kind: 'meter', expr: '8/12' },
};
// DOM-free: run a previewable command's sample through the same pure cores the pill uses and return a
// one-line result STRING (or null for non-previewable commands / an unresolvable sample — never a
// wrong or blank value, P4). Fresh random draw each call, so re-selecting or clicking re-samples.
function builderPreviewSample(cmd) {
  if (!cmd || typeof cmd.id !== 'string') return null;
  const s = PREVIEW_SAMPLES[cmd.id];
  if (!s) return null;
  try {
    if (s.kind === 'pick') {                            // dice, pick, deck, oracle — one resolver
      const r = rollPickSource(s.expr, {}, {});
      return (r == null || r === '') ? null : s.expr + ' → ' + r;
    }
    if (s.kind === 'math') {
      const n = evalMath(s.expr, {});
      return n == null ? null : s.expr + ' = ' + formatMathResult(n);
    }
    if (s.kind === 'meter') {
      const parsed = parseMeter('meter: ' + s.expr);
      const r = parsed && resolveMeter({}, parsed);
      return r ? formatMeter(r.value, r.max) : null;
    }
  } catch (_) { return null; }
  return null;
}

// Render the guide entry detail for a command into the right pane.
// Mirrors renderPane() from openGuide — shows title, body, examples, related.
function renderBuilderPane(cmd) {
  const pane = document.querySelector('#io-card .builder-pane');
  if (!pane) return;
  renderBuilderPaneInto(cmd, pane);
}
function renderBuilderPaneInto(cmd, container) {
  if (!container) return;
  // Live sample: for a generator, show a real one-line result above the guide entry (dice → a roll,
  // oracle → Yes/No, meter → a bar). Prepended into whichever branch follows; wired to re-sample on
  // click/Enter, mirroring click-a-pill-to-re-roll. Non-generative commands get no block.
  const sample = builderPreviewSample(cmd);
  const previewHtml = sample
    ? '<div class="builder-preview"><span class="builder-preview-lbl">Sample</span>' +
      '<span class="builder-preview-result" role="button" tabindex="0" title="Click to re-sample">' + escHtml(sample) + '</span></div>'
    : '';
  const wirePreview = () => {
    if (!sample) return;
    const res = container.querySelector('.builder-preview-result');
    if (!res) return;
    const resample = () => { const next = builderPreviewSample(cmd); if (next != null) res.textContent = next; };
    res.addEventListener('click', resample);
    res.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); resample(); } });
  };
  const ge = builderGuideEntry(cmd);
  if (!ge) {
    container.innerHTML = previewHtml + `<div class="guide-entry"><div class="guide-entry-title" role="heading" aria-level="3">${escHtml(cmd.label)}</div><div class="guide-entry-body">${escHtml(cmd.desc || '')}</div>${cmd.ex ? `<div class="guide-entry-body"><code>${escHtml(cmd.ex)}</code></div>` : ''}</div>`;
    wirePreview();
    return;
  }
  const catLabels = { 'shortcuts':'Shortcuts','getting-around':'Getting around','writing':'Writing & formatting','todos':'To-dos & organizing','dates':'Dates & agenda','generators':'Generators','compute':'Compute','links':'Links & knowledge','files':'Files & folders','recipes':'Put it together' };
  const exHtml = (ge.examples||[]).length
    ? '<dl class="guide-ex">' + ge.examples.map(x =>
        '<dt><code>' + escHtml(x.syn) + '</code></dt><dd>' + escHtml(x.desc) + '</dd>').join('') + '</dl>'
    : '';
  const bodyHtml = ge.bodyHtml ? ge.bodyHtml() : guideBodyHtml(ge.body || '');
  const relHtml = (ge.related||[]).length
    ? '<div class="guide-related" role="group" aria-label="See also">' + '<span class="guide-related-lbl">See also</span>' +
      ge.related.map(id => {
        const t = GUIDE.find(x => x.id === id);
        return t ? '<button type="button" class="guide-related-chip" data-id="' + id + '">' + escHtml(t.title || id) + '</button>' : '';
      }).join('') + '</div>'
    : '';
  container.innerHTML = previewHtml +
    '<div class="guide-entry">' +
      '<div class="guide-cat-badge">' + escHtml(catLabels[ge.cat] || ge.cat || '') + '</div>' +
      '<div class="guide-entry-title" role="heading" aria-level="3">' + escHtml(ge.title || cmd.label) + '</div>' +
      '<div class="guide-entry-body">' + bodyHtml + '</div>' +
      exHtml + relHtml +
    '</div>';
  wirePreview();
  container.querySelectorAll('.guide-related-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const id = chip.dataset.id;
      const e = GUIDE.find(x => x.id === id);
      // Render the CLICKED entry directly via the guide-id lookup (builderGuideEntry's _brace.guide
      // branch). Not `{ ...cmd, id: e.id }`: that keeps the original cmd's _brace (whose guide wins the
      // lookup, so a brace command's chip shows the wrong entry) and, for a related entry whose id is
      // not a command id, resolves to null (a bare title). (#1025)
      if (!e) return;
      renderBuilderPaneInto({ _brace: { guide: e.id }, label: e.title, desc: '' }, container);
      const title = container.querySelector('.guide-entry-title');   // the chip is gone; focusing the pane would load the command again
      title.tabIndex = -1; title.focus();
    });
  });
}
