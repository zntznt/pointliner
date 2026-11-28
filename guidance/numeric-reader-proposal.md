# One numeric reader

Status: slice 1 shipped (#1733). Pairs with the adversarial input tables (#1734).

## Problem

"Is this text a number, and which number" was answered by at least eight readers. They disagreed,
and each disagreement was found by a user and fixed one reader at a time (#809, #1693, #1672,
#1706, #1699). Source: `guidance/engineering-evaluation-2026-11.md`, "The three changes that would
most reduce future cost" #1.

## Survey (before #1733)

| Reader | Used by | Read as | Disagreed on |
|---|---|---|---|
| `cellNum` | base Calculate, Sort gate, inferred sort | `parseDuration`, then `parseFloat(importCellValue(s))` | `10 gold`, `10/12/2024`, `2024-10-12` read as 10 or 2024 (a prefix); `1,2` and `1.000,5` as 1; `0x10` as 0; `Infinity` and a 400-digit string as Infinity |
| `propScalar` | property totals, checks, `rowPropVars` | strict grouping, `Number()`, `parseDuration`, `parseDueDate` | `$5`, `-$5`, `€7`, `12%` not numbers; `0x10` read as 16 |
| `nodePropVars` | property as a formula variable | `Number()`, `parseDuration`, `parseDueDate` | `1,000` and `$5` not numbers, so `sum(cost)` totalled what `{= cost * 2}` called a bad ref |
| `nudgeSumKey` | the "+ Total" tip | `Number()`, `parseDuration` | `1,000` earned no tip |
| `inferPropType` | column type of a table view | `isFinite(Number())`, `parseDuration` | `1,000`, `$5` columns typed as text |
| search `key:>N` | `termMatchesNode` | `parseDuration ?? Number()` | `1,000` skipped; a blank value read as 0, so `x:<5` matched it |
| `mtSortOrder`, `number` role | base Sort with a role | `Number()` | `$5`, `1,000`, `1:15` sank as blanks |
| `importCellValue` | delimited import | its own regex, strips `$ , %` | `1e-11` left alone (fine) but a private copy of the grammar |
| `csvCell` | CSV injection guard | `Number()` | `-$5`, `-0:30`, `-1,000` defused with a leading `'` |

Left alone on purpose:

- **`evalMath`'s literals.** A formula is syntax: `1,000` there is two arguments and `c?1:30` a
  ternary (`guidance/duration-proposal.md`). The core reads VALUES, never formulas.
- **Dates.** A date is not a number. `propScalar` and `nodePropVars` still ask `parseDueDate` AFTER
  the core, so a date property keeps aggregating as its epoch-day. A slash date is never a fraction
  (#1699, `propFormulaValue`).
- **Display.** `mtCellHtml` formats a `number`-role cell only when `Number()` reads it, so `$5` and
  `12%` keep their symbol on screen; they sort as 5 and 12.
- **Generated values** (a frozen pick, a variable-base cell projection). Their text comes from
  the engines, not a person typing a value; a later slice if a panel finds one.

## The core

`readNumber(raw)`: pure, DOM-free, `null` when the text is not a number. It invents no syntax
(P5, UXP-20); it only unifies shapes the app already accepted somewhere:

- a plain decimal in `Number()`'s grammar, digits only: `-3`, `+5`, `.5`, `5.`, `1e-11`
  (never `0x10`, `0b1`, `Infinity`, `NaN`, or an overflow to Infinity);
- strict thousands grouping, `1,000` and `1,000,000.25` (never `1,2`; never the European `1.000,5`,
  which nothing here ever accepted);
- one leading currency sign, `$ € £ ¥`, after an optional sign: `-$5` (import's shape);
- a trailing `%` read as its number, `12%` is 12 (import and cells always read it so);
- an h:mm or h:mm:ss duration as decimal hours, by `parseDuration`.

Every caller in the table above now asks it. `cellNum` is gone; its call sites call the core.

## What a user sees change

- A base cell `10 gold`, `10/12/2024` or `2024-10-12` is no longer the number 10 or 2024. Calculate
  skips it like any other word (the Org convention for a non-number in a range), and a column
  holding one sorts as text, not by its first digits.
- A property `$5`, `-$5`, `€7` or `12%` now totals, compares, sorts and computes as a variable.
- A property `1,000` now works as a formula variable (`{= cost * 2}`) and in the "+ Total" tip and
  table view column type, as it already did in `sum(cost)`.
- A property `0x10` is no longer 16; a cell `Infinity` or a 400-digit cell is no longer Infinity.
- Search `x:<5` no longer matches a point whose `x` is blank.
- A base Sort with a `number` role orders `$5`, `1,000` and `1:15` as numbers.
- CSV export writes `-$5`, `-1,000` and `-0:30` as they are, without the formula-guard `'`.

## Tests

One adversarial input table (`NUM_TABLE` in `tests/test.mjs`) of awkward inputs and their reading,
asserted for the core and, through it, for every migrated reader: property totals, formula
variables, search, Calculate, Sort with a role, the Sort gate, column type, import, and a CSV export
then import round trip. Mutants in `tests/mutants.json` prove the core's guards and each reader's
migration can fail.

## Slices

1. Core, table, every value reader above (#1733). Shipped.
2. Adversarial tables for the other pure cores: maths, dice, CSV, Markdown (#1734).
3. If a panel finds one: the generated-value readers listed under "Left alone".
