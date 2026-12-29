# Tasks and organizing

*Part of the [Pointliner guide](README.md). Turn a document into a working system: to-dos and
custom workflows, structured properties, progress bars, reusable templates, quick capture and
aliases. Like [getting around](getting-around.md), most of this is the plain outliner; a few sections
reach for a pill.*

---

## To-dos and tasks

Track a shopping list, a reading list, a project backlog or a daily to-do, all in the same document.

Turn any point into a task two ways:

- A **checkbox**: type `- [ ]` at the start of a point (or use `/todo`).
- A **status word**: start the point with an UPPERCASE keyword prefixed by `#`, like `#TODO`,
  `#NEXT` or `#DONE`. The `#` and the capitals are required: plain `TODO` stays text, and lowercase
  `#todo` is a [tag](getting-around.md#hashtags) that filters by status rather than a badge.

The easiest path is **`/todo`**, which writes the status for you. Click the colored badge to change
the status or set a **priority** (`A`, `B` or `C`), or from the keyboard press `Ctrl/Cmd+Shift+S` to
cycle the state and `Ctrl/Cmd+Shift+P` to cycle the priority (the same chords work across a whole
[selection](getting-around.md#selecting-many-points)).

`Ctrl/Cmd+Shift+X` turns the line into a to-do, or ticks and unticks one that already is; on a point
that uses a status word instead, the state cycle stays in charge. Press `Enter` on a task and the
next point is a task too, so running off a list is fast.

Once a point has two or more children, its bullet menu can **sort** them. **Sort children by state /
priority** puts open before done, `A` before `B` before `C` (unmarked last) and, within the same
priority, follows the order of the [workflow](#custom-workflows). The same menu sorts by due or start
date when a child carries one, or alphabetically A–Z. A sort touches only the direct children, and
undo takes it back.

## Custom workflows

Define a workflow that matches the way you actually work: move articles through
`DRAFT → REVIEW → PUBLISHED`, support requests through `OPEN → IN_PROGRESS → RESOLVED` or any
process with distinct stages.

Give the workflow a name and its states. Type `{seq Flow: BACKLOG DOING | SHIPPED}` to declare one
inline, or use the `@` → **Sequence** dialog. **States are separated by spaces, and the `|` marks where
done begins** (a comma between states is the common slip, and the pill will say so).

A state is one word, so join a two-word stage with an underscore, `IN_PROGRESS`. States to the right
of the `|` count as **done**, so they feed the progress bar and the `is:done` filter automatically.
Once declared, apply any state with `/` (for example `/BACKLOG`), the same way you set `#TODO`.

Need a **blocked** stage? Add a second `|` for a held band, like `{seq Flow: DOING | BLOCKED | SHIPPED}`.
Points in that middle band read as waiting, not a live next-action, so they sort out of the agenda's
Actions row with a muted "Waiting" badge, the same way the built-in `WAITING` state does.

## Progress bars

Put a live progress bar on a project, a checklist or any parent point and see how much is done at a
glance. As you check off the tasks underneath, the count updates automatically, with no manual
tracking.

```
[/]           a count, like 2/5
[%]           a percentage
[/subtree]    count every level below, not just the direct children
[/2]          reach two levels down
```

A bare `[/]` counts the direct children only. The same scopes work on the percentage, so `[%subtree]`
and `[%2]` widen it the same way.

(See also [Computing numbers](computing-numbers.md#progress-bars) for how progress bars compose
with the rest of the math.)

---

## Progress clocks

A clock you fill in segments, for a rising danger, a countdown or any fuse that fills as a situation
develops. It is a staple of solo and tabletop play, and it comes in two forms.

```
[o 0/6]     a manual clock: you advance it by hand
[o /6]      a counting clock: it fills from your checked sub-points
```

A **manual** clock is yours to advance whenever the story says so. **Click** it to advance one
segment, or **Shift+click** to step it back. On a touch screen, tap to advance and **press and
hold** to step back. From the keyboard, open the point's menu (**Shift+F10** or the bullet menu):
its Pills section lists Advance clock and Step clock back.

A **counting** clock, written with the count left empty, fills itself the way a progress bar does:
from the checked sub-points and `#DONE` children beneath it. Finish a sub-point and it advances,
reopen or delete one and it drops back, with no manual tracking. The sub-point whose completion
fills the last segment is marked with a small filled ring, so you can see which one finished it.

Change the 6 for any size (a 4, an 8). Either form shows as a ring that fills up, with the exact
count beside it. Insert one from the menu with `@clock`. In an exported Markdown or text file the
clock is written as its ring and count, so a half-full six-clock reads as a filled half-ring next
to `3/6`.

---

## Meters

A meter shows a number against its maximum as a bar, for hit points, spell slots, stress or any
gauge on a character or an item. Give the point the numbers as properties, then write a meter that
reads them.

```
hp: 8   hpmax: 12
{meter: hp/hpmax}    →    ███████░░░ 8/12
```

The bar updates live as the properties change. You can fix the maximum with a number,
`{meter: hp/20}`, or leave it off, `{meter: hp}`, to read as a percentage out of 100. Either side
can be a plain number, so `{meter: 8/12}` draws a fixed bar. If a property is missing or is not a
number, the meter shows a small `{meter?}` marker instead of a wrong bar.

Either side can also be a live calculation, so a meter doubles as a goal. Write
`{meter: words(subtree)/1000}` under a point and the bar tracks your word count toward a 1,000 word
target, filling as you write beneath it; `{meter: sum(cost)/budget}` watches spending against a
budget.

Any math the point can compute works as a value or a max; `words(subtree)` and `sum(cost)` are
covered in [Computing numbers](computing-numbers.md#roll-a-number-up-your-document-aggregation).

Add a style word at the end for a row of icons instead of a bar:

```
{meter: 3/5 hearts}      →    a row of five hearts, three filled and two dimmed
```

The styles are `dots`, `boxes`, `hearts`, `skulls`, `stars`, `shields` and `droplets`. Filled
icons show the current value, dimmed ones the rest. An icon row is capped at 10, so a larger
maximum falls back to the bar rather than drawing a runaway row.

A meter is a display only, so it is not clickable. Insert one from the menu with `@meter`. It
exports as its bar and count (an icon row exports as the bar, since a flat file has no icons).

---

## Action buttons

A meter *shows* a number. An **action button** *changes* one. Write a stat name, an operator and an
amount, and you get a pill you click to apply it, so a live session can spend, take damage or reset
without retyping the number every time.

```
{hp -= 1d6}      →   click: roll a fresh hit and take it off
{gold += 50}     →   click: add 50
{hp = hpmax}     →   click: refill to the maximum
```

The operators are `+=`, `-=`, `*=`, `/=` and `=` to set outright. The amount on the right is a live
expression rather than a plain number, so anything the number engine can work out is fair game:

```
{hp -= 1d6+str}     roll and add a stat
{gold += 2d6*10}    a rolled payout
{hp -= 2|4|6}       pick one of three amounts
```

It writes to the nearest match it can find: the property on this point, or on a point above it, or a
variable of that name. One click is one change, and one undo takes it back.

Insert one from the menu with `@action`.

---

## Properties

Tag a point with structured facts (an owner, a status, a cost, a category) so you can filter and
total by them later. Each property is a **key and a value**, shown as a small pill below the point.

Open a point's menu and choose **Add property** to open the editor; type a key and a value, then
**Save**. Click any property pill to edit it again.

To add several at once, **paste a list of `key: value` lines** into the key field (a character stat
block, a set of line items) and each line becomes its own property, no adding rows one at a time.

Keyboard-first: type `/prop:owner=zeo` to set a property inline with no dialog, or bare `/prop` to
drop an empty `{prop : }` stub with the cursor on the key blank: type the key, then the value.

Search by them with [`has:key`](getting-around.md#searching-and-filtering) to find every point that
has a property, or `key:value` to match an exact one. Child properties feed the [roll-up
totals](computing-numbers.md#roll-a-number-up-your-document-aggregation).

A **numeric** property is also a named variable you can compute with, not just a fact to filter on.
Give a point a `str: 14` property and a `{= str + 2}` pill on it reads 16, no declaration needed.

Properties also inherit **down** the document: a pill or a
[check](computing-numbers.md#make-the-document-check-itself-constraints) on a child point can read a
property set on any ancestor (a scene under a `budget: 12` project sees `budget`). The nearest value
wins, so the point's own property beats an ancestor's.

**Give a property an icon.** Open **File then Tag & property styling**, type a property key and pick
an icon (a dollar sign for `cost`, a calendar for `due`). Every chip for that key then shows the icon
before its name, so a property is recognizable at a glance.

To change or remove it, revisit the same dialog. Like tag colors, it is purely visual and stored with
the document; the property's text and searchability are untouched.

## Add another like these

When several points in a row share a shape, the same tags, the same properties, Pointliner can
write the next one for you. You fill in the values; it writes the tags and the braces, so a grocery
line is a description and a number rather than a line of syntax to remember.

There are two doors and they do the same thing. A **+ Add** control appears on a heading whose
points share a shape, so you can point at it (in Standard it waits until you are on that row). Or put the cursor on the list, on the point above it
or on any point inside it, and run **`/addrow`**.

The keyboard route is the one that still works when the list is long, when you are working without a
mouse, or when you have quieted the extra controls with the
[verbosity dial](getting-around.md#quiet-the-guidance-the-verbosity-dial).

Either door opens a small form: a description, plus one blank per shared property. Fill it in and
the new point lands at the end of the list with its tags and properties already live, so a total
above it moves at once.

The shape is read from the points already there, so the more alike they are, the better the guess. A
list needs at least two points before there is a shape to copy, and if they share nothing yet
Pointliner says so rather than guessing.

## Templates

Stop rebuilding the same structure from scratch every time. Save a meeting-notes format, a weekly
review layout, a bug-report checklist or any subtree you use repeatedly, then stamp a fresh copy in
one step.

Save a template from any point's menu, or keyboard-first with `/savetemplate:weekly review` to save
the current subtree under that name without leaving the keyboard. Then stamp one with
**`/template:name`** (inline, straight to that template) or **`/template`** on its own to pick from a
list.

## Capture and quick inbox

Jot down a task, an idea or a quick note the moment it strikes, without leaving what you are doing or
hunting for the right spot.

It works with nothing set up: with no inbox chosen, captures land at the **top level** of the
document. Set up to **10 inboxes** (numbered 1 to 10) and capture into any of
them from anywhere; each entry lands as a new point at the bottom of that inbox. What you type is
Markdown-aware, so a typed `- [ ]` becomes a to-do. In Capture, Journal and Chronicle,
`Roll {2d6}` creates a live dice pill when you press Enter. Use backticks to keep an
example literal. When you capture from the agenda, the day you picked takes priority
over a due date typed into the strip.

Capture is a **toolbar strip**, not a pop-up dialog. Press `Ctrl/Cmd+Shift+I` (or the toolbar
**inbox button**) to toggle it open below the toolbar with the cursor already in its input, while the
document stays fully visible and usable underneath, so you insert without interrupting your work.

`Ctrl/Cmd+Shift+1` through `0` open it targeting **inbox 1 through 10**. If a numbered slot has no
inbox yet and a point is selected, that point **becomes** that inbox. While the strip is open the
same keys switch the destination: they move the selector, they do not reopen it.

Click the destination **name** to open the inbox manager, and the small **arrow** beside it to jump
to that inbox's point. In the manager, a chip's **number badge** or its **name** both make that inbox
the capture target, while its own **arrow** jumps to that inbox's point (each inbox is a different
place) and its **✕** removes it.

**Reorder** the inbox chips to change which number each one answers to: drag a chip, or focus one and
press `Alt+Left` / `Alt+Right`. `Ctrl/Cmd+Alt+1` through `0` sets the current point as inbox 1
through 10; a point's menu adds or removes an inbox slot too.

The strip stays open after each capture with a running count, so you can empty your head in one
sitting. `Enter` captures; `Shift+Enter` adds a line break; `Esc` closes.

**Capture from a link.** With Pointliner installed as an app, or open from a web address, opening
it with `?append=your text` in the address adds that text as a point, and sharing a page or a
selection to it from your system share menu does the same. Any website can link to that address, so
Pointliner first shows you the text and asks: **Add point** adds it, **Discard** adds nothing.

It arrives as plain text, never run as a pill, and the address is cleaned up so a reload cannot add
it twice. With no inbox set it lands at the top level, like any other capture.

**Capture from a link.** Opening Pointliner with `?append=your text` on the end of its address adds
that text to your inbox as a point, and sharing a page or a selection to it from your system share
menu does the same, as plain text, once you choose **Add point** in the dialog that shows it. Both
work on the web or in the installed app, not on a document opened as a local file.

## Nicknames (aliases)

Make a point findable under different names, useful when a concept has a short form and a long form:
add `JS` as an alias for a `JavaScript` note, or `NYC` for `New York City`.

The `[[` link picker and the unlinked-references panel both recognize any alias, so links and
mentions find the right point regardless of which name you used. Type **`/alias:wyrm, drake`** to add
them inline (comma-separated), or **`/alias`** on its own for the dialog.

---

**Next:** the live pills, [Generating text](generating-text.md) and
[Computing numbers](computing-numbers.md), or jump to the [Cookbook](cookbook.md).

**Back to:** [the guide](README.md).
