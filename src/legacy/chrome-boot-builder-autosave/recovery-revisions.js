function newRecoveryId() { return crypto.randomUUID(); }

async function withRecoveryLock(name, work) {
  try {
    if (!navigator.locks?.request) return { ok: false, reason: 'lock unavailable' };
    return await navigator.locks.request('pointliner-recovery-' + name, work);
  } catch { return { ok: false, reason: 'unavailable' }; }
}

// Verify the same immutable bytes that were validated, even if the caller edits during the lock wait.
async function publishRecoveryRevision(record, includeBytes = false) {
  const invalid = { ok: false, reason: 'invalid revision' };
  let raw, slot, payload;
  try {
    raw = JSON.stringify(record);
    ({ revisionId: slot, payload } = JSON.parse(raw));
  } catch { return invalid; }
  if (typeof slot !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(slot)) return invalid;
  const check = inventoryLegacyRecovery({ local: null, opfs: null, previous: null,
    revisions: [{ store: 'v2-opfs', slot, raw }] }, MAX_OPML_DEPTH);
  if (check.issues.length || check.candidates.length !== 1) return invalid;

  return withRecoveryLock('publish', async () => {
    const key = RECOVERY_PREFIX + slot, name = slot + '.json';
    const local = { ok: true, store: 'v2-local' }, opfs = { ok: true, store: 'v2-opfs' };
    if (includeBytes) local.raw = opfs.raw = raw;
    const conflict = { ok: false, reason: 'revision conflict' };
    const text = async handle => (await handle.getFile()).text();
    let current, folder, found;
    try { current = localStorage.getItem(key); } catch { /* unavailable */ }
    if (current != null && current !== raw) return conflict;
    try {
      const dir = await navigator.storage.getDirectory();
      folder = await dir.getDirectoryHandle(RECOVERY_FOLDER, { create: true });
    } catch { /* use local storage */ }
    if (folder) {
      try { found = await folder.getFileHandle(name, { create: false }); }
      catch (e) { if (e.name !== 'NotFoundError') folder = null; }
    }
    if (found) return await text(found) === raw ? opfs : conflict;
    if (current === raw) return local;

    // Only .json is discoverable. Failed writes must not create an empty revision.
    if (folder && typeof FileSystemFileHandle !== 'undefined' && FileSystemFileHandle.prototype.move) {
      let pending;
      try {
        const tmp = newRecoveryId() + '.pending';
        try { await folder.getFileHandle(tmp); return conflict; }
        catch (e) { if (e.name !== 'NotFoundError') throw e; }
        const stage = await folder.getFileHandle(tmp, { create: true });
        pending = tmp;
        const writer = await stage.createWritable();
        await writer.write(raw); await writer.close();
        if (await text(stage) === raw) {
          await stage.move(name);
          pending = null;
          const final = await folder.getFileHandle(name, { create: false });
          if (await text(final) === raw) return opfs;
          return { ok: false, reason: 'verification failed' };
        }
      } catch { /* try the other store */ }
      finally {
        // Never remove through the moved handle: it now names a published revision.
        if (pending) try { await folder.removeEntry(pending); } catch { /* not a published record */ }
      }
    }
    if (current === null) {
      try {
        const before = localStorage.getItem(key);
        if (before !== null) return before === raw ? local : conflict;
        // Leave space for another live crash buffer. This is a conservative
        // character budget, not proof that the browser will accept a write.
        let used = key.length + raw.length;
        for (const k of Object.keys(localStorage)) used += k.length + (localStorage.getItem(k)?.length || 0);
        const reserve = Math.max(payload.length, localStorage.getItem(AUTOSAVE_KEY)?.length || 0);
        if (used + reserve > LS_TOTAL_BUDGET) return { ok: false, reason: 'live save reserve' };
        localStorage.setItem(key, raw);
        return localStorage.getItem(key) === raw ? local : { ok: false, reason: 'verification failed' };
      } catch { /* neither store acknowledged the write */ }
    }
    return { ok: false, reason: 'unavailable' };
  });
}

// Only the open queue knows which revisions it actually published. Never infer
// ownership from a docId, a timestamp, or even a lineage found during discovery.
// Re-read the exact published bytes under the publication lock. On a fork,
// a missing store, or ambiguous provenance, leave extra history instead.
async function retireSupersededRevision(chain, victim) {
  if (!USE_DOCUMENT_REVISIONS) return;
  await withRecoveryLock('publish', async () => {
    const { store, record: first, raw: expected } = chain[victim];
    const ids = new Set(chain.map(entry => entry.record.revisionId));
    if (ids.size !== 4 || ids.has(chain[0].record.parentRevisionId)) return;
    const revisions = [];
    const inventory = await readBrowserCopies(revisions, ids);
    if (inventory.issues.length) return;
    for (const [i, entry] of chain.entries()) {
      const r = entry.record;
      if (entry.store !== store || r.kind !== 'live' || r.docId !== first.docId ||
          r.lineageId !== first.lineageId || (i >= 2 && r.parentRevisionId !== chain[i - 1].record.revisionId)) return;
      const matches = revisions.filter(item => item.slot === r.revisionId);
      if (matches.length !== 1 || matches[0].store !== store || matches[0].raw !== entry.raw) return;
    }
    for (const { slot, raw } of revisions) {
      if (ids.has(slot)) continue;
      const other = JSON.parse(raw);
      if (other.lineageId === first.lineageId || ids.has(other.parentRevisionId)) return;
    }
    if (store === 'v2-local') {
      const key = RECOVERY_PREFIX + first.revisionId;
      if (localStorage.getItem(key) === expected) localStorage.removeItem(key);
    } else if (store === 'v2-opfs') {
      const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(RECOVERY_FOLDER);
      const name = first.revisionId + '.json';
      const file = await folder.getFileHandle(name);
      if (await (await file.getFile()).text() === expected) await folder.removeEntry(name);
    }
  });
}

// Run before reconciliation writes; imports never retire legacy slots.
async function importRecoveryCopies() {
  let imported = 0;
  const result = await withRecoveryLock('import', async () => {
    const before = await readBrowserCopies();
    const plan = planRecoveryImports(before);
    if (plan.blocked) return { ok: false, reason: 'incomplete scan' };
    const written = [];
    for (const copy of plan.copies) {
      const revisionId = newRecoveryId();
      const ack = await publishRecoveryRevision({ version: 2, revisionId, lineageId: newRecoveryId(),
        parentRevisionId: null, ...copy });
      if (!ack.ok) return ack;
      imported++;
      written.push({ revisionId, copy });
    }
    const after = await readBrowserCopies();
    const pending = planRecoveryImports(after);
    if (pending.blocked || pending.copies.length) return { ok: false, reason: 'inventory changed' };
    const remaining = new Map(after.candidates.map(c => [c.raw, c.sources]));
    for (const { raw, sources } of before.candidates) {
      for (const { store, slot } of sources) {
        if (!remaining.get(raw)?.some(s => s.store === store && s.slot === slot)) {
          return { ok: false, reason: 'inventory changed' };
        }
      }
    }
    for (const { revisionId, copy } of written) {
      if (!remaining.get(copy.payload)?.some(s => s.kind === 'imported' && s.slot === revisionId)) {
        return { ok: false, reason: 'inventory changed' };
      }
    }
    return { ok: true };
  });
  return { ...result, imported };
}
