
// Emphasis / highlight / sub / sup — runs on already-escaped text. Shared by the
// main inline pass and by link text so emphasis works inside links.
function mdEmph(s) {
  s = s.replace(/==([^=\n]+?)==/g,'<mark class="md-hl">$1</mark>');
  // bold+italic: *** works anywhere; ___ only at word boundaries so a___b stays literal
  s = s.replace(/\*\*\*((?!\s)[\s\S]*?(?<!\s))\*\*\*/g,'<strong><em>$1</em></strong>');
  s = s.replace(/(?<!\w)___(?![\s_])([\s\S]*?)(?<![\s_])___(?!\w)/g,'<strong><em>$1</em></strong>');
  // bold: ** anywhere; __ only at word boundaries so snake__case stays literal
  s = s.replace(/\*\*((?!\s)[\s\S]*?(?<!\s))\*\*/g,'<strong>$1</strong>');
  s = s.replace(/(?<!\w)__(?![\s_])([\s\S]*?)(?<![\s_])__(?!\w)/g,'<strong>$1</strong>');
  // italic: * anywhere; _ only at word boundaries so snake_case stays literal
  s = s.replace(/\*((?!\s)[^*\n]*?(?<!\s))\*/g,'<em>$1</em>');
  s = s.replace(/(?<!\w)_(?![\s_])([^_\n]*?)(?<![\s_])_(?!\w)/g,'<em>$1</em>');
  s = s.replace(/~~([\s\S]*?)~~/g,'<del>$1</del>');          // strikethrough (before sub)
  s = s.replace(/\+\+([\s\S]*?)\+\+/g,'<u>$1</u>');           // underline (non-standard)
  s = s.replace(/~(?!~)([^~\s]+?)~/g,'<sub>$1</sub>');        // subscript H~2~O
  s = s.replace(/\^([^\^\s]+?)\^/g,'<sup>$1</sup>');          // superscript X^2^
  return s;
}

// Depth guard + save/restore wrapper for rendering a target node's HTML inside
// another node's inline render pass. Prevents clobbering the caller's render-list
// globals, and caps transclusion depth at 1 so A↔B cycles can't recurse.
// 4a (cross-document-direction.md): an optional docId renders a node from ANOTHER workspace
// doc's retained tree. _inlineDocId is the foreign-doc render context: while set, mdInline's
// bare [[#id]] tokens resolve within THAT doc (renderCrossLinkPill) and query pills query THAT
// doc's tree, so a mirrored point's references never silently resolve against the live doc.
let _inlineDepth = 0;
let _inlineDocId = null;   // non-null only while rendering a FOREIGN doc's node (never the live doc)

// #917: subtree transclusion. A mirror token ALONE on its line renders the target's SUBTREE
// (the MOC/structure-note composition Zettelkasten needs), not just its single line; a
// mid-sentence mirror keeps the inline single-line form so prose never breaks — position
// determines form, the same convention as a GFM table needing its own lines.
// Pure: flatten the target's descendants into render rows, capped. Respects `collapsed` —
// a collapsed point renders its own line but NOT its children, so folding in the SOURCE is
// the author's lever for how much a mirror transcludes (a collapsed target mirrors title-only).
// `total` counts every visible-eligible descendant (the walk keeps counting past the cap so
// the "+N more" footer is honest); `clipped` says the cap bit.
const MIRROR_ROW_CAP = 40;
// #1142: the one test for "this line IS a mirror" -- a caption-less link, alone on its line. Shared by
// the RENDERER (_mirrorBlockLine, below) and by countMirrorRefs, which tells the export toast how many
// transclusions flattened to a title. Two copies of this could drift, and the count would then be a
// confident lie about a file the author is about to send someone.
const MIRROR_LINE_RE = /^\s*\[\[[a-z0-9]*#[a-z0-9]+\|\]\]\s*$/i;
function mirrorSubtreeRows(node, cap = MIRROR_ROW_CAP) {
  const rows = []; let total = 0;
  const walk = (n, d) => {
    if (n.collapsed) return;                       // the source's fold bounds the mirror
    for (const ch of (n.children || [])) {
      total++;
      if (rows.length < cap) rows.push({ node: ch, depth: d });
      walk(ch, d + 1);
    }
  };
  walk(node, 1);
  return { rows, total, clipped: total > rows.length };
}
// Set per line at mdInline entry (sync render, same module-global discipline as cookieNode):
// true only when the whole line is exactly one mirror token, the block-form gate. The pill
// renderers read it FIRST (before renderNodeInline recurses into mdInline for the rows, which
// re-stamps the flag per inner line). _mirrorBlockSuppress turns the gate off wholesale for
// render contexts where a block can't sit — base cells (mtInline) keep the single-line form.
let _mirrorBlockLine = false;
let _mirrorBlockSuppress = false;
function renderNodeInline(node, docId = null) {
  const foreign = docId != null && docId !== (root.docId || '');
  const savedDoc = _inlineDocId;
  _inlineDepth++;
  // try/finally (and withRenderContext's own) so a throw inside the mirrored target's render (a
  // malformed sidecar surfacing in a pill renderer, codeNodeHTML) can never leave the render globals
  // pointing at the target, leaking its sidecars into the rest of the synchronous pass, or jam
  // _inlineDepth > 0 (every later mirror silently degrading to title-only). (#764)
  try {
    // Foreign doc: var scope is THAT doc's resolved map (wsDocVars, memoized on the index
    // generation). Positional maps (varMapAt/renderPosVarMaps) are live-doc walks cached on
    // _varsVer, so they don't apply; foreign pills read the doc-wide map, a documented
    // approximation (a positional {name := …} elsewhere in the foreign doc resolves globally).
    // Same doc: globalVarMap is document-wide, so leave it. renderVarMap is POSITIONAL scope, so it
    // must follow the mirrored target or its var/math pills resolve against the source's scope.
    if (foreign) _inlineDocId = docId;
    const ctx = foreign ? { vars: wsDocVars(docId), posVars: null }
                        : { vars: varMapAt(node), posVars: renderPosVarMaps(node) };   // #767: per-pill maps follow the target
    return withRenderContext(node, ctx, () => node.type === 'code' ? codeNodeHTML(node) : mdToHtml(node.text));
  } finally {
    _inlineDocId = savedDoc;
    _inlineDepth--;
  }
}

// #917: the block-mirror BODY — the target's own rendered line (the head) plus its subtree
// rows, each row rendered through renderNodeInline so it inherits the save/restore + depth
// discipline (a nested mirror inside any row is at _inlineDepth ≥ 1 → title-only, so A↔B
// chains can't recurse — the existing guard, no new code). Shared by the same-doc and
// cross-doc pills; the caller wraps it in its own outer span (attrs differ). All spans with
// CSS display:block so the markup stays valid inside the paragraph mdToHtml emits.
function mirrorBlockHtml(tn, docId = null) {
  const head = renderNodeInline(tn, docId);
  const { rows, total, clipped } = mirrorSubtreeRows(tn);
  let h = `<span class="mirror-head">${head}</span>`;
  for (const r of rows) {
    h += `<span class="mirror-row" style="--md:${r.depth}">`
      + `<span class="mirror-bullet" aria-hidden="true">•</span>`
      + `<span class="mirror-row-body">${renderNodeInline(r.node, docId)}</span></span>`;
  }
  if (clipped) h += `<span class="mirror-more">+${total - rows.length} more · open the source</span>`;
  return { html: h, total };
}
