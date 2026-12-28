
// Insert an inline artifact at the current caret (used by the "@" menu).
// UXP-110: announce the DEBUT result of a freshly-inserted generative pill, so the first roll
// gets the same P4/AT reward as every re-roll (which already announce). Mirrors the reroll
// phrasing per type. The visible `-rolled` pop can't persist on an inline insert (applyInlineReplace
// re-enters edit mode, which unfolds the pill back to its {…} source), so the announce is the debut
// reward that survives; the pop still fires on every subsequent click via the reroll path.
function announceDebut(type, rec, node) {
  if (!rec) return;
  let msg;
  switch (type) {
    case 'dice':    msg = `Rolled ${rec.expr}: ${diceTotalStr(rec)}`; break;
    case 'est': {
      // UXP-149: carry the sampled summary the way dice carries its total, so the est debut is as
      // informative as a re-roll (same one-liner rerollEst runs). node is needed for subtree refs.
      const sm = (() => { const s = sampleUncertain(rec.expr, EST_N, rec.seed, node, collectVars()); return s && distSummary(s); })();
      msg = sm ? `Estimate ${rec.expr}: ${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : `Estimate ${rec.expr}`;
      break;
    }
    case 'markov':  msg = `Markov: ${rec.result || ''}`; break;
    case 'grammar': msg = `Generated: ${rec.result || ''}`; break;
    case 'math':    msg = `Result: ${rec.result != null ? rec.result : ''}`; break;
    default:        return;
  }
  announce(msg);
}
// UXP-336: the @ inserts that open NO dialog. For these, insertInlineArtifact is the insert itself,
// so the builder must not call it to PREVIEW a row: a single click used to put the pill in the
// point (and a double-click, click then apply, put it in twice). A census test reads the branches
// below and fails if a dialog-less branch is added without being listed here. meter and convert
// belong for the same reason; the builder routes them to their BUILDER_FORMS form before this matters.
const DIRECT_INSERTS = new Set(['progress', 'clock', 'footnote', 'action', 'meter', 'convert']);
// UXP-336: what the builder's right pane shows for a command, and so what applying it does. One
// answer for both doors: loadPaneForCmd (a click, or focus entering the pane) and applyBuilder
// (Enter, double-click) branch on this, so a click can never run what only applying should.
//   'form'   an embedded BUILDER_FORMS form
//   'dialog' the command's own dialog, rendered into the pane (nothing is inserted until it submits)
//   'guide'  the guide entry; applying inserts directly and closes the builder
function builderPaneKind(cmd) {
  if (!cmd) return null;
  if (BUILDER_FORMS[cmd.id] || BUILDER_FORMS['@' + cmd.id]) return 'form';
  if (cmd.trigger === '@' && cmd.type === 'insert' && !DIRECT_INSERTS.has(cmd.id)) return 'dialog';
  return 'guide';
}
// The place the open dialog will insert at: { nodeId, offset }, moved along when its point is reopened (enterEdit).
let heldPlace = null;
// `at` is where the trigger stood when the caller knows: the command window has taken the caret with it.
function insertInlineArtifact(id, nodeId, content, at) {
  const node = nodeById(nodeId);
  if (!node) return;
  // where the @ trigger sat — splice point for whatever we build
  const place = heldPlace = at || { nodeId, offset: getCaretOffset(content) };
  // grab any text the user had selected before opening the @ menu, to prefill
  const selected = at ? '' : (window.getSelection()?.toString() || '').trim();

  if (id === 'link') {
    openInsertDialog({
      icon: { fa:'fa-solid fa-link', fb:'⌘' },
      title: 'Insert link',
      submitLabel: 'Insert link',
      fields: [
        { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
        { key:'text', label:'Text to show', placeholder:'Link text (optional)', value:selected },
      ],
      onSubmit: v => applyInlineInsertion(nodeId, place.offset, `[${v.text || v.url}](${v.url})`),
    });
  } else if (id === 'image') {
    openInsertDialog({
      icon: { fa:'fa-regular fa-image', fb:'🖼' },
      title: 'Insert image',
      submitLabel: 'Insert image',
      fields: imageDialogFields(selected),
      onSubmit: v => { applyInlineInsertion(nodeId, place.offset, `![${v.alt || 'image'}](${v.url})`); maybeOfferWebImageConsent(v.url); },
    });
  } else if (id === 'dice') {
    openDiceDialog({
      title: 'Roll dice',
      submitLabel: 'Roll',
      expr: selected,
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.dice ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[dice:${roll.key}]]`);
        announceDebut('dice', roll);   // UXP-110
      },
    });
  } else if (id === 'est') {
    openEstimateDialog({
      title: 'Estimate (uncertain value)',
      submitLabel: 'Roll',
      expr: selected,
      node: nodeById(nodeId),
      onResult: rec => {
        const n = nodeById(nodeId); if (!n) return;
        (n.est ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[est:${rec.key}]]`);
        announceDebut('est', rec, n);   // UXP-110/149: pass the node so the debut announces the sampled summary
      },
    });
  } else if (id === 'markov') {
    openMarkovDialog({
      title: 'New Markov chain',
      submitLabel: 'Roll',
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.markov ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[markov:${roll.key}]]`);
        announceDebut('markov', roll);   // UXP-110
      },
    });
  } else if (id === 'rolltable') {
    // a roll table is a one-rule grammar — the table-flavored grammar dialog
    openGrammarDialog({
      title: 'New roll table',
      submitLabel: 'Roll',
      tableFlavor: true,
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'rollpick') {
    // {roll: query} is an anonymous grammar that reads the live outline (resolveBrace's
    // roll branch) — reuse the query dialog: same search grammar, and its live match
    // count doubles as a preview of the roll pool. The record built here is identical
    // to typing the {roll: …} shorthand, so unfold/edit/reroll behave as if typed.
    openQueryDialog({
      title: 'Roll on your document',
      submitLabel: 'Roll',
      folderLabel: 'Roll on the whole folder',
      folderHint: 'Draws from every document of the connected folder, not just this one. Other documents count as saved on disk.',
      // The folder checkbox applies here too: a scoped roll writes the `folder`
      // modifier into its own source text, which is what rerollGrammar re-expands (#899).
      onResult: (expr, scope) => {
        const n = nodeById(nodeId); if (!n) return;
        // Scoped to the host point, like the typed path — a dialog submit is not a render either.
        const roll = withHostScope(n, () => makeGrammarRoll(`origin: {roll${scope === 'folder' ? ' folder' : ''}: ${expr}}`, 'origin'));
        if (!roll) return;
        roll.anon = true;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'grammar') {
    openGrammarDialog({
      title: 'New grammar',
      submitLabel: 'Roll',
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'deck') {
    openDeckDialog({
      title: 'New deck',
      submitLabel: 'Insert',
      body: selected && seqParts(selected) ? selected : undefined,
      onResult: rec => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${rec.key}]]`);
        announceDebut('grammar', rec);   // UXP-110
      },
    });
  } else if (id === 'oracle') {
    openOracleDialog({
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'math') {
    openMathDialog({
      title: 'Insert math',
      submitLabel: 'Insert',
      node: nodeById(nodeId),
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.math ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[math:${roll.key}]]`);
        announceDebut('math', roll);   // UXP-110
      },
    });
  } else if (id === 'var') {
    openVarDialog({
      title: 'Insert variable',
      submitLabel: 'Insert',
      onResult: v => {
        const n = nodeById(nodeId); if (!n) return;
        (n.vars ||= []).push(v);
        applyInlineInsertion(nodeId, place.offset, `[[var:${v.key}]]`);
      },
    });
  } else if (id === 'sequence') {
    openSeqDialog({
      title: 'Declare sequence',
      submitLabel: 'Insert',
      onResult: r => {
        const n = nodeById(nodeId); if (!n) return;
        const rec = { key: seqKey(), ...r };
        (n.seq ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[seq:${rec.key}]]`);
      },
    });
  } else if (id === 'query') {
    openQueryDialog({
      title: 'Embedded query',
      submitLabel: 'Insert',
      onResult: (expr, scope) => {
        const n = nodeById(nodeId); if (!n) return;
        const rec = { key: queryKey(), expr };
        if (scope) rec.scope = scope;   // 4c: 'folder' — absent = document, records stay lean
        (n.query ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[query:${rec.key}]]`);
      },
    });
  } else if (id === 'count') {
    // #541: same dialog, same record shape — only show:'count' differs (the compact number render)
    openQueryDialog({
      title: 'Count matching points',
      submitLabel: 'Insert',
      onResult: (expr, scope) => {
        const n = nodeById(nodeId); if (!n) return;
        const rec = { key: queryKey(), expr, show: 'count' };
        if (scope) rec.scope = scope;   // 4c
        (n.query ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[query:${rec.key}]]`);
      },
    });
  } else if (id === 'progress') {
    // a cookie is plain computed text (no sidecar) — insert the [/] recipe; it
    // renders as a live [done/total] tally. Type [%] by hand for the percent form.
    applyInlineInsertion(nodeId, place.offset, '[/]');
  } else if (id === 'clock') {
    // a clock is plain text in the same [...] family (no sidecar) — insert [o 0/6],
    // the Blades default; edit the 6 for any size, click a segment to advance. #646.
    applyInlineInsertion(nodeId, place.offset, '[o 0/6]');
  } else if (id === 'action') {
    // UXP-336: an action pill is plain {…} text (no sidecar). Insert the working example that the brace
    // menu's own `action` form inserts, the same dual pattern as meter below.
    applyInlineInsertion(nodeId, place.offset, '{hp -= 1d6}');
  } else if (id === 'meter') {
    // a meter is plain text (no sidecar), computed live. Insert the LITERAL
    // {meter: 8/12} — a working bar you edit in place — not the property-bound {meter: hp/hpmax},
    // which renders a dead {meter?} until you separately add hp/hpmax properties. The prop form stays documented
    // in the menu desc for the character-sheet use. #648.
    applyInlineInsertion(nodeId, place.offset, '{meter: 8/12}');
  } else if (id === 'convert') {
    // a unit conversion is plain {= convert()} math (no sidecar), computed live. The builder shows a
    // form (amount/from/to, BUILDER_FORMS['convert']); the inline @ menu drops a working example you
    // edit in place — the same dual pattern as meter above. Built-in units work out of the box.
    applyInlineInsertion(nodeId, place.offset, '{= convert(10, km, mi)}');
  } else if (id === 'footnote') {
    const fid = newFootnote('');   // Phase A: mint a doc-store footnote; the marker carries its id
    if (at) { content.focus(); setCaretByOffset(content, place.offset); }
    document.execCommand('insertText', false, `[^${fid}]`);
    node.text = editableText(content); markDirty();
    showFnPanel(node.id);
    setTimeout(() => {
      const el = document.querySelector(`#fn-list .fn-item[data-key="${CSS.escape(fid)}"] .fn-content`);
      if (el) el.focus();
    }, 50);
    return;
  } else if (id === 'cite') {
    openCitePicker(nodeId, place);   // Phase C: reference a footnote you already wrote
    return;
  }
}
