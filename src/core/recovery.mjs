const PREV_KEEP_DOCS = 5;
const PREV_BYTE_CAP = 3_000_000;

// Local copies can predate savedAt. A durable challenger needs a positive timestamp;
// a tie favors the durable copy.
function decodeBootCopy(raw, localSavedAt = null) {
  let data;
  try { data = JSON.parse(raw); } catch (_) { return null; }
  if (!data || !data.root) return null;
  if (localSavedAt !== null && !(typeof data.savedAt === 'number' && data.savedAt > 0 && data.savedAt >= localSavedAt)) return null;
  return data;
}

// Check before installing a raw JSON tree. The recursive index and render walks
// require child lists, and cannot themselves safely measure excessive depth.
function recoveryTreeIssue(node, maxDepth) {
  const stack = [[node, 1]];
  while (stack.length) {
    const [n, depth] = stack.pop();
    if (depth > maxDepth) return 'deep';
    if (!n || typeof n.text !== 'string' || !Array.isArray(n.children)) return 'corrupt';
    for (const child of n.children) stack.push([child, depth + 1]);
  }
  return null;
}

// Only live copies may reconnect to a file. Keep field order stable for stored payload comparisons.
function serializeRecovery(root, view, savedAt, origin = null) {
  const { fileName, showDone, showNotes, verbosity, forcedTheme, fullWidth, accentId,
    agendaView, agendaShowRunning, agendaShowDone, agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW } = view;
  const payload = { root, focusedId: view.focusedId, fileName, showDone, showNotes, verbosity,
    forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning, agendaShowDone,
    agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW, savedAt };
  if (origin) {
    payload.standaloneKey = origin.standaloneKey;
    payload.folderKey = origin.folderKey;
  }
  payload.fileModified = origin ? origin.fileModified : 0;
  return JSON.stringify(payload);
}

// A sparse patch: absent or unsupported fields leave this session's settings alone.
// An explicit empty view closes the agenda; null theme follows the system.
function recoveryView(data, tiers, accents) {
  const view = {};
  if (typeof data.showDone === 'boolean') view.showDone = data.showDone;
  if (typeof data.showNotes === 'boolean') view.showNotes = data.showNotes;
  if (tiers.includes(data.verbosity)) view.verbosity = data.verbosity;
  // Legacy agenda bars could coexist. Timeline wins when both were open.
  if (data.agendaView === 'week' || data.agendaView === 'month' || data.agendaView === 'timeline' || data.agendaView === '') {
    view.agendaView = data.agendaView;
  } else if (data.agendaBars && typeof data.agendaBars === 'object') {
    view.agendaView = data.agendaBars.timeline ? 'timeline' : data.agendaBars.calendar ? 'month' : '';
  }
  if (typeof data.agendaShowRunning === 'boolean') view.agendaShowRunning = data.agendaShowRunning;
  if (typeof data.agendaShowDone === 'boolean') view.agendaShowDone = data.agendaShowDone;
  if (typeof data.agendaOverdueOnly === 'boolean') view.agendaOverdueOnly = data.agendaOverdueOnly;
  if (data.agendaSort === 'date' || data.agendaSort === 'priority') view.agendaSort = data.agendaSort;
  if (typeof data.agendaFolderScope === 'boolean') view.agendaFolderScope = data.agendaFolderScope;
  if (typeof data.ganttNamesW === 'number' && data.ganttNamesW > 0) view.ganttNamesW = data.ganttNamesW;
  if (data.accentId && accents.some(p => p.id === data.accentId)) view.accentId = data.accentId;
  if (data.forcedTheme !== undefined) view.forcedTheme = data.forcedTheme;
  if (typeof data.fullWidth === 'boolean') view.fullWidth = data.fullWidth;
  return view;
}

// The lookup key must match. Only this session's unrekeyed snapshots can keep the file.
function decodeRestorePoint(entry, docId, restoreOwner) {
  if (!docId || !entry || typeof entry.prev !== 'string') return null;
  let data;
  try { data = JSON.parse(entry.prev); } catch (_) { return null; }
  if (!data || !data.root || data.root.docId !== docId) return null;
  data.sameDocument = !!restoreOwner && entry.owner === restoreOwner && !('replacedDocId' in data);
  return data;
}

// Migrate a single legacy snapshot to a map. A document can itself have the id "root".
function parsePrevStore(raw) {
  if (!raw) return {};
  let d; try { d = JSON.parse(raw); } catch (_) { return {}; }
  if (!d || typeof d !== 'object') return {};
  if (d.root && typeof d.root === 'object' && typeof d.root.prev !== 'string') {
    const id = d.root.docId;
    return id ? { [id]: { prev: raw, at: 0 } } : {};
  }
  return d;
}

// The new id is for lookup only. Remember the original so Restore cannot inherit the current file.
function rekeyPayloadDocId(payload, docId) {
  if (!payload || !docId) return null;
  try {
    const d = JSON.parse(payload);
    if (!d || !d.root || typeof d.root !== 'object') return null;
    d.replacedDocId = d.root.docId || null;
    d.root.docId = docId;
    return JSON.stringify(d);
  } catch (_) { return null; }
}

// Charge escaped snapshot strings. Strict mode must leave room for the live write,
// even if that means dropping the newest snapshot as well.
function evictPrevVersions(map, keepN = PREV_KEEP_DOCS, byteCap = PREV_BYTE_CAP, strict = false) {
  if (!map || typeof map !== 'object') return {};
  // newest-first by `at` (missing/garbage `at` sorts oldest so it's evicted first)
  const entries = Object.entries(map)
    .filter(([, v]) => v && typeof v.prev === 'string')
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
    .slice(0, keepN);
  const out = {};
  let bytes = 0;
  for (const [id, v] of entries) {
    const cost = JSON.stringify(v.prev).length + id.length + 16 + (typeof v.owner === 'string' ? v.owner.length + 11 : 0); // serialized entry ≈ escaped prev + key + syntax
    if (bytes + cost > byteCap && (strict || Object.keys(out).length >= 1)) break;
    bytes += cost;
    out[id] = { prev: v.prev, at: v.at || 0 };
    if (typeof v.owner === 'string') out[id].owner = v.owner;
  }
  return out;
}

// Ignore our own last write and copies from before this page loaded.
function isForeignAutosave(cur, mine, docId, since) {
  if (!cur || cur === mine || !docId) return false;
  try { const d = JSON.parse(cur); return !!(d && d.root && d.root.docId && d.root.docId !== docId && d.savedAt > since); }
  catch (_) { return false; }
}

export { PREV_KEEP_DOCS, PREV_BYTE_CAP, decodeBootCopy, recoveryTreeIssue, serializeRecovery, recoveryView, decodeRestorePoint, parsePrevStore, rekeyPayloadDocId, evictPrevVersions, isForeignAutosave };
