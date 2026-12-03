# Product

<!-- impeccable:product-schema 1 -->

> Written from the project brief without a live interview: the owner asked for fully autonomous work. Facts marked *(inferred)* are assumptions to confirm.

## Platform

web

## Users
- **Primary:** an operator at a small digital agency that builds and runs AI chat agents (website widgets, FAQ bots, assistants) for local businesses. They open the dashboard a few times a day, usually after an alert, to see which client's agent gives an old answer, since when, and what the evidence is. *(inferred from the brief)*
- **Secondary:** the business owner, who receives the alert or daily summary and needs to understand "your chat still says the cake costs €24" without technical knowledge.

## Product Purpose
Afterimage catches AI agents that keep giving customers old answers after a business changes its prices, opening hours or policies. It watches the business's own sources of truth, detects meaningful changes, asks the agents customer questions in Dutch and English, judges each answer (UP_TO_DATE, STALE, WRONG, DODGED) and alerts until the agent is fixed, recording how long it was stale. Success: no customer gets an outdated answer for long without someone knowing.

## Positioning
It tests agents from the outside, like a customer, against the business's own website as ground truth, and measures time-to-fix per change. It is not an LLM eval framework and does not need access to the agent's internals.

## Operating Context
- Runs 24/7 on an agency server or laptop (Docker or Node), one YAML config per client.
- Alerts land in Slack, Teams or e-mail; the dashboard is local and read-only, opened from an alert.
- Evidence per finding: the website line before/after, the question asked, the agent's answer, the verdict with confidence and method (rules or local model), and a screenshot for widgets.

## Capabilities and Constraints
- Watches HTML (also JavaScript-rendered), PDF, CSV and JSON-LD sources; ignores noise.
- Probes web widgets (iframes, shadow DOM), HTTP/JSON APIs and OpenAI-compatible endpoints.
- Never bypasses a CAPTCHA or login: such agents are marked "can't probe automatically".
- Every source and agent must be explicitly authorized with an owner contact.
- Local models only (Ollama); no cloud AI.
- Not supported: phone/voice agents and WhatsApp.
- The dashboard is read-only and listens on localhost by default.

## Brand Commitments
- Name: Afterimage (what you still see after the real thing has changed). No logo exists yet.
- Voice: plain, specific, calm. Says what is wrong, since when, and what to do; no hype. *(inferred)*
- Never uses real businesses or their branding; demos use fictional businesses.

## Evidence on Hand
- Measured numbers in `eval/results/` (change detection precision/recall, judge accuracy per model). No customers, testimonials or usage figures exist; none may be invented.

## Product Principles
1. Evidence over assertion: every verdict shows the question, the answer and why.
2. Honest uncertainty: confidence and method are always visible; failures to probe are reported, never hidden.
3. Polite by construction: authorization, robots.txt and rate limits are not optional.
4. Time matters: how long an agent has been stale is the headline, not the count of checks.

## Accessibility & Inclusion
WCAG 2.2 AA for the dashboard: keyboard navigable, visible focus, contrast ≥ 4.5:1, verdicts never conveyed by colour alone. *(inferred)*
