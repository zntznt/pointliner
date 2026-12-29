// A compact relative time for the save chip ("just now", "3 min ago", "2 hr ago"). Pure. (#1268)
function relTimeShort(savedAt, now) {
  const t = Number(savedAt) || 0;
  if (!t) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + ' hr ago';
  const d = Math.round(h / 24);
  return d === 1 ? 'a day ago' : d + ' days ago';
}
// Map the save state to the honest chip label (#1268). Pure + testable. The order encodes the truth:
// nothing to show before the doc is the user's; a genuine no-durable-store tier NEVER reads "Saved";
// a bound file with unwritten edits keeps the existing "Unsaved changes" meaning; otherwise the doc is
// safe and the chip reassures with where and when it last saved.
function saveStatusLabel(st) {
  if (st.hidden) return { kind: 'hidden', text: '' };
  if (st.noStore) return { kind: 'memory', text: 'Not saved to a file' };
  if (st.unsavedToDisk) return { kind: 'unsaved', text: 'Unsaved changes' };
  if (st.pending) return { kind: 'saving', text: 'Saving…' };
  if (st.folder) return { kind: 'saved', text: 'Saved to folder' };
  const rel = relTimeShort(st.savedAt, st.now);
  return { kind: 'saved', text: rel ? 'Saved ' + rel : 'Saved' };
}
export { relTimeShort, saveStatusLabel };
