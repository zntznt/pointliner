// ── sync-safety pure cores (folder-backed write reconciliation) ───────────────
// Folder sync (Dropbox/iCloud/Drive on the workspace folder) can change a doc's
// file under a live handle. Before overwriting, the app compares the on-disk
// lastModified against the value it captured when it last read OR wrote the file
// (`_wsKnownModified`). This pure decision encodes the whole safety contract so
// the dangerous race logic is Node-testable without a filesystem:
//   - disk not newer than known        → SAFE to overwrite           → 'write'
//   - disk newer, but no unsaved edits  → lossless to take theirs     → 'reload'
//   - disk newer AND unsaved edits      → genuine divergence          → 'prompt'
// `knownModified` null/0 (never anchored, e.g. a brand-new file) is treated as
// "we own it" → 'write' (there is nothing on disk we could be clobbering).
//
// #840: mtime alone cannot distinguish an EXTERNAL write that landed in the same
// mtime bucket — FAT/exFAT's 2s granularity, sync clients truncating to whole
// seconds, sync tools that preserve the SOURCE file's mtime — from our own
// unchanged write. So the anchor carries a second fingerprint: the BYTE SIZE of
// the file as we last read/wrote it (`_wsKnownSize`, File.size — free on the same
// getFile()). At disk <= known, a DIFFERENT size proves the bytes are not our last
// write → external (prompt/reload by dirty). Sizes unknown (either side missing /
// non-finite, or knownSize 0 = never anchored) keep the mtime-only verdict, so a
// pre-#840 caller or a fresh anchor never regresses to a false prompt.
// RESIDUAL (documented, accepted): an external write with an identical mtime AND
// an identical byte size remains undetectable — mtime+size is the practical
// fingerprint short of hashing the file on every check.
function reconcileAction({ diskModified, knownModified, diskSize, knownSize, dirty, creating = false }) {
  // A newly allocated file has its own mtime, and no anchor yet. Only an empty
  // target is safe to initialize. A non-empty file won the name race; ask first.
  if (creating) return diskSize === 0 ? 'write' : 'prompt';
  const disk = Number(diskModified) || 0;
  const known = Number(knownModified) || 0;
  if (disk <= known) {
    const ds = Number(diskSize), ks = Number(knownSize);
    const sizesKnown = Number.isFinite(ds) && Number.isFinite(ks) && ks > 0;
    if (!sizesKnown || ds === ks) return 'write';   // disk is what we last saw — safe
    // same mtime bucket but different bytes → an external write we would otherwise clobber
  }
  return dirty ? 'prompt' : 'reload';    // disk changed externally
}

// #746 pure decision: at boot, is the on-disk file the authoritative copy (vs the local
// autosave)? Prefer a LIKE-FOR-LIKE filesystem-mtime comparison — the on-disk mtime against the
// mtime we recorded when we last wrote the file (knownFileMod, same clock). Only when no mtime
// was recorded (a pre-#746 autosave, or a doc that never had a folder file) fall back to the
// legacy wall-clock savedAt compare, which cross-device sync skew can invert. Testable without a
// filesystem so the clock-skew data-loss case is pinned.
function bootPrefersFile({ diskModified, knownFileMod, localSavedAt }) {
  const disk = Number(diskModified) || 0;
  const known = Number(knownFileMod) || 0;
  if (known > 0) return disk > known;              // same filesystem clock — robust
  return disk >= (Number(localSavedAt) || 0);      // legacy fallback (no recorded mtime)
}
// Pure: do two toOpml() outputs hold the same document? toOpml carries no clock, so a boot copy
// that only moved view state serializes byte-identical and never reads as unsaved.
function sameSavedOpml(a, b) {
  return String(a) === String(b);
}
// Pure (#1785): did the file win over a copy of the SAME document that holds something the file
// lacks? The browser slot records the mtime from BEFORE the folder write it triggered, so after any
// edit the file reads as newer at boot; only different content is a real divergence worth a restore
// point and an "updated elsewhere" notice.
function bootCopyDiverged({ knownFileMod, localId, fileId, localOpml, fileOpml }) {
  return Number(knownFileMod) > 0 && !!localId && localId === fileId && !sameSavedOpml(localOpml, fileOpml);
}
// Pure (#1786): the file mtime to compare against on reopen. A reconnect after lost access has the
// anchor this session last wrote, newer than a browser slot that may have stopped updating (a doc
// past the localStorage ceiling); it applies only to the same file and document it was taken from.
function reopenKnownFileMod({ lost, name, docId, slotMod }) {
  return lost && lost.mod > 0 && lost.name === name && lost.docId && lost.docId === docId ? lost.mod : slotMod;
}
export { reconcileAction, bootPrefersFile, sameSavedOpml, bootCopyDiverged, reopenKnownFileMod };
