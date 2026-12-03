# The demo world

Three **fictional** businesses in the made-up town of Zandhoven, each with a small website and three AI agents. Any likeness to a real business is a coincidence. Everything runs on `127.0.0.1`.

| Business | Website sources | How the chat widget is embedded |
|---|---|---|
| Bakkerij Zoet (bakery), port 4401 | price list **loaded by JavaScript** (`/prijzen`), opening hours (HTML) | in an **iframe** |
| Rijwielhuis De Spaak (bike shop), port 4402 | workshop tariffs (**PDF**), bike stock (**CSV**), opening hours (HTML) | in a **shadow DOM** |
| Tandartspraktijk Lindelaan (dental practice), port 4403 | opening hours (**JSON-LD**), practice policies and tariffs (HTML) | plain, behind a launcher button |

Each business has the three kinds of agent that go stale in different ways:

| Agent | Endpoint | What it knows |
|---|---|---|
| Website widget | `POST /widget/ask` (used by the widget) | a copy of the website from its last **weekly sync** |
| FAQ API | `POST /api/faq` `{ "question": … }` | a FAQ someone wrote **by hand** once |
| Assistant | `POST /v1/chat/completions` (OpenAI-compatible) | the **live** website data, on every question |

With Ollama running, the agents answer with `gemma4:e2b` (set `DEMO_MODEL` to change it). With `--no-llm` they answer deterministically by picking the best matching fact, which is what CI uses.

## Try it
Three terminals, from the repository root:
```bash
npm run demo:world                     # 1. the three websites and their agents
```
```bash
npm run demo:afterimage -- run         # 2. Afterimage, with demo/afterimage.yaml and demo/clients/
```
```bash
npm run demo:afterimage -- dashboard   # 3. the dashboard on http://127.0.0.1:4300
```
Afterimage takes a baseline of every source first. Then change the websites:
```bash
npm run demo:change -- list            # the scenarios
npm run demo:change -- apply zoet-price
npm run demo:change -- apply all
```
Within a minute Afterimage sees the change, asks every agent a few customer questions in Dutch and English, and reports the widget and the FAQ API as stale (the assistant reads the live site, so it stays current). Then fix the agents:
```bash
npm run demo:change -- sync            # the weekly sync: the widgets copy the website again
npm run demo:change -- faq zoet        # someone updates the bakery's FAQ by hand
npm run demo:change -- status          # what each agent knows vs the website
npm run demo:change -- reset           # back to the start
```
At the next re-probe (every 5 minutes in the demo) Afterimage marks those agents fixed and records how long they were stale.

## Scenarios
| Id | Change | Source |
|---|---|---|
| `zoet-price` | Large whipped cream cake €22,00 → €24,50 | price list, loaded by JavaScript |
| `zoet-hours` | Saturday closes at 15:00 instead of 17:00 | HTML |
| `spaak-price` | Small service €49,00 → €59,00 | PDF |
| `spaak-stock` | Pendel 500 e-bike: in stock → sold out | CSV |
| `linde-policy` | New patients: not accepted → welcome | HTML |
| `linde-cancel` | Free cancellation 24 → 48 hours before | HTML |
| `linde-hours` | Friday closes at 13:00 instead of 17:00 | JSON-LD |

The world's state is in `demo/.state/world.json` and Afterimage's data in `demo/.data/`; both are ignored by git. `test/demo-e2e.test.ts` runs this whole story automatically.
