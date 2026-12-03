# X post drafts (not posted)

One short post per milestone, max 280 characters, honest and specific.

## Phase 1: watching
Afterimage, my 3rd open-source project, watches business websites for changes that AI agents should know about. First test: 85 page edits incl. noise. Rules alone: 100% on tuned cases; on a blind set I wrote afterwards, 90.9% precision, 100% recall. Honest numbers > perfect ones.

## Phase 2: asking and judging
I tested 209 Dutch and English chatbot answers: up to date, stale, wrong or dodged? Rules alone: 92%. Rules + a 9B local model: 97%. Rules + a 2B model: 89%, worse than no model at all. Measure before you add an LLM. #Afterimage

## Phase 3: demo world
I built a fake town for Afterimage: a bakery, a bike shop and a dentist, each with a chat widget, a FAQ bot and a live assistant. Change a price, and the bots that learned last week keep saying the old one. Afterimage caught all 14 stale pairs, 0 false alarms.

## Phase 4: dashboard
Afterimage's dashboard leads with one number per problem: how long a chatbot has been giving customers the old price. 14-day strip per agent, evidence one click away. Read-only, local, no build step, strict CSP.

## Phase 5: release
Afterimage is done: it notices when a business changes a price or its hours, asks its chatbots like a customer, and flags the ones still giving the old answer. 5 runs on a fake town: 14/14 stale bots caught, 0 false alarms. Local models only, MIT licence.
