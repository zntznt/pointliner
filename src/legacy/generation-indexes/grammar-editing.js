
function rerollGrammar(node, key) {
  const g = node?.grammar?.find(x => x.key === key);
  if (!g) return;
  if (g.mode) {                                   // stateful sequence: ADVANCE, don't re-roll
    // UXP-138: a spent `once` deck is a dead click — advanceSeq would return '' (the muted `—`
    // marker). Short-circuit: no state change, no pop, just say it's spent.
    // Only `once` can be truly exhausted (shuffle recycles, cycle loops, stopping stays), so the
    // guard is scoped to it, keyed on pos past the last item.
    if (g.mode === 'once' && (g.pos || 0) >= (g.items?.length || 0)) { flashHint('Deck spent. Edit it to reshuffle.'); return; }   // UXP-150: point at the reset door (the .gr-edit pencil)
    if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
    // UXP-120: a shuffle deck reshuffles silently when its bag empties. Detect the wrap BEFORE
    // the draw (empty bag + we've drawn before, so not the first-ever draw) and flash a courtesy
    // cue, so "non-repeating" doesn't quietly recycle without notice. Read-only on g here (no
    // junk flag persisted to _grammar); advanceSeq refills the bag as usual.
    const willReshuffle = g.mode === 'shuffle' && g.last != null && (!Array.isArray(g.bag) || g.bag.length === 0);
    // A deck's items are stored as raw source and expanded HERE, at draw time, so a
    // {shuffle: {roll: #tag} | fixed} resolves its roll on this click — scope it to the host.
    g.result = withHostScope(node, () => advanceSeq(g));
    markDirty();
    announce(`Deck (${g.mode}): ${g.result || '(end)'}`);
    logRoll(node, `deck (${g.mode})`, g.result);   // #918 (a spent deck → '' → logRoll no-ops)
    const short = deckShortNote(g, collectRules(), collectVars());   // G6: never deal fewer than asked silently
    if (short) flashHint(short);
    else if (willReshuffle) flashHint('Deck reshuffled');
    const el = repaintAfterRoll(node);
    el?.querySelector(`.gr-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('gr-rolled');
    return;
  }
  // #827 item 5: a re-roll refreshes the input snapshot too, so the "Inputs
  // changed" whisper clears (or re-arms) on the same click that re-generates.
  const deps = Object.create(null);
  // Scoped to the host point: a nested {roll:} re-resolves here, and this is not a render, so
  // without the wrapper it would draw document-wide (see withHostScope).
  const result = withHostScope(node, () => runGrammar(g.def, g.origin, null, null, deps));
  if (result === null) return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  g.result = result;
  if (Object.keys(deps).length) g.deps = deps; else delete g.deps;
  markDirty();
  announce(`Re-generated: ${g.result}`);
  logRoll(node, grammarLogSource(g), g.result);   // #918
  const el = repaintAfterRoll(node);
  el?.querySelector(`.gr-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('gr-rolled');
}

function editGrammar(node, key) {
  const g = node?.grammar?.find(x => x.key === key);
  if (!g) return;
  if (g.mode) {
    // A deck/sequence: its config is `mode: a | b | c`, not the rule grammar, so it
    // gets the Deck dialog (not openGrammarDialog). Editing the items resets the draw
    // state — a fresh deck/cycle — via makeSeqGen, while keeping the same record key so
    // the [[grammar:KEY]] token in node.text still resolves (E4).
    openDeckDialog({
      title: 'Edit deck',
      submitLabel: 'Save',
      body: `${g.mode}${g.count > 1 ? ' ' + g.count : ''}: ${(g.items || []).join(' | ')}`,
      onResult: rec => {
        const fresh = makeSeqGen(rec.mode, rec.items, key, rec.count);   // reuse the key; reset pos/bag
        if (!fresh) return;
        Object.assign(g, fresh);
        markDirty();
        repaintAfterRoll(node);
      },
    });
    return;
  }
  const odds = oracleEditBody(g);
  if (odds != null) {
    openOracleDialog({
      title: 'Edit oracle', submitLabel: 'Save', body: odds,
      onResult: roll => {
        Object.assign(g, { def: roll.def, origin: roll.origin, result: roll.result });
        if (roll.oracle) g.oracle = roll.oracle; else delete g.oracle;
        if (roll.deps) g.deps = roll.deps; else delete g.deps;
        markDirty();
        repaintAfterRoll(node);
      },
    });
    return;
  }
  openGrammarDialog({
    title: 'Edit grammar',
    submitLabel: 'Save',
    def: g.def, origin: g.origin, existing: key,
    onResult: roll => {
      Object.assign(g, { def: roll.def, origin: roll.origin, result: roll.result });
      // #827 item 5: the fresh roll carries a fresh input snapshot; a var-free
      // edit clears any stale one (Object.assign can't remove a field).
      if (roll.deps) g.deps = roll.deps; else delete g.deps;
      markDirty();
      repaintAfterRoll(node);
    },
  });
}

function pruneGrammar(node) {
  if (!node.grammar?.length) return;
  node.grammar = node.grammar.filter(g => node.text.includes(`[[grammar:${g.key}]]`));
}
