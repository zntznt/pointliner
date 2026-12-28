
// Parse the edit view's vars textarea ("name = expr" per line) → { vars:[{name,expr}], bad:[lines] }.
// A blank line is skipped; a line without a top-level `=` (or an empty name/expr) is 'bad' (surfaced,
// not silently dropped — P4). Pure; no DOM. The expr is NOT evaluated here (a formula may reference
// a var not yet defined), matching packVarDefs' formula-only, resolve-at-collect contract.
// Parse the pack-editor's var lines. Two forms, distinguished by their separator so an author
// never has to learn a mode flag (#585):
//   name = expression   → a FORMULA var (evalMath, live)
//   name: grammar        → a random PICK var (rolled once, frozen), same as a document {name := …}
// PURE + roll-free: it only CLASSIFIES (a pick carries { kind:'pick', source } with the grammar
// text); the actual roll is deferred to commit (rollPackPickVars) so the live preview never
// re-rolls on every keystroke. `=` wins if it comes before the first `:` (so `tax = a:b` stays a
// formula), matching how the value's own separator is read left-to-right.
function parsePackVarLines(text) {
  const vars = [], bad = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf('='), col = line.indexOf(':');
    const isPick = col > 0 && (eq < 0 || col < eq);
    const sep = isPick ? col : eq;
    if (sep < 1) { bad.push(line); continue; }
    const name = line.slice(0, sep).trim(), rhs = line.slice(sep + 1).trim();
    if (!name || !rhs || !/^[A-Za-z_]\w*$/.test(name)) { bad.push(line); continue; }
    if (isPick) vars.push({ name, kind: 'pick', source: rhs });
    else vars.push({ name, expr: rhs });
  }
  return { vars, bad };
}

// UXP-244: a pack's stored var records rendered back to their authoring text — the inverse of
// parsePackVarLines, lifted out of buildPackEditView so the draft cores below can ask "does the
// form differ from the pack?" without a dialog. Pure.
function packVarsText(vars) {
  return (vars || []).map(v => v.kind === 'pick' ? `${v.name}: ${v.expr}` : `${v.name} = ${v.expr}`).join('\n');
}

// UXP-244: is there anything in the editor worth keeping when the user dismisses it? Pure.
//
// ONE rule: keep the fields when they differ from the pack as stored, else keep nothing. That
// single comparison does both jobs. It preserves BUG-1's guarantee — a New pack opened and
// abandoned without typing reads identical to the fresh `newPluginPack` record, so it returns null
// and no junk is stored — and it keeps a deliberate CLEARING of a saved pack's rules, which a
// "keep it only if non-empty" test would have thrown away as if it were an untouched form.
//
// Trimmed on both sides so trailing whitespace alone is not a change worth remembering.
function packDraftFrom(fields, saved) {
  const f = {
    name: String(fields?.name ?? '').trim(),
    rules: String(fields?.rules ?? '').trim(),
    vars: String(fields?.vars ?? '').trim(),
  };
  const s = {
    name: String(saved?.name ?? '').trim(),
    rules: String(saved?.rules ?? '').trim(),
    vars: packVarsText(saved?.vars).trim(),
  };
  if (f.name === s.name && f.rules === s.rules && f.vars === s.vars) return null;
  return f;
}

// UXP-244: what the edit view SHOWS — a kept draft when there is one, else the saved pack. Pure, so
// the restore rule is pinned without opening a dialog. The pack is never mutated by a draft; the
// draft only survives in memory until Save commits it or a fresh form matches the pack again.
function packFieldsFor(pack, draft) {
  if (draft) return { name: String(draft.name ?? ''), rules: String(draft.rules ?? ''), vars: String(draft.vars ?? '') };
  return { name: String(pack?.name ?? ''), rules: String(pack?.rules ?? ''), vars: packVarsText(pack?.vars) };
}

// Freeze every classified pick var to a rolled value at COMMIT time (#585). Given the parse
// output, roll each { kind:'pick', source } through rollPickSource once and produce the stored
// pack record { name, kind:'pick', expr:source, rolled }; a formula var passes through. A source
// that won't roll (rollPickSource → null) is dropped from the saved pack (surfaced by the
// preview before save). Rolls happen against the doc's rules/vars, so a pack pick can call
// another pack rule. Not pure (it rolls); the classification (parsePackVarLines) is the pure half.
function rollPackPickVars(parsedVars) {
  const out = [];
  for (const v of (parsedVars || [])) {
    if (v.kind === 'pick') {
      const rolled = rollPickSource(v.source);
      if (rolled != null) out.push({ name: v.name, kind: 'pick', expr: v.source, rolled: String(rolled) });
    } else if (typeof v.expr === 'string') {
      out.push({ name: v.name, expr: v.expr });
    }
  }
  return out;
}

// Export root.plugins as a downloaded JSON file (the { plugins:[…] } wrapper parsePackImport reads).
function exportDataPacks() {
  const packs = root.plugins || [];
  if (!packs.length) { flashHint('No packs to export'); return; }
  const blob = new Blob([JSON.stringify({ plugins: packs }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'pointliner-data-packs.json';
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  flashHint(`Exported ${packs.length} pack${packs.length === 1 ? '' : 's'}`);
}

// Import data packs from a chosen JSON file. parsePackImport is the trust boundary (valid packs
// only, never executes). Imported packs APPEND (existing packs are kept); a fresh id is minted for
// any whose id already exists, so an import never silently overwrites.
function importDataPacks() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.addEventListener('change', () => {
    const file = inp.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => flashError(`Could not read data-pack file "${file.name}". Try choosing it again.`);
    reader.onload = () => {
      const incoming = parsePackImport(String(reader.result || ''));
      if (!incoming.length) { flashHint('No valid packs found in that file'); return; }
      // BUG-2: dedupe against a RUNNING set (existing ids + ids seen earlier in this import),
      // so two packs sharing an id inside the file don't both land with the same key.
      const seen = new Set((root.plugins || []).map(p => p.id));
      const added = incoming.map(p => {
        let id = p.id;
        if (seen.has(id)) id = uid();
        seen.add(id);
        return id === p.id ? p : { ...p, id };
      });
      pushUndo();
      root.plugins = [...(root.plugins || []), ...added];
      markDirty(); render();
      flashHint(`Imported ${added.length} pack${added.length === 1 ? '' : 's'}`);
      openDataPackManager();
    };
    reader.readAsText(file);
  });
  inp.click();
}
