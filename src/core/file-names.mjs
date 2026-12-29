// Pure: the user-facing name for a stored filename , drop the .opml extension and
// show the placeholder for the unsaved sentinel. The extension is an implementation
// detail (the app owns its files); users see/edit the bare name. Node-testable.
function displayName(name) {
  if (!name || name === 'unsaved') return 'Untitled';
  return name.replace(/\.opml$/i, '');
}
// Pure: turn a user-typed/bare name back into a storage filename (sanitize + ensure
// .opml). Empty/whitespace falls back to 'outline'. Mirrors workspaceFileName's intent
// for the single-file path. Node-testable.
function toFileName(name) {
  const stem = String(name || '').trim().replace(/\.opml$/i, '').replace(/[\/\\:*?"<>|]/g, '-').slice(0, 120).trim();
  return (stem || 'outline') + '.opml';
}
export { displayName, toFileName };
