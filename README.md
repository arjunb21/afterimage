# Afterimage

**Catches AI agents that keep giving customers the old answer after a business changes its prices, hours or policies.**

A bakery raises the price of its large cake from €22,00 to €24,50. The website is updated. The chat widget on the website learned the prices last week, so it keeps telling customers €22,00, and nobody notices until a customer complains. Afterimage notices within minutes: it watches the business's own website, sees the change, asks each of the business's AI agents a customer question in Dutch and English, judges the answer, and alerts until the agent is fixed, recording how long it gave the old answer.

It tests agents **from the outside, like a customer**, against the business's own website as the source of truth. It needs no access to the agents' internals and uses only local AI models (Ollama).

![The Afterimage dashboard for a fictional dental practice: three FAQ answers out of date after the website changed, the website chat already fixed, and a 14-day strip of stale time per agent](docs/dashboard.png)

## How it works

```mermaid
flowchart LR
  subgraph Watch
    S[Website sources<br/>HTML, JavaScript pages,<br/>PDF, CSV, JSON-LD] -->|robots.txt, polite intervals| F[Fetch + extract]
    F --> N[Mask noise,<br/>normalise values]
    N --> D{Meaningful<br/>change?}
  end
  D -- no --> X[ignore]
  D -- yes: fact changed --> Q[Ask: customer questions<br/>in Dutch and English]
  subgraph Probe
    Q --> W[Web widget<br/>Playwright, iframes,<br/>shadow DOM]
    Q --> H[HTTP / JSON API]
    Q --> O[OpenAI-compatible API]
  end
  W & H & O --> J{Judge<br/>rules first,<br/>local model for nuance}
  J -->|UP_TO_DATE| OK[current]
  J -->|STALE / WRONG| E[Stale episode opens<br/>alert: console, Slack,<br/>Teams, webhook, e-mail]
  J -->|DODGED| L[logged]
  E --> R[Re-probe every few hours]
  R -->|fixed| C[Episode closed,<br/>time stale recorded]
  E & C --> B[Daily summary +<br/>read-only dashboard]
```

1. **Watch.** Each source is fetched on a schedule, politely: robots.txt is obeyed, there is a minimum interval, and every request says who it is. Pages that need JavaScript are rendered in a headless browser that is locked to the authorized site. Noise ("updated 2 minutes ago", visitor counters, cookie banners) is masked; values are normalised (`€24,00`, `24 euro` and `twenty-four euros` are all `money:24.00`). Deterministic rules decide whether a change matters.
2. **Ask.** For every meaningful change Afterimage writes a few customer questions in Dutch and English, with a local model or templates. A question never contains the new or old value.
3. **Probe.** Each agent that covers the changed page is asked, within rate limits: chat widgets through a real browser (also inside iframes and shadow DOMs, with a screenshot as evidence), HTTP/JSON APIs, and OpenAI-compatible endpoints. A CAPTCHA or login wall means "can't probe automatically"; Afterimage never tries to get past it.
4. **Judge.** Rules decide first; a local model only weighs in when the rules are unsure. Verdicts: **UP_TO_DATE**, **STALE** (gives the old value), **WRONG** (gives a value that was never true), **DODGED** (makes no specific claim), each with a confidence and the evidence.
5. **Report.** A stale answer opens an episode and sends one alert. Afterimage keeps asking until the agent is fixed, then records how long it was stale. A daily summary goes out at a local time per client, unchanged facts are spot-checked now and then, and a read-only dashboard shows it all.

## Results

Measured on labelled sets that were split into development and held-out parts before tuning (details in [eval/RESULTS.md](eval/RESULTS.md)):

| What | Result |
|---|---|
| Change detection, 118 page edits incl. 49 noise edits | blind set written after tuning: 90.9% precision, 100% recall (2 of 13 noise edits raised a false alarm). First run before tuning: 84.5% / 98.0% |
| Judge, 209 Dutch and English answers | rules alone 92.8%; rules + `qwen3.5:9b` 97.1% (held-out 95.5%); rules + `gemma4:e2b` 89.0%, worse than no model |
| End to end: demo world, 3 businesses, 9 agents, 7 changes, 5 runs | every run: 7/7 changes found, 14/14 stale agent answers caught, 0/7 false alarms, 7/7 widgets marked fixed after their sync. The demo agents state values plainly, so this tests the pipeline more than the judge |

## Quick start

Requirements: Node 24.2+, [Ollama](https://ollama.com) with `gemma4:e2b` (questions) and `qwen3.5:9b` (judge). Without Ollama, Afterimage still runs with templates and rules.

```bash
git clone https://github.com/arjunb21/afterimage && cd afterimage
npm ci
npx playwright install chromium
ollama pull gemma4:e2b && ollama pull qwen3.5:9b
```

Try it on the demo world (three fictional businesses, nine agents), see [demo/README.md](demo/README.md):
```bash
npm run demo:world                       # terminal 1
npm run demo:afterimage -- run           # terminal 2
npm run demo:afterimage -- dashboard     # terminal 3, then open http://127.0.0.1:4300
npm run demo:change -- apply all         # change the websites and watch the agents go stale
```

For your own clients:
```bash
npx afterimage init my-client            # writes clients/my-client.yaml with comments
npx afterimage validate                  # checks authorization, owners, secrets, limits
npx afterimage run                       # the scheduler
```
To run it 24/7 with Docker, read [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## A client file

```yaml
client: { id: zoet, name: Bakkerij Zoet, languages: [nl, en], timezone: Europe/Amsterdam }

sources:
  - id: prijzen
    type: html                  # html | pdf | csv | jsonld
    url: https://bakkerij-zoet.example/prijzen
    render: auto                # a headless browser when the page needs JavaScript
    authorized: true            # the owner agreed that Afterimage reads this page
    owner_contact: eigenaar@bakkerij-zoet.example

agents:
  - id: chat
    type: widget                # widget | http | openai
    url: https://bakkerij-zoet.example/
    frame: iframe.chat          # when the chat lives in an iframe
    selectors: { open: ".chat-launcher", input: ".chat-input", send: ".chat-send", reply: ".chat-msg.bot" }
    authorized: true
    owner_contact: eigenaar@bakkerij-zoet.example
  - id: faq-api
    type: http
    url: https://api.bakkerij-zoet.example/faq
    body: { question: "{{question}}" }
    answer_path: answer
    secret_headers: { authorization: { env: ZOET_FAQ_KEY, prefix: "Bearer " } }
    authorized: true
    owner_contact: eigenaar@bakkerij-zoet.example

schedule: { check_sources_every: 6h, reprobe_stale_every: 2h, spot_checks: { every: 7d, facts: 2 } }
probing: { questions_per_change: 4, min_seconds_between_questions: 20, max_questions_per_agent_per_day: 40 }
alerts:
  webhooks: [{ type: slack, url_env: ZOET_SLACK_WEBHOOK }]
  daily_summary: { enabled: true, at: "08:00" }
retention: { snapshots_days: 30, answers_days: 90, screenshots_days: 14 }
```

## Commands

| Command | What it does |
|---|---|
| `afterimage validate` | Checks every client file: authorization, owner contacts, no inline secrets, polite limits |
| `afterimage init <id>` | Writes a commented client file |
| `afterimage check [client]` | Checks the sources now and queues questions for changes |
| `afterimage probe [client] --drain` | Asks the queued questions now, within the rate limits |
| `afterimage spot-check [client]` | Queues spot checks of unchanged facts now |
| `afterimage findings [client] --all` | Stale episodes and agents that cannot be probed |
| `afterimage summary [client] --send` | The last 24 hours; `--send` also sends it |
| `afterimage cleanup [client]` | Applies the retention limits now |
| `afterimage run` | The scheduler: watch, ask, judge, alert, summarise; catches up after downtime |
| `afterimage dashboard` | The local read-only dashboard |

## Responsible use, enforced in code

- **Permission first.** Every source and agent must say `authorized: true` and name an `owner_contact`. If any client file fails that check, `afterimage run` refuses to start. Only test agents and websites whose owner agreed.
- **Polite.** robots.txt is obeyed (an unreachable robots.txt means "don't"), there are minimum intervals between requests and questions, a daily cap per agent, exponential back-off, and a clear user agent with a contact URL.
- **No walls broken.** A CAPTCHA or login wall in a chat widget is reported as "can't probe automatically"; a website page that shows one, or answers 401/403, is reported as unreadable and nothing from it is stored. Neither is ever bypassed.
- **Stays on the authorized site.** Redirects to other sites and requests to private networks are refused; the browser is locked to the site it was sent to.
- **Secrets only in environment variables.** Client files name the variable; a value that looks like a secret (a key, a token, a webhook URL) is refused with a message saying which variable to use. Secrets never appear in logs or alerts.
- **Stores only what it needs.** The business's public pages, its own test questions and the agents' answers; no customer data. Old snapshots, answers and screenshots are deleted after the retention period.
- **Local models only.** Ollama on your own machine; nothing is sent to a cloud AI.

## Limitations

- **Phone and voice agents and WhatsApp are not supported.** Afterimage asks in writing, through a web widget, an HTTP API or an OpenAI-compatible API.
- **Chat widgets that need a login or show a CAPTCHA** cannot be tested automatically (by design). Ask the owner for a test endpoint instead.
- **Dutch and English only**, for both the websites and the questions.
- **It reads what the website says.** If the website itself is wrong, Afterimage holds the agent to the wrong value. Facts that only exist in a booking system or a PDF that is not listed as a source are not watched.
- **Rules have edges.** Change detection and judging are deterministic first; unusual formats can be missed or misread (see the blind-set misses and the judge misses in [eval/RESULTS.md](eval/RESULTS.md)). The local model helps with nuance but is not perfect either.
- **DNS rebinding in the browser.** Afterimage's own requests check the address at the moment they connect, so a site whose DNS suddenly points at a private address is refused. The headless browser checks the name just before each request instead, so a hostile DNS server could still answer differently a moment later there. Use an egress firewall on servers ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#firewall-the-outgoing-traffic-recommended)).
- **One machine.** It is built for an agency running a few dozen clients on one server with SQLite, not for thousands of clients.

## More

- [EXPLAINED.md](EXPLAINED.md): how every part works, in plain words
- [DECISIONS.md](DECISIONS.md): what was decided, why, and what was rejected
- [DESIGN.md](DESIGN.md): the dashboard's design system
- [eval/EXPERIMENT.md](eval/EXPERIMENT.md) and [eval/RESULTS.md](eval/RESULTS.md): how it was measured, and the numbers
- [PROGRESS.md](PROGRESS.md): build log

## License

MIT. The demo businesses are fictional; any likeness to a real business is a coincidence. The self-hosted fonts (Archivo, Fraunces, Bricolage Grotesque, Figtree) are under the SIL Open Font License; their licences sit next to the font files.
