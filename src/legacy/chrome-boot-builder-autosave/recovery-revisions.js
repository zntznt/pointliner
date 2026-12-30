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
    let current, folder, found, directory;
    try { current = localStorage.getItem(key); } catch { /* unavailable */ }
    if (current != null && current !== raw) return conflict;
    try {
      directory = await navigator.storage.getDirectory();
      folder = await directory.getDirectoryHandle(RECOVERY_FOLDER, { create: true });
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
        // Only newly created records can establish local-only provenance.
        if (includeBytes && !directory) local.localOnly = true;
        localStorage.setItem(key, raw);
        return localStorage.getItem(key) === raw ? local : { ok: false, reason: 'verification failed' };
      } catch (e) {
        if (e.name === 'QuotaExceededError' || e.name === 'SecurityError') return { ok: false, reason: e.name };
      }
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
  return withRecoveryLock('publish', async () => {
    const { store, record: first, raw: expected } = chain[victim];
    const ids = new Set(chain.map(entry => entry.record.revisionId));
    if (ids.size !== chain.length || ids.size < 4 || ids.has(chain[0].record.parentRevisionId)) return;
    const revisions = [];
    const inventory = await readBrowserCopies(revisions, ids);
    const localOnly = store === 'v2-local' && chain.every(entry => entry.localOnly);
    if (inventory.issues.some(i => !localOnly || i.reason !== 'unavailable' || i.slot !== undefined ||
        (i.store !== 'opfs' && i.store !== 'v2-opfs'))) return;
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
    return removeRevisionBytes(store, first.revisionId, expected);
  });
}

// Only generated stage names are ours. The publication lock excludes an
// active writer, including the interval between close and move.
async function recoverInterruptedRevisions() {
  await withRecoveryLock('publish', async () => {
    let folder;
    try { folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(RECOVERY_FOLDER); }
    catch (e) { if (e.name !== 'NotFoundError') return; }
    const generated = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
    if (folder) for await (const [name, handle] of folder.entries()) {
      if (!name.endsWith('.pending') || !generated.test(name.slice(0, -8))) continue;
      try {
        const raw = await (await handle.getFile()).text();
        const slot = JSON.parse(raw).revisionId;
        if (!generated.test(slot)) continue;
        const check = inventoryLegacyRecovery({ local: null, opfs: null, previous: null,
          revisions: [{ store: 'v2-opfs', slot, raw }] }, MAX_OPML_DEPTH);
        if (check.issues.length || check.candidates.length !== 1) continue;
        const local = localStorage.getItem(RECOVERY_PREFIX + slot);
        if (local !== null && local !== raw) continue;
        let final;
        try { final = await folder.getFileHandle(slot + '.json'); }
        catch (e) { if (e.name !== 'NotFoundError') continue; }
        if (!final) await handle.move(slot + '.json');
        else if (await (await final.getFile()).text() === raw) await folder.removeEntry(name);
      } catch { /* partial or ambiguous: retain the stage */ }
    }

    // A tab may exit after publication but before clearing its local buffer.
    // Only remove an exact duplicate with its own independent live target.
    if (!Object.keys(localStorage).some(k => k.startsWith(RECOVERY_PREFIX) && localStorage.getItem(k)?.includes('"bufferFor":'))) return;
    const records = [];
    const { issues } = await readBrowserCopies(records);
    if (issues.length) return;
    const byId = new Map(records.map(r => [r.slot, JSON.parse(r.raw)]));
    const parents = new Set([...byId.values()].map(r => r.parentRevisionId));
    for (const { slot, raw, store } of records) {
      const buffer = byId.get(slot);
      if (store !== 'v2-local' || buffer.kind !== 'live' || !buffer.bufferFor ||
          buffer.parentRevisionId !== null || parents.has(slot)) continue;
      const target = byId.get(buffer.bufferFor);
      if (!target || target.bufferFor || target.kind !== 'live' || target.docId !== buffer.docId ||
          target.payload !== buffer.payload || target.lineageId === buffer.lineageId) continue;
      const key = RECOVERY_PREFIX + slot;
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
    }
  });
}

// Run before reconciliation writes; imports never retire legacy slots.
async function importRecoveryCopies(reuse = null) {
  let imported = 0;
  const result = await withRecoveryLock('import', async () => {
    const before = await readBrowserCopies();
    const plan = planRecoveryImports(before);
    if (reuse && (plan.blocked || !plan.copies.length)) reuse.inventory = before;
    if (plan.blocked) return { ok: false, reason: 'incomplete scan' };
    if (!plan.copies.length) return { ok: true };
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
    if (reuse) reuse.inventory = after;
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

// Called only under the publication lock, after validating ownership or a backup.
async function removeRevisionBytes(store, slot, expected, current = () => true) {
  if (store === 'v2-local') {
    const key = RECOVERY_PREFIX + slot;
    if (localStorage.getItem(key) !== expected || !current()) return;
    localStorage.removeItem(key);
    return localStorage.getItem(key) === null;
  } else if (store === 'v2-opfs') {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(RECOVERY_FOLDER);
    const name = slot + '.json';
    const file = await folder.getFileHandle(name);
    if (await (await file.getFile()).text() !== expected || !current()) return;
    await folder.removeEntry(name);
    return true;
  }
}
