
// Build a fresh roll record from raw user input; null if the formula is invalid.
function makeDiceRoll(input) {
  const vars = collectVars();
  const terms = parseDice(input, vars);
  if (!terms) return null;
  const { total, parts } = rollParsed(terms);
  return { key: diceKey(), expr: input.replace(/\s+/g,''), total, parts };
}

// Inline HTML for the formula breakdown — handles exploding, keep/drop, Fate, and
// old-format parts where rolls is a flat number array (backwards compat).
function diceBreakdownHTML(d) {
  return d.parts.map((p, i) => {
    const op = p.sign < 0 ? '−' : (i === 0 ? '' : '+');
    const ops = op ? `<span class="dice-op">${op}</span>` : '';
    if (p.kind === 'dice') {
      const sides = p.sides === 'F' ? 'F' : String(p.sides);
      // success-counting pool: label carries the comparison (6d6≤4) and each die
      // is tinted a hit (--acc) or dimmed a miss (reuse .dice-dropped).
      if (p.success) {
        const SYM = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', '=': '=' };
        // escHtml: p.count/sides/target come from the _dice sidecar JSON, which a hostile OPML /
        // shared-HTML can author freely (parseDice coerces to ints, but a loaded record bypasses it).
        // Match the escHtml already applied to the roll faces below so a `<img onerror>` count can't
        // inject live HTML into the pill on open.
        const label = escHtml(`${p.count}d${sides}${SYM[p.success.op] || p.success.op}${p.success.target}`);
        // hits is nested parallel to rolls: one chain per die, one bool per face.
        // Each face is its own pool die — including exploded faces — so mark them
        // individually and keep the → arrow between faces of an exploded chain.
        const hits = p.hits || p.rolls.map(c => (Array.isArray(c) ? c : [c]).map(() => false));
        const rollsHtml = p.rolls.map((raw, ci) => {
          const chain = Array.isArray(raw) ? raw : [raw];
          const inner = chain.map((v, fi) => {
            const cls = hits[ci]?.[fi] ? ' dice-hit' : ' dice-dropped';
            return (fi ? '<span class="dice-expl">→</span>' : '')
              + `<span class="dice-roll-v${cls}">${escHtml(String(v))}</span>`;
          }).join('');
          return inner;
        }).join('');
        return `${ops}<span class="dice-grp">${label}<span class="dice-rolls">${rollsHtml}</span></span>`;
      }
      // escHtml: same hostile-_dice XSS surface as the pool label above — escape the assembled
      // formula so a crafted count/sides/reroll/keep field can't inject HTML on open.
      let label = escHtml(`${p.count}d${sides}`);
      if (p.exploding) label += '!';
      if (p.reroll !== undefined) label += `r${escHtml(String(p.reroll))}`;
      if (p.keepMode && p.keepCount !== undefined) label += `${escHtml(String(p.keepMode))}${escHtml(String(p.keepCount))}`;
      const kept = p.kept || p.rolls.map(() => true);
      const rerolledFrom = p.rerolledFrom || p.rolls.map(() => null);
      const rollsHtml = p.rolls.map((raw, ri) => {
        // Normalise: old saves store flat numbers; new saves store chains (arrays)
        const chain = Array.isArray(raw) ? raw : [raw];
        const dropped = !kept[ri];
        const cls = dropped ? ' dice-dropped' : '';
        let inner;
        if (p.sides === 'F') {
          const v = chain[0];
          const sym = v < 0 ? '−' : (v > 0 ? '+' : '0');
          const fc = v < 0 ? 'fate-minus' : (v > 0 ? 'fate-plus' : 'fate-zero');
          inner = `<span class="fate-die ${fc}">${sym}</span>`;
        } else if (chain.length > 1) {
          inner = chain.map((v, ci) => (ci ? '<span class="dice-expl">→</span>' : '') + escHtml(String(v))).join('');
        } else {
          inner = escHtml(String(chain[0]));
        }
        // a rerolled die shows its struck original before the kept new value
        const orig = rerolledFrom[ri];
        const origHtml = orig != null ? `<span class="dice-reroll-orig">${escHtml(String(orig))}</span><span class="dice-expl">↻</span>` : '';
        // UXP-139: a natural max face gets a whisper cue (its own .dice-max, NOT .dice-hit which
        // means a pool success). Keyed on ANY face in the chain == p.sides (an exploding die's LAST
        // face is never the max by construction), and only for a kept, non-rerolled numeric die.
        // Decoration, not information; the value stays full-contrast.
        const isMax = typeof p.sides === 'number' && !dropped && orig == null && chain.some(v => v === p.sides);
        return `<span class="dice-roll-v${cls}${isMax ? ' dice-max' : ''}">${origHtml}${inner}</span>`;
      }).join('');
      return `${ops}<span class="dice-grp">${label}<span class="dice-rolls">${rollsHtml}</span></span>`;
    }
    return `${ops}<span class="dice-mod">${escHtml(String(p.value))}</span>`;
  }).join('');
}

// Displayed total for a dice record — success pools show "N succ", Fate shows a
// signed total. Shared by the pill renderer and the reroll announcement (UXP-15).
function diceTotalStr(d) {
  const isFate = d.parts?.some(p => p.kind === 'dice' && p.sides === 'F');
  const isSuccess = d.parts?.some(p => p.kind === 'dice' && p.success);
  return isSuccess ? `${d.total} succ`
    : (isFate && d.total > 0 ? '+' + d.total : String(d.total));
}

// What was rolled, said once: `2d6: 6, 3 = 9`. The pill shows only the total, so its tooltip, its
// accessible name and the edit dialog are where the faces live.
function diceRecipe(d) {
  const faces = (d.parts || []).filter(p => p.kind === 'dice').flatMap(p => (p.rolls || []).flat());
  return `${d.expr}${faces.length > 1 ? `: ${faces.join(', ')}` : ''} = ${diceTotalStr(d)}`;
}

function renderDicePill(key, d) {
  if (!d) return `<span class="dice-roll dice-bad" data-key="${escQ(key)}" aria-label="Dice roll (missing data)"><span class="dice-ico"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i></span> ?</span>`;
  const totalStr = diceTotalStr(d);
  return `<span class="dice-roll" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Click to re-roll" data-recipe="${escQ(diceRecipe(d))}"`
    + ` aria-label="Dice roll ${escQ(diceRecipe(d))}. Click to re-roll">`
    + `<span class="dice-ico"><i class="fa-solid fa-dice-d20"></i></span>`
    + `<span class="dice-formula">${diceBreakdownHTML(d)}</span>`
    + `<span class="dice-eq">=</span>`
    + `<span class="dice-total">${escHtml(totalStr)}</span>`
    + `<span class="dice-edit" role="button" tabindex="-1" aria-label="Edit dice" title="Edit dice"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}
