# Decisions

Each important decision, the alternatives, and why. Written so it can be explained in an interview.

## D1. The name "Afterimage" (no clear clash)
- **Decided:** keep the name. An afterimage is what you still see after the real thing has changed, which is exactly what a stale AI agent does.
- **Checked (2026-12-03):** npm's unscoped `afterimage` is a 2022 lazy-loading image package (v0.0.2, abandoned). GitHub has unrelated projects: a Python dataset generator for LLM training data, Unity and Vim plugins, and the AfterImage feature extractor inside the Kitsune intrusion-detection paper. None watches AI agents. `github.com/arjunb21/afterimage` was free.
- **Rejected:** renaming up front. A clash would matter if this were published to npm under the bare name; it is not (the package is `private`, run from the repo or Docker).

## D2. TypeScript on Node with no build step
- **Decided:** Node 24+/26 runs the `.ts` files directly (type stripping). `tsc` only type-checks.
- **Why:** one less moving part for an agency running it 24/7, the same setup as Poortwachter (my second project), and stack traces point at the real source lines.
- **Rejected:** a bundler or `tsc` build output (an extra step to forget on the server); plain JavaScript (loses the type safety that the config and database layers lean on).

## D3. One deterministic value normaliser shared by change detection and the judge
- **Decided:** `src/normalise/values.ts` turns Dutch and English values into canonical keys: `€24,00`, `24 euro` and `twenty-four euros` all become `money:24.00`; `14.00 uur`, `14:00` and `2pm` become `time:14:00`; `ma t/m vr` expands to five weekdays.
- **Why:** "did the price change?" and "did the agent give the new price?" are the same question asked of two texts. Using one normaliser for both means a format the detector understands is a format the judge understands. Being deterministic makes it fast, testable (70 table tests) and explainable.
- **Rejected:** asking the LLM to compare values: slower, non-deterministic, and small models are bad at arithmetic-like comparisons ("€24,00" vs "24 euro").
- **Trade-off:** ambiguous inputs are resolved by rules. A bare `14.00` with no hint is a number, not a time; Dutch weekday abbreviations (`zo`, `do`, `ma`) only count when they look like a schedule (`Za. 10:00`), because they are also ordinary words.

## D4. Responsible use is enforced in the config loader and again at the point of use
- **Decided:** every source and agent needs `authorized: true` and an `owner_contact`; anything that looks like a secret (keys named `*password*`/`*token*`/`api_key`, webhook URLs, `user:pass@` URLs) is refused with a message saying which environment variable to use instead; real websites get polite minimum intervals (sources at most every 15 minutes, at least 10 seconds between questions, at most 200 questions per agent per day). Local hosts (`localhost`, `*.test`) may go faster for the demo.
- **Why:** a rule only in the README is a suggestion. Refusing at load time gives a clear error before anything runs; the second check where fetching and probing happen protects against code paths that skip the loader.
- **Rejected:** warnings instead of errors (easy to ignore); allowing inline secrets "for local use" (they end up committed).

## D5. The fetcher never leaves the site it was authorized for
- **Decided:** redirects are followed by hand (at most 5 hops), only within the same site, with a robots.txt check on every hop. Bodies are read with a hard size cap (10 MB) while streaming. In the browser, every request goes through a guard on the whole browser context: images, media and fonts are dropped, a top-level navigation to another site is blocked, popups are closed, and private network addresses (including IPv6 forms that hide an IPv4 address) are blocked unless the authorized URL is itself local. robots.txt that answers 5xx or not at all means "disallow everything" (RFC 9309); a 4xx means "no rules".
- **Why:** `authorized: true` covers one site. An open redirect or a script on that site must not turn Afterimage into a tool that fetches someone else's pages or the server's own internal network (SSRF). Found and fixed in two security-review rounds in Phase 1.
- **Rejected:** `fetch`'s automatic redirects (no robots check per hop, can leave the site); a guard on the page only (popups and workers escape it).
- **Known limit:** in the headless browser the private-address check resolves DNS before the request, so a hostile DNS server could answer differently a moment later (DNS rebinding). The deployment guide recommends an egress firewall in Docker for this. Afterimage's own requests (pages, robots.txt, agent APIs) check the address at connect time since D13.

## D6. Evaluation protocol: dev, held-out and blind sets; first numbers recorded before tuning
- **Decided:** every eval case is tagged `dev` or `heldout`; rules are tuned only while looking at dev failures, and the first-run numbers are saved in `eval/results/` before any tuning. For change detection, a separate blind set on four new businesses was written after tuning and scored once; its failures are reported, not fixed. Labels are frozen before a run. (An earlier version of this note said one e-bike label had been changed before the first run and that the case file recorded it; the case file has no such note and git cannot confirm it, so the claim is withdrawn. Git does show no label change after the first run.) For detection, the held-out failures were looked at after the first run, so the held-out set is no longer blind; the blind set is the honest test.
- **Why:** with hand-written rules it is easy to reach 100% on your own examples. The held-out and blind numbers are the honest ones.
- **Rejected:** a single set tuned until perfect (overfits and proves nothing).

## D7. Noise is masked before comparing, and masking is narrow
- **Decided:** "Last updated 3 December", "2 hours ago", visitor counters, ratings, copyright years, session tokens, cookie banners and ad labels are replaced by placeholders before two versions are compared. Dates are only masked after an "updated/printed/posted" phrase, because "closed on 24 December" is a fact.
- **Why:** noise that reaches the comparison becomes a false alert, and false alerts teach people to ignore the tool.
- **Rejected:** ignoring all dates and numbers (would miss real changes like holiday closures and prices).

## D8. Rules decide whether a change matters; the model only names it
- **Decided:** whether a change is meaningful is decided by deterministic rules (values changed, a negation or policy word changed, a line was added or removed under a fact heading). The local model is only asked to name the entity and attribute in plain words ("large cake", "price") so questions read naturally. The model's answer is only used when it is grounded in the page text.
- **Why (measured):** letting the model overrule the rules made both models worse on the held-out set. `gemma4:e2b` dropped recall to 97.1% (it called a new e-mail address and "no new patients" unimportant); `qwen3.5:9b` dropped precision to 94.7% (it flagged a price re-format and a salon price written differently as changes). Rules alone: 100% precision and recall on the tuned set. Evidence: `eval/results/detection-model-overrule.json`.
- **Rejected:** model-decides (worse and 40–170 s slower per run); no model at all (questions about "row 3 of the price table" read badly).

## D9. The judge is rules first; the default judge model is `qwen3.5:9b`, chosen by measurement
- **Decided:** every answer is judged by deterministic rules first (the same value normaliser as D3: does the answer contain the new value, the old value, another value, or none). The local model is asked only when the rules are unsure (about a third of the answers). The default judge model is `qwen3.5:9b`; questions and fact naming stay on the small `gemma4:e2b`. If the judge model is not installed, Afterimage falls back to rules alone and says so at start-up and on the dashboard.
- **Why (measured on 209 labelled Dutch and English answers, 112 of them held out):** rules alone 92.3% overall, 85.7% held-out. Rules + `qwen3.5:9b`: 97.1% overall, 95.5% held-out. Rules + `gemma4:e2b`: 89.0% overall, 81.3% held-out, so the small model makes the judge *worse* than no model. Model only, no rules: `gemma4:e2b` 83.3% / 75.9%; `qwen3.5:9b` 94.7% / 93.8% and 3.6× slower than rules + model (655 s vs 183 s), with WRONG recall down to 60% held-out. Evidence: `eval/results/judge-first-run-all-modes.json` (before tuning) and `eval/results/judge-after-tuning.json`.
- **Rejected:** the model decides everything (slower, and worse for the small model); `gemma4:e2b` as judge because it is already loaded (measurably worse than rules); rules only (misses nuance such as "we only take children under 12 now").
- **Trade-off:** `qwen3.5:9b` is about 7× slower (183 s vs 27 s for the whole set) and needs ~7 GB of memory. On a small server, set `judge: ""` to use rules only; that is still 92%.

## D10. Code review fixes in Phase 2 and the dashboard
- **Decided:** fixes from the Phase 2 security and code reviews: secrets read for probing are refused if they contain control characters and are removed from every error text; a widget probe checks that the page is still on the authorized site before answering; Teams alerts escape Markdown so an agent's answer cannot render as a link; leftover questions about a closed episode do not reopen it.
- **Why:** an agent's answer is untrusted text written by a system we do not control. It flows into alerts, the database and the dashboard, so it is escaped for each place it goes.

## D11. The dashboard is read-only, local and script-safe
- **Decided:** the dashboard only has GET routes, listens on 127.0.0.1, and refuses to start on any other address without a token. It is plain HTML, CSS and one script, served with a strict Content Security Policy (no inline code, nothing from other sites; the Archivo font is self-hosted). Every value from the database is inserted as text, never as HTML. Design: a timetable of staleness (see `DESIGN.md`): how long an agent has been out of date is the headline, drawn on a 14-day strip.
- **Why:** answers in the database come from agents and websites, so they are untrusted. A dashboard that could change settings would need logins, roles and CSRF protection; a read-only one does not.
- **Rejected:** a React/Vite build (a build step and many dependencies for six tables); KPI tiles over a log table (hides the one thing that matters: which agent, since when).

## D12. Phase 3 and 4 review: fixed, and what was checked
- **Reviewed:** dashboard, CLI and wiring, Docker files, demo world, and the normaliser and question changes the demo prompted. No XSS, path traversal, SSRF or secret leaks were found.
- **Fixed:**
  - the dashboard accepts any one valid credential (a reverse proxy's own Basic header and a stale cookie no longer lock people out) and answers malformed credentials with 401 instead of a server error;
  - "tot 17 uur voor het ophalen" stays a closing time; only "N uur voor je afspraak / van tevoren" is a cancellation window;
  - `afterimage init` writes `authorized: false`, so an unedited template fails validation;
  - the dashboard no longer probes Ollama (no false "model unreachable" notice), shuts down cleanly on `docker stop` (`init: true`) and prints broken client files;
  - the dashboard keeps the client on screen across refreshes and never loses a client switch made during a refresh;
  - the demo server rejects non-JSON posts, resolves asset paths with `relative()`, and survives a corrupt state file.
- **Checked, not changed:** Chromium in the hardened container. Playwright launches Chromium without its own sandbox by default, and the container is the sandbox (non-root, read-only, no capabilities). A CI step now launches Chromium under exactly those flags, so a change in that default would fail the build.

## D13. Final review: fixed, and what was left as a known limit
- **Decided (fixed, each with a test written first):**
  - *Private addresses on plain requests.* Page fetches, robots.txt and the HTTP/OpenAI agent calls had no private-network check at all; only the headless browser had one. They now go through one guarded `fetch` (undici, now a direct dependency) whose DNS lookup refuses private, loopback and link-local addresses at the moment of connecting, which also closes DNS rebinding for these requests. Exempt only when the authorized URL is itself private (the demo world, an intranet).
  - *Walls on website sources.* A page that is only a login form or a CAPTCHA (short pages only, so a login box in a shop's header is fine), or a 401/403, is now reported as unreadable, and nothing from it is stored. Before, a login page would have been saved and diffed into bogus "changes". The wall patterns are shared with the widget prober.
  - *`afterimage run` refuses to start if any client file is invalid.* Before, the bad file was skipped and the others ran.
  - *A superseded episode could reopen.* A re-probe queued for an old change ran after a newer change had superseded it, reopened the episode, and then could never close. Leftover answers about superseded episodes are now kept as evidence only.
  - *A summary sent by hand suppressed the scheduled daily summary* for that day. It now has its own alert kind.
  - *Same site no longer allows https to http.*
  - *The experiment's denominators* are now what the world says should happen (14, 7, 7), so a missed change lowers the score instead of shrinking the denominator. The published runs found all 7 changes, so their numbers are the same either way.
  - *Docker:* the dashboard container gets only its token, not the whole `.env`.
- **Left as known limits (judgement calls):** an alert is claimed before it is sent, so if every channel fails (beyond 3 retries) that alert is not retried; the console line and the daily summary still show the open episode. With no judge model, a low-confidence rules verdict can open an episode. Re-probes need a stored stale answer, so an episode stale for longer than `answers_days` stops being re-probed. Error-alert keys use the UTC date.
- **Why:** these came from the final independent security and code reviews. Fixing the first two closes the gap between what the README promised ("requests to private networks are refused", "walls never bypassed") and what the code did for website sources.


## D14. Fact names: the page's own name wins over the model's
- **Decided:** the local model may rename a fact only when its name adds something to the rules' name. Words that name a property ("prijs", "status", "policy", "openingstijden") are stripped from the model's name. The rules' name is kept when it comes from the page's own structure (a CSV key column, a term, a JSON-LD name), when the model's name only repeats it, and always for opening hours, where the rules name the business.
- **Why:** the live demo showed labels such as "price of Slagroomtaart prijs", "product availability of Pendel 500 status" and "opening hours (sat) of Openingstijden" in alerts and on the dashboard, where the rules alone had "Slagroomtaart groot", "Pendel 500" and "Bakkerij Zoet". A first fix that only compared names gave "stock status of bike" for the e-bike, which is why names from the page's structure are now never replaced. The model still names lines the rules could only label by a heading, and its attribute names ("cancellation window") stay. Checked with the real model on the demo world: all seven labels clean, and the detection eval is identical with and without the model.
- **Rejected:** only telling the model in the prompt not to add the property (it still does sometimes); dropping model naming altogether (headings such as "Tarieven 2026" make poor names).
