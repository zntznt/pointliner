
// ── workspace link index (CF-1: scan the folder into the cross-doc index) ─────
// Scan every .opml file in the connected folder into one in-memory cross-document
// link/backlink index (the pure buildWorkspaceIndex). A file without a stable _docid
// is skipped — it has no cross-file address until the app opens and stamps it (#100);
// we never write _docid back during a scan (no editing files the user didn't open).
// An unreadable / unparseable file is skipped, never thrown. The index trails the
// current doc by <= one ~0.8s autosave debounce tick: the scan reads each doc's
// on-disk copy and the current doc auto-writes continuously (#104), so its scanned
// slice is ~live; sub-tick precision (overlaying the live tree) is a CF-2 concern,
// not built here. Full re-scan each time — folders are small; incremental is later.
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

// §5.2 incremental rescan. Still visits every file (so additions/deletions are always caught —
// the full pass stays the correctness anchor), but re-parses only fingerprint-changed files and
// reuses the parsed roots of the rest from _wsScanCache. Each cache entry remembers its state
// ('doc' with a root+docId / 'unmarked' with no docId / 'bad' unreadable) so an unmarked or
// corrupt file is not re-read every scan either — only when its fingerprint changes. The cache
// is per-folder: a different dir handle clears it (a same-named file in another folder is a
// different file). getFile() is a metadata read (lastModified/size); only .text() reads content.
let _wsScanCache = new Map();   // name -> {lastModified, size, state, docId?, root?}
let _wsScanDir = null;
async function scanWorkspace(dir) {
  if (dir !== _wsScanDir) { _wsScanCache = new Map(); _wsScanDir = dir; }
  const present = [], fileByName = new Map();
  for (const name of await listWorkspaceNames(dir)) {
    try {
      const f = await (await dir.getFileHandle(name)).getFile();
      present.push({ name, lastModified: f.lastModified || 0, size: f.size || 0 });
      fileByName.set(name, f);
    } catch (_) { /* skip a file that vanished mid-scan */ }
  }
  const reparse = new Set(scanReparseList(present, _wsScanCache));
  const next = new Map();       // the fresh cache — exactly the present set, so deletions drop out
  for (const { name, lastModified, size } of present) {
    if (!reparse.has(name)) { next.set(name, _wsScanCache.get(name)); continue; }   // unchanged → reuse
    try {
      const r = fromOpml(await fileByName.get(name).text());
      next.set(name, r.docId ? { lastModified, size, state: 'doc', docId: r.docId, root: r }
                             : { lastModified, size, state: 'unmarked' });   // #845: parsed, no stable address
    } catch (_) { next.set(name, { lastModified, size, state: 'bad' }); }    // unreadable/unparseable — remember so we don't retry every scan
  }
  _wsScanCache = next;
  const docs = [];
  let unmarked = 0;
  for (const { name } of present) {
    const c = next.get(name);
    if (!c) continue;
    if (c.state === 'doc') docs.push({ docId: c.docId, name, root: c.root });
    else if (c.state === 'unmarked') unmarked++;   // 'bad' → skipped, matching the pre-§5.2 catch
  }
  const idx = buildWorkspaceIndex(docs);
  idx.unmarked = unmarked;
  return idx;
}

// Rebuild the index from the connected folder. Call (do NOT await — background) after any
// workspace/FS change: connect, reopen-on-load, reconnect, switch, new, delete, save-to.
// No workspace -> null; a transient scan failure leaves the prior index in place.
async function refreshWorkspaceIndex() {
  if (!docLocation.directory) { workspaceIndex = null; return; }
  try { workspaceIndex = await scanWorkspace(docLocation.directory); workspaceIndex.gen = ++_wsIndexGen; }
  catch (_) { /* transient FS error -> keep prior index */ }
}

// §5.4: refresh-on-save — after a successful folder write of the CURRENT doc, fold its live
// tree back into the index instead of waiting for the next workspace event, so index-driven
// surfaces (cross-doc mirrors of this doc rendered elsewhere next session, the [[ picker's
// candidates, backlink titles) stop lagging by a whole event cycle. Rebuilds from the RETAINED
// roots (no FS reads — measured 9–62 ms at notebook scale), throttled to one rebuild per 10 s
// with a trailing run so a typing burst costs one rebuild, not one per autosave flush.
let _wsOwnIdxAt = 0, _wsOwnIdxTimer = 0;
function refreshOwnDocInIndex() {
  if (!workspaceIndex?.roots || !root?.docId) return;
  const run = () => {
    _wsOwnIdxAt = Date.now(); _wsOwnIdxTimer = 0;
    if (!workspaceIndex?.roots || !root?.docId) return;
    const docs = [];
    let sawOwn = false;
    for (const [docId, r] of workspaceIndex.roots) {
      const own = docId === root.docId;
      if (own) sawOwn = true;
      docs.push({ docId, name: own ? docLocation.name : (workspaceIndex.nameByDocId.get(docId) || ''), root: own ? root : r });
    }
    if (!sawOwn) docs.push({ docId: root.docId, name: docLocation.name, root });
    const unmarked = workspaceIndex.unmarked;
    workspaceIndex = buildWorkspaceIndex(docs);
    workspaceIndex.unmarked = unmarked;
    workspaceIndex.gen = ++_wsIndexGen;
  };
  const since = Date.now() - _wsOwnIdxAt;
  if (since >= 10000) run();
  else if (!_wsOwnIdxTimer) _wsOwnIdxTimer = setTimeout(run, 10000 - since);
}
