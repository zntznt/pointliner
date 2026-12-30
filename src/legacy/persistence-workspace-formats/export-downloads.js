
// `nameOverride` (without extension) lets a partial export (a point / selection) name
// the file after the content rather than the whole document. The full-document exports
// pass nothing and keep naming after the document.
function downloadText(content, ext, mime, nameOverride) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const base = nameOverride || (docLocation.name === 'unsaved' ? 'outline' : docLocation.name.replace(/\.opml$/i, ''));
  a.download = base + ext;
  a.click(); URL.revokeObjectURL(url);
  return a.download;
}
// P4: every export reports success, like the self-contained HTML export.
// "Exported a copy" (not "Saved") because these are one-way snapshots, not the live file.
// UXP-237: the export DROPS markers for footnotes that were never written, so it says how many.
// Removing them silently would trade one P4 failure (bracket junk in the file) for another (a
// change to your prose you were never told about). Empty string when nothing was dropped, so the
// common export flashes just the plain message.
// #1111: `flat` is set by the plain-text door, the one format that still dissolves links, so the
// sentence is only ever claimed by the export that actually does it. Markdown keeps its links
// and says nothing extra.
// `findNode` is threaded only so the mirror count is TESTABLE DOM-free (#1142) -- countMirrorRefs
// resolves a link target, and nodeById reads the live index, which does not exist in plain Node. Both
// app call sites omit it and get the real index.
function exportedNote(rootNode, flat, findNode) {
  const parts = [];
  const n = countUnwrittenFnRefs(rootNode);
  if (n) parts.push(`${n} unwritten footnote${n === 1 ? '' : 's'} dropped.`);
  const l = flat ? countExportLinks(rootNode) : 0;
  if (l) parts.push(`${l} link${l === 1 ? '' : 's'} flattened to plain words. Export Markdown or Web page to keep them.`);
  // #1142: BOTH text exports, unlike the link sentence above. A mirror flattens to its target's title
  // in markdown exactly as it does in plain text (markdown keeps the link LAYER, #1111, not the
  // transcluded rows), so this is not `flat`-gated. The Web page export is unaffected: it round-trips the token
  // and re-transcludes live, which is why that is the format named as keeping everything.
  const mr = countMirrorRefs(rootNode, findNode);
  if (mr) parts.push(`${mr} mirrored section${mr === 1 ? '' : 's'} exported as a title line, not the rows. Export Web page to keep them.`);
  // the leading period closes the file name: without it the toast runs on as
  // `Exported a copy: “notes.md” 2 unwritten footnotes dropped.`
  return parts.length ? '. ' + parts.join(' ') : '';
}
function exportMarkdown() { const n = downloadText(withFoldedActive(() => toMarkdown(root)), '.md', 'text/markdown'); flashHint('Exported a copy: “' + n + '”' + exportedNote(root)); }
function exportPlainText() { const n = downloadText(withFoldedActive(() => toPlainText(root)), '.txt', 'text/plain'); flashHint('Exported a copy: “' + n + '”' + exportedNote(root, true)); }
// #1282: the read-only shareable page. Frozen like the .md/.txt exports (values, not the live app), so
// exportedNote's frozen-copy wording applies; a client opens it in any browser with no Pointliner.
function exportReadonlyHtml() { const n = downloadText(withFoldedActive(() => docToReadonlyHtml(root, readonlyThemeCss)), '.html', 'text/html'); flashHint('Saved a read-only page anyone can open in a browser: “' + n + '”' + exportedNote(root)); }
// #1310: export a section's rows as a .csv an accountant or spreadsheet opens (the OUT mirror of paste).
function exportSectionCsv(nodeId) {
  const node = nodeById(nodeId); if (!node) return;
  const rows = sectionToCsvRows(node, knownStates(root));
  if (!rows) { flashHint('No table to export here. This point needs at least two rows that carry properties.'); return; }
  const n = downloadText(rowsToCsv(rows), '.csv', 'text/csv');
  flashHint(`Exported ${ptsLabel(rows.length - 1)} as a spreadsheet: “${n}”.`);
}

// Export a point (or a set of selected points) to Markdown. Reuses toMarkdown by wrapping
// the nodes in a throwaway root, so a point exports as itself + its subtree, and pills
// freeze to their current values exactly like the full-document .md export. The file is
// named after the first point's text (a bare, sanitized name), so a single point exports
// as e.g. "session-prep.md".
function exportNodesToMarkdown(nodes) {
  if (!nodes || !nodes.length) return;
  const md = withFoldedActive(() => toMarkdown({ children: nodes }));
  // Name the file after the first point's first line, with any leading markdown block
  // marker stripped (a heading's `#`, a to-do's `- [ ]`, a quote's `>`, an ordinal), so a
  // heading point exports as "session-prep.md", not "# Session Prep.md".
  const first = (textForDisplay(nodes[0]) || '').split('\n')[0]
    .replace(/^\s*(#{1,6}\s+|>\s+|-\s+\[[ xX]\]\s+|[-*]\s+|\d+\.\s+)/, '').trim();
  const base = first ? toFileName(first).replace(/\.opml$/i, '') : 'points';
  const n = downloadText(md, '.md', 'text/markdown', base);
  // UXP-237: scoped to the exported subtree, not the whole document — this door exports a selection
  flashHint('Exported a copy: “' + n + '”' + exportedNote({ children: nodes }));
}

// A recovery export reads only its own snapshot. Never adopt it to run File > Save:
// that would change the file binding and schedule a write to the shared browser slot.
function browserCopyOpml(raw) {
  const tree = decodeBootCopy(raw)?.root;
  if (!tree || recoveryTreeIssue(tree, MAX_OPML_DEPTH)) return null;
  tree.docId = uid();  // independent copy; the slot may even carry another document's id
  const xml = toOpml(tree), back = fromOpml(xml);
  if (back.loadReport.dropped.length) return null;
  // XML strips some characters and an older writer may not know every sidecar.
  // Require every stored field to survive, except the synthetic root and empty defaults.
  const stack = [[tree, back]];
  while (stack.length) {
    const [before, after] = stack.pop();
    if (before.children.length !== after.children.length) return null;
    for (const key of Object.keys(before)) {
      if (key === 'children') continue;
      const value = before[key];
      if (before === tree && (key === 'id' || (key === 'text' && value === '') ||
          (['dice', 'markov', 'math', 'vars', 'grammar', 'est'].includes(key) && Array.isArray(value) && !value.length))) continue;
      if (key === '_provisional' && value === true) continue;  // session-only zoom cleanup marker, even on the first typed point
      if (key === 'baseRows' && value === null && after.baseRows === undefined) continue;
      if (JSON.stringify(value) !== JSON.stringify(after[key])) return null;
    }
    before.children.forEach((child, i) => stack.push([child, after.children[i]]));
  }
  return xml;
}
function exportBrowserBackup(raw, fallback = false) {
  if (typeof raw !== 'string') { flashError('No browser copy is available to download.'); return null; }
  try {
    const name = downloadText(raw, '.json', 'application/json', 'pointliner-recovery-' + Date.now());
    const message = 'Keep this JSON backup for recovery. It cannot be opened as an outline.';
    if (fallback) flashError('OPML could lose content. ' + message); else flashHint(message);
    return name;
  } catch (_) { flashError('Could not start the backup download. Check browser downloads and try again.'); return null; }
}
function exportBrowserCopy(raw) {
  let xml;
  try { if (typeof raw === 'string') xml = browserCopyOpml(raw); } catch (_) { /* preserve the original below */ }
  if (!xml) return exportBrowserBackup(raw, true);
  try {
    const name = downloadText(xml, '.opml', 'text/x-opml', 'pointliner-recovered-' + Date.now());
    flashHint('Downloading an independent copy. Use File > Open to read it.');
    return name;
  } catch (_) { flashError('Could not start the download. Check browser downloads and try again.'); return null; }
}
