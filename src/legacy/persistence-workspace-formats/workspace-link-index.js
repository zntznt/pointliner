
// ── workspace link index (CF-1: scan the folder into the cross-doc index) ─────
// #845: the scan's no-docId skip must not be a SILENT hole in the index — a file whose
// <_docid> was stripped by an external tool drops out of links, folder search and the [[
// picker while still opening fine from the switcher, which reads as inexplicable breakage.
// This pure note surfaces the count where the breakage shows (the broken-links report).
// Opening a file stamps an identity (adoptDoc → ensureDocId), so the remedy is real.
// Returns '' when there is nothing to say. (Node-tested.)
function unmarkedFilesNote(count) {
  const n = Number(count) || 0;
  if (n <= 0) return '';
  return n === 1
    ? '1 file in the folder carries no identity mark yet, so links and search skip it; open it to stamp it.'
    : n + ' files in the folder carry no identity mark yet, so links and search skip them; open one to stamp it.';
}
// §5.2 (cross-document-direction.md): which files a rescan must actually re-read + re-parse.
// A file is REUSED from the cache when its (lastModified, size) fingerprint is unchanged — the
// #840 active-file model generalized to the whole folder; everything else (new files, changed
// files, files with no cache entry) is re-parsed. The DOM parse (fromOpml) is the scan's real
// cost, so skipping it for the typically 0–2 files that changed between events turns a
// full-folder re-parse into a fingerprint check plus a couple of parses. Pure: `present` is
// [{name, lastModified, size}], `cache` a Map(name -> {lastModified, size, …}); returns the
// names to re-parse. The caller prunes the cache to `present` (a deleted file just drops out).
function scanReparseList(present, cache) {
  const out = [];
  for (const f of present || []) {
    const c = cache && cache.get(f.name);
    if (!c || c.lastModified !== f.lastModified || c.size !== f.size) out.push(f.name);
  }
  return out;
}

// A scan only reads its starting snapshot. No cache or index writes across awaits.
async function scanWorkspace(dir, cache) {
  const present = [], fileByName = new Map();
  for (const name of await listWorkspaceNames(dir)) {
    try {
      const f = await (await dir.getFileHandle(name)).getFile();
      present.push({ name, lastModified: f.lastModified || 0, size: f.size || 0 });
      fileByName.set(name, f);
    } catch (_) { /* skip a file that vanished mid-scan */ }
  }
  const reparse = new Set(scanReparseList(present, cache));
  const next = new Map();       // the fresh cache — exactly the present set, so deletions drop out
  for (const { name, lastModified, size } of present) {
    if (!reparse.has(name)) { next.set(name, cache.get(name)); continue; }   // unchanged → reuse
    try {
      const r = fromOpml(await fileByName.get(name).text());
      next.set(name, r.docId ? { lastModified, size, state: 'doc', docId: r.docId, root: r }
                             : { lastModified, size, state: 'unmarked' });   // #845: parsed, no stable address
    } catch (_) { next.set(name, { lastModified, size, state: 'bad' }); }    // unreadable/unparseable — remember so we don't retry every scan
  }
  return next;
}

function indexFromWorkspaceFiles(files) {
  const docs = [];
  let unmarked = 0;
  for (const [name, c] of files) {
    if (c.state === 'doc') docs.push({ docId: c.docId, name, root: c.root });
    else if (c.state === 'unmarked') unmarked++;   // 'bad' → skipped, matching the pre-§5.2 catch
  }
  const idx = buildWorkspaceIndex(docs);
  idx.unmarked = unmarked;
  return idx;
}

// Readers share the published index. Only this owner changes it. Generations
// outlive folder changes because cross-document memos key on them.
let workspaceIndex = null;
const workspaceLinks = (() => {
  let files = new Map(), activeSaves = null, generation = 0;
  let lastRefresh = 0, trailing = null;

  function cancelTrailing() {
    if (trailing) clearTimeout(trailing.timer);
    trailing = null;
  }

  function reset() {
    activeSaves = null;
    files = new Map();
    workspaceIndex = null;
    cancelTrailing();
    lastRefresh = 0;
  }

  function publish(next) {
    const index = indexFromWorkspaceFiles(next);
    index.gen = ++generation;
    files = next;
    workspaceIndex = index;
  }

  async function refresh() {
    const dir = docLocation.directory;
    if (!dir) { reset(); return; }
    const saves = new Map();
    activeSaves = saves;
    try {
      const next = await scanWorkspace(dir, new Map(files));
      if (activeSaves !== saves) return;
      // Preserve unrelated scan results even if a save overtook a disk read.
      for (const [name, saved] of saves) next.set(name, saved);
      publish(next);
      cancelTrailing();
    } catch (_) { /* failed listing: retain the last good snapshot */ }
    finally { if (activeSaves === saves) activeSaves = null; }
  }

  function saved() {
    if (!docLocation.directory || !fileBinding.folderHandle || !root?.docId) return;
    const name = docLocation.name;
    // No disk fingerprint: the next scan must verify the saved file.
    const entry = { state: 'doc', docId: root.docId, root };
    activeSaves?.set(name, entry);
    if (!workspaceIndex) return;
    files.set(name, entry);
    if (trailing) return;
    const pending = {};
    trailing = pending;
    const run = () => {
      if (trailing !== pending) return;
      trailing = null;
      lastRefresh = Date.now();
      try { publish(files); } catch (_) { /* an index failure is not a failed save */ }
    };
    const delay = 10000 - (Date.now() - lastRefresh);
    if (delay <= 0) run();
    else pending.timer = setTimeout(run, delay);
  }

  docLocation.onFolderChange(reset);
  return Object.freeze({ refresh, saved });
})();

function refreshWorkspaceIndex() { return workspaceLinks.refresh(); }
function refreshOwnDocInIndex() { workspaceLinks.saved(); }
