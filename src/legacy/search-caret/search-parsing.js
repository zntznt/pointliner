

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
