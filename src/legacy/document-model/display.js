
// Text shown in rendered (non-edit) view — block prefix stripped. Also strips a
// leading task marker (`- [ ] `) and/or Org keyword (`TODO [#A] `) so breadcrumbs
// and search show clean text. NOT used by the main render (mdToHtml gets raw text)
// nor by todo exports (toMarkdown/toPlainText keep the marker from node.text).
function textForDisplay(node) {
  let t = node.text;
  const prefix = BLOCK_PREFIX_MAP[node.type];
  if (prefix && t.startsWith(prefix)) return t.slice(prefix.length);
  // Labels must agree with the RENDER, which derives from the text (mdToHtml never
  // reads the flag). A doc whose OPML carried no _type (foreign tools, the embedded
  // Examples) leaves node.type at the default, so trusting the flag alone would show raw
  // "## Advanced" in breadcrumbs and tree pickers. Derive and strip with full parity (#420).
  const derived = BLOCK_PREFIX_MAP[deriveTypeFromText(t)];
  if (derived && t.startsWith(derived)) return t.slice(derived.length);
  // divider: show the label only — the break line is the "prefix" here
  if (node.type === 'divider' && HR_RE.test(t.split('\n', 1)[0])) {
    return t.split('\n').slice(1).join('\n').trim();
  }
  // ol: strip the N. list prefix; the ordinal is display-computed from position (UXP-25)
  if (node.type === 'ol') {
    const m = t.match(/^\s*\d+\.\s+([\s\S]*)/);
    if (m) return m[1];
  }
  t = t.replace(TASK_STRIP_RE, '');
  const pt = parseTodo(t);
  if (pt.keyword) t = pt.body;
  return t;
}

// Render `[[…]]` link tokens in a title to legible PLAIN TEXT for the no-pill,
// display-only sinks — breadcrumbs and the "Linked from" panel — where a bare #id
// is noise. NOT used by textForDisplay itself: that function also builds the
// workspace `titles` index (buildWorkspaceIndex), which must stay raw — resolving
// a link there would mean resolving against the very index being built. So this is
// a thin display wrapper, applied only at the sinks.
// A token resolves to: its label (`[[#id|Foo]]` → Foo), else the target point's
// title (`[[#id]]`/`[[#id|]]` → the live title, same-doc via nodeById, cross-doc
// via the workspace index), else the bare id. `depth` guards recursion: a bare
// link reads its target's title one level deep, and any link inside that title
// collapses to its label-or-id without re-resolving, so an A↔B cycle can't loop.
// `emit(text, docId, id)` decides what the resolved token BECOMES (#1111). The default returns the
// text alone, which is every on-screen sink's behaviour. The Markdown export passes an emit that
// writes a real markdown link, so the link LAYER survives a file that leaves the app (product-identity.md §3b).
// Injected rather than forked: all the resolution rules
// (caption, depth, same-doc, cross-doc, unresolvable) live here once. Note `emit` is deliberately
// NOT applied to the depth > 0 arm - that is a link inside a title being read for its words, not a
// link occupying a slot in the exported sentence.
const LINK_RESOLVE_DEPTH = 2;   // #1402: see the terminal branch below
const LINK_HIDDEN_TEXT = 'a point not in this export';   // #1698: an excluded target, named in an export
// `homeDocId` is the document the STRING came from, and it decides what a BARE `[[#id]]`
// means. Omitted, it is the open document, which is right for every same-doc caller. It is wrong
// for a title read out of `workspaceIndex.titles`: those ids belong to THAT document (#1528; the
// same rule as the graph's `nearbyTitleOf`, #1110).
// A QUALIFIED `[[doc#id]]` names its own document.
// `hide` (#1698): ids in the OPEN document whose title an export must not print (noexportIds). Only
// a caption-less link reads the title, so an explicit label still wins; the recursion carries it.
function linkText(str, depth = 0, emit, homeDocId, hide) {
  if (!str || str.indexOf('[[') === -1) return str;
  const out = emit || ((text) => text);
  const home = homeDocId == null ? (root.docId || '') : homeDocId;
  WLINK_RE.lastIndex = 0;
  return str.replace(WLINK_RE, (_, docId, id, label) => {
    if (label) return out(label, docId || '', id);             // explicit caption wins
    // Two bounds (#1402):
    //   * the budget is 2, not 1, so a title that itself holds a link resolves ("Ecological
    //     rationality argued in Gigerenzer 1996"), which is the reported case and the only nesting
    //     that occurs in practice. Measured: at 1 the reporter's document leaks an id; at 2 it
    //     resolves fully; a third level is a title inside a title inside a title.
    //   * past the budget the reference is DROPPED, never printed as an id. This is the one place
    //     stripping is right: it is the terminal of a recursion that has
    //     already carried two levels of names, and it is what makes an A↔B title cycle finite.
    if (depth > LINK_RESOLVE_DEPTH) return '';
    const owner = docId || home;                               // #1528: a bare id belongs to the string's home doc
    if (owner === (root.docId || '')) {                        // the OPEN document: live title
      if (hide && hide.has(id)) return out(LINK_HIDDEN_TEXT, docId || '', id);
      const tn = nodeById(id);
      if (tn) return out(linkText(textForDisplay(tn), depth + 1, undefined, owner, hide) || id, docId || '', id);
    } else {                                                   // another document: workspace index
      const title = workspaceIndex?.titles?.get(owner)?.get(id);
      if (title) return out(linkText(title, depth + 1, undefined, owner, hide) || id, docId, id);
    }
    return out(id, docId || '', id);                           // unresolvable → bare id (better than the raw token)
  });
}

// The markdown form a resolved link takes in an exported .md (#1111).
//
// `[Caption](#id)` over the wikilink form `[[Caption]]`, measured against markdown-it (CommonMark): a prose export
// exists to read well to someone who does NOT have Pointliner, and `[[Caption]]` renders as literal
// bracket junk in every strict renderer (the exact failure UXP-237 removed for footnote markers).
// `[Caption](#id)` is real CommonMark, renders as a link in GitHub and every other renderer, and
// carries the id, so the link graph is reconstructable from the file.
//
// The cross-doc form keeps its document: `[Caption](notes.md#id)`, so a reader can tell which
// document a reference points at.
// `docFile` is resolved by the CALLER (it needs workspaceIndex.nameByDocId) and is '' for same-doc,
// which keeps this a pure string function - the same split #1110 used for graph labels.
function mdLinkOut(text, id, docFile) {
  const label = String(text ?? '').replace(/([[\]])/g, '\\$1');   // a ] would close the link early
  return `[${label}](${docFile || ''}#${id})`;
}
// Strip hashtag tokens from a title/snippet shown as a link CAPTION or backlink row (#943).
// A point's title and its #tags share one line, so a live-title link caption or a backlink row
// otherwise drags the target's tags along ("Atomic notes #zettelkasten/principle"). This is a
// display-only strip applied at the caption sinks — NOT in textForDisplay/displayText, which feed
// SEARCH matching (a plain-word search for a tagged word must still match). Mirrors the mdInline /
// collectTags hashtag rule (nested tags via /), then collapses the whitespace it leaves behind.
const CAPTION_TAG_RE = /(?<![a-zA-Z0-9])#(?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*/g;
function stripCaptionTags(s) {
  // Never look INSIDE a [[…]] token: `[[#vt8cabxe]]` has an id that matches the hashtag
  // rule exactly (#1402), the same hazard collectTags' tagScanText guards. Splitting on a capturing
  // group keeps the tokens as odd-indexed chunks, which pass through untouched.
  return String(s ?? '')
    .split(/(\[\[[^\]]*\]\])/)
    .map((chunk, i) => (i % 2 ? chunk : chunk.replace(CAPTION_TAG_RE, '')))
    .join('')
    .replace(/\s{2,}/g, ' ').trim();
}

// Title for a no-pill display sink: textForDisplay (prefixes/markers stripped) with
// ARTIFACT tokens flattened to their shown value ([[dice:KEY]] → "2d6 = 8", etc.) and
// link tokens resolved to legible text. Use this for breadcrumbs / "Linked from".
// flattenArtifacts is the same resolver displayText uses for backlink/search labels —
// without it a colon-form artifact token (which linkText's #-only regex doesn't touch)
// leaks raw into the crumb's text/title/aria (the CLAUDE.md "never user-visible" invariant).
function displayTitle(node) {
  return linkText(flattenArtifacts(textForDisplay(node), node, varMapAt(node))); // positional vars
}

// A point's text as it READS on screen — markdown, pill, and {…} syntax resolved
// away to the displayed values, not the raw source. Block prefix stripped
// (textForDisplay), every artifact [[type:key]] pill frozen to its shown value
// (flattenArtifacts), and inline markdown markers removed (stripInlineMd). Used by
// the backlinks panel (row labels) and unlinked-reference matching, so only
// DISPLAYED text is matched/shown — never `**`, `{2d6}`, or pill `[[…]]` syntax.
// `opts.forMatch` controls how LINK tokens (`[[#id|label]]`) are treated:
//   • default (display): links resolve to their caption/title via linkText — legible
//     labels for the panel rows.
//   • forMatch: link + footnote tokens are STRIPPED, not resolved — a name appearing
//     only inside an existing link is already linked, so it must not count as an
//     unlinked reference (and a footnote marker `[^k]` is never displayed prose).
// Pure-ish: flattenArtifacts/linkText read sidecars + the live title/var maps, the
// same reads the render already does.
// Measured (#953): varMapAt is a per-node cache that a generation bump clears, so warming it
// across a whole document costs ~540ms at 5k points — and collectUnlinkedRefs calls displayText on
// every node, which is why the first click into a point in a big document stalled for ~620ms on
// main. Every artifact flattenArtifacts can resolve is spelled with a `[` or a `{`: the
// [[type:key]] pill tokens, the [/] and [%] cookies, the [o n/m] clocks, and {meter:…}. With
// neither character present the map is never read, so it never needs building. Same shape as the
// MD_SNIFF / EX_SNIFF guards: prove cheaply that no expensive work can fire, then skip it.
const ART_SNIFF = /[\[{]/;
const EMPTY_VARMAP = {};
// `opts.homeDocId` (#1528): the document `node` lives in, for a FOREIGN node. It only reaches
// linkText, and only the display branch: a bare `[[#id]]` in a foreign title is same-document to
// THAT document, so without it the id is looked up in the open one. Omitted = the open document,
// which is every same-doc caller. The `varMap: {}` beside it is the same idea one lane over.
function displayText(node, { forMatch = false, varMap, homeDocId } = {}) {
  let t = textForDisplay(node) || '';
  t = flattenArtifacts(t, node, varMap || (ART_SNIFF.test(t) ? varMapAt(node) : EMPTY_VARMAP));  // dice/grammar/math/etc → shown value (positional)
  t = forMatch
    ? t.replace(/\[\[[^\]]*\]\]/g, ' ').replace(/\[\^[^\]]*\]/g, ' ')  // drop link + footnote tokens
    : linkText(t, 0, undefined, homeDocId);                            // resolve links to legible text, in THEIR document
  return stripInlineMd(t).replace(/\s+/g, ' ').trim();
}

// A point's alternate names — the reserved `aliases` property, comma-split, trimmed,
// empties dropped. The shared helper that broadens link-picker + unlinked-reference
// matching beyond the canonical title. Pure; no DOM. (ALIAS_KEY defined near CHECK_KEY.)
function aliasesOf(node) {
  const p = (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === ALIAS_KEY);
  if (!p) return [];
  return String(p.val || '').split(',').map(s => s.trim()).filter(Boolean);
}

// Every name a point answers to: canonical title first, then aliases (deduped
// case-insensitively, non-empty). Used by linkCandidates + collectUnlinkedRefs.
// A point's title and its #tags share one line, so the RAW title text carries
// the tag (e.g. "Emergence beats hierarchy #zettelkasten/principle"). A note doesn't "answer
// to" its own hashtag — that's metadata, not identity — so strip it here (stripCaptionTags,
// the #943 caption rule) before the name is used to find/create a link: real prose never
// contains the tag text, so a tagged name would match nothing (and linkifyMention would no-op).
function nodeNames(node) {
  const out = [];
  const t = stripCaptionTags(linkText(textForDisplay(node) || ''));   // #1402: a title holding a link answers to its RESOLVED name, which is what prose would contain
  if (t) out.push(t);
  for (const raw of aliasesOf(node)) {
    const a = stripCaptionTags(raw);
    if (a && !out.some(x => x.toLowerCase() === a.toLowerCase())) out.push(a);
  }
  return out;
}
