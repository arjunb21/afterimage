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
