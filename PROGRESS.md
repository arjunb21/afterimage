# Afterimage progress

Read this first when resuming. Tick items as they are done; the next unticked item is where to continue.

Notes for whoever resumes:
- The repo lives in an iCloud-synced folder. `node_modules` and the git database live in `*.nosync` folders.
  After every `npm install`, run `./scripts/hide-node-modules-from-icloud.sh`.
- No build step: Node runs the TypeScript directly (`node src/cli.ts`, or `bin/afterimage.mjs`).
- Local AI for everything (extraction, questions, judging, demo agents): Ollama. Default model `gemma4:e2b` for questions and fact naming;
  `qwen3.5:9b` for judging (D9). Never use a Claude subscription login.
- TypeScript is pinned to 6.0.x (typescript-eslint does not support TS 7 yet), as in Waakhond and Poortwachter.
- Context7 needs `/mcp` authorisation; until then current docs are read from the official sites.

## Step 0: setup
- [x] Plugins present: superpowers, context7, security-guidance, code-review, chrome-devtools-mcp, impeccable (nothing to install)
- [x] Ollama running; `gemma4:e2b` present; `qwen3.5:9b` pulled for comparison (16 GB Mac)
- [x] Playwright + Chromium installed in the project
- [x] Name check: no clear clash for "afterimage" (see DECISIONS.md D1)

## Phase 1: watching and change detection
- [x] Project setup: package.json, TypeScript, ESLint, Vitest, MIT licence, .gitignore, CI, private repo
- [x] Value normalisation (money, times, weekdays, months, numbers; Dutch and English)
- [x] Config: one YAML per client, zod validation, authorized + owner on every source and agent, secrets only via env
- [x] SQLite storage: sources, snapshots, facts with version history, changes, job state
- [x] Extractors: HTML (noise removal), JSON-LD, CSV, PDF
- [x] Fetcher: polite plain fetch, robots.txt, user agent, Playwright for JS pages (per source + automatic fallback)
- [x] Change detection with noise filtering, plus LLM fact extraction (Ollama, deterministic fallback)
- [x] Watch pipeline: check a source, store snapshot, emit "fact changed" events, retries with backoff
- [x] Eval: 50+ page edits incl. noise edits; precision/recall measured
- [x] Security review + code review of Phase 1, findings fixed

## Phase 2: questions, probing, judging
- [x] Question generation (Dutch + English), LLM with template fallback
- [x] Probe adapters: web widget (iframe, shadow DOM), HTTP/JSON, OpenAI-compatible
- [x] Authorization checks, rate limits, CAPTCHA/login detection ("can't probe automatically")
- [x] Judge: deterministic first, LLM for nuance; evidence stored (incl. screenshots)
- [x] Eval: 200+ labelled Q/A pairs; accuracy per verdict for gemma4:e2b and qwen3.5:9b
- [x] Security review + code review of Phase 2, findings fixed

## Phase 3: demo world
- [x] Three fictional businesses (bakery, bike shop, dental practice); one loads prices with JavaScript
- [x] Demo agents per business: weekly-sync widget (one in an iframe), manual-FAQ API, live-reading assistant
- [x] Change script (price, hours, policy)
- [x] End-to-end run over the demo world
- [x] Security review + code review of Phase 3, findings fixed

## Phase 4: alerts, reports, dashboard
- [x] Instant alerts: console, webhook (Slack/Teams), SMTP
- [x] Daily summary; re-probe stale agents until fixed; time stale recorded
- [x] Spot checks of unchanged facts
- [x] Scheduler with catch-up after downtime; retention cleanup
- [x] Dashboard (Impeccable), tested in Chromium at desktop and phone width (no console errors)
- [x] CLI complete with help text
- [x] Dockerfile, docker-compose, deployment guide
- [x] Security review + code review of Phase 4, findings fixed

## Phase 5: experiment + polish
- [x] Experiment run, eval/EXPERIMENT.md
- [x] eval/RESULTS.md (detection P/R, judge accuracy per model, experiment)
- [x] README (Mermaid diagram, quick start, config, results, responsible use, limitations)
- [x] DECISIONS.md, EXPLAINED.md, X-POSTS.md complete
- [x] Final security review + code review
- [x] Everything committed and pushed; CI green
- [x] Secrets scan (whole history: no keys, tokens or real addresses); made public with your OK; release v1.0.0
