# Design

The Afterimage dashboard (`src/dashboard/public/`). Mode: Operate. Read `PRODUCT.md` for who uses it and why.

## Direction
A **timetable of staleness**, in the manner of Dutch modernist information design: a strict grid, one committed field colour, numerals as the image. How long an agent has been giving an old answer is the headline; everything else is evidence for it. It refuses the category default of KPI tiles above a log table.

## Colour
| Token | Value | Use |
|---|---|---|
| `--cobalt` | `#123E7C` | The rail: the field that holds the client divisions. Also links and the focus ring on paper. |
| `--cobalt-deep` / `--cobalt-line` | `#0C2D5C` / `#2C5596` | Rail hover, rail hairlines. |
| `--rail-ink` / `--rail-muted` | `#EEF3FB` / `#B3C6E6` | Text on cobalt (both ≥ 4.5:1). |
| `--rail-hot` | `#FFB489` | Stale count and focus ring on cobalt. |
| `--paper` / `--paper-sunk` | `#F3F5F8` / `#E9EDF3` | The board; notices and hover. |
| `--ink` / `--ink-2` | `#12161F` / `#434D5F` | Text; secondary text (≥ 7:1 on paper). |
| `--hair` / `--rule` | `#CDD4DF` / `#12161F` | Table hairlines; the 2px rule under section headings. |
| `--stale` | `#B93D0A` | **Reserved** for time an agent has been out of date and the STALE verdict. Nothing decorative uses it. |
| `--current` / `--wrong` / `--dodged` / `--blocked` | `#1D6A48` / `#9C1130` / `#4F5A70` / `#6B4B00` | Verdict and status text. |

Light only: it is opened in an office, by day, from an alert.

## Type
Archivo (variable, self-hosted, SIL OFL in `fonts/OFL.txt`), weights 400 and 600 only. Base 14px/1.45. Tabular figures everywhere (`tnum`), so durations and times line up. Client name 1.85rem/600, section headings 1.05rem/600 over a 2px ink rule, durations 1.35rem/600 in `--stale`. Monospace only for URLs.

## Signature
- **The 14-day strip:** one row per agent on a day grid (thin line at each local midnight, darker on Monday, a 2px "now" rule at the right). Each bar is a stretch of time out of date: orange for an old answer, red for a wrong one. The total sits at the right.
- **Old struck beside new:** every changed fact shows `was <del>old</del> now <ins>new</ins>`, the strike in `--stale`.

## Verdicts are never colour alone
Each verdict and status is a word plus a drawn glyph (12px SVG, 1.6 stroke): filled disc = up to date / answering; half-filled disc = stale; cross = wrong / failing; disc with a bar = dodged; struck square = can't probe; triangle = no answer.

## Components
- **Rail:** wordmark, client list (`aria-current` on the selected client turns it to paper, joining the board), last refresh, "Refresh now", the read-only note. Becomes a horizontal strip under 860px.
- **Tables:** no cards. Header row in 0.78rem/600 `--ink-2`, rows separated by hairlines. Under 860px every table becomes stacked records with the column name in a 7rem gutter (`data-label`).
- **Evidence:** a white panel under the row (the only white surface): website before/after on the left, every question and answer with verdict, reason, confidence, method and screenshot on the right.
- **Notices:** full 1px border, never a side stripe; model fallbacks and refresh errors.

## Rules
- No inline script or style (CSP). Dynamic positions are set through the CSSOM.
- All API values are inserted as text. External links only for `http(s)` URLs, with `rel="noreferrer noopener"`.
- Motion: only the evidence chevron rotates (160ms, ease-out); none with `prefers-reduced-motion`.
- Refresh every 30 s while visible; never move the page under the reader, keep focus and open evidence across refreshes.
- Banned here: eyebrow labels, hero metrics, side-stripe borders, emoji or Unicode icons, gradients, decorative stripes.
