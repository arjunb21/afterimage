---
version: 1
slug: "src-dashboard-public-index-html"
primary_target: "src/dashboard/public/index.html"
related_targets: ["src/dashboard/public/app.js","src/dashboard/public/style.css"]
---

# Dashboard (src/dashboard/public)

Mode: Operate. Audience: agency operator arriving from an alert; job: see which client's agent gives an old answer, since when, and the evidence. Secondary: explain it to the business owner. Constraints: read-only, strict CSP (no inline script/style, no external fonts or CDNs), works offline on localhost, WCAG 2.2 AA, verdicts never by colour alone.

Grounded list (by resonance): 1 shop-window price sticker stuck over the old price; 2 rail departure board with delay minutes; 3 Dutch modernist information design (systematic grid, one committed field colour, lowercase-ish sans, numerals as the image); 4 printed manual errata slip; 5 weather-warning colour codes; 6 municipal notice board; 7 darkroom double exposure (literal, rut). Roll assigned #3. Decision page not served: the owner asked for fully autonomous work; assigned direction taken unattended.

Challenger verdicts: zoo guide map declined (kept: colour fields own whole regions, so the shell is a committed field, not grey); acetate manual tab board declined (kept: one division per client in a stepped rail, the current one extends into the board); monochrome product marketing declined (kept: every claim sits beside its proof, so every verdict sits beside question and answer); boarding pass + gate board competitive (kept: a changed row stays lit until it is fixed, rows ranked by time); orienteering map declined (kept: one hue reserved for the active layer, here stale time, used nowhere else); split-flap board declined (kept: rows are live entities, columns never move).

## Direction contract
THESIS: The dashboard is a timetable of staleness: time an agent has been wrong is the headline, drawn on a strict day grid. It refuses the category default of KPI tiles over a log table.
OWN-WORLD: Cobalt field rail (#123E7C) holding the client divisions; cool paper ground; ink near-black; one reserved stale orange used only for stale time; verdict tags carry a word and a glyph shape, colour third. Grid hairlines, tabular figures, system sans at two weights, no cards-in-cards, no shadows.
STORY: The operator sees which client and agent is stale and for how long, opens a row to read website before/after, question, answer and verdict, and knows whether to fix the agent or check by hand (can't probe).
FIRST VIEWPORT: Left cobalt rail: wordmark, client divisions with open-stale counts. Main: client name and last-check line; "Stale now" rows ranked by duration with old value struck beside new; under it the 14-day afterimage strip, one row per agent, stale intervals as orange bars on the day grid, "now" rule at right.
FORM: Dutch modernist information design, position 3 of 7, seed: 2ef3ce826fc4678ded5ec8acb4bfcc64 reference withheld (seed: none (unavailable)).
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
