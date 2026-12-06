# User research: driven persona panel #10 (2026-12-06)

**Status: RECORD (not a commitment).** An independent product read: one cold first run, then six new
personas from working lives no earlier panel covered: a board game designer, a Year 3 primary
teacher, an improv theatre coach, a night-shift security guard who plays a solo journaling game, a
tattoo artist and a community-garden secretary. Four of the six work with chance, tables or
generation. The panel leaned on the generation-depth slices (`generation-depth-proposal.md`: operand
order `{str+1d20}`, oracle odds from an expression, unique draws `{shuffle 3: {loot}}`, contest
wording from the player's side, `/reroll`, `face(c, n)`, pasting a printed range table) and on the
panel #9 fixes (#1704 to #1709). Every session drove the real app in headless Chromium with real
keystrokes. Every wall was re-driven on a fresh page on `main` (17efb4b) before it was called real,
then checked against the earlier research docs and open and closed issues. Filed as #1774 to #1779.

Earlier panels were read only after the sessions, for deduplication, so they did not set the
questions. Deliberate exclusions stay excluded: teams and sharing, phone-first use, EMR-style records,
vault replacement, and (from `duration-proposal.md` section 4) `m:ss` running times and time-of-day
arithmetic on typed literals.

## Method

- **Served locally**, one port per persona (`python3 -m http.server 9100` to `9106`), 1366x820
  viewport, a fresh browser profile each, so every persona met the Welcome chooser first. One Chromium
  at a time, personas run one after another, the browser closed between them.
- **Real typing only.** Text went in through `page.keyboard.type`, so the brace recognizers, `/prop:`,
  `/reroll`, the `@` and `/` pickers and the commit path all ran. Pasting went through the clipboard
  and a real Ctrl+V. `page.evaluate` only READ state (the tree, the props, the live region,
  `document.activeElement`).
- **Coaching logged as it fired.** `flashHint`, `announce` and `hintDwell` were wrapped, and a
  MutationObserver watched every live region, so each hint was recorded at the moment it was emitted.
- **About twenty actions per persona**, each step printing the rows that changed and where focus sat.
- **Re-drive rule.** A session finding was a candidate. It became a wall only after a fresh-page
  reproduction with the smallest input, a look at the source for the root cause, and a dedupe pass
  against every `user-research-*.md` doc and open and closed issues. Six candidates did not survive
  (see Refuted).

## The cold first run (written before any persona)

**What it is.** An outliner where a bullet can roll dice, deal cards, ask an oracle, or total and
check a list. The Welcome chooser says "Notes that compute" and offers sixteen starters plus a blank
page and a live tour; three of the starters (Game design workbench, Campaign oracle, Study and
flashcards) are about chance, which is more than any other single theme.

**Who it is for.** Anyone whose notes are half numbers or half dice: people costing, timing and
tallying, and people who roll on their own material. The generation side is now deep enough to stand
on its own: a captured roll can be read die by die, a deck can deal several distinct entries, an
oracle can read its odds from a chaos factor.

**Against the obvious alternatives.**

- *A dice app plus a PDF of tables:* Pointliner wins outright once the tables are in the document:
  one click rolls, the log keeps them, `/reroll` redoes a whole scene and one Undo takes it back. It
  loses on getting the tables in: only single-die tables paste.
- *Perchance / Chartopia:* same grammar idea (`{rule}`, `.cap`, unique draws), and Pointliner keeps
  the generator inside the notes it serves. It loses on sharing a generator, which it does not try to
  do.
- *A spreadsheet:* still the rival for the two non-chance personas. The h:mm totals and the table
  view now match it for reading; it still wins on "every total updates the moment I type".

**First-run frictions** (noted, not all walls): the tour's `{str+1d20}` attempt with `str: 3` on the
line above was refused with "Try a form like 2d6 or d20+3", which blames the dice (#1776); the oracle
with `chaos: 5` on the line above announced two messages, the right one and a confusing one (also in
#1776); `/reroll` on a point with no live pill says so plainly. The `{shuffle 3: {loot}}` attempt over
a list of child points got a clear "No rule or variable named loot" with both fixes named.

## Personas

### 1. Odile, freelance board game designer: "prototype a push-your-luck dice game"

Picked **Game design workbench** because it named her work, read it top to bottom, then built her
own section below it. `{roll := 3d6}` then `{face(roll, 1) == face(roll, 2): busted | safe}` and
`{= face(roll, 1)}` all worked first time (G5). `{heat := 2}` then `Climb {heat+1d6}` read `2 + 1d6 5 =
7` (G1). `/reroll` on the Bust line re-rolled it ("Re-rolled 1 pill in this point."). An event deck
`{rule events: Storm | Ash fall | ...}` with `Round deck {shuffle 3: {events}}` dealt three distinct
cards and reshuffled on click (G6). `{grip := 6}` then `Hold on {grip vs 1d10}` read `6 vs 9 · you
fall short by 3` (G7), which she called "the first dice tool that talks like a rulebook". Then the
wall: she pasted her printed **2d6 terrain table** into @ → Roll table and the preview said "The table
starts at 2 ... so 1 has no result" (#1774). She typed the bell-curve weights by hand. Last, she
invented `{= chance(3d6 >= 12)}` for the odds and got a scope message about siblings (not filed, see
Refuted); the workbench's own "Show distribution" tip was the real answer and she had read past it.

**Verdict: alongside.** "It rolls my dice the way I write them and deals without repeats. But half my
tables are 2d6, and I'm not doing bell curves by hand again."

### 2. Bronwyn, Year 3 primary teacher: "random reading groups and cold-calling"

Started blank (no starter says classroom), typed `Class 3B` with eight names under it. Asked `@` for
"random" and got **Roll on your document**; `{roll: Class 3B}` drew the heading itself, the only
point matching that search (a list's children are not a search; not filed). Pasted her class list,
a title then one name per line, into @ → Roll table: **"Invalid grammar"** (#1775). Fell back to
`{rule kids: Ava | Ben | ...}`. Two groups as `{shuffle 4: {kids}}` each overlapped (Ben and Ella in
both), which is right for two separate decks; one `{shuffle 8: {kids}}` split by eye worked. The
cold-call deck `{shuffle: {kids}}` dealt Ben, Finn, Grace without repeats: "that is my lolly-stick jar".
`/reroll` on a group line worked. `/prop:level=12` on four children, then **+ Table view**: the grid
appeared with a Name and a level column, the header sort put 7, 9, 12, 15 first, blanks last.
`Class average {= avg(level)}` on a point after the list read `0, nothing matched` (the known
sibling-scope case, coached on the spot by "put {= sum(level)} on the point above these").

**Verdict: alongside.** "The no-repeats deck is exactly what I do with lolly sticks. I just want to
paste my register, not learn pipes."

### 3. Kemal, improv theatre coach: "scene suggestions and a timed running order"

Opened the live tour first, then File → New, which asked to confirm and then for a name; he pressed
Escape at the name and stayed in the tour, so he wrote below it. Three inline rules (`who`, `where`,
`want`) and `Scene: {who.cap} in {where}, who {want}.` produced `Grandparents on a date in a hospital
lift, who has just won the lottery.` on the first try. `Pair A: {who} and {who} at {where}` with
`/reroll` re-rolled all three pills ("Re-rolled 3 pills in this point."). He wanted the two people to
differ and guessed `{shuffle 2: {who}}`: two distinct people (G6). A printed **d20 list of opening
lines** (`1. "You are late again."` to `20.`) pasted into @ → Roll table read as "A d20 table named
opening_lines" and inserted with Ctrl+Enter. The Friday running order with `/prop:len=0:06` and so
on totalled `1:06` on the heading; **+ Table view** sorted the h:mm column correctly (the #1706 fix
held). `Curtain {= 19:30 + sum(len)}` showed `#ERR (duration)`, and the pill's label and tooltip say
why and what to do (refuted, see below).

**Verdict: adopt.** "It's a suggestion hat that never runs dry, and the running order adds itself up.
I'll keep the curtain time in my head."

### 4. Wren, night-shift security guard: "a solo journaling game on quiet hours"

Picked **Campaign oracle**, then started `Night 12, the lighthouse` below it. Typed `Chaos: 5` the way
her paper sheet has it and `{oracle: {= 50 + chaos*5}}` under it: the cue explained sibling scope and
offered `{cost := 40}`. She typed `{chaos := 5}` and heard "One point was waiting for that value. It
works now." The oracle answered and re-answered on click (G2). To raise chaos to 7 she clicked the
variable's pencil: **Edit variable opened with the caret in NAME**, so select-all and `7` renamed the
variable, and Enter did nothing and said nothing (#1777). `{fate := 2d10}` with `{face(fate, 1) ==
face(fate, 2): random event | nothing stirs}` worked, but the pill read `fate = 19` and she could not
see the two dice to check (#1779). A whole scene in one point (oracle, `{1d100}`, `{1d20}`) took
`/reroll` and one Ctrl+Z put all three back. Her rulebook's **d100 event-focus table** (`01-07` to
`93-00`) pasted cleanly and `Event: {event_focus}` rolled on it. `{progress := 6}` then `{progress vs
1d10}` read `6 vs 6 · you match it`. `{edge+1d6}` worked. The roll log turned out to be opt-in ("Your
first one starts the log"), so tonight's earlier rolls were not in it.

**Verdict: adopt.** "This replaces my dice tray and three PDFs. Let me see the dice behind a 'doubles'
and I'm done shopping."

### 5. Ines, tattoo artist renting a chair: "bookings, hours, deposits, what is still owed"

Tried **Freelance costing**, liked the shape, and started her own list below it. Four bookings with
`/prop:hours=2:30`, `/prop:quote=300`, `/prop:deposit=50`, each confirmed ("Set hours to 2:30.").
`owes {= quote - deposit}` on a booking read 250. The heading's `{= sum(hours)} in the chair, {=
sum(quote)} booked, {= sum(quote) - sum(deposit)} still owed` read `8:30`, `1,070`, `890`, and
`{= sum(quote) / sum(hours)} an hour` read `125.88235` (correct, with the known long decimals). **+
Table view** and two header clicks sorted hours longest first. She could not find where to add an
Owed column (the strip opened a column picker; formula columns are typed elsewhere; not filed, it is
#1707's area). She changed Kit's `0:45` to `1:00` in a cell: the cell and the point updated, but the
heading kept `8:30` while she stayed in the table (#1778).

**Verdict: alongside.** "The totals and my real hourly rate are better than my booking app. But I
watched the weekly total be wrong while I typed, so money stays in the booking app."

### 6. Gordon, community-garden secretary: "plots, fees, who has paid, the waitlist"

Started blank. Typed each plot as `[ ] Plot 1, Hughes` with `/prop:size=50` and `/prop:fee=45`,
expecting the `[ ]` to become a tick box: it stayed text (the to-do form is `- [ ]`, `/todo` or
Ctrl+Shift+X; not filed). So `collected {= sum("is:done", fee)}` and `{= count("is:todo")} unpaid`
both read 0. `due {= sum(fee)}` read 195 and `{= sum(fee) / sum(size)} per m2` read 0.86666667. The
waitlist as `#waitlist` points and `Plot 3 goes to {roll: #waitlist}` drew a name fairly, which the
committee has argued about for years. `{shuffle 2: {roll: #waitlist}}` dealt one name; the pill's
tooltip says "Asked for 2, the deck holds 1" and `{roll 2: #waitlist}` dealt two distinct names.
**+ Table view** sorted by size; raising Osei's fee to 30 in a cell moved the heading to 200 once he
clicked away.

**Verdict: not for me.** "The fair draw is lovely. But the committee runs on a shared spreadsheet, and
I can't hand them a file that lives in my browser."

## Confirmed walls (re-driven on main)

| Issue | Root cause | Personas | Smallest repro |
|---|---|---|---|
| #1774 | `rangeTableParts` reads only a single die (or d66) and requires row 1, so a dice-sum table is refused, and the message blames the table. The G3 status note already records the 2d6 bell curve as deferred; nothing tracked it | Odile | @ → Roll table, paste `Terrain` / `2-4 Ash dunes` / `5-7 ...` / `11-12 Glass lake`: "The table starts at 2 ... so 1 has no result" |
| #1775 | A titled list with no ranges is not range-shaped, so the dialog falls back to grammar rules and reports a bare "Invalid grammar" | Bronwyn | @ → Roll table, paste `kids` / `Ava` / `Ben` / `Chloe`: "Invalid grammar" |
| #1776 | `braceAttemptReason` answers any dice-shaped body with the dice-form sentence, without checking for an unresolved name; the calc path names the missing value | cold run, Wren | `str: 3`, then `Attack {str+1d20}`: "Try a form like 2d6 or d20+3" |
| #1777 | `openVarDialog` always focuses and selects NAME, even for an existing variable; `submit()` returns silently when the name is invalid | Wren | `{chaos := 5}`, click its pencil, type `7`, Enter: renamed, dialog stays, nothing announced |
| #1778 | The query-base cell commit repaints the source row (`qbaseRepaintSource`, #1704) but its ancestors wait for the focus-aware render, which does not run while focus stays in the grid | Ines, Gordon | `Week {= sum(hours)}` over 2:30 and 0:45, table view, cell 0:45 → 1:00: heading still `3:15` |
| #1779 | G5 keeps a captured roll's faces for `face()` but the variable pill renders and announces only `name = total` | Wren, Odile | `{fate := 2d10}` reads `fate = 11`; `{2d10}` reads `2d10 1 3 = 4` |

## Refuted or not filed

- **`@` then Escape leaves `@random` in the point.** The typed trigger and query stay as text when the
  picker is dismissed, the convention of every slash or at menu. Not a bug.
- **`{shuffle 2: {roll: #waitlist}}` deals one name.** Not silent: the pill's title and the click hint
  say "Asked for 2, the deck holds 1: dealt all 1." (`deckShortNote`, G6), and `{roll 2: #waitlist}` is
  the form that deals distinct matches.
- **`{= 19:30 + sum(len)}` shows `#ERR (duration)`.** The pill's aria-label and tooltip carry the full
  reason and the property route; an h:mm literal inside a formula is refused by design (#1666), and
  `up: 19:30` as a property works.
- **An invented function (`{= foo(2)}`) gets "could not be evaluated. Check the formula."** This was the
  control case in #1169, kept generic on purpose. `chance(3d6 >= 12)` gets the scope message because
  `d6` reads as a name; same family, not refiled.
- **`[ ] Plot 1` stays text.** The to-do form in the syntax inventory (`ux-discipline.md`) is `- [ ]`,
  with `/todo` and Ctrl+Shift+X as doors. A convention, not a defect; worth watching if another panel
  types it.
- **`{roll: Class 3B}` draws the heading.** A roll is a search, and the heading is the only point
  containing those words. A "roll on this list's points" door would be a feature ask, not a wall.
- **The roll log is empty for rolls made before it was switched on.** Opt-in by design, and it says
  so ("Your first one starts the log").
- **End then Enter split a wrapped point** in an early driver run. Standard browser End (end of the
  visual line); driver error, as in panel #9.

## What worked (keep it)

Operand order (`{heat+1d6}`, `{edge+1d6}`) with no hint needed; `face(c, n)` for doubles; unique draws
from a named table for three different personas (`{shuffle 3: {events}}`, `{shuffle 2: {who}}`,
`{shuffle 8: {kids}}`); the contest wording from the player's side ("you fall short by 3", "you match
it"); `/reroll` with its count and its single Undo; the oracle reading a chaos variable, and the
"One point was waiting for that value. It works now." cue when the variable arrived; single-die and
d100 table paste, including `1.` numbering and `00` as 100; `{who.cap}`; `/prop:key=value` with h:mm
values and its confirming toast; h:mm totals and the table view's h:mm sort (#1706 held); the table
view's header sort and its cell edits reaching the point.

## Overall verdict

The generation-depth pass landed. Every slice a persona reached for worked on the first or second
try, and the three chance-heavy personas who play or design (Odile, Kemal, Wren) said some version of
"this talks like my rulebook". The walls are now at the edges of those slices, not in their middle:
the paste door stops at single dice and at numbered rows, the dice cue has not learned what the calc
cue knows, a captured roll keeps faces it does not show, and the variable dialog edits the wrong
field. The one numbers wall is a sibling of #1704: the table view repaints its own row and not the
totals that read it. The panel ends at two adopts, three alongside and one deliberate not-for-me.
Closing #1774 and #1778 first would remove the two moments where a persona saw a wrong answer on
screen (a refused correct table, a stale total); the rest are coaching and display fixes the existing
machinery already does elsewhere.
