
// ─── doc-cache registry ──────────────────────────────────────────────────────
// Registrations run at top level. Pair each with a doc-cache marker at its site.
// A read probe returns the same object within a generation; reset clears retained tree references.
let _varsVer = 0;
const DOC_CACHES = [];
function regDocCache(name, entry) { DOC_CACHES.push({ name, ...entry }); return entry; }
function docCaches() { return DOC_CACHES; }   // test hook: a function declaration, so load-cores can harvest the registry

// Explicit roots bypass the cache. Collectors forwarding an optional root to another
// cached collector register separately: passing the live root would bypass its cache.
function makeDocCache(name, compute) {
  const slot = { ver: -1, val: null };
  const fn = (rootNode) => {
    if (rootNode !== undefined) return compute(rootNode);
    if (slot.ver !== _varsVer) { slot.val = compute(root); slot.ver = _varsVer; }
    return slot.val;
  };
  regDocCache(name, { read: () => fn() });
  return fn;
}

const documentEdits = (() => {
  let dirty = false, generation = 0;
  return Object.freeze({
    get dirty() { return dirty; },
    get generation() { return generation; },
    // Even while dirty, each edit invalidates in-flight saves and cached calculations.
    edit() {
      dirty = true; generation++;
      _varsVer++;
    },
    saved() { dirty = false; },
    // The file lacks edits already counted.
    missingFromFile() { dirty = true; },
  });
})();

// Reset after a tree swap or day rollover without advancing the edit generation.
function resetDocCaches() { _varsVer++; for (const e of DOC_CACHES) if (e.reset) e.reset(); }
