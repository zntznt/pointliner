
// ─── hierarchical / property items (A6) ──────────────────────────────────────
// `{base.field}` reads a *field* of a picked item: with `weapon: sword | axe` and
// `sword.damage: 1d8`, `{weapon.damage}` picks a weapon then reads its damage
// sub-rule. Detection mirrors modParts but is SYNTACTIC + disjoint from A1: exactly
// ONE suffix that is NOT a known modifier (a modifier suffix is A1's job, and
// modParts is checked first, so a field named `cap`/`s`/`ed`/… is shadowed by the
// modifier — documented: don't name fields after modifiers). v1 = a single field;
// `{w.damage.cap}` (field then modifier) is deferred (modParts→null, then this →
// null on the 3-segment body, so it shows the {…?} marker — acceptable).
function fieldParts(body) {
  const m = (body || '').trim().match(/^([a-z_]\w*)\.([a-z_]\w*)$/i);
  if (!m) return null;
  if (m[2].toLowerCase() in MODIFIERS) return null;   // a modifier suffix → A1's modParts, not a field
  return { base: m[1], field: m[2] };
}

// Field-then-modifier chain (#545): {w.damage.cap}, a
// base, ONE field, then ≥1 modifier suffixes. Disjoint by construction: modParts wins
// when EVERY suffix is a modifier (an all-modifier chain on a bare ref); fieldParts stays
// the plain 2-segment read; this form needs ≥3 segments whose SECOND is not a modifier
// (a field named after a modifier stays shadowed, the documented A6 rule) and whose tail
// is all modifiers. Multi-level field NESTING ({planet.country.town}) remains out (A6 v1
// scope): a non-modifier third segment is still null → the {…?} marker.
function fieldModParts(body) {
  const segs = (body || '').trim().split('.');
  if (segs.length < 3) return null;
  if (!segs.every(s => /^[a-z_]\w*$/i.test(s))) return null;
  if (segs[1].toLowerCase() in MODIFIERS) return null;
  const mods = segs.slice(2);
  if (!mods.every(m => m in MODIFIERS)) return null;
  return { base: segs[0], field: segs[1], mods };
}

// Detect a LONG dotted reference (≥3 identifier segments, e.g. a prefixed variable-base
// projection {monsters.orc.hp}, optionally with a trailing modifier chain). Syntactic only —
// like fieldModParts it does not check anything resolves. Checked AFTER fieldModParts, whose
// all-modifier-tail shape wins the overlap; here the tail may mix (the resolver splits the
// longest dotted name found in the vars map from any trailing modifiers). Returns the segment
// list or null.
function dottedVarParts(body) {
  const segs = (body || '').trim().split('.');
  if (segs.length < 3) return null;
  if (!segs.every(s => /^[a-z_]\w*$/i.test(s))) return null;
  return { segs };
}

// Resolve a long dotted reference against the vars map: the LONGEST dotted prefix (≥2
// segments) present in `vars` is the name; every remaining segment must be a modifier
// (applied left-to-right). Returns the string, or null when nothing resolves (the caller
// falls through, so an unrelated {a.b.c} body stays literal text — the escape hatch).
function resolveDottedVar(segs, vars) {
  if (!vars) return null;
  for (let cut = segs.length; cut >= 2; cut--) {
    const name = segs.slice(0, cut).join('.').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(vars, name)) continue;
    const mods = segs.slice(cut).map(m => m.toLowerCase());
    if (!mods.every(m => m in MODIFIERS)) return null;   // a non-modifier tail after a real name → not a ref
    return applyMods(formatVarValue(vars[name]), mods);
  }
  return null;
}

// Resolve a base.field read to its expanded string, or null when undefined (A6). The
// three resolutions, shared by the plain field branch and the modifier chain (#545):
// 1. a directly-named sub-rule ({sword.damage} → rule `sword.damage`);
// 2. resolve the base to an item KEY, then read THAT item's field: {weapon.damage} picks
//    weapon ("sword") → reads `sword.damage`; {w.damage} where pick-var w="sword" reads
//    the SAME item's field — the locked cross-reference-consistency path (a pick
//    variable, NOT a per-expansion bind / the reverted ctx.binds model);
// 3. neither → null (callers show the visible {…?} marker, P4).
function resolveField(base, field, ctx) {
  if (ctx.rules[`${base}.${field}`]) return expandRule(`${base}.${field}`, ctx);
  // Dotted VARIABLE (a variable-base projection: orc.hp): checked after the exact dotted
  // RULE (rules keep winning over vars, matching bare-ident precedence) and before the A6
  // pick-var indirection below. One hook covers both fieldParts and fieldModParts callers.
  if (ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, `${base}.${field}`)) return formatVarValue(ctx.vars[`${base}.${field}`]);
  let v;
  if (ctx.rules[base]) v = expandRule(base, ctx);
  else if (ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, base)) v = formatVarValue(ctx.vars[base]);
  if (v != null) {
    const key = `${String(v).trim().toLowerCase()}.${field}`;
    if (ctx.rules[key]) return expandRule(key, ctx);
  }
  return null;
}
