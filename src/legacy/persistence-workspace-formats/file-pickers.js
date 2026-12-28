

// ══════════════ DOMAIN: Persistence, workspace & import/export ══════════════
// ─── file I/O ─────────────────────────────────────────────────────────────────

const hasFSA = 'showOpenFilePicker' in window;
// #1112: hasFSA is PRESENCE. The method exists in profiles that refuse to open the picker,
// so presence is not capability -- the same distinction #1113 drew for OPFS. fsaOk starts
// optimistic and is cleared the first time a picker is actually refused.
// #1583: and it must be READ: a gate branching on presence reopens the refused picker on each
// Save. Anything asking "will the picker open
// here?" reads fsaOk (Save asks through currentSaveRoute); hasFSA is only for "does the API exist",
// and a test censuses its reads. Session-scoped like opfsOk, deliberately not persisted: a reload
// starts optimistic again, so a false refusal costs one session at most and needs no reset control.
let fsaOk = hasFSA;
// #1583: what Save does right now, by capability. A bound file writes back in place with no picker,
// even after a refusal; otherwise Save asks the picker where it opens, else it downloads, which is
// exactly the no-API tier. Pure, so the status line, the Save row and the backup nudge can ask the
// same question saveFile acts on instead of each re-deriving it.
function saveRoute({ bound, fsaOk } = {}) {
  if (bound) return 'write';
  return fsaOk ? 'pick' : 'download';
}
function currentSaveRoute() { return saveRoute({ bound: !!fileBinding.handle, fsaOk }); }
const OPML_TYPE = { description:'Pointliner document (.opml)', accept:{'text/x-opml':['.opml']} };
// Did the picker get REFUSED, or did the user cancel it (#1112)? The two are indistinguishable by
// error name, and treating a refusal as a cancel makes Save silently do nothing. Measured in Chromium: a refused showSaveFilePicker rejects with **AbortError in 1ms**,
// message "The user aborted a request", when no user aborted anything. Other refusals arrive as
// NotAllowedError, which the existing catches already report.
//
// So: anything that is not AbortError is a refusal. An AbortError that arrives faster than a human
// could see, reach and dismiss a native dialog is a refusal too.
//
// This is a HEURISTIC and the threshold is a judgement call, not a fact. The asymmetry is what
// justifies it: a false "refused" costs a visible message plus a download that works (and Save
// downloading until a reload, #1583), while a false "cancelled" is a silent Save. 250ms sits 250x above the measured refusal and well under any real dismissal, so both
// errors are unlikely and the cheap one is the survivor.
const PICKER_REFUSAL_MS = 250;
function pickerOutcome({ errName, elapsedMs, message } = {}) {
  // #1583: Chromium's answer to a second picker opened while one is already showing. runPicker's
  // flag stops that call reaching the browser at all; this is the second line of defence for one that
  // got there anyway. Busy, not refused: the picker on screen proves the capability.
  if (errName === 'NotAllowedError' && /already active/i.test(String(message || ''))) return 'busy';
  if (errName !== 'AbortError') return 'refused';
  return (Number(elapsedMs) >= 0 && Number(elapsedMs) < PICKER_REFUSAL_MS) ? 'refused' : 'cancelled';
}

// Run a picker and classify its failure. Returns { ok, value, outcome } -- outcome is null on
// success, else 'cancelled' | 'refused' | 'busy'. Callers decide what to do; this only answers "what
// happened", so the decision stays in one testable place (#1112).
//
// #1583: ONE picker at a time. Chromium rejects a picker opened while another is showing with
// NotAllowedError "File picker already active", and pickerOutcome reads a NotAllowedError as a
// refusal. Once a refusal governs Save, a fast double ⌘S (or File, Save, then ⌘S) would turn
// Save into a download until reload. So a second call answers 'busy' WITHOUT opening anything, and
// 'busy' never touches fsaOk. Every caller acts only on 'refused', so busy is a quiet no-op: the
// picker already on screen is the feedback.
let _pickerInFlight = false;
async function runPicker(fn) {
  if (_pickerInFlight) return { ok: false, error: null, outcome: 'busy' };
  _pickerInFlight = true;
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  try {
    return { ok: true, value: await fn(), outcome: null };
  } catch (e) {
    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const outcome = pickerOutcome({ errName: e && e.name, elapsedMs: t1 - t0, message: e && e.message });
    if (outcome === 'refused') fsaOk = false;   // capability learned by experience, as opfsOk is (#1113)
    return { ok: false, error: e, outcome };
  } finally {
    _pickerInFlight = false;
  }
}
// The message a refused picker earns. Names the browser as the cause and the way out, rather than
// echoing a raw DOMException the user cannot act on. `fallback` is what the app did instead.
function pickerRefusedMessage(what, fallback) {
  return 'This browser would not open the file picker for ' + what + '. '
    + (fallback || 'Use File then Export to save a copy.')
    + ' (Private browsing and locked-down profiles do this.)';
}
