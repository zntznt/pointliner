# Writing and formatting

*Part of the [Pointliner guide](README.md). Give your document real structure: headings and
other point types, inline styling, tables, footnotes, links, images and per-point notes. Like
[getting around](getting-around.md), most of this is the plain outliner; the tables section reaches
for a pill.*

---

## Point types

Give your document real structure: add headings to divide a long document into sections,
numbered steps for instructions, a code block for a snippet you want to copy, a quote block for a
passage or a table for data you would otherwise put in a spreadsheet.

Type **`/`** at the start of a point to open the menu and pick a type. (Markdown prefixes work too:
start a line with `#` for a heading, `>` for a quote, `` ``` `` for a code fence.)

## Secret and spoiler blocks

Hide a line behind a blur until you choose to reveal it. Start a line with **`>!`** and it becomes a
spoiler: in reading view it shows as a soft blur, and a click (or **Enter** / **Space** when it has
focus) reveals it. Click again to hide it. Type **`/secret`** to start one from the menu.

```
>! The duke is the traitor.
>! He poisoned the well in act two.
```

It is good for two things:

- **Sharing.** Hand someone a self-contained copy of a document and your private notes or answers
  stay covered until they look.
- **Blinding yourself.** Write down an answer, a clue or a twist you do not want to see yet, and
  reveal it only when you reach it.

A spoiler can span several lines (one `>!` per line), and pills or links inside it still work once
revealed. Revealing is not saved, so a spoiler is blurred again the next time the point is drawn. In
an exported Markdown or text file each spoiler line is written with a `(spoiler)` label in front, so
a reader is warned before they read it.

## Styling text

Make key words stand out, mark something as code, highlight a phrase for review or drop in a
clickable link, all without leaving the document. Wrap words in these marks to apply the style; they
work on **any line of any point**, including headings and quotes.

```
**bold**        *italic*        `code`
~~strikethrough~~               ++underline++
==highlight==   H~2~O           X^2^
```

The last line is a highlight, a subscript and a superscript: `~x~` drops below the line and `^x^`
lifts above it.

You can also skip the marks: select some text and a small toolbar appears over the selection, with a
button for bold, italic, underline, code, strikethrough and highlight, plus **Link** and **Convert
to footnote**.

`Ctrl/Cmd+B`, `I` and `U` wrap the selection in bold, italic or underline from the keyboard. It is
the same result as typing the marks yourself; subscript and superscript are the two you can only
type.

**Code marks also keep pills literal.** Anything inside backticks stays plain text, so if you want to
*write about* a pill, for example a note that says "type `` `{2d6}` `` to roll dice", wrap it in
backticks and it shows the literal `{2d6}` instead of turning into a rolled pill. Without the
backticks, a `{2d6}` you type becomes a live pill when you click away; with them, it stays as text.

## Definition lists

Lay out terms and their meanings so they read as a glossary rather than a flat list: a rules
reference, a cast of characters, an ingredient list, the jargon at the front of a project. Write the
term on its own line, then each meaning on the line below it, starting with a colon and a space.

```
Oracle
: a table you roll on
: also, a yes or no answer
```

One term can carry several meanings, each on its own `: ` line, and you can stack as many
term-and-meaning pairs in one point as you need. The term shows in bold with its meanings indented
under it in quieter ink.

## Emoji

Type a colon to drop in an emoji. As you type `:` and part of a name (`:fire`, `:tada`, `:check`),
a small menu opens at your cursor listing the matches with their glyphs; use the arrow keys and
`Enter` (or click) to pick one, the same as the tag and link menus.

The menu matches anywhere in the name, not just the start, so `:face` finds every face and `:swords`
finds `:crossed_swords:`. You can also just type the full shortcode (`:sparkles:`) and it turns into
the emoji when you finish it.

There are around 570 shortcodes covering the everyday set (faces, hands, `:fire:`, `:star:`,
`:rocket:`, `:warning:`, `:check:`, weather, food, travel) plus a solo-RPG lean for a game journal:
`:dice:` 🎲, `:sword:` ⚔️, `:shield:` 🛡️, `:dragon:` 🐉, `:skull:` 💀, `:wizard:` 🧙, `:castle:` 🏰,
`:scroll:` 📜, `:potion:` ⚗️, `:crown:` 👑 and more.

The [emoji shortcode reference](emoji-shortcodes.md) lists every name, grouped by theme.

For anything outside the set, your operating system's own emoji picker (`Ctrl+Cmd+Space` on macOS,
`Win+.` on Windows) browses everything; `Ctrl/Cmd+.` belongs to Pointliner, where it collapses a
point.

## Tables

Put information in columns to compare options, lay out a small dataset or present a schedule. Type
rows separated by `|` bars with a row of dashes under the header, and it formats as a table
automatically:

```
| item   | qty |
|--------|-----|
| rope   | 2   |
| arrows | 20  |
```

For a table you can **click into and edit cell by cell** (or add formulas), type **`/base`** instead.
When you make a base, the caret starts in the **first header cell** with its placeholder selected, so
naming your columns is the first thing you do: type a name, `Tab` to the next header, then arrow down
into the rows.

Static tables can also carry a spreadsheet formula line, and a base can total and compute its own
columns; see [formulas and totals in a base](#formulas-and-totals-in-a-base).

### Tables and bases: which one?

Pointliner has one table syntax and three ways to power it up, and it helps to know which one you
want.

- A **typed table** (`|` pipe rows in any point) is for display: it renders formatted, but you edit
  it as text.
- A **base** (`/base`) is the interactive kind: click into cells, add formulas, add **Calculate**
  footers and switch views (Table, Board, Cards, Calendar).
- A **query base** (`/querybase`) is a base whose rows are a live search over your document: always
  current, read-only. See [query bases](getting-around.md#query-bases).
- Any base can also declare its rows as **variables** (the bullet menu's **Use rows as variables**): a
  stat block whose cells you read as `{Orc.HP}` in text, math and dice. See
  [variable bases](computing-numbers.md#variable-bases-a-table-of-variables).

Rule of thumb: prose with a small table in it, type pipes. Data you keep and edit, `/base`. A live
report over your points, `/querybase`. Numbers your pills should read, turn on variables. You can
move between the first two at any time: the bullet menu's **Convert table to base** makes a typed
table interactive, and a base's **Convert to text** turns it back into a plain pipe table.

Base cells take **pills** the same way a point does: type `{2d6}`, `{= price * 1.1}` or `{Orc.HP}`
in a cell and it becomes the live pill when you leave the cell (the cell's `@` menu builds a dice
roll, a roll table, a grammar or Markov chain, a roll on your document, math, a variable, a link or
an image by dialog).

While a cell is being edited it shows its `{…}` source; leave the cell and it renders. Anything that
does not become a pill stays literal text, the usual escape hatch.

A base column can also be given a **display role** from its Column menu (**Show as**).

A **Status** column renders known state keywords as colored chips, including states from your own
[sequences](tasks-and-organizing.md#custom-workflows), so `PLANNED ACTIVE | CLEARED` becomes chips
with the done side muted. A **Date** column shows each date as a color-coded urgency chip, and a
**Number** column right-aligns and formats.

**Status and Date are detected for you:** a column whose cells are all task states is shown as
Status, and a column of dates as Date, so Board and Calendar work with nothing to set. Set a role by
hand only to override the guess (Number is never auto-applied); your choice sticks from then on.

The cell text stays plain (edit it and you see the raw value); the role only changes how it is shown,
and a value that does not fit its role just renders as text.

Roles also help you enter values: while a **Date** cell is focused a small calendar opens under it
(click a day to fill the date), and a **Status** cell offers its states as clickable chips. Typing
still works exactly as before; the cell menu (`Shift+F10`) has the same choices under **Set to** and
**Pick a date**.

A **Number** column can also carry a **format**. With the role set, open the column menu again and
choose **Number format**: set decimal places (or significant figures instead of them), a prefix like
`$` and a suffix like ` kg` or `%`. Every cell in the column and its **Calculate** total then read
that way, while the value you typed stays plain.

Once a column is marked **Status**, the base can show itself as a **board**: click **Board** in the
strip above the grid and each state becomes a lane, each row a card (the other columns show on the
card, dates as chips).

Click a card (or press `Enter` on it) to move it to another lane, or drag it with the mouse; the move
writes the state back into the table, so switching back to **Table** shows the same data. A board
sourced from a [query base](getting-around.md#query-bases) is read-only.

In the document (when you are not zoomed into it), a base can be **collapsed** to a single line
with the chevron in its header strip, and its **row count capped** (the **Rows** control: All, 5,
10 or 20) so a long base does not stretch the page. The base's bullet menu carries the same
settings under **View & rows shown**, so everything about a base is also reachable from its one menu.

When rows are hidden, a **Zoom in to see N more** line appears at the bottom; click it (or zoom into
the base) to see everything. Collapse and the cap only apply in the document; a zoomed-in base always
shows in full.

**Cards** is the third view: every row becomes a card in a grid, with the first column as the title
and images as covers. A column of `{pick | one | of these}` pills becomes a deck of generative cards,
each re-rollable with a click.

Cards are **editable**: click a field to type in it, drag a card to reorder it, **New card** at the
end adds one, and a card's own menu inserts one before or after, moves it or deletes it (a query
base's cards, like its board, stay read-only).

With a **Date** column, the **Calendar** view places each row on a month grid; rows without a date
are counted below it, and the month arrows plus **Today** move you around. When a day has
more than three rows, choose **+N more** to see them all. **Show less** folds the day again.

**In a base you can do all of this from the keyboard.** Click into any cell, then:

- Arrow keys **move between cells**.
- `Alt` with an arrow **moves the whole column or row**: `Alt+Left` / `Alt+Right` slides the column,
  `Alt+Up` / `Alt+Down` slides the row (the header stays put).
- `Alt+Shift` with an arrow **inserts** a column or row on the side the arrow points (`Alt+Shift+Right`
  adds a column to the right, `Alt+Shift+Down` a row below).
- `Alt+R` **cycles the column role** (Plain, Status, Date, Number), the keyboard path to the **Show as**
  roles above.
- `Alt+,` and `Alt+.` (the `<` and `>` keys) **narrow and widen** the focused column.
- On a **board**, focus a card and press `Alt+Left` / `Alt+Right` to move it between lanes.

A column's menu can also **sort the rows** (ascending or descending): the sort writes the new
order into the table itself, and one undo restores the old order. The menu names the reading it is
about to use, and the message afterwards names the one it used, because "Ascending" on its own does
not tell you whether 100 lands above or below 3.

A column you set to **Number** sorts numerically, a **Date** column by date, and a **Status** column
by your sequence's own state order. A column you have given no role is read from its own values: when
every filled cell is a number it sorts as numbers, the same way Calculate totals it, and one word
anywhere in the column sorts the whole column A to Z. Blank cells always sink to the bottom.

A base is never a trap: the base's own menu has **Convert to text**, which turns it back into a plain
Markdown table in the same point (the reverse of turning a table into a base).

You get a normal, freeform table you can edit as text, delete, or rewrite as prose. Formulas and pill
values come along, and one undo restores the base if you change your mind. A structure is always one
*optional* way to hold your work, never the only way.

On **touch**, press and hold a column header (or tap the small arrow at its right edge) to open
the column menu; the base's bullet menu lists the same thing under **Column options**, so every
column operation (Calculate, formulas, Show as, sorting, widths) works by finger too.

Deleting a column or row stays in the column menu (open it with `Shift+F10` on a cell), so a stray
keystroke never destroys data. That same cell menu also lists the focused cell's **pill actions**:
a cell holding a `{2d6}` pill shows Re-roll, Edit and Freeze rows there, since a focused cell shows
the `{…}` source with nothing to click.

### Formulas and totals in a base

Total a cost column, multiply a quantity by a unit price all the way down or put a grand total under
the table.

**Calculate adds a total row.** Click the arrow on a column's header to open its menu, or press
`Shift+F10` on one of its cells, then pick **Calculate** for **Sum**, **Average**, **Count**, **Min**
or **Max**. A footer row appears with the total, labeled with the kind you picked, and it keeps
itself current as you edit the cells; **Calculate** then **None** takes it away again.

**Formulas fill cells for you.** The same menu's formula rows go further. A **Column formula** fills
every data row of that column from one recipe, and a **Cell formula** does a single cell and wins
over the column's, so one hand-set answer can sit inside a computed column. **Cell formula** is
listed only when you opened the menu on a cell rather than the header, and either dialog asks for
the expression alone, since the target is already the column or cell you opened it on.

A cell a formula targets becomes computed: it shows the answer, refreshes itself and no longer takes
typing. Aim one at a column you want the app to fill rather than one you have already written in.
A spreadsheet-style `=$1*$2` typed straight into a cell is only text.

Both Calculate and formulas are for a base you author: a query base's rows come from your points, so
it has no column menu of its own.

**The recipe lives under the table.** Every formula is kept on a `#+TBLFM:` line under the table,
hidden when the base renders. The bullet menu's **Edit as Markdown** opens the base as its pipe text,
recipe line included, when you want to write or read several formulas at once, and **Copy with
formulas** copies the table plus its recipe line to paste into another base.

Formulas point at cells the way a spreadsheet does:

| You write | It means |
|---|---|
| `$3` | the third column of the row being computed |
| `@2$3` | one exact cell (row 1 is the header, so `@2` is the first data row) |
| `@-1` | the row above the one being computed |
| `@>` | the last row |
| `@2$1..@>$3` | a range, to feed `vsum`, `vmean`, `vmax`, `vmin`, `vcount` or `vmedian` |

```
$3=$1*$2
@4$2=@2$2+@3$2
@>$2=vsum(@2$2..@-1$2)
```

The first is a column formula (quantity times unit price, every row), the second a cell formula
(one cell, from two others) and the third the shape **Calculate** writes: total the data rows into
the footer. A total you write by hand should end at `@-1` rather than `@>`, since a Calculate footer
is itself the last row. Everything else is the same math the rest of the app speaks, so units,
dates, functions and variables all work inside a formula (see [Computing numbers](computing-numbers.md)).

**A formula that cannot be worked out says why**, in the cell, instead of a number:

- `#ERR (loops on itself)`: the cell ends up feeding itself, which is what a hand-written total whose
  range reaches `@>` does.
- `#ERR (another cell)`: the cell is built on one that already failed, so fixing the first brings the
  rest back.
- `#ERR (bad ref)`: the formula names something the document does not carry.
- `#ERR (non-numeric)`: a cell the formula reads, or one inside its range, holds a word rather than
  a number. A blank cell is skipped in a range and reads as 0 elsewhere; a word never is.

## Footnotes, links and images

Annotate a claim without cluttering the main text, link out to a source or embed an image.
Footnotes are useful for research notes and annotated reading: the mark stays small while the note
stays out of the way.

Type **`@`** and choose **Footnote**, **Cite footnote**, **Link** or **Image**. (For links *between
points* in your own document, see [Links and references](links-and-references.md#linking-points)
instead.)

To cite one source more than once, choose **Cite footnote** and pick the note you already wrote.
Open the **File menu** and choose **Footnotes** to see every footnote in the document with how many
times each is used; from there you can jump to one, copy its link to cite it again, or delete one
nothing points at.

A footnote mark you added but never wrote is shown in muted ink with a dotted underline, so you can
see at a glance which ones are still waiting. Those unfinished marks are **left out of an exported
copy** rather than printed as stray brackets in the middle of your sentence, and the export tells you
how many it left out.

### Pictures from the web

A picture kept beside your document always shows. A picture at a web address does not, until you say
so. Loading one would tell the site hosting it what you are reading, so a new document starts with web
images **off**: in place of the picture you get a small placeholder reading **"Click to allow web
images"**.

Activate it, by clicking or by tabbing to it and pressing `Enter`, and you are asked once whether to
allow web images in this document. Allow them and every web picture in it loads from then on.

The same switch sits in the **File** menu under **Settings**, as **Web images**, so you can turn it
back off and the document is private again. It is a per-document choice: allowing pictures in one
document does not allow them anywhere else. If you insert a web image while they are off, you are
asked right then rather than being left with a placeholder you did not expect.

### Image size

An image sits inside the reading column by default. Put a size in quotes after the address to
change that, or pick one from the **Width** and **Scale** menus on `@` then **Image**:

| Written | Result |
|---|---|
| `![alt](url)` | The reading column, the default |
| `![alt](url "point")` | The reading column, said out loud |
| `![alt](url "wide")` or `"3/4"` | Three quarters of the window |
| `![alt](url "full")` | The full width of the window |
| `![alt](url "50%")` | Half as wide as the text |
| `![alt](url "wide 150%")` | Half again as wide as the text, up to three quarters of the window |

The size word sets how far the image is allowed to grow and the percentage sets how wide it
actually is, so a percentage on its own is capped by the column: `"150%"` alone looks unchanged,
and `"wide 150%"` is the one that gets bigger. Anything up to `100%` always works. Whichever you
pick, the image is centred on the window, at any indent level.

The quotes are the ordinary Markdown title field, so a caption still works. The size is read only
when **everything** inside the quotes is size words: `"full"` resizes, `"full moon"` stays a
caption and shows as a tooltip. Capitals count as a caption too, so `"Full"` is a label, not a
size. Cards and table cells keep their own sizing and ignore all of this.

## Per-point notes

Tuck a bit of context under any point without cluttering the line: a source, a reminder, a caption
or a few sentences of background. The note sits below the point as a quiet plain-text block you click
to edit in place. Press `Enter` for a line break, `Esc` or click away to save, and clearing all the
text removes it.

Open a point's menu and choose **Add note** (or **Edit note** if it already has one), or type `/note`
to start or open the note without leaving the keyboard. Notes are searched along with the rest of your
document, and you can hide them all with the **notes button** in the toolbar; a small mark stays on each
noted point so you can click to peek.

---

**Next:** [Getting around](getting-around.md), [Tasks and organizing](tasks-and-organizing.md), or
the live pills in [Generating text](generating-text.md) and [Computing numbers](computing-numbers.md).

**Back to:** [the guide](README.md).
