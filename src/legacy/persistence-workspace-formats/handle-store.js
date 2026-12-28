
// ── IndexedDB handle store ────────────────────────────────────────────────────
// A FileSystemDirectoryHandle is structured-cloneable but NOT JSON-serializable, so it
// can't ride localStorage like the autosave snapshot — it must live in IndexedDB. A
// minimal promise wrapper over a single 'kv' object store; the workspace handle is the
// only key for now. (Browser-only; exercised by the §6 IndexedDB round-trip, not Node.)
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('pointliner', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(k) {
  const db = await idbOpen();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readonly').objectStore('kv').get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
}
async function idbSet(k, v) {
  const db = await idbOpen();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite').objectStore('kv').put(v, k); t.onsuccess = () => res(); t.onerror = () => rej(t.error); });
}
async function idbDel(k) {
  const db = await idbOpen();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite').objectStore('kv').delete(k); t.onsuccess = () => res(); t.onerror = () => rej(t.error); });
}
