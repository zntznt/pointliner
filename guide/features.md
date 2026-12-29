# What Pointliner can do

*Part of the [Pointliner guide](README.md). A scannable map of every feature: what it is, in one
line, with a link to where you learn it. If you want to know "can it do X?", this is the page to
skim. For the deep how-to, follow the links.*

Pointliner is a document that **generates** text (dice, random tables, name makers) and **computes**
over what you write (math, dates, sums that roll up the tree), all inside the writing itself. The
surface is an **outline** (nested bullet points, like a foldable to-do list or a notebook), because
that is what lets you reorganize thought freely; the generating and computing are the point.

All of it runs in one file, offline, with nothing to install.

Nothing below needs code. If you can type `{`, you can use it.

---

## Writing and structuring

The everyday outliner. This is the part you use without thinking about it.

- **Nested points.** Type, press `Enter` for a new point, `Tab` / `Shift+Tab` to indent or outdent.
  ([point types](writing-and-formatting.md#point-types))
- **Markdown formatting.** `**bold**`, `*italic*`, `# headings`, `> quotes`, code, all per line. Select text for a
  toolbar of styles, links and footnotes; `Alt+F10` reaches it from the keyboard.
  ([styling text](writing-and-formatting.md#styling-text))
- **Image size.** An image fits the reading column by default; add `"wide"`, `"full"` or a
  percentage in the Markdown title to run it three quarters of the window, edge to edge, or at a
  size you pick. ([image size](writing-and-formatting.md#image-size))
- **Secret and spoiler blocks.** Start a line with `>!` to hide it behind a blur until you click
  or press it to reveal. ([secret blocks](writing-and-formatting.md#secret-and-spoiler-blocks))
- **Emoji.** Type `:` and a name (`:fire`, `:star`) to pick from a menu, or type the full
  `:shortcode:`. 567 names covering 525 emoji, including a solo-RPG set for a game journal
  (`:dragon:`, `:sword:`, `:dice:`). ([emoji](writing-and-formatting.md#emoji), full
  [reference](emoji-shortcodes.md))
- **To-dos.** Type `- [ ]` for a checkbox, or `#TODO` / `#NEXT` / `#WAITING` / `#DONE` for status,
  with `[#A]` priorities. ([to-dos](tasks-and-organizing.md#to-dos-and-tasks))
- **Collapse and zoom.** Collapse any branch; click a bullet to zoom in and work on just that subtree.
  Zooming into an empty point gives you a blank point to type in, removed again on zoom out if you
  leave it empty (turn off **Remove unused points on zoom out** in the File menu to keep it).
  A **paragraph's** bullet instead collapses it to just its first line, so long notes stay scannable.
  The toolbar's **Show levels** control (1, 2, 3 or All) sets the whole outline's depth at once and
  collapses everything deeper; on a narrow screen it moves into the File menu.
  ([zoom](getting-around.md#zoom-into-a-point) · [collapse a paragraph](getting-around.md#collapse-a-paragraph-to-its-first-line))
- **Reorder by dragging** (mouse or touch), or move points with the keyboard.
  ([moving and nesting](getting-around.md#moving-and-nesting-points))
- **Per-point notes.** Attach a longer note under any point; hide them all with one toggle.
  ([per-point notes](writing-and-formatting.md#per-point-notes))
- **Properties.** Give a point `key: value` data (like `cost: 12` or `owner: me`) you can total
  and search; paste a list of `key: value` lines into the editor to add a whole stat block at once.
  A value can be a small formula, `{prop cost: 60 * 3.50}` shows `210` and still totals, so a
  computed line value stays one thing that both reads as its result and rolls up. The formula can
  use the point's other properties: `{prop gal: 100} {prop ppg: 4} {prop cost: gal * ppg}` shows `400`.
  ([properties](tasks-and-organizing.md#properties))
- **Tag colors and property icons.** File then Tag & property styling: give a `#tag` its own
  on-brand color (nested tags inherit it) and a property key a small icon. Purely visual, stored
  with the document.
- **Click anywhere to edit.** Click any empty part of a point and you are typing there.
- **Touch quick bar.** On a phone or tablet, a bottom bar keeps the essentials under your
  thumb: capture, a new point, a new point with the `@` insert menu, a **Roll templates** menu that
  drops a ready-to-edit `{2d6}`, `{oracle: likely}` or `{roll: #tag}` without hunting for braces on
  a soft keyboard, undo, and help. While you edit, it swaps for a bar of structural controls
  (indent, move, insert).
- **Small controls are bigger than they look on touch.** Chips, toggles, close buttons and the
  collapse arrow all take a comfortable tap on a phone even where the visible control is small. The
  target grows, not the design, so nothing shifts and no control starts stealing its neighbor's
  taps. On a mouse, everything stays exactly as it was.

## Generating text

Random generators for names, loot, prompts, oracles, anything. Type it in `{curly braces}` and it
becomes a clickable pill. Full guide: **[Generating text](generating-text.md)**.

- **The `{` menu teaches all of this.** Type an opening `{` in a point and a menu lists every
  pill form (dice, picks, calculations, live lists, meters and the rest); pick one and it drops
  in a ready-to-edit scaffold with the first blank selected. It keeps completing as you write
  inside a pill: function names in a calculation, `is:todo` filters in a live search, your own
  rule and variable names, a point's own properties. ([the two doors](generating-text.md))
- **Pick from a list.** `{sword | shield | potion}` shows one at random, click to re-pick.
  ([weights too](generating-text.md#pick-one-of-several-alternation): make some choices rarer.)
- **Glue pieces into one name.** `{{Ael|Bor}{ric|wyn}}` builds a whole syllable name as ONE pill
  that re-rolls as a unit; `{{Grey|Salt|Storm}haven}` glues a suffix on.
  ([templates](generating-text.md#glue-pieces-into-one-name-templates))
- **Roll dice.** `{2d6}`, `{1d20+5}`, plus exploding, keep-highest, Fate and success pools.
  ([dice](generating-text.md#roll-dice-ndm))
- **Contested rolls.** `{hit := 2d6+str vs 2d6+def}` rolls both sides at once and shows each total
  and the margin, the winner's lead; the margin is a number math can read (`{= hit > 0}` is true
  when the first side won). Either side can be a fixed target: `{check := 2d6 vs 15}`.
  Your own number against a bare roll, `{prog vs 1d10}`, reads from your side: "you fall short by 4".
  ([contested rolls](generating-text.md#contested-rolls-a-vs-b))
- **Read the dice of a roll.** Capture a roll in a variable, `{c := 2d10}`, and `{= face(c, 1)}` is its
  first die, so doubles or an Ironsworn match read as math: `{face(c, 1) == face(c, 2): a match | no match}`.
  A die the roll does not have, or a name with no dice, shows an error that says which.
- **Named rules.** Build a name generator or loot table once, reuse it anywhere.
  Paste a printed range table (`01-15 Goblins`) into **@ → Roll table** and it keeps the book's odds, including the bell curve of a 2d6 or 3d6 table. A titled list with no ranges (one name per line) reads as equal odds.
  ([rules](generating-text.md#name-things-youll-reuse-rules))
- **Shape words.** `{beast.a}` becomes "an ogre"; pluralize, capitalize, past tense, possessive,
  present participle. ([modifiers](generating-text.md#shape-the-words-modifiers))
- **Conditionals.** Say different things in different cases: `{hp>0: still standing | defeated}`.
  ([conditionals](generating-text.md#say-different-things-in-different-cases-conditionals))
- **Crit checks on a captured roll.** `{r := 1d20}` freezes one die; nested conditionals then judge
  it: nat 1/20 crits, DC on the total, all in one line.
  ([test a captured roll](generating-text.md#test-a-captured-roll-crits-and-checks))
- **Decks.** Draw without repeating, like a real deck of cards; `{shuffle 3: …}` deals three
  at once, and `{shuffle 3: {loot}}` deals three different entries of a named table. ([decks](generating-text.md#draw-without-repeating-decks))
- **Markov chains and a yes/no oracle** for organic sequences and solo-play decisions; type an
  oracle as `{oracle: likely}`, or let it read its odds from your own state, like a chaos factor:
  `{oracle: {= 25 + chaos*5}}`.
  ([Markov](generating-text.md#markov-chains) · [oracle](generating-text.md#yesno-oracle))
- **Roll on your own document.** `{roll: is:todo}` picks a random point from your live document (anywhere in it, like a search), so a random open thread or NPC gets chosen from what you already wrote. `{roll folder: #npc}` widens the table to every document in a connected folder, and `{roll 3: #history}` deals three different matching points at once, with no repeats.
  ([roll on your document](generating-text.md#roll-on-your-own-document))
- **Re-roll a whole point.** Type `/reroll` in a point, or choose Re-roll this point from its bullet menu, and every random pill in it rolls again at once (an action die and two challenge dice, a fate check and its event check). Pills that do not roll are left alone; one Undo puts them all back, and the roll log files them together. ([solo Ironsworn](solo-rpg/ironsworn/ironsworn.md#the-action-roll))
- **Random results log.** Turn on File menu, Log random results and every random result (dice, generators, tables, decks, chains, the oracle, pick-from-document, estimates) is also written to a dated log, each line linking back to the point that produced it, so re-using a pill never loses the record. Off by default; set a home point from the bullet menu. ([random results](dates-and-planning.md#random-results-log))
- **Reproducible rolls.** File menu, Random seed fixes this document's dice, decks and rolls to a
  seed number, so a copy you share re-rolls the same session. Blank the field and rolls go back to
  fresh randomness. ([random seed](generating-text.md#reproducible-rolls-random-seed))

## Computing with numbers

A live calculator that can see your document. Math pills recompute on their own. Full guide:
**[Computing numbers](computing-numbers.md)**.

- **Expressions.** `{= 2 * 19}` shows **38**; the usual arithmetic, powers, roots, functions.
  ([expressions](computing-numbers.md#expressions))
- **Show just the value.** Any math pill can drop its capsule, so a number reads like part of a
  heading or sentence. Open the pill and check **Show as plain text**.
  ([show just the value](computing-numbers.md#show-just-the-value))
- **Logic.** Combine comparisons with `and(…)` / `or(…)` / `not(x)`; one check can assert several
  rules at once. ([functions](computing-numbers.md#functions))
- **Units and dates.** Convert units with `@convert` or `{= convert(10, km, mi)}` (area too, like `convert(43560, ft2, acre)`; temperature via
  `{= c2f(20)}`), and declare your own units (a currency, a fictional measure) with `/units` or File
  then Custom units. Do date math (`{= daysuntil(due)}`).
  ([units](computing-numbers.md#units) · [your own units](computing-numbers.md#your-own-units) · [dates](computing-numbers.md#dates))
- **Number formatting.** Results group thousands automatically (`840,000`); set decimal places, a
  prefix (`$`) or a suffix (`kg`) per pill for money or units, or significant figures in place of
  decimals when the numbers span very different sizes.
  ([format](computing-numbers.md#format-the-number))
- **Durations.** A property written `h:mm` (`{prop t: 1:15}`) is 1.25 hours to every total, check and
  `convert()`, and a total over such a column shows as `2:05`. Any pill or Number column can show
  hours that way with Show as hours and minutes (h:mm). ([durations](computing-numbers.md#durations-hmm))
- **Roll numbers up the tree.** `{= sum(cost)}` totals a property across child points, live, like a
  spreadsheet column, and `{= sum("#task", cost)}` totals it over everything matching a live search.
  Add `, document` (or `, folder`) to search the whole document or folder from any point.
  In Guided, editing a total the + Total door made opens a **What to add up** picker of the properties
  on the points below; the formula itself waits under **Edit as a formula**.
  ([aggregation](computing-numbers.md#roll-a-number-up-your-document-aggregation))
- **Explain a total.** Open a roll-up pill's actions and choose Explain this number to see every row
  that went into it with its value, plus every row silently left out because it has no number for that
  property, so a point you forgot to price can't hide inside a total that looks complete.
- **Variance in one click.** When a heading's rows carry two number columns (a quote and an actual, an
  estimate and an invoice), a + Variance door writes the over-or-under for you: the difference on each
  row and the total on the heading, so a budget-vs-actual reads itself with no formula typed.
- **Word counts.** `{= words(subtree)}` counts the prose under a heading; per-point notes stay out
  of the count unless you write `{= words(subtree, notes)}`.
  ([word counts](computing-numbers.md#roll-a-number-up-your-document-aggregation))
- **Uncertain estimates.** `{5 to 10}` models a range with a small curve of how likely each value is, and the
  uncertainty propagates through math. Bounds can be declared variables (`{cost_low to cost_high}`),
  and a variable can hold the uncertain value itself: `{cost := 100 to 200}` makes every later
  `{cost}` and `{cost * 2}` the same draw, so a model moves as one piece.
  ([estimates](computing-numbers.md#uncertain-values-estimates))
- **Odds and simulation.** `{= hypergeom(60, 12, 7, 3)}` is the chance of drawing at least three of
  12 good cards in a seven-card hand from a 60-card deck, the honest draw-without-replacement
  answer the dice engine (which rolls with replacement) cannot give. `{= simulate(2000, 2d6+3, >= 10)}`
  rolls a dice expression N times and returns the percentage that clear a bar, for the messy rolls with
  no tidy formula. Both are plain percentages that compose: `{= round(hypergeom(60, 12, 7, 3))}%`.
  And `{= round(wilsonlow(wins, games))}` / `{= round(wilsonhigh(wins, games))}` give the honest
  95% range around a rate from a small sample, so 12 wins in 20 games reads "60% (39 to 78%)"
  instead of a false-flat 60%.
- **Self-checking documents.** Attach a rule like `sum(cost) <= budget`; the point flags itself when
  it breaks. Structure is testable too: `count("-has:hp") == 0` means every point below carries hp.
  ([constraints](computing-numbers.md#make-the-document-check-itself-constraints))
- **Progress cookies.** Drop `[/]` or `[%]` for a live tally of checkboxes and child to-dos.
  ([progress](computing-numbers.md#progress-bars))
- **Progress clocks.** Drop `[o 0/6]` for a segmented tension clock you fill by hand, click to
  advance. ([progress clocks](tasks-and-organizing.md#progress-clocks))
- **Meters.** Drop `{meter: hp/hpmax}` for a bar of a number against its maximum (HP, spell
  slots, any gauge), read live from the point's properties. Either side can be a live calculation,
  so `{meter: words(subtree)/1000}` is a writing goal that fills as you write.
  ([meters](tasks-and-organizing.md#meters))
- **Action buttons.** Where a meter shows a number, `{hp -= 1d6}` **changes** one: a pill you click to
  spend, take damage or refill, so a live session never retypes a stat. `+=`, `-=`, `*=`, `/=` and `=`,
  with a live expression on the right (`{gold += 2d6*10}`). One click, one undo.
  ([action buttons](tasks-and-organizing.md#action-buttons))
- **Variables.** Declare a value once, reference it everywhere; change it and dependents update.
  The Variables panel (`/variables` or `Ctrl/Cmd+Shift+V`) lists them all with live values.
  ([variables](computing-numbers.md#variables-in-math))
- **Variable bases.** Mark a base so every row declares variables: row Orc, column HP reads as
  `{Orc.HP}` in text and `{= Orc.HP + 5}` in math, live as you edit the cells.
  ([variable bases](computing-numbers.md#variable-bases-a-table-of-variables))

## Dates, planning and journaling

Turn the document into a lightweight planner.

- **Start and due dates.** Schedule any point with a start, a deadline or both; color-coded chips
  show what is due, soon or overdue. ([scheduling](dates-and-planning.md#scheduling-dates))
- **Recurring tasks.** Give a task a Repeat schedule (`every week`, `every Monday`, `monthly on the
  1st`); completing it rolls the date forward and re-opens it.
  ([recurring](dates-and-planning.md#recurring-tasks))
- **Repeating dates (a whole series).** A point's menu then Repeating dates generates a run of separate
  dated to-dos at a fixed interval between two dates (a planting every 14 days through the season, a
  filing on a cadence). It only makes points, all landing in the agenda, so you edit or reschedule any
  of them freely.
- **Agenda.** A built-in calendar, timeline (Gantt) and due-list view of your dated points.
  ([agenda](dates-and-planning.md#agenda-and-calendar))
- **Timeline.** Browse every dated point in chronological order, grouped by month, as the history of
  your document: scheduled tasks, daily journal entries, lore events (a `when` or `date` property) and
  chronicle entries, each toggleable; calendar-aware. However long the list, it is one keyboard stop:
  arrows move between entries and `PageUp`/`PageDown` jump a month.
  ([timeline](dates-and-planning.md#timeline))
- **Daily journal.** Open or create today's entry from one button, in the doc or as a file per day.
  ([journal](dates-and-planning.md#daily-journal))
- **Chronicle.** A log dated on a day you choose: a journal twin whose date is a movable cursor
  (step it with ◂ / ▸ or jump to a date), so you log entries in a custom calendar, not the real one.
  ([chronicle](dates-and-planning.md#the-chronicle-a-dated-log))
- **Custom calendars.** Give a document its own calendar (your months, week and era) and every
  date and agenda view speaks it; advance the clock from the agenda. The journal stays on the
  real calendar, and you can set one subtree as a chronicle with its own calendar, so real and
  custom-calendar dates coexist in one document. ([custom calendars](dates-and-planning.md#custom-calendars))
- **Search and filter.** Filter with `#tag` (which covers every point filed under a tagged one; `has:tag` stays the point's own), the `is:todo` / `is:done` / `is:note` / `is:failing` /
  `is:passing` / `is:scheduled` / `is:unscheduled` / `is:overdue` / `is:held` flags, structure and pill flags
  (`is:leaf` / `is:parent` / `is:collapsed` / `is:expanded` / `is:pill` / `is:random`, plus
  `has:children` / `has:footnote` and `has:dice` / `has:math` / `has:est` / `has:grammar` / `has:markov`
  / `has:var` / `has:seq` / `has:query`, link and tag presence via `has:link` / `has:backlink` / `has:tag` /
  `is:broken`, hygiene flags `is:empty` / `is:orphan` / `is:duplicate-title`, the recency flag
  `is:recently-edited`), date and property operators (`due:overdue`, `due:week` / `due:month`,
  `priority:a`, `var:name`, `has:key`, `key:value`, numeric compares `key:>N` / `key:<=N`), exact
  `"phrases"`, `-` to exclude, and `a | b` for either-side (OR) matching. Star a search to save it.
  An `is:` filter the app does not know says so and names the one you probably wanted, in every
  tier and on `{query:}` / `{count:}` pills too, rather than answering with a confident zero.
  ([full guide](getting-around.md#searching-and-filtering) · [hashtags](getting-around.md#hashtags))
- **Browse tags.** File then Browse tags shows every hashtag as a tree with a count on each (nested
  tags under their parent); pick one to filter the document to it. ([hashtags](getting-around.md#hashtags))
- **Bulk-tag by search.** Run a search, `Shift`-click the first and last match to select every one
  (or `Shift+Up` / `Shift+Down` from the row cursor), then Tag on the selection bar adds one `#tag`
  to all of them at once. The migration on-ramp: make a freshly-imported wall of text queryable in
  minutes instead of hand-tagging one bullet at a time.
  ([selecting many](getting-around.md#selecting-many-points))
- **Embedded queries.** Drop `{query: is:todo | due:week}` into a point for a live, self-updating
  list of matching points; reuses every search operator, click a result to jump. `{count: is:todo}`
  shows just the live number instead. With a folder connected, a **Search the whole folder**
  checkbox widens either pill to every document, and `{= sum("has:cost", cost, folder)}` totals a
  property across the folder the same way.
  ([embedded queries](getting-around.md#embedded-queries) · [folder search](getting-around.md#search-the-whole-folder) · [folder totals](computing-numbers.md#roll-a-number-up-your-document-aggregation))
- **Query bases.** Turn a live search into a table: rows are the matching points, columns show the
  title, a property or a formula computed per point (`= daysuntil(due)`, `= sum(cost)`), always in
  sync with the document. Property cells edit in place, writing back to the matching point.
  ([query bases](getting-around.md#query-bases))
- **See a list as a table.** A list whose points share properties (crops with beds and yield) gets a
  **+ Table view** door: one click shows exactly that list as a table at its top, a row per point and
  a column per property, with no search or column syntax to write. Edit a number in it and the point
  changes; click a column header to sort by it, and tick the properties you want as columns from
  the strip. Also in the menu of the list's heading or any of its points.
  The table renames, adds, reorders and deletes the list's points too (type a name, Tab past the
  last cell, Alt+Up/Down, Delete point in a row's menu), each one Undo step.
  ([a list as a table](getting-around.md#see-a-list-as-a-table))
- **Pills in base cells.** Type `{2d6}`, `{= price * 1.1}` or `{Orc.HP}` straight into a base
  cell and it becomes the live pill when you leave the cell, exactly as in a point.
  ([tables](writing-and-formatting.md#tables))
- **Column display roles.** Mark a base column as Status, Date or Number (Column menu, Show as):
  state keywords become colored chips (your own sequences included), dates become urgency chips,
  numbers align and format. Status and Date are also **auto-detected** from the data, so Board and
  Calendar light up with nothing to set. ([tables](writing-and-formatting.md#tables))
- **Column number format.** A Number column can read as money, a measurement or a percentage: choose
  Number format in its menu and set decimal places, a prefix like `$` and a suffix like ` kg` or `%`.
  Every cell and the Calculate total format alike; the stored value stays plain. Significant
  figures work here too, as an alternative to decimal places.
  ([tables](writing-and-formatting.md#tables))
- **Board view.** Show any base with a Status column as a kanban board: your sequence's states
  become the lanes, rows become cards, and moving a card writes the state back into the table.
  ([tables](writing-and-formatting.md#tables))
- **Cards view.** Show any base as a responsive card grid: rows become cards, images become
  covers, and per-cell generator pills make a re-rollable deck.
  ([tables](writing-and-formatting.md#tables))
  Cards are **editable**: click a field to type in it, drag a card to reorder, and use a card's
  menu to add one before or after, move it, or delete it. (A query base's cards stay read-only,
  since its rows are drawn from other points.)
- **Calendar view.** A base with a Date column shows its rows on a month grid, undated rows
  counted below, never lost. ([tables](writing-and-formatting.md#tables))
- **Collapse and cap a base.** In the document, collapse a base to one line or cap how many rows it
  shows (5/10/20/all); a "zoom in for more" line reveals the rest. ([tables](writing-and-formatting.md#tables))
- **A base from the keyboard.** Move a column or row with `Alt`+arrow, insert with `Alt+Shift`+arrow,
  cycle a column role with `Alt+R`, resize with `Alt+,` / `Alt+.`, and move a board card between lanes
  with `Alt+Left` / `Alt+Right`. ([tables](writing-and-formatting.md#tables))

## Linking and connecting documents

Build a connected folder of documents (Zettelkasten style), not just a single one.

- **Cards (the corkboard).** Zoom into a point and show its children as index cards: drag to
  rearrange, click to write, the point's note as each card's summary.
  ([cards](getting-around.md#cards-the-corkboard))
- **Nearby graph.** Open the link graph with the cursor in a point and a Nearby view shows just
  that point and everything within two steps of it, across your documents.
  ([link graph](links-and-references.md#link-graph))
- **Backlinks on the zoomed page.** Zoom into a point and everything that links to it is listed at the
  foot of the page, under its children, always present.
  ([backlinks](links-and-references.md#backlinks))
- **Browsing without editing.** `Esc` stops editing without losing your place: the point keeps a soft
  row cursor, the arrows walk it through the document, and `Enter` edits the point it is on. Every
  move is announced with its position, since nothing holds focus in that state.
  ([browsing without editing](getting-around.md#browsing-without-editing))
- **Panels from the keyboard.** `F6` steps from the point you are working in into whichever panel is
  open (Footnotes, Linked from, Variables) and walks between them; one more press, or `Esc`, comes
  back to the point with the cursor where you left it.
  ([backlinks](links-and-references.md#backlinks))
- **Internal links.** `[[#point]]` links to any other point, with live titles and backlinks.
  ([linking points](links-and-references.md#linking-points) · [backlinks](links-and-references.md#backlinks))
- **Mirrors and subtree embeds.** `[[#id|]]` embeds a point's content inline; alone on its line it
  embeds the point **and everything under it**, so an overview note composes whole sections without
  copying (collapsing in the source bounds it; long subtrees cap at 40 rows). In the `[[` picker,
  Shift+Enter (or Shift+click) embeds instead of referencing.
  ([linking points](links-and-references.md#linking-points))
- **Link graph.** See your document as a browsable web of its links instead of a list, and jump to
  any point by recognizing it. It also draws a dashed line between points that mention each other by
  name without linking, so relationships you never got around to linking still show up. With a folder
  connected, a **Folder** view maps the documents themselves: one dot per document, thicker lines
  where more links run between them, click to open. The web is one keyboard stop, with the arrows
  moving from point to point in document order.
  ([link graph](links-and-references.md#link-graph))
- **Multi-document folders.** Connect a folder of documents on disk; switch between them, link
  across them and search the whole folder at once.
  ([links across documents](links-and-references.md#links-across-documents) · [folder of documents](files-and-export.md#working-with-a-folder-of-documents))
- **Mirrors across documents.** `[[docId#id|]]` embeds a point from another document where you
  write it, shown as last saved in its file (alone on its line, its whole subtree comes along);
  click it to open the source.
  ([links across documents](links-and-references.md#links-across-documents))
- **Broken-links report.** File menu, Broken links: rounds up every link whose target is gone, in
  this document and across the folder, and jumps you to the point that holds each one.
  ([find broken links](links-and-references.md#find-broken-links))
- **Capture inbox.** A quick-capture strip that drops a note into any of up to 10 inboxes from
  anywhere, without navigating away; with no inbox set, captures land at the top level, so it
  works with zero setup. Capture, Journal and Chronicle turn typed braces such as
  `{2d6}` into live pills. ([capture](tasks-and-organizing.md#capture-and-quick-inbox))
- **Capture from a link.** Opening Pointliner (installed or on the web) with `?append=your text`
  in the address adds that text to your inbox as a point; sharing a page or selection to it from
  your system share menu does the same, as plain text. It shows you the text and asks first, since
  any website can link there.
  ([capture](tasks-and-organizing.md#capture-and-quick-inbox))
- **Templates and refile.** Save a subtree as a reusable template; move any point's subtree
  elsewhere with a searchable picker.
  ([templates](tasks-and-organizing.md#templates) · [refile](getting-around.md#refile-a-point))

## Files, sharing and offline

- **One file, fully offline.** The whole app is a single `index.html`. No account, no network, no
  install. Your filesystem is the storage; your choice of sync (Dropbox, iCloud, git or none) is
  the sync. ([saving](files-and-export.md#saving-your-work))
- **Open formats.** The native save format is a plain, open document file (OPML); export to Markdown or plain text for sharing.
  ([exporting](files-and-export.md#exporting-and-sharing))
- **Import points (additive).** File then Import points adds the points from another `.opml` file, a
  Markdown file, or a spreadsheet (paste rows from Excel or Sheets, or open a `.csv`), to the end of
  your current document, live and undo-able, without replacing anything. A spreadsheet lands as a
  section of rows with each column after the first attached as a property, numbers kept as numbers
  (a `$` or thousands comma and all), so you can click `+ Total` on the heading to sum a column with no
  formula typed. This is how you pull a piece of one document (or a document someone shared) into
  another; Open replaces the whole document, Import only ever adds.
- **Bibliography import you can cite from.** A BibTeX `.bib` file comes in as a section of sources:
  each entry is a point titled by the work, its citation kept as that point's footnote, the year and
  the cite key as properties. The source keeps the name your reference manager knows it by, so citing
  it anywhere is just writing that name (`[^ives2019]`), and 10 claims citing one source share one
  citation. It reads the file once and writes no bibliography: this is not a reference manager.
  ([footnotes](writing-and-formatting.md#footnotes-links-and-images))
- **Published grammar + lossless format.** Every `{…}` pill form, the order they are matched, the
  escape hatches, and the OPML lossless round-trip (the format that reopens with every pill live) are
  documented in one place, so your grammar and your data are portable text you own.
  ([pill syntax reference](pill-syntax-reference.md))
- **Exclude from export.** Flag a point (and its subtree) to skip every export format, Markdown,
  plain text, Shareable page and Web page alike, so scaffolding and planning notes stay out of a
  shared copy. Only the OPML save keeps it. Excluding a variable declaration is called out after a
  Web page export, since that format stays live and recomputes. A footnote cited only by excluded
  points stays out too, and a link to an excluded point exports as "a point not in this export"
  unless you gave it a label.
  ([exporting](files-and-export.md#exporting-and-sharing))
- **Shareable page (read-only).** Export a single static `.html` page anyone opens in any browser with
  no app, where every pill shows the value it had when you saved: a total is its number, a roll its
  result, an estimate its range, a check its ✓ or ✗. The one to hand to a client or stakeholder who
  just needs to read your work. ([exporting](files-and-export.md#exporting-and-sharing))
- **Print.** Ctrl+P prints the document, not the app: no toolbar, buttons or tips, and a point you
  were editing prints its pills' values rather than their `{…}` source. It prints what the outline
  shows, so a collapsed point prints collapsed and an excluded point still prints; for a copy that
  leaves those out, export a Shareable page.
- **Export a table to CSV.** On a point holding same-shaped rows with properties (a budget, an
  inventory), its menu offers Export table to CSV: one row per point, a column per property, values
  frozen, an accountant-or-Excel file. The exact reverse of pasting a spreadsheet in, so a table
  round-trips out and back. ([exporting](files-and-export.md#exporting-and-sharing))
- **Web page (HTML).** Export a single `.html` that *is* the app plus your document. Hand it to
  someone and it re-rolls and recomputes on their machine, no install, no account.
  ([exporting](files-and-export.md#exporting-and-sharing))
- **Reusable packs.** Bundle the pieces of a whole game system into one shareable file: grammar rules,
  variables (formulas, or random picks like `strength: 3d6` rolled once and frozen), and captured
  subtrees. Capture a subtree, do not type it: build a sheet, an oracle or a shuffle deck as points,
  then **Add to a pack** from the point's bullet menu, and the whole subtree with its pills rides
  the pack (a captured deck keeps drawing without repeats when someone stamps it). Manage packs in
  File then Reusable packs: every rule and variable becomes callable across the document, captured
  templates appear in the `/template` picker, and you can enable, disable, edit, import or export
  packs. Nothing reaches the pack itself until you press Save. Pure data, no code, so opening any
  file stays safe.
- **Half-written work survives a dismissal.** Every dialog you type into holds what you wrote if you
  close it: the pack editor, the generator, chain, deck, sequence, dice, formula, variable, estimate
  and query dialogs, the Schedule and Properties editors, and the capture and journal boxes. Reopen
  the same dialog and your text is waiting. It comes back only where it belongs, so a draft you
  abandoned while inserting something new never overwrites an existing pill you later open to edit,
  and a half-typed schedule stays with the point it was meant for.
- **Templates and examples.** File then **Templates & examples** drops a ready-made, fully live
  example into your document. There are 14: creative and game starters (a campaign oracle that
  rolls on your own cast and threads, a living character sheet, a game design workbench, a series
  bible) and general-purpose ones (a project planner, a reading log, research notes, a week
  dashboard, a weekly meal planner, a home inventory, a household budget, freelance costing, a
  decision helper, and a study and flashcards page). Click any pill inside to play, then delete it
  when you are done. More worked examples live in the [solo RPG guides](solo-rpg/README.md).
- **A front door on the very first run.** The first time you open Pointliner, a short welcome offers
  the same examples as one-click starting points, plus a blank document and a live guided tour. Pick
  one and you land in a working document in that domain, with every pill already live. Close it (or
  press `Escape`) and you get the blank canvas instead, ready to type. It appears only on a genuinely
  first run: once you have a document, reopening goes straight back to your work.
- **All commands.** One searchable window over every point command, generator, calculation and
  pill. Open it from the toolbar (the checklist button), with `Ctrl/Cmd+K`, or by typing `/builder`;
  it opens on **Patterns**, 10 ready-made recipes you lift and edit in place, four of which drop
  example rows underneath so the pill computes a real answer on arrival. (In Guided mode, `/` and
  `@` open it too; the menu on a bare `{` has a **Browse all pills** row.) Type to filter, arrow to
  browse, Enter to insert; the side pane explains each command as you go.
- **Installable.** Served over https it is a PWA, so "Install" gives you a standalone offline app.
- **Verbosity dial.** `Ctrl/Cmd+Shift+.` cycles Guided (all hints shown), Standard (beginner hints and
  tooltips off, menus and pencils kept), and Lean (the keyboard canvas: menus and pencils hidden, still
  fully keyboard-operable). Turn the explaining down as you get comfortable.
  ([the dial](getting-around.md#quiet-the-guidance-the-verbosity-dial))

---

## Where to go next

- **[The guide hub](README.md)** explains the one big idea (`{braces}` become pills) and how pills
  behave.
- **[Generating text](generating-text.md)** and **[Computing numbers](computing-numbers.md)** are
  the two deep guides.
- **[Composing pills](composing-pills.md)** shows how to put pills together: side by side, through
  a variable, and through the tree.
- **[Cookbook](cookbook.md)** has copy-paste recipes that each start from an everyday itch: a plan
  sized in honest ranges, a budget that flags itself wherever the costs hide, a reading pile that
  only offers what is left, journal prompts that refuse autopilot, and more.
- **[Solo RPG guides](solo-rpg/README.md)** show the generators, oracle and journal
  working together at the table, with importable demo files.

> Inside the app, the **`?` button** (bottom-right) opens the **Concept guide**: shortcuts on its
> first page and every feature explained with examples beside them. The File menu reaches the same
> panel as **Help & guide**. This page is the *overview*; that is the *look-it-up*.
