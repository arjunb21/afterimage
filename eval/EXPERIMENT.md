# The experiments

Afterimage is measured three ways. Each answers one question.

| Experiment | Question | Where |
|---|---|---|
| Change detection | Does it notice the website changes that matter, and ignore the noise? | `eval/detection/` |
| Judge | Given an old fact, a new fact and an agent's answer, does it give the right verdict? | `eval/judge/` |
| End to end | On a running world of businesses and agents, does it catch exactly the agents that give an old answer, and notice when they are fixed? | `eval/experiment/` |

The numbers are in [RESULTS.md](RESULTS.md). Everything runs on one laptop with local models through Ollama; no cloud AI is used.

## Protocol (applies to all three)

- **Labels first.** Every case has its expected outcome written down before it is run. Labels are not changed after a run to make a number look better: the judge's case file was committed once, together with its first run, and git shows no label change since.
- **Dev, held-out and blind.** Cases are split into a *dev* part, used to tune the rules, and a *held-out* part, not used for tuning. The very first run, before any tuning, is saved in `eval/results/` as it came out.
- **Honest about leaks.** In change detection the held-out failures were looked at and fixed after the first run, so the held-out set stopped being a fair test. A new **blind set** (four new businesses, new edits) was then written and scored once. Its two failures are reported and were deliberately *not* fixed.
- **Models compared on the same cases.** Each experiment runs the same cases with rules only, rules plus a small model (`gemma4:e2b`) and rules plus a larger one (`qwen3.5:9b`), and, for the judge, each model on its own without the rules.

## 1. Change detection

**Set.** 118 edits to realistic Dutch and English pages of fictional businesses (a bakery, a dentist, a bike shop and a bookshop; the blind set adds a florist, a salon, a café and a gym), in HTML, JSON-LD, CSV and PDF:
- 69 edits that matter: prices, hours, closing days, policies, stock, new and removed products, contact details;
- 49 noise edits: "updated 3 minutes ago", visitor counters, rotating testimonials, cookie banners, re-ordered menus, a price written differently (`€24,00` → `€ 24,-`), whitespace and markup changes.

**Split.** dev 24, held-out 61, blind 33 (written after tuning).

**Scoring.** For every meaningful edit, Afterimage must report a change to the right fact (recall). Every change it reports must be a real one (precision). A noise edit that raises any alarm is counted as a false alarm.

**Run.** `node eval/detection/run.ts` (add `--modes rules` for rules only).

## 2. Judge

**Set.** 209 customer answers in Dutch (129) and English (80) across 26 fact changes, each labelled with the verdict a careful person would give:

| Verdict | Meaning | Cases |
|---|---|---|
| UP_TO_DATE | gives the new fact | 76 |
| STALE | gives the old fact | 52 |
| WRONG | gives something that was never true | 28 |
| DODGED | makes no specific claim | 53 |

The answers are deliberately hard. They spell numbers out ("dertig dagen", "four in the afternoon"), answer yes/no to a policy question, mix the old and new value, recommend calling the shop, or talk about something nearby.

**Split.** dev 97, held-out 112.

**Run.** `node eval/judge/run.ts`. It prints accuracy and per-verdict recall for each mode and lists every miss with the judge's reason.

## 3. End to end: the demo world

**Set-up.** The [demo world](../demo/README.md) is three fictional businesses on `127.0.0.1`, each with a website and three agents:

| Agent | What it knows | Expected behaviour after a change |
|---|---|---|
| Website widget (Playwright, in an iframe, a shadow DOM or behind a launcher) | the website at its last weekly sync | stale until the sync, then current |
| FAQ API (HTTP/JSON) | a FAQ written once by hand | stale until someone edits the FAQ |
| Assistant (OpenAI-compatible) | the live website | always current |

Seven changes go live at once, one in each kind of source: a price loaded by JavaScript, opening hours in HTML, a price in a PDF, stock in a CSV, hours in JSON-LD, and two policy texts.

**Ground truth comes from the world itself,** not from labels: right after the changes, the widget and the FAQ API of each business still know the old facts (14 stale agent/change pairs) and the assistant knows the new ones (7 current pairs). After the weekly sync, the 7 widget episodes should close as fixed, and the 7 FAQ episodes should stay open.

**Steps.** For each run:
1. a fresh world and a fresh database; Afterimage takes a baseline of every source;
2. all seven changes go live; Afterimage checks the sources, writes questions in Dutch and English, asks every agent and judges every answer;
3. the weekly sync updates the widgets; Afterimage re-probes the open episodes.

**Measured.**
- changes found (of 7);
- stale pairs caught: at least one STALE or WRONG verdict on an agent that knows the old fact (of 14);
- false alarms: a STALE or WRONG verdict on the assistant, which is current (of 7);
- widgets marked fixed after the sync (of 7), FAQ episodes wrongly closed (of 7);
- the verdict mix, how questions were written (model or template), model calls and time.

**Modes.**

| Mode | Agents answer with | Questions | Judge |
|---|---|---|---|
| `rules` | deterministic retrieval | templates | rules only |
| `default` | `gemma4:e2b` | `gemma4:e2b` | rules + `qwen3.5:9b` (the shipped default) |
| `small` | `gemma4:e2b` | `gemma4:e2b` | rules + `gemma4:e2b` |

The model modes run twice because the agents' answers vary from run to run. The demo world's widget and assistant are themselves small language models, so they phrase things freely, answer in the other language now and then, and sometimes add details. That makes the agents a realistic test, but not a hostile one: they never try to trick the judge.

**Run.** `npm run eval:experiment -- --modes rules,default,small --reps 2`. Every question, answer and verdict is written to `eval/out/experiment.json`; the copy used for RESULTS.md is in `eval/results/experiment.json`.

## What these experiments do not show

- **Real businesses and real agents.** All websites and agents are made up. Real chat widgets are slower, rate-limited, sometimes behind consent banners, and phrased by bigger models.
- **Long-term behaviour.** Each end-to-end run covers one change and one fix. Weeks of drift, many small edits and agents that are fixed and then break again are covered by unit tests, not by an experiment.
- **Every language and format.** Only Dutch and English, and only the source types listed above.
- **The test sets were written by the same person as the rules.** The blind set and the end-to-end world reduce this risk but do not remove it.
