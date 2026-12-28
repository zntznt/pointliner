
// Document-wide rule map: walk the whole tree and merge into one namespace
// (later declarations win) every grammar pill's named rules — a named roll
// table IS a one-rule grammar since the June 2026 collapse (migrateRolltables).
// This is what lets `{ruleName}` resolve from any grammar or shorthand anywhere.
// Cached per markDirty() generation, like collectVars(). Cycles are caught lazily
// at expansion time, so no eager resolution is needed here.
let _rulesCacheVer = -1, _rulesCached = {}; // doc-cache: collectRules (see DOC_CACHES)
regDocCache('collectRules', { read: () => collectRules() });
// ─── declarative data packs (plugins) ─────────────────────────────────────────
// A pack is PURE DATA merged into the generative namespace — never code (the locked
// plugins gate, guidance/plugins-direction.md §0–1). v1 carries grammar rules
// (parseRules text) and formula variables ({name, expr} → evalMath); both flow ONLY
// through the existing restricted engines, no eval/Function anywhere. Packs live
// doc-level on root.plugins, round-trip as the <_plugins> OPML head element, and
// merge at COLLECT time (collectRules/collectVars, cached on _varsVer) so a load
// reflects them immediately. Document-authored rules/vars OVERRIDE pack ones on a
// name collision (packs merge first; the existing last-wins rule does the rest).

// Shape guard: a pack is applied only if it's a plain object carrying a string id.
// Malformed rules/vars inside a valid pack are neutralized defensively at the use
// site (parseRules → null, evalMath → null, a non-array `vars` is skipped) — never
// thrown on. Also the headJSONArray validator at load.
function validPluginPack(p) {
  return !!p && typeof p === 'object' && !Array.isArray(p) && typeof p.id === 'string';
}
// A pack is ACTIVE unless it carries `enabled: false` (#487 manager toggle). Absent =
// active, so every existing / imported pack stays on by default (back-compatible — a pack
// authored without the field never silently vanishes). The collect-time merges skip an
// inactive pack, so disabling one drops its rules/vars on the next _varsVer bump.
function pluginPackActive(p) {
  return validPluginPack(p) && p.enabled !== false;
}

// Merge every valid pack's grammar rules into `target` (a null-proto rule map), in
// pack order (a later pack wins on a name collision). Mirrors collectRules' tree
// gather: parseRules each pack's text, skip on null, Object.assign the rules.
// Returns `target`. Pure; no DOM.
function mergePackRules(target, plugins) {
  for (const p of (plugins || [])) {
    if (!pluginPackActive(p) || typeof p.rules !== 'string') continue;  // #487: skip a disabled pack
    // #582: the TOLERANT parser: a `#` section header or one fat-fingered colon does not
    // zero the whole pack; the good rules merge, the bad lines are dropped
    // (the count is surfaced in the pack manager's preview, not here on the hot collect path).
    Object.assign(target, parseRulesLoose(p.rules).rules);
  }
  return target;
}

// Flatten every valid pack's variables to a resolvable [{name, ...}] list, in pack order.
// Two kinds (#585): a FORMULA var {name, expr:string} (evalMath), and a RANDOM PICK var
// {name, kind:'pick', expr:source, rolled:string} — a grammar value rolled ONCE at author/
// import time and frozen in the pack (never re-rolled on a collect pass, the pick-var
// contract), the same record collectVars already resolves for a document pick var. A pick
// missing its frozen `rolled` is dropped (not silently turned into a broken formula); a
// malformed entry is dropped defensively. Pure; no DOM.
function packVarDefs(plugins) {
  const out = [];
  for (const p of (plugins || [])) {
    if (!pluginPackActive(p) || !Array.isArray(p.vars)) continue;  // #487: skip a disabled pack
    for (const v of p.vars) {
      if (!v || typeof v.name !== 'string') continue;
      if (v.kind === 'pick') {                                     // a random pick: needs its frozen roll
        if (typeof v.rolled === 'string') out.push({ name: v.name, kind: 'pick', expr: typeof v.expr === 'string' ? v.expr : '', rolled: v.rolled });
      } else if (typeof v.expr === 'string') {                     // a formula (the v1 default)
        out.push({ name: v.name, expr: v.expr });
      }
    }
  }
  return out;
}

// #583: a pack may also carry reusable subtree TEMPLATES — the natural vehicle for pre-made
// content (a character sheet, an oracle laid out as points, a system's starting structure).
// Same { name, node } shape as root.templates; the `node` is inert data (a subtree of points),
// stamped by deep-clone with fresh ids like any template, so it stays inside the declarative-
// data gate (no execution). Each carries `_pack:true` so the picker can label it and hide the
// Forget button (a pack template isn't the user's to delete from there). Pure; no DOM.
function packTemplateDefs(plugins) {
  const out = [];
  for (const p of (plugins || [])) {
    if (!pluginPackActive(p) || !Array.isArray(p.templates)) continue;   // skip disabled / template-less packs
    for (const t of p.templates) {
      if (t && typeof t.name === 'string' && t.node && typeof t.node === 'object') out.push({ name: t.name, node: t.node, _pack: true });
    }
  }
  return out;
}

// ─── data-pack manager model (#487) — pure list ops over root.plugins ──────────
// A pack is { id, name?, rules?, vars?, enabled? }. `id` is the stable key; `name` is the
// display label (falls back to id). These are pure array transforms — the DOM manager calls
// them then markDirty()s so the _varsVer-cached collectRules/collectVars pick up the change.

// A short display label for a pack (a non-blank name, else id, else "(unnamed)").
function packLabel(p) {
  if (!p) return '(unnamed)';
  const nm = (p.name || '').trim();
  return nm || (p.id || '').trim() || '(unnamed)';
}

// A fresh empty pack with a unique id. `gen` injectable for tests.
function newPluginPack(name, gen = uid) {
  const nm = (name || '').trim();
  return { id: gen(), name: nm || 'pack', rules: '', vars: [], enabled: true };
}

// Return a NEW plugins array with pack `id` replaced by `patch` (shallow-merged), others
// untouched. No-op (returns the same-shaped copy) if the id is absent. Pure.
function updatePluginPack(plugins, id, patch) {
  return (plugins || []).map(p => (p && p.id === id) ? { ...p, ...patch } : p);
}
// Remove pack `id`. Pure — returns a new array.
function removePluginPack(plugins, id) {
  return (plugins || []).filter(p => !(p && p.id === id));
}
// Flip a pack's enabled state (absent → was active → becomes false). Pure.
function togglePluginPack(plugins, id) {
  return (plugins || []).map(p => (p && p.id === id) ? { ...p, enabled: p.enabled === false } : p);
}
// #518: append (or replace-by-name) a captured subtree template on pack `id`. The node is stored
// as-is (already deep-cloned by the caller with fresh ids), badged nothing here — packTemplateDefs
// stamps _pack at read time. Name collision UPDATES that template (mirrors upsertTemplate + the
// Save-as-template "saving over a name updates" contract). No-op if the id is absent. Pure.
function upsertPackTemplate(plugins, id, name, node) {
  const nm = (name || '').trim();
  if (!nm) return plugins || [];
  return (plugins || []).map(p => {
    if (!p || p.id !== id) return p;
    const templates = (p.templates || []).filter(t => (t.name || '').trim() !== nm);
    return { ...p, templates: [...templates, { name: nm, node }] };
  });
}
// #518: remove a template by name from pack `id`. Pure — returns a new array.
function removePackTemplate(plugins, id, name) {
  const nm = (name || '').trim();
  return (plugins || []).map(p => {
    if (!p || p.id !== id) return p;
    return { ...p, templates: (p.templates || []).filter(t => (t.name || '').trim() !== nm) };
  });
}

// Parse an imported packs payload (a JSON string or a parsed value) to a clean array of
// VALID packs, dropping anything malformed (validPluginPack guard — never throws, never
// executes). Accepts either a bare array of packs or a { plugins: [...] } wrapper (the
// export shape). Returns [] on any parse failure. Pure — the import trust boundary.
function parsePackImport(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { return []; }
  }
  const arr = Array.isArray(data) ? data : (data && Array.isArray(data.plugins) ? data.plugins : null);
  if (!arr) return [];
  return arr.filter(validPluginPack);
}

function collectRules(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache) rootNode = root;
  if (useCache && _rulesCacheVer === _varsVer) return _rulesCached;
  const merged = Object.create(null);  // null-proto: see parseRules
  mergePackRules(merged, rootNode?.plugins);  // pack rules first — document rules below override on a name collision
  function gather(node) {
    if (node.grammar?.length) {
      for (const g of node.grammar) {
        if (g.anon) continue;  // anonymous shorthand pill — its synthetic `origin` is not document-wide (UXP-33)
        if (!node.text.includes(`[[grammar:${g.key}]]`)) continue;
        const parsed = parseRules(g.def);
        if (parsed) Object.assign(merged, parsed.rules);
      }
    }
    if (node.markov?.length) {
      for (const mk of node.markov) {
        if (!mk.name || !node.text.includes(`[[markov:${mk.key}]]`)) continue;
        const parsed = parseMarkov(mk.def);
        if (parsed) merged[mk.name.toLowerCase()] = { kind: 'markov', parsed, start: mk.start, steps: mk.steps };
      }
    }
    for (const c of node.children) gather(c);
  }
  if (rootNode?.children) for (const c of rootNode.children) gather(c);
  if (useCache) { _rulesCacheVer = _varsVer; _rulesCached = merged; }
  return merged;
}
