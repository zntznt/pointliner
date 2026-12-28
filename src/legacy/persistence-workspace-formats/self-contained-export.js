
// ─── self-contained HTML export (C1) ─────────────────────────────────────────
// One file that IS the document AND the app: a copy of this whole page with the
// current outline inlined as OPML in the #pl-embedded-doc data-island. Opening it
// re-runs the app and hydrates from that island (restoreEmbeddedDoc). The writer below
// is a pure string op on the data-island (regex, not DOM), so it is Node-testable and
// lives on the real export path. The READER is the browser's own HTML parser:
// restoreEmbeddedDoc takes the island's textContent, and tests/browser.mjs drives that
// round trip for real (#1584). The parser ends the island at the first `<\/script`, so the OPML
// must never hold one, and toOpml never emits it (user '<'/'>' become entities). The
// `<\/script>` escapes keep THIS script tag from closing early.
function embedOpmlIntoHtml(html, opml) {
  return html.replace(
    /(<script\b[^>]*\bid=["']pl-embedded-doc["'][^>]*>)[\s\S]*?(<\/script>)/i,
    (_m, open, close) => open + opml + close);
}
function exportSelfContainedHtml() {
  // This file is labelled "Shareable file", so it honors Exclude from export (#954)
  // like the markdown and text exports do. Only the OPML SAVE keeps everything. Pruned INSIDE withFoldedActive so it reads the same
  // folded state every other toOpml caller does.
  // Both trees are read inside ONE withFoldedActive pass, so the diff compares like with like: it
  // temporarily rewrites the active node's text, and reading the full tree outside the pass while
  // the pruned copy was taken inside it would report a spurious lost variable on the point being
  // edited. The copy captures the folded text, so toOpml runs correctly outside.
  const { pruned, impact } = withFoldedActive(() => {
    const p = pruneNoexport(root);
    return { pruned: p, impact: exportExclusionImpact(root, p) };
  });
  const opml = toOpml(pruned);
  const clone = document.documentElement.cloneNode(true);
  // Lean + boot-fresh: drop rendered/dynamic DOM (regenerated on load) and empty the
  // island in the clone so the serialized shell has a clean placeholder to inject into.
  clone.querySelector('#outline')?.replaceChildren();
  clone.querySelector('#var-panel-list')?.replaceChildren();
  const island = clone.querySelector('#pl-embedded-doc'); if (island) island.textContent = '';
  const shell = '<!DOCTYPE html>\n' + clone.outerHTML;
  downloadText(embedOpmlIntoHtml(shell, opml), '.html', 'text/html');
  // P4: name what the copy does NOT contain, so it is never quietly missing a declaration the

  // prose still reads. Both halves get said, in one toast, and only when there is something to say.
  const left = impact.excluded
    ? ` It leaves out ${impact.excluded} point${impact.excluded === 1 ? '' : 's'} marked Exclude from export.`
    : '';
  // One list, each name carrying its own word, so the sentence reads the same for one or for six.
  const names = [...impact.lostVars.map(v => 'variable ' + v), ...impact.lostRules.map(r => 'rule ' + r),
                 ...impact.lostSeqs.map(s => 'sequence ' + s)];
  const lost = names.length
    ? ` Declared only in those: ${names.join(', ')}. Any point using ${names.length === 1 ? 'it' : 'them'} will not resolve in the copy.`
    : '';
  const links = impact.newBroken
    ? ` ${impact.newBroken} link${impact.newBroken === 1 ? '' : 's'} now point${impact.newBroken === 1 ? 's' : ''} at something the copy does not contain.`
    : '';
  const fns = impact.lostFootnotes
    ? ` ${impact.lostFootnotes} footnote${impact.lostFootnotes === 1 ? '' : 's'} cited only there ${impact.lostFootnotes === 1 ? 'is' : 'are'} left out too.`
    : '';
  flashHint('Saved a self-contained copy. It opens as this app with your document inside.' + left + lost + fns + links);
}
