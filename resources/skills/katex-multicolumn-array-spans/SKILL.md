---
name: katex-multicolumn-array-spans
description: Using \multicolumn and column spans in KaTeX array/tabular environments — supported syntax, alignment/border spec rules, span-count math, unsupported \multirow, and common "Too many columns" errors. Use when rendering tables with merged cells in KaTeX, building math-mode tables, or fixing KaTeX parse errors around arrays.
license: MIT
metadata:
  category: library
  language: latex
---

# KaTeX Multicolumn & Array Spans

## Supported syntax

KaTeX supports `\multicolumn{ncols}{pos}{content}` inside `array`, `tabular`,
and related environments:

```latex
\begin{array}{|c|c|c|}
\hline
\multicolumn{2}{|c|}{\text{Merged Header}} & C \\
\hline
a & b & c \\
\hline
\end{array}
```

### The `pos` argument

- Alignment chars: `l`, `c`, `r` — exactly **one** required.
- Vertical borders: `|` may prefix/suffix the alignment (`{|c|}`).
- Double rules `||` are accepted.
- Anything else (e.g. `@{}`, custom colortbl specifiers) throws
  `ParseError`.

## Span-count math (the #1 error source)

A row's cell count must equal the environment's column count, counting a
`\multicolumn{n}` as exactly `n` cells:

```latex
% {array}{ccc} = 3 columns
a & b & c                                  % OK: 3 cells
\multicolumn{3}{c}{Full}                   % OK: 3 cells via one span
\multicolumn{2}{c}{X} & Y                  % OK: 2 + 1 = 3
\multicolumn{2}{c}{X}                      % ERROR: Too many columns? No — too FEW
X & \multicolumn{2}{c}{Y}                  % ERROR: "Too many math in a row" if X+span > cols
```

KaTeX error strings to recognize:
- `Too many columns left in row` — spans overshoot the column total.
- Misaligned rows render without error but look broken — count manually.

## Not supported

- `\multirow` — vertical spans do not exist in KaTeX. Fake it with an empty
  adjacent cell or render the table as HTML instead.
- `\cline{i-j}`, partial horizontal rules within rows.
- `colortbl`/`\cellcolor` — no per-cell background.

## Practical tips

1. **Headers:** wrap text in `\text{}`; raw words in math mode get italicized
   letter-by-letter with dropped spaces.
2. **Borders through spans:** the `pos` argument controls which borders draw at
   the span's edges — `{|c|}` keeps outer rules continuous across the merge;
   omitting them leaves gaps.
3. **Nested content:** any valid math works inside `content` (fractions,
   `\begin{matrix}`, etc.), but nested `array` column specs are independent of
   the outer one.
4. **Testing:** render edge rows in isolation first — KaTeX errors point at the
   whole environment, not the offending cell.
