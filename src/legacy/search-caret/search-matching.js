
// Does one term hit this node (negation NOT applied here)? Pure given seqs + vars
// (vars feeds the is:failing / is:passing check eval). Like `links`, it is NOT defaulted in the
// signature: only those two branches fall back to collectVars(), the live document's cached map, so
// a text query never pays for it. Not the render snapshot globalVarMap: the search runs in
// flatten(), before any row paints, so that snapshot can be one edit behind (#1581).
/* `ancTagText` is the tag text inherited from this node's ancestors, already state-stripped and
   pre-joined into one string. A STRING, not an ancestors array, and threaded rather than looked up,
   for two reasons:

   1. Correctness. ancestorsOf() walks the live parentMap and its own comment admits it degrades to
      [] outside the live index — an explicit test tree, a foreign workspace doc. Relying on it would
      make #campaign inherit in the search box and silently NOT inherit inside {query:}, {count:},
      {roll:} and workspace search: one filter, two answers (P1).
   2. Speed. performance.md names search as the tightest ceiling in the app (~372 ms per applied
      query at 50k on the slower machine) and this branch now sits in that loop. Every caller walks
      the tree anyway, so each appends its own level on the way down — O(1) per node, where
      re-deriving the chain per node would be O(depth).

   The default keeps non-walking callers (nodeMatchesSearch on a live node) correct with no change. */
function termMatchesNode(term, node, seqs, vars, links,
                         ancTagText = ancestorTagText(ancestorsOf(node), knownStates())) {
  // QX-6: `links` is the doc-wide link index (collectLinks: outgoing/backlinks/broken),
  // threaded like seqs/vars. It is NOT defaulted in the signature: only the two branches
  // that need it fall back to the cached collectLinks(), so a text query never pays for
  // the index. Workspace search passes THIS doc's collectLinks(root), same as seqs/vars.
  // Own text ALWAYS counts as-is (a point's own #WAITING still matches); ancestor text arrives
  // already state-stripped, so only real tags inherit. Tested as two strings rather than one
  // concat — equivalent, because a #tag token lies entirely within one side of the join (the
  // join space can never be part of a match, and a string edge behaves exactly like a space for
  // both the lookbehind and the lookahead) — so the untagged majority can bail on indexOf('#')
  // without paying tagScanText, and the shared anc string is tested as-is.
  if (term.kind === 'tag') {
    const t = node.text;
    if (t && t.indexOf('#') !== -1 && tagHit(term.value, tagScanText(t))) return true;
    return !!ancTagText && tagHit(term.value, ancTagText);
  }
  if (term.kind === 'is') {
    if (term.value === 'note') return !!node.note;
    // #467: recently-edited = the point's `edited` timestamp is within the last 48h. An
    // unstamped point (unknown) never matches (null, not 0). Reads the wall clock like due:.
    if (term.value === 'recently-edited') {
      const ms = timestampOf(node, EDITED_KEY);
      return ms !== null && (recentEditNow() - ms) <= RECENT_EDIT_MS;
    }
    // UXP-113: has any date / is dateless — the "tasks I forgot to schedule" axis. Not
    // to-do-gated: any point with a valid due/start counts (mirrors the due:/start: readers).
    if (term.value === 'scheduled' || term.value === 'unscheduled') {
      const dated = (node.props || []).some(p => (p.key.toLowerCase() === 'due' || p.key.toLowerCase() === 'start') && parseDueDate(p.val) !== null);
      return term.value === 'scheduled' ? dated : !dated;
    }
    if (term.value === 'overdue') {
      // UXP-130: the unified overdue axis — a not-done point past its DEADLINE, spanning both keys.
      // The deadline is `due` when present, else `start` (a started-but-undeadlined slip, which the
      // date-only `due:overdue` misses). done-ness is seq-aware (a done point is never overdue).
      if (todoDoneFromText(node.text, seqs)) return false;
      const props = node.props || [];
      const due   = parseDueDate(props.find(p => p.key.toLowerCase() === 'due')?.val   ?? '');
      const start = parseDueDate(props.find(p => p.key.toLowerCase() === 'start')?.val ?? '');
      const primary = due !== null ? due : start;   // deadline drives; start only when no due
      return primary !== null && primary < dueDateToday();
    }
    if (term.value === 'failing') {
      // the lint filter: a failing OR errored check is a violation to surface (a
      // check you can't evaluate is itself a defect — P4, never silently passed).
      // #574: pass the ancestor chain so the search verdict matches the CHIP verdict
      // (#461 inheritance) — `hours <= budget` with budget on a parent passes on the
      // chip and must not read as an error here. ancestorsOf degrades to [] for a
      // node outside the live index (an explicit test tree, a foreign workspace
      // doc), which keeps this matcher's pure own-node behavior for those callers.
      const v = evalCheck(node, vars || collectVars(), ancestorsOf(node));
      return v === 'fail' || v === 'error';
    }
    // QX-1: is:passing is the symmetry fill for is:failing. NOT the same as
    // -is:failing: evalCheck returns null for a check-less point, so -is:failing also
    // matches un-checked points; is:passing requires an actual passing check.
    if (term.value === 'passing') return evalCheck(node, vars || collectVars(), ancestorsOf(node)) === 'pass';   // #574: same scope as the chip
    // QX-1: structural + artifact axes — all pure reads of the node object.
    if (term.value === 'leaf')      return !(node.children || []).length;
    if (term.value === 'parent')    return (node.children || []).length > 0;
    if (term.value === 'collapsed') return !!node.collapsed;
    if (term.value === 'expanded')  return !node.collapsed;
    if (term.value === 'pill')      return SIDECAR_KEYS.some(k => (node[k] || []).length);
    if (term.value === 'random') {
      // the generative subset of is:pill (re-rolls on click): dice/markov/grammar/est,
      // plus a pick or distribution variable (display-only vars and static math are excluded).
      return ['dice', 'markov', 'grammar', 'est'].some(k => (node[k] || []).length)
        || (node.vars || []).some(v => v.kind === 'pick' || v.kind === 'dist');
    }
    if (term.value === 'broken') {
      // QX-6: this point contains a link whose target id does not exist in the document
      // (the source side of collectLinks().broken, which lists the missing TARGET ids).
      const lk = links || collectLinks();
      return (lk.outgoing[node.id] || []).some(l => lk.broken.includes(l.target));
    }
    // #468: is:empty — a point that reads blank. textForDisplay strips the block prefix and
    // task/ol markers, so a bare `#`, an empty `- [ ]`, or a lone `1.` all count (nothing here).
    if (term.value === 'empty') return !(textForDisplay(node) || '').trim();
    // #468: is:orphan — nothing in the document links TO this point (no backlinks). Reuses the
    // links param already plumbed for is:broken; a title/text match is not a link.
    if (term.value === 'orphan') {
      const lk = links || collectLinks();
      if (term.includeHidden) return !lk.localTargets.has(node.id);
      return !((lk.backlinks[node.id] || []).length);
    }
    // #468: is:duplicate-title — this point's display title collides (case-insensitively) with
    // at least one other point's. The collision Set is a per-search doc-cache (duplicateTitleIds).
    // Scoped to the CURRENT document by design: a title matching across two separate folder docs
    // isn't a "duplicate" in the hygiene sense (that's link/alias territory), so in a cross-doc
    // workspace search this matches nothing outside the active doc — deliberate, not a gap.
    if (term.value === 'duplicate-title') return duplicateTitleIds().has(node.id);
    // to-do-ness is SEQ-AWARE here: a leading keyword recognized in THESE seqs, or a task
    // line. deriveTypeFromText reads the module-global knownStates (the CURRENT doc's), which
    // is wrong for another doc's custom sequence. In-doc, seqs is the current
    // doc's allSequences(); for workspace search
    // it is exact for each doc's own sequences.
    const km = (node.text || '').match(LEAD_WORD_RE);
    // UXP-171: is:held — a point whose leading state sits in its sequence's HELD band (the built-in
    // WAITING, or a custom BLOCKED). Structural (keywordIsHeld reads the held band), seq-agnostic, the
    // analog of is:done. A point with no recognized state keyword is never held.
    if (term.value === 'held') return !!(km && sequenceForKeyword(km[1], seqs)) && keywordIsHeld(km[1], seqs);
    const isTodo = (km && !!sequenceForKeyword(km[1], seqs)) || isTaskFirst(node.text);
    if (!isTodo) return false;
    const done = todoDoneFromText(node.text, seqs);
    return term.value === 'done' ? done : !done;
  }
  if (term.kind === 'state') {
    // a point's sequence status (the leading #KEYWORD) as key:value — state:waiting,
    // state:done. (`status:` is intentionally NOT a synonym: it already means the generic
    // `status` PROPERTY lookup, so reusing it would shadow that.) Seq-aware like is: above:
    // the keyword must be a recognized state in THESE seqs (so a bare #SHOUT that isn't a
    // declared state never matches). The value compares case-insensitively (keywords are
    // stored uppercase).
    const km = (node.text || '').match(LEAD_WORD_RE);
    if (!km || !sequenceForKeyword(km[1], seqs)) return false;
    return km[1].toLowerCase() === term.value;
  }
  if (term.kind === 'priority') {
    // UXP-109: match the org priority marker `[#A]`. parseTodo only reads a priority when the
    // leading keyword is a recognized state, so a non-todo point never matches. Derive the state
    // set from the same seqs termMatchesNode was handed, so search and the live doc agree.
    const states = new Set();
    for (const sq of seqs) for (const st of sq.states) states.add(st);
    const td = parseTodo(node.text || '', states);
    const isTodo = !!td.keyword || isTaskFirst(node.text || '');   // a recognized state or a task line
    // UXP-183: none = a to-do without a priority; any = a to-do WITH one. Both gate on to-do-ness so
    // a bare non-todo line never matches (priority is a todo dimension).
    if (term.value === 'none') return isTodo && !td.priority;
    if (term.value === 'any')  return isTodo && !!td.priority;
    return (td.priority || '') === term.value;
  }
  if (term.kind === 'has') {
    // QX-1: reserved has: words read the node's own arrays BEFORE the property
    // scan, so `has:dice` etc. mean "carries that pill/structure". A user property
    // literally keyed `dice`/`children`/`footnote` still matches via the fall-through,
    // preserving the has:<propkey> contract (a non-empty array wins; else the scan runs).
    const sidecar = HAS_SIDECAR_FIELD[term.value];   // e.g. 'var' -> 'vars'
    if (sidecar && (node[sidecar] || []).length) return true;
    if (term.value === 'children' && (node.children || []).length) return true;
    // "has a footnote" = a marker whose doc-level source is actually WRITTEN, not merely present: an
    // empty, whitespace, or dangling [^x] is not a source, so `#claim -has:footnote` catches an
    // unwritten citation and a sourcing check goes red until the note is filled in.
    if (term.value === 'footnote' && getFnRefs(node.text).some(id => fnIsWritten(root.footnotes, id))) return true;
    // QX-6: link/tag presence. has:link and has:tag are PURE node reads:
    // a link is any [[#id|..]] or [[docId#id|..]] token in the text
    // (the one link grammar, linkTokenRe, #1584); a tag is any hashtag sigil in the
    // link-blanked text (the same rule the #tag matcher and collectTags use, so state
    // keywords like #TODO count, consistent with the model). has:backlink needs the
    // doc-wide index: is any point linking TO this one (same-document; the cross-doc
    // index is CF-4's, not this filter's).
    if (term.value === 'link' && linkTokenRe('i').test(node.text || '')) return true;
    // (the sniff requires a letter before any /, mirroring the tag grammar,
    // so a bare "#1" does not count as carrying a tag, #827)
    // has:tag is deliberately NOT inherited, unlike a `#tag` term. It answers "does this point
    // itself carry a tag", which is what makes `-has:tag` useful for finding untagged points; if it
    // inherited, every descendant of any tagged point would count as tagged and `-has:tag` would
    // return almost nothing. The asymmetry is chosen, not an oversight.
    if (term.value === 'tag' && /(?<![a-zA-Z0-9])#[\d_-]*[a-zA-Z]/.test(tagScanText(node.text))) return true;
    if (term.value === 'backlink') {
      const lk = links || collectLinks();
      if ((lk.backlinks[node.id] || []).length) return true;
    }
    return (node.props || []).some(p => p.key.toLowerCase() === term.value);
  }
  if (term.kind === 'propnum') {
    // QX-4: numeric comparison. Coerce the property's value with Number; a non-finite
    // result (a word, a blank, a date-shaped string) never matches, so cost:>100 quietly
    // skips a point whose cost is "soon" rather than throwing or comparing NaN. Dates belong
    // to due:/start:, so a date string is deliberately not numeric here.
    return (node.props || []).some(p => {
      if (p.key.toLowerCase() !== term.key) return false;
      const n = readNumber(p.val);   // #1733: 1,000, $5 and 1:30 (#1706) compare as they total; a blank is not 0
      if (n === null) return false;
      switch (term.op) {
        case '>':  return n >  term.num;
        case '<':  return n <  term.num;
        case '>=': return n >= term.num;
        case '<=': return n <= term.num;
      }
      return false;
    });
  }
  if (term.kind === 'prop') {
    // UXP-131: a quoted value (key:"a b") matches by CONTAINS (the text-term spirit, and the only
    // sane compare for a spaced/free-text value); the bare key:value form stays exact-equals.
    return (node.props || []).some(p =>
      p.key.toLowerCase() === term.key &&
      (term.contains ? p.val.toLowerCase().includes(term.value) : p.val.toLowerCase() === term.value));
  }
  if (term.kind === 'due' || term.kind === 'start') {
    const prop = (node.props || []).find(p => p.key.toLowerCase() === term.kind);
    if (!prop) return false;
    const ep = parseDueDate(prop.val);
    if (ep === null) return false;
    if (term.op === 'overdue') return ep < dueDateToday();
    if (term.op === 'window') return ep >= dueDateToday() && ep <= term.epochDay;  // QX-2
    if (term.op === '<') return ep < term.epochDay;
    if (term.op === '>') return ep > term.epochDay;
    return ep === term.epochDay;
  }
  if (term.kind === 'var') {
    // QX-3: match the DECLARING point. A declaration has a truthy expr (the same test
    // collectVars uses); a display-only reference pill has an empty expr, so it never matches.
    // Hierarchical on dots (the #tag rule): var:orc matches orc AND orc.hp; an exact
    // dotted name matches only itself. A projecting variable base declares its projected
    // names (varBaseDefsMemo), so var:monsters.orc.hp finds the base.
    const hit = name => { const n = (name || '').toLowerCase(); return n === term.value || n.startsWith(term.value + '.'); };
    return (node.vars || []).some(v => v.expr && hit(v.name))
      || (isVarBase(node) && varBaseDefsMemo(node).some(d => hit(d.name)));
  }
  return searchBlob(node).includes(term.value)
    || (!!node.note && node.note.toLowerCase().includes(term.value));
}

// doc-cache: searchBlob (per-node; see DOC_CACHES) — the text-term haystack,
// stripMd(textForDisplay(n)).toLowerCase(),
// which every text query would otherwise recompute per node per keystroke (~29 ms of the ~29 ms text-query
// cost at 50k). Cached per GENERATION like the other ten: the version check against _varsVer is
// mandatory (CLAUDE.md registry rule) and exitEdit's markDirty() bumps it on every text commit, so
// an edited point re-blobs on the next query. Keyed by NODE OBJECT in a WeakMap, not by id, on
// purpose: workspace search walks FOREIGN docs, and a copied doc keeps its node ids, so an id-keyed
// map could serve one document's text for another's node — object identity cannot collide, and the
// WeakMap lets swapped-out trees garbage-collect. (see resetDocCaches registry)
let _searchBlobVer = -1, _searchBlobs = null;
regDocCache('searchBlob', {});
function searchBlob(node) {
  if (_searchBlobVer !== _varsVer) { _searchBlobs = new WeakMap(); _searchBlobVer = _varsVer; }
  let b = _searchBlobs.get(node);
  if (b === undefined) { b = stripMd(textForDisplay(node)).toLowerCase(); _searchBlobs.set(node, b); }
  return b;
}

// AND of all terms; a negated term must NOT match. Empty term list matches
// nothing (callers gate on the raw query string anyway). Pure given seqs.
function queryMatchesNode(terms, node, seqs = allSequences(), vars, links, ancTagText) {   // vars: see termMatchesNode (#1581)
  if (!terms || !terms.length) return false;
  // QX-5: {kind:'or'} markers split the flat term list into clauses of ANDed terms;
  // the query matches when ANY clause does (OR binds looser than the implicit AND;
  // no grouping). An empty clause (a leading, trailing, or doubled |) is DROPPED,
  // never auto-true, so a stray pipe can never make a query match everything (P4).
  const clauses = [[]];
  for (const t of terms) { if (t.kind === 'or') clauses.push([]); else clauses[clauses.length - 1].push(t); }
  const live = clauses.filter(c => c.length);
  // An 'invalid' term (an unreadable is: filter) kills its whole clause REGARDLESS of neg, and the
  // check sits HERE rather than inside termMatchesNode on purpose: the comparison below is
  // `=== !t.neg`, so a termMatchesNode-side `return false` would make `-is:blocked` read
  // false === !true → TRUE and match every point in the document. A typo must never WIDEN a query.
  // Same rule as the dropped empty clause above: never auto-true (P4). An OR clause is explicitly
  // independent, so `is:blocked | #urgent` still answers with the #urgent side; a dead clause only
  // takes its own conjunction down with it.
  return live.length > 0 && live.some(c => c.every(t => t.kind !== 'invalid' && termMatchesNode(t, node, seqs, vars, links, ancTagText) === !t.neg));
}
