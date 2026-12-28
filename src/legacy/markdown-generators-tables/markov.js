
// ─── markov chains ───────────────────────────────────────────────────────────
// A node carries a `markov` array of {key, def, start, steps, path}; the text
// holds [[markov:KEY]] tokens, resolved against markovRenderList during render.
// Definition format, one transition rule per line:
//   State -> Target weight, Target weight, ...
// Arrow may be "->" or "→"; weight is an optional trailing number (default 1);
// weights are auto-normalised so they need not sum to 1. Multi-word state names
// are fine (the weight, if any, is the last number on each target).

function parseMarkov(def) {
  const lines = (def || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const trans = Object.create(null);  // state -> [{to, w}]  (null-proto: a state named "constructor"/"__proto__" must not hit Object.prototype)
  const order = [];          // first-seen declaration order
  const seen = new Set();
  const note = s => { if (!seen.has(s)) { seen.add(s); order.push(s); } };
  for (const line of lines) {
    const sides = line.split(/\s*(?:->|→)\s*/);
    if (sides.length !== 2) return null;
    const from = sides[0].trim();
    if (!from) return null;
    note(from);
    const targets = [];
    for (const part of sides[1].split(',')) {
      const p = part.trim();
      if (!p) continue;
      const wm = p.match(/^(.*?)\s+([0-9]*\.?[0-9]+)$/);
      const to = wm ? wm[1].trim() : p;
      const w  = wm ? parseFloat(wm[2]) : 1;
      if (!to || !(w >= 0)) return null;
      note(to);
      targets.push({ to, w });
    }
    // An empty RHS (`b ->`) DECLARES a terminal: `from` is a known state with no
    // outgoing transitions (walkMarkov already stops at one). We registered it via
    // note(from) above; we simply add no edges — the whole chain stays valid rather
    // than collapsing to null, so `a -> b\nb ->` is a 2-state chain ending at b.
    if (targets.length) (trans[from] ||= []).push(...targets);
  }
  return { trans, order };
}

function weightedPick(targets) {
  const total = targets.reduce((a, t) => a + t.w, 0);
  if (total <= 0) return null;
  let r = srand() * total;
  for (const t of targets) { r -= t.w; if (r < 0) return t.to; }
  return targets[targets.length - 1].to;
}

// Walk `steps` transitions from `start`; stops early at a state with no outgoing
// transitions (terminal/absorbing). Returns the visited state path.
function walkMarkov(parsed, start, steps) {
  // Clamp steps HERE, the single consumer, not only at the dialog (makeMarkovRoll) — a loaded
  // _markov record carries an unclamped `steps`, and expandRule / rerollMarkov call walkMarkov with
  // it raw, so a crafted steps:1e9 would loop a billion times → OOM on open. Same 500 bound as the
  // dialog.
  const n = Math.max(0, Math.min(500, (steps | 0) || 0));
  const path = [start];
  let cur = start;
  for (let i = 0; i < n; i++) {
    const targets = parsed.trans[cur];
    if (!targets || !targets.length) break;
    const next = weightedPick(targets);
    if (next == null) break;
    path.push(next);
    cur = next;
  }
  return path;
}

function markovKey() { return 'm' + Math.random().toString(36).slice(2, 9); }

// markovParts(body) — sniff a typed inline markov chain: {markov: a→b, b→c, c→a 2}.
// A reserved `markov` keyword before a top-level `:`, then comma-separated transitions
// in the SAME `State -> Target weight` grammar parseMarkov already reads — one per
// comma instead of one per line. Returns { def } (the newline-joined def parseMarkov
// wants) or null when it isn't a markov body. Pure, Node-testable. Detection is the
// keyword (like seqParts' modes), so it never collides with a conditional (needs a
// comparison), a sequence (a SEQ_MODE keyword), or a plain `{name: rhs}` rule line.
function markovParts(body) {
  body = (body || '').trim();
  const segs = splitTopLevel(body, ':');
  if (segs.length < 2) return null;
  if (segs[0].trim().toLowerCase() !== 'markov') return null;
  const rest = body.slice(segs[0].length + 1).trim();
  if (!rest) return null;
  // Each comma-separated transition becomes its own line for parseMarkov. A transition
  // may itself list weighted targets with commas (a→b, c), but at the top level the
  // arrow disambiguates: split on commas, then re-join a fragment that has no arrow
  // onto the previous transition's target list.
  const frags = rest.split(',').map(s => s.trim()).filter(Boolean);
  const lines = [];
  for (const f of frags) {
    if (/(?:->|→)/.test(f)) lines.push(f);          // a new "from -> to" transition
    else if (lines.length) lines[lines.length - 1] += ', ' + f; // extra target for the prior from
    else return null;                                // a target with no preceding from
  }
  const def = lines.join('\n');
  return parseMarkov(def) ? { def } : null;          // validate via the real parser
}

// Build an ANONYMOUS, TYPED markov record from a {markov: …} body. Anonymous (no name)
// + typed:true so it UNFOLDS back to {markov: …} text in edit mode (like a typed var or
// an anonymous grammar); a NAMED markov stays a dialog feature and an atomic pill, since
// the name is doc-wide config the unfolded text can't carry. Reuses makeMarkovRoll so the
// record shape (key, def, start, steps, path) is identical to the dialog's.
function makeTypedMarkovRoll(def) {
  const roll = makeMarkovRoll(def, '', '', '');     // default start (first state), default steps
  if (!roll) return null;
  roll.typed = true;
  return roll;
}

function makeMarkovRoll(def, startInput, stepsInput, name) {
  const parsed = parseMarkov(def);
  if (!parsed) return null;
  const start = (startInput && startInput.trim()) || parsed.order[0];
  if (!parsed.order.includes(start)) return null;   // start must be a known state
  const steps = Math.max(1, Math.min(500, parseInt(stepsInput, 10) || 5));
  const nm = (name || '').trim();
  return { key: markovKey(), def, start, steps, name: nm || undefined, path: walkMarkov(parsed, start, steps) };
}

function renderMarkovPill(key, mk) {
  if (!mk) return `<span class="mk-roll mk-bad" data-key="${escQ(key)}" aria-label="Markov chain (missing data)"><span class="mk-ico"><i class="fa-solid fa-route" aria-hidden="true"></i></span> ?</span>`;
  const stoppedEarly = mk.path.length - 1 < mk.steps;
  const path = mk.path
    .map(s => `<span class="mk-state">${escHtml(s)}</span>`)
    .join('<span class="mk-arrow">→</span>')
    + (stoppedEarly ? `<span class="mk-arrow">→</span><span class="mk-terminal" title="Walk ended. The last state has no outgoing transitions. Add more rules to continue.">…</span>` : '');
  const nameTag = mk.name ? `<span class="mk-name" title="Callable as {${escQ(mk.name)}}">${escHtml(mk.name)}</span>` : '';
  return `<span class="mk-roll" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${mk.name ? `{${escQ(mk.name)}}. Click to re-roll` : 'Click to re-roll'}"`
    + ` aria-label="Markov chain${mk.name ? ' ' + escQ(mk.name) : ''}: ${escQ(mk.path.join(' → '))}. Click to re-roll">`
    + `<span class="mk-ico"><i class="fa-solid fa-route"></i></span>`
    + nameTag
    + `<span class="mk-path">${path}</span>`
    + `<span class="mk-edit" role="button" tabindex="-1" aria-label="Edit chain" title="Edit chain"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}
