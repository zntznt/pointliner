
// ─── render-list context globals ─────────────────────────────────────────────
// Set by renderContentHTML before calling mdToHtml so that mdInline token
// handlers can access the node's per-feature data without extra arguments.
let diceRenderList = null;
let queryRenderList = null;   // node.query for the current render node (query pill)
let markovRenderList = null;
let mathRenderList = null;
let estRenderList = null;
let varRenderList    = null;
let seqRenderList    = null;
let grammarRenderList = null;
// The node currently being rendered, so mdInline can compute a [/] / [%]
// progress cookie against its tasks. Null outside a node render → cookies stay
// literal text in any other mdInline caller (breadcrumbs, search, etc.).
let cookieNode = null;
// #1584: a long decimal a math pill just showed (#1333), or null. renderMathPill only NOTES it, so
// the HTML builders (mdInline, mdToHtml, the exports) touch no storage and fire no toast. The paints
// that put pills on screen clear it first and say it after (sayLongDecimalShown): renderContentHTML,
// and buildTableWidget with its callers. A preview, an export or the guide never gets to say it.
let _longDecimalShown = null;
// withHostScope(node, fn) — run fn with cookieNode set to the host point, restoring whatever was
// there before (the save/restore idiom the math/estimate dialog previews already use).
//
// cookieNode is ALSO how a {roll:} finds the subtree it is documented to draw from: resolveBrace's
// roll branch reads `cookieNode || root` as its scope. {roll:} never resolves during a render: it
// freezes at PROMOTION (a blur handler) and re-resolves at REROLL (post-render), so without this a
// {roll: #tag} inside one subtree would draw from the whole document. Wrap those two chokepoints in
// this instead of the roll branch alone: a {roll:} also
// reaches the expander nested inside an alternation, a conditional, a glue template, a {ref.mod},
// a {base.field}, a deck's items (expanded at draw time) and a pick var.
function withHostScope(node, fn) {
  const save = cookieNode;
  cookieNode = node || null;
  try { return fn(); } finally { cookieNode = save; }
}
// Collected variable map {name: value} for the current render; a SNAPSHOT of collectVars() taken by
// the render setup (withRenderContext, for renderContentHTML, mtInline, rerollInEdit), read by mdInline and the pill
// renderers it calls. #1581: current only while a render is painting. Anything that can run outside
// one (search, check chips, the Check dialog) reads collectVars(), which is the registered,
// _varsVer-keyed cache; a census test fails on a new reader outside the render path.
let globalVarMap = {};
let globalRuleMap = null; // document-wide grammar rule map, cached per _varsVer — the globalVarMap twin for collectRules() (render-only, like globalVarMap)
// Positional (per-node) variable map for the node currently rendering — the variables
// VISIBLE AT that node (declarations above it), set by renderContentHTML via varMapAt(node).
// The render-path pill readers use this; search / check eval use collectVars() (document-wide).
// Defaults to globalVarMap so any reader outside a node render still resolves globally.
let renderVarMap = {};
let renderPosVarMap = null;   // #767: per-pill positional var maps (key -> map) for the node being rendered; null = share renderVarMap
// #1832: the ONE place the per-point render globals are set and put back. Every route that paints a
// point's pills (a row, a mirror, a base cell, an edit-mode reroll, a dialog preview) runs fn inside
// it, so a new sidecar list is one line here, and a throw or a nested render cannot strand any of
// them. ctx: vars = the scope its pills read, posVars = per-pill maps (#767) or null, docVars /
// rules = fresh document snapshots (left set after, like a row's; see globalVarMap).
function withRenderContext(node, ctx, fn) {
  const saved = [diceRenderList, markovRenderList, mathRenderList, estRenderList, varRenderList,
    grammarRenderList, seqRenderList, queryRenderList, cookieNode, renderVarMap, renderPosVarMap];
  const outside = cookieNode === null;   // no host point: not inside another render
  if (ctx.docVars) globalVarMap = ctx.docVars;
  if (ctx.rules !== undefined) globalRuleMap = ctx.rules;
  const n = node || {};   // a dialog preview may have no host point yet (a new pill), as withHostScope allows
  diceRenderList    = n.dice    || null;
  markovRenderList  = n.markov  || null;
  mathRenderList    = n.math    || null;
  estRenderList     = n.est     || null;
  varRenderList     = n.vars    || null;
  grammarRenderList = n.grammar || null;
  seqRenderList     = n.seq     || null;
  queryRenderList   = n.query   || null;
  cookieNode        = node || null;
  renderVarMap      = ctx.vars;
  renderPosVarMap   = ctx.posVars || null;
  try { return fn(); } finally {
    [diceRenderList, markovRenderList, mathRenderList, estRenderList, varRenderList,
      grammarRenderList, seqRenderList, queryRenderList, cookieNode, renderVarMap, renderPosVarMap] = saved;
    if (outside) renderVarMap = globalVarMap;   // outside a render, readers get the document map (its declared default)
  }
}
let _varsCacheVer = -1, _varsVer = 0, _varsCached = {}; // doc-cache: collectVars — bespoke (Proxy/cycle side effects), registered read only; _varsVer is the shared generation counter (see DOC_CACHES)
regDocCache('collectVars', { read: () => collectVars() });
let _varCycles        = new Set(); // names that participate in a reference cycle
let _varShadowedKeys  = new Set(); // sidecar keys whose name is overridden by a later declaration
let _varActiveExprs   = {};        // name -> expr for the last/active declaration of each var
