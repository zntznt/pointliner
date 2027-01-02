// ── depth nudges (#519): point-of-relevance discovery ────────────────────────
// The pure PREDICATE half — decides IF a nudge is warranted, given plain data. The
// firing side (verbosity gate, once-only persistence, flashHint) lives in fireNudge.
// Kept pure so the "is this actually applicable?" logic is testable without the DOM,
// and so a nudge never fires on a case where the feature it suggests would be useless.

// A numeric property is worth a sum() nudge only when it can actually roll up — i.e.
// another point under the SAME parent carries the same key with a number. A lone
// numeric prop has nothing to total, so we stay silent. Returns the key to suggest,
// or null. Pure: takes the edited node, its siblings, and the key just added.
// #1498: does this point already roll up `key`? Checks the authored text AND the folded math
// records, because the same pill reads `{= sum(cost)}` before promotion and `[[math:key]]` after,
// and the nudge fires from a path where either is possible. Any reducer counts, not just sum: the
// tip is FALSE on a point already showing sum(k), and merely wasted on one showing avg(k) — and it
// fires once ever per profile, so spending it on someone who is already doing the thing is the
// whole cost. Pure.
function hasRollupFor(node, key) {
  const k = String(key || '').trim().toLowerCase();
  if (!k || !node) return false;
  const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('\\b(?:sum|avg|min|max|count)\\s*\\(\\s*' + esc + '\\s*[,)]', 'i');
  if (re.test(String(node.text || ''))) return true;
  return (node.math || []).some(m => re.test(String(m.expr || '')));
}

function nudgeSumKey(node, siblings, key, parent) {
  const k = String(key || '').trim().toLowerCase();
  if (!k || DATE_KEYS.has(k) || k === CHECK_KEY || k === REPEAT_KEY || k === ALIAS_KEY) return null;   // reserved keys aren't user rollups
  const num = (n) => { const p = (n?.props || []).find(x => (x.key || '').trim().toLowerCase() === k); if (!p) return null; return readNumber(p.val); };   // #1666: a duration column earns the tip too
  if (num(node) == null) return null;                                  // the edited point's value isn't numeric
  // is there ANOTHER point with the same numeric key nearby (a sibling, or a child of the node)?
  const others = (siblings || []).filter(s => s !== node);
  // #1498: and don't teach it to someone already doing it. The tip names the point it wants the
  // rollup ON -- the PARENT when siblings share the key, the NODE when its own children carry it --
  // so that is the point to check.
  if (others.some(s => num(s) != null)) return hasRollupFor(parent, k) ? null : k;   // siblings share it → parent can sum(k)
  if ((node.children || []).some(c => num(c) != null)) return hasRollupFor(node, k) ? null : k;  // children carry it → node can sum(k)
  return null;
}

// A tag is worth a {roll: #tag} nudge once its roster is big enough to be a real
// random-draw pool (the solo-RPG moat, #517). Returns the tag name to suggest, or
// null. Pure: takes the collectTags() [{name,count}] list + a threshold.
function nudgeRollTag(tagList, threshold = 3) {
  const top = (tagList || []).find(t => t.count >= threshold);
  return top ? top.name : null;
}

import { reduceResolvedAgg, reduceResolvedColumn } from '../../core/aggregation-reduction.mjs';

// Query counts measure matches, not numeric values, so callers count them separately.
function reduceAgg(fn, vals) {
  return reduceResolvedAgg(fn, vals, snappedSum);
}
function aggregateChildren(node, fn, prop, depth = 1, evidence = null) {
  // `depth` selects how deep the rollup reaches (UXP-159): 1 = direct children (the default),
  // 2 = plus grandchildren, Infinity = the whole subtree. The nodes are gathered by the
  // shared collectScoped so every rollup shares one "how deep" definition.
  const vals = [];
  for (const c of collectScoped(node || {}, depth)) {
    const v = childPropNumber(c, prop, evidence);
    if (v !== null) vals.push(v);
  }
  if (evidence) evidence.numeric = vals.length;
  return reduceAgg(fn, vals);
}
const _aggColReCache = new Map();   // 'base.col' -> compiled matcher; bounded by distinct totals in the doc
function aggregateVarBaseColumn(fn, base, col, vars) {
  // base/col are \w-only idents, regex-safe; a column-total pill re-runs this every
  // render pass, so the compiled matcher is cached per base.col instead of rebuilt.
  const reKey = base + '.' + col;
  let re = _aggColReCache.get(reKey);
  if (!re) { re = new RegExp('^' + base + '\\.[a-z0-9_]+\\.' + col + '$'); _aggColReCache.set(reKey, re); }
  return reduceResolvedColumn(fn, vars, re, snappedSum);
}
