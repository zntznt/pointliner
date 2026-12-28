
// ── #847: same-origin multi-tab presence (lightweight; deliberately NOT live sync) ──
// Two Pointliner tabs holding the SAME document degrade each other: each tab's flush
// looks external to the other, so they trade reconcile prompts, and the silent lossless
// reload wipes the clean tab's undo stack without a word. Full multi-tab sync is out of
// scope; this is presence only: announce which doc this tab holds on a BroadcastChannel,
// reply when a peer announces the doc we hold, show a soft notice ONCE per doc per
// session, and (in handleExternalChange above) prefer PROMPT over silent reload while a
// peer is known. Feature-detected: without BroadcastChannel everything here is inert.
// Pure cores: updatePeers / peerHoldsDoc (Node-pinned).
const PEER_TTL_MS = 90 * 1000;        // a peer counts as present while heard from inside this window
const PEER_HEARTBEAT_MS = 25 * 1000;  // < TTL/3: two missed beats still keep presence alive; a crashed tab ages out
const TAB_ID = uid();                 // this tab's session identity on the channel
let _plPeers = {};                    // { tabId: { docId, at } } — which doc each peer tab holds
let _plChannel = null;
const _plNoticed = new Set();         // docIds whose two-tab notice already showed this session

// Pure: fold one presence message into the peers map (a new map; a malformed or unknown
// message returns the map unchanged). 'open'/'here' record the peer's doc; 'close' drops it.
function updatePeers(peers, msg, now = Date.now()) {
  const base = (peers && typeof peers === 'object') ? peers : {};
  if (!msg || typeof msg !== 'object' || typeof msg.tab !== 'string' || !msg.tab) return base;
  if (msg.type === 'close') {
    if (!(msg.tab in base)) return base;
    const out = { ...base }; delete out[msg.tab]; return out;
  }
  if ((msg.type === 'open' || msg.type === 'here') && typeof msg.docId === 'string' && msg.docId) {
    return { ...base, [msg.tab]: { docId: msg.docId, at: now } };
  }
  return base;
}
// Pure: is any peer holding `docId` fresh enough to count as present?
function peerHoldsDoc(peers, docId, now = Date.now(), ttl = PEER_TTL_MS) {
  if (!docId || !peers) return false;
  return Object.values(peers).some(p => p && p.docId === docId && (now - (p.at || 0)) <= ttl);
}
function peerHasSameDoc() { return !!_plChannel && peerHoldsDoc(_plPeers, root && root.docId); }
function plAnnounce(type) {
  if (!_plChannel) return;
  const docId = root && root.docId;
  if (!docId && type !== 'close') return;          // nothing to claim yet (a docId mints on adopt/first save)
  try { _plChannel.postMessage({ type, tab: TAB_ID, docId: docId || '' }); } catch (_) {}
}
// The soft notice, once per doc per session, whenever same-doc presence is learned (P4).
function maybePeerNotice() {
  const id = root && root.docId;
  if (!id || _plNoticed.has(id) || !peerHoldsDoc(_plPeers, id)) return;
  _plNoticed.add(id);
  flashHint('This document is open in another tab. Edits in two tabs can conflict; close one to avoid repeated save prompts.');
}
(function initTabPresence() {
  if (typeof BroadcastChannel === 'undefined') return;   // rare embedding: presence off, everything else unaffected
  try { _plChannel = new BroadcastChannel('pointliner'); } catch (_) { _plChannel = null; return; }
  _plChannel.onmessage = (e) => {
    const msg = e && e.data;
    if (!msg || msg.tab === TAB_ID) return;
    _plPeers = updatePeers(_plPeers, msg);
    if (msg.type === 'open' && msg.docId && root && msg.docId === root.docId) plAnnounce('here');   // reply so the opener learns of us at once
    maybePeerNotice();
  };
  window.addEventListener('pagehide', () => plAnnounce('close'));   // best-effort; the TTL covers a crashed tab
  setInterval(() => plAnnounce('here'), PEER_HEARTBEAT_MS);         // keeps presence fresh across long sessions
  setTimeout(() => plAnnounce('open'), 0);                          // after the boot restore settles this tab's doc
})();
