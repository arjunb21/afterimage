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
