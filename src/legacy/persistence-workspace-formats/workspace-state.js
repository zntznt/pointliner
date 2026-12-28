
// ─── workspace folder (connect · persist · reconnect) ─────────────────────────
// A durable on-disk backing folder for the multi-doc workspace. Connecting a folder writes the current
// document into it once (reusing the existing OPML Save path) and remembers the
// folder handle in IndexedDB, so the app auto-reconnects on the next launch. Chromium-gated on showDirectoryPicker
// (the directory handle + queryPermission are a separate File System Access surface
// from hasFSA's showOpenFilePicker).
const hasWorkspace = 'showDirectoryPicker' in window;
let workspaceDir = null;   // the permission-granted FileSystemDirectoryHandle this session, or null
let pendingDir = null;     // a rehydrated stored handle awaiting a re-permission gesture (→ 'reconnect')
// Per-doc view state: switching between folder docs would otherwise drop you at root with the
// scroll lost. Collapse already
// round-trips through OPML (_collapsed), so only zoom + scroll are lost; remember them per doc,
// keyed by fileName. IN-MEMORY ONLY (session ergonomics, not file storage): a zoomed-node id
// baked into a portable OPML that syncs to another machine — where the node may not exist — is a
// hazard, not a feature. Restore is validity-guarded (the node must still exist).
const docViewState = new Map();   // fileName → { focusedId, scrollY }
function captureDocView(name) {
  if (!name) return;
  docViewState.set(name, { focusedId: zoomRoot.id, scrollY: window.scrollY || 0 });   // the outline scrolls the window (cf. ensureRowVisible)
}
let workspaceIndex = null; // CF-1: the in-memory cross-doc link/backlink index (buildWorkspaceIndex), or null when no workspace. NOT a _varsVer doc-cache — rebuilt on workspace/FS events, not per-edit.
let _wsIndexGen = 0;       // §5.1: the cross-doc generation — monotonic, bumped on every successful index (re)build; every cross-doc memo (wsDocVars, future folder reducers) keys on workspaceIndex.gen, the _varsVer twin for the folder.
let _wsWriting = null;     // The file and promise of the current version check + atomic write + re-anchor.
let _wsWarned = false;     // one lost-access warning per event — never re-nag per tick (reset on reconnect/disconnect/swap)
let _wsLostAnchor = null;  // #1786: the anchor at the moment folder access was lost, read once by the reconnect
let _wsKnownModified = 0;  // sync-safety: lastModified of the workspace file as we last READ or WROTE it. The pre-write staleness check compares disk vs this; anchored on every load (anchorWorkspaceFile) and after every successful write (post-write getFile().lastModified, NOT wall-clock, so our own writes never read as external).
let _wsKnownSize = 0;      // sync-safety #840: byte size (File.size) captured with the SAME getFile() as _wsKnownModified, everywhere the anchor is set. The second fingerprint: an external write landing in the same mtime bucket (FAT/exFAT 2s granularity, second-truncating or mtime-preserving sync tools) is caught by its size differing. 0 = never anchored (size-unknown → mtime-only verdict).
let _wsSelfWriting = false;// sync-safety: true across our own atomic write+move, so the FileSystemObserver / refocus detector ignores the change WE just made (else it'd flag our own save as external and loop).
let _wsReconciling = false;// sync-safety: a reconcile prompt is open; suppress autosave + further detection until the user decides.
let _wsPromptSnooze = 0;   // #845: epoch-ms until which a DISMISSED reconcile prompt is not re-asked. Dismissal defers the decision (writes stay paused); it never picks a side.
const WS_PROMPT_SNOOZE_MS = 2 * 60 * 1000;   // the re-ask window after Escape/backdrop on the reconcile prompt
const WORKSPACE_KEY = 'workspaceDir';
const OPEN_TABS_KEY = 'openTabs';   // IndexedDB: the persisted list of open document tabs
const LASTFILE_KEY  = 'lastFile';   // IndexedDB: the last STANDALONE (non-folder) FileSystemFileHandle + name (UXP-127)

// Names and even document ids can coincide for different files. Pair the
// remembered handle with this opening's autosave, never with the path alone.
let standaloneKey = null;
async function saveLastFileHandle(handle, name) {
  standaloneKey = uid();
  try { await idbSet(LASTFILE_KEY, { handle, name, standaloneKey }); } catch (_) {}
}
// Which folder file the document on screen came from. It travels with the autosave, so a reopen can
// tell that document's own edits from a copy in another file: a docId and a name prove neither.
let folderId = null;    // this folder's mark, stored beside its handle
let folderKey = null;   // that mark and the file name, or null when the document came from elsewhere
function folderKeyFor(name) { return (folderId ||= uid()) + '/' + name; }
function rememberFolderDoc(dir, name) {
  folderId ||= uid();
  return idbSet(WORKSPACE_KEY, { dir, name, id: folderId });
}
async function clearLastFileHandle() { try { await idbDel(LASTFILE_KEY); } catch (_) {} }
