# Afterimage, explained simply

A plain tour of how each part works. No jargon where a normal word will do.

## The idea in one paragraph
A bakery changes the price of its large cake from €24 to €27. Its website is updated, but the chat bot on the website still says €24, because it learned the prices last week. Customers get the old answer and nobody notices. Afterimage notices: it watches the website, sees the price change, asks the bot "how much is a large cake?" like a customer would, and checks whether the answer is the new price.

## Values: turning "€24,00" and "24 euro" into the same thing
People write the same value in many ways. Afterimage reads a piece of text and pulls out the values in it, each in one standard form:
- prices: `€24,00`, `€ 24.-`, `24 euro`, `twenty-four euros` → `money:24.00`
- times: `14.00 uur`, `14:00`, `2pm` → `time:14:00`
- weekdays: `maandag`, `Monday`, and ranges like `ma t/m vr` → `mon` … `fri`
- dates, durations (`2 weken` = `14 dagen` = 14 days), percentages, phone numbers, and words like "closed" or "sold out".

Because the website and the bot's answer are read by the same code, a price written as `€27,00` on the site and as "27 euros" by the bot count as the same value.

## The config file: one per client
Each business (client) has one YAML file listing its sources of truth, its AI agents, how often to check, and where alerts go. Afterimage refuses to start on a file that breaks the rules: every website and bot must say `authorized: true` and name the person who agreed. Passwords and webhook addresses never go in the file; the file only names the environment variable that holds them.

## Watching a website politely
Afterimage first reads the site's robots.txt, the file where a website says what automatic visitors may read, and obeys it. It waits at least 10 seconds between requests to the same site and says who it is in every request. If a page only shows its prices after JavaScript runs (the page says "loading…" or is nearly empty), Afterimage opens it in a real, headless browser instead. That browser is locked to the authorized site: it cannot follow a link or redirect to another website or to the computer's own network.

## Noise: changes that do not matter
Many pages change every time you load them: "updated 2 minutes ago", "128 members online", a rotating review, the year in the footer. Before comparing two versions of a page, Afterimage blanks these out. What is left is compared line by line. A change only counts when a value changed (a price, a time, a day), a meaning word changed ("not", "only", "no longer"), or a line was added or removed under a heading like opening hours.

## The judge: is the agent's answer up to date?
After a change, Afterimage asks the agent a customer question and reads the answer. The judge gives one of four verdicts:
- **UP_TO_DATE:** the answer gives the new value.
- **STALE:** the answer gives the old value. This is the problem Afterimage exists to catch.
- **WRONG:** the answer gives a value that was never true.
- **DODGED:** the answer avoids the question ("please call us").

It first tries simple rules: pull the values out of the answer with the same code that read the website, and compare them with the old and new values. Most answers are settled this way, instantly and the same every time. Only when the rules cannot tell (for example a yes/no policy question answered in a full sentence) does it ask a small local AI model.

Which model? I measured it on 209 answers with known verdicts. Rules alone got 92% right. Rules plus a 9-billion-parameter model got 97%. Rules plus the small 2-billion model got 89%: worse than no model, because it second-guessed answers the rules had right. So the judge uses the bigger model, and falls back to rules alone if it is not installed.

## Asking the agent: questions and probes
For every change, Afterimage writes a few questions a real customer might ask, in Dutch and English ("Wat kost een grote slagroomtaart?"). A question never contains the answer: a question that says "€24,50" would teach the agent the answer. Then it asks each agent that covers that page, slowly (a pause between questions and a daily maximum), through one of three doors:
- **Website widget:** a real browser opens the site, finds the chat box (also inside an iframe or a shadow DOM), types the question and waits for the reply to stop changing. It takes a screenshot as evidence.
- **HTTP API:** a POST or GET with the question; the answer is read from the JSON.
- **OpenAI-compatible API:** one chat message, one answer.

If a widget shows a CAPTCHA or a login, Afterimage stops and reports "can't probe automatically". It never tries to get past it.

## Episodes: from first stale answer to fixed
The first stale or wrong answer opens an *episode*. Afterimage asks the same agent again every few hours. When the agent gives the new value, the episode closes as fixed, and the time in between is the number that matters: how long customers got the old answer. If the website changes again before then, the episode closes as "superseded".

## Alerts and the daily summary
A new episode, a fix, an agent that cannot be probed and a website that keeps failing each send one alert: to the console, Slack, Teams, a generic webhook or e-mail. Every alert has a key and is claimed in the database before sending, so a restart never sends it twice. Webhook URLs and passwords come from environment variables only. Once a day, at a local time per client, a summary lists the changes, the answers, what is still stale and for how long.

## The dashboard
A local web page, read-only. Left: one blue strip per client with how many agents are out of date. Main: what is out of date now, ranked by how long; a 14-day strip per agent where each orange bar is time spent giving an old answer; then agents, website sources, the latest answers and website changes. "Evidence" opens the website line before and after, every question and answer, the verdict, why, and the widget screenshot.

## The demo world: a made-up town to test on
Testing on real businesses would need their permission and would bother their agents, so the repository brings its own town. Three fictional businesses run on your own computer: a bakery whose prices are loaded by JavaScript, a bike shop with its tariffs in a PDF and its stock in a CSV, and a dentist whose opening hours sit in JSON-LD. Each has three agents that go out of date in different ways. A chat widget learns the website once a week, so it is stale until the next sync. A FAQ API was written by hand, so it is stale until someone edits it. An assistant reads the live website, so it is never stale. A change script edits the websites, runs the weekly sync, or updates a FAQ. Because the town knows what each agent knows, it is also the answer key: after a change, exactly the widget and the FAQ of that business should be caught, and never the assistant.

## How it was measured
Three experiments, each on cases written down before they were run. Change detection: 118 page edits, 49 of them noise. Judging: 209 Dutch and English answers with the right verdict noted. End to end: the demo world, with seven changes at once. The cases are split into a part used to improve the rules and a part kept aside, and the very first run is saved before any improvement. When the kept-aside detection cases had been looked at, a new blind set was written and scored once, and its two misses were left in. The same cases run with rules only, with the small model and with the larger one, which is how the model choices were made. Details: `eval/EXPERIMENT.md`; numbers: `eval/RESULTS.md`.
