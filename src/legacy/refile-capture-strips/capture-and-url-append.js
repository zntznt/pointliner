// Only text typed into a strip is authored shorthand. The caller owns undo,
// including any journal folders it created. Attach first so declarations and
// scoped rolls can see the new point, then derive its type from the final text.
function appendStripPoint(parent, text, scheduledDay = null) {
  const n = mkNode(text);
  parent.collapsed = false;
  parent.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, parent);
  const messages = [];
  if (text.includes('{')) {
    promoteLoadedShorthand(n, message => messages.push(message));
  }
  rederiveFromText(n);
  stampNewPoints([n]);
  let feedback = messages.length ? ' · ' + invalidDateFeedbackSummary(messages) : '';
  if (scheduledDay !== null) {
    const selected = formatEpochDays(scheduledDay);
    const typed = n.props.find(p => p.key.toLowerCase() === 'due');
    if (typed && typed.val !== selected) feedback += ' · Used the day selected in the agenda.';
    setDateProp(n, 'due', selected);
  }
  markDirty(); render();
  return feedback;
}

function doCapture() {
  // Use the destination shown on the chip, even when another slot is set.
  const inbox = captureDest();   // #1517: the same reader the chip names, so they cannot disagree
  const text = (captureDraft || '').replace(/\s+$/, ''); // drop trailing blank lines/space
  if (!text.trim()) { flashHint('Type something to capture'); return; } // P4: never silent (UXP-83); the toast is the one feedback channel
  pushUndo();
  const feedback = appendStripPoint(inbox, text, captureDue);
  captureCount++;
  captureDraft = '';
  const dueLabel = captureDue !== null ? ` · due ${formatDateConcrete(captureDue)}` : '';
  captureDue = null; // one capture consumes the pending date; the next is an ordinary capture
  // the running count rides the canonical toast (§6 one-pattern rule); no in-strip feedback line
  flashHint(`✓ Captured ${captureCount === 1 ? '1 point' : captureCount + ' points'} · ${inbox === root ? 'top level' : crumbLabel(inbox)}${dueLabel}${feedback}`);
  renderCaptureStrip(); // clear + keep the strip open for the next capture (brain-dump flow)
}

// URL and share input gets Markdown hints but never runs authored shorthand.
function appendTextToInbox(text) {
  const t = String(text || '').replace(/\s+$/, '');
  if (!t.trim()) return null;
  const inbox = resolveInbox() || root;
  pushUndo();
  const n = mkNode(t);
  n.type = deriveTypeFromText(t) || 'ul';
  n.checked = todoDoneFromText(t);
  if (inbox.collapsed) inbox.collapsed = false;
  inbox.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, inbox);
  markDirty();
  return n;
}

// Combine a shared body / title / url into one point's plain text (#465). The body leads; a
// title is prepended only when the body doesn't already start with it; a url is appended on its
// own line when present and not already in the text. All plain text — never a pill. Pure.
function buildSharePointText(body, title, url) {
  const b = (body || '').trim(), t = (title || '').trim(), u = (url || '').trim();
  let head = b;
  if (t && !b) head = t;                                   // title-only share
  else if (t && b && !b.startsWith(t)) head = `${t}: ${b}`;  // title + body (no em dash — this is text the user reads)
  const parts = [];
  if (head) parts.push(head);
  if (u && !head.includes(u)) parts.push(u);
  return parts.join('\n').trim();
}

// #465: URL-based capture. `?append=<text>` (and the PWA share_target, which routes shared
// title/text/url to the same param) drops ONE point into the inbox on load, then strips the
// param so a reload never re-appends. HOSTED-only + secure-context (PWA-exception rule): inert
// and silent from a file:// open. Plain text only — the param is NEVER evaluated. Runs after the
// OPFS boot reconcile (chained on it), because that reconcile can swap in the durable copy and
// erase an append made before it. Any link can trigger
// this, so the write is capped, one undo step, and the toast names it and the undo key.
const URL_APPEND_MAX = 10000;   // chars: far past any real share, short of a link-sized flood
// #1893: any website can link here with ?append=, so the captured text is shown and the user decides
// before it is written. Pure: the dialog's options for openConfirmDialog.
function urlAppendConfirm(text) {
  const t = String(text || ''), preview = t.length > 200 ? t.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '') + '...' : t;
  return {
    title: 'Add this point from a link?',
    message: `A link asked to add this to your document: "${preview}". Add it only if you opened the link or shared it yourself.`,
    confirmLabel: 'Add point',
    cancelLabel: 'Discard',
  };
}
async function handleUrlAppend() {
  if (location.protocol === 'file:' || !window.isSecureContext) return; // hosted enhancement only
  let params;
  try { params = new URL(location.href).searchParams; } catch { return; }
  // `append` is the direct form; the PWA share_target maps shared text→append but may also
  // send title/url separately (sharing a web page). Nothing to do if none are present.
  if (params.get('append') == null && params.get('title') == null && params.get('url') == null) return;
  // strip the params FIRST (before any early return), so a reload/back never re-appends
  try {
    const u = new URL(location.href);
    ['append', 'title', 'text', 'url'].forEach(k => u.searchParams.delete(k));
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch {}
  // combine into one point's text: the shared body, then a title/url if they add info
  const full = buildSharePointText(params.get('append'), params.get('title'), params.get('url'));
  if (!full) return;
  const text = full.slice(0, URL_APPEND_MAX).replace(/[\uD800-\uDBFF]$/, '');   // never split a surrogate pair
  // #1791: a capture is the user acting, so it ends the first-run Welcome chooser as any pick does. Left
  // open, its #1192 gate keeps the captured point out of autosave while the toast says Captured.
  if (_welcomeOpen) closeIo();
  if (!(await openConfirmDialog(urlAppendConfirm(text)))) { flashHint('Discarded. Nothing was added to your document.'); return; }
  const n = appendTextToInbox(text);   // never null for non-blank text (#559: top level is the zero-setup default)
  if (!n) return;
  render();
  const dest = resolveInbox();
  const cut = text.length < full.length ? ` (first ${URL_APPEND_MAX.toLocaleString('en-US')} characters)` : '';
  flashHint(`✓ Captured to ${dest ? crumbLabel(dest) : 'top level'}${cut}: ${textForDisplay(n).slice(0, 40)}. ${undoHint(IS_TOUCH, MOD)}`);
}
