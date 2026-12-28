
// Import a set of Markdown files (a "vault") into ONE document (#1265). Each file becomes a
// top-level section (its own leading `# H1`, or a `# <filename>` wrapper), and [[wikilinks]] between
// the files resolve to internal links / mirrors, so a note wiki comes in with its cross-references
// live. Names map by BOTH filename and leading-heading text (Obsidian resolves either). Pure +
// Node-testable. files = [{ name, text }]. Returns { points, skipped }. The sections keep their fresh
// mkNode ids, so the Import door appends them with noClone (a per-clone id remap would break the
// cross-section links this just wired).
function markdownVaultToPoints(files) {
  const skipped = new Set();
  const sections = [];
  const nameToId = new Map();
  for (const f of (files || [])) {
    const base = String(f.name || '').replace(/^.*[/\\]/, '').replace(/\.(md|markdown)$/i, '');
    const parsed = markdownToPoints(String(f.text || ''));
    parsed.skipped.forEach(x => skipped.add(x));
    let section;
    if (parsed.points.length === 1 && parsed.points[0].type === 'h1') section = parsed.points[0];
    else { section = mkNode('# ' + base, 'h1'); section.children = parsed.points; }
    sections.push(section);
    if (base) nameToId.set(base.toLowerCase(), section.id);
    const htitle = /^h[1-6]$/.test(section.type) ? section.text.replace(/^#{1,6}\s+/, '').trim().toLowerCase() : '';
    if (htitle) nameToId.set(htitle, section.id);
  }
  (function walk(kids) { for (const n of kids) { if (n.text) n.text = resolveWikilinks(n.text, nameToId); walk(n.children); } })(sections);
  return { points: sections, skipped: [...skipped] };
}
