// #1923 dry run. No I/O or file bindings. Read all three legacy sources before
// choosing any boot winner. null means absent, undefined means not read.
// Keep raw bytes for comparison, not for installation as a trusted live copy.
import { decodeBootCopy, recoveryTreeIssue } from '../src/core/recovery.mjs';

export function inventoryLegacyRecovery({ local, opfs, previous }, maxDepth) {
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1) throw new TypeError('Missing recovery depth limit');
  const candidates = new Map(), issues = [];
  const validId = id => typeof id === 'string' && id.trim().length > 0;
  const issue = (source, reason) => issues.push({ ...source, reason });
  function inspect(raw, source) {
    const data = typeof raw === 'string' && decodeBootCopy(raw);
    if (!data) return issue(source, 'corrupt');
    const problem = recoveryTreeIssue(data.root, maxDepth);
    if (problem) return issue(source, problem);
    const storedId = data.root.docId;
    if (source.slot !== undefined && storedId !== source.slot) return issue(source, 'slot mismatch');
    // A rekeyed snapshot could be a foreign live copy OR a document replaced
    // by Open. Neither is proof of ownership, even when its id matches.
    const displaced = 'replacedDocId' in data;
    const docId = displaced ? data.replacedDocId : storedId;
    if (!validId(docId) || !validId(storedId)) return issue(source, 'unknown identity');
    if (!candidates.has(raw)) candidates.set(raw, { raw, docId, displaced, sources: [] });
    candidates.get(raw).sources.push(source);
  }
  for (const [store, raw] of Object.entries({ local, opfs, previous })) {
    if (raw === null) continue;
    if (raw === undefined) { issue({ store }, 'unavailable'); continue; }
    if (store !== 'previous') { inspect(raw, { store }); continue; }
    let map;
    try { map = JSON.parse(raw); } catch { /* reported below */ }
    if (!map || typeof map !== 'object' || Array.isArray(map)) issue({ store }, 'corrupt');
    else if (typeof map.root?.text === 'string' && Array.isArray(map.root.children)
      && typeof map.root.prev !== 'string') inspect(raw, { store });
    else for (const [slot, entry] of Object.entries(map)) inspect(entry?.prev, { store, slot });
  }
  return { candidates: [...candidates.values()], issues };
}
