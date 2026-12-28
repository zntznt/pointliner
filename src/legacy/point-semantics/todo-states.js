
// Leading #STATUS word candidate (`#TODO`, `#NEXT`, etc.); only a member of
// knownStates() is recognized. Bare `TODO` (no `#`) is plain text, never a badge.
const LEAD_WORD_RE = /^#([A-Z][A-Z0-9_-]*)(?=[\s\[]|$)/;

// Split a node's text into { keyword, priority, body }. No keyword → keyword '',
// priority null, body = the whole text. Priority is only read after a keyword.
// `states` is the recognized-keyword set (defaults to the document's, cached).
// keyword is returned WITHOUT the leading `#` (e.g. 'TODO', not '#TODO').
function parseTodo(text, states) {
  const s = text == null ? '' : String(text);
  let km = s.match(LEAD_WORD_RE);
  // Most rows are prose. Do not walk the document for custom sequences until a leading
  // state-shaped word can actually use them (explicit caller-provided sets still win).
  if (!km) return { keyword: '', priority: null, body: s };
  if (states === undefined) states = knownStates();
  if (!states.has(km[1])) return { keyword: '', priority: null, body: s };
  let rest = s.slice(km[0].length).replace(/^\s+/, '');  // km[0] = '#KEYWORD'
  // #947: a leading RUN of state keywords collapses to the LAST one (last-typed wins). Enter after a
  // `#TODO` writes `#TODO ` into the sibling; typing `#NEXT [#B] …` there means NEXT, not "#TODO with
  // a stray #NEXT hashtag and an unparsed priority". Only CONSECUTIVE leading keywords collapse — a
  // keyword after ordinary text (`#TODO call #NEXT week`) stays a mid-sentence hashtag.
  let nk;
  while ((nk = rest.match(LEAD_WORD_RE)) && states.has(nk[1])) {
    km = nk; rest = rest.slice(nk[0].length).replace(/^\s+/, '');
  }
  let priority = null;
  const pm = rest.match(/^\[#([A-Za-z])\]\s*/);
  if (pm) { priority = pm[1].toUpperCase(); rest = rest.slice(pm[0].length); }
  return { keyword: km[1], priority, body: rest };
}

// Re-serialize a parsed todo to `#keyword [#P] body`, trimming cleanly when the
// keyword / priority are absent. Inverse of parseTodo (modulo whitespace).
function formatTodo({ keyword, priority, body }) {
  const head = [keyword ? '#' + keyword : '', priority ? '[#' + priority + ']' : ''].filter(Boolean).join(' ');
  body = body || '';
  return head ? (body ? head + ' ' + body : head) : body;
}
// The same for a state or priority just chosen: with no words yet the space stays, or the next letter runs into it.
function chosenTodo(t) { return formatTodo(t) + (t.keyword && !t.body ? ' ' : ''); }
// #947: collapse a leading RUN of ≥2 state keywords to the canonical single-keyword form
// (`#TODO #NEXT [#B] body` → `#NEXT [#B] body`). Pure; returns the text UNCHANGED when there is
// no doubled keyword, so a normal todo's whitespace is never touched. Applied on edit commit so a
// keyword typed over a continuation prefix REPLACES it rather than stacking (parseTodo already
// reads the last keyword for the render; this keeps the stored text clean too).
function collapseDoubledKeyword(text, states = knownStates()) {
  const s = text == null ? '' : String(text);
  const km = s.match(LEAD_WORD_RE);
  if (!km || !states.has(km[1])) return s;
  const after = s.slice(km[0].length).replace(/^\s+/, '');
  const nk = after.match(LEAD_WORD_RE);
  if (!nk || !states.has(nk[1])) return s;   // no second leading keyword → nothing to collapse
  return formatTodo(parseTodo(s, states));
}
// The app's OTHER to-do dialect collision: a TASK-MARKER continuation prefix
// (`- [ ] `, pre-filled by Enter after a checkbox task) immediately followed by a freshly-typed
// STATE KEYWORD (`- [ ] #TODO body`). parseTodo only recognizes a keyword at the very start of the
// text, so the marker silently swallows it as inert task-body text — the #TODO/#NEXT/etc. renders
// as plain (or hashtag-styled) decoration, never registers as a real state, with no visual cue that
// anything failed. Same "a retyped marker replaces the stale continuation, never stacks" principle
// #947 already established for two colliding state keywords — just the other marker pair. A bare
// `#KEYWORD` at text-start is ALREADY unconditionally treated as a state everywhere in the app
// (parseTodo/deriveTypeFromText), so this closes a gap in that same rule rather than introducing a
// new ambiguity. Unconditional on the text pattern (mirrors collapseDoubledKeyword — no separate
// "was this a continuation" check needed). Called BEFORE collapseDoubledKeyword at the exitEdit
// chokepoint so a compound collision (`- [ ] #TODO #NEXT body`) fully collapses to `#NEXT body`.
function collapseTaskKeywordCollision(text, states = knownStates()) {
  const s = text == null ? '' : String(text);
  const m = s.match(TASK_STRIP_RE);
  if (!m) return s;
  const after = s.slice(m[0].length);
  const km = after.match(LEAD_WORD_RE);
  if (!km || !states.has(km[1])) return s;   // no recognized keyword right after the task marker → leave alone
  return after;
}

// Step through an ordered cycle list with wraparound; unknown current → start.
function cycleIn(list, current, dir) {
  const i = list.indexOf(current);
  const at = i < 0 ? 0 : i, n = list.length;
  return list[((at + dir) % n + n) % n];
}
function cyclePriority(current, dir = 1) { return cycleIn(PRIO_CYCLE, current || null, dir); }

// Text-level mutators the DOM calls. Clearing the keyword also drops the priority
// (a bare [#A] without a state is meaningless); priority cycling is a no-op when
// there's no keyword.
function cycleTodoState(text, dir = 1, seqs = allSequences()) {
  // Parse against the states of ALL these sequences (not just knownStates()/root) so a custom
  // keyword like #DOING is recognized as the current state, then cycle within its OWN sequence
  // (#508): a custom-sequence state must advance to the next state of ITS sequence, not get
  // ripped into the default To-do cycle (list.indexOf(-1) → TODO, which also left the old keyword
  // in the body → "#TODO #DOING …"). The badge-click picker + Enter-continuation were already
  // sequence-aware; this keyboard cycle was the one state control that wasn't.
  const states = new Set(seqs.flatMap(sq => sq.states));
  const t = parseTodo(text, states);
  const sq = sequenceForKeyword(t.keyword, seqs) || DEFAULT_SEQUENCE;
  const keyword = cycleIn(['', ...sq.states], t.keyword || '', dir);
  return chosenTodo({ keyword, priority: keyword ? t.priority : null, body: t.body });
}
function cycleTodoPriority(text, dir = 1) {
  const t = parseTodo(text);
  if (!t.keyword) return text == null ? '' : String(text);
  return chosenTodo({ keyword: t.keyword, priority: cyclePriority(t.priority, dir), body: t.body });
}

// Sort key for ordering sibling todos: not-done before done, then priority
// (A<B<C<none), then active-state order. Compare element-wise (see compareTodo).
function todoSortKey(text) {
  const t = parseTodo(text);
  const sq = sequenceForKeyword(t.keyword);
  const done = keywordIsDone(t.keyword) ? 1 : 0;
  const prio = t.priority ? TODO_PRIOS.indexOf(t.priority) : TODO_PRIOS.length;
  // A no-keyword or unrecognized point sorts after every known state (of any
  // sequence), not at the default set's length — that magic number was the last
  // hardcoded coupling to TODO_STATES (#510). Infinity is always largest.
  const state = sq ? sq.states.indexOf(t.keyword) : Infinity;
  return [done, prio, state];
}
function compareTodo(a, b) {
  const ka = todoSortKey(a), kb = todoSortKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  return 0;
}

// Sort a node's children by a property key, ascending. Numbers sort naturally; dates sort
// as epoch-days; strings sort alphabetically. Children without the property sink to the end.
// Returns the sorted array (also mutates in place). Pure — callers supply pushUndo/render.
function sortChildrenByProp(node, key) {
  const lk = key.toLowerCase();
  node.children.sort((a, b) => {
    const av = childPropNumber(a, lk) ?? (a.props?.find(p => p.key.toLowerCase() === lk)?.val || '');
    const bv = childPropNumber(b, lk) ?? (b.props?.find(p => p.key.toLowerCase() === lk)?.val || '');
    if (av === bv) return 0;
    if (av === '' || av == null) return 1;
    if (bv === '' || bv == null) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return av - bv;
    return String(av).localeCompare(String(bv));
  });
  return node.children;
}

// Direct setters for a one-click state/priority picker (vs. the cycle helpers).
// setTodoState('', …) clears the keyword (and its priority). Unknown keywords are
// clamped to '' and unknown priorities to null, so a picker can't write garbage.
function setTodoState(text, keyword, states = knownStates()) {
  const t = parseTodo(text, states);
  const kw = states.has(keyword) ? keyword : '';
  return chosenTodo({ keyword: kw, priority: kw ? t.priority : null, body: t.body });
}
function setTodoPriority(text, priority) {
  const t = parseTodo(text);
  if (!t.keyword) return text == null ? '' : String(text);   // no priority without a state
  const p = TODO_PRIOS.includes(priority) ? priority : null;
  return chosenTodo({ keyword: t.keyword, priority: p, body: t.body });
}
