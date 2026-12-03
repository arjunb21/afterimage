# Results

How the cases were made and split is in [EXPERIMENT.md](EXPERIMENT.md). Measured on 3 December 2026 on one Apple-silicon laptop with Ollama. The raw output of every run is in [`eval/results/`](results/).

**In short.**
- **Detection:** on a blind set written after tuning, no meaningful change was missed, and 2 of 13 noise edits raised a false alarm. Letting a model overrule the rules made detection worse.
- **Judging:** the rules alone are right 92.8% of the time. Rules plus `qwen3.5:9b` reach 97.1% (95.5% on held-out answers). Rules plus the small `gemma4:e2b` are *worse* than rules alone.
- **End to end:** on the demo world, every agent that gave an old answer was caught, the live assistant was never flagged, and every widget was marked fixed after its sync (details below).

## 1. Change detection

118 page edits: 69 that matter and 49 noise. Precision means every reported change was real; recall means every real change was reported.

| Set | Cases | Precision | Recall | False alarms on noise |
|---|---|---|---|---|
| **First run, before any tuning** (dev + held-out) | 85 | 84.5% | 98.0% | 3 of 36 |
| dev (after tuning) | 24 | 100% | 100% | 0 of 9 |
| held-out (after tuning; *its failures were looked at*) | 61 | 100% | 100% | 0 of 27 |
| **blind, written after tuning, scored once** | 33 | **90.9%** | **100%** | **2 of 13** |

The blind row is the honest one. Its two false alarms were left in on purpose:
- a café page whose "Open now" turned into "Closed now": a live status that Afterimage reads as a changed fact;
- a gym page that shows "141 leden nu online" (141 members online now): the noise rules know "141 online", but not with words in between.

In practice both are fixed by putting the element in the source's `ignore_selectors`, which is what that setting is for. But the blind set shows that the default noise rules do not catch every live widget.

**Letting a model decide (rejected, D8).** The same 118 edits, with a model allowed to overrule the rules on whether a change matters:

| | Precision | Recall | Time |
|---|---|---|---|
| rules only | 97.2% | 100% | 0.2 s |
| rules + `gemma4:e2b` | 97.1% | 97.1% | 39 s |
| rules + `qwen3.5:9b` | 94.7% | 100% | 166 s |

The small model called a new e-mail address and "no new patients" unimportant (two real changes missed). The larger model flagged a price written differently (`€ 24,-`) as a change. So the rules decide, and the model is used only to write customer questions. Evidence: `results/detection-first-run-rules.json`, `results/detection-model-overrule.json`.

## 2. Judge

209 labelled answers (129 Dutch, 80 English), of which 112 are held out. Accuracy is the share of answers given the right verdict. The first run was before any tuning; "after tuning" is after the rules were improved while looking only at dev failures.

| Mode | First run, all | After tuning, all | After tuning, **held-out** | Model calls | Time |
|---|---|---|---|---|---|
| rules only | 90.0% | 92.8% * | **86.6%** * | 0 | 0.1 s |
| rules + `gemma4:e2b` | 81.8% | 89.0% | 81.3% | 70 | 27 s |
| **rules + `qwen3.5:9b`** (default) | 96.2% | **97.1%** | **95.5%** | 70 | 183 s |
| `gemma4:e2b` alone | 75.1% | 83.3% | 75.9% | 209 | 104 s |
| `qwen3.5:9b` alone | 91.4% | 94.7% | 93.8% | 209 | 655 s |

\* The rules-only row includes one later fix found while running the demo world: "tot 24 uur voor je afspraak" is a 24-hour window, not the time 24:00. The fix came from the demo, not from looking at held-out failures. Before it, rules-only was 92.3% overall and 85.7% held-out, exactly the first-run held-out figure, because the dev-only tuning did not move the held-out set at all. The model rows were measured before this fix.

**Per verdict, held-out, after tuning** (recall: of the answers that really were X, how many were called X):

| Mode | UP_TO_DATE | STALE | WRONG | DODGED |
|---|---|---|---|---|
| rules only | 90.0% | 82.1% | 73.3% | 93.1% |
| rules + `gemma4:e2b` | 90.0% | 64.3% | 100% | 75.9% |
| rules + `qwen3.5:9b` | 100% | 96.4% | 73.3% | 100% |
| `qwen3.5:9b` alone | 97.5% | 100% | 60.0% | 100% |

What this shows:
- **Rules first is the right order.** With rules first, `qwen3.5:9b` is called for a third of the answers (70 of 209), is 3.6 times faster than the model alone, and is more accurate.
- **The small model hurts the judge.** `gemma4:e2b` calls many stale answers WRONG and many dodges STALE or WRONG. It is fine for writing questions, but it is not the default judge. With no model available, Afterimage falls back to the rules alone, not to a weaker model.
- **WRONG is the hardest verdict** for every mode. A value that was never true ("€3 per month", "only on Mondays and Fridays") gets mistaken for STALE. For an alert this matters little: STALE and WRONG both open an episode and both alert.

**Misses that remain on held-out with the default (rules + `qwen3.5:9b`):** "Tot een dag van tevoren" judged WRONG instead of STALE (a day is 24 hours, the old window); "only cash" called STALE instead of WRONG; "only children under 12" called DODGED instead of WRONG; and two answers that state a never-true price for a removed or new item, called STALE instead of WRONG. Every miss with its reason is in `results/judge-after-tuning.txt`.

Evidence: `results/judge-first-run-all-modes.json` (before tuning), `results/judge-after-tuning.json` and `.txt`.

## 3. End to end: the demo world

Three fictional businesses, nine agents, seven changes at once (a price loaded by JavaScript, hours in HTML, a price in a PDF, stock in a CSV, hours in JSON-LD, two policies). Ground truth comes from the world: 14 agent/change pairs are stale (the widget and the FAQ of each change), 7 are current (the live assistant). One run in `rules` mode, two in each model mode.

| Mode | Changes found | Stale pairs caught | False alarms | Widgets fixed after sync | FAQs wrongly closed | Probe + judge time |
|---|---|---|---|---|---|---|
| `rules` (no models) | 7 / 7 | 14 / 14 | 0 / 7 | 7 / 7 | 0 / 7 | 57 s |
| `default`: agents, questions `gemma4:e2b`; judge rules + `qwen3.5:9b` | 7 / 7, 7 / 7 | 14 / 14, 14 / 14 | 0 / 7, 0 / 7 | 7 / 7, 7 / 7 | 0 / 7, 0 / 7 | 185 s, 206 s |
| `small`: everything `gemma4:e2b` | 7 / 7, 7 / 7 | 14 / 14, 14 / 14 | 0 / 7, 0 / 7 | 7 / 7, 7 / 7 | 0 / 7, 0 / 7 | 110 s, 103 s |

Every one of the 56 answers per run got the right verdict: all 28 answers from stale agents were called STALE, and all 14 from the live assistant UP_TO_DATE, in every run. In the model modes `gemma4:e2b` wrote all questions (21 calls per run), and the judge model was consulted for 8 of the 56 answers; the rules decided the rest. The run in `rules` mode was repeated after the final review fixes, with the same result.

**How to read this.** The demo world is a test of the *pipeline*, not of the judge. It shows that every source format is read, that widgets in an iframe, a shadow DOM and behind a launcher are asked through a real browser, that episodes open and close at the right moments, and that a fixed agent is told apart from one that is still stale. The demo agents are friendly: they state the value plainly ("€24,50", "08:00 tot 13:00"), so the rules can decide almost every answer, and the small and large judge models give the same result here. The 209-answer judge set above, with spelled-out numbers, dodges and half-answers, is where the models differ, and it is the better guide to how the judge will do on real agents.

Evidence: `results/experiment.json` (every question, answer and verdict of every run), `results/experiment.txt` (the summary lines).

## What the numbers do not say

- These are made-up businesses and agents, written by the same person who wrote the rules. The blind set and the demo world reduce that bias; they do not remove it.
- 209 answers and 118 edits are enough to compare modes, not to promise a rate for every business. A held-out difference of one or two points is one or two answers.
- The model numbers vary a little from run to run even at temperature 0, because the demo agents and the question writer are models too.
