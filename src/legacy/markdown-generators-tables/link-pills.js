
// inline markdown within a single line (text is NOT yet escaped)
function renderLinkPill(target, label) {
  const tn = nodeById(target);
  if (!tn) {
    const cap = escHtml(label || target);
    return `<span class="node-link node-link-broken" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false" aria-label="${escQ((label || target) + ' (broken link)')}">${cap}</span>`;
  }
  // Empty label WITH a pipe ([[#id|]]) → mirror (transclusion): embed the target's rendered
  // content inline. No pipe at all ([[#id]], label undefined) falls through to the live-TITLE
  // reference below — the picker/Copy-link default since #805 (UXP-204). When already inside
  // a transclusion (_inlineDepth > 0) fall back to title-only so A↔B cycles can't recurse.
  if (label === '') {
    if (_inlineDepth > 0) {
      const title = escHtml(stripCaptionTags(displayText(tn)) || '(untitled)');   // #1402 nested link + #1526 artifact tokens: displayText does both
      return `<span class="node-link node-link-mirror" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false">${title}</span>`;
    }
    // #917: read the block gate BEFORE rendering — renderNodeInline recurses into mdInline,
    // which re-stamps _mirrorBlockLine per inner line.
    const block = _mirrorBlockLine && (tn.children || []).length > 0;
    if (block) {
      const { html, total } = mirrorBlockHtml(tn);
      return `<span class="node-link node-link-mirror node-link-mirror-block" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false"`
        + ` aria-label="${escQ('Mirrored content, ' + (total + 1) + ' points. Click to open the source point.')}">${html}</span>`;
    }
    const inner = renderNodeInline(tn);
    return `<span class="node-link node-link-mirror" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false">${inner}</span>`;
  }
  // #943: a live TITLE reference (label undefined) strips the target's #tags from the caption;
  // a fixed caption (label set) is the user's own words and is left untouched (the `||` short-circuits).
  // A live title may itself hold a link or a pill, so resolve it before stripping tags (#1402, #1526).
  // displayText is the helper the `[[` picker uses (pickerTitle), so both doors agree on the name (P1).
  // That is textForDisplay + flattenArtifacts + linkText + stripInlineMd, so
  // this caption reads exactly what the picker offered and what the target's own row shows.
  const title = escHtml(label || stripCaptionTags(displayText(tn)) || '(untitled)');
  return `<span class="node-link" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false">${title}</span>`;
}

// Cross-document link pill (CF-2). A [[docId#nodeId|label]] token pointing at a point in
// ANOTHER workspace doc: title-only (no mirror/transclusion across docs in v1), caption from
// the CF-1 workspaceIndex, broken when the target is absent (or no index — e.g. viewed
// without a workspace). A token whose docId is THIS doc delegates to the same-doc pill, so a
// copied [[A#id|]] pasted back into A behaves exactly like [[#id|]] (mirror included). An
// empty-label caption reads workspaceIndex.titles, so it follows the target's renames on the
// next folder scan. The same-doc path (renderLinkPill) is untouched.
function renderCrossLinkPill(docId, target, label) {
  if (docId === (root.docId || '')) return renderLinkPill(target, label);   // self → same-doc (incl. mirror)
  const title = workspaceIndex?.titles?.get(docId)?.get(target);
  // 4a (cross-document-direction.md): [[docId#nodeId|]] — the explicit empty-label mirror form —
  // transcludes ACROSS documents like its same-doc twin, rendered from the index's retained
  // tree via renderNodeInline's foreign-doc mode. Depth-guarded exactly like renderLinkPill (a
  // mirror inside a mirror falls through to the title caption below, so A→B→A chains can't
  // recurse, cross-doc included). The content is the target AS LAST SAVED — the index is
  // scan-fed — and the pill says so in its title/aria (P4: stale must be visible, never a
  // silently fresh-looking copy). A target missing from the index falls through (caption/broken).
  if (label === '' && _inlineDepth === 0) {
    const tn = findNodeInRoot(wsDocRoot(docId), target);
    if (tn) {
      const docLabel = displayName(workspaceIndex?.nameByDocId?.get(docId) || 'another document');
      // #917: same block gate as the same-doc mirror — a solo-line cross-doc mirror transcludes
      // the target's SUBTREE from the retained tree (rows "as saved", like the head; the
      // staleness stays named in title/aria). Read the gate before rendering (see renderLinkPill).
      const block = _mirrorBlockLine && (tn.children || []).length > 0;
      if (block) {
        const { html, total } = mirrorBlockHtml(tn, docId);
        return `<span class="node-link node-link-mirror node-link-mirror-block node-link-cross" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false"`
          + ` title="${escQ('Mirrored from ' + docLabel + ', as saved. Click to open the source.')}"`
          + ` aria-label="${escQ('Mirrored content from ' + docLabel + ', ' + (total + 1) + ' points, as saved. Click to open the source point.')}">${html}</span>`;
      }
      const inner = renderNodeInline(tn, docId);
      return `<span class="node-link node-link-mirror node-link-cross" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false"`
        + ` title="${escQ('Mirrored from ' + docLabel + ', as saved. Click to open the source.')}"`
        + ` aria-label="${escQ('Mirrored content from ' + docLabel + ', as saved. Click to open the source point.')}">${inner}</span>`;
    }
  }
  // A broken cross-doc link (unreachable in a self-contained export) with no label and no resolvable
  // title falls back to the DOC NAME: "in <doc>" reads as a real destination, not a generic "link" (UXP-172).
  const docName = workspaceIndex?.nameByDocId?.get(docId);
  // #943: strip the target's #tags from the live-title caption (label undefined); a fixed label wins first.
  // The workspace index stores titles RAW, so resolve a nested link, then strip tags, like the
  // same-doc twin (#1402).
  const capText = label || stripCaptionTags(linkText(title, 0, undefined, docId)) || (docName ? 'in ' + displayName(docName) : 'another document');   // #1528: the title came from `docId`, so its bare ids do too
  const cap = escHtml(capText);
  if (!title) {                                                              // missing doc or node → broken (P4)
    return `<span class="node-link node-link-broken" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false" aria-label="${escQ(capText + ' (broken link to another document)')}">${cap}</span>`;
  }
  const docLabel = displayName(docName || 'another document');
  return `<span class="node-link node-link-cross" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false" title="${escQ(docLabel)}" aria-label="${escQ(capText + ', link to a point in ' + docLabel)}">${cap}</span>`;
}
