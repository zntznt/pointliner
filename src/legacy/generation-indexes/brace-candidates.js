
// Document-wide callable name index: variables (with resolved values), grammar
// rules (named roll tables ARE one-rule grammars since the collapse), and named
// markov chains — grouped for the brace autocomplete picker. Cached on _varsVer
// like collectVars/collectRules.
let _callablesCacheVer = -1, _callablesCached = []; // doc-cache: collectCallables (see DOC_CACHES)
regDocCache('collectCallables', { read: () => collectCallables() });
function collectCallables(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache && _callablesCacheVer === _varsVer) return _callablesCached;
  const vars = collectVars(rootNode);
  const varList = Object.keys(vars).sort().map(nm => ({ group: 'var', name: nm, val: vars[nm] }));
  const useRoot = useCache ? root : rootNode;
  const ruleSet = new Set(), chainSet = new Set();
  function gather(node) {
    for (const g of (node.grammar || [])) {
      if (g.anon) continue;  // anonymous shorthand pill — keep its `origin` out of the callable index (UXP-33)
      if (!node.text.includes(`[[grammar:${g.key}]]`)) continue;
      const p = parseRules(g.def);
      if (p) for (const nm of Object.keys(p.rules)) ruleSet.add(nm.toLowerCase());
    }
    for (const mk of (node.markov || [])) {
      if (mk.name && node.text.includes(`[[markov:${mk.key}]]`)) chainSet.add(mk.name.toLowerCase());
    }
    for (const c of node.children) gather(c);
  }
  if (useRoot?.children) for (const c of useRoot.children) gather(c);
  const ruleList  = [...ruleSet ].sort().map(n => ({ group: 'rule',  name: n }));
  const chainList = [...chainSet].sort().map(n => ({ group: 'chain', name: n }));
  const result = [...varList, ...ruleList, ...chainList];
  if (useCache) { _callablesCacheVer = _varsVer; _callablesCached = result; }
  return result;
}

// Filter a collectCallables() list by prefix (case-insensitive, anchored at start).
// Empty prefix returns the full list. Pure; no DOM access.
function filterBraceCandidates(callables, prefix) {
  if (!prefix) return callables;
  const lo = prefix.toLowerCase();
  return callables.filter(c => c.name.startsWith(lo));
}

// The generative FORMS the { picker offers alongside document names — the whole
// {…} surface, not just rules/vars (every content-sniffed
// brace form has an in-place front door, P2). Each `insert` is the *existing*
// shorthand the engine already promotes to a pill on exitEdit — so the picker mints
// ZERO new syntax (P5): it types what a user could already type, just teachably.
// `sel` is a [start,end) span within `insert` selected for type-to-replace (a
// caret when start===end). `keys` are extra prefixes the form matches on (so `{sum`
// surfaces the roll-up, `{shuffle` the deck). Order = teaching order (common first).
// `guide` names the concept-guide entry id the form's help mark opens (Guided + Standard); `desc`
// is the one-line gloss shown in Guided (verbose). Both are optional per form.
const BRACE_FORMS = [
  { label:'math',        keys:['math','calc'],                                        insert:'{= }',                 ph:null,  guide:'math',          desc:'calculate a value live' },
  { label:'roll-up',     keys:['rollup','sum','avg','min','max','count','total'],      insert:'{= sum(prop)}',        ph:'prop', guide:'rollups',       desc:"total a property over this point's children" },
  { label:'word count',  keys:['words','wordcount','readtime'],                        insert:'{= words(subtree)}',   ph:'subtree', guide:'rollups',       desc:'count words in this point and below' },
  { label:'dice',        keys:['dice','roll'],                                         insert:'{2d6}',                ph:'2d6',  guide:'dice',          desc:'roll dice, click to re-roll' },
  { label:'contest',     keys:['contest','opposed','versus','vs','margin','attack','defend'], insert:'{hit := 2d6 vs 2d6}', ph:'hit', guide:'contest',       desc:'pit two rolls, read the margin' },
  { label:'pick',        keys:['pick','alt','choice','weighted'],                      insert:'{a | b | c}',          ph:'a',  guide:'grammar',       desc:'pick one at random from a list' },
  { label:'conditional', keys:['cond','conditional','if'],                             insert:'{cond: then | else}',  ph:'cond',  guide:'gen-conditions',desc:'show one text or another by a test' },
  { label:'deck',        keys:['deck','shuffle','cycle','once','stopping','sequence'], insert:'{shuffle: a | b | c}', ph:'a | b | c',guide:'deck',          desc:'draw without repeats, or cycle in order' },
  { label:'repeat',      keys:['repeat','times'],                                      insert:'{2x: template}',       ph:'template', guide:'grammar',       desc:'repeat a template N times' },
  { label:'modifier',    keys:['modifier','mod','cap','title','upper','lower'],        insert:'{name.cap}',           ph:'name',  guide:'gen-modifiers', desc:'reshape output: capitalize, a/an, plural' },
  { label:'item field',  keys:['item','field'],                                        insert:'{item.field}',         ph:'item',  guide:'gen-rules',     desc:'read a field off a picked item' },
  { label:'estimate',    keys:['estimate','uncertain','normal','uniform'],             insert:'{5 to 10}',            ph:'5 to 10',  guide:'estimates',     desc:'an uncertain value with a range' },
  { label:'odds',        keys:['odds','hypergeom','draw','probability','chance'],       insert:'{= hypergeom(60, 24, 10, 3)}', ph:'60, 24, 10, 3', guide:'odds', desc:'odds of drawing at least N of something, no replacement' },
  { label:'simulate',    keys:['simulate','montecarlo','simulation','oddsroll'],       insert:'{= simulate(2000, 2d6, >= 8)}', ph:'2000, 2d6, >= 8', guide:'odds', desc:'the percent of N rolls that clear a bar' },
  { label:'query',       keys:['query','search','list','embed'],                       insert:'{query: is:todo}',     ph:'is:todo', guide:'query',         desc:'a live list of matching points' },
  { label:'count',       keys:['count','tally','number','howmany','tag'],              insert:'{count: is:todo}',     ph:'is:todo', guide:'query',         desc:'a live count of points matching a #tag or search' },
  { label:'roll',        keys:['roll','rollpick','outline','randompoint'],             insert:'{roll: is:todo}',      ph:'is:todo', guide:'roll-query',    desc:'pick one random matching point' },
  { label:'meter',       keys:['meter','gauge','bar','hp','hearts'],                   insert:'{meter: 10/100}',      ph:'10/100', guide:'meter',         desc:'a bar of a value against its max' },
  { label:'action',      keys:['action','apply','button','damage','spend','subtract','increment','decrement','roll'], insert:'{hp -= 1d6}', ph:'hp', guide:'action', desc:'a button that changes a stat when clicked (the amount can roll, {hp -= 1d6})' },
  { label:'markov',      keys:['markov','chain','walk'],                               insert:'{markov: a→b, b→c}',   ph:'a→b, b→c', guide:'markov',        desc:'generate text in a style you seed' },
  { label:'oracle',      keys:['oracle','yesno','yes','no'],                           insert:'{oracle: likely}',     ph:'likely', guide:'oracle',        desc:'a weighted yes/no answer' },
  { label:'sequence',    keys:['sequence','seq','state','workflow','status'],          insert:'{seq Flow: BACKLOG DOING | SHIPPED}', ph:'Flow', guide:'sequences', desc:'define a custom to-do workflow' },
  { label:'rule',        keys:['rule','name','named','table','grammar','define'],      insert:'{rule name: a | b | c}', ph:'name', guide:'gen-rules',   desc:'name a picker so you can reuse it anywhere' },
];
// Filter BRACE_FORMS by prefix (label or any key, anchored). Empty prefix = all.
// Returns fresh {group:'form', …} objects for the merged menu. The type-to-replace span
// is DERIVED from the row's `ph` placeholder string (ph:null = a collapsed caret before
// the closing brace, the {= } case), so it cannot desync from the scaffold (#736). Pure; no DOM.
// The mapped rows are CONSTANT — built once (sel derived from ph here), filtered by
// reference per call. The old per-keystroke .map() allocated 18 fresh objects on every
// input after a bare `{` (the forms menu is always non-empty since #715), for identical
// results (#736). Rows are read-only by contract (renderBraceMenu/braceApply only read).
const BRACE_FORM_ROWS = BRACE_FORMS.map(f => {
  const at = f.ph ? f.insert.indexOf(f.ph) : f.insert.length - 1;
  return { group:'form', name:f.label, insert:f.insert, sel: f.ph ? [at, at + f.ph.length] : [at, at], guide:f.guide, desc:f.desc };
});
function filterBraceForms(prefix) {
  const lo = (prefix || '').toLowerCase();
  if (!lo) return BRACE_FORM_ROWS;
  return BRACE_FORM_ROWS.filter((r, i) => r.name.startsWith(lo) || BRACE_FORMS[i].keys.some(k => k.startsWith(lo)));
}

// The DEFAULT (highlighted) candidate for the forms+names picker: row 0 — unless the
// typed prefix IS one of this doc's own callable names. A fully typed exact name is
// near-proof of intent: `{count` on a doc with a `count` rule must Enter-complete
// {count} again, not splice the count form's scaffold into the text (the P1
// muscle-memory inversion, #730). Only the SELECTION moves — the display order stays
// forms-first (discovery intact, no group headers jumping mid-keystroke) and the
// user's name sits one visible highlight down the same list. A prefix that exactly
// matches only a form label (`{dice` with no callable named dice) keeps the form:
// applying a scaffold is the discoverable action, and Escape covers the rare literal
// intent. Pure; callable names are lowercase by construction (collectVars/-Callables).
function defaultBraceChoice(matches, prefix) {
  if (!prefix) return 0;
  const exact = matches.findIndex(x => x.group !== 'form' && x.name === prefix);
  return exact === -1 ? 0 : exact;
}
