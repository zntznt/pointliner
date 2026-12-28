

// ═══════════════════ DOMAIN: Generation engines & indexes ═══════════════════
// ─── roll tables (legacy → grammar migration) ────────────────────────────────
// Roll tables collapsed into the grammar engine (June 2026): a named table IS a
// one-rule grammar (`loot: sword | shield 2`).
// The separate [[rolltable:KEY]] artifact, sidecar, and dialog
// are retired; legacy records migrate on load (migrateRolltables, called from
// migrateNodePrefixes) into grammar records with the frozen result preserved —
// a migration never re-rolls. parseRolltable survives ONLY to read the legacy
// definition format (one entry per line, optional trailing integer weight).

function parseRolltable(def) {
  const lines = (def || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const entries = [];
  for (const line of lines) {
    const wm = line.match(/^(.*?)\s+(\d+)\s*$/);
    const text = wm ? wm[1].trim() : line.trim();
    const weight = wm ? parseInt(wm[2], 10) : 1;
    if (!text || weight < 1) return null;
    entries.push({ text, weight });
  }
  return entries.length ? entries : null;
}

// Convert a legacy roll-table definition to a single grammar rule line:
// "sword\nshield 2" + name "loot" → "loot: sword | shield 2". Returns null if
// the def doesn't parse OR the produced line doesn't round-trip through
// parseRules to the same alternatives (an entry containing a top-level `|` or
// unbalanced braces would silently change meaning — refuse instead). Pure.
function rolltableDefToRules(def, name) {
  const entries = parseRolltable(def);
  if (!entries) return null;
  const ruleName = ((name || '').trim() || 'origin').toLowerCase();
  if (!/^[a-z_][\w]*$/.test(ruleName)) return null;
  const rhs = entries.map(e => e.weight === 1 ? e.text : `${e.text} ${e.weight}`).join(' | ');
  const line = `${ruleName}: ${rhs}`;
  const parsed = parseRules(line);
  const alts = parsed?.rules[ruleName];
  if (!alts || alts.length !== entries.length
      || !alts.every((a, i) => a.template === entries[i].text && a.weight === entries[i].weight)) return null;
  return line;
}

// Per-node legacy migration (called from migrateNodePrefixes, which recurses):
// every rolltable record becomes a grammar record (same key — the token charset
// is shared — frozen result preserved; unnamed tables get the synthetic `origin`
// rule + anon flag, the UXP-33 rule, so they never register doc-wide). Every
// [[rolltable:KEY]] token is rewritten to [[grammar:KEY]]; a record that can't
// convert is dropped, so its token renders the standard dead-record `?` pill.
// Safe to re-run (no-op without legacy data). Pure over the node.
function migrateRolltables(n) {
  if (n.rolltable?.length) {
    for (const rt of n.rolltable) {
      const nm = (rt.name || '').trim();
      const rules = rolltableDefToRules(rt.def, nm);
      if (rules) {
        const origin = (nm || 'origin').toLowerCase();
        const rec = { key: rt.key, def: rules, origin, result: rt.result ?? '' };
        if (!nm) rec.anon = true;
        (n.grammar ||= []).push(rec);
      }
    }
    n.text = n.text.replace(/\[\[rolltable:([a-z0-9]+)\]\]/gi, '[[grammar:$1]]');
  }
  delete n.rolltable;
}
