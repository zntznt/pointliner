
function grammarKey() { return 'g' + Math.random().toString(36).slice(2, 9); }

// Build a fresh grammar record from a definition; null if malformed.
// `deps` is the roll-time input snapshot (#827 item 5, see recordVarReads) —
// stored only when the expansion actually read a variable, so var-free records
// stay lean.
function makeGrammarRoll(def, originInput) {
  const parsed = parseRules(def);
  if (!parsed) return null;
  const origin = (originInput && originInput.trim().toLowerCase()) || parsed.order[0];
  if (!parsed.rules[origin]) return null;
  const deps = Object.create(null);
  const result = runGrammar(def, origin, null, null, deps);
  if (result === null) return null;
  const rec = { key: grammarKey(), def, origin, result };
  if (Object.keys(deps).length) rec.deps = deps;
  return rec;
}

// Build a fresh stateful-sequence record (a grammar record carrying mode/items +
// state), already advanced once so it shows its first emission. anon:true keeps
// it out of the document-wide rule namespace (it's a standalone pill, not a
// callable). null if the mode is unknown or there are no items.
function makeSeqGen(mode, items, key, count) {
  mode = (mode || '').toLowerCase();
  if (!SEQ_MODES.includes(mode) || !items || !items.length) return null;
  const rec = { key: key || grammarKey(), mode, items: items.slice(), anon: true };
  if (count > 1) rec.count = count;   // #542: shuffle deal size; absent = 1; rides _grammar
  if (mode === 'shuffle') rec.bag = []; else rec.pos = 0;
  rec.result = advanceSeq(rec);
  return rec;
}

// ─── repeat (Nx) ─────────────────────────────────────────────────────────────
// {Nx: template} — emit `template` N times, re-expanded each time, joined by
// spaces (e.g. {3x: {beast}} → "ogre wyrm ogre"). N is a literal integer 1–99
// OR (#545) a DICE
// expression ({2d4x: goblin}): the count is rolled FRESH per expansion (each
// re-roll deals a new N), clamped to [0, 99] (a negative-modifier roll like
// 1d4-2 can honestly land on "none"). The dice head must parse with no document
// variables — a var-modified count ({(n)x:}) stays literal, keeping the sniffer
// pure. Detection is syntactic: a digit-led head + x/X + a top-level colon.
// Disjoint from condParts (no comparison), seqParts (not a deck mode keyword),
// and modParts (Nx isn't a bare identifier + dot suffix). Recorded P5 decision
// (ux-discipline §2): a new sub-form inside the existing {…} authoring language.
function repeatParts(body) {
  const m = (body || '').match(/^\s*(\d[^:]*?)\s*[xX]\s*:([\s\S]*)$/);
  if (!m) return null;
  const head = m[1].trim();
  if (/^\d+$/.test(head)) {
    const n = parseInt(head, 10);
    if (n < 1 || n > 99) return null;
    return { n, template: m[2].trim() };
  }
  if (diceShaped(head) && parseDice(head)) {
    return { dice: head, template: m[2].trim() };
  }
  return null;
}

// A stateful-sequence pill (deck / cycle / once / stopping). Reuses the grammar
// pill chrome: a deck icon, a `.gr-edit` pencil (→ editGrammar → openDeckDialog,
// which resets pos/bag — the reset door a spent deck's title points at, UXP-150),
// and body-click ADVANCES the sequence rather than re-rolling (wired in
// rerollGrammar via the `mode` field).
// User-facing umbrella term is "Deck" with the mode as the qualifier — kept
// distinct from the reserved word "sequence" (the to-do state-set feature).
function renderSeqGenPill(key, g) {
  // An exhausted `once` has nothing left to emit (empty result). Show a muted "—" end marker so
  // the pill reads as intentionally finished, not blank/broken (P4); items are never empty
  // (seqParts filters them), so an empty result IS the end.
  const ended = g.result === '';
  const shown = ended ? '—' : g.result;
  const ariaVal = ended ? '(spent)' : g.result;
  // UXP-138: a spent deck does not invite a click (the click is a dead event, guarded in
  // rerollGrammar). UXP-150: its title/aria point at the reset door (the .gr-edit pencil), so the
  // terminal state teaches recovery the way the delete/cut toasts teach undo.
  // UXP-184: a shuffle deck whose bag emptied after this draw will RESHUFFLE on the next click — a
  // glanceable "last card" whisper (.gr-seq-last), since the pill otherwise shows only the last card
  // with no cards-remaining cue. Guard the lazy bag: undefined = a pristine deck (never drawn), so
  // only a real Array of length 0 after a non-empty draw is the recycle boundary.
  const willRecycle = g.mode === 'shuffle' && Array.isArray(g.bag) && g.bag.length === 0 && g.result !== '';
  // #542: a counted shuffle deals several cards per click — say so ("deal 3"), and label
  // the mode the way its source reads (shuffle 3), so pill, unfold, and dialog agree (P1).
  const deal = g.count > 1 ? g.count : 1;
  const modeLabel = g.mode + (deal > 1 ? ' ' + deal : '');
  const verb = ended ? '' : (g.mode === 'shuffle' ? (deal > 1 ? `deal ${deal}` : 'draw the next') : 'advance');
  // A deck deals TEMPLATES, so the card it drew can carry an unresolved reference exactly as a
  // rule's result can (`{shuffle: {adjective} | {noun}}` dealt above those rules). Same words.
  const seqNote = ended ? '' : unresolvedNote(g.result, collectRules(), collectVars(), 'draw again');
  const shortNote = ended ? null : deckShortNote(g, collectRules(), collectVars());   // G6: dealt fewer than asked, say so
  const cta = ended ? 'Spent. Edit to reset'
    : shortNote ? shortNote + ' Click to ' + verb
    : seqNote ? seqNote
    : willRecycle ? 'Last card. Click to reshuffle and draw'
    : ('Click to ' + verb);
  // #827 item 6: a shuffle deck's position is invisible beyond the last-card whisper —
  // say how many cards remain in the bag in the title/aria (the glanceable count). Only
  // for a mid-round deck: a pristine bag is undefined (lazy), and the empty-bag boundary
  // is already voiced by the "Last card" cta. Display-layer only; draw state untouched.
  const left = g.mode === 'shuffle' && Array.isArray(g.bag) && g.bag.length > 0 && !ended
    ? `${g.bag.length} of ${deckSize(g, collectRules(), collectVars()).n} cards left. ` : '';
  return `<span class="gr-roll gr-seq${ended ? ' gr-seq-end' : ''}${willRecycle ? ' gr-seq-last' : ''}${seqNote ? ' gr-stale' : ''}" data-key="${escQ(key)}" data-seq="${escQ(g.mode)}" contenteditable="false" tabindex="-1" title="Deck (${escQ(modeLabel)}). ${escQ(left + cta)}"`
    + ` aria-label="Deck (${escQ(modeLabel)}): ${escQ(ariaVal)}${willRecycle ? ' (last card)' : ''}. ${escQ(left + cta)}">`
    + `<span class="gr-ico"><i class="fa-solid fa-clone"></i></span>`
    + `<span class="gr-result">${escHtml(shown)}</span>`
    + `<span class="gr-edit" role="button" tabindex="-1" aria-label="Edit deck" title="Edit deck"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

// UXP-145: is this grammar a pure Yes/No oracle? A CONTENT-SNIFF, not a stored flag — every
// alternative of its origin rule must lead with yes/no, so a typed `{Yes 3 | No 1}` shorthand and an imported oracle
// tint identically to a dialog-made one (P1/P5: same content, same render). Sniff, not classify:
// a grammar whose *result* happens to start "Yes" but whose alts aren't all yes/no is NOT tinted.
function isYesNoOracle(g) {
  if (!g || g.mode) return false;
  const parsed = parseRules(g.def);
  const origin = g.origin || parsed?.order?.[0];
  const alts = parsed?.rules?.[origin];
  if (!alts || !alts.length) return false;
  if (alts.every(a => /^(yes|no)\b/i.test(a.template || ''))) return true;
  // G2: a state-read oracle's rule is its own source, {oracle: chaos_odds}; it answers Yes/No all the same.
  const t = alts.length === 1 ? (alts[0].template || '').trim() : '';
  return t[0] === '{' && matchBrace(t, 0) === t.length - 1 && !!oracleParts(t.slice(1, -1))?.dynamic;
}

function renderGrammarPill(key, g) {
  if (!g) return `<span class="gr-roll gr-bad" data-key="${escQ(key)}" aria-label="Grammar (missing data)"><span class="gr-ico"><i class="fa-solid fa-shuffle" aria-hidden="true"></i></span> ?</span>`;
  if (g.mode) return renderSeqGenPill(key, g);   // a stateful sequence rides on the grammar record
  // a non-anon record's origin is a user-declared, doc-wide callable name —
  // show it (the named-table affordance: tells you what {name} calls).
  // #827 item 15: the dialog placeholder's default start rule is literally named
  // "origin", so that one is NOT a chosen name — captioning it ("origin | result")
  // reads as noise. Hide the caption for it (and for anon records); a real name
  // (loot, monster) keeps teaching what {name} calls.
  const name = !g.anon && g.origin && g.origin.toLowerCase() !== 'origin' ? g.origin : '';
  const nameTag = name ? `<span class="gr-name" title="Callable as {${escQ(name)}}">${escHtml(name)}</span>` : '';
  // UXP-140/145: an oracle answer gets a whisper of valence — a leading-Yes tints the result plate
  // faintly positive, a leading-No muted. The INK stays full-contrast --fg (the verdict is
  // load-bearing); only the plate tints. A No is not an error, so it uses --muted, never --warn.
  // Gated on a CONTENT-SNIFF of the alternatives (isYesNoOracle), not a stored flag, so typed and
  // imported oracles tint like dialog-made ones. Non-oracle grammar is untouched.
  // UXP-175: tint only the PLAIN Yes/No arms — a result with a comma ("Yes, but" = a complication,
  // "No, but" = a hopeful negative) is a swing-oracle twist whose direction the leading word gets
  // wrong, so leave it neutral rather than mislead. Plain arms never carry a comma, so nothing is lost.
  const valence = isYesNoOracle(g) && !g.result.includes(',')
    ? (/^yes\b/i.test(g.result) ? ' gr-yes' : /^no\b/i.test(g.result) ? ' gr-no' : '') : '';
  // #827 item 5: the "inputs changed" whisper. Compare the roll-time input snapshot
  // (g.deps, written by makeGrammarRoll/rerollGrammar) against the live map a re-roll
  // would use — collectVars() IS the _varsVer-keyed doc cache, so this is an O(deps)
  // read per pill, no new cache. Stale → a small --info dot (.gr-stale, CSS below the
  // pill rules) plus the title/aria suffix, so AT hears what sighted users see (P3).
  // The frozen result itself is untouched — display-layer only.
  const stale = depsChanged(g.deps, collectVars());
  // resolveBrace returns a `{…?}` marker when a roll/cond/mod resolves to nothing (its P4 "visible
  // empty" convention). Shown raw it reads as cryptic jargon to a beginner ({roll: #idea?}); when the
  // WHOLE result is that marker, show a muted human placeholder + an explanatory tip instead. Display
  // only: g.result and the unfold-to-source path are untouched, so a re-roll once points exist works.
  const emptyMark = /^\{[^{}]*\?\}$/.test(g.result);
  // UXP-232: "Nothing matched yet" is itself a confidently wrong answer when the query could not be
  // READ. A {roll:} rides an anonymous grammar, so its query lives in g.def — ask the same
  // searchTermProblems the search box and the query pill ask, and let the reason replace the cta.
  // No `typing` flag: a pill is committed text with no half-typed state.
  // #899: the modifier is optional here too, or a `{roll folder: …}` whose filter cannot be READ
  // would silently lose its reason and fall back to the confidently wrong "Nothing matched yet".
  let badFilter = '';
  if (emptyMark) {
    const rm = /\{\s*roll(?:\s+\d{1,2})?(?:\s+folder)?\s*:([^{}]*)\}/i.exec(g.def || '');
    if (rm) {
      const probs = searchTermProblems(parseSearchQuery(rm[1].trim()), { states: [...knownStates()] });
      if (probs.length) badFilter = probs[0].message;
    }
  }
  // #1361: a conditional's empty marker is not a roll's. Sniff the def the same way the roll arm
  // above does, and answer in the conditional's own terms, naming the term that failed. The reason
  // comes from mathReasonPhrase, so an unresolvable name is explained the same way here as in the
  // #ERR pill and the /check dialog (P1: one explanation, one place).
  let condEmpty = null;
  if (emptyMark && !badFilter) {
    const cm = /^origin:\s*\{([\s\S]*)\}\s*$/.exec((g.def || '').trim());
    const cp = cm && condParts(cm[1]);
    if (cp) condEmpty = condEmptyMessage(cp.cond, collectVars());
  }
  // #899 (P4): a folder roll drawn with no folder connected quietly becomes a document roll — the
  // reading set is a folder of one. Say so, the way the query pill does (query-folder-off): sniff
  // the SOURCE (the isYesNoOracle content-sniff pattern, so typed and dialog-made rolls read alike)
  // and name both the scope and its staleness in the tip and the aria-label together (P3).
  const rollSrcM = /\{\s*(roll(?:\s+\d{1,2})?(?:\s+folder)?\s*:[^{}]*)\}/i.exec(g.def || '');
  const folderRoll = !!(rollSrcM && rollParts(rollSrcM[1])?.folder);
  const folderLive = folderRoll && !!workspaceIndex?.roots;
  const scopeTip = !folderRoll ? '' : folderLive
    ? ' Rolls across the whole folder; other documents count as saved.'
    : ' Folder roll: no folder is connected, so this rolled on the current document only.';
  // A result that is only PARTLY unresolved: the empty branch above cannot see it (it tests the
  // whole result), so without this the pill shows `The {adjective?} {noun?}` under "Click to
  // re-generate" — chrome that says nothing is wrong. Display layer only, like #1361.
  // G2: a state-read oracle whose odds stopped reading (the variable became text, or left 0 to 100)
  // left a `{oracle: …?}` marker. Say why in oracleOdds' words, not as an empty roll.
  let oracleErr = '';
  if (/\?\}$/.test(g.result || '')) {
    const om = /^origin:\s*\{(oracle\s*:[\s\S]*)\}\s*$/i.exec((g.def || '').trim());
    const op = om && oracleParts(om[1]);
    if (op?.dynamic) oracleErr = oracleOdds(op.expr, collectVars()).error || 'The odds read as a number now.';
  }
  const unresNote = (!emptyMark && !condEmpty && !oracleErr) ? unresolvedNote(g.result, collectRules(), collectVars(), 're-generate') : '';
  const cta = (badFilter ? badFilter + ' Click to edit'
            : oracleErr ? oracleErr + ' Click to ask again'
            : condEmpty ? condEmpty.cta
            : emptyMark ? 'Nothing matched yet. Click to try again, or add points that fit'
            : unresNote ? unresNote
            : stale ? 'Inputs changed. Click to re-generate' : 'Click to re-generate') + scopeTip;
  const shownResult = oracleErr ? 'no answer' : condEmpty ? condEmpty.shown : emptyMark ? 'no match yet' : g.result;
  const scopeCls = folderRoll ? (folderLive ? ' gr-folder' : ' gr-folder-off') : '';
  // #1361: escQ the cta at BOTH attribute sites: the conditional reason interpolates the test text
  // (`mood == "angry"`) and the roll's badFilter interpolates user query text.
  // #1499: an oracle says so, as every other generator keeps its identity in the label -- "Deck
  // (cycle)", "Markov chain", "Sequence Flow", "Estimate", "Contest". oracleBandLive verifies the stored band against the odds the
  // record still carries, so an oracle whose odds were edited afterwards goes back to reading as
  // the plain grammar it now is, rather than naming a band it no longer rolls.
  const oracleBand = oracleBandLive(g);
  const editLbl = oracleEditBody(g) != null ? 'Edit oracle' : 'Edit grammar';
  const kindLabel = oracleBand ? `Oracle (${escQ(oracleBand)})` : `Grammar${name ? ' ' + escQ(name) : ''}`;
  return `<span class="gr-roll${stale || unresNote ? ' gr-stale' : ''}${scopeCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${name ? `{${escQ(name)}}. ${escQ(cta)}` : (oracleBand ? `Oracle (${escQ(oracleBand)}). ${escQ(cta)}` : escQ(cta))}"`
    + ` aria-label="${kindLabel}: ${escQ(shownResult)}. ${escQ(cta)}">`
    + `<span class="gr-ico"><i class="fa-solid fa-shuffle"></i></span>`
    + nameTag
    + `<span class="gr-result${valence}${emptyMark || oracleErr ? ' gr-empty' : ''}">${escHtml(shownResult)}</span>`
    + `<span class="gr-edit" role="button" tabindex="-1" aria-label="${editLbl}" title="${editLbl}"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}
