# Safari software keyboard probe

Run on a Mac with Node 22, full Xcode selected, UI testing permitted and an
available iPhone simulator definition on an installed iOS 17+ runtime. Use
an English software keyboard with visible letter and Return keys. Reserve
the simulator host for the run; don't interact with Safari during the test.

From the repository root, with the intended revision's generated `index.html`
already present, run:

```sh
node tools/ios-keyboard/run.mjs
```

No arguments. The runner tests the existing HTML, not source freshness. It
injects a synthetic outline and allows same-origin reporting **in memory**
on a one-run loopback server. It builds a temporary, standalone XCUITest
bundle with parallel testing off. It prefers an available iPhone 17 pair,
otherwise an iPhone on the newest available iOS runtime. It never targets
an existing device, installs a runtime or changes keyboard settings.

## Reading a run

Keep the revision, simulator type/runtime, JSON records and exit status.
Require exit zero, not just six measurements or Xcode's test summary.

- `first`: tap the first point and type A.
- `tall`: stage line 50 of a 65-line point near the edit bar, tap and type X.
  This targets line 50 but asserts depth, not an exact character position.
- `split`: press Return and measure the new point containing the suffix.
- `continued`: type B without retapping; verify the same new point.
- `landscape` → `portrait`: XCTest rotates the disposable simulator and
  rotates it back without retapping. Safari must change viewport width and
  restore it, with the same point focused and the software keyboard present
  at each settled orientation.
- `dismiss` → `done`: tap Pointliner's **Done editing** button. Safari must
  report a trusted touch, point focus must leave and the edit bar must hide.
  Before publishing the Capture calibration target, wait up to five
  seconds for the portrait viewport to regain more than 100 CSS pixels
  and hold its height for 300 ms. XCTest separately checks that the
  native keyboard disappears and that the calibration dimensions match.
- `capture-type` → `capture-submit` → `captured`: from display mode, tap
  **Capture to inbox** on the quick bar. Type A on the software keyboard
  without tapping the text field first. Check the input and submit button
  against the visible viewport, then tap **Capture**. Require one new point
  in the configured inbox, one undo entry, unchanged top-level text and a
  cleared draft.

The point and quick-bar taps use a neutral calibration touch. Letter and
Return keys must be hittable inside the native keyboard and produce matching
trusted events. The disposable simulator may show a slide-to-type lesson
over the reopened keyboard. Only its specific English instructions above a
Continue button allow that lesson to be dismissed. Each caret sample must match at 850 and 1150 ms after input or the
observed viewport width change. Gaps
to both visual viewport edges, toolbar and edit bar are in CSS pixels;
zero passes, negative or missing fails. These are settled vertical samples,
not proof against transient overlap, horizontal clipping or physical-device
differences. The quick-bar check starts after dismissal. It does not test
interrupting an active edit, multiline input, undo or cancellation.

Missing keys, first-run prompts, accessibility label changes or a hidden
Safari page can block the probe. Inspect the last trace and XCTest failure;
an incomplete run is not evidence of overlap or a pass. There is no
hardware typing fallback or general prompt handling.

## Cleanup

The runner logs the unique simulator name and temporary directory before
creation. It accepts only a new UDID matching that name, type and runtime.
On normal exit or a thrown error it closes the server, attempts shutdown
and deletion of that UDID only, and removes the temporary project including
DerivedData and test results. Save console output separately.

A hard kill, creation timeout, uncertain ownership or cleanup error can
leave resources behind. Inspect `xcrun simctl list devices -j` and the log.
Only after confirming the exact disposable name and UDID for this run,
shut it down if booted (`xcrun simctl shutdown <UDID>`) and remove it
(`xcrun simctl delete <UDID>`). Remove only the logged temporary directory
after the process exits. Never use a shared device, wildcard or bulk cleanup.
