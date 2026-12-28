
// ── saved searches ──
// A saved search is the raw query string, stored doc-level (root.savedSearches,
// `<_savedSearches>` in the OPML head) so it travels with the file — saved
// queries reference the doc's own tags/states, so they belong to the document,
// not the app. The string IS the label: queries are short and self-describing,
// so there's no naming dialog to maintain.

// Toggle a query in a saved list: present (trim-exact) → removed, absent →
// appended. Returns a NEW array; an empty query is a no-op copy. Pure.
function toggleSavedSearch(list, q) {
  const v = (q || '').trim();
  const cur = list || [];
  if (!v) return cur.slice();
  const out = cur.filter(s => (s || '').trim() !== v);
  if (out.length === cur.length) out.push(v);
  return out;
}

function isSavedSearch(list, q) {
  const v = (q || '').trim();
  return !!v && (list || []).some(s => (s || '').trim() === v);
}

// ─── templates (pure cores) ────────────────────────────────────────────────────
// A template is { name, node } — a named subtree snapshot stored doc-level on
// root.templates. Names are trim-exact unique (saving over an existing name
// updates that template, mirroring the saved-search toggle's trim-exact match).
// All three return a NEW array / value and never mutate the input. Pure.
function upsertTemplate(list, name, node) {
  const v = (name || '').trim();
  const cur = list || [];
  if (!v || !node) return cur.slice();
  const out = cur.filter(t => (t.name || '').trim() !== v);
  out.push({ name: v, node });
  return out;
}
function removeTemplate(list, name) {
  const v = (name || '').trim();
  return (list || []).filter(t => (t.name || '').trim() !== v);
}
function findTemplate(list, name) {
  const v = (name || '').trim();
  return (list || []).find(t => (t.name || '').trim() === v) || null;
}

// #583: the list the /template picker and stamp paths read — the union of PACK templates and
// DOCUMENT templates, with the DOCUMENT winning on a name collision (mirroring the pack-first /
// document-wins ordering rules and vars already use). Doc entries are appended last and dedup
// keeps the LAST of each name, so a doc template of the same name shadows the pack one. Pure
// (given plugins + docTemplates); the no-arg form reads the live root for call sites.
function mergedTemplates(plugins = root?.plugins, docTemplates = root?.templates) {
  const byName = new Map();
  for (const t of packTemplateDefs(plugins)) byName.set((t.name || '').trim(), t);
  for (const t of (docTemplates || [])) byName.set((t.name || '').trim(), t);   // document wins
  return [...byName.values()];
}
