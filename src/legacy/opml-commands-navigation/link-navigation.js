
// Follow a node link to (did, tid): zoom same-doc, switch+zoom cross-doc. The single
// home for both behaviors AND the P4 broken-link feedback — activating a link whose
// target is missing must SAY so (flashHint also reaches AT via #a11y-live), never
// fall through silently. Used by every link-follow path: the title + outline
// mousedown handlers (via followNodeLink, which reads the span's dataset), the
// Enter/Space keyboard path (via mousedown dispatch), and the follow-link-under-caret
// shortcut (which parses did/tid from the token text).
function followLinkTarget(did, tid) {
  if (did && did !== (root.docId || '')) {                    // cross-doc → switch doc, then zoom (CF-2)
    const name = workspaceIndex?.nameByDocId?.get(did);
    if (!name) { flashHint("That document isn't in this folder anymore."); return; }
    switchWorkspaceDoc(name).then(ok => {
      if (!ok) return;                                         // switch failed (already flashed its own error)
      if (nodeById(tid)) zoomInto(tid);
      else flashHint("That link's point no longer exists in the document.");
    });
  } else if (tid && nodeById(tid)) zoomInto(tid);             // same-doc, target present
  else flashHint("That link's target point no longer exists.");
}
function followNodeLink(lnk) { followLinkTarget(lnk.dataset.doc, lnk.dataset.target); }

// Copy a ready-to-paste link token for a node onto the clipboard. Always uses the
// empty-label form ([[#id|]]) — the empty label renders the target's live title,
// so nothing is lost, and we avoid dumping the node body into the label slot.
// Pasting/typing such a token into any node creates the link — no picker needed.
function copyNodeLink(id) {
  const node = nodeById(id);
  if (!node) return;
  // In a workspace, emit the portable cross-doc form so a paste into another doc links
  // across; in its home doc it resolves same-doc via the renderCrossLinkPill delegation (CF-2).
  const token = (docLocation.directory && root.docId) ? `[[${root.docId}#${id}]]` : `[[#${id}]]`;   // #805: title reference, not a transclusion
  copyTextToClipboard(token, 'Link copied', clipboardFailMessage('link'));   // #1585: "Link copied" only when it was
}
