
// Ripple warning for a typed `{name := expr}` declaration edited in this node (O1a):
//  - VALUE change (same name, new value), references exist  → announce-after (non-blocking).
//  - RENAME (old name gone, references to it now orphaned)  → announce + confirm-after with
//    one-click Undo (the edit already committed; Undo reverts via the recorded text edit).
// `before` is the name→value map captured pre-edit; `node` is post-promote; `prevText` is the
// pre-edit text for the revert. Reference counts use the just-rebuilt tree (post-markDirty the
// caller bumps _varsVer; we count against `root` which already includes this node's new text).
function warnVarDeclRipple(node, before, prevText) {
  const after = typedVarDeclSnapshot(node);
  // VALUE changes: a name present before and after with a different value.
  for (const nm of Object.keys(after)) {
    if (nm in before && before[nm] !== after[nm]) {
      const refs = countVarRefs(nm);
      if (refs > 0) announce(`Updated ${nm}. ${refs} reference${refs === 1 ? '' : 's'} now show${refs === 1 ? 's' : ''} ${after[nm]}.`);   // #616: conjugate the verb on the count
    }
  }
  // RENAMES: a name present before but gone after, whose references are now orphaned. Only
  // warn when it looks like a rename (the declaration didn't simply get deleted — a new typed
  // decl with the OLD value appeared), and only when references actually existed.
  for (const nm of Object.keys(before)) {
    if (nm in after) continue;                       // still declared → not a rename-away
    const refs = countVarRefs(nm);                   // references to the OLD name, now undefined
    if (refs === 0) continue;                        // nothing orphaned → silent
    const newName = Object.keys(after).find(k => !(k in before) && after[k] === before[nm]);
    const what = newName ? `Renamed ${nm} to ${newName}.` : `Removed ${nm}.`;
    announce(`${what} ${refs} reference${refs === 1 ? '' : 's'} ${refs === 1 ? 'is' : 'are'} now undefined.`);
    // Confirm-after with revert. The edit already stands; offer a keyboard-solvable undo.
    openConfirmDialog({
      title: newName ? 'Rename variable?' : 'Remove variable?',
      message: `${what} ${refs} point${refs === 1 ? '' : 's'} that reference${refs === 1 ? 's' : ''} ${nm} now show${refs === 1 ? 's' : ''} an undefined variable. Keep this change or undo it?`,
      confirmLabel: 'Keep', cancelLabel: 'Undo',
    }).then(keep => {
      if (keep) return;
      // Undo: restore the pre-edit text for this node and re-render.
      node.text = prevText;
      resetDocCaches(); buildIndex(root, null); markDirty(); render();
      announce(`Reverted. ${nm} restored.`);
    });
    break; // one rename warning per commit is enough
  }
}

// #1146: the sentence appended to the freeze's own confirmation. Empty when nothing broke, so
// the common case reads unchanged. Names the remedy (undo), per the house rule
// that a message names the fix and not just the miss. AP punctuation, no em dash.
function freezeOrphanNote(name, n) {
  if (!n || n < 1) return '';
  return ` ${n} point${n === 1 ? '' : 's'} using ${name} now show${n === 1 ? 's' : ''} no value. Undo to put it back.`;
}
