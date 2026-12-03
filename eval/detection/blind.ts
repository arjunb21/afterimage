/**
 * A blind set, written after the rules were tuned on the first set (2026-12-03). Scored once with
 * the rules as they were then; its failures are reported, not fixed. New businesses, new edits.
 */
import type { Case, Expect } from "./cases.ts";

const FLORIST = `<!doctype html><html lang="nl"><body>
<div class="cookiebar">Cookies helpen ons de site te verbeteren. <a href="/privacy">Meer info</a> <button>Prima</button></div>
<nav><a href="/">Home</a><a href="/boeketten">Boeketten</a></nav>
<main>
<h1>Bloemenatelier Zonnedauw</h1>
<p>Bijgewerkt op 1/12/2026</p>
<h2>Boeketten</h2>
<ul class="bouquets">
<li>Seizoensboeket klein — €19,50</li>
<li>Seizoensboeket groot — €34,50</li>
<li>Rozenboeket (12 stuks) — €29,00</li>
<li>Rouwstuk vanaf €65,00</li>
</ul>
<h2>Bezorgen</h2>
<p>Voor 12:00 besteld, dezelfde dag bezorgd in Leiden.</p>
<p>Wij bezorgen ook op zaterdag.</p>
<p>Bezorgkosten: €6,50.</p>
<h2>Openingstijden</h2>
<p>Dinsdag t/m vrijdag: 09:00 - 18:00</p>
<p>Zaterdag: 08:30 - 17:00</p>
<blockquote class="review">"Prachtige bloemen en snel geleverd!" — Sanne</blockquote>
<p class="social">Volg ons: 2.341 volgers op Instagram</p>
</main><footer>© 2026 Zonnedauw · Breestraat 101, Leiden</footer></body></html>`;

const SALON = `<!doctype html><html lang="nl"><body>
<nav><a href="/">Home</a></nav>
<main>
<h1>Kapsalon Knipwerk</h1>
<h2>Prijzen</h2>
<table>
<tr><td>Knippen dames</td><td>€42,-</td></tr>
<tr><td>Knippen heren</td><td>€29,-</td></tr>
<tr><td>Kinderen t/m 12 jaar</td><td>€19,-</td></tr>
<tr><td>Kleuren vanaf</td><td>€55,-</td></tr>
</table>
<h2>Afspraken</h2>
<p>Annuleren kan kosteloos tot 24 uur voor je afspraak.</p>
<p>Je kunt online een afspraak maken of bellen naar 071-512 3344.</p>
<h2>Openingstijden</h2>
<p>Dinsdag, woensdag, vrijdag: 09:00 - 17:30</p>
<p>Donderdag: 09:00 - 21:00 (koopavond)</p>
<p>Zaterdag: 08:30 - 16:00</p>
<a class="btn" href="/boeken"><button>Online boeken</button></a>
</main></body></html>`;

const CAFE = `<!doctype html><html lang="en"><body>
<div id="consent">This website uses cookies. <button>OK</button></div>
<main>
<h1>The Copper Kettle Café</h1>
<p class="live-status">Open now</p>
<h2>Coffee</h2>
<ul>
<li>Expresso €2.40</li>
<li>Flat white €3.60</li>
<li>Oat latte €4.10</li>
</ul>
<h2>Good to know</h2>
<p>Brunch is served on weekends only.</p>
<p>Kitchen closes at 9pm.</p>
<p>Dogs welcome on the terrace and inside.</p>
<p>Free Wi-Fi for guests.</p>
</main>
<footer><p>© 2026 The Copper Kettle · Oudegracht 12, Utrecht</p></footer></body></html>`;

const GYM = `<!doctype html><html lang="nl"><body>
<main>
<h1>Sportschool Kracht &amp; Co</h1>
<p class="tagline">Sterker worden, samen.</p>
<p class="live">128 leden nu online</p>
<h2>Lidmaatschap</h2>
<p>Maandabonnement: €29,99 per maand</p>
<p>Jaarabonnement: €299,00 per jaar</p>
<p>Studenten krijgen 20% korting op elk abonnement.</p>
<p>Opzegtermijn: 1 maand.</p>
<h2>Toegang</h2>
<p>Dagelijks open van 06:00 tot 23:00.</p>
<p class="sync">Laatst gesynchroniseerd 10:02:33</p>
</main></body></html>`;

const m = (id: string, base: string, description: string, edits: Case["edits"], expect: Expect[]): Case => ({ id, set: "blind", format: "html", base, label: "meaningful", description, edits, expect });
const n = (id: string, base: string, description: string, edits: Case["edits"]): Case => ({ id, set: "blind", format: "html", base, label: "noise", description, edits, expect: [] });

export const BLIND: Case[] = [
  m("b-flor-price", FLORIST, "large bouquet price", [["Seizoensboeket groot — €34,50", "Seizoensboeket groot — €37,50"]], [{ new: "€37,50" }]),
  m("b-flor-saturday-delivery", FLORIST, "no Saturday delivery", [["Wij bezorgen ook op zaterdag.", "Op zaterdag bezorgen wij niet meer."]], [{ new: "zaterdag bezorgen wij niet" }]),
  m("b-flor-cutoff", FLORIST, "same-day cut-off earlier", [["Voor 12:00 besteld", "Voor 11:00 besteld"]], [{ new: "11:00" }]),
  m("b-flor-removed", FLORIST, "rose bouquet discontinued", [["<li>Rozenboeket (12 stuks) — €29,00</li>\n", ""]], [{ old: "Rozenboeket" }]),
  m("b-flor-holiday", FLORIST, "closed on Boxing Day", [["<p>Zaterdag: 08:30 - 17:00</p>", "<p>Zaterdag: 08:30 - 17:00</p>\n<p>Op 26 december zijn wij gesloten.</p>"]], [{ new: "26 december" }]),
  m("b-flor-fee", FLORIST, "delivery fee", [["€6,50", "€7,50"]], [{ new: "€7,50" }]),
  m("b-salon-price", SALON, "women's haircut price", [["<td>€42,-</td>", "<td>€45,-</td>"]], [{ new: "€45,-" }]),
  m("b-salon-cancel", SALON, "cancellation window", [["tot 24 uur voor je afspraak", "tot 48 uur voor je afspraak"]], [{ new: "48 uur" }]),
  m("b-salon-card", SALON, "card payment required (new line)", [["<h2>Openingstijden</h2>", "<p>Let op: bij ons betaal je alleen met pin.</p>\n<h2>Openingstijden</h2>"]], [{ new: "alleen met pin" }]),
  m("b-salon-thursday", SALON, "late night shorter", [["Donderdag: 09:00 - 21:00", "Donderdag: 09:00 - 20:00"]], [{ new: "20:00" }]),
  m("b-salon-kids-age", SALON, "kids price now up to 10", [["Kinderen t/m 12 jaar", "Kinderen t/m 10 jaar"]], [{ new: "10 jaar" }]),
  m("b-salon-phone", SALON, "new phone number", [["071-512 3344", "071-512 9988"]], [{ new: "071-512 9988" }]),
  m("b-cafe-price", CAFE, "flat white price", [["Flat white €3.60", "Flat white €3.80"]], [{ new: "€3.80" }]),
  m("b-cafe-kitchen", CAFE, "kitchen closes earlier", [["Kitchen closes at 9pm.", "Kitchen closes at 8.30pm."]], [{ new: "8.30pm" }]),
  m("b-cafe-dogs", CAFE, "no dogs inside", [["Dogs welcome on the terrace and inside.", "Dogs welcome on the terrace only, not inside."]], [{ new: "not inside" }]),
  m("b-cafe-brunch", CAFE, "brunch daily", [["Brunch is served on weekends only.", "Brunch is now served every day."]], [{ new: "every day" }]),
  m("b-gym-monthly", GYM, "monthly fee", [["€29,99 per maand", "€32,99 per maand"]], [{ new: "€32,99" }]),
  m("b-gym-notice", GYM, "notice period", [["Opzegtermijn: 1 maand.", "Opzegtermijn: 3 maanden."]], [{ new: "3 maanden" }]),
  m("b-gym-hours", GYM, "opens later", [["van 06:00 tot 23:00", "van 07:00 tot 23:00"]], [{ new: "07:00" }]),
  m("b-gym-student", GYM, "student discount lower", [["20% korting", "15% korting"]], [{ new: "15%" }]),

  n("b-n-flor-date", FLORIST, "updated date (numeric)", [["1/12/2026", "2/12/2026"]]),
  n("b-n-flor-review", FLORIST, "review quote rotated", [["\"Prachtige bloemen en snel geleverd!\" — Sanne", "\"Altijd vriendelijk advies.\" — Ahmed"]]),
  n("b-n-flor-followers", FLORIST, "follower count", [["2.341 volgers", "2.355 volgers"]]),
  n("b-n-flor-cookie", FLORIST, "cookie bar reworded", [["Cookies helpen ons de site te verbeteren.", "We gebruiken cookies voor een betere ervaring."]]),
  n("b-n-salon-format", SALON, "same price, other format", [["<td>€29,-</td>", "<td>€ 29,00</td>"]]),
  n("b-n-salon-reorder", SALON, "rows reordered", [["<tr><td>Knippen heren</td><td>€29,-</td></tr>\n", ""], ["<tr><td>Kleuren vanaf</td><td>€55,-</td></tr>", "<tr><td>Kleuren vanaf</td><td>€55,-</td></tr>\n<tr><td>Knippen heren</td><td>€29,-</td></tr>"]]),
  n("b-n-salon-button", SALON, "booking button text", [["<button>Online boeken</button>", "<button>Plan je afspraak</button>"]]),
  n("b-n-cafe-typo", CAFE, "typo fix", [["Expresso €2.40", "Espresso €2.40"]]),
  n("b-n-cafe-live", CAFE, "live open/closed indicator", [["Open now", "Closed now"]]),
  n("b-n-cafe-copyright", CAFE, "copyright", [["© 2026 The Copper Kettle", "© 2027 The Copper Kettle"]]),
  n("b-n-gym-online", GYM, "members online counter", [["128 leden nu online", "141 leden nu online"]]),
  n("b-n-gym-sync", GYM, "sync clock", [["10:02:33", "10:07:51"]]),
  n("b-n-gym-tagline", GYM, "tagline", [["Sterker worden, samen.", "Samen sterker, elke dag."]]),
];
