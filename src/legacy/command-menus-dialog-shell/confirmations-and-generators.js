
// ── #844: guard rails for the shared #io-card ─────────────────────────────────
// Every dialog shares this ONE card and every opener starts by wiping it, so two
// overlapping opens can wedge each other: the open dialog's buttons vanish, its
// Promise never settles, and whatever awaited it hangs (worst case the sync reconcile
// prompt, silently killing folder auto-write). Three rails, none of
// which changes how a USER-opened dialog replaces another (that stays the model):
//  (1) withBgDialog — BACKGROUND-initiated dialogs (the sync reconcile prompt, the
//      duplicate-identity prompt) run one at a time and WAIT for the card to be free
//      instead of wiping a user-facing dialog.
//  (2) registerIoPending + a childList observer — a promise-backed dialog that IS
//      torn down by another opener settles with its non-destructive dismissal default
//      instead of never, so no awaiting flow can wedge.
//  (3) every promise dialog's finish() is idempotent and removes its own ioBack
//      keydown listener on ANY teardown, so a superseded dialog's stale listener can
//      never act on (or close) the next dialog.
function ioCardBusy() { return dialogSession.isOpen(); }
let _bgDialogChain = Promise.resolve();   // background dialogs are strictly serialized
function withBgDialog(open) {
  const run = _bgDialogChain.then(async () => {
    while (ioCardBusy()) await new Promise(r => setTimeout(r, 300));   // defer + retry, never wipe
    return open();
  });
  _bgDialogChain = run.then(() => {}, () => {});   // keep the queue alive whatever open() does
  return run;
}
// The one live promise-backed dialog: { owner, alive(), dismiss() }. dismiss() is that
// dialog's own finish(default, superseded=true) — idempotent, removes its listener, and
// does NOT touch the card (it already belongs to whoever tore it down).
let _ioPending = null;
function registerIoPending(rec) {
  const prev = _ioPending;
  _ioPending = rec;
  if (prev) prev.dismiss();   // a promise dialog replaced another promise dialog directly
}
new MutationObserver(() => {   // a non-promise opener wiped a pending promise dialog
  if (_ioPending && !_ioPending.alive()) { const p = _ioPending; _ioPending = null; p.dismiss(); }
}).observe(ioCard, { childList: true });

// Lightweight destructive-action confirmation. Returns a Promise that resolves
// to true (confirmed) or false (cancelled). Reuses the io-back/io-card overlay.
function openConfirmDialog({ title = 'Are you sure?', message, confirmLabel = 'OK', cancelLabel = 'Cancel' }) {
  return new Promise(resolve => {
    ioCard.innerHTML = '';

    ioCard.appendChild(dialogHead({ icon: { fa:'fa-solid fa-triangle-exclamation', fb:'⚠' }, title, tone: 'bad' }));

    const msg = document.createElement('p');
    msg.className = 'io-lede';
    msg.textContent = message;
    ioCard.appendChild(msg);

    const foot = document.createElement('div'); foot.className = 'io-foot';
    const cancelBtn = document.createElement('button'); cancelBtn.className = 'io-btn'; cancelBtn.textContent = cancelLabel;
    const okBtn     = document.createElement('button'); okBtn.className = 'io-btn danger'; okBtn.textContent = confirmLabel;
    foot.append(cancelBtn, okBtn); ioCard.appendChild(foot);

    // #844: finish is idempotent and ALWAYS detaches this dialog's keydown listener, so a
    // later dialog's Escape never runs a stale handler. When superseded by another opener, it resolves WITHOUT
    // touching the card — the card already belongs to the new dialog.
    let done = false;
    function finish(result, superseded) {
      if (done) return; done = true;
      if (_ioPending && _ioPending.owner === finish) _ioPending = null;
      ioBack.removeEventListener('keydown', onKey);
      if (!superseded) closeIo();
      resolve(result);
    }
    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click',     () => finish(true));

    // Keyboard: Escape = cancel, Enter = confirm
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      if (e.key === 'Enter')  { e.preventDefault(); e.stopPropagation(); finish(document.activeElement === okBtn); }  // UX audit: Enter on Cancel must NOT confirm
    }
    ioBack.addEventListener('keydown', onKey);
    registerIoPending({ owner: finish, alive: () => ioCard.contains(foot), dismiss: () => finish(false, true) });   // #844

    dialogSession.open(() => finish(false));
    ioCard.setAttribute('aria-label', title);
    cancelBtn.focus(); // focus Cancel so Enter doesn't accidentally discard
  });
}

// Shared dialog for creating / editing a dice formula. Calls back with a fresh
// roll object (existing key is reused when editing so the token stays valid).
function openDiceDialog({ title, submitLabel, expr = '', existing = null, last = '', onResult }) {
  openInsertDialog({
    icon: { fa:'fa-solid fa-dice-d20', fb:'🎲' },
    title,
    guideId: 'dice',   // #466
    submitLabel: submitLabel || 'Roll',
    fields: [
      { key:'expr', label:'Formula', placeholder:'e.g. 2d6+3  4d6kh3  2d6!  4dF', value: (expr || '').replace(/\s+/g,''), chips: DICE_CHIPS, tapFirst: true,
        hint: (last ? `Last roll: ${last}. ` : '') + 'A dice expression like 2d6+3. Keep/reroll, exploding, Fate and success-pool syntax are in the concept guide.' },
    ],
    validate: v => !!parseDice(v.expr, collectVars()),
    onSubmit: v => {
      const roll = makeDiceRoll(v.expr);
      if (!roll) return;
      if (existing) roll.key = existing;   // keep the same token when editing
      onResult(roll);
    },
  });
}

// Shared dialog for creating / editing a Markov chain. Calls back with a fresh
// roll object (existing.key is reused when editing so the token stays valid).
function openMarkovDialog({ title, submitLabel, def = '', start = '', steps = '', name = '', existing = null, onResult }) {
  openInsertDialog({
    icon: { fa:'fa-solid fa-route', fb:'⛓' },
    title,
    guideId: 'markov',   // #466
    submitLabel: submitLabel || 'Roll',
    fields: [
      { key:'def', label:'States & transitions', type:'textarea', rows:5, value:def, chips: MARKOV_CHIPS,
        placeholder:'Sunny  -> Sunny 0.6, Cloudy 0.3, Rainy 0.1\nCloudy -> Sunny 0.4, Rainy 0.4, Cloudy 0.2\nRainy  -> Cloudy 0.5, Rainy 0.5',
        hint:'One rule per line: State -> Target weight, … (weights need not sum to 1).' },
      { key:'start', label:'Start state', placeholder:'defaults to the first state', value:start },
      { key:'steps', label:'Steps', placeholder:'5', value:steps === '' ? '' : String(steps) },
      { key:'name', label:'Name (optional)', placeholder:'e.g. weather, so {weather} calls this chain', value:name,
        hint:'Give the chain a name to call its walk from grammar/shorthand as {name}.' },
    ],
    validate: v => !!parseMarkov(v.def) && (!v.start || parseMarkov(v.def).order.includes(v.start)) && (!v.name || VAR_NAME_RE.test(v.name)),
    onSubmit: v => {
      const roll = makeMarkovRoll(v.def, v.start, v.steps, v.name);
      if (!roll) return;
      if (existing) roll.key = existing;   // keep the same token when editing
      onResult(roll);
    },
  });
}
