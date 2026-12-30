const RECOVERY_PREFIX = 'pointliner_recovery_v2:', RECOVERY_FOLDER = 'pointliner-recovery-v2';
// The live boot readers collapse missing and blocked reads. Recovery must distinguish them.
async function readBrowserCopies(revisions = [], verifiedIds = null) {
  const issues = [];
  const readLocal = key => {
    try { return localStorage.getItem(key); } catch { return undefined; }
  };
  const local = readLocal(AUTOSAVE_KEY), previous = readLocal(AUTOSAVE_PREV_KEY);
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(RECOVERY_PREFIX)) continue;
      const slot = key.slice(RECOVERY_PREFIX.length), raw = readLocal(key);
      if (raw == null) issues.push({ store: 'v2-local', slot, reason: raw === null ? 'changed' : 'unavailable' });
      else revisions.push({ store: 'v2-local', slot, raw });
    }
  } catch { issues.push({ store: 'v2-local', reason: 'unavailable' }); }

  let dir, opfs;
  try { dir = await navigator.storage.getDirectory(); } catch { /* not supported or blocked */ }
  if (dir) {
    let handle;
    try { handle = await dir.getFileHandle(OPFS_AUTOSAVE_NAME, { create: false }); }
    catch (e) { if (e.name === 'NotFoundError') opfs = null; }
    if (handle) {
      try { opfs = await (await handle.getFile()).text(); } catch { /* not an absent file */ }
    }
  }
  const store = 'v2-opfs';
  let folder;
  if (!dir) issues.push({ store, reason: 'unavailable' });
  else try { folder = await dir.getDirectoryHandle(RECOVERY_FOLDER, { create: false }); }
  catch (e) { if (e.name !== 'NotFoundError') issues.push({ store, reason: 'unavailable' }); }
  if (folder) {
    try {
      for await (const [name, handle] of folder.entries()) {
        if (!name.endsWith('.json')) continue;
        const slot = name.slice(0, -5);
        try { revisions.push({ store, slot, raw: await (await handle.getFile()).text() }); }
        catch (e) { issues.push({ store, slot, reason: e.name === 'NotFoundError' ? 'changed' : 'unavailable' }); }
      }
    } catch { issues.push({ store, reason: 'unavailable' }); }
  }
  // Retention checks its acknowledged envelopes byte for byte. Avoid decoding
  // thousands of points again; still validate every other record for conflicts.
  const unknown = verifiedIds ? revisions.filter(r => !verifiedIds.has(r.slot)) : revisions;
  const result = inventoryLegacyRecovery({ local, previous, opfs, revisions: unknown }, MAX_OPML_DEPTH);
  result.issues.push(...issues);
  if (USE_DOCUMENT_REVISIONS && !verifiedIds) {
    const envelopes = new Map(revisions.map(r => [r.slot, r.raw]));
    for (const copy of result.candidates) {
      const [source] = copy.sources;
      if (copy.sources.length === 1 && source.kind === 'live') copy.envelope = envelopes.get(source.slot);
    }
  }
  return result;
}
