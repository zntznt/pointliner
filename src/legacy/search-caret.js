

// ══════════════════════════ DOMAIN: Search & caret ══════════════════════════
// ─── search ───────────────────────────────────────────────────────────────────
// The search box speaks a small operator language (UXP-20-routed: operators over
// the EXISTING vocabulary, no new sigil — `#` is the hashtag sigil, `-`/quotes are
// the universal search convention, `is:` is one new field-prefix pattern):
//   word word   every term must match (AND)
//   "a b"       exact phrase
//   #tag        point carries the tag (word-anchored, mirrors collectTags; the
//               #KEYWORD state form is hashtag-shaped, so #todo / #waiting filter
//               by state for free)
//   is:todo     open to-do   ·  is:done  finished to-do  ·  is:note  has a note
//   -term       negation — works on any term form (-word, -#tag, -is:done, -"a b")
//   a b | c d   OR between clauses (QX-5): a standalone spaced `|` splits the query
//               into clauses; terms inside a clause AND, and the query matches when
//               ANY clause does. No grouping (parens deferred until real queries
//               demand them). `|` reuses the app's own alternation glyph ({a|b},
//               sequence declarations, tables), not a new sigil.
// Anything malformed (lone -, #non-word, a glued a|b) stays a literal text term — the
// same invalid-body escape hatch as {…} shorthand, so a query never silently matches
// everything (an empty OR clause is dropped, same rule).
// EXCEPT `is:`, which is a RESERVED, CLOSED namespace — the two prop arms below carve it
// out explicitly, so an `is:` token the closed set rejects has no second reading. It is
// unambiguously a mistake, not prose (the {oracle}-with-no-argument shape: the keyword
// committed, so the tail is what went wrong). It
// parses {kind:'invalid'}, which matches nothing at every consumer of this one funnel
// (search box, {query}/{count}/{roll}, query bases, folder pills, cross-doc search) and
// carries a reason for the surfaces that can show one (searchTermProblems).

// The search-operator vocabulary — SINGLE-SOURCED here so the parser and the picker's
// completion can never drift. SEARCH_IS_VALUES is the one canonical is: list: the
// parser's regex below is BUILT from it, so adding a value makes it parseable and
// completable in the same edit (structural, not test-guarded). The other three arrays
// are completion's curated subsets of arms whose parser grammar is intentionally wider
// (priority accepts any letter; the date arm also parses ISO dates and </> prefixes),
// so they cannot BE the parser source — a two-directional drift test pins each against
// its arm instead (#736).
const SEARCH_IS_VALUES = ['done','todo','note','failing','passing','scheduled','unscheduled',
  'overdue','held','pill','random','leaf','parent','collapsed','expanded','broken','empty',
  'orphan','duplicate-title','recently-edited'];
const SEARCH_IS_RE = new RegExp('^is:(' + SEARCH_IS_VALUES.join('|') + ')$', 'i');
const SEARCH_FIELDS = ['is:','due:','start:','has:','state:','priority:','var:'];
const SEARCH_DATE_VALUES = ['today','tomorrow','overdue','week','month'];
const SEARCH_PRIORITY_VALUES = ['a','b','c','none','any'];

// Parse a query string into terms: [{neg, kind:'text'|'tag'|'is', value}].
// Values are lowercased (search is case-insensitive throughout). Pure.
// QX-1: the artifact sidecar arrays (mkNode), and the has:<word> -> field map
// (`var` reads `vars`; every other word is its own field). Pruned on exitEdit, so a
// non-empty array means a live pill. Shared by is:pill/is:random and has:<sidecar>.
const SIDECAR_KEYS = ['dice', 'markov', 'math', 'grammar', 'est', 'vars', 'seq', 'query'];   // #589: query pills count as pills
const HAS_SIDECAR_FIELD = { dice: 'dice', markov: 'markov', math: 'math', grammar: 'grammar', est: 'est', var: 'vars', seq: 'seq', query: 'query' };   // #589: has:query

function parseSearchQuery(q) {
  const terms = [];
  // UXP-131: `key:"a b"` / `key:'a b'` is one token (a spaced property value), captured BEFORE the
  // bare quoted-phrase and the whitespace-token arms so its interior space isn't split. Groups:
  //   m[2] key of a quoted key:value · m[3] its quoted value · m[4] a bare "phrase" · m[5] a \S+ word
  const re = /(-)?(?:([\w][\w-]*):(?:"([^"]*)"|'([^']*)')|"([^"]*)"|(\S+))/g;
  let m;
  while ((m = re.exec(q || '')) !== null) {
    const neg = !!m[1];
    if (m[2] !== undefined) {                       // key:"value with spaces" — a contains prop filter
      const val = (m[3] !== undefined ? m[3] : m[4]) || '';
      const key = m[2].toLowerCase();
      // is: is reserved, never a prop. No member of the closed set holds a space or a quote, so a
      // QUOTED is: value can never be valid — it is the invalid arm's twin, not a text term. An
      // EMPTY one (is:"") is incomplete rather than wrong, so it keeps the literal escape hatch.
      if (key === 'is') {
        terms.push(val ? { neg, kind: 'invalid', field: 'is', value: val.toLowerCase(), raw: (m[2] + ':' + val).toLowerCase() }
                       : { neg, kind: 'text', value: (m[2] + ':').toLowerCase() });
        continue;
      }
      terms.push({ neg, kind: 'prop', key, value: val.toLowerCase(), contains: true });
      continue;
    }
    if (m[5] !== undefined) {                        // bare quoted phrase (spaces kept)
      if (m[5]) terms.push({ neg, kind: 'text', value: m[5].toLowerCase() });
      continue;
    }
    const tok = m[6];
    // QX-5: a standalone spaced `|` is the OR separator. Only the bare token: a glued
    // a|b, a negated -|, and a quoted "|" all stay literal text (the escape hatch).
    if (tok === '|' && !neg) { terms.push({ kind: 'or' }); continue; }
    let t;
    // The first segment needs a letter (mdInline/collectTags lockstep), so a
    // "#1" query is a literal text search, matching the "#1 priority" prose it does not tag (#827).
    if ((t = tok.match(/^#((?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*)$/)) && t[1].length <= 512) terms.push({ neg, kind: 'tag',  value: t[1].toLowerCase() });
    // a >512-char "#tag" (never a real hashtag) falls through to a text term, so termMatchesNode
    // never feeds it to `new RegExp('...#'+value+'...')` — a ~32k tag exceeds V8's regex program
    // limit and throws mid-render(). The `else if` chain below
    // catches the fall-through; an over-long token becomes a plain text search, which is harmless.
    else if ((t = tok.match(SEARCH_IS_RE)))                    terms.push({ neg, kind: 'is',   value: t[1].toLowerCase() }); // built from SEARCH_IS_VALUES — one source for parser + completion
    // A committed-but-unreadable is: token (see the header note). A BARE `is:` stays a text term:
    // that is a half-typed query, incomplete rather than wrong, and it must not accuse the user
    // mid-keystroke. Placed right after the canonical arm; no later arm can claim an `is:` token
    // anyway (both prop arms exclude the key by name), so this only ever catches the fall-through.
    else if (/^is:.+$/i.test(tok))                             terms.push({ neg, kind: 'invalid', field: 'is', value: tok.slice(3).toLowerCase(), raw: tok.toLowerCase() });
    else if ((t = tok.match(/^has:([\w][\w-]*)$/i)))            terms.push({ neg, kind: 'has',  value: t[1].toLowerCase() });
    else if ((t = tok.match(/^(due|start):(.+)$/i))) {
      // due:today  due:overdue  due:YYYY-MM-DD  due:<date  due:>date — and the
      // same forms for start: (date-aware extensions of key:value, one per key).
      const kind = t[1].toLowerCase();           // 'due' | 'start'
      const raw = t[2]; let op = '=', dval = raw;
      if (raw[0] === '<') { op = '<'; dval = raw.slice(1); }
      else if (raw[0] === '>') { op = '>'; dval = raw.slice(1); }
      const lc = dval.toLowerCase();
      if (lc === 'overdue') { terms.push({ neg, kind, op: 'overdue' }); }
      // QX-2: forward relative windows (this week / month). op:'window' matches a
      // date from today through today+N inclusive. A recorded value-vocabulary growth of
      // the date arm (no new sigil), reusing the epoch-day machinery. `< / >` don't apply.
      else if ((lc === 'week' || lc === 'month') && op === '=') { const cal = activeCalendar(), tod = dueDateToday(cal); terms.push({ neg, kind, op: 'window', epochDay: tod + dueWindowDays(lc, cal, tod) }); }
      // A value parseDueDate rejects parses invalid (the field is as reserved as is:), so
      // queryMatchesNode's hard-false guard (negation included) makes it match nothing honestly,
      // and searchTermProblems says why (UXP-233).
      // The value keeps its < / > bound. dateStillTyping needs it (a bound rules out the window
      // words, so `<week` is final and wrong where a bare `week` is still in flight), and the
      // message should echo back what the user actually typed.
      else { const ep = parseDueDate(dval); if (ep !== null) terms.push({ neg, kind, op, epochDay: ep }); else terms.push({ neg, kind: 'invalid', field: kind, value: (op === '=' ? '' : op) + dval.toLowerCase(), raw: tok.toLowerCase() }); }
    }
    else if ((t = tok.match(/^state:([\w][\w-]*)$/i))) terms.push({ neg, kind: 'state', value: t[1].toLowerCase() });
    // UXP-109: priority:A filters org priorities (a settable-but-unqueryable dimension). A single
    // letter, case-insensitive, stored uppercase like the [#A] marker. UXP-183: also priority:none
    // (a to-do with a state but NO [#A]) and priority:any (a to-do WITH one), the presence/absence
    // axis mirroring is:scheduled/is:unscheduled. Placed before the generic prop arm. (UXP-190: there
    // is NO has:priority synonym — has:priority would fall through to the property scan, matching a
    // point with a property literally keyed "priority", not a [#A] marker.)
    else if ((t = tok.match(/^priority:(none|any)$/i))) terms.push({ neg, kind: 'priority', value: t[1].toLowerCase() });
    else if ((t = tok.match(/^priority:([A-Za-z])$/i))) terms.push({ neg, kind: 'priority', value: t[1].toUpperCase() });
    // QX-3: var:NAME finds the point that DECLARES variable NAME (not reference pills).
    // Before the generic prop arm (like priority:) so `var` is not a free-form key:value.
    // Dots admitted for variable-base projections (var:orc.hp, var:monsters.orc.hp) —
    // and a bare var:orc matches every projected orc.* name, the tag-hierarchy rule.
    else if ((t = tok.match(/^var:([\w][\w.-]*)$/i))) terms.push({ neg, kind: 'var', value: t[1].toLowerCase() });
    // QX-4: numeric comparison on any own property (cost:>100). key:value is EXACT-only,
    // so a `>N` value does not fit the generic prop arm below.
    // The two-char ops (>=|<=) MUST precede (>|<) so >= wins
    // longest-match. Value is a signed decimal; a non-`is` key. Placed before the generic prop
    // arm so cost:>100 is a numeric compare, not a (failing) exact key:value.
    else if ((t = tok.match(/^([\w][\w-]*):(>=|<=|>|<)(-?\d+(?:\.\d+)?)$/)) && t[1].toLowerCase() !== 'is')
      terms.push({ neg, kind: 'propnum', key: t[1].toLowerCase(), op: t[2], num: parseFloat(t[3]) });
    else if ((t = tok.match(/^([\w][\w-]*):([\w][\w-]*)$/)) && t[1].toLowerCase() !== 'is') terms.push({ neg, kind: 'prop', key: t[1].toLowerCase(), value: t[2].toLowerCase() });
    else terms.push({ neg, kind: 'text', value: tok.toLowerCase() });
  }
  return terms;
}

// The words people reach for that are NOT is: values, each mapped to the one that is. Curated,
// not computed: `blocked` and `held` share no characters, so no edit-distance metric could ever
// connect them — the same reason braceAttemptReason's NEAR_MISS map is hand-written. Keep the
// values inside the is: family; a cross-field suggestion (state:, has:) is decided per rank below.
const SEARCH_IS_NEAR = {
  blocked:'held', waiting:'held', stalled:'held', paused:'held', onhold:'held',
  next:'todo', open:'todo', active:'todo', unchecked:'todo', incomplete:'todo',
  complete:'done', completed:'done', finished:'done', closed:'done', checked:'done',
  late:'overdue',
};

// dateStillTyping(value) — is this date value a PREFIX of something valid, i.e. is the user still
// on their way there? The `is:` half of this (UXP-232's sibling) gets the same question answered by
// a plain startsWith over a closed list; a date needs its own predicate only because its valid
// forms are shaped rather than enumerated.
//
// The date vocabulary is closed (see parseDueDate): the five words, today±N, and a Y-M-D date,
// each optionally behind < or >. This is the shape half of the is: prefix rule. Pure.
const SEARCH_DATE_WORDS = ['today', 'tomorrow', 'overdue', 'week', 'month'];
function dateStillTyping(value) {
  let v = String(value || '').toLowerCase();
  const bound = v[0] === '<' || v[0] === '>';
  if (bound) v = v.slice(1);
  if (!v) return true;                                          // `due:` or `due:<` — nothing typed yet
  // A bound narrows what can still be reached: week and month are WINDOWS, and the parser takes
  // them only at op '=', so `due:<week` can never become valid however much more you type.
  const words = bound ? SEARCH_DATE_WORDS.filter(w => w !== 'week' && w !== 'month') : SEARCH_DATE_WORDS;
  if (words.some(w => w.startsWith(v))) return true;             // t, to, tod, toda…
  if (/^today[+-]?\d*$/.test(v)) return true;                   // today+ on its way to today+2
  if (/^\d{0,4}(-\d{0,2}(-\d{0,2})?)?$/.test(v)) return true;   // 2026, 2026-0, 2026-07-
  return false;                                                  // can never become a date
}

// searchTermProblems(terms, opts) — why an unreadable filter matches nothing, one entry per
// distinct offending token. This is the MESSAGE half, split from the parse half on purpose:
// parsing is honest IMMEDIATELY (an unreadable filter matches nothing, always), while the message
// waits until the value can no longer become valid. That split is what keeps a half-typed `is:tod`
// from accusing the user on every keystroke of `is:todo`, without ever letting the MATCH lie.
//   opts.states — the doc's live sequence states (knownStates()); enables the exact answer.
//   opts.typing — the caller is a live input, so stay silent while the value is still a prefix of
//                 a real one. Committed text (a pill in a document) omits it and always reports.
// Pure + Node-testable. User-facing copy: AP punctuation, no em dashes.
function searchTermProblems(terms, opts) {
  opts = opts || {};
  const states = (opts.states || []).map(s => String(s).toLowerCase());
  const out = [], seen = new Set();
  let saidBracket = false;
  // While TYPING, an unclosed `(` is probably a group still being written, so say nothing yet — the
  // same courtesy the is:/due: arms extend to a value still growing toward a real one. Once the
  // brackets balance ACROSS the query while a single term is still unbalanced, the whitespace split
  // has happened and it is a finished grouping attempt: `(has:owner | #x)` balances overall and
  // leaves `(has:owner` and `#x)` behind. A committed pill passes no `typing` flag and is told at once.
  const bracketText = (terms || []).filter(t => t.kind === 'text').map(t => String(t.value || '')).join(' ');
  const groupStillOpen = (bracketText.match(/\(/g) || []).length !== (bracketText.match(/\)/g) || []).length;
  for (const t of terms || []) {
    // #1367: a GROUPING attempt. Brackets carry no meaning in a search, so the whitespace split turns
    // `(has:owner | #x)` into the TEXT terms `(has:owner` and `#x)` and searches for those literally
    // — a confident 0 where the writer meant 3. The tell is an UNBALANCED paren inside one term,
    // which is exactly what that split leaves behind; a BALANCED `(a)` stays one term and is a
    // legitimate literal search for that text, so it is left alone. Advisory like every entry here:
    // callers surface these only when the query matched nothing, so a bracket search that DOES match
    // is never second-guessed. There is no expressive gap being papered over — a negated compound is
    // already writable by distributing (`is:todo -has:owner | is:todo -#x`), which is what this says.
    if (t.kind === 'text' && !saidBracket) {
      const v0 = String(t.value || '');
      if ((v0.match(/\(/g) || []).length !== (v0.match(/\)/g) || []).length) {
        if (opts.typing && groupStillOpen) continue;
        saidBracket = true;
        out.push({ raw: v0, value: v0, field: 'group',
          message: 'Round brackets do not group a search, so “' + v0 + '” was looked for as plain text. '
            + 'Write each alternative out in full instead, like is:todo -has:owner | is:todo -#x.' });
      }
      continue;
    }
    if (t.kind !== 'invalid') continue;
    const v = t.value || '';
    // UXP-233: the date fields answer the same two questions with their own vocabulary. Same
    // typing rule, same shape of sentence, so a user who has met one has met both.
    if (t.field === 'due' || t.field === 'start') {
      if (seen.has(t.field + ':' + v)) continue;
      if (opts.typing && dateStillTyping(v)) continue;
      seen.add(t.field + ':' + v);
      out.push({ raw: t.raw || (t.field + ':' + v), value: v, field: t.field,
        message: t.field + ':' + v + ' is not a date this app can read, so it matches nothing. '
          + 'Try ' + t.field + ':today, tomorrow, overdue, week or month, a date like '
          + t.field + ':2026-07-25, or a shift like ' + t.field + ':today+7. '
          + 'Put < or > in front to mean before or after.' });
      continue;
    }
    if (t.field !== 'is') continue;
    if (seen.has(v)) continue;
    const prefixOf = SEARCH_IS_VALUES.find(x => x.startsWith(v));
    if (opts.typing && prefixOf) continue;                 // still growing toward a real value
    seen.add(v);
    let fix;
    // Rank 1 outranks the alias map because it is EXACT: with a real BLOCKED state in the
    // document, state:blocked returns the user's actual rows while is:held returns a superset.
    if (states.includes(v)) fix = 'Try state:' + v + ', the sequence state by that name'
      + (SEARCH_IS_NEAR[v] ? ', or is:' + SEARCH_IS_NEAR[v] + ' for the whole held band.' : '.');
    else if (SEARCH_IS_NEAR[v]) fix = 'Try is:' + SEARCH_IS_NEAR[v] + '.';
    else if (prefixOf) fix = 'Did you mean is:' + prefixOf + '?';
    else fix = 'Try is:todo, is:done or is:overdue. The search legend lists every one of them.';
    out.push({ raw: t.raw || ('is:' + v), value: v,
      message: 'is:' + v + ' is not a filter this app knows, so it matches nothing. ' + fix });
  }
  return out;
}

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

// queryRows(expr, rootNode, hostId, cap) — the shared query-to-rows core: run a search
// STRING over a tree and return the matching points as [{id, title}], capped, excluding
// the host point (a query never lists itself). Pure and Node-testable, reusing
// parseSearchQuery/queryMatchesNode verbatim, so the query pill and the future "bases as
// queries" view sit on ONE core (renderings of the live data, never a stored view). The
// caller passes the doc-wide context (seqs/vars/links) it already has; here they default
// to the explicit-root collectors so the core is a pure function of its tree argument.
// Returns { rows, total, truncated }: rows is the capped slice, total the full count.
const QUERY_ROW_CAP = 10;
// Resolve any embedded {…} in a search expr so a query ARGUMENT can be dynamic — {count: {status}},
// {roll: {tagvar}}, {query: is:{state}} — the same composability the rest of the engine has. The
// `, document`/`, folder` scope words sit OUTSIDE the braces and stay literal. Cheap guard: a literal
// expr (the overwhelming majority, and every search-box query) skips the expander entirely. Pure
// function of its root — collectRules/collectVars take the optional rootNode.
function resolveSearchExpr(expr, rootNode) {
  if (!expr || expr.indexOf('{') < 0) return expr;
  return expandTemplate(expr, { rules: collectRules(rootNode), vars: collectVars(rootNode), depth: 0, stack: [] });
}
function queryRows(expr, rootNode, hostId, cap = QUERY_ROW_CAP) {
  expr = resolveSearchExpr(expr, rootNode);   // a dynamic {…} argument resolves before the search
  const terms = parseSearchQuery(expr || '');
  if (!terms.length) return { rows: [], total: 0, truncated: false };
  const seqs = allSequences(rootNode);
  const needsCtx = terms.some(t => t.kind === 'is');
  const vars = needsCtx ? collectVars(rootNode) : undefined;
  const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
  const links = needsLinks ? collectLinks(rootNode) : undefined;
  const rows = [];
  let total = 0;
  // Tag inheritance: accumulate one level per descent (O(1) per node) rather than deriving the
  // chain per node (O(depth)) -- this walk is in the search hot path. States are stripped so an
  // ancestor's #WAITING never reaches its subtree.
  const tagStates = knownStates(rootNode);
  (function walk(n, anc) {
    for (const c of (n.children || [])) {
      if (c.id !== hostId && queryMatchesNode(terms, c, seqs, vars, links, anc)) {
        total++;
        if (rows.length < cap) rows.push({ id: c.id, title: stripMd(textForDisplay(c)) || '(untitled)' });
      }
      walk(c, extendAncTagText(anc, c.text, tagStates));
    }
  })(rootNode, '');
  return { rows, total, truncated: total > rows.length };
}

// {roll: <search-query>} — pick ONE random point matching the query, returned as its title
// text (the generative twin of the queryRows link list). Reuses the same pure walk + match, but
// collects ALL matches (uncapped, so the pick is fair, not biased to the first QUERY_ROW_CAP) and
// picks one via Math.random (the engine's RNG, seedable in tests). Scope is whatever rootNode it's
// handed — resolveBrace passes cookieNode (the current point's subtree) so `{roll: is:todo}` is
// local; a `#tag` in the query still reaches wherever that tag lives within scope. Pure + node-based
// (no DOM), so Node-testable like queryRows. Returns '' on no match (a visible empty, never a throw).
// queryCountIn(expr, scope) — count the points matching a search among `scope`'s
// DESCENDANTS (the scope point itself is excluded, matching the child-rollup family's
// "over this point and its children" reading; full depth because a search is naturally
// recursive). Unlike a queryRows walk rooted at the scope, sequences and variables are
// DOC-WIDE (optional params for tests): a custom #STATE or variable declared elsewhere
// in the document still drives the match. The F5-lite engine behind count("query") in
// checks and math pills (see expandAggExpr). Pure when seqs/vars are passed.
// queryReduce(fn, expr, prop, scope) — reduce a property over a LIVE query set (SR-8 / #877),
// the generalization of count("query"): sum/avg/min/max the `prop` of every point in `scope`'s
// subtree that matches the search `expr`. Reuses the shared collectScoped fold (whole subtree,
// the query itself is the filter), the queryMatchesNode predicate, childPropNumber's numeric
// coercion, and reduceAgg's identity semantics. count ignores `prop` (it is a cardinality of
// MATCHES, mirroring count("query")); the other reducers count only matches whose prop is a
// number. Empty query / empty scope → the reducer's identity (0, or ±∞ for min/max), silent
// like count("query") — an empty match is a valid dynamic answer here, not a typo signal. Pure
// when seqs/vars are passed.
function queryReduce(fn, expr, prop, scope, seqs = allSequences(), vars = collectVars()) {
  const terms = parseSearchQuery(expr || '');
  if (!terms.length || !scope) return reduceAgg(fn, []);
  const matches = collectScoped(scope, Infinity).filter(c => queryMatchesNode(terms, c, seqs, vars));
  if (fn === 'count') return matches.length;
  const vals = [];
  for (const c of matches) { const v = childPropNumber(c, prop); if (v !== null) vals.push(v); }
  return reduceAgg(fn, vals);
}
// The live-document door to queryReduce for expandAggExpr's pills. A doc-wide reducer walks every
// point (~20 ms at 5k), and each math pill re-expands on every render, so 50 such pills cost ~1 s a
// pass. Memoized per (scope point, fn, query, prop) on _varsVer, the signal queryRowsMemo and
// qbaseModel use: any edit bumps it, so a result never outlives the document state it was read from.
let _qrMemo = new Map(), _qrVer = -1; // doc-cache: qrMemo (see DOC_CACHES)
regDocCache('qrMemo', { reset: () => _qrMemo.clear() });
function queryReduceMemo(fn, expr, prop, scope) {
  // Inside a check the answer is contextual: a check that reaches a check already being evaluated
  // reads 'error' for it, so `count("is:failing", document)` differs per asking check. Never shared.
  if (!scope || _evalCheckActive.size) return queryReduce(fn, expr, prop, scope);
  if (_qrVer !== _varsVer) { _qrMemo.clear(); _qrVer = _varsVer; }
  let per = _qrMemo.get(scope);
  if (!per) _qrMemo.set(scope, per = new Map());
  const k = fn + '\x00' + (expr || '') + '\x00' + (prop || '');
  if (!per.has(k)) per.set(k, queryReduce(fn, expr, prop, scope));
  return per.get(k);
}
// count("query"): the cardinality form, a thin delegate to the general reducer.
function queryCountIn(expr, scope, seqs = allSequences(), vars = collectVars()) {
  return queryReduce('count', expr, null, scope, seqs, vars);
}

// 4c (cross-document-direction.md): the FOLDER-scoped reducer behind {= sum("query", prop,
// folder)} and {= count("query", folder)}. Walks every doc in the reading set (own doc LIVE,
// others as saved — wsAllDocRoots) with PER-DOC context, the searchWorkspace model: a doc's own
// sequences/vars drive its is:done / is:failing, its own link index drives is:broken. Memoized
// on (workspaceIndex.gen, _varsVer) — the folder walk is 1.5–31 ms measured, so it must never
// run per render pass: a foreign change bumps gen (rescan / refresh-on-save), an own-doc edit
// bumps _varsVer, everything else is a map hit. Cleared in resetDocCaches on doc swap.
let _qrfMemo = new Map(), _qrfGen = -1, _qrfVer = -1; // doc-cache: qrfMemo (see DOC_CACHES)
regDocCache('qrfMemo', { reset: () => _qrfMemo.clear() });
function queryReduceFolder(fn, expr, prop) {
  const gen = workspaceIndex?.gen || 0;
  if (gen !== _qrfGen || _varsVer !== _qrfVer) { _qrfMemo.clear(); _qrfGen = gen; _qrfVer = _varsVer; }
  const k = fn + '\x00' + (expr || '') + '\x00' + (prop || '');
  if (_qrfMemo.has(k)) return _qrfMemo.get(k);
  const terms = parseSearchQuery(expr || '');
  let v;
  if (!terms.length) v = reduceAgg(fn, []);
  else {
    const needsCtx = terms.some(t => t.kind === 'is');
    const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
    const vals = []; let count = 0;
    for (const [, r] of wsAllDocRoots()) {
      if (!r) continue;
      const seqs = allSequences(r);
      const vars = needsCtx ? collectVars(r) : undefined;
      const links = needsLinks ? collectLinks(r) : undefined;
      const tagStates = knownStates(r);
      (function walk(n, anc) {
        for (const c of (n.children || [])) {
          if (queryMatchesNode(terms, c, seqs, vars, links, anc)) {
            if (fn === 'count') count++;
            else { const pv = childPropNumber(c, prop); if (pv !== null) vals.push(pv); }
          }
          walk(c, extendAncTagText(anc, c.text, tagStates));
        }
      })(r, '');
    }
    v = fn === 'count' ? count : reduceAgg(fn, vals);
  }
  _qrfMemo.set(k, v);
  return v;
}

// 4c: folder-scoped query ROWS — queryRows run over every doc in the reading set (own live,
// others as saved), merged in folder order, each row carrying its docId so the pill can
// navigate cross-doc. Same cap/truncation contract as queryRows (per-doc context computed
// inside it). Memoized like queryReduceFolder, same invalidation pair.
let _qpfMemo = new Map(), _qpfGen = -1, _qpfVer = -1; // doc-cache: qpfMemo (see DOC_CACHES)
regDocCache('qpfMemo', { reset: () => _qpfMemo.clear() });
function queryRowsFolder(expr, hostId, cap = QUERY_ROW_CAP) {
  const gen = workspaceIndex?.gen || 0;
  if (gen !== _qpfGen || _varsVer !== _qpfVer) { _qpfMemo.clear(); _qpfGen = gen; _qpfVer = _varsVer; }
  const k = (expr || '') + '\x00' + (hostId || '') + '\x00' + cap;
  if (_qpfMemo.has(k)) return _qpfMemo.get(k);
  const rows = []; let total = 0;
  for (const [docId, r] of wsAllDocRoots()) {
    if (!r) continue;
    const res = queryRows(expr, r, hostId, cap);
    total += res.total;
    for (const row of res.rows) if (rows.length < cap) rows.push({ ...row, docId });
  }
  const out = { rows, total, truncated: total > rows.length };
  _qpfMemo.set(k, out);
  return out;
}

// #558: the {roll: query} payoff should read as fiction, not as its own database key.
// A `#npc` in the query is plumbing, so strip it from the drawn point's text — but ONLY
// the tags the query itself asked for; any OTHER hashtag on the point stays (it can carry
// signal). Mirrors termMatchesNode's tag rule (word-anchored, hierarchical: a `#thread`
// query strips `#thread` AND `#thread/torn-letter`), negated tags left alone (a `-#done`
// query never rolls a #done point anyway). Pure; collapses the whitespace a removed tag
// leaves. Non-tag queries (is:, key:value, words) pass through untouched.
function stripQueryTags(text, terms) {
  let out = text;
  for (const t of terms) {
    if (t.kind !== 'tag' || t.neg) continue;
    const esc = t.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // strip `#tag` and any nested `#tag/sub`, word-anchored on the left like the matcher
    out = out.replace(new RegExp('(?<![a-zA-Z0-9])#' + esc + '(?:\\/[\\w-]+)*(?![\\w-])', 'gi'), '');
  }
  return out.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
}

// pickFromQuery(expr, rootNode, hostId, ctxRoot) — pick one matching point title.
// `rootNode` is the SCOPE (the walk visits its descendants, never itself); `hostId` excludes a
// single node so a pill can't pick itself. `ctxRoot` is where the sequences/variables/links that
// resolve `is:` terms are read from, and it defaults to the scope so every existing caller is
// unchanged. A SCOPED caller passes the document root, matching queryCountIn's convention
// (`queryCountIn(expr, scope, seqs = allSequences(), vars = collectVars())`): scope the walk, keep
// the context document-wide. Without it a subtree-scoped {roll: is:todo} would stop matching the
// moment its custom sequence or variable was declared outside that subtree.
// The one-line label a roll shows for a picked point: its TITLE, not its source. stripMd already drops
// promoted [[…]] pill/prop tokens; also blank RAW {…} pill/prop source (innermost-out) so a result
// frozen at load time — before the picked point's {prop …}/{2d6} tokenised — reads as the clean title
// instead of leaking braces.
function rollLabel(node, terms) {
  let t = stripMd(textForDisplay(node));
  let prev; do { prev = t; t = t.replace(/\{[^{}]*\}/g, ''); } while (t !== prev);
  return stripQueryTags(t, terms).replace(/\s+/g, ' ').trim() || '(untitled)';
}
function pickFromQuery(expr, rootNode, hostId, ctxRoot = rootNode) {
  return pickOneHit(queryHits(expr, rootNode, hostId, ctxRoot));
}
// #899: the POOL behind a roll, split out of pickFromQuery so the draw is testable without
// sampling: the walk is deterministic, only the final index is random. It keeps the exact
// roll semantics (host exclusion, ancestor tag inheritance,
// stripQueryTags on the payoff). Returns [] on an unreadable/empty query. Pure.
function queryHits(expr, rootNode, hostId, ctxRoot = rootNode) {
  expr = resolveSearchExpr(expr, ctxRoot);   // {roll: {tagvar}} — resolve the dynamic argument first
  const terms = parseSearchQuery(expr || '');
  if (!terms.length || !rootNode) return [];
  const seqs = allSequences(ctxRoot);
  const needsCtx = terms.some(t => t.kind === 'is');
  const vars = needsCtx ? collectVars(ctxRoot) : undefined;
  const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
  const links = needsLinks ? collectLinks(ctxRoot) : undefined;
  const hits = [];
  const tagStates = knownStates(rootNode);
  // #1237: a roll picks tagged POINTS, not the detail lines nested under them. Tag inheritance (a
  // container's tag reaching its subtree) is right for search/count, but for a draw it would put a
  // character's "debt: ..." child in the {roll: #character} pool. So skip a match that is BOTH nested
  // under another match AND matched only by inheritance (it fails the same query with no ancestor
  // tags — a container's own tag echoing into its contents). A match on the point's OWN text is kept
  // (a nested todo under a todo), and a match whose container is NOT itself a hit is kept
  // ({roll: #project is:todo} — the heading is not is:todo), so inherited cross-tag rolls still work.
  (function walk(n, anc, underHit) {
    for (const c of (n.children || [])) {
      let hit = c.id !== hostId && queryMatchesNode(terms, c, seqs, vars, links, anc);
      if (hit && underHit && !queryMatchesNode(terms, c, seqs, vars, links, '')) hit = false;
      if (hit) hits.push(rollLabel(c, terms));
      walk(c, extendAncTagText(anc, c.text, tagStates), underHit || hit);
    }
  })(rootNode, '', false);
  return hits;
}
function pickOneHit(hits) {
  return hits.length ? hits[Math.floor(srand() * hits.length)] : '';   // #1243: a roll picks on-action -> session-seeded
}
// #1659: {roll N: …} deals N DISTINCT hits (no repeats), capped at the pool, joined the way a
// counted shuffle deal joins. N = 1 is exactly pickOneHit, so the plain roll's draw is unchanged.
function dealHits(hits, n = 1) {
  if (n <= 1) return pickOneHit(hits);
  return shuffledIndices(hits.length, srand).slice(0, n).map(i => hits[i]).join(' ');
}

// #899: the FOLDER-scoped pool behind {roll folder: <query>} — the generative member of the 4c
// family, joining queryReduceFolder (the reducers) and queryRowsFolder (the query pill). Same
// reading set and the same PER-DOC context rule: wsAllDocRoots substitutes the LIVE root for the
// own document and hands the retained as-saved tree for every other, and each doc's own
// sequences / variables / link index resolve ITS `is:` terms (queryHits computes them from the
// ctxRoot it is given). hostId still excludes the pill's own point, which lives in the own doc.
//
// DELIBERATELY NOT MEMOIZED, unlike its two siblings. They memoize because they are read on every
// render pass; the roll branch is not — resolveBrace's roll arm runs at PROMOTION and at re-roll
// only (see the withHostScope comment), never during a render. And a memo over a random draw would
// freeze the re-roll, which is the whole point of the pill. The folder walk costs 1.5–31 ms
// measured, which is a click, not a frame.
function queryHitsFolder(expr, hostId) {
  const hits = [];
  for (const [, r] of wsAllDocRoots()) {
    if (!r) continue;
    for (const h of queryHits(expr, r, hostId, r)) hits.push(h);
  }
  return hits;
}

// queryTableRows(expr, cols, rootNode, hostId, cap) — the query-base row engine
// (QP-2; see bases-direction §4). Same walk +
// match as queryRows, but each matched point is PROJECTED into cells, one per
// column. cols is [{name, field}] where field is:
//   'title'    -> a plain [[#id]] link token (live title + navigation; a text-
//                 reference token with NO sidecar, so it is safe inside a foreign
//                 cell — the base-views-vision §0.1 rule)
//   '<key>'    -> that property's raw value string
//   '= expr'   -> evalMath over the ROW's point (own numeric props overlay the doc
//                 vars, evalCheck-style; child rollups via expandAggExpr), resolved
//                 HERE to an inert formatted string so nothing downstream consults
//                 the host base's sidecars (§0.1). Errors surface as '#ERR' (P4).
// Returns { header, rows: [{id, cells}], total, truncated }. Pure.
// scope 'siblings' (table-view-proposal.md slice 1): the rows are the points beside the host in its own
// list, one level deep (the `children` depth of UXP-159, relative to the host so a duplicated section
// keeps reading its own list). There an empty search means every point of the list.
function queryTableRows(expr, cols, rootNode, hostId, cap = 100, scope) {
  const colList = qbaseColList(cols);
  const header = colList.map(c => (c.name || c.field).trim());
  const terms = parseSearchQuery(expr || '');
  const siblings = scope === 'siblings';
  if ((!terms.length && !siblings) || !colList.length) return { header, rows: [], total: 0, truncated: false };
  const seqs = allSequences(rootNode);
  const vars = collectVars(rootNode);   // '=' columns need it regardless of the query
  const needsLinks = terms.some(tm => (tm.kind === 'is' && (tm.value === 'broken' || tm.value === 'orphan')) || (tm.kind === 'has' && tm.value === 'backlink'));
  const links = needsLinks ? collectLinks(rootNode) : undefined;
  const project = (n, field, fmt) => {
    const f = field.trim();
    if (f === 'title') return `[[#${n.id}]]`;
    if (f[0] === '=') {
      const src = f.slice(1).trim();
      const scope = Object.assign(Object.create(null), vars, nodePropVars(n));   // dates join as epoch-days (#1657)
      const v = evalMath(expandAggExpr(src, n), scope);
      return v === null ? '#ERR' : formatMathDisplay(v, src, rollupFmt(n, src, fmt || null));   // #1707: the column's own format wins, as a pill's does
    }
    const key = f.toLowerCase();
    const p = (n.props || []).find(x => (x.key || '').trim().toLowerCase() === key);
    return p ? String(p.val ?? '') : '';
  };
  const rows = [];
  let total = 0;
  const tagStates = knownStates(rootNode);
  const visit = (c, anc) => {
    if (c.id !== hostId && (!terms.length || queryMatchesNode(terms, c, seqs, vars, links, anc))) {
      total++;
      if (rows.length < cap) rows.push({ id: c.id, cells: colList.map(col => project(c, col.field, col.fmt)) });
    }
  };
  if (siblings) (function find(node, anc) {
    const kids = node.children || [];
    if (kids.some(k => k.id === hostId)) { for (const c of kids) visit(c, anc); return true; }
    return kids.some(c => find(c, extendAncTagText(anc, c.text, tagStates)));
  })(rootNode, '');
  else (function walk(node, anc) {
    for (const c of (node.children || [])) {
      visit(c, anc);
      walk(c, extendAncTagText(anc, c.text, tagStates));
    }
  })(rootNode, '');
  return { header, rows, total, truncated: total > rows.length };
}

// The strings worth <mark>ing for a parsed query: positive text terms plus
// positive tags (as `#tag`, how they appear in the text). is: terms are
// structural — nothing to highlight. Pure.
function searchHighlightNeedles(terms) {
  const out = [];
  for (const t of terms || []) {
    if (t.neg) continue;
    // only literal text and tags highlight; structural filters (is:/has:/prop/due/
    // start/state) are field matches with nothing to <mark> in the rendered body.
    if (t.kind === 'text') out.push(t.value);
    else if (t.kind === 'tag') out.push('#' + t.value);
  }
  return out;
}

function nodeMatchesSearch(node, ancTagText) {
  if (!searchQueryLC || !searchTerms.length) return false;
  // ancTagText omitted (a one-off check on a live node) → termMatchesNode's ancestorsOf default.
  return queryMatchesNode(searchTerms, node, undefined, undefined, undefined, ancTagText);
}

// ── saved searches ──
// A saved search is the raw query string, stored doc-level (root.savedSearches,
// `<_savedSearches>` in the OPML head) so it travels with the file — saved
// queries reference the doc's own tags/states, so they belong to the document,
// not the app. The string IS the label: queries are short and self-describing,
// so there's no naming dialog to maintain.

// Toggle a query in a saved list: present (trim-exact) → removed, absent →
// appended. Returns a NEW array; an empty query is a no-op copy. Pure.
function toggleSavedSearch(list, q) {
  const v = (q || '').trim();
  const cur = list || [];
  if (!v) return cur.slice();
  const out = cur.filter(s => (s || '').trim() !== v);
  if (out.length === cur.length) out.push(v);
  return out;
}

function isSavedSearch(list, q) {
  const v = (q || '').trim();
  return !!v && (list || []).some(s => (s || '').trim() === v);
}

// ─── templates (pure cores) ────────────────────────────────────────────────────
// A template is { name, node } — a named subtree snapshot stored doc-level on
// root.templates. Names are trim-exact unique (saving over an existing name
// updates that template, mirroring the saved-search toggle's trim-exact match).
// All three return a NEW array / value and never mutate the input. Pure.
function upsertTemplate(list, name, node) {
  const v = (name || '').trim();
  const cur = list || [];
  if (!v || !node) return cur.slice();
  const out = cur.filter(t => (t.name || '').trim() !== v);
  out.push({ name: v, node });
  return out;
}
function removeTemplate(list, name) {
  const v = (name || '').trim();
  return (list || []).filter(t => (t.name || '').trim() !== v);
}
function findTemplate(list, name) {
  const v = (name || '').trim();
  return (list || []).find(t => (t.name || '').trim() === v) || null;
}

// #583: the list the /template picker and stamp paths read — the union of PACK templates and
// DOCUMENT templates, with the DOCUMENT winning on a name collision (mirroring the pack-first /
// document-wins ordering rules and vars already use). Doc entries are appended last and dedup
// keeps the LAST of each name, so a doc template of the same name shadows the pack one. Pure
// (given plugins + docTemplates); the no-arg form reads the live root for call sites.
function mergedTemplates(plugins = root?.plugins, docTemplates = root?.templates) {
  const byName = new Map();
  for (const t of packTemplateDefs(plugins)) byName.set((t.name || '').trim(), t);
  for (const t of (docTemplates || [])) byName.set((t.name || '').trim(), t);   // document wins
  return [...byName.values()];
}

// Single post-order pass: record every node whose subtree (incl. self) matches,
// so the flatten pass is O(n) instead of re-scanning subtrees at every level.
// Tag inheritance: `anc` accumulates one level per descent, so the search's full-tree walk pays
// O(1) per node instead of re-deriving each node's chain. This is THE hot path — performance.md
// puts an applied query at ~372 ms at 50k on the slower machine — so the accumulation is not an
// optimisation to add later.
function computeMatchSet(node, set, anc = '', states = knownStates(),
                        needTags = searchTerms.some(t => t.kind === 'tag')) {
  let any = nodeMatchesSearch(node, anc);
  // Only accumulate when the query actually has a tag term: a text or is: query has nothing to
  // inherit, so it should not pay for the chain at all. ('' is passed, not undefined, so
  // termMatchesNode's ancestorsOf default stays out of the hot path.)
  const kids = needTags ? extendAncTagText(anc, node.text, states) : '';
  for (const c of node.children) { if (computeMatchSet(c, set, kids, states, needTags)) any = true; }
  if (any) set.add(node.id);
  return any;
}

// Every non-overlapping hit of any needle (lowercase) in `text`, left to right, as [start, end)
// pairs: at each step the earliest needle wins, the longer one on a tie. Empty needles are skipped:
// indexOf('') matches everywhere and the scan would never advance.
function highlightRanges(text, needles) {
  const lo = text.toLowerCase(), out = [];
  for (let from = 0;;) {
    let idx = -1, len = 0;
    for (const nd of needles) {
      if (!nd) continue;
      const i = lo.indexOf(nd, from);
      if (i !== -1 && (idx === -1 || i < idx || (i === idx && nd.length > len))) { idx = i; len = nd.length; }
    }
    if (idx === -1) return out;
    out.push([idx, idx + len]);
    from = idx + len;
  }
}

function highlightContent(el, query) {
  if (!query) return;
  const needles = searchHighlightNeedles(searchTerms);
  if (!needles.length) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const tn of nodes) {
    const text = tn.textContent;
    const ranges = highlightRanges(text, needles);
    if (!ranges.length) continue;
    const frag = document.createDocumentFragment();
    let from = 0;
    for (const [s, e] of ranges) {
      if (s > from) frag.appendChild(document.createTextNode(text.slice(from, s)));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(s, e);
      frag.appendChild(mark);
      from = e;
    }
    if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
    tn.parentNode.replaceChild(frag, tn);
  }
}

// ─── content events ───────────────────────────────────────────────────────────

let activeContentId = null;

// ── chrome excursions: caret restore ─────────────────────────────────────────
// Going to the search bar, the file menu, or the help panel mid-edit must be
// reversible: Escape puts the caret back exactly where it stood (same point,
// same offset). Focusing another point meanwhile disarms it (enterEdit).
let lastEdit = null;     // { id, offset|null, t } — written by every exitEdit
let chromeReturn = null; // { id, offset|null } — armed when chrome takes focus

function armChromeReturn() {
  // Keyboard path (e.g. ⌘F): the editor may still be focused — capture live.
  if (activeContentId) {
    const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
    if (el) {
      const sel = window.getSelection();
      const offset = sel?.anchorNode && el.contains(sel.anchorNode) ? getCaretOffset(el) : null;
      chromeReturn = { id: activeContentId, offset };
      return;
    }
  }
  // Mouse path: the editor blurred just before chrome took focus, so exitEdit
  // already recorded the position. A stale lastEdit (no edit was interrupted)
  // keeps any previously armed target, so chrome→chrome hops stay reversible.
  if (lastEdit && Date.now() - lastEdit.t < 400) chromeReturn = { id: lastEdit.id, offset: lastEdit.offset };
}

function restoreChromeReturn() {
  if (!chromeReturn) return false;
  const { id, offset } = chromeReturn;
  chromeReturn = null;
  if (!nodeById(id)) return false;
  requestAnimationFrame(() => {
    ensureRowVisible(id);
    const el = document.querySelector(`.node-content[data-id="${id}"]`);
    const node = nodeById(id);
    if (!el || !node) return;
    if (node.type === 'base') { el.focus(); return; }
    if (!el.dataset.editing) enterEdit(el, node);
    el.focus();
    // offset is in unfolded (edit-mode) coordinates; clamp in case exitEdit's
    // refold/promote changed the text length. null → end of text.
    try { setCaretByOffset(el, caretRestoreOffset(offset, editableText(el).length)); } catch (_) {}
  });
  return true;
}
// Where a returning caret lands: the saved offset clamped to the text, or its end when none was saved.
function caretRestoreOffset(offset, max) { return Math.min(offset ?? max, max); }
const LINE_MARKER = /^[ \t]*(?:[-*+] (?:\[.\] )?|\d+[.)] |#{1,6} |> )/gm;   // `- [ ] `, `1. `, `# `, `> `: reading view does not spell them
// Where a click on shown words falls in the raw text: `run` is the text clicked, starting at `from` in all that is
// `shown`, `at` the place in it. What is not shown is blanked first. Of several places that spell `run`, the one with
// the same words around it; null when none does, or two do equally well.
function clickedOffset(raw, shown, from, run, at) {
  if (!run.trim()) return null;
  const blank = c => m => c.repeat(m.length);
  const said = raw.replace(LINE_MARKER, blank('\x01')).replace(/\{[^{}]*\}|\[\[(?:#|[a-z]+:)[^\]\n]*|\[\^[^\]\n]+/g, blank('\x01'))
    .replace(/\]\([^)\s]+(?:\s+"[^"]*")?\)/g, blank('\0'));   // a link as mdInline reads one
  const words = t => t.replace(/[\s*_~=^`\\[\]\0\x01]/g, ''), near = 400;
  const same = (a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n++; return n; };
  const back = t => [...words(t.slice(-near))].reverse(), on = t => words(t.slice(0, near));
  const before = back(shown.slice(0, from)), after = on(shown.slice(from + run.length));
  let best = -1, most = -1, tied = false;
  for (let i = said.indexOf(run); i >= 0; i = said.indexOf(run, i + 1)) {
    const n = same(before, back(said.slice(0, i))) + same(after, on(said.slice(i + run.length)));
    if (n > most) { best = i; most = n; tied = false; } else if (n === most) tied = true;
  }
  if (best < 0 || tied) return null;
  // Past the last word of a line is past its closing marks too.
  return best + at + (at === run.length ? /^[*_~=^`\0]*(?=\n|$)/.exec(said.slice(best + at))?.[0].length ?? 0 : 0);
}
// Out of a line's own marker: a letter typed inside it breaks the to-do.
function pastLineMarker(raw, at) {
  const from = raw.lastIndexOf('\n', at - 1) + 1, mark = raw.slice(from).match(LINE_MARKER);
  return mark && raw.startsWith(mark[0], from) ? Math.max(at, from + mark[0].length) : at;
}

// Open a point's raw text on the letter pressed. The words are read BEFORE the swap, the place in them too: a live
// range forgets it. Failing that, the press RELATIVE to the element, which a reflow on opening may have moved (#820).
let pressed = null;   // the press that opened it, for the second one of a double-click
function openAtPress(el, e, open) {
  const box = el.getBoundingClientRect(), hit = caretFromPoint(e.clientX, e.clientY), words = hit?.startContainer;
  let p = null;
  if (words?.nodeType === 3 && el.contains(words) && !words.parentElement.closest('[contenteditable="false"]')) {
    const place = hit.startOffset, run = words.data, b = document.createRange();
    const letter = i => { if (i < 0 || i >= run.length) return null; b.setStart(words, i); b.setEnd(words, i + 1); return b.getBoundingClientRect(); };
    const on = [place, place - 1].find(i => { const at = letter(i); return at && e.clientX >= at.left && e.clientX <= at.right; }) ?? -1;
    const beyond = place === run.length && e.clientX > (letter(place - 1)?.right ?? 0) + 8;
    // All that is shown but a pill's result, which the raw text does not spell. It does spell a hashtag.
    let shown = '', from = 0;
    for (let w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n; (n = w.nextNode());) {
      if (n === words) from = shown.length;
      if (!n.parentElement.closest('[contenteditable="false"]:not(.hashtag)')) shown += n.data;
    }
    p = { el, shown, from, run, place, on, beyond };
  }
  open(); el.focus();
  const raw = editableText(el), now = el.getBoundingClientRect(), s = window.getSelection();
  pressed = p && { ...p, raw };
  const at = p && clickedOffset(raw, p.shown, p.from, p.run, p.place);
  if (at != null && (!p.beyond || /^(?:\n|$)/.test(raw.slice(at)))) { setCaretByOffset(el, at); return; }
  const r = caretFromPoint(now.left + e.clientX - box.left, now.top + e.clientY - box.top);
  if (!r || !el.contains(r.startContainer)) { setCaretByOffset(el, raw.length); return; }   // a neighbour's, or nowhere
  s.removeAllRanges(); s.addRange(r);
  const o = getCaretOffset(el), past = pastLineMarker(raw, o);
  if (past > o) setCaretByOffset(el, past);
}
// The second press of a double-click falls on whatever the raw text slid under the pointer. The browser selects that,
// and drags and scrolls from it; when it is not the word that was pressed, that word takes its place a moment later.
let rightWord = null;
function takeRightWord() { const take = rightWord; rightWord = null; take?.(); }
document.addEventListener('keydown', takeRightWord, true);   // a key typed at once must not replace the wrong word
function selectPressedWord(el, e) {
  const p = pressed; pressed = rightWord = null;   // a third press means the line
  if (e.detail !== 2 || e.button || e.shiftKey || p?.el !== el || p.on < 0 || p.raw !== editableText(el) || !Intl.Segmenter) return;
  const w = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(p.run).containing(p.on);
  const from = clickedOffset(p.raw, p.shown, p.from, p.run, w.index);
  if (from == null) return;
  const to = from + w.segment.length;
  rightWord = () => {
    if (!el.dataset.editing || editableText(el) !== p.raw) return;
    const start = getCaretOffset(el), end = start + window.getSelection().toString().length;
    if (start === from ? end >= to : start < from && end === to) return;   // the right word, or a quick drag from it
    selectLogicalRange(el, from, to);
  };
  setTimeout(takeRightWord);
}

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

function attachContentEvents(content, node) {
  // #1116: a pill's own door to freezePillToText (UXP-137), which otherwise sits behind the ROW's
  // bullet menu, on a different element from the pill. Click re-rolls and the pencil edits.
  //
  // This is a door, not a capability. The click is deliberately untouched: "a generative pill
  // changes on click" is a recorded P1 sign-off made separately for dice, clocks and estimates, and
  // re-mapping it here would fix one case by breaking the family. No visible control is added
  // either: prose pills already read too noisy (#925).
  //
  // contextmenu covers BOTH pointers: Chromium fires it at its own long-press threshold on touch,
  // which is the same thing the base column menu relies on. Pills stay tabindex="-1" (a #701 pin
  // keeps them out of the Tab order on purpose), so the keyboard door remains the point's own
  // Shift+F10, which already lists these rows.
  content.addEventListener('contextmenu', e => {
    const el = e.target.closest?.('[data-key]');
    const token = el && pillTokenFor(el.className, el.dataset.key);
    if (!token || !node.text.includes(token)) return;      // not a pill, or its record is gone
    e.preventDefault(); e.stopPropagation();
    const bullet = content.closest('.node-row')?.querySelector('.bullet');
    if (bullet) showBulletPopup(node.id, bullet, { pillScope: token });
  });

  // Table nodes: clicking OUTSIDE the widget → raw-markdown text edit; clicking ON
  // the widget → cell editing handled internally by buildTableWidget.
  if (node.type === 'base') {
    content.addEventListener('mousedown', e => {
      if (content.dataset.editing) return;
      // node links inside rendered cells navigate (the query base's title column, or
      // any [[#id]] typed into a cell) — mirrors the outline handler's precedence:
      // the link branch runs before the pill checks, so a pill inside a mirror zooms.
      const lnk = e.target.closest?.('.node-link');
      if (lnk) {
        e.preventDefault(); e.stopPropagation();
        followNodeLink(lnk);
        return;
      }
      // artifact pills inside rendered cells stay live (reroll in place / open editor)
      const pill = e.target.closest?.('.dice-roll,.mk-roll,.gr-roll,.math-roll,.var-pill,.est-pill');
      if (pill && e.target.closest('.mt-cell, .bv-card, .gv-card, .cv-chip')) {
        e.preventDefault(); e.stopPropagation();
        mtPointerFocus = false; // focus was prevented — don't leave the flag armed
        handleCellPill(node, pill, e.target);
        return;
      }
      if (e.target.closest('.md-table-host')) return; // let the widget handle it
      // a query base has no markdown to edit (its grid is computed); route the
      // outside-the-widget click to the query editor instead of a blank raw edit
      if (node.qbase) { e.preventDefault(); editQBase(node); return; }
      e.preventDefault();
      enterEdit(content, node);
      content.focus();
    });
    content.addEventListener('blur', () => {
      if (_vlPreservingFocus) return;   // the virtual-list rebuild restores this focus itself
      if (content.dataset.editing) exitEdit(content, node);
    });
    content.addEventListener('keydown', e => {
      if (e.target.closest?.('.mt-cell')) return; // cell keys are the widget's (bubbled here)
      if (content.dataset.editing) {
        if (e.key === 'Escape') {
          e.preventDefault();
          content.textContent = content.dataset.prevText ?? node.text;
          content.blur();
        }
        // Base carve-out (UXP-67): in a base (role=grid), Ctrl/⌘+Enter COMMITS the
        // edit (blur), not zoom — the grid-cell convention (cf. Table Enter). A normal
        // point zooms; the divergence is sanctioned + documented in ux-discipline.md §3.
        if ((e.key === 'Enter') && (e.ctrlKey || e.metaKey)) {
          e.preventDefault(); content.blur();
        }
        return;
      }
      // display mode: ↓ enters first cell, ↑ exits to the point above
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const m = mtModel(node);
          mtFocusCell(node, m.rows.length > 1 ? 1 : 0, 0);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          navigateToPrev(node.id);
        }
      }
    });
    return;
  }

  content.addEventListener('mousedown', e => {
    // A click while editing (re)places the caret without firing an input event, so any
    // open caret picker would survive at stale offsets and keep owning Enter/Tab — close
    // them here (the menus live outside the content, so their own mousedown never routes
    // through this handler). Cheap no-ops when nothing is open.
    if (content.dataset.editing) hideInlineMenus();
    // task-list checkbox: toggle the source line without entering raw-edit mode
    // (.md-task-pad is the checkbox's touch hit extender — same data-task, same toggle)
    if (!content.dataset.editing && e.target.classList &&
        (e.target.classList.contains('md-task-check') || e.target.classList.contains('md-task-pad'))) {
      e.preventDefault(); e.stopPropagation();
      // Bulk: if this OPENING checkbox is on a point that's in a multi-point selection,
      // the toggle propagates to every other task-first selected point (check one → check
      // the rest; a mixed selection resolves to all matching the clicked box). The undo
      // snapshot lives inside toggleTaskInNode (every tick is undoable, not just a bulk
      // one); it is taken before the toggle and so still precedes the propagation below,
      // keeping the whole bulk change one undo unit.
      const bulk = +e.target.dataset.task === 0 && selectedIds.size >= 2 && selectedIds.has(node.id) && isTaskFirst(node.text);
      toggleTaskInNode(node, +e.target.dataset.task);
      if (bulk && propagateCheckboxToSelection(node.id)) { markDirty(); render(); }
      return;
    }
    // todo state badge: click opens the state/priority picker (display mode only)
    const badge = e.target.closest?.('.todo-state, .todo-prio');
    if (!content.dataset.editing && badge) {
      e.preventDefault(); e.stopPropagation();
      showTodoPicker(node.id, badge);
      return;
    }
    // node link (including mirrors): click zooms to the target. Runs before the pill
    // checks so clicking a pill embedded in a mirror zooms rather than rolls it.
    // Display mode only; in edit mode links are plain editable text.
    const lnk = e.target.closest?.('.node-link');
    if (lnk && !content.dataset.editing) {
      e.preventDefault(); e.stopPropagation();
      followNodeLink(lnk);                                       // zoom / switch+zoom, or flash if broken (P4)
      return;
    }
    // autolinked bare URL (a plain <a>, not a .node-link pill): in display mode open it.
    // preventDefault is required — clicking would otherwise focus the contenteditable, and
    // the focus listener enters edit mode (swallowing the navigation). So we suppress that
    // and open the URL ourselves (same target=_blank/noopener the anchor carries).
    const aLink = e.target.closest?.('a[href]');
    if (aLink && !aLink.classList.contains('node-link') && !content.dataset.editing && e.button === 0) {
      e.preventDefault(); e.stopPropagation();
      window.open(aLink.href, '_blank', 'noopener');
      return;
    }
    // footnote ref (UXP-55): click/tap reveals + highlights its footnote (display mode only;
    // in edit mode the ref is plain [^key] text). The keyboard twin is in onKeyDown.
    const fnref = e.target.closest?.('.fn-ref');
    if (fnref && !content.dataset.editing) {
      e.preventDefault(); e.stopPropagation();
      activateFnRef(fnref.dataset.key, node.id);
      return;
    }
    // static table "Convert to base" (§6 promote). Display mode only; the node-link
    // check above already swallows clicks inside mirrors (whose tables belong to the
    // mirrored node, not this one).
    const promo = e.target.closest?.('.mt-promote');
    if (promo && !content.dataset.editing) {
      e.preventDefault(); e.stopPropagation();
      const st = promo.closest('.md-table-static');
      if (st) promoteStaticTable(node, +st.dataset.l0, +st.dataset.l1);
      return;
    }
    // Generative re-rollable pills (dice / estimate / markov / grammar): four structurally
    // identical branches (#450). Each = pencil opens the editor, body re-rolls in place; in edit
    // mode the re-roll goes through rerollInEdit (repaint + caret restore), in display mode it acts
    // live and stays rendered. Only the selector, bad-class, edit-sub-selector, and the two
    // fns vary — data-drive them. (var/seq pills differ in shape and stay their own branches below.)
    // #1397: NOTHING below this line may fire on a secondary button. A secondary-button mousedown is
    // delivered BEFORE contextmenu, so a right-click would re-roll the pill and the menu would then
    // "Freeze to text" a value the user had never seen.
    //
    // The pill's own tooltip advertises right-click as a deliberately NON-destructive door (#1116).
    //
    // ONE guard rather than four, deliberately: the census below found the re-roll on dice, grammar,
    // estimate (this loop) AND the var pill (its own branch, which announced "who re-rolled: b"), and
    // a per-branch fix would have to be remembered by the next generative pill too. Everything above
    // here already guards itself (the bare-URL branch carries `e.button === 0`), and the context menu
    // rides a separate `contextmenu` listener, so a non-primary mousedown has nothing to do here.
    if (e.button !== 0) return;
    for (const p of REROLL_PILLS) {
      const el = e.target.closest?.(p.sel);
      if (el && !el.classList.contains(p.bad)) {
        e.preventDefault(); e.stopPropagation();
        const key = el.dataset.key, onEdit = e.target.closest(p.editSel);
        if (content.dataset.editing) {
          if (onEdit) { exitEdit(content, node); p.edit(node, key); }
          else rerollInEdit(content, node, () => p.reroll(node, key));
        } else {
          if (onEdit) p.edit(node, key); else p.reroll(node, key);
        }
        return;
      }
    }
    // #1325: a blocked web-image placeholder opens the per-document consent prompt (display mode only —
    // in edit mode the raw ![](url) markdown shows instead, so there is no placeholder to click).
    const wib = e.target.closest?.('.web-img-blocked');
    if (wib) { e.preventDefault(); e.stopPropagation(); openWebImageConsent(wib.dataset.webimg); return; }
    // math pill: click anywhere opens the editor (no re-roll — result is deterministic)
    const mp = e.target.closest?.('.math-roll');
    if (mp && !mp.classList.contains('math-bad')) {
      e.preventDefault(); e.stopPropagation();
      // #1321: the magnifier opens the number's breakdown instead of the format editor (checked before
      // editMath because it also carries .math-edit for its styling/keyboard).
      if (e.target.closest('.math-explain')) { openPillAudit(node, mp.dataset.key); return; }
      // a generative math pill ({= 1d6+2}) re-rolls on a body click, edits on the pencil — the dice /
      // pick-var gesture. A plain formula pill keeps click-anywhere = edit.
      const mRec = node.math?.find(x => x.key === mp.dataset.key);
      if (mRec?.gen && !e.target.closest('.math-edit')) {
        if (content.dataset.editing) rerollInEdit(content, node, () => rerollMath(node, mp.dataset.key, { repaintAll: false }));
        else rerollMath(node, mp.dataset.key);
        return;
      }
      if (content.dataset.editing) exitEdit(content, node); // commit any in-progress edit first
      editMath(node, mp.dataset.key); // opens a dialog; stays in display mode
      return;
    }
    // var pill: a random-pick DECLARATION is a generative pill — body re-rolls,
    // pencil edits (the dice/grammar gesture). Formula vars and display-only
    // references keep click-anywhere = edit.
    const vp2 = e.target.closest?.('.var-pill');
    if (vp2 && !vp2.classList.contains('var-bad')) {
      e.preventDefault(); e.stopPropagation();
      const vRec = node.vars?.find(x => x.key === vp2.dataset.key);
      // #952: a distribution declaration is generative too — body re-seeds, pencil edits.
      const genReroll = vRec?.kind === 'pick' ? rerollPickVar : vRec?.kind === 'dist' ? rerollDistVar : null;
      if (genReroll && !e.target.closest('.var-edit')) {
        if (content.dataset.editing) {
          // mirror the dice edit-mode reroll: swap the buffer in place, keep the caret (#450)
          rerollInEdit(content, node, () => genReroll(node, vp2.dataset.key, { repaintAll: false }));
        } else {
          genReroll(node, vp2.dataset.key); // re-renders: every {name} reference updates
        }
        return;
      }
      if (content.dataset.editing) exitEdit(content, node); // commit any in-progress edit first
      editVar(node, vp2.dataset.key); // opens a dialog; stays in display mode
      return;
    }
    // sequence pill: click anywhere opens the editor (parallels the var pill)
    const sq2 = e.target.closest?.('.seq-pill');
    if (sq2 && !sq2.classList.contains('seq-bad')) {
      e.preventDefault(); e.stopPropagation();
      if (content.dataset.editing) exitEdit(content, node);
      editSeq(node, sq2.dataset.key);
      return;
    }
    // query pill: a result link already navigated above (.node-link handler); clicking
    // anywhere ELSE on the pill (the head, the pencil, the empty state) opens the editor.
    const qp2 = e.target.closest?.('.query-pill');
    if (qp2 && !qp2.classList.contains('query-bad')) {
      e.preventDefault(); e.stopPropagation();
      if (content.dataset.editing) exitEdit(content, node);
      editQuery(node, qp2.dataset.key);
      return;
    }
    // Cmd/Ctrl-click: toggle THIS point in/out of the selection (out-of-order, non-
    // contiguous) — the file-manager gesture, alongside Shift-click for a contiguous range.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !content.dataset.editing) {
      e.preventDefault();
      e.stopPropagation(); // prevent doc mousedown from clearing the selection
      if (activeContentId) {
        const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
        if (el) el.blur();
      }
      toggleSelect(node.id);
      return;
    }
    if (e.shiftKey && selAnchorId && !content.dataset.editing) {
      e.preventDefault();
      e.stopPropagation(); // prevent doc mousedown from immediately clearing the selection
      if (activeContentId) {
        const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
        if (el) el.blur();
      }
      rangeSelectTo(node.id);
      return;
    }
    if (content.dataset.editing) { selectPressedWord(content, e); return; }
    // A click on ANY interactive pill / link / token is that element's to handle and must NEVER fall through
    // to entering edit. The
    // per-element branches above already return; this is the belt-and-braces backstop at the edit sink, so a
    // pill type whose branch does not catch an edge target still can't drop you into raw-text edit.
    if (e.target.closest?.('.dice-roll,.mk-roll,.gr-roll,.math-roll,.var-pill,.est-pill,.seq-pill,.query-pill,.act-pill,.node-link,.hashtag,.fn-ref,.web-img-blocked,.md-task-check,.todo-state,.note-ind,.md-spoiler,a')) return;
    e.preventDefault();
    openAtPress(content, e, () => enterEdit(content, node));
  });

  // Keyboard checkbox commit: the task checkbox is a real <input> with no tabindex, so a
  // keyboard user can Tab to it and toggle with Space — which fires `change`, NOT the
  // `mousedown` the click path uses. Without this the native tick flips but node.text is
  // never written, so autosave persists the old state and a reload reverts it (data loss).
  // Mouse clicks preventDefault() the native toggle in mousedown, so they never reach here.
  content.addEventListener('change', e => {
    if (content.dataset.editing) return;
    if (e.target.classList && e.target.classList.contains('md-task-check')) {
      const ordinal = e.target.dataset.task;
      toggleTaskInNode(node, +ordinal);
      // #1470: the toggle repaints the row, destroying the box the user was standing on, so focus
      // would fall to <body> (the UXP-19 class, on the one member of the family that reaches this by
      // Space rather than by a pill handler). Put them back on the box they just ticked.
      refocusAfterRepaint(node.id, c => c.querySelector(`.md-task-check[data-task="${CSS.escape(String(ordinal))}"]`));
    }
  });

  content.addEventListener('focus', () => {
    if (!content.dataset.editing) enterEdit(content, node);
    clearTimeout(fnHideTimer);
    const refs = getFnRefs(node.text);
    if (refs.length) { fnLocked = true; showFnPanel(node.id); } else hideFnPanel();
    updateBlPanel(node.id);
  });
  content.addEventListener('blur', () => {
    if (_vlPreservingFocus) return;   // the virtual-list rebuild restores this focus itself
    // A caret-anchored picker interaction ({ / # / : menu tap) can pull focus off the
    // contenteditable for an instant — on touch, the blur precedes the SYNTHETIC mousedown
    // that carries the menu action. Committing here would tear down the picker's state
    // before its handler runs. The guard spans the whole
    // pointer sequence (see armPickerGuard); the menu's own handler acts and restores
    // the caret — don't exitEdit under it. This is the ONLY blur handler where a picker
    // can be open: the base branch never wires the input listener that opens them.
    if (_pickerMousedownActive) return;
    if (content.dataset.editing) exitEdit(content, node);
    fnLocked = false;
    scheduleFnHide();
    scheduleBlHide();
    hideLinkMenu();
    if (isSizePickerOpen()) closeSizePicker(); // dismiss the grid sizer if focus left
    if (node.type === 'divider') {
      setTimeout(() => {
        const nodeEl = content.closest('.node');
        if (nodeEl && !nodeEl.matches(':hover')) nodeEl.classList.remove('div-reveal');
      }, 80);
    }
  });
  content.addEventListener('input', (e) => {
    if (!content.dataset.editing) return;
    // You can browse the outline freely now; working at the caret is what brings you back to it.
    // Any input counts (typing, paste, delete) because they are all "I am editing HERE" — one rule
    // rather than a special case for letters. Cheap: caretScrollDelta returns 0, and nothing moves,
    // whenever the caret is already on screen, which is nearly every keystroke.
    keepCaretInView(content);
    node.text = editableText(content); markDirty();
    scheduleReconcile(); // row may have grown/shrunk a line — keep offsets honest
    if (checkInlineHighlight(content, node)) { hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); return; } // typed {2d6} / {=x} / {a|b} → grammar-styled text (promotes to a pill on exit)
    // Re-bind any .gr-src span the browser merged typed text into (UXP-28) —
    // skipped mid-IME-composition (re-render would drop the composed text;
    // the compositionend listener below catches up on commit).
    if (!e.isComposing && normalizeGrSrcSpans(content, node)) { hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview(); return; }
    if (checkMdBlockPrefix(content, node)) return;
    // IME: composition updates carry isComposing=true. The pickers must not derive
    // against uncommitted composition text — the commit replaces it with a different-
    // length run, and a menu opened mid-composition would splice at stale offsets.
    // Hide, skip the triggers, and let compositionend re-derive on the committed text.
    if (e.isComposing) { hideInlineMenus(); return; }
    checkSlash(content, node.id);
    checkLinkTrigger(content, node.id);
    checkBraceTrigger(content, node.id);
    checkTagTrigger(content, node.id);
    checkEmojiTrigger(content, node.id);
    updateSelToolbar();
    updateFnPanel(node);
  });
  // IME: composition updates arrive as input events with isComposing=true, which
  // skip the gr-src normalize above. Normalize once when the composition commits,
  // then re-run the trigger chain: the input events were composition-gated, and in
  // some browsers no post-compositionend input fires, so this is the one place the
  // pickers can re-derive against the committed text.
  content.addEventListener('compositionend', () => {
    if (!content.dataset.editing) return;
    node.text = editableText(content); markDirty();
    if (normalizeGrSrcSpans(content, node)) { hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview(); return; }
    checkSlash(content, node.id);
    checkLinkTrigger(content, node.id);
    checkBraceTrigger(content, node.id);
    checkTagTrigger(content, node.id);
    checkEmojiTrigger(content, node.id);
  });
  content.addEventListener('keydown', e => {
    // Caret MOVEMENT returns you too: a caret you cannot see makes arrowing as blind as typing, so
    // both count as working here (P1 — one rule, not two). Deliberately not Escape, and not a
    // shortcut chord: those are commands, and must not yank the viewport.
    // After the key, so the caret has moved first.
    if (CARET_KEEP_KEYS.has(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && content.dataset.editing) {
      requestAnimationFrame(() => keepCaretInView(content));
    }
    onKeyDown(e, node.id, content);
  });
  content.addEventListener('paste', e => handlePaste(e, node, content));
  content.addEventListener('mouseup', updateSelToolbar);
  content.addEventListener('keyup', updateSelToolbar);
  // highlight matching fn-panel item while hovering [^key] text in raw edit mode
  content.addEventListener('mousemove', e => {
    if (!content.dataset.editing || fnNodeId !== node.id) return;
    hiFnItem(getFnKeyAtPoint(e.clientX, e.clientY));
  });
  content.addEventListener('mouseleave', () => {
    if (content.dataset.editing) hiFnItem(null);
  });

  // Touch: swipe the row horizontally to indent (right) / outdent (left). This is the
  // reliable alternative to dragging the bullet, which is fiddly on a phone (the finger
  // occludes the drop target and one gesture has to disambiguate tap/hold/drag/scroll).
  // No swipe-indent on a base: its widget needs horizontal pans for itself (board lanes,
  // a wide grid) — a half-working indent gesture on top would fight the pan every time.
  if (IS_TOUCH && node.type !== 'divider' && node.type !== 'base') attachSwipeIndent(content, node);
}

// Swipe-to-indent for touch (single point). Bound on the row content; active only in
// display mode (while editing, a horizontal drag is text selection). Reuses the same
// indentNode/outdentNode the Tab keys use, so the structural result and undo are
// identical. Guards against scroll: a gesture only becomes a swipe once it is clearly
// horizontal (dx dominates dy and passes a start threshold); a vertical-first move is
// left to the page as a normal scroll. A live cue chip + a resisted slide make the
// otherwise-invisible gesture self-teaching (P2), and it commits only past a threshold.
function attachSwipeIndent(content, node) {
  const START = 12;      // px of horizontal travel before we claim the gesture as a swipe
  const COMMIT = 56;     // px past which release performs the move
  const MAX = 96;        // slide is resisted beyond this so it never runs off-screen
  const row = () => content.closest('.node-row');
  let sx = 0, sy = 0, swiping = false, decided = false, dir = 0;

  const ensureCue = (right) => {
    // One reusable cue chip per row, created lazily on the first swipe.
    const r = row(); if (!r) return null;
    let c = r.querySelector('.swipe-cue');
    if (!c) { c = document.createElement('div'); c.className = 'swipe-cue'; r.appendChild(c); }
    c.className = 'swipe-cue ' + (right ? 'swipe-in' : 'swipe-out');
    c.textContent = right ? '→' : '←';
    return c;
  };
  const reset = (animate) => {
    const r = row();
    content.classList.toggle('swipe-settle', !!animate);
    content.classList.remove('swiping');
    content.style.transform = '';
    if (r) r.classList.remove('swipe-active', 'swipe-armed', 'swipe-blocked');
    swiping = false; decided = false; dir = 0;
    if (animate) setTimeout(() => content.classList.remove('swipe-settle'), 200);
  };

  content.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || content.dataset.editing) return;
    if (e.target.closest('.bullet, .md-task-check, .md-task-pad, .todo-state, .todo-prio, a, .node-link, .hashtag, .fn-ref, [data-token], .dice-roll, .mk-roll, .gr-roll, .math-roll, .var-pill, .est-pill')) return;
    sx = e.clientX; sy = e.clientY; swiping = false; decided = false;
  }, { passive: true });

  content.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' || content.dataset.editing) return;
    if (!sx && !sy) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!decided) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { decided = true; swiping = false; return; } // vertical → scroll
      if (Math.abs(dx) < START) return;
      decided = true; swiping = true;                    // claim it as a horizontal swipe
      content.classList.add('swiping');
      row()?.classList.add('swipe-active');
      try { content.setPointerCapture(e.pointerId); } catch (_) {}
    }
    if (!swiping) return;
    e.preventDefault();
    dir = dx > 0 ? 1 : -1;
    // right = indent, but indent is a no-op on a first child; left = outdent, a no-op at
    // top level. Show the cue only in the direction that can actually move (P4: no cue
    // for a gesture that would do nothing). #1589: .swipe-blocked hides the chip.
    const allowed = canShiftPoint(node.id, dir > 0);
    if (allowed) ensureCue(dir > 0);
    row()?.classList.toggle('swipe-blocked', !allowed);
    // Past MAX the slide is heavily resisted (rubber-band) so it never runs off-screen.
    const slide = dir * (Math.abs(dx) > MAX ? MAX + (Math.abs(dx) - MAX) * 0.15 : Math.abs(dx));
    content.style.transform = `translateX(${allowed ? slide : dir * Math.min(Math.abs(dx), 14)}px)`;  // dead-end direction: tiny rubber-band only
    row()?.classList.toggle('swipe-armed', allowed && Math.abs(dx) >= COMMIT);
  });

  const finish = e => {
    if (!swiping) { sx = sy = 0; return; }
    const dx = (e.clientX ?? sx) - sx;
    const commit = Math.abs(dx) >= COMMIT;
    const goIndent = dx > 0;
    reset(true);
    sx = sy = 0;
    if (commit) {
      if (goIndent) indentNode(node.id, false); else outdentNode(node.id, false);   // #1881: stay in display mode
      if (navigator.vibrate) try { navigator.vibrate(6); } catch (_) {}
    }
  };
  content.addEventListener('pointerup', finish);
  content.addEventListener('pointercancel', () => { if (swiping) reset(true); sx = sy = 0; });
}

// Classify a {body} the way promoteBraceBody will treat it on exitEdit. Pure —
// rules/vars are explicit arguments (live callers pass collectRules()/collectVars())
// and the branch order mirrors promoteBraceBody INCLUDING its fall-throughs: a
// dice-looking body that doesn't parse still gets the alternation/identifier checks.
//   'artifact' — promotes to a pill on exit
//   'invalid'  — reads as an attempted formula/roll/reference but will NOT promote;
//                styled as the gr-bad typo signal so the failure isn't silent (UXP-6)
//   'literal'  — plain prose braces, left alone (the deliberate escape hatch)

// The ONE quote-literal test the three lockstep functions share (#521/#522). A body is a
// quoted literal iff it opens and closes with the SAME matched quote (" or '). resolveBrace,
// classifyBraceBody and promoteBraceBody all check this FIRST so quotes win over every sniff.
function isQuotedLiteral(body) {
  const s = (body || '').trim();
  const q = s[0];
  return (q === '"' || q === "'") && s.length >= 2 && s[s.length - 1] === q;
}
// #1501: the generate keywords whose form commits on a COLON -- {shuffle: a | b}, {3x: template},
// {oracle: likely}. Written WITHOUT the colon and followed by a nested {…}, the body would classify
// as prose and promoteInlineShorthand's descent would promote only the INNER brace (`{3x {a|b}}`
// rendering `{3x a}`): half a pill that the first-pill nudge would announce as a success (P4-1).
//
// The gate is the nested BRACE, not the space. The obvious rule -- commit on a space, the way
// rule/seq/prop do -- cannot be used here: these are ordinary English words, and committing on a
// space would reclassify `{once upon a time}`, `{deck the halls}`, `{stopping by woods on a snowy
// evening}` and `{roll a d20 and add your bonus}` as errors. Measured, all eleven of them. A pipe
// gate is no better: `{once | twice}`, `{deck A | deck B}` and `{count me in | count me out}` are
// legitimate alternations that already promote correctly. Only a nested brace can be shredded, so
// only a nested brace is the trigger, and prose keeps every form it has today.
// keyword -> the form it actually takes. The cue names the real form, not a generic one: an oracle
// takes a band, a roll takes a query, a meter takes value/max, and telling someone to write
// `{oracle: a | b | c}` would send them one wrong step further. A test asserts every keyword here
// has an entry AND that each entry's own body classifies as a real artifact, so the copy can never
// teach a form the engine does not accept.
const GENERATE_FORM_HINT = {
  shuffle:  'shuffle: a | b | c',
  cycle:    'cycle: a | b | c',
  once:     'once: a | b | c',
  stopping: 'stopping: a | b | c',
  deck:     'shuffle: a | b | c',
  oracle:   'oracle: likely',
  roll:     'roll: #tag',
  markov:   'markov: a→b, b→c',
  query:    'query: is:todo',
  count:    'count: is:todo',
  meter:    'meter: hp/hpmax',
  date:     'date due: tomorrow',
};
const COLON_COMMIT_KEYWORDS = Object.keys(GENERATE_FORM_HINT);
// #1538: a FAMILY NAME is not a keyword, so it gets a teaching cue instead of a pill.
// `deck` is the name of the family the four modes belong to (SEQ_MODES: shuffle, cycle, once,
// stopping). The @ menu and the { menu label the family "Deck" and insert {shuffle: …}; the table
// above maps `deck` to the shuffle form for the same reason. It is not a keyword, so typed with a
// colon it would parse as nothing, the glitch #1213 exists to stop.
// So it TEACHES THE FIX rather than minting a synonym: Deck keeps naming all four
// modes (P1) and no new form ships (P5). So these words are kept OUT of EMPTY_STUB_KEYWORDS on
// purpose. That list is the shipped keyword set, and the #1215 guard rightly fails any entry the
// syntax reference does not document; documenting {deck: …} would publish a form that does not
// exist. Instead every door reads this one table: classifyBraceBody calls the body an attempt,
// braceAttemptReason says this sentence, promoteBraceBodyIn leaves it as text, and the empty-stub
// predicate consumes the empty one exactly like {shuffle: }. One sentence per word, bare or not.
// (Not a `// ──` section marker on purpose: this sits inside the brace-classifier section, and a
// marker would move every declaration below it, classifyBraceBody included, into a section of its own.)
const FAMILY_NAME_CUE = {
  deck: 'Deck is the family name, not a mode. Pick a mode: try {shuffle: a | b | c}, or cycle, once or stopping.',
};
// `deck:` and `deck: …`, never `deck := …` (a variable named deck) and never `rule deck: …` (a rule).
const FAMILY_NAME_RE = new RegExp('^(' + Object.keys(FAMILY_NAME_CUE).join('|') + ')\\s*:(?!=)', 'i');
// The family name a body uses as if it were a keyword, lowercased, or null. Pure.
function familyNameAttempt(body) {
  const m = FAMILY_NAME_RE.exec(String(body ?? '').trim());
  return m ? m[1].toLowerCase() : null;
}
const REPEAT_KEYWORD_RE = /^(?:\d+|\d+d\d+)x$/i;   // {3x: …} / {2d4x: …} — the repeat keyword is a count
function colonlessGenerateKeyword(body) {
  const m = /^\s*([A-Za-z]+|\d+x|\d+d\d+x)(\s+)([\s\S]*)$/.exec(String(body || ''));
  if (!m) return null;
  const w = m[1].toLowerCase();
  if (!COLON_COMMIT_KEYWORDS.includes(w) && !REPEAT_KEYWORD_RE.test(w)) return null;
  const rest = m[3];
  if (rest.startsWith(':')) return null;    // `{shuffle : a|b}` is the colon form, merely spaced
  return rest.includes('{') ? w : null;     // only a nested brace can be shredded
}
const colonlessGenerateAttempt = (body) => colonlessGenerateKeyword(body) !== null;
// ── #1814: BRACE_KINDS, the one ordered table every brace walk reads ───────────────────────────
// A {body} is asked four questions, by four walks that used to be four hand-ordered if-chains:
//   classify  what the edit surface and the cue say it is: 'artifact' | 'invalid' | 'literal'
//   promote   what leaving the point turns it into: a [[type:KEY]] token, '' (consumed) or null (stays text)
//   resolve   what it reads as nested inside a rule or a pick: a value, or a visible {…?} marker
//   reason    why an 'invalid' body did not become a pill
// Each walk kept its own order, so the same body could be sniffed as one kind by one walk and another
// kind by the next (#1798, #1591, #1359 were all that). Now there is ONE order, this array, and a body
// belongs to the first kind that claims it. A kind is
//   { id, sniff(body, env) -> parts | falsy,
//     classify(p, body, env), promote(p, node, body, env, say), resolve(p, body, ctx), reason(p, body, env) }
// A walk method returning undefined steps aside to the next kind (a sniff that matched but a builder
// that refused, or a reference that does not resolve where a later kind may still read it). A kind with
// no method for a walk is invisible to that walk. `attempt: true` is the keyword-commit shape: the body
// committed to a form its parser turned down, so it is 'invalid', it stays text, and nested it is a
// marker; BRACE_ATTEMPT below is that answer, written once. `reason` is never a walk of its own: it asks the
// classify walk which kind claimed the body and lets THAT kind explain, so the explanation can never
// describe a different kind from the one the cue was drawn for.
// env is { rules, vars }: the classifier's arguments, the nested walk's ctx, or the live document for
// promotion (read lazily, as the old chain did). A census in tests/test.mjs runs a row of every kind
// through all four walks and fails when they disagree.
const BRACE_ATTEMPT = {
  classify: () => 'invalid',
  promote: () => null,
  resolve: (p, body) => `{${body}?}`,
};
const braceMarker = (p, body) => `{${body}?}`;   // a top-level-only form nested inside an expansion
// Anonymous grammar wrapping `origin: <src>`: the record most promotions ride (unfold, refold, prune,
// export and re-roll all come from the grammar machinery). undefined when the def will not build, so
// the walk steps aside exactly as the old chain fell through.
function anonGrammarToken(node, src) {
  const roll = makeGrammarRoll(`origin: ${src}`, 'origin');
  if (!roll) return undefined;
  roll.anon = true;   // UXP-33: the synthetic `origin` stays out of the document namespace
  (node.grammar ||= []).push(roll);
  return `[[grammar:${roll.key}]]`;
}
function displayVarToken(node, name) {
  const rec = { key: varKey(), name, expr: '' };
  (node.vars ||= []).push(rec);
  return `[[var:${rec.key}]]`;
}
const ownKey = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
// A reference reads when a rule or a variable of that name exists. Dotted names check the dotted
// sub-rule or variable first, then the base (the A6 indirection).
function braceRefResolves(base, field, env) {
  const b = base.toLowerCase(), dotted = field == null ? null : `${b}.${field.toLowerCase()}`;
  return !!((dotted && (env.rules[dotted] || ownKey(env.vars, dotted))) || env.rules[b] || ownKey(env.vars, b));
}
// What a keyword-committed body that did not parse says about itself. One function for every keyword
// kind, in the order the old reason chain kept, so each keyword names its own form (#1505's rule).
function keywordReason(body, vars) {
  // A {rule …}: the keyword committed, so the tail is what went wrong. Name the shape rather than the
  // parser, and separate the two ways it fails. #1591: `[\s:]` so {rule: a | b} gets the first of them.
  if (/^rule[\s:]/i.test(body)) {
    const rm = /^rule\s+([^:]+?)\s*:(.*)$/i.exec(body);
    if (!rm || !rm[1].trim()) return 'A rule needs a name before the colon: try {rule tavern: The Rusty Flagon}.';
    const name = rm[1].trim();
    if (/\s/.test(name)) return 'A rule name has to be one word: try {rule ' + name.replace(/\s+/g, '') + ': option | option}.';
    if (!rm[2].trim()) return 'A rule named "' + name + '" needs something after the colon: try {rule ' + name + ': option | option}.';
    return 'This rule could not be read. A name, a colon, then the options: try {rule ' + name + ': option | option}.';
  }
  // A {seq …}. The separators are the whole difficulty here, so lead with them, and where the fix is
  // mechanical (commas) hand back the corrected line. States are separated by SPACES; `|` marks where
  // done begins. #1591: `[\s:]` so {seq: a | b} is asked for its name.
  if (/^seq[\s:]/i.test(body)) {
    const sm = /^seq\s+([^:]*?)\s*:(.*)$/i.exec(body);
    if (!sm || !sm[1].trim()) return 'A sequence needs a name before the colon: try {seq Flow: TODO | DONE}.';
    const name = sm[1].trim(), tail = (sm[2] || '').trim();
    if (/\s/.test(name)) return 'A sequence name has to be one word: try {seq ' + name.replace(/\s+/g, '') + ': ' + (tail || 'TODO | DONE') + '}.';
    if (!tail) return 'A sequence named "' + name + '" needs its states: try {seq ' + name + ': TODO | DONE}.';
    if (tail.indexOf(',') >= 0) {
      const fixed = tail.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      return 'States are separated by spaces, not commas: try {seq ' + name + ': ' + fixed + '}.';
    }
    if (tail.indexOf('|') < 0) return 'A sequence needs a | to mark where done begins: try {seq ' + name + ': ' + tail.replace(/\s+(\S+)$/, ' | $1') + '}.';
    return 'This sequence could not be read. States are separated by spaces and a | marks where done begins: try {seq ' + name + ': TODO | DONE}.';
  }
  // query/count/roll committed to their keyword but the tail is empty or unparseable.
  // #1814: with the count and folder a roll may carry ({roll 0: x}), the same prefix verbAttempt claims.
  const VERB = /^(query|count|roll)(?:\s+\d+)?(?:\s+folder)?\s*:/i;
  if (VERB.test(body)) {
    const verb = VERB.exec(body)[1].toLowerCase();
    const had = body.replace(VERB, '').trim() ? 'This ' + verb + ' could not be read. ' : '';
    if (verb === 'count') return had + 'A count needs a search after the colon: try {count: is:todo} or {count: #tag}.';
    if (verb === 'roll')  return had + 'A roll needs something to roll on: try {roll: #tag} to pick a random point with that tag.';
    return had + 'A query needs a search after the colon: try {query: is:todo}.';
  }
  // {prop …} with no key: value. #1591: and {prop: …}, the colon with no key.
  if (/^prop[\s:]/i.test(body)) {
    const key = /^prop\s+([^:]+?)\s*:/i.exec(body)?.[1]?.trim();
    if (key && /^(?:due|start)$/i.test(key)) return 'A date needs a date value: try {date ' + key.toLowerCase() + ': tomorrow}.';
    return 'A property needs a key and a value: try {prop hp: 12}.';
  }
  if (/^date\s*:/i.test(body)) return 'A date needs a key and a date value: try {date due: tomorrow}.';
  if (/^date\s+(?:due|start)\s*:/i.test(body)) {
    const key = /^date\s+(due|start)\s*:/i.exec(body)[1].toLowerCase();
    return 'A date needs a valid date value: try {date ' + key + ': tomorrow}.';
  }
  // {oracle: <bad band>}: the odds words are a closed set, so list them.
  if (/^oracle\s*:/i.test(body)) {
    const p = oracleParts(body);   // G2: a state-read oracle names why its odds will not read
    return (p?.dynamic && oracleOdds(p.expr, vars).error) || 'An oracle takes an odds word: certain, likely, even, unlikely or impossible. Try {oracle: likely}.';
  }
  if (/^meter\s*:/i.test(body)) return 'A meter reads a value over its max: try {meter: hp/hpmax} or {meter: 8/12}.';
  // {shuffle|cycle|once|stopping: <bad list>}. #1591: each mode in its own words (#1505's rule).
  const dsh = deckSearchHint(body);
  if (dsh) return dsh;
  const deckMode = /^(shuffle|cycle|once|stopping)(?:\s+\d{1,2})?\s*:/i.exec(body);
  if (deckMode) return EMPTY_STUB_FORM[deckMode[1].toLowerCase()];
  if (/^markov\s*:/i.test(body)) return 'A markov chain links states with arrows: try {markov: a→b, b→c}.';
  return undefined;
}
const keywordKindReason = (p, body, env) => keywordReason(body, env.vars);
// An attempted glue template ({{The} {Rusty|Gilded} {Flagon|Crown}}): the shape is right, so the fault
// is one of its parts. Name the first part that does not resolve, since "this template is invalid"
// would leave the user rereading three groups looking for the bad one.
function templateReason(p, body, env) {
  const ta = templateAttempt(body);
  const bad = ta && ta.bodies.find(b => classifyBraceBody(b, env.rules, env.vars) !== 'artifact');
  if (bad == null) return undefined;
  const one = bad.trim();
  const named = /^[a-z_][\w]*$/i.test(one)
    ? ' Type {rule ' + one.toLowerCase() + ': option | option} to make it one, or take the braces off it to keep it as plain words.'
    : ' Give it options like {a | b}, or take the braces off it to keep it as plain words.';
  return 'Every part of a template has to be a picker or a defined rule. "{' + one + '}" is neither.' + named;
}
// A generator keyword typed with no argument ({oracle}, {roll}, {shuffle}, {deck}) reads as a bare
// undefined name; point at the form it actually needs. Only reached when no rule/var owns the name.
const BARE_KEYWORD_REASON = {
  oracle:  'An oracle needs an odds word: try {oracle: likely} (or certain, even, unlikely, impossible).',
  roll:    'A roll needs something to roll on: try {roll: #tag} to pick a random point with that tag.',
  shuffle: 'A shuffle needs a list to deal from: try {shuffle: a | b | c}.',
  deck:    FAMILY_NAME_CUE.deck,   // #1538: one sentence for the word, bare or with a colon
  clock:   'A clock is not a brace pill. Type a bracket clock like [o 0/6], then click it to advance.',
};
// The long dotted reference a body names, when the longest dotted prefix is a real variable, or null.
function dottedVarReads(body, vars) { const dvp = dottedVarParts(body); return dvp && resolveDottedVar(dvp.segs, vars) != null ? dvp : null; }
const diceish = (body) => diceShaped(body) || DICE_ATTEMPT.test(body.replace(/\s/g, ''));   // {2d6}, {a+1d6}, or a faceless {2d}

const BRACE_KINDS = [
  { id: 'quoted',
    // {"text"} / {'text'} is fixed prose, not a rule/var lookup: the escape hatch for a bare word as a
    // string ({label := "hello"}). First, so quotes win over every sniff (#521): a quoted body holding
    // a top-level | ({"a | b"}) must never reach the alternation split. Nested, the inside still
    // interpolates (a literal text frame with live {…}).
    sniff: (body) => isQuotedLiteral(body),
    classify: () => 'literal',
    promote: () => null,
    resolve: (p, body, ctx) => expandTemplate(body.slice(1, -1), ctx),
  },
  { id: 'stub',
    // An EMPTY-bodied keyword pill (#1213), {roll: }, {= }, {count: }, {shuffle: }…, is an unfinished
    // pill. Left alone its braces leak into the rendered prose, so promotion consumes it to nothing,
    // the one "an empty pill vanishes" rule. Before every keyword parser (they all reject an empty
    // tail). The predicate lives in braceBodyIsEmptyStub so the ANNOUNCEMENT asks the same question
    // (#1505). Promotion only: the edit surface still calls it an attempt, which is what earns the cue.
    sniff: (body) => braceBodyIsEmptyStub(body),
    promote: () => '',
  },
  { id: 'math',
    sniff: (body) => body[0] === '=',
    classify(p, body, env) {
      const expr = body.slice(1).trim();
      if (!expr) return 'invalid';
      if (evalMath(expandAggExpr(expr, null), env.vars) !== null) return 'artifact';
      // a roll inside math ({= 1d6+2}) is a generative math pill: evalMath can't see the die, so freeze it
      // and validate the frozen numeric form. AFTER the normal path so simulate(N, 2d6, …) (whose dice is a
      // function ARGUMENT, resolved by expandAggExpr) is never mistaken for a raw roll.
      if (mathHasDice(expr) && evalMath(expandAggExpr(freezeDiceInExpr(expr), null), env.vars) !== null) return 'artifact';
      // #1319: a rollup/word aggregate returns 0 with the null node used here, so an expression that
      // COMBINES them ({= round(100*sum(a)/sum(b))}) can read as null AT CLASSIFY TIME while it computes
      // fine against the live node at render. Any node-dependent aggregate is a real compute pill.
      if (/\b(?:sum|avg|count|min|max|words)\s*\(/i.test(expr)) return 'artifact';
      // #889: a deterministic conversion error is a real calculation that errors: a loud #ERR pill.
      return mathPrepassErrs(expr) ? 'artifact' : 'invalid';
    },
    promote(p, node, body) {
      // validate against the node's inherited scope (#461) so a pill referencing an own/ancestor prop
      // promotes; falls back to doc vars for a node with no props / no ancestors.
      const roll = makeMathResult(body.slice(1).trim(), resolveNodeScope(node, ancestorsOf(node), collectVars()));
      if (!roll) return null;
      (node.math ||= []).push(roll);
      return `[[math:${roll.key}]]`;
    },
    resolve(p, body, ctx) {
      // #1798: math before anything splits it ({= 1 | 2} is a broken sum, not a pick). Inner braces
      // first ({= {2d6} + 1}), then the same pipeline as the top-level pill (#1790).
      const expr = body.includes('{') ? expandTemplate(body.slice(1), ctx) : body.slice(1);
      const r = evalMathLikePill(expr, cookieNode || null, ctx.vars);
      return r === null ? '?' : r;
    },
    reason(p, body, env) {
      const expr = body.slice(1).trim(), why = mathErrorReason(expr, env.vars);
      const phrase = mathHabitPhrase(expr, why) || mathReasonPhrase(why, expr, mathUnknownName(expr, env.vars));   // #1872
      return phrase ? 'This calculation uses ' + phrase + '.' : 'This calculation could not be evaluated. Check the formula.';
    },
  },
  { id: 'varDecl',
    // {name := expr}: a formula, a distribution or a random pick, frozen like the dialog's. Right after
    // {= } so `:=` can never reach the grammar rule parser. Top-level only: a config write has no
    // meaning inside an expansion, so nested it is a visible marker, never shredded ({x := a | b}).
    sniff: (body) => parseVarDecl(body),
    classify(decl, body, env) {
      // #952: lockstep with promotion through the shared varDeclKind: a formula (live, self-heals) and
      // a distribution (a seeded uncertain value) are both valid.
      if (varDeclKind(decl.expr, env.vars) !== 'pick') return 'artifact';
      // #1243: a contest source ("A vs B") is a valid pick when BOTH sides parse as dice, the exact
      // condition rollPickRecord promotes on.
      const vs = parseVersus(decl.expr);
      if (vs) return versusValid(vs.left, vs.right, env.vars) ? 'artifact' : 'invalid';
      // G1: a roll inside arithmetic is valid iff it rolls, so it never freezes as its own text.
      if (mathHasDice(decl.expr) && !parseDice(decl.expr, env.vars)) return diceMathRoll(decl.expr, env.vars) !== null ? 'artifact' : 'invalid';
      const c = classifyBraceBody(decl.expr, env.rules, env.vars);
      // A quoted-string RHS classifies 'literal' (a fixed text value): it IS a usable pick source (#522).
      return (c === 'artifact' || c === 'literal' || splitTopLevel(decl.expr, '|').length > 1) ? 'artifact' : 'invalid';
    },
    promote(decl, node) {
      // `typed: true` marks a declaration authored via {name := expr} (vs the dialog): only typed
      // declarations unfold back to editable text, safe because the name lives in the text.
      // #952: the distribution case is claimed before the pick branch: an estimate RHS reads as a pick
      // to varDeclIsPick, and the pick path would freeze it into a display STRING. The record stores a
      // SEED, never samples, so every reader re-derives the identical array (references correlate).
      const declKind = varDeclKind(decl.expr, collectVars());
      let rec = null;
      if (declKind === 'dist') rec = { key: varKey(), name: decl.name, kind: 'dist', expr: decl.expr, seed: estNewSeed(), typed: true };
      else if (declKind === 'formula') rec = { key: varKey(), name: decl.name, expr: decl.expr, kind: undefined, rolled: undefined, typed: true };
      else {
        const pr = rollPickRecord(decl.expr);
        if (pr === null) return null;   // RHS resolves as neither math nor a pick source: stays literal
        rec = { key: varKey(), name: decl.name, kind: 'pick', expr: decl.expr, rolled: pr.rolled, versus: pr.versus, faces: pr.faces, typed: true };
      }
      (node.vars ||= []).push(rec);
      // a later brace in this same promotion pass may read the fresh name ({r := 1d20} {r == 20: …})
      resetDocCaches();
      return `[[var:${rec.key}]]`;
    },
    resolve: braceMarker,
  },
  { id: 'versus',
    // #1243: a BARE contest {A vs B} is an anonymous comparison, valid iff both sides resolve to a
    // number. Before dice so `2d6 vs 2d6` never reads as one broken dice expression.
    sniff(body, env) { const vs = parseVersus(body); return vs && versusValid(vs.left, vs.right, env.vars) ? vs : null; },
    classify: () => 'artifact',
    promote(vs, node, body) {
      // The pick-var machinery with an EMPTY name: collectVars skips a nameless var (no namespace
      // pollution), renderVarPill drops the `$name =` prefix, and it re-rolls / unfolds like the named form.
      const pr = rollPickRecord(body);
      if (pr === null || !pr.versus) return undefined;
      const rec = { key: varKey(), name: '', kind: 'pick', expr: body.replace(/\s+/g, ' ').trim(), rolled: pr.rolled, versus: pr.versus, typed: true };
      (node.vars ||= []).push(rec);
      resetDocCaches();
      return `[[var:${rec.key}]]`;
    },
    resolve: (vs, body, ctx) => versusText(rollVersus(vs.left, vs.right, ctx.vars)),   // both totals and the verdict
  },
  { id: 'cond',
    // {cond: then | else}. Before alternation, since the else-branch carries a top-level `|`.
    sniff: (body) => condParts(body),
    classify: () => 'artifact',
    // Wrapped in a brace so the synthetic origin rule expands through resolveBrace (which resolves the
    // conditional) rather than the rule-level `|` split.
    promote: (cp, node, body) => anonGrammarToken(node, `{${body}}`),
    resolve(cp, body, ctx) {
      // A roll can drive the branch: {{2d6} > 3: hit | miss} rolls the test each time the conditional
      // rolls. Resolve an embedded {…} and freeze a BARE die before evaluating. A brace-free, die-free
      // test (danger > 3) is untouched.
      let cond = cp.cond;
      if (cond.indexOf('{') >= 0) cond = expandTemplate(cond, ctx);
      if (mathHasDice(cond)) cond = freezeDiceInExpr(cond);
      // #540: the string-equality arm first (a quoted side makes it a TEXT comparison); not applicable
      // → the numeric evalMath path. NaN = a string condition whose ref can't resolve.
      // A condition gets the SAME scope a `{= }` on this point gets, so one name means one thing on one
      // point (P1, #1356): resolveNodeScope layers own props over ancestors over doc vars, and
      // expandAggExpr pre-substitutes sum()/count("…") so evalMath's number-only contract is untouched.
      // A node-less caller keeps the document-only scope, which is what the dialog previews want.
      // NOTE, deliberately NOT claimed: nodePropVars keeps NUMERIC props only, so a TEXT property still
      // cannot drive a string condition.
      const _scope = cookieNode ? resolveNodeScope(cookieNode, ancestorsOf(cookieNode), ctx.vars) : ctx.vars;
      const sv = strCondVerdict(cond, _scope);
      const v = sv !== null ? (isNaN(sv) ? null : sv) : evalMath(expandAggExpr(cond, cookieNode, _scope), _scope);
      if (v === null) return `{${cp.cond}?}`;             // condition couldn't resolve → visible marker (P4)
      // The chosen BRANCH gets the same widened scope as the test, or `{hp > 1: {= hp * 2} left | none}`
      // takes the right branch and then renders `? left`. Same scope on both sides of the colon.
      return expandTemplate(v ? cp.then : cp.else, _scope === ctx.vars ? ctx : { ...ctx, vars: _scope });
    },
  },
  { id: 'deck',
    // {shuffle|cycle|once|stopping: a | b | c}: a deck/cycle pill (a grammar record carrying mode/items
    // + draw state). Before alternation since the items carry a top-level `|`.
    sniff: (body) => seqParts(body),
    classify: () => 'artifact',
    promote(sp, node) {
      const rec = makeSeqGen(sp.mode, sp.items, undefined, sp.count);
      if (!rec) return undefined;
      (node.grammar ||= []).push(rec);
      return `[[grammar:${rec.key}]]`;
    },
    resolve(sp, body, ctx) {
      // Nested, a deck has no per-instance record to hold state, so it degrades to a uniform random
      // draw from its items (the stateful behaviour lives only in the standalone pill).
      if (sp.count > 1) {
        // #542: a counted shuffle nested in a rule deals N DISTINCT items per expansion, capped at the
        // item count: a fresh stateless shuffle each time.
        const tbl = sp.mode === 'shuffle' ? deckTable(sp.items, ctx.rules) : null;   // G6: over a named table
        if (tbl) {
          const order = weightedOrder(tbl.map(a => altWeight(a, ctx.vars)), srand);
          if (order.length) return order.slice(0, sp.count).map(i => expandTemplate(tbl[i].template, ctx)).join(' ').trim();
        }
        return shuffledIndices(sp.items.length, srand).slice(0, Math.min(sp.count, sp.items.length))
          .map(i => expandTemplate(sp.items[i], ctx)).join(' ').trim();
      }
      return expandTemplate(sp.items[Math.floor(srand() * sp.items.length)], ctx);
    },
  },
  { id: 'markov',
    // {markov: a→b, b→c}: an anonymous, typed markov pill. A NAMED chain stays a dialog feature.
    sniff: (body) => markovParts(body),
    classify: () => 'artifact',
    promote(mk, node) {
      const roll = makeTypedMarkovRoll(mk.def);
      if (!roll) return undefined;
      (node.markov ||= []).push(roll);
      return `[[markov:${roll.key}]]`;
    },
    resolve(mk) { const roll = makeTypedMarkovRoll(mk.def); return roll ? roll.path.join(' → ') : `{markov?}`; },
  },
  { id: 'deckAttempt', attempt: true,
    // UXP-253: `shuffle:` is a keyword-commit, like `seq`/`rule`/`oracle`/`meter`/`date`: reaching here
    // means the keyword WAS typed and its body did not parse. #1659: a counted shuffle ({shuffle 3: …}),
    // and any deck whose list is one search, are attempts too.
    sniff: (body) => /^shuffle\s*:/i.test(body) || /^shuffle\s+\d{1,2}\s*:/i.test(body) || deckSearchHint(body),
    reason: keywordKindReason,
  },
  { id: 'markovAttempt', attempt: true,
    sniff: (body) => /^markov\s*:/i.test(body),
    reason: keywordKindReason,
  },
  { id: 'familyName', attempt: true,
    // #1538: a family name with a colon ({deck: a | b | c}) is an attempt at a deck, not a pick between
    // "deck: a" and "b". It stays text so the cue can teach the mode. (The empty {deck: } is a stub.)
    sniff: (body) => familyNameAttempt(body),
    reason: (fam) => FAMILY_NAME_CUE[fam],
  },
  { id: 'seqDecl',
    // {seq Flow: BACKLOG DOING | SHIPPED}: a named [[seq:KEY]] pill, the typed twin of the @ Sequence
    // dialog. KEYWORD-COMMIT: once a body opens with `seq `, a tail that will not parse is INVALID,
    // otherwise a broken tail WITH a pipe would reach alternation and freeze a nonsense pill.
    // #1591: unless it is a colon-less pick that only starts with the word ({seq of events | timeline}).
    // A sequence is named doc-wide config: the pill is ATOMIC, and nested it is a marker.
    sniff: (body) => /^seq\s/i.test(body) && !colonlessKeywordPick(body) && { sd: seqDeclParts(body) },
    classify: (p) => p.sd ? 'artifact' : 'invalid',
    promote(p, node) {
      if (!p.sd) return null;
      // SPREAD, do not enumerate (#1404): seqDeclParts already returns exactly the record's shape, so
      // this door and the dialog door agree by construction and carry any field the parser gains later.
      const rec = { key: seqKey(), ...p.sd };
      (node.seq ||= []).push(rec);
      return `[[seq:${rec.key}]]`;
    },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'ruleDecl',
    // {rule tavern: The {adj} {noun}}: a registered [[grammar:KEY]] pill callable as {tavern} anywhere.
    // KEYWORD-COMMIT (the oracle/meter shape): a tail that will not parse is INVALID, never prose. That
    // verdict earns the .brace-attempt cue and engages promoteInlineShorthand's anti-shred guard;
    // without it a broken {rule x: The {a} {b}} would have its inner braces promoted as orphan pills.
    // #1591: a colon-less pick that only starts with the word ({rule of thumb | rule of law}) is not one.
    sniff: (body) => /^rule\s/i.test(body) && !colonlessKeywordPick(body) && { rd: ruleDeclParts(body) },
    classify: (p) => p.rd ? 'artifact' : 'invalid',
    promote(p, node) {
      if (!p.rd) return null;
      const roll = makeGrammarRoll(`${p.rd.name}: ${p.rd.rhs}`, p.rd.name);
      if (!roll) return null;   // a well-formed keyword with an unrollable tail stays literal
      // `typed: true` (not `anon`): a DECLARED name is the point of this form, so collectRules and
      // collectCallables must see it; resetDocCaches so a later brace in this pass can call it.
      roll.typed = true;
      (node.grammar ||= []).push(roll);
      resetDocCaches();
      return `[[grammar:${roll.key}]]`;
    },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'prop',
    // LEAN FLOOR: {prop KEY: VALUE} writes a property and CONSUMES the brace (it shows as a chip). An
    // empty value clears the key. {prop …} with no `key: value` is an ATTEMPT, not prose (UXP-253),
    // except a colon-less pick that only starts with the word ({prop up | lean on}, #1591).
    sniff(body) {
      const pd = propDeclParts(body);
      return pd ? { pd } : (/^prop\s/i.test(body) && !colonlessKeywordPick(body) && { pd: null });
    },
    classify: (p) => p.pd ? 'artifact' : 'invalid',
    promote(p, node) { if (!p.pd) return null; setProp(node, p.pd.key, p.pd.val); return ''; },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'date',
    // LEAN FLOOR: {date due: VALUE} / {date start: VALUE}, the sidecar date. An empty value is valid (it
    // clears the date); an unparseable one stays literal on exit, so the edit surface says so LIVE (#407).
    sniff: (body) => dateDeclParts(body),
    classify: (dd) => (!dd.val || parseDueDate(dd.val) !== null) ? 'artifact' : 'invalid',
    promote(dd, node, body, env, say) {
      if (!dd.val) { setDateProp(node, dd.key, ''); return ''; }        // empty → clear
      if (parseDueDate(dd.val) === null) {                               // invalid → stays literal {date …}
        if (typeof say === 'function') say('Not a valid date: ' + dd.val + '. ' + dateFormsHint()); // P4 parity with /due:value (#407)
        return null;
      }
      setDateProp(node, dd.key, dd.val); return '';
    },
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'query',
    // {query: is:todo | due:week}: a live [[query:KEY]] embedded search.
    sniff: (body) => queryParts(body),
    classify: () => 'artifact',
    promote(qp, node) {
      const rec = { key: queryKey(), expr: qp.expr };
      (node.query ||= []).push(rec);
      return `[[query:${rec.key}]]`;
    },
    // P1: a query/count is DOCUMENT-wide, nested or not, so these read `root` rather than
    // `cookieNode || root`; cookieNode stays the self-exclusion. {roll:} reads `root` too (#1107).
    resolve(qp) { const picked = pickFromQuery(qp.expr, root, cookieNode ? cookieNode.id : null); return picked || `{query: ${qp.expr}?}`; },
  },
  { id: 'count',
    // {count: <query>}: the SAME query sidecar with show:'count' (#541). Recomputed live each render.
    sniff: (body) => countParts(body),
    classify: () => 'artifact',
    promote(cnp, node) {
      const rec = { key: queryKey(), expr: cnp.expr, show: 'count' };
      (node.query ||= []).push(rec);
      return `[[query:${rec.key}]]`;
    },
    resolve: (cnp) => String(queryRows(cnp.expr, root, cookieNode ? cookieNode.id : null, 1).total),   // #541: 0 is a valid answer
  },
  { id: 'roll',
    // {roll: <search-query>}: pick a random point matching the query, DOCUMENT-wide (#1107), like its
    // siblings. Promotes to an anonymous grammar wrapping `origin: {roll: …}`, so it freezes and
    // re-rolls like any grammar pill. Before alternation: its query carries `|` for OR-clauses.
    sniff: (body) => rollParts(body),
    classify: () => 'artifact',
    promote(rlp, node, body) {
      // Freeze the first value with this brace's raw source hidden from its own query: while
      // `{roll: #tag}` is still in node.text, the host line MATCHES the tag it queries and could be
      // picked as its own first value. The token replaces the source right after promotion.
      const rawText = node.text;
      node.text = rawText.replace(`{${body}}`, '');
      let roll;
      try { roll = makeGrammarRoll(`origin: {${body}}`, 'origin'); }
      finally { node.text = rawText; }
      if (!roll) return undefined;
      roll.anon = true; (node.grammar ||= []).push(roll); return `[[grammar:${roll.key}]]`;
    },
    resolve(rlp) {
      // #899: `{roll folder: …}` draws from the whole reading set instead. hostId still excludes the
      // pill's own point on both paths, so a roll can never draw itself. A scope that changes with the
      // query's CONTENT is deliberately NOT offered (P1): `folder` stays the single opt-in widening.
      const hostId = cookieNode ? cookieNode.id : null;
      const picked = dealHits(rlp.folder ? queryHitsFolder(rlp.expr, hostId) : queryHits(rlp.expr, root, hostId, root), rlp.count);
      // The marker is inline TEXT, so it stays short; renderGrammarPill turns it into the tooltip
      // (UXP-232). It echoes the modifier so the marker reads back as the source that made it.
      return picked || `{roll${rlp.count > 1 ? ' ' + rlp.count : ''}${rlp.folder ? ' folder' : ''}: ${rlp.expr}?}`;
    },
  },
  { id: 'verbAttempt', attempt: true,
    // UXP-253 parity: query/count/roll committed to their keyword but the tail did not parse. Without
    // this `{count: }` / `{query:}` would fall through to 'literal' and leak its raw braces with no cue.
    sniff: (body) => /^(?:query|count|roll(?:\s+\d+)?(?:\s+folder)?)\s*:/i.test(body),
    reason: keywordKindReason,
  },
  { id: 'oracle',
    // {oracle: likely}: the band name is a closed set, so an unknown band is an ATTEMPT (#543). It
    // promotes to EXACTLY the anonymous Yes/No grammar the oracle dialog builds, and the BAND rides
    // the record so the pill round-trips its own words (#1499).
    sniff: (body, env) => /^oracle\s*:/i.test(body) && { orp: oracleParts(body) },
    classify: ({ orp }, body, env) => orp && (!orp.dynamic || !oracleOdds(orp.expr, env.vars).error) ? 'artifact' : 'invalid',
    promote({ orp }, node) {
      if (!orp) return null;
      // G2: a state-read oracle keeps its SOURCE as the rule, so every ask re-reads the variables. It
      // promotes only while its odds read; otherwise it stays literal with the attempt cue (P4).
      if (orp.dynamic) {
        if (oracleOdds(orp.expr, collectVars()).error) return null;
        const arg = orp.label + (orp.swing ? ' + swing' : '');
        const roll = makeGrammarRoll(`origin: {oracle: ${arg}}`, 'origin');
        if (!roll) return undefined;
        roll.anon = true; roll.oracle = arg; (node.grammar ||= []).push(roll); return `[[grammar:${roll.key}]]`;
      }
      const roll = makeGrammarRoll(`origin: ${orp.body}`, 'origin');
      if (!roll) return undefined;
      roll.anon = true;
      roll.oracle = orp.label.toLowerCase() + (orp.swing ? ' + swing' : '');   // rides _grammar with the rest of the record
      (node.grammar ||= []).push(roll); return `[[grammar:${roll.key}]]`;
    },
    resolve({ orp }, body, ctx) {
      if (!orp) return `{${body}?}`;
      if (!orp.dynamic) return expandTemplate(`{${orp.body}}`, ctx);   // #543: a Yes/No pick at the band's odds
      const o = oracleOdds(orp.expr, ctx.vars);   // G2: odds read at ask time; unreadable odds → marker (P4)
      return o.error ? `{${body}?}` : expandTemplate(`{${oracleOddsBody(o.pct, orp.swing)}}`, ctx);
    },
    reason: keywordKindReason,
  },
  { id: 'meter',
    // {meter: hp/hpmax}: a text-recipe pill (a live bar via resolveMeter, no sidecar, like {= sum()}).
    // The text IS the pill, so promotion leaves it as text; the keyword commits, so a malformed body
    // is an ATTEMPT. Top-level only: nested it is a marker.
    sniff: (body) => /^meter\s*:/i.test(body),
    classify: (p, body) => parseMeter(body) ? 'artifact' : 'invalid',
    promote: () => null,
    resolve: braceMarker,
    reason: keywordKindReason,
  },
  { id: 'action',
    // {HP -= damage}: an action pill, a text recipe like meter (run live on click). Before the
    // alternation/template kinds, since its rhs is a bare expression. Text, and top-level only.
    sniff: (body) => parseActionPill(body),
    classify: () => 'artifact',
    promote: () => null,
    resolve: braceMarker,
  },
  { id: 'repeat',
    // {3x: template}: emit the template N times. Promotes to an anonymous grammar wrapping the body.
    sniff: (body) => repeatParts(body),
    classify: () => 'artifact',
    promote: (rp, node, body) => anonGrammarToken(node, `{${body}}`),
    resolve(rp, body, ctx) {
      // Each expansion is independent (dice re-roll, rules re-pick), joined by a single space.
      // #545: a dice-shaped count ({2d4x: goblin}) rolls N fresh per expansion, clamped to [0, 99].
      let n = rp.n;
      if (rp.dice) {
        const terms = parseDice(rp.dice, ctx.vars);
        n = terms ? Math.max(0, Math.min(99, rollParsed(terms).total)) : 0;
      }
      const out = [];
      // stop the fan-out the moment the shared output budget is blown, so a nested {Nx:{Nx:…}} bomb
      // can't keep multiplying after the cap is hit (expandTemplate catches the depth; this the width).
      for (let i = 0; i < n; i++) {
        if (ctx && ctx.emitted !== undefined && ctx.emitted > GRAMMAR_OUTPUT_CAP) { out.push('…'); break; }
        out.push(expandTemplate(rp.template, ctx));
      }
      return out.join(' ').trim();
    },
  },
  { id: 'mod',
    // {beast.cap} / {3.ord}: a modified reference. A literal-integer base always resolves; an unknown
    // base is an attempt. Promotes through the grammar wrap (the load-bearing A1 decision: rule and var
    // bases both route through grammar, never the var-pill path).
    sniff: (body) => modParts(body),
    classify: (mp, body, env) => (/^\d+$/.test(mp.base) || braceRefResolves(mp.base, null, env)) ? 'artifact' : 'invalid',
    promote: (mp, node, body, env) => (/^\d+$/.test(mp.base) || env.rules[mp.base.toLowerCase()] || mp.base.toLowerCase() in env.vars)
      ? anonGrammarToken(node, `{${body}}`) : null,
    resolve(mp, body, ctx) {
      const low = mp.base.toLowerCase();
      let s;
      if (/^\d+$/.test(mp.base)) s = mp.base;             // literal integer base → apply mods to the digits
      else if (ctx.rules[low]) s = expandRule(low, ctx);
      else if (ownKey(ctx.vars, low)) s = formatVarValue(ctx.vars[low]);
      else return `{${mp.base}?}`;                         // undefined name → visible marker, mods not applied
      return applyMods(s, mp.mods);
    },
    // Name the fix, not just the miss.
    reason: (mp) => /^\d+$/.test(mp.base) ? undefined
      : 'No rule or variable named "' + mp.base + '" to build this from. Type {rule ' + mp.base + ': option | option} to define it as a rule.',
  },
  { id: 'field',
    // {weapon.damage}: a sub-rule field of a picked item (A6), or a dotted VARIABLE (a variable-base
    // projection like orc.hp). After mod so a modifier suffix wins the `.` overlap. An unresolved one
    // steps aside, so a long dotted variable can still claim it (dottedVar), and otherwise ends as
    // prose: {file.name} stays plain text at the top level, and nested, inside a generator, it is a
    // visible marker (P4).
    sniff: (body) => fieldParts(body),
    classify: (fp, body, env) => braceRefResolves(fp.base, fp.field, env) ? 'artifact' : undefined,
    promote(fp, node, body, env) {
      const b = fp.base.toLowerCase(), dotted = `${b}.${fp.field.toLowerCase()}`;
      // rules first; then a dotted VARIABLE promotes to a DISPLAY-ONLY var pill (a live value read,
      // like a bare {knownVar}); the A6 base var indirection keeps its grammar wrap last.
      if (env.rules[dotted] || env.rules[b]) { const t = anonGrammarToken(node, `{${body}}`); if (t) return t; }
      if (dotted in env.vars) return displayVarToken(node, body);
      if (b in env.vars) return anonGrammarToken(node, `{${body}}`);
      return undefined;
    },
    resolve(fp, body, ctx) {
      const s = resolveField(fp.base.toLowerCase(), fp.field.toLowerCase(), ctx);
      return s != null ? s : dottedVarReads(body, ctx.vars) ? undefined : `{${fp.base}.${fp.field}?}`;
    },
  },
  { id: 'fieldMod',
    // {weapon.damage.cap}: a field read shaped by modifiers (#545, A6 phase 2). Same verdicts as field:
    // unresolved, it steps aside, so the base variable {Orc.Name.s} of a base named Orc still reads.
    sniff: (body) => fieldModParts(body),
    classify: (fmp, body, env) => braceRefResolves(fmp.base, fmp.field, env) ? 'artifact' : undefined,
    promote(fmp, node, body, env) {
      const b = fmp.base.toLowerCase(), dotted = `${b}.${fmp.field.toLowerCase()}`;
      return (env.rules[dotted] || dotted in env.vars || env.rules[b] || b in env.vars) ? anonGrammarToken(node, `{${body}}`) : undefined;
    },
    resolve(fmp, body, ctx) {
      const s = resolveField(fmp.base.toLowerCase(), fmp.field.toLowerCase(), ctx);
      return s != null ? applyMods(s, fmp.mods) : dottedVarReads(body, ctx.vars) ? undefined : `{${body}?}`;
    },
  },
  { id: 'dottedVar',
    // {monsters.orc.hp[.mod…]}: a LONG dotted reference. Claims only when the longest dotted prefix is
    // a real variable (resolveDottedVar); otherwise later kinds read it, so an unrelated dotted phrase
    // stays literal text. Exact name → a display-only var pill; a modifier tail → the grammar wrap.
    sniff: (body, env) => dottedVarReads(body, env.vars),
    classify: () => 'artifact',
    promote: (dvp, node, body, env) => dvp.segs.join('.').toLowerCase() in env.vars
      ? displayVarToken(node, body) : anonGrammarToken(node, `{${body}}`),
    resolve: (dvp, body, ctx) => resolveDottedVar(dvp.segs, ctx.vars),
  },
  { id: 'dice',
    // {2d6}, {4d6kh3}, {2d6!}, {4dF}.
    sniff: (body, env) => diceish(body) && parseDice(body, env.vars),
    classify: () => 'artifact',
    promote(terms, node, body) {
      if (!diceShaped(body)) return undefined;
      const roll = makeDiceRoll(body);
      if (!roll) return undefined;
      (node.dice ||= []).push(roll); return `[[dice:${roll.key}]]`;
    },
    resolve: (terms, body) => diceShaped(body) ? String(rollParsed(terms).total) : undefined,
  },
  { id: 'diceTypo', attempt: true,
    // UXP-254: AFTER dice, because dice is the only pill form whose keyword is its SHAPE: placed earlier
    // it would condemn VALID Fate dice ({4dF}). The tail is a SINGLE letter on purpose: an existing pin
    // records that {2days} is prose.
    sniff: (body) => /^(\d+)d([a-z])$/i.exec(body),
    reason: (dm) => `Dice need a number of sides: try {${dm[1]}d6}. "${dm[2]}" is not a number.`,
  },
  { id: 'est',
    // {5 to 10}, {normal(8, 2)}: an uncertain estimate. SR-7: a constructor may reference variables.
    sniff: (body, env) => estParts(body, env.vars),   // the expr STRING (or null), not an object
    classify: () => 'artifact',
    promote(estE, node, body, env) {
      const rec = makeEstRoll(estE, env.vars);
      if (!rec) return undefined;
      (node.est ||= []).push(rec); return `[[est:${rec.key}]]`;
    },
    // A fresh seed per expansion, as the standalone pill does: a seed derived from the expression
    // string would give every nested estimate the same numbers (#952).
    resolve(ep, body, ctx) { const s = sampleUncertain(ep, 400, estNewSeed(), cookieNode || null, ctx.vars); return s ? formatDist(s) : `{est?}`; },
  },
  { id: 'condAttempt', attempt: true,
    // #1359: a body that reads as an attempted TEST is an attempt, not a two-way pick. Late, so every
    // legitimate colon form above has already claimed its body; nested it names the term it could
    // not read instead of a silent coin flip between "COND: THEN" and "ELSE".
    sniff: (body) => condAttempt(body),
    resolve: (p, body) => `{${splitCondTop(body, ':')[0].trim()}?}`,
    reason: (p, body) => condAttemptReason(body),
  },
  { id: 'keyword', attempt: true,
    // #1591: a keyword committed and nothing above accepted its tail, so it is an attempt, not a pick.
    // Without it {meter: a | b} would be announced as staying text and then frozen as "meter: a".
    sniff: (body) => keywordCommitted(body),
    reason: keywordKindReason,
  },
  { id: 'alternation',
    // {a | b 2 | c}: an anonymous grammar.
    sniff: (body) => { const alts = splitTopLevel(body, '|'); return alts.length > 1 && alts; },
    classify: () => 'artifact',
    promote: (alts, node, body) => anonGrammarToken(node, body),
    resolve: (alts, body, ctx) => expandTemplate(pickWeightedAlt(alts.map(parseAlt), ctx.vars).template, ctx),
  },
  { id: 'name',
    // {color} → a known rule/table; {strength} → a display-only variable pill. A stray {word} that
    // matches neither is an attempt at the top level and a marker nested.
    sniff: (body) => /^[a-z_][\w]*$/i.test(body),
    classify(p, body, env) {
      const low = body.toLowerCase();
      return (env.rules[low] || ownKey(env.vars, low) || varDistRec(env.vars, low)) ? 'artifact' : 'invalid';
    },
    promote(p, node, body, env) {
      const low = body.toLowerCase();
      if (env.rules[low]) { const t = anonGrammarToken(node, `{${body}}`); if (t) return t; }
      // #952: a distribution is not IN the resolved map (it is not a number), so the sibling lane is
      // consulted too, or {cost} stays raw prose for the very variable just declared.
      const cv = env.vars;
      if (low in cv || varDistRec(cv, low)) return displayVarToken(node, body);
      return null;
    },
    resolve(p, body, ctx) {
      const low = body.toLowerCase();
      if (ctx.rules[low]) return expandRule(low, ctx);
      if (ownKey(ctx.vars, low)) return formatVarValue(ctx.vars[low]);
      return `{${body}?}`;
    },
    reason: (p, body) => BARE_KEYWORD_REASON[body.toLowerCase()]
      || 'No rule or variable named "' + body + '" is defined. Type {rule ' + body + ': option | option} to make it a rule, {' + body + ' := 5} to make it a variable, or wrap it in backticks to keep it as text.',
  },
  { id: 'bracedMod',
    // {{a|b}.cap}: a modifier chain on an inline generator. Before template so a trailing .mod is a
    // modifier, not glued text. Valid iff the {…} base is a valid pill; promotes as one brace group so
    // the nested walk resolves the base and folds the modifiers.
    sniff: (body) => bracedModParts(body),
    classify: (bmc, body, env) => classifyBraceBody(bmc.inner.slice(1, -1), env.rules, env.vars) === 'artifact' ? 'artifact' : 'invalid',
    promote: (bmc, node, body, env) => classifyBraceBody(bmc.inner.slice(1, -1), env.rules, env.vars) === 'artifact'
      ? anonGrammarToken(node, `{${body}}`) : null,
    resolve: (bmc, body, ctx) => applyMods(expandTemplate(bmc.inner, ctx), bmc.mods),
    reason: templateReason,
  },
  { id: 'bracedDice',
    // {{a}d{b}} / {2d{sides}}: a parametrized die. Before template so it is a die, not glued text.
    // Params re-resolve each roll (a live pool size).
    sniff: (body) => bracedDiceParts(body),
    classify: () => 'artifact',
    promote: (p, node, body) => anonGrammarToken(node, `{${body}}`),
    resolve(p, body, ctx) {
      const terms = parseDice(expandTemplate(body, ctx), ctx.vars);
      return terms ? String(rollParsed(terms).total) : `{${body}?}`;   // params didn't make a valid die → marker (P4)
    },
  },
  { id: 'template',
    // {Ael|Bor}{ric|wyn} glue template (#916): ONE anonymous grammar whose single alternative is the
    // template. Template-SHAPED with a part that does not resolve is an ATTEMPT, so it earns the cue and
    // the anti-shred guard instead of being shredded into orphan pills; a bare-word chunk
    // ({see {color} sample}) fails templateAttempt and stays prose.
    sniff: (body) => templateAttempt(body),
    classify: (t, body, env) => t.bodies.every(b => classifyBraceBody(b, env.rules, env.vars) === 'artifact') ? 'artifact' : 'invalid',
    promote: (t, node, body, env) => t.bodies.every(b => classifyBraceBody(b, env.rules, env.vars) === 'artifact')
      ? anonGrammarToken(node, body) : null,
    resolve: (t, body, ctx) => t.bodies.every(b => classifyBraceBody(b, ctx.rules, ctx.vars) === 'artifact')
      ? expandTemplate(body, ctx) : `{${body}?}`,
    reason: templateReason,
  },
  { id: 'colonless', attempt: true,
    // #1501: a generate keyword one punctuation mark short ({shuffle {a|b}}). Only a nested brace can be
    // shredded, so only a nested brace triggers it. Not position-sensitive: it excludes any body
    // carrying its colon, so no valid form can reach it wherever it sits.
    sniff: (body) => colonlessGenerateKeyword(body),
    reason(ck) {
      // #1538: "needs a colon after deck" would send the reader to {deck: …}, which is the mistake.
      if (FAMILY_NAME_CUE[ck]) return FAMILY_NAME_CUE[ck];
      return `This needs a colon after ${ck}: try {` + (REPEAT_KEYWORD_RE.test(ck) ? `${ck}: {a|b}` : GENERATE_FORM_HINT[ck]) + '}.';
    },
  },
  { id: 'diceAttempt', attempt: true,
    // Dice-looking but unparseable: an attempted roll. Last, so every form above has had its chance.
    sniff: (body) => diceish(body),
    reason(p, body, env) {
      if (DICE_ATTEMPT.test(body.replace(/\s/g, ''))) return 'This looks like a dice roll but is missing its number of sides. Try a form like 2d6 or d20.';
      // #1776: dice that read, around a name with no value here. Name the value, as {= } does.
      const probe = diceArithProbe(body);
      const phrase = probe && mathReasonPhrase(mathErrorReason(probe, env.vars), probe);
      if (phrase) return 'This roll uses ' + phrase + '.';
      return 'This looks like a dice roll but could not be read. Try a form like 2d6 or d20+3.';
    },
  },
];
// The first kind that claims `body` for `walk`, and what it answered, or null when none does. Pure as
// far as the walk method is (promotion writes the node it is handed).
function braceClaim(walk, body, env, node, say) {
  for (const kind of BRACE_KINDS) {
    const fn = kind[walk] || (kind.attempt && BRACE_ATTEMPT[walk]);
    if (!fn) continue;
    const p = kind.sniff(body, env);
    if (!p) continue;
    const answer = walk === 'promote' ? fn(p, node, body, env, say) : fn(p, body, env);
    if (answer !== undefined) return { kind, p, answer };
  }
  return null;
}
// The id of the kind a body classifies as, or null for prose. Pure; the census reads it.
// test hook: the BRACE_KINDS census in tests/test.mjs is its only caller.
function braceKindOf(body, rules, vars) {
  return braceClaim('classify', String(body ?? '').trim(), { rules, vars })?.kind.id ?? null;
}
function classifyBraceBody(body, rules, vars) {
  body = (body || '').trim();
  if (!body) return 'literal';
  return braceClaim('classify', body, { rules, vars })?.answer ?? 'literal';
}

// #916: a GLUE TEMPLATE body — nested balanced {…} groups optionally glued to bare literal
// chunks — promotes as ONE anonymous grammar pill whose single alternative IS the template:
// {Ael|Bor}{ric|wyn} rolls one glued name, {Grey|Salt|Storm}haven one place name, {adj} {beast}
// one two-word phrase, and the pill re-rolls as a unit. This is the engine's EXISTING rule-level
// template expansion surfaced at the top level (a rule alternative like `a {color} {animal}`
// already expands this way) — no new syntax, just a promotion branch for it. The sniff is
// deliberately strict so prose braces stay prose (the escape hatch):
//   · at least one balanced nested {…} group; any unclosed brace or a newline → null;
//   · every whitespace-separated chunk carries a brace group ({see {color} sample} has bare
//     word chunks → prose, stays literal and its inner braces promote individually as before);
//   · every nested body itself classifies 'artifact' (resolvable NOW, the same rule as the
//     bare-name / {ref.mod} branches — prose mentioning an unknown {word} never becomes a
//     {word?} marker pill);
//   · the body must not end in a whitespace-separated {= …} group (parseAlt reads that as a
//     dynamic WEIGHT, which would silently truncate the template).
// Returns { bodies } (the nested brace bodies) or null. Pure — rules/vars are explicit.
// templateAttempt(body) — the STRUCTURAL half of templateParts, split out so the "is this shaped
// like a glue template?" question can be asked without also asking "do its parts resolve?".
// That distinction is the whole point: a body that is template-SHAPED but whose parts don't all
// resolve is an ATTEMPT (say why), while a body carrying bare-word chunks is prose (stay silent
// and let the inner braces promote on their own). Returns { bodies } or null. Pure — no rules/vars.
function templateAttempt(body) {
  body = (body || '').trim();
  if (!body || body.indexOf('{') < 0 || body.indexOf('\n') >= 0) return null;
  if (/\S\s+\{=\s*[^{}]*\}\s*$/.test(body)) return null;    // trailing {= …} = parseAlt's weight form (#1354: same [^{}] fence, kept in lockstep)
  const bodies = [];
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '}') return null;                            // stray close at top level
    if (ch === '{') {
      const j = matchBrace(body, i);
      if (j < 0) return null;                               // unclosed group
      bodies.push(body.slice(i + 1, j));
      i = j + 1; continue;
    }
    i++;
  }
  if (!bodies.length) return null;
  for (const chunk of body.split(/\s+/)) if (chunk && chunk.indexOf('{') < 0) return null;  // a bare-word chunk = prose
  return { bodies };
}
// test hook: only tests/test.mjs calls it; the `template` kind in BRACE_KINDS runs the same check inline.
function templateParts(body, rules, vars) {
  const t = templateAttempt(body);
  if (!t) return null;
  for (const b of t.bodies) if (classifyBraceBody(b, rules, vars) !== 'artifact') return null;
  return t;
}

// A short, human reason a {body} that CLASSIFIES 'invalid' will not become a pill — the tooltip
// for the display-mode .brace-attempt cue (the render-side twin of the edit-mode gr-bad marker).
// Only ever called on bodies classifyBraceBody already ruled 'invalid', so it explains a known
// attempt, never prose. AP-style copy (no em dashes). Pure + Node-testable.
// #1353: what to SAY when a brace will not promote. The reason, plus the OUTCOME: a reason
// alone ("uses a value that is not a number") does not tell a listener what happened to their text.
// Kept separate from braceAttemptReason because the tooltip does NOT want the outcome clause: the
// dotted underline already shows the brace did not promote, and repeating it there is noise.
//
// No fallback branch. braceAttemptReason always returns a sentence — its own last resort is "This
// looks like a pill but could not be created…" — so a `why ? … : …` here would be a branch that can
// never run and therefore can never be pinned, which is the #1133 class this codebase keeps removing.
// Pure; no DOM.
// ── #1505: what a body that is about to be DELETED says about itself ────────────────────────────
// The #1213 stub guard consumes an empty-bodied keyword pill ({= }, {roll: }, {count: }…) rather
// than leaving its braces to leak into the rendered prose. What the app SAYS while you type one must
// match: classifyBraceBody does not know what promotion will do, so the announcement comes from here
// (a near-identical {= 1200 + } DOES stay, so the two cannot share a sentence).
//
// ONE keyword list, ONE regex, ONE sentence per keyword, so the deletion and the words about it
// cannot drift apart. The sentences are per-keyword because a shared reason path would advise
// {cycle: }, {once: } and {stopping: } about {shuffle: …}, a form they had not typed.
const EMPTY_STUB_KEYWORDS = ['roll', 'count', 'query', 'shuffle', 'cycle', 'once', 'stopping',
                             'markov', 'oracle', 'seq', 'rule', 'prop', 'date'];
// #1538: the family names join the PREDICATE (an empty {deck: } vanishes like {shuffle: } and says
// why) but not the keyword list, which the #1215 guard holds to the published reference.
const EMPTY_STUB_RE = new RegExp('^(?:=|(?:' + EMPTY_STUB_KEYWORDS.concat(Object.keys(FAMILY_NAME_CUE)).join('|') + ')\\s*:)\\s*$', 'i');
// Pure. The single source of truth for "promotion will consume this body to nothing"; promoteBraceBodyIn
// tests the same predicate, so there is one answer to that question rather than two.
function braceBodyIsEmptyStub(body) { return EMPTY_STUB_RE.test(String(body ?? '').trim()); }
// #1591: the keywords that take a NAME before their colon ({rule tavern: …}). Every keyword commits only
// on its colon: `kw:` for all of them, and `kw name:` for these three, where the name holds no `|` or
// brace, so the colon belongs to the keyword and not to some later alternative. No colon, no keyword
// syntax: {rule of thumb | rule of law} is a pick, exactly like {markov chain | random walk}.
const NAME_COMMIT_KEYWORDS = ['seq', 'rule', 'prop'];
// An EMPTY tail after a bare `kw:` is never matched: that body belongs to the stub guard above.
const KEYWORD_COMMIT_RE = new RegExp('^(?:(?:' + [...new Set([...EMPTY_STUB_KEYWORDS, ...COLON_COMMIT_KEYWORDS, ...NAME_COMMIT_KEYWORDS])].join('|')
  + ')\\s*:(?!=)\\s*\\S|(?:' + NAME_COMMIT_KEYWORDS.join('|') + ')\\s+[^:|{}]*:(?!=))', 'i');
// #1591: did this body COMMIT to a reserved keyword? Both walks ask it immediately before their
// alternation arm, so a body reaching it is one its keyword's own parser already turned down. Without
// it the two walks would disagree on {meter: a | b}: an attempt in one, a pill reading "meter: a" in the other.
// A test reads this family back from every list the source keeps and from the classifier's own
// keyword sniffs, so a keyword added to any of them cannot skip this question. Pure.
function keywordCommitted(body) { return KEYWORD_COMMIT_RE.test(String(body ?? '').trim()); }
// #1591: a colon-less body with a top-level `|` that merely STARTS with seq, rule or prop. It is an
// ordinary pick, so the space-commit arms of both walks step aside for it ({rule of thumb | rule of
// law}, {prop up | lean on}). Without a pipe they keep their verdict: {prop hp} is still an attempt, and
// {rule x {a|b}} still is too, which is what keeps its inner pick from being shredded. Pure.
function colonlessKeywordPick(body) {
  return !keywordCommitted(body) && splitTopLevel(String(body ?? '').trim(), '|').length > 1;
}
// Each keyword's own form, matching guide/pill-syntax-reference.md. `=` is keyed by its symbol
// because that is its keyword. A test asserts every keyword in the list above has an entry.
const EMPTY_STUB_FORM = {
  '=':      'A calculation needs an expression: try {= 2 + 2}.',
  roll:     'A roll needs something to roll on: try {roll: #tag}.',
  count:    'A count needs a search: try {count: is:todo}.',
  query:    'A query needs a search: try {query: is:todo}.',
  shuffle:  'A shuffle needs a list to deal from: try {shuffle: a | b | c}.',
  cycle:    'A cycle needs a list to step through: try {cycle: a | b | c}.',
  once:     'A once list needs options: try {once: a | b | c}.',
  stopping: 'A stopping list needs options: try {stopping: a | b | c}.',
  markov:   'A markov chain links states with arrows: try {markov: a→b, b→c}.',
  oracle:   'An oracle needs an odds word: try {oracle: likely}.',
  seq:      'A sequence needs a name and its states: try {seq status: active | done}.',
  rule:     'A rule needs a name and options: try {rule tavern: The Bell | The Anchor}.',
  prop:     'A property needs a key and a value: try {prop hp: 12}.',
  date:     'A date needs a key and a value: try {date due: tomorrow}.',
};
// The sentence for an empty stub, or null if this body is not one. Pure; no DOM.
function emptyStubAnnounce(body) {
  const b = String(body ?? '').trim();
  if (!braceBodyIsEmptyStub(b)) return null;
  const kw = b[0] === '=' ? '=' : b.slice(0, b.indexOf(':')).trim().toLowerCase();
  const form = EMPTY_STUB_FORM[kw] || FAMILY_NAME_CUE[kw];   // #1538: {deck: } teaches the mode
  // The OUTCOME clause is the whole point of #1505: it names what actually happens to the text,
  // and it says it while there is still time to fill the pill in.
  return (form ? form + ' ' : '') + 'This empty pill is removed when you leave the point.';
}

function braceAttemptAnnounce(body, rules, vars) {
  // #1505: outcome first, so an empty stub never claims "It stays plain text".
  const stub = emptyStubAnnounce(body);
  if (stub) return stub;
  return braceAttemptReason(body, rules, vars) + ' It stays plain text.';
}

function braceAttemptReason(body, rules, vars) {
  body = (body || '').trim();
  // #1814: the kind that classified the body explains it, so the reason and the cue cannot disagree.
  const env = { rules, vars }, hit = body ? braceClaim('classify', body, env) : null;
  return (hit && hit.kind.reason && hit.kind.reason(hit.p, body, env))
    || (!hit && keywordReason(body, vars))   // an unclaimed keyword-shaped body ({cycle:}) still names its form
    || 'This looks like a pill but could not be created. Check the syntax, or wrap it in backticks to keep it as text.';
}

// What pill type will a valid {body} become? Returns [pillType, detail|null].
// Mirrors classifyBraceBody's branch order (same signature) so callers can pair
// classify + label in one step without running the classification twice.
// pillType: 'dice' | 'math' | 'grammar' | 'var'; detail: extra context string or null.
function braceTypeLabel(body, rules, vars) {
  body = (body || '').trim();
  if (!body) return ['pill', null];
  if (body[0] === '=') return ['math', null];
  if (condParts(body)) return ['grammar', null];                       // {cond: a|b}
  if (seqParts(body)) return ['grammar', null];                        // {shuffle: a|b|c}
  if (markovParts(body)) return ['markov', null];                      // {markov: a→b, b→c}
  if (seqDeclParts(body)) return ['seq', null];                        // {seq Flow: A B | C}
  const rdl = ruleDeclParts(body);                                     // {rule tavern: The {adj} {noun}}
  if (rdl) return ['grammar', rdl.name];
  if (queryParts(body)) return ['query', null];                        // {query: is:todo}
  if (countParts(body)) return ['query', 'count'];                     // {count: is:todo} (#541)
  if (oracleParts(body)) return ['grammar', 'oracle'];                 // {oracle: likely} (#543)
  if (parseMeter(body)) return ['meter', null];                        // {meter: hp/hpmax} — a text-recipe pill, rendered live like {= sum()}
  if (parseActionPill(body)) return ['action', null];                  // {HP -= damage} — click-to-apply a mutation
  if (repeatParts(body)) return ['grammar', null];                     // {3x: template}
  if (bracedModParts(body)) return ['grammar', null];                  // {{a|b}.cap} — modified inline generator
  if (bracedDiceParts(body)) return ['dice', null];                    // {{a}d{b}} — parametrized die
  if (modParts(body)) return ['grammar', null];                        // {beast.cap}
  rules = rules || {}; vars = vars || {};
  const fp0 = fieldParts(body);                                        // {weapon.damage}
  if (fp0) {
    const b = fp0.base.toLowerCase(), dotted = `${b}.${fp0.field.toLowerCase()}`;
    // a dotted VARIABLE (variable-base projection) labels as a var with its live value,
    // like a bare {knownVar}; rules keep claiming the grammar label first.
    if (rules[dotted] || rules[b]) return ['grammar', body];
    if (Object.prototype.hasOwnProperty.call(vars, dotted)) {
      const val = vars[dotted];
      const display = typeof val === 'string' ? val : +Number(val).toPrecision(4);
      return ['var', body + ' = ' + display];
    }
    if (Object.prototype.hasOwnProperty.call(vars, b)) return ['grammar', body];
  }
  const fmp1 = fieldModParts(body);                                    // {weapon.damage.cap} (#545)
  if (fmp1) {
    const b = fmp1.base.toLowerCase(), dotted = `${b}.${fmp1.field.toLowerCase()}`;
    if (rules[dotted] || Object.prototype.hasOwnProperty.call(vars, dotted) || rules[b] || Object.prototype.hasOwnProperty.call(vars, b)) return ['grammar', body];
  }
  const dvp1 = dottedVarParts(body);                                   // {monsters.orc.hp[.mod…]}
  if (dvp1 && resolveDottedVar(dvp1.segs, vars) != null) {
    const bare = dvp1.segs.join('.').toLowerCase();
    // an exact dotted var with no modifier tail labels as a var; a modifier tail → grammar
    if (Object.prototype.hasOwnProperty.call(vars, bare)) {
      const val = vars[bare];
      const display = typeof val === 'string' ? val : +Number(val).toPrecision(4);
      return ['var', body + ' = ' + display];
    }
    return ['grammar', body];
  }
  if (diceShaped(body) && parseDice(body, vars)) return ['dice', null];
  if (estParts(body, vars)) return ['estimate', null];                 // {5 to 10} / {lo to hi}
  if (splitTopLevel(body, '|').length > 1) return ['grammar', null];
  if (/^[a-z_][\w]*$/i.test(body)) {
    const low = body.toLowerCase();
    if (rules[low]) return ['grammar', body];
    if (Object.prototype.hasOwnProperty.call(vars, low)) {
      const val = vars[low];
      const display = typeof val === 'string' ? val : +Number(val).toPrecision(4);
      return ['var', body + ' = ' + display];
    }
  }
  return ['pill', null];
}

// Escape a plain-text segment for edit mode, wrapping each top-level {…} that
// would promote to a pill (or was unfolded from an existing artifact) in a
// .gr-src span so it reads as editable grammar text.
// unfoldedSet: optional Set of {sh} strings from the current unfold session —
// always highlighted even if classifyBraceBody says it would not promote (e.g. {color} when
// the rule isn't defined yet in this document).
function highlightGrammarText(str, unfoldedSet) {
  let out = '', run = '', i = 0;
  const rules = collectRules(), vars = collectVars();
  const codeSpans = codeSpanRanges(str);   // a `{2d6}` inside inline code is literal, not grammar-styled (matches promote)
  const flush = () => { if (run) { out += escHtml(run); run = ''; } };
  while (i < str.length) {
    if (str[i] === '{' && !inCodeSpan(codeSpans, i)) {
      const j = matchBrace(str, i);
      if (j > i) {
        const brace = str.slice(i, j + 1);
        const cls = (unfoldedSet && unfoldedSet.has(brace)) ? 'artifact'
          : classifyBraceBody(str.slice(i + 1, j), rules, vars);
        if (cls !== 'literal') {
          flush();
          // NO caret anchor after a .gr-src span (unlike atomic pills below). The span
          // is editable text; an anchor here interacts with checkInlineHighlight's
          // re-render to make the reference UNDELETABLE on the picker-apply path
          // (Backspace eats the ZWSP, the re-render regenerates it — a no-op loop).
          // The style-bleed this leaves unsolved is tracked as UXP-28.
          // 'invalid' = an attempted formula that will NOT promote — marked gr-bad so
          // the user can tell a typo from intended literal text (UXP-6).
          out += cls === 'artifact'
            ? `<span class="gr-src">${escHtml(brace)}</span>`
            : `<span class="gr-src gr-bad" title="Not recognized, so it stays plain text">${escHtml(brace)}</span>`;
          i = j + 1; continue;
        }
      }
    }
    run += str[i++];
  }
  flush();
  return out;
}

// A sentinel placed right after each ATOMIC pill span (contenteditable=false) in
// edit mode — and only those; see the .gr-src note in highlightGrammarText for why
// editable spans must NOT get one. anchorEditInlines() resolves each sentinel: when
// the next thing is another element or the end of the content (i.e. NO following
// text node), it becomes a ZWSP caret anchor — a text node the caret can render
// inside, so the caret is visible right after a trailing atomic pill. When a text
// node already follows, the sentinel is dropped (that text node is the caret's
// landing spot; no extra dead arrow-stop). Pure.
const EDIT_ANCHOR = '\x00';
function anchorEditInlines(html) {
  return html.replace(/\x00(?=<|$)/g, ZWSP).replace(/\x00/g, '');
}
// #1935: true when nothing but ZWSP caret anchors lies between `offset` and the edge of `text`
// that Backspace (back) or Delete would reach. Pure.
function zwspOnlyToward(text, offset, back) {
  const s = back ? text.slice(0, offset) : text.slice(offset);
  return !s.replace(new RegExp(ZWSP, 'g'), '');
}
// The atomic pill chip the collapsed caret sits against, looking past ZWSP anchors, or null.
function pillChipBeside(content, back) {
  const sel = window.getSelection();
  if (!sel?.isCollapsed || !sel.rangeCount || !content.contains(sel.anchorNode)) return null;
  const n = sel.anchorNode, step = x => back ? x.previousSibling : x.nextSibling;
  let sib;
  if (n.nodeType === Node.TEXT_NODE) { if (!zwspOnlyToward(n.data, sel.anchorOffset, back)) return null; sib = step(n); }
  else sib = n.childNodes[back ? sel.anchorOffset - 1 : sel.anchorOffset];
  while (sib?.nodeType === Node.TEXT_NODE && zwspOnlyToward(sib.data, 0, false)) sib = step(sib);
  return sib?.nodeType === Node.ELEMENT_NODE && sib.matches('[data-token]') ? sib : null;
}

// Build the innerHTML for a node in edit mode: plain text segments are HTML-escaped
// (with {…} grammar styled), [[TYPE:KEY]] tokens for artifacts that have no inline
// form render as contenteditable=false pill spans (edited via the pencil/dialog);
// inline-able artifacts are unfolded to {…} text by enterEdit before this runs.
function editModeHTML(node) {
  const TOKEN_RE = /(\[\[(dice|markov|math|var|grammar|seq|est|query):([a-z0-9]+)\]\])/gi;
  // Build a set of shorthands that were unfolded from existing artifacts — always
  // styled as .gr-src even if classifyBraceBody says it would not promote (e.g. {color} when
  // the rule isn't currently defined in the document).
  const unfolded = _unfoldData.get(node);
  const unfoldedSet = unfolded?.length ? new Set(unfolded.map(u => u.sh)) : null;
  let html = '', last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(node.text)) !== null) {
    if (m.index > last) html += highlightGrammarText(node.text.slice(last, m.index), unfoldedSet);
    const [, raw, type, key] = m;
    let pill;
    if (type === 'dice')    pill = renderDicePill(key, node.dice?.find(d => d.key === key));
    else if (type === 'markov')    pill = renderMarkovPill(key, node.markov?.find(d => d.key === key));
    else if (type === 'math')      pill = renderMathPill(key, node.math?.find(d => d.key === key));
    else if (type === 'est')       pill = renderEstPill(key, node.est?.find(d => d.key === key));
    else if (type === 'grammar')   pill = renderGrammarPill(key, node.grammar?.find(d => d.key === key));
    else if (type === 'seq')       pill = renderSeqPill(key, node.seq?.find(d => d.key === key));
    else if (type === 'query')     pill = renderQueryPill(key, node.query?.find(d => d.key === key));
    else                           pill = renderVarPill(key, node.vars?.find(d => d.key === key));
    html += `<span contenteditable="false" data-token="${escQ(raw)}">${pillWithRole(pill)}</span>${EDIT_ANCHOR}`;
    last = m.index + m[0].length;
  }
  if (last < node.text.length) html += highlightGrammarText(node.text.slice(last), unfoldedSet);
  return anchorEditInlines(html);
}

function enterEdit(content, node) {
  chromeReturn = null; // editing a point supersedes any pending chrome-Escape return
  if (node.type === 'base') {
    if (content.dataset.editing) return;
    if (selectedIds.size > 0) clearSelection();
    selAnchorId = node.id;
    content.dataset.editing = '1';
    content.dataset.prevText = node.text;
    // Hide the interactive widget; show raw markdown text so the user can edit it.
    const tbl = content.querySelector('.md-table-host');
    if (tbl) tbl.style.display = 'none';
    content.contentEditable = 'true';
    content.textContent = node.text;
    activeContentId = node.id;
    selFocusId = node.id;
    scheduleReconcile();
    return;
  }
  if (selectedIds.size > 0) clearSelection();
  selAnchorId = node.id;
  selFocusId = node.id;
  content.dataset.editing = '1';
  content.dataset.prevText = node.text; // baseline for a lightweight text-undo entry
  // Reopened, the point counts by its new text: move what is held against the old, once, here.
  for (const p of new Set([builderState, heldPlace])) if (p?.nodeId === node.id) {
    p.offset = reopenedOffset(node, p.offset); p.back = reopenedOffset(node, p.back);
  }
  unfoldArtifacts(node); // inline-able [[type:key]] tokens → editable {…} grammar text
  content.dataset.openText = node.text;
  _typedWidths = null;
  content.innerHTML = editModeHTML(node);
  activeContentId = node.id;
  scheduleReconcile(); // raw markdown text may differ in height from rendered HTML
}

// When applyInlineReplace flushes the active edit mid-insert (its `ed.blur()`), the
// blur runs exitEdit, which serializes the edit BUFFER to node.text — and the buffer
// does not yet hold the token being inserted (it's spliced right after). Pruning there
// would drop the sidecar record the @-dialog onResult just pushed (its `[[type:key]]`
// isn't in node.text yet), leaving a broken "missing data" pill. So the prune is
// suppressed for that one transient flush; the next real exitEdit (when the user leaves
// the point — token now present) prunes correctly. See applyInlineReplace.
let _suppressPruneOnFlush = false;
// Set when a STRUCTURAL change happens mid-edit (e.g. link-and-create adds a new
// point). A full render() is forbidden mid-edit (it would destroy the active
// contenteditable/caret), but on edit EXIT it is safe — exitEdit honors this flag
// and does a whole-tree render so the new point actually appears, instead of the
// partial single-node re-render that would leave the sibling stub invisible.
let _pendingFullRender = false;
// #1596: the text a point's edit is judged against once the command browser has taken focus from it
// ({ id, text }, or null). See editStampVerdict. Set by the blur that opens the browser, read and
// cleared by that point's next commit.
let _editStampCarry = null;
// #1596: the point's text without the trigger run the open command browser holds, or null when the
// browser is not open on this point. builderState.offset is in edit coordinates and the node has
// refolded by the time exitEdit stamps, so the run is cut the way an apply cuts it (#1396). The front
// door (Ctrl+K, the toolbar, /builder) typed no trigger, so nothing is cut.
function builderOwnText(node) {
  const st = builderState;
  if (!st || st.nodeId !== node.id || !ioCard.classList.contains('builder-open')) return null;
  if (!st.trigger) return node.text;
  const text = builderSpliceText(node), off = builderSpliceOffset(node, st.offset);
  return stripTriggerRun(text, off, (st.query || '').length).text;
}
// #1795: everything a point holds except its children, as one comparable string. exitEdit bumps the
// generation only when this differs across the commit: typing already bumped it per keystroke, so a
// point left unchanged is not an edit, and bumping anyway made every caret move to another point
// rebuild every document cache (the unlinked-references walk among them). Pure.
function ownStateSig(node) {
  return JSON.stringify({ ...node, children: undefined });
}
function exitEdit(content, node) {
  // Record where the caret stood (unfolded coordinates) so a chrome excursion —
  // search / file menu / help — can restore it on Escape (armChromeReturn).
  {
    const sel = window.getSelection();
    lastEdit = {
      id: node.id,
      offset: sel?.anchorNode && content.contains(sel.anchorNode) ? getCaretOffset(content) : null,
      t: Date.now(),
    };
  }
  const prevText = content.dataset.prevText ?? '';
  const sigBefore = ownStateSig(node);   // #1795: before the commit touches anything
  const untouched = editableText(content) === content.dataset.openText;   // nothing typed since it was opened
  node.text = editableText(content);
  node.text = collapseTaskKeywordCollision(node.text);   // a retyped keyword replaces a task-marker continuation too (run first, see comment)
  node.text = collapseDoubledKeyword(node.text);   // #947: a retyped state keyword replaces the continuation's prefix, never stacks

  if (node.type === 'base') {
    // Re-read with block awareness: a #+TBLFM: line typed on a fresh Enter lands in a
    // <div> block, which editableText would glue onto the grid (no newline) and drop.
    node.text = editableTextBlocks(content);
    delete content.dataset.editing;
    delete content.dataset.prevText;
    content.contentEditable = 'false';
    markDirty();
    if (activeContentId === node.id) activeContentId = null;
    recordTextEdit(node.id, prevText, node.text);
    // #519: if this edit ADDED a hashtag (the point now has one the prior text didn't),
    // the tag roster may have crossed the "worth rolling on" threshold — nudge once about
    // {roll: #tag}. Cheap: the tag-count scan only runs when a tag was newly typed, and the
    // Guided-only + once-ever guards inside short-circuit the rest.
    if (/(?<![a-zA-Z0-9])#[\d_-]*[a-zA-Z]/.test(node.text) && node.text !== prevText) maybeNudgeRoll();   // the #827 letter rule: a bare "#1" is not a tag, so it never nudges
    const tblfm = extractTblfm(node.text); // the user may have typed/edited a #+TBLFM: line
    // A #+TBLFM: fragment that didn't land on its own line can't be associated with the
    // grid; surface it instead of silently dropping the formula (P4 feedback).
    if (!tblfm && /#\+TBLFM:/i.test(node.text)) flashHint('Put #+TBLFM: on its own line under the table');
    const parsed = parseTable(node.text);
    if (parsed) {
      // B3: promote typed {…} shorthand PER CELL (the promoteLoadedShorthand base loop), so
      // the markdown-edit path produces the same pills as the cell focusout and load paths —
      // never the whole-text promoter (#788, the cross-cell shred).
      for (const row of parsed.rows) for (let c = 0; c < row.length; c++) {
        const r = promoteCellShorthand(node, row[c]);
        if (r.changed) row[c] = r.text;
      }
      // Normalize: re-serialize so every row has pipe formatting (guards against
      // rows typed without | in the markdown editor), keeping the formula recipe beside it.
      node.text = serializeTable(parsed) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
      mtCommitEpilogue(node); // B2 prune + the post-promotion generation re-bump + recipe recompute
      if (isVarBase(node)) {
        // B1: a projecting variable base's values may have changed — repaint every
        // referencing point, not just this widget (editing has ended, so a full render
        // is safe; the non-table else-branch below already renders the same way).
        _pendingVarBaseRender = false;
        render();
      } else if (_pendingVarBaseRender) {
        // A varbase cell edit elsewhere deferred its outline repaint to this exitEdit
        // (scheduleVarBaseRender found an editor live) — honor it now instead of the
        // cheap local rebuild, so the deferred reference repaint isn't dropped.
        _pendingVarBaseRender = false;
        render();
      } else {
        content.textContent = '';
        content.appendChild(buildTableWidget(node, isQueryBase(node))); sayLongDecimalShown();
      }
    } else {
      // User removed the table structure — re-derive type and full re-render.
      const et = deriveTypeFromText(node.text);
      node.type = et ?? 'ul';
      render();
    }
    scheduleReconcile();
    return;
  }

  const declsBefore = typedVarDeclSnapshot(node); // for the ripple warning (O1a)
  // #1357: did this edit change what names resolve, and how far does the change reach?
  const varsBefore = nameSetSignature(collectVars()), propsBefore = nameSetSignature(nodePropVars(node));
  const propsJsonBefore = JSON.stringify(node.props || []);   // #1369: the one sidecar with no inline token
  // #1375: did this point match the ACTIVE search before the commit? Only a true -> false move is
  // worth saying; a row that never matched is on screen as an ancestor for context, not as a hit.
  // Tested against prevText on a shallow probe, NOT against the live node: exitEdit has already
  // assigned `node.text = editableText(content)` by this line, so asking the node directly answers
  // for the post-edit text and the before/after comparison can never differ. (Props are safe to read
  // live here — promoteInlineShorthand has not run yet, so they are still the pre-commit ones.)
  const matchedSearchBefore = searchTerms.length ? nodeMatchesSearch({ ...node, text: prevText }) : false;
  refoldArtifacts(node); // restore untouched unfolded {…} to their original pills (keeps frozen state)
  promoteInlineShorthand(node); // promote any new/edited {…} shorthand to fresh pills
  maybeNudgeFirstPill(node); // #H: greet the user's first self-authored pill once (reads _promotedLit from the promote above)
  maybeNudgeField(node); // a bare "cost: 120" tail is a beginner reaching for a field; teach /prop once (never rewrites text)
  // A hand-typed `[[Name]]` (no #) is a beginner reaching for a link the picker would write as
  // `[[#id]]`. Resolve the unambiguous case to that exact token on commit; on zero/many matches
  // leave it literal and point once at the picker. Text is only rewritten for a single exact match.
  { const lr = resolveTypedLinks(node.text, root, node.id);
    node.text = lr.text;
    _typedWidths = { id: node.id, spans: rebaseSpans(_promotedEdits, lr.edits) };
    if (lr.unresolved.length) maybeNudgeTypedLink(lr.unresolved[0]); }
  warnVarDeclRipple(node, declsBefore, prevText); // announce value changes / confirm orphaning renames
  // A paragraph never re-derives: `# `/`> `/`- [ ]` on ANY line (the first included) is
  // markdown rendered inside the prose, not a change of what the point IS (see
  // checkMdBlockPrefix — the same guard, live). Only explicit doors leave para.
  const et = node.type === 'para' ? null : deriveTypeFromText(node.text);
  if (et) node.type = et;
  else if (node.type in BLOCK_PREFIX_MAP || node.type === 'todo' || node.type === 'divider' || node.type === 'ol') node.type = 'ul';
  if (node.type !== 'para') node.folded = false;   // the fold is para-only (matches rederiveFromText)
  if (node.type === 'base') node.cards = false;   // #955: a base is its own widget, never a corkboard
  // Derive checked from the text (keyword DONE / all task markers checked) so
  // strikethrough + hide-done stay in sync — text is the source of truth
  const wasDone = todoDoneFromText(prevText);
  // UXP-143: the "Done, now hidden" cue for ALL commit paths, at the ONE chokepoint every edit passes through.
  // If this edit just turned the point done AND show-done is off, it will vanish on the next render, so say so
  // once (P4). node.type is a derived hint, so gate on todo-ness by text.
  // recurring task completed by typing #DONE / the state-cycle chord: roll forward + re-open (#462).
  // Do this BEFORE the hidden-cue (a rescheduled task isn't hidden) and re-derive checked.
  commitTodoDone(node, wasDone, flashHint);   // #1502: one writer, shared with every non-edit door
  if (node.checked) flashHiddenIfDone(node, wasDone);
  // #1507: keep what the prune DROPPED, so the undo entry recorded below can put it back. Restoring
  // the text restores the [[type:key]] token, and prune can only ever delete -- nothing else in the
  // app can bring the record back, so undo would otherwise leave a "(missing data)" pill.
  const droppedHere = _suppressPruneOnFlush ? null : pruneArtifacts(node); // (skipped on a mid-insert flush — see _suppressPruneOnFlush)
  if (fnNodeId === node.id) updateFnPanel(node); // keep open panel in sync after a prune
  delete content.dataset.editing;
  if (ownStateSig(node) !== sigBefore) markDirty();   // #1795: leaving an unchanged point is not an edit
  // #1357: this edit may have supplied a name that other points' braces were waiting on (a
  // property on this point, which its descendants inherit, or a doc variable). Gated on the NAMES
  // changing, so ordinary typing never pays for the sweep, and SCOPED to how far each kind of name
  // reaches: a doc variable document-wide, a property down its own subtree only. markDirty() above
  // already bumped _varsVer (or nothing changed), so collectVars() here is the post-edit map.
  const promotedPending =
      nameSetSignature(collectVars()) !== varsBefore ? retryPendingBraces(root)
    : nameSetSignature(nodePropVars(node)) !== propsBefore ? retryPendingBraces(node)
    : [];
  if (promotedPending.length) markDirty();   // the sweep wrote text + sidecars
  // The text is final from here. Both were read off it as typed, and are used on the reopened point.
  lastEdit.offset = reopenedOffset(node, lastEdit.offset);
  if (chromeReturn?.id === node.id) chromeReturn.offset = reopenedOffset(node, chromeReturn.offset);
  if (_pendingFullRender || _pendingVarBaseRender) {
    // A structural change during this edit (link-and-create added a point) needs
    // the WHOLE tree repainted, not just this node — safe now that edit is ending
    // (the base-table path likewise calls render() from exitEdit). This also
    // repaints live-title backlink sources for free, so the partial path below is skipped.
    // _pendingVarBaseRender rides the same door: a varbase cell edit deferred its
    // outline repaint because this editor was live (B1) — fire it now.
    _pendingFullRender = false;
    _pendingVarBaseRender = false;
    render();
  } else {
    content.innerHTML = renderContentHTML(node); applyPillTitlePolicy(content);
    // Live-title links and mirrors pointing here re-render NOW, not at the next
    // full render() — an edit must not leave stale captions/transclusions on
    // screen (UXP-4). Off-screen sources have no DOM and render fresh on scroll.
    if (node.text !== prevText) {
      // #917: with subtree transclusion, an edit anywhere UNDER a mirrored target changes that
      // mirror's rows — so repaint the backlink sources of this node AND every ancestor (a
      // mirror of any ancestor may transclude this point). Bounded by tree depth; the
      // backlinks map is the cached collectLinks. Deduped so a source repaints once.
      const backlinks = collectLinks().backlinks;
      const srcIds = new Set();
      for (let n = node; n; n = parentOf(n.id) || null) {
        const bl = backlinks[n.id];
        if (bl) for (const srcId of bl) srcIds.add(srcId);
      }
      for (const srcId of srcIds) {
        if (srcId === node.id) continue;
        const src = nodeById(srcId);
        if (src) repaintNodeContent(src);
      }
      // #801 (UXP-194): an edit commit can change document-wide computed
      // state — variables, words()/rollup inputs, check props — so repaint every OTHER
      // visible point that displays computed values. Without this, a {= 2*pi*r} pill keeps
      // its old number after r changes and a words(subtree) target never ticks (the values
      // recompute per render, so they need this repaint).
      repaintComputedDependents(node.id);
    }
    // #1357: a point promoted by the retry sweep is not a "computed" point yet as far as the
    // sweep above is concerned (its brace was raw text a moment ago), so repaint it explicitly.
    for (const p of promotedPending) { if (p.id === node.id) continue; const n = nodeById(p.id); if (n) repaintNodeContent(n); }
    // #1281/#1373: the property chips and the point-and-click doors live OUTSIDE `.node-content`,
    // which is the only thing the repaints above touch, so a commit that attached a property or made
    // a list totalable would show neither until the next full render.
    for (const id of affordanceDirtyIds(node, parentOf(node.id) || null)) refreshRowChrome(id);
    // #1240: the same commit can make the VIEW parent's list totalable, and its doors do
    // not live on a row, so refreshRowChrome above cannot reach them.
    refreshViewDoors();
  }
  if (activeContentId === node.id) activeContentId = null;
  // #467: stamp created/edited only when the point's own text actually changed (same signal
  // recordTextEdit uses for undo). Structural moves + child edits never reach here, so they
  // don't stamp — "edited" means "I changed what this point says".
  // #1596: the trigger that opened the command browser is not something the point says (editStampVerdict).
  const carried = _editStampCarry && _editStampCarry.id === node.id ? _editStampCarry.text : null;
  const sv = editStampVerdict({ text: node.text, prevText, carried, builderOwn: builderOwnText(node) });
  if (sv.carry != null) _editStampCarry = { id: node.id, text: sv.carry };
  else if (carried != null) _editStampCarry = null;
  // A copy, or a point undo gave back, can still spell a pill `{…}`. Closing it makes the pill and is no edit: no stamp,
  // no undo step, and redo stays. Not when it attached a property, which undo must take off, or what was typed before the
  // command browser opened is still to be judged (carried).
  const asOpened = untouched && carried == null && !promotedPending.length && JSON.stringify(node.props || []) === propsJsonBefore;
  if (sv.stamp && !asOpened) stampEdit(node);
  if (!asOpened) recordTextEdit(node.id, prevText, node.text, propsJsonBefore, JSON.stringify(node.props || []), droppedHere); // O(1) undo entry, only if changed
  // #1357: the retry's rewrites are recorded AFTER the user's own edit, so the first undo takes the promotions
  // back off and the second the value; the other order shows live pills whose value has just gone.
  // The committed point is skipped: the entry above already spans it, and a second would need two undos.
  for (const p of promotedPending) { if (p.id === node.id) continue; const n = nodeById(p.id); if (n) recordTextEdit(n.id, p.before, n.text); }
  { const msg = pendingBraceMessage(promotedPending.length); if (msg) flashHint(msg); }
  { const m = offSearchMessage(matchedSearchBefore, searchTerms.length ? nodeMatchesSearch(node) : true, searchQuery); if (m) flashHint(m); }
  delete content.dataset.prevText; delete content.dataset.openText;
  hideSlashMenu(); hideBraceMenu(); tagPicker.hide(); emojiPicker.hide(); hideBracePreview(); updateSelToolbar(); scheduleReconcile();
}

// #801 (UXP-194): repaint visible points whose DISPLAY depends on
// document-wide computed state — math pills (vars, rollups, words()), var pills,
// estimate rollups, query pills, progress cookies — plus visible check chips. A full
// render() is unsafe here (exitEdit runs inside a blur that may be mid-click into
// another point), so patch innerHTML per node: the same surgical idiom as the
// backlink-source repaint in exitEdit. Skips the just-committed node (already
// repainted), live editors (never clobber a caret), and bases (own machinery).
// #1109: does this point's rendered output depend on document-wide state? Pure + DOM-free so it
// can be pinned in Node. Math/var/estimate/query pills read the variable map or the tree; a progress
// cookie counts children. Generative pills (dice/grammar/markov/roll) are deliberately absent: they
// freeze until clicked, so repainting them would silently change a value the user is reading.
function isComputedNode(node) {
  if (!node) return false;
  return !!((node.math?.length) || (node.vars?.length) || (node.est?.length) || (node.query?.length)
    || /\[[\/%]/.test(node.text || ''));
}

function repaintComputedDependents(exceptId) {
  // #1109: the worklist is derived from the MOUNTED ROWS, not from a set filled as a render side
  // effect: a DOC_CACHES-registered set would be emptied by the resetDocCaches() that
  // promoteBraceBodyIn runs inside exitEdit BEFORE this sweep, and a lazily populated set misses
  // points not yet rendered. The rows are bounded by virtualization and the predicate is a field test, so
  // the scan costs far less than the innerHTML rebuilds it gates.
  for (const el of document.querySelectorAll('.node-content[data-id]')) {
    const nid = el.dataset.id;
    if (nid === exceptId || el.dataset.editing) continue;
    const n = nodeById(nid);
    if (!n || n.type === 'base' || !isComputedNode(n)) continue;
    el.innerHTML = renderContentHTML(n); applyPillTitlePolicy(el);
  }
  document.querySelectorAll('.prop-check[data-props-id]').forEach(chip => {
    const n = nodeById(chip.dataset.propsId);
    if (!n) return;
    const fresh = buildCheckChip(n);
    if (fresh) chip.replaceWith(fresh); else chip.remove();
  });
}

function caretFromPoint(x, y) {
  try {
    if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (!p) return null;
      const r = document.createRange(); r.setStart(p.offsetNode, p.offset); r.collapse(true); return r;
    }
  } catch(_) {}
  return null;
}
