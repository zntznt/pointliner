# Generation depth: what a solo session still cannot do (proposal)

**Status: Shipped (proposed 2026-12-05; G1 to G7 built 2026-12-05 and 2026-12-06).** Scoping for
#1736. Every slice in section 5 is built: G1 (operand order), G2 (oracle odds from state), G3 (paste
a printed table), G4 (re-roll this point), G5 (read the faces), G6 (unique draws from a named table)
and G7 (contest point of view); all six owner decisions are recorded at the end. What stays open is
only what section 3 lists as "Not proposed" (compound and penetrating dice among them). Section 1 is
the inventory as driven BEFORE the slices, kept as the evidence they were cut from: its "defect"
and "stays raw text" verdicts describe the app on 2026-12-05, not today.

Read alongside: `generation-direction.md` (the locked pick-variable model and its Won't-do list),
`generative-status.md` (the completion ledger), `ux-discipline.md` (P5, the closed syntax inventory),
`ux-remediation.md` (UXP-20, the syntax-sprawl guard) and `product-identity.md` §9.2 (the substrate
test).

**Method.** Every row in the inventory below was typed into the running app with real keystrokes
(headless Chromium, one point per line, the rendered pill read back), on `origin/main` at the
commit this branch was cut from. Nothing here is inferred from source alone. Where a row says "stays
raw text", the braces were left on screen exactly as typed, with no pill and no message.

**Out of scope, already shipped.** The 2026-08 engine pass (nested braces, modifiers on inline
generators, dynamic query arguments, a roll inside math with freeze and click to reroll, rolls in
conditionals, dice sized by variables) is not re-proposed. Neither is variable-kind unification: it
was listed as a candidate, but it is complete (see section 4).

---

## 1. Inventory as driven on 2026-12-05 (before G1 to G7)

> **Historical.** Every row marked with a slice below is fixed: `{a+1d6}` and `{c := a + 1d6}` (G1),
> `{oracle: chaos}` and `{oracle: {= …}}` (G2), `{rule r: 1-3 gold | 4-6 gem}` through the Roll
> table dialog (G3), the several-click Ironsworn roll (G4), `{c.1}` as `face(c, 1)` (G5),
> `{shuffle 2: {loot}}` (G6) and `{prog vs 1d10}` (G7). The ledger of what shipped is
> `generative-status.md`.

### Dice

| Typed | Rendered | Verdict |
|---|---|---|
| `{2d6}` | `2d6 1 6 = 7` (faces shown) | works |
| `{4d6kh3}`, `{2d20kh1}`, `{2d20kl1}` | keep high / low with every face shown | works (advantage and disadvantage are `kh1` / `kl1`) |
| `{d100}` | `1d100 30 = 30` | works |
| `{4dF+2}` | `4dF + − 0 0 + 2 = +2` | works |
| `{6d10>=7}` | `… = 1 succ` | works (success pools) |
| `{2d6!}` | exploding | works |
| `{3d6!!}`, `{1d6!p}` | stays raw text | compound and penetrating explosions are not parsed |
| `{1d6+a}` with `{a := 2}` | `1d6 6 + 2 = 8` | works |
| `{a+1d6}` | **stays raw text** | defect: a dice term must come first |
| `{c := a + 1d6}` then `{= c}` | `c = a + 1d6` (frozen as TEXT), `{= c}` **stays raw** | defect: same cause, and it then poisons every reader silently |
| `{c := 2d10}` then `{c.1}` | `c = 12`, `{c.1}` stays raw | the faces of a captured roll cannot be read |

### Contests

| Typed | Rendered | Verdict |
|---|---|---|
| `{2d6 vs 2d6}` | `9 vs 6 · won by 3` | works |
| `{1d6+2 vs 1d10}` | `3 vs 4 · won by 1` | works; the text names no side (the winner is marked only by emphasis on its total) |
| `{prog := 6}` then `{prog vs 1d10}` | `6 vs 10 · beat by 4` | reads from the ROLL's point of view by design: here the die beat the player's progress. Correct, and backwards for an Ironsworn progress roll, where the fixed number is the player's |

### Oracles

| Typed | Rendered | Verdict |
|---|---|---|
| `{oracle: likely}` | `Yes` | works |
| `{oracle: 15}` | `No` | works (a percentage) |
| `{oracle: likely + swing}`, `{oracle: 15 + swing}` | `No, but` | works (yes-and / no-but) |
| `{chaos := 6}` then `{oracle: chaos}` | **stays raw text** | the odds cannot come from a variable |
| `{oracle: {= 50 + chaos*5}}` | **stays raw text** | nor from an expression |
| `{Yes {= 50 + chaos*5} \| No {= 50 - chaos*5}}` | `Yes` | the workaround: dynamic weights, losing the oracle's swing and its front door |

### Tables, grammar, markov

| Typed | Rendered | Verdict |
|---|---|---|
| `{rule loot: sword \| shield 2 \| gold {2d6} \| nothing 3}`, then `{loot}`, `{loot.cap}` | `sword`, `shield`, `Shield` | works (weights, nested dice, modifiers) |
| `{rule terrain: …}`, `{rule enc: wolves in the {terrain} \| a hermit}`, `{enc}` | `a hermit` | works (tables inside tables) |
| `{{Ael\|Bor}{ric\|wyn}}`, `{{ogre \| elf}.a}` | `Aelric`, `an elf` | works |
| `{markov: a→b, b→c, c→a}` | `a → b → c → a → b → c` | works |
| `{rule r: 1-3 gold \| 4-6 gem}` | `1-3 gold` | **a printed range table is read as literal text**: the range becomes part of the result and both rows are equally likely |
| `{n := 1d6}` then `{n == 1: rats \| {n <= 3: goblins \| {n <= 5: wolves \| a dragon}}}` | `wolves` | a roll-then-look-up table works, as a nested conditional chain: correct and laborious |

### Decks and repeats

| Typed | Rendered | Verdict |
|---|---|---|
| `{shuffle 3: a \| b \| c \| d \| e}` | `b e d` | works (distinct deal) |
| `{cycle: dawn \| noon \| dusk}`, `{once: x \| y}` | `dawn`, `x` | works |
| `{3x: {1d6}}`, `{2d4x: goblin}`, `{3x: {loot}}` | `3 3 6`, five goblins, `shield sword gem` | works (with replacement) |
| `{shuffle 2: {loot}}` | `shield` | **a deck over a named table deals ONE card**: the whole rule is one item, so "two distinct results from this table" needs the table retyped into the deck |

### Capture, reuse, branch

| Typed | Rendered | Verdict |
|---|---|---|
| `{w := {sword\|axe}}`, then `I wield a {w} and the {w} is sharp` | `sword … sword` | works (one frozen value, many readers) |
| `{r := 1d6}`, `{r >= 4: success \| failure}`, `{= r * 2}` | `failure`, `6` | works |
| `{t := warm \| cool}`, `{t == "warm": sun \| rain}` | `sun` | works (string branch) |
| `{{1d6} >= 4: hit \| miss}` | `hit` | works (a roll inside the condition) |
| `{m := 1d100}`, `{= and(m % 11 == 0, m / 11 <= 6)}` | `✗` | works: a Mythic-style "doubles at or under the chaos factor" check on a d100 is expressible in math |
| `{roll: #npc}` over points tagged `#npc` | a point drawn | works (roll on your own outline) |

### Trackers and odds

| Typed | Rendered | Verdict |
|---|---|---|
| `{ticks := 0}`, `{ticks += 8}` (clicked), `{meter: ticks/40}`, `{= floor(ticks/4)}` | `ticks = 8`, `██░░░░░░░░ 8/40`, `2` | **an Ironsworn progress track composes today** from an action button, a meter and `floor` |
| `{= hypergeom(52, 4, 5, 1)}` | `34.1158` | works (draw-without-replacement odds) |
| `{= simulate(1000, 2d6, >= 10)}` | `17` | works (Monte Carlo over dice) |
| `{x := 5 to 10}`, `{= percentile(x, 90)}` | `9.2262651` | works |

Also present and not re-driven here: the roll log (every random result filed to a dated log), the
document seed (reproducible sessions, File menu), progress clocks `[o N/M]`, and data packs.

### What this meant at the table (2026-12-05, before the slices)

The engine is deep. Almost every standard procedure **can** be built, and the 2026-07 panel's
verdict ("the grammar engine is absurdly powerful", Dani) still holds. The friction is in four
places, each of which a solo player meets in the first session:

1. **One event, several pills.** Ironsworn's action roll is one action die plus a stat against two
   challenge dice. Built correctly it is four declarations (`a`, `c1`, `c2`, and the read), and a
   new roll is three separate clicks. The Ironsworn worked case
   (`guide/solo-rpg/ironsworn/ironsworn.md`) taught three clicks and comparing by eye. Since G4 the
   same point `{1d6} + {edge} vs {1d10} / {1d10}` rolls with one `/reroll`; since G5 the read is math
   too: `face(c, 1) == face(c, 2)` is a match.
2. **The oracle cannot read the session's state.** Every chaos-factor or tension procedure adjusts
   the odds by a number the player tracks. The oracle takes a band or a literal percentage and
   nothing else, so `guide/solo-rpg/oracle-play/oracle-play.md` has to teach weighted alternation
   (`{proceed | interrupted {= chaos}}`) as the chaos mechanism, abandoning the oracle pill.
3. **Book tables do not paste.** Published solo tables are range tables (`01-05`, `2-4` on 2d6).
   Typing one in produces wrong odds and the range in the output, with no message.
4. **A captured roll is a total, not its dice.** Doubles (Mythic random events, crits) and an
   Ironsworn "match" (both challenge dice equal) need the faces, which the pill shows but nothing
   can read.

Two defects surfaced on the way and are independent of depth: `{a+1d6}` stays raw while `{1d6+a}`
works (P1, an operand order the user cannot see), and `{c := a + 1d6}` freezes as text so every
`{= c}` downstream stays raw with no message (P4).

---

## 2. Standards compared

What the established tools share, and whether Pointliner has it.

| Standard | Shared capability | Pointliner today |
|---|---|---|
| Roll-and-keep notation (Roll20, Foundry, dice apps) | `kh`/`kl`/`dh`/`dl`, `!`, `r`, pools, Fate | has all of it; lacks `!!` (compound) and `!p` (penetrating) |
| Advantage / disadvantage (5e) | best or worst of two d20 | has it (`2d20kh1` / `kl1`) |
| Mythic GME fate question | yes/no odds shifted by a chaos factor; exceptional results | has bands, percentages and swing; **lacks odds from a variable** |
| Mythic random event | event when the d100 shows doubles at or under the chaos factor | expressible in math today (`m % 11 == 0`); needs two pills to read |
| Mythic lists (threads, characters) | roll on a list the player maintains | has it (`{roll: #thread}`) |
| Ironsworn / Starforged action roll | d6 + stat vs two d10s: strong hit / weak hit / miss, and match | expressible; **lacks a one-click event and readable faces** |
| Ironsworn progress track and roll | ticks per box by rank; progress score vs two d10s | track composes today; the roll has the action roll's problems plus the contest's point of view |
| Ironsworn / Starforged oracle tables | d100 range tables | **lacks range tables** (weights only) |
| Chartopia tables | range tables, nested tables, "roll N unique" | nesting yes; **lacks range tables and unique draws from a named table** |
| Tracery | `#symbol#`, modifiers, push/pop capture | has rules and modifiers; capture is a frozen variable (per-expansion capture is locked Won't-do) |
| Perchance | lists, odds, `selectOne`/`selectUnique(n)`, `consumableList`, imports | has lists, odds, decks, packs; **lacks `selectUnique` over a named list** |
| Card decks | draw without replacement, reshuffle, deal N | has it (`{shuffle N: …}`), plus hypergeometric odds |

### Fit against the two engines (P5, UXP-20, the substrate test)

A gap **fits** when it is an existing form accepting a value it currently refuses, a new function
name inside `evalMath`, or a door (dialog, menu, command) that writes existing syntax. It does
**not fit** when it needs a new delimiter, a new keyword before `:`, or a schema for one game.

| Gap | Fits without new syntax? | How |
|---|---|---|
| Oracle odds from a variable or expression | **yes** | the percentage slot of `{oracle: N}` accepts a variable or `{= …}`, the way `{2d{sides}}` already accepts a nested value |
| Range tables | **yes, as a door** | the Roll table dialog accepts a pasted printed table and writes ordinary weights; the stored rule is the syntax that exists today |
| One click re-rolls a whole point | **yes, as a command** | a bullet-menu (and keyboard) command, "Re-roll this point", re-rolls every frozen random pill in it as one undoable event |
| Faces of a captured roll | **yes, as functions** | `evalMath` names in the `percentile(name, n)` family, e.g. `face(c, 1)`; the alternative, a dotted `{c.1}`, reuses the A6 field form but invents numeric field names |
| Unique draws from a named table | **yes** | a deck whose body is a single rule reference deals that rule's entries; today that form deals one useless card, so nothing relies on it |
| Compound / penetrating dice | technically (inside the dice sub-language) | no evidence anyone asked; not recommended |
| Contest read from the fixed side | n/a (wording, not syntax) | an owner call on the recorded point-of-view rule |
| A progress-track artifact | **no** (fails the substrate test: Ironsworn's shape encoded directly) | not needed: it composes today, so the remedy is a worked recipe |

---

## 3. Gap table

Cost: **S** about a day (pure core plus pins), **M** two to four days (core, door, driven check),
**L** a week or more.

| # | Gap | Who needs it (evidence) | Standard it follows | Fit | Cost |
|---|---|---|---|---|---|
| G1 | `{a+1d6}` stays raw; `{c := a + 1d6}` freezes as text and its readers stay raw | anyone writing a modifier first (driven above); the documented `{2d6+str_mod}` works only in that order | arithmetic is commutative everywhere else in the app | fix, no syntax | S |
| G2 | Oracle odds cannot read a variable or expression | Dani, 2026-07 panel b ("let me type my own odds", the percentage half shipped); the oracle-play worked case abandons the oracle for weights to get a chaos factor; driven: `{oracle: chaos}` raw | Mythic GME fate question (odds moved by chaos); every tension die | yes | S |
| G3 | Printed range tables read as literal text with wrong odds | every published solo table (Ironsworn, Starforged, Mythic event focus, Chartopia exports); Dani imported the Ironsworn demo and built hex-crawl tables by hand; driven: `1-3 gold` is the output | d100 / 2d6 range tables | yes, as a door | M |
| G4 | A multi-die procedure is several pills and several clicks | the shipped Ironsworn case teaches comparing by eye; driven: the correct build needs three clicks per roll | Ironsworn action and progress rolls; Mythic fate check plus event check | yes, as a command | M |
| G5 | The faces of a captured roll cannot be read | Dani ("I want to see [3][6][1] so I can spot doubles for criticals": the faces are now shown, still not readable); driven: `{c.1}` raw | Ironsworn match, Mythic doubles, doubles-crit house rules | yes, as functions | S to M |
| G6 | A deck cannot deal unique results from a named table | panel #8 asked for distinct deals from a search (shipped for searches); driven: `{shuffle 2: {loot}}` deals one item | Chartopia "unique rolls", Perchance `selectUnique(n)` | yes | S |
| G7 | A contest against the player's own fixed number reads from the die's side | driven: `{prog vs 1d10}` reports "beat by 4" when the player missed | Ironsworn progress roll | wording | S (owner call) |

Not proposed, and why:

- **Per-expansion capture** (Tracery push/pop, `{a := …}` inside one pill). Locked Won't-do in
  `generation-direction.md` §2; a frozen pick variable is the answer and it works (driven above).
- **A progress-track or fate-chart artifact.** Both compose from what ships (the track was driven
  above; a chart is G2 plus the player's own numbers). A packaged Mythic chart would also copy a
  publisher's table, which the oracle has avoided on purpose since it shipped.
- **Compound and penetrating dice.** Real notation, but no user-research doc or issue asks for it.
- **Anti-repeat, `random()` in math.** Locked Won't-do in `generative-status.md`.

---

## 4. Variable-kind unification, assessed

The brief listed it as one candidate. It is **not open**: `variable-kind-unification-plan.md`
§13 records all three phases shipped, and the driven rows above agree (formula, numeric pick and
contest compose identically in `{= …}` and in conditions; the Variables panel names the kind). The
one residue the plan kept on purpose, a text pick inside math staying raw rather than failing
loudly, is a recorded decision of that plan. G1 is a different defect (a formula silently frozen
as text) and is the one item here that touches the same boundary.

Ledger drift found on the way, for slice 0: `generative-status.md` still lists the user-facing RNG
seed as deferred (it shipped with the contested-roll work and is in the File menu), and does not
record `hypergeom` / `simulate`.

---

## 5. Recommended slices, in order

Each slice is its own PR, with both arms (pure core pinned in `tests/test.mjs`, a driven check in
`tests/browser.mjs`) and a concept-guide entry where it adds a capability.

0. **Ledger fix (docs only).** Bring `generative-status.md` up to date: seed shipped, hypergeometric
   and simulation shipped, variable-kind unification complete. No code.
1. **G1, operand order.** `{a+1d6}` parses like `{1d6+a}`, and a formula that fails to roll never
   freezes as text. A bug fix before any depth work, because G4 and G5 build on captured rolls.
2. **G2, oracle odds from state.** `{oracle: chaos_odds}` and `{oracle: {= 50 + chaos*5}}` resolve;
   swing composes; a non-number fails visibly. Rewrite the oracle-play worked case to use it.
   **Status: built.** Core `oracleOdds(expr, vars)`; the odds are re-read on every ask; a
   non-number or out-of-range value stays literal with a teaching cue at type time, and a pill whose
   value later stops reading answers "no answer" and names why. Guide entry `oracle-state`; the
   oracle-play case now asks `{oracle: {= chaos * 15}}` instead of weighting an alternation.
3. **G6, unique draws from a named table.** `{shuffle 3: {loot}}` deals three distinct entries of
   `loot`. Small, and it completes the deck family.
   **Status: built.** A deck whose whole list is one reference to a named table deals that table's
   entries, distinct and weighted (an entry weighted 0 is never dealt); asking for more than the
   table holds deals every entry once and says so in the pill's tip and on the click.
4. **G4, re-roll this point.** One command re-rolls every frozen random pill in the focused point,
   as one undo step and one roll-log entry group. Rewrite the Ironsworn worked case around it.
   **Status: built.** Core `pointRerollPlan(node)` lists the point's random pills in reading order
   (dice, picks and contests, distributions, generators, shuffled decks, chains, estimates, math with
   dice); a plain total, a value variable and an ordered deck are left alone (owner decision: every
   random pill, not a named group). Doors: `/reroll` and the bullet menu's Re-roll this point (offered
   once a point holds two or more). Each pill goes through its own reroll function under one held undo
   step; the roll log files the lines under one heading linking to the point. Guide entry
   `reroll-point`; the Ironsworn case now rolls `{1d6} + {edge} vs {1d10} / {1d10}` with one `/reroll`.
5. **G5, read the faces.** After the owner picks the form (decision 2). With slice 4 it makes the
   Ironsworn action roll one point and one click: `{a := 1d6+edge}`, `{c := 2d10}`, and the read
   `{(a > face(c,1)) + (a > face(c,2)) == 2: strong hit | …}`.
   **Status: built.** Owner decision: `face(c, n)` in math, not a dotted reference. A captured dice
   roll keeps its faces beside its total (cores `diceFaces`, `faceAt`); `face(c, n)` substitutes the
   n-th face (from 1) before evalMath. A name with no dice or a die the roll does not have stays
   `#ERR` with a teaching reason. Offered in the function menu; guide entry `roll-faces`.
6. **G3, paste a printed table.** The Roll table dialog accepts `01-05 Result` and `2-4: Result`
   lines, detects the die from the ranges, and writes exact weights (including the bell curve of a
   2d6 table). Largest slice, last because it is a door and depends on no engine change.
   **Status: built.** Core `rangeTableParts(text)`: an optional title line names the table (`{encounters}`),
   rows take `01-15`, `1-2`, `2-4:` and a single roll, with a hyphen or an en dash, and `00` is 100;
   a line with no range continues the row above. The die is read from the ranges (d6, d8, d10, d12,
   d20, d66 counted in base 6, d100) and each row weighs the rolls it covers. A gap, an overlap, a
   backwards range or an end that is no die fails in the preview, naming the line, and the dialog
   will not submit. The pill shows only the result (owner decision 4). Guide entry `range-table`.
   A sum table (#1774): when the lowest bound is N and the highest N times a die (2 to 12, 3 to 18),
   it reads as Nd6 (or Nd4 to Nd20) and each row weighs the ways the dice sum into it (`diceSumWays`).

7. **G7, contest point of view.** **Status: built.** Core `versusPov(vs)`: when exactly one side
   is fixed, that side is a bare variable name (not a math constant) and the roll names no variable,
   the pill reads from the reader's side ("you beat it by 3", "you fall short by 4", "you match it").
   A roll carrying the reader's own modifier (`2d6+str vs ac`) is their roll and keeps the roll's
   wording. Wording only: the margin that feeds math is still the roll's, and the tip names it "the
   roll's margin". Guide entry `contest-pov`.

---

## 6. Evidence notes

- **The GM evidence.** The brief cites "the GM in panel #7". In this repository, panel #7 is
  Tomasz (the CSA farm, #1330), and the 2026-08 GM is Dax (#1334), whose blocker was setting a
  property, not generation. The "killer feature" verdict is in `user-research-2026-07-b.md`, where
  four personas (Marcus, Leila, Dani, Rina) named `{roll: #tag}` independently; fleet 2's Marcus,
  the live-table GM, called the clock and rolling on his cast the things he would keep. None of the
  panels asked for depth by name; the gaps above come from the driven inventory and the standards,
  and the persona quotes are cited only where a persona actually said them.
- **Already answered asks.** Dani's two asks from 2026-07 panel b are half shipped: dice faces are
  shown (`2d6 1 6 = 7`) and the oracle takes a percentage. What remains of each is G5 and G2.

---

## Owner decisions needed

1. **Oracle odds from state (G2):** should `{oracle: …}` accept a **variable name only**, or **any
   `{= …}` expression** as well? **Decided: any expression** (both forms shipped with G2).
2. **Reading faces (G5):** **`face(c, n)` functions in math**, or a **dotted `{c.1}` reference**
   on the variable? **Decided: `face(c, n)`** (built with G5).
3. **Re-roll this point (G4):** should the command re-roll **every random pill in the point**, or
   **only those under one named group** (a parent point)? **Decided: every random pill in the point** (shipped with G4).
4. **Range tables (G3):** should the converted table keep the **rolled number visible** in the
   result (`47: a stranger`), or show **only the result**, as weighted tables do today? **Decided:
   only the result** (built with G3).
5. **Contest point of view (G7):** keep "**beat by / short by**" from the roll's side always, or
   read from the **fixed side** when that side is a variable the player owns? **Decided: read from the
   fixed side** when it is the player's own variable (built with G7).
6. **Order:** take the slices **as listed**, or pull **G4 (re-roll this point)** ahead of G2 for
   its Ironsworn payoff?
