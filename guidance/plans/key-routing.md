# Batch 29 — Who gets the next key?
Pointliner #1836. Verified main 6907f8b258bed5113309b98ddb828603e138b525. One ordinary PR, one standalone HTML.

## Outcome
After dismissing a tool, the next character goes to the intended field or point at the right offset. A key may perform supporting cleanup, but never invoke two competing commands. Preserve native editing, composition, shortcuts, and intentional app-wide exceptions. Make the reason a handler wins reviewable without knowing file load order.

## Baseline and scope
Five direct document keydown registrations found in source. Do not make five-to-one the metric. shortcuts-and-print.js has popup capture and app/window/document bubbling. docked-panel-focus.js captures focus leaks behind windows and redispatches Escape. caret-restore.js repairs a pending word and point-selection.js observes keyboard modality. Trace onKeyDown, outline toolbar capture and local handlers too. Existing keyboard-precedence.mjs, outline-escape.mjs and history-keys.mjs are starting points. Reuse the 28 #1836 browser tests, inline commands and Batch 28 search cases. No failures assumed.

## Freeze before implementation
Coordinator refreshes main, issue/PR overlap, active workers and quota. One branch off current main. Copy reviewed plan into guidance/plans, register blank execution record and freeze A–E against #1836 on the PR after independent Codex scope challenge. No earlier approval carries forward. Contributors each get an isolated worktree, no pushes. Only coordinator edits execution, assembles HTML/index and integrates.

## Parallel assignments and dependencies
A. Own guidance keyboard ownership map. Trace runtime registration during boot, repeated initialization, document swap and reopened surfaces. For each overlapping family record phase, target/path, active layer, modifiers, composition, cancellation, allowed action, cleanup, resulting focus and fallback. Classify each observer, repair or claimant. Reconcile with source, including dynamically registered listeners.
B. Sole tests/browser.mjs writer. Drive unchanged main first. Record reachable sequences, first divergence and passing controls, not artificial failures. Differentiate gestures, synthetic composition and injected focus loss. Count actions, selection direction/offset, active element, text and undo/redo depth before/after; type a sentinel immediately and after pending focus frames.
C. Read-only overlap analysis while A/B run. After baseline and agreed decision matrix, own core policy, unit tests and legacy wiring. Separate routing decisions from DOM effects. Preserve capture where required; do not simulate bubbling with a universal handler. Make ordering explicit for competing handlers and have local consumption terminate fallback. Reuse existing policy helpers. No new dependencies without review.
D. Interaction review. Independently replay keyboard journeys and inspect focus visibility, return, draft retention and clipping on desktop and narrow layouts, light/dark, before/after. Report reproducible sequences, screenshots and device limitations. No CSS or visual redesign in this batch. Send unrelated mobile toolbar overlap to separate follow-up.
E — Coordinator. Resolve conflicting traces before C writes. B and C then work in parallel with agreed fixtures. Own mutation guards, assembly, integration and issue disposition. Stack characterization, policy, integration and proof commits on one PR. If a collision cannot be reproduced, retain a positive control; if no implicit precedence remains, document that evidence rather than force a rewrite.

## Required challenges
1. Requested vs hover popup vs keyboard menu: Escape, Enter, Space, modifier-only and a point command. A borrowed target is used once and cleaned up; dismissal never edits or rolls.
2. Focus behind Menu, Guide or builder, including body focus and inner forms. Escape closes one layer despite redispatch. Tab and Shift+Tab stay in the intended surface. Test Ctrl/Cmd+F, K and existing app exceptions against documented behavior, not a blanket modal ban.
3. Docked pane F6/Shift+F6, Escape, Search and inline pickers with retained point/range selection. Assert return caret, no background indent/delete, native field undo vs document undo and no stale state after switching documents.
4. Prevented events, initial keyCode 229, composition and held keys. No duplicate action per event. Repeat with the competing same-phase registrations reversed in a test harness, keeping native capture/target/bubble semantics. Compare action, focus and document deltas. Where not reorderable, demonstrate a single decision path with policy tests.

## Release and closure
Pin pure decisions with seeded combinations and DOM wiring with driven tests. Deliberately break consumption, order or cleanup and require named guards to fail. Run relevant keyboard, search, inline, guide and changed mutation checks on final build, unit/core, symbol, assembly and dependency comparisons, ordinary CI and release preflight. Use Chromium and WebKit where available; distinguish emulation from real macOS/IME. Independent architecture and behavior reviewers review the complete current head against A–E. Require explicit exact-head merge approval. Verify merged main and live bytes; record evidence on PR and issue. Close #1836 only with all competing paths accounted for and tested, retained guards justified and no unresolved registration-order dependency. Otherwise state exact gaps. Roll back as one reviewed revert.

## Scope challenge additions
- Interrupt popup cleanup with a locally consumed key that stops propagation. Test the next command against an unrelated point. A borrowed target cannot survive by accident.
- Count dismissals per original gesture including synthetic Escape redispatch; challenge both capture orders.
- Retain Batch 23 strip drafts and deferred focus, toolbar activation and native F6 with no panels. Require source pins, sibling census and committed mutations.
