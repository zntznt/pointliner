> **Status ledger for the generative + computational lane.** A point-in-time map of
> *what's built · what's deferred · what's deliberately out*, so the state isn't only in
> chat history. **Canonical detail lives elsewhere** — feature mechanics in
> `guidance/features.md`, the inspiration→upgrade catalogue + per-item status in
> `guidance/enhancement-research.md` (the `A1`/`B2`/… codes), the locked product direction in
> `guidance/roadmap.md`, and the syntax inventory in `guidance/ux-discipline.md` §2. This file
> is the index, not a second source of truth; when it disagrees with those, they win.

# Generative + computational engine — completion ledger

As of 2026-06-15 the **generative + computational catalogue is complete** — every item in
`enhancement-research.md`'s A/B inspiration tables is either shipped or a recorded, deliberate
deferral. The two engines (the `{…}` grammar + `evalMath`) plus the B2 sampler cover the whole
surface. The PKM / multi-document workspace — once "the next frontier" — has since shipped too
(connected workspace folder, cross-document links + backlinks, whole-folder search; see
`features.md` and `roadmap.md`), so that chapter is no longer the open frontier either.

**2026-07-12 addendum:** a same-day batch extended both engines strictly within the recorded
charter — logic fns + a date/numeric menu in `evalMath` (#548/#554), string-equality conditionals
(#550), `{count:}` pills (#555), counted decks (#552), the oracle typed twin (#553), the three
#545 sign-off items (`.poss`/`.ing` + irregulars, `{w.damage.cap}` chaining, `{2d4x:}` dice
counts), the F5-lite `count("query")` structural checks (#577), and the #574 chip/search scope
fix. The completeness claim stands: every addition was a new name or a recorded sub-form, no new
delimiter. Rows below are struck/rewritten where those changes landed.

**2026-07-17 addendum (the Group-B steering ships):** three more additions landed, each inside the
same no-new-delimiter charter — the completeness claim still holds. (1) **Declarable units** (SR-6 /
#875): `{= convert(x, from, to)}` over a built-in ratio table plus a doc-declared `root.units`
(File → Custom units) — substituted to a number in the `expandAggExpr` pre-pass (`replaceConvert`),
so `evalMath` stays number-only, the `sum(prop)` rollup model; a new FN-shaped name, not a unit-suffix
sigil. (2) **Estimates read declared variables** (SR-7 / #876): the B2 sampler now threads the doc
`vars` map (`parseUncertain(expr, vars)`/`sampleUncertain(…, vars)`), so `{cost_low to cost_high}`
resolves declared bounds; no new syntax, record stays `{key, expr, seed}`. (3) **Query reducers**
(SR-8 / #877): `{= sum|avg|min|max("query", prop)}` generalizes `count("query")` — reduce a property
over a live query set (`queryReduce`/`reduceAgg`), the quoted-first-arg convention that already
distinguished `count("query")`. Rows below are updated where these landed.

**2026-12-05 addendum (ledger catch-up):** three things had shipped without this ledger saying so,
found by the generation-depth survey (`generation-depth-proposal.md` §4). (1) The **user-facing RNG
seed** shipped 2026-08-01 (#1263): File menu, Random seed, a per-document `root.seed` that makes dice,
deck shuffles and roll picks reproducible; it was still listed as an A8 deferral below. (2) The
**probability primitives** `hypergeom` and `simulate` shipped 2026-08-02 (#1299), both scalar
substitutions in the `expandAggExpr` pre-pass, so `evalMath` stays number-only. (3) **Variable-kind
unification** (#1353) is complete: all three phases shipped, recorded in
`variable-kind-unification-plan.md` §13. No new delimiter in any of them, so the completeness claim
still holds.

**2026-12-06 addendum (generation depth, G1 to G7):** the seven slices of
`generation-depth-proposal.md` shipped 2026-12-05 and 2026-12-06, each inside the charter (one
function name, `face`, and no new delimiter). Detail in `features.md`.

| Slice | What it does | Core | PR |
|---|---|---|---|
| G1 operand order | `{a+1d6}` rolls like `{1d6+a}`; a dice declaration that cannot roll is refused, never frozen as text | `diceShaped`, `freezeDiceInExpr` | #1767 |
| G2 oracle odds from state | `{oracle: chaos_odds}`, `{oracle: {= 50 + chaos*5}}`, re-read on every ask | `oracleOdds` | #1769 |
| G3 paste a printed table | the Roll table dialog reads `01-15 Result` range rows and weights them by the die | `rangeTableParts`, `diceSumWays` | #1773 |
| G4 re-roll this point | `/reroll` and Re-roll this point: every random pill in the point, one undo step | `pointRerollPlan` | #1771 |
| G5 read the faces | `face(c, n)` in math reads one die of a captured roll | `diceFaces`, `faceAt` | #1772 |
| G6 unique draws from a table | `{shuffle 3: {loot}}` deals distinct, weighted entries of `loot` | `deckTable`, `weightedOrder` | #1768 |
| G7 contest point of view | `{prog vs 1d10}` reads from the player's fixed side | `versusPov` | #1770 |

## Shipped (the engine, end to end)

**Engine 1 — generative / random (`{…}` grammar + dice/markov):**
- Dice (incl. success-counting pools + reroll-once `rK`) · Markov chains · Roll tables (collapsed
  into one-rule grammars).
- Grammar engine `{…}`, content-sniffed: alternation `{a|b 2|c}`, **dynamic odds** (A5 — a `{= expr}`
  weight), **conditional text** `{cond: then|else}` (A3), **stateful sequences / decks**
  `{shuffle|cycle|once|stopping: …}` (A4 — resolved the "stateful randomness" open question),
  **repeat** `{Nx: template}`, **text modifiers** `{ref.mod}` (A1 — `cap/title/upper/lower/a/s/ed/ing/poss/ord`; `.poss`/`.ing` added via #545 sign-off),
  **hierarchical items** `{item.field}` via dotted sub-rules (A6), named rules/tables/chains/vars.
- **Yes/no oracle** (a front door over weighted-alt — original neutral odds, IP-fenced).
- **Roll on the live outline** `{roll: query}` (DECISION-191b) — the generative reader of your own
  points, and since #899 (2026-07-27) `{roll folder: query}` draws from every note in a connected
  folder. Pure cores `queryHits` / `queryHitsFolder`; unmemoized on purpose (the roll branch is off
  the render path, and a memo over a random draw would freeze the re-roll). This closed the last
  member of the query family still stuck at the document edge.
- Variables: **formula** + **random pick** (frozen, re-rollable) — the locked consistency model.
  Every kind (formula, numeric pick, contest, distribution) composes the same way in `{= …}` and in
  conditions, and the Variables panel names the kind: #1353, complete as of 2026-08
  (`variable-kind-unification-plan.md` §13).
- **Document seed** (#1263): File menu, Random seed. A per-document seed makes on-action draws
  (dice, deck shuffles, roll picks) reproducible, so a shared copy on the same seed replays the
  session; blank turns it off.
- **Typed inline declaration** `{name := expr}` (Stage A) + **positional resolution** (Stage B):
  declare a variable by typing, and a `{name}` resolves to the nearest preceding declaration. See
  `typed-var-declaration-proposal.md` (SHIPPED).
- Typed `{…}`→pill promotion; the unfold/refold edit model.

**Engine 2 — expression evaluator (`evalMath`):**
- Arithmetic/precedence, comparisons, ternary/`if`, constants (`pi`/`e`/`tau`/`today`).
- **Logic** (#548): `and(…)`/`or(…)` (variadic beside `min`/`max`, 0/1 over nonzero-is-true,
  NaN-safe) + `not(x)` — one compound `check` asserts several rules.
- Functions in `FN1`/`FN2`/`FN3`: math, **unit conversions** (fixed `from2to` pairs **plus the
  declarable `{= convert(x, from, to)}`** table — built-in ratios + doc-declared `root.units`, SR-6/#875,
  substituted via `replaceConvert` so `evalMath` stays number-only), **date math**
  (`date`/`year`/`month`/`day`/`weekday`/`quarter`, plus the #554 menu:
  `weeknum`/`eom`/`age`/`addmonths`/`workdaysbetween`), and the utility helpers
  (`daysuntil`/`daysbetween`/`clamp`/`pctof`/`pctchange`/`gcd`/`lcm`/`roundto`, variadic `avg`).
- **Subtree aggregation** (B1): `{= sum|avg|count|min|max(prop)}` over direct children — render-time,
  live; numeric **and date-shaped** props (epoch-days), so F2 date-range checks compute. Two QUOTED
  overloads reduce over a **live query set** by the same substitution: `count("query")` (F5-lite, #577)
  and the generalized `{= sum|avg|min|max("query", prop)}` reducers (SR-8/#877, `queryReduce`/`reduceAgg`).
- **Probability primitives** (#1299): `hypergeom(pop, successes, draws, atleast)` (exact odds of
  drawing at least N successes without replacement) and `simulate(N, dice, <op> threshold)` (the
  percentage of N seeded rolls meeting a comparison, engine 1 feeding engine 2). Both are scalar
  substitutions in the `expandAggExpr` pre-pass, like `percentile`, so a plain number reaches
  `evalMath`; an unresolvable argument leaves the call literal and surfaces `#ERR`.
- **Faces of a captured roll** (G5, 2026-12-06): `face(c, n)` is die n (from 1) of a roll captured in a
  variable (`{c := 2d10}`). The pick record keeps `faces` beside its frozen total, the faces ride the
  variable lane `percentile` reads, and the `expandAggExpr` pre-pass substitutes a scalar. Not a
  captured roll, or no such die, stays literal and `#ERR` names which (`face-not-roll` / `face-range`).

**Engine 3 — uncertainty sampler (B2, frontier F3, first-in-class):**
- The `est` artifact: `lo to hi` / `normal` / `uniform` / `+−×÷`, Phase-2 `sum|avg(prop)` tree rollup;
  mean ± [p5,p95] + a unicode sparkline; storage `{key, expr, seed}` (reproducible). A **separate**
  Monte-Carlo sampler because a distribution can't ride `evalMath`'s number-only contract.
- **Reads declared variables** (SR-7/#876): a bound may be a declared var — `{cost_low to cost_high}`,
  `{units * (5 to 10)}` — resolved through the threaded doc `vars` map (`parseUncertain(expr, vars)`);
  a text var fails visibly, the same type-safety contract math variables follow.

**Cross-cutting:** outline constraints / lint (F2, a reserved `check` property + `is:failing`) ·
declarative data-pack plugins (grammar/var packs, data-only) · self-contained HTML export (C1).

## Hardening pass (2026-06-15 — simulated-user audit)

Four simulated users (varying interest/attention) drove the real cores through only the in-app
help. The **engines proved correct** for every documented form — the failures were doc-accuracy and
two correctness footguns, now closed:
- **`evalCheck` requires a comparison.** A `check` with no `> >= < <= == !=` (a bare `5 + 5`,
  `sqrt(16)`, or lone `sum(cost)`) returned a truthy `pass` — a P4 silent-wrong-success. It now
  returns `error`.
- **Rule-level dynamic weights are kept.** `parseRules` silently dropped a `{= expr}`-weighted
  alternative (`name: a | b {= w}`) because the filter required a numeric `weight`; it now keeps the
  `weightExpr` alt, matching the inline `{a|b {= w}}` path (P5 coherence).
- **In-app help corrected** for the traps a real person hit: `log` is base-10 (`ln` for natural);
  date math returns a number (wrap in `asdate(…)`; a fixed date is `date(y,m,d)`); `{lo to hi}` is a
  distribution, not a random integer (use `{1d100}`), is lognormal-or-normal, and composes
  **independent** draws; `sum(prop)` aggregates a child property and is not Excel `SUM(1,2,3)`; a
  pick variable is declared via `@ → Variable`, not as a grammar rule line.

**Follow-up batch (same audit):** the residual clarity gaps + the one real P4 item:
- **Estimate↔math boundary now legible.** Using estimate syntax (`to`/`normal(`/`uniform(`) in a
  math/check expression reported a misleading `bad ref`; `mathErrorReason` now returns an `estimate`
  code and `mathReasonPhrase` (one shared code→phrase map, P1) makes the math dialog, the `/check`
  dialog and `#ERR` pills name the boundary. The math dialog also now shows the reason (was a bare
  "Invalid expression").
- **In-app help** clarified for the remaining silent/startling behaviors: `{Nx}` takes a **literal**
  N or — since the #545 sign-off (2026-07-12) — a **dice** count (`{2d4x: goblin}`, rolled fresh per
  expansion, clamped 0–99; a variable count is still out); a non-numeric weight
  (`rare 1d6`) is read as entry text, not a weight; `min/max` over no matching child shows `∞`/`−∞`;
  estimate `lo to hi` bounds are order-insensitive.

Still open (a separate UX lane, not an engine gap): **non-brace artifact-looking input is silent.**
Typing a bare `2d6` or a comma-separated `{a, b, c}` stays plain text with no nudge — correct by the
`{…}`-is-the-syntax / literal-escape-hatch design (UXP-20), so the remedy is discoverability
(onboarding / an empty-state cue), governed by `ux.md`, not a generative-engine change.

## Deferred (recorded follow-ons — not lost, just not v1)

- **A6:** ~~field × modifier chaining (`{w.damage.cap}`)~~ shipped 2026-07-12 via #545; multi-level nesting (`{planet.country.town}`);
  fields with their own frozen state.
- **B2:** ~~correlation / shared variables~~ shipped 2026-07-27 via #952 — a variable may HOLD a
  distribution (`{cost := 100 to 200}`); the record stores a **seed**, not samples, so every reader
  re-derives the identical array and `{cost}` / `{cost * 2}` move together element-wise. The
  correlation unit is the declaration record (Stage B positional), so a redeclaration further down
  is a separate, independent number. ~~percentile / threshold readouts~~ shipped 2026-07-27 via
  #1101 — `percentile(name, n)`, `chanceover(name, t)`, `chanceunder(name, t)` through the
  `expandAggExpr` pre-pass, so a **scalar** reaches `evalMath` and the fence is untouched. Still
  open: an inline uncertain expression as the first argument; `min/max/count` in the uncertain
  context; mixtures (`mx`); more families (beta, …); the analytic `est+` (no-sampling) rollup;
  cross-engine use (an estimate's mean as a number inside `{= …}`); sensitivity / tornado.
- **A1 modifiers:** aliases (`.an`/`.capitalize`/`.plural`). ~~Irregular plurals / past tense~~ —
  common irregulars shipped 2026-07-12 (curated closed dictionaries `IRREGULAR_PLURALS`/`IRREGULAR_PAST`
  checked before the regular heuristics; anything absent still falls through regular). Modifiers on
  non-references (alternation/dice/math directly) — name a rule first.
- **F2 checks:** ~~multiple checks per point~~ superseded — `and()`/`or()`/`not()` (#548) let one
  expression assert several rules; ~~upward references~~ shipped — ancestor props resolve on the chip
  (#461) and in `is:failing`/`is:passing` (#574). ~~Structural / existence checks (F5)~~ the F5-LITE
  slice shipped 2026-07-12: `count("query")` (a QUOTED arg on the existing count) counts matching
  descendants via the `expandAggExpr` substitution model, so `count("-has:hp") == 0` is an existence
  rule and `count("is:todo") <= 5` a structural cap; full "enforced tree grammars" (schemas, required
  child SHAPES beyond what a search can express) remain the F5 frontier. Still open: cross-parent
  (sibling-subtree) references; date-valued *own*-props as check variables (only *child* date props
  aggregate today).
- **A8 knobs:** ~~a user-facing RNG **seed**~~ shipped 2026-08-01 via #1263 (File menu, Random
  seed), so this row is closed; `random(lo,hi)` and the cycling-link pill moved to Won't-do below
  (2026-07-12 review).
- **B3/B4/B5:** B3 living-document line refs / running totals (unchanged — positional line identity
  is fragile in a reorderable tree). B4: only unit **dimension-tracking** remains (`gcd`/`lcm`/
  `roundto` shipped in #554). B5: only richer **display-layer** interval formatting remains
  (`weeknum`/`eom`/`age`/`addmonths`/`workdaysbetween` shipped in #554).

## Won't-do (deliberate, locked out)

- **Inline same-expansion *binding*** — the per-expansion `ctx.binds` scope (reverted, PR #51). Do
  not rebuild *that*. Note this is the **scope model**, not the `:=` operator: typed inline variable
  **declaration** `{name := expr}` (Stage A) and positional resolution (Stage B) **have shipped** and
  are a different thing (persistent `node.vars`, not a per-expansion scope). See
  `typed-var-declaration-proposal.md` and the Shipped list above.
- **`{d66}` dice mode** — collides with a literal 66-sided die.
- **Anti-repeat reroll** — churns the seeded determinism for a marginal feel-good gain.
- **`random(lo,hi)` in `evalMath`** (was an A8 deferral; moved 2026-07-12) — math pills recompute
  LIVE on every render, so a `random()` would re-roll on every keystroke, violating the
  never-reroll-on-render invariant that decks and pick-vars exist to protect. Dice are the ranged-
  randomness primitive WITH freeze semantics (`{1dN+M}`); the same reasoning that killed anti-repeat.
- **Cycling-link pill** (was an A8 deferral; moved 2026-07-12) — superseded outright by `{cycle:}`
  decks (A4): a stateful in-order advance with a click, persisted on the record.
- **Bane/botch pools** — niche; the success-pool primitive already covers the general case.
- **New top-level syntax in general** — the §2 inventory is closed; growth needs explicit sign-off and
  retirement of what it overlaps (P5).

## The PKM chapter — also shipped (update 2026-06)

**PKM / multi-document workspace** (Zettelkasten): cross-document links + backlinks, the
multi-document workspace itself, and whole-folder search. Once flagged here as the next frontier,
this chapter has since **shipped** — same-document node links + the `[[` picker, then the connected
workspace folder (FSA + IndexedDB), cross-document `[[docId#nodeId]]` links + backlinks, and
folder-wide search (CF-1…CF-5 / WS-1…WS-2). The board/Kanban view has since shipped too (BV-1 —
`buildBoardWidget`/`bvMoveCard`). See `features.md` and `roadmap.md`. What remains genuinely
open lives in `backlog.md` (e.g. clocking, tag inheritance) — not here.
