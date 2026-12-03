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
