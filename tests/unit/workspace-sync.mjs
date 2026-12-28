import assert from 'node:assert/strict';

export function registerWorkspaceSyncTests({ test, c }) {
  // ── sync-safety: reconcileAction (folder-backed write reconciliation) ─────────
  // The full safety contract as a truth table. disk<=known → safe to write; disk
  // newer → reload if clean, prompt if dirty (genuine divergence).
  test('reconcileAction — disk unchanged since last seen → write (safe)', () => {
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, dirty: true }), 'write');
    assert.equal(c.reconcileAction({ diskModified: 90,  knownModified: 100, dirty: true }), 'write'); // older disk (clock skew) still safe
  });
  test('reconcileAction — disk newer + no unsaved edits → reload (lossless)', () => {
    assert.equal(c.reconcileAction({ diskModified: 200, knownModified: 100, dirty: false }), 'reload');
  });
  test('reconcileAction — disk newer + unsaved edits → prompt (divergence)', () => {
    assert.equal(c.reconcileAction({ diskModified: 200, knownModified: 100, dirty: true }), 'prompt');
  });
  test('reconcileAction — never anchored (known 0/null) → write, nothing to clobber', () => {
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 0,    dirty: true }), 'prompt'); // 100>0 with edits → divergence, conservatively prompt
    assert.equal(c.reconcileAction({ diskModified: 0,   knownModified: 0,    dirty: true }), 'write');  // brand-new file, both 0
    assert.equal(c.reconcileAction({ diskModified: 0,   knownModified: null, dirty: false }), 'write');
  });

  // ── #840: the byte-size fingerprint — an external write in the SAME mtime bucket ──
  // mtime alone cannot tell an external write stamped into our own mtime bucket (FAT/exFAT
  // 2s granularity, second-truncating or mtime-preserving sync tools) from our own unchanged
  // write. The size tiebreak catches it; sizes-unknown keeps the mtime-only verdict.
  test('reconcileAction #840 — same mtime + SAME size stays write (own unchanged write, no prompt after every autosave)', () => {
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, diskSize: 5000, knownSize: 5000, dirty: true }), 'write');
    assert.equal(c.reconcileAction({ diskModified: 90,  knownModified: 100, diskSize: 5000, knownSize: 5000, dirty: false }), 'write');
  });
  test('reconcileAction #840 — same mtime + DIFFERENT size is external (was the silent clobber)', () => {
    // Kill scenario: device A anchors known=T; device B's edit syncs down stamped T; without the
    // size check A read disk==known → write → A's next flush overwrote B's edit with no prompt.
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, diskSize: 5321, knownSize: 5000, dirty: true }),  'prompt');
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, diskSize: 5321, knownSize: 5000, dirty: false }), 'reload');
    // an OLDER disk mtime with different bytes (a sync tool restoring a version with its source
    // mtime preserved) is external too — the whole disk<=known branch takes the size tiebreak
    assert.equal(c.reconcileAction({ diskModified: 90,  knownModified: 100, diskSize: 4200, knownSize: 5000, dirty: true }),  'prompt');
    // a truncated-to-empty disk file (size 0) differs from a real anchored size → external
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, diskSize: 0, knownSize: 5000, dirty: false }), 'reload');
  });
  test('reconcileAction #840 — size unknown keeps the mtime-only verdict (backward compat)', () => {
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, dirty: true }), 'write');                                   // no sizes at all (pre-#840 caller shape)
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, diskSize: undefined, knownSize: 5000, dirty: true }), 'write');
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, diskSize: 5000, knownSize: 0, dirty: true }), 'write');     // knownSize 0 = never anchored
    assert.equal(c.reconcileAction({ diskModified: 100, knownModified: 100, diskSize: NaN, knownSize: 5000, dirty: true }), 'write');
  });
  test('reconcileAction #840 — a NEWER disk mtime is external regardless of an equal size', () => {
    assert.equal(c.reconcileAction({ diskModified: 200, knownModified: 100, diskSize: 5000, knownSize: 5000, dirty: true }),  'prompt');
    assert.equal(c.reconcileAction({ diskModified: 200, knownModified: 100, diskSize: 5000, knownSize: 5000, dirty: false }), 'reload');
  });

  // ── #746: bootPrefersFile — boot-time newer-wins WITHOUT comparing across clocks ──────
  test('bootPrefersFile — like-for-like mtime beats the clock-skew inversion (#746)', () => {
    // The bug: a synced folder written by a slow-clocked device gives the file a small mtime,
    // while this browser's wall-clock savedAt is larger, so the file wrongly reads as OLDER.
    // With a recorded knownFileMod (same filesystem clock), the comparison is robust:
    // file unchanged since our last write (disk <= known) → local is the newer edit, keep it.
    assert.equal(c.bootPrefersFile({ diskModified: 500, knownFileMod: 500, localSavedAt: 9e12 }), false);
    assert.equal(c.bootPrefersFile({ diskModified: 400, knownFileMod: 500, localSavedAt: 9e12 }), false); // stale disk, never mistaken for newer
    // file changed on disk since our last write → the file is authoritative, even if savedAt is huge
    assert.equal(c.bootPrefersFile({ diskModified: 600, knownFileMod: 500, localSavedAt: 9e12 }), true);
  });

  test('bootPrefersFile — falls back to the wall-clock compare only when no mtime was recorded (#746)', () => {
    // Pre-#746 autosave (or a doc that never had a folder file): knownFileMod 0 → legacy compare,
    // so upgrading never changes behavior until a new autosave records the mtime.
    assert.equal(c.bootPrefersFile({ diskModified: 200, knownFileMod: 0, localSavedAt: 100 }), true);  // file newer-or-equal → file wins
    assert.equal(c.bootPrefersFile({ diskModified: 100, knownFileMod: 0, localSavedAt: 100 }), true);  // equal → file wins (>=)
    assert.equal(c.bootPrefersFile({ diskModified: 90,  knownFileMod: 0, localSavedAt: 100 }), false); // local strictly newer → keep local
    assert.equal(c.bootPrefersFile({ diskModified: 90,  knownFileMod: null, localSavedAt: 100 }), false);
  });
}
