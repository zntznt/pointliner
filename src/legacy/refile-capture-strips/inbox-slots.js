
// ─── capture / quick inbox ─────────────────────────────────────────────────────
// Fast-add a point into a designated inbox from anywhere, without navigating there.
// Inboxes are a doc-level ORDERED LIST of up to 10 point ids (root.inboxes, persisted in
// the OPML head as <_inboxes>); slot N is inboxes[N-1]. The capture dialog overlays wherever
// you are, so capturing never moves you. A capture appends one point as the target inbox's
// last child (markdown-aware: a typed `- [ ]` becomes a to-do, `# x` a heading). The dialog
// stays open after each capture (the brain-dump flow) — clear, re-focus, ready for the next.
// captureSlot is the 1-based slot currently targeted (persists only for the dialog session).
const MAX_INBOXES = 10;
let captureDraft = '';
let captureCount = 0;
let captureSlot = 1;
let captureDue = null;  // pending due date (epoch-day) stamped onto the next capture, then cleared — the agenda "+" route (#463)
// Slot N's node (or null). Prunes a stale id (point deleted) lazily on read.
function inboxAt(slot) { const id = root.inboxes?.[slot - 1]; return id ? nodeById(id) : null; }
function resolveInbox() { return inboxAt(captureSlot) || root.inboxes?.map((_, i) => inboxAt(i + 1)).find(Boolean) || null; }
// The ONE answer to "where does a capture land right now", shared by the chip that NAMES the
// destination and the commit that USES it, so the two cannot disagree (#1517). No cross-slot
// redirect: nothing names one. #559's zero-setup promise is carried by `|| root` alone, plus
// normalizeCaptureSlot defaulting an unspecified slot to the first non-empty one.
//
// Pure: the id a capture targeting `slot` lands in, or null for the top level. A slot's own inbox
// or nothing.
function captureDestSlotId(inboxes, slot) {
  const list = Array.isArray(inboxes) ? inboxes : [];
  const i = Number(slot);
  if (!Number.isInteger(i) || i < 1 || i > list.length) return null;
  return list[i - 1] || null;
}
// The live reader both surfaces share. Returns `root` for the top level, never null.
function captureDest() { return nodeById(captureDestSlotId(root.inboxes, captureSlot)) || root; }
// P4/P3: changing the target changes WHERE YOUR NEXT CAPTURE GOES, so it is announced. Pure; `label` is the crumb, already resolved.
function captureDestSay(slot, label) {
  const n = slot === 10 ? '0' : String(slot);
  return label ? `Capturing to inbox ${n}: ${label}` : `Inbox ${n} is not set. Captures land at the top level.`;
}
function inboxSlotOf(nodeId) { const i = (root.inboxes || []).indexOf(nodeId); return i < 0 ? 0 : i + 1; }
// #1582: the ONE canonical form of the slot list, shared by every reader and writer. Slot N is
// list[N-1], so an empty slot is a POSITIONAL null, not garbage: [null, null, id] means "inbox 3 is
// id", and dropping it would renumber every inbox after it. Anything that is
// not a point id becomes an empty slot (the slots after it keep their numbers), the list stops at
// MAX_INBOXES, and trailing empties are trimmed so the persisted list stays tight. Pure.
function normalizeInboxSlots(list) {
  if (!Array.isArray(list)) return [];
  const out = list.slice(0, MAX_INBOXES).map(x => (typeof x === 'string' && x ? x : null));
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}
// The OPML head's slot list, as fromOpml reads it. A file from before multi-inbox carries a single
// <_inbox> pointer instead, which migrates into slot 1. Pure over a parsed document.
function inboxSlotsFromHead(doc) {
  const slots = normalizeInboxSlots(headJSONArray(doc, '_inboxes'));
  if (slots.length) return slots;
  const legacy = doc.querySelector('head > _inbox')?.textContent?.trim();
  return legacy ? [legacy] : [];
}
// Set slot N to a point id (extending the list with empty slots if needed, capped at 10).
function setInboxSlot(slot, nodeId) {
  if (slot < 1 || slot > MAX_INBOXES) return;
  const list = (root.inboxes || []).slice();
  while (list.length < slot) list.push(null);
  list[slot - 1] = nodeId;
  root.inboxes = normalizeInboxSlots(list);
  markDirty();
}
function removeInboxSlot(slot) {
  if (!root.inboxes || slot < 1 || slot > root.inboxes.length) return;
  pushUndo(); // doc-level config rides the root snapshot, same as template forget (UXP-82)
  root.inboxes.splice(slot - 1, 1);
  root.inboxes = normalizeInboxSlots(root.inboxes);   // #1582: removing the last slot behind an empty one must not leave a trailing null
  markDirty();
}
// Reorder the inbox list so a chip's SLOT NUMBER (which capture key it answers to) changes: pull the id
// out of `from` and reinsert at `to` (1-based slots). Pure over the list so it's Node-testable; the
// caller pushUndo()s + markDirty()s. Trailing nulls are trimmed to keep the persisted list tight, the
// same invariant setInboxSlot maintains.
function reorderInboxList(list, from, to) {
  const arr = (list || []).slice();
  if (from < 1 || from > arr.length || to < 1 || to > arr.length || from === to) return arr;
  const [id] = arr.splice(from - 1, 1);
  arr.splice(to - 1, 0, id);
  while (arr.length && !arr[arr.length - 1]) arr.pop();
  return arr;
}
function moveInboxSlot(from, to) {
  if (!root.inboxes) return;
  const next = reorderInboxList(root.inboxes, from, to);
  if (next.length === root.inboxes.length && next.every((x, i) => x === root.inboxes[i])) return; // no-op
  pushUndo();
  root.inboxes = next;
  markDirty();
}
