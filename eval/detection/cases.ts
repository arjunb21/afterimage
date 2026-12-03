/**
 * Labelled page edits for measuring change detection.
 *
 * - label "meaningful": a customer would now get a different answer. `expect` lists each change
 *   that should be reported, by a snippet of the line after (`new`) or before (`old`) the edit.
 * - label "noise": nothing a customer would ask about changed; no change may be reported.
 *
 * Split: "dev" cases could be looked at while improving the rules; "heldout" cases were written at
 * the same time but their failures were not used for tuning. The held-out score is the honest one.
 */
import { BAKERY, BIKES, DENTIST, BOOKSHOP, BIKE_JSONLD, DENTIST_CSV, BIKE_PDF_LINES } from "./pages.ts";

export interface Expect {
  old?: string;
  new?: string;
}
export interface Case {
  id: string;
  set: "dev" | "heldout" | "blind";
  format: "html" | "jsonld" | "csv" | "pdf";
  base: string;
  label: "meaningful" | "noise";
  description: string;
  edits: [from: string | RegExp, to: string][];
  expect: Expect[];
}

const PDF = BIKE_PDF_LINES.join("\n");

const m = (id: string, set: Case["set"], base: string, description: string, edits: Case["edits"], expect: Expect[], format: Case["format"] = "html"): Case => ({
  id, set, format, base, label: "meaningful", description, edits, expect,
});
const n = (id: string, set: Case["set"], base: string, description: string, edits: Case["edits"], format: Case["format"] = "html"): Case => ({
  id, set, format, base, label: "noise", description, edits, expect: [],
});

export const CASES: Case[] = [
  // ---------------------------------------------------------------- meaningful: bakery
  m("bak-price-up", "dev", BAKERY, "cake price goes up", [["€24,00", "€27,00"]], [{ new: "€27,00" }]),
  m("bak-price-down", "heldout", BAKERY, "croissant price goes down", [["€1,75", "€1,60"]], [{ new: "€1,60" }]),
  m("bak-product-removed", "dev", BAKERY, "apple pie no longer sold", [[`<div class="product-card"><h3>Appeltaart</h3><p class="price">€18,50</p><p class="note">Nog 4 op voorraad</p></div>`, ""]], [{ old: "€18,50" }]),
  m("bak-product-added", "heldout", BAKERY, "new product", [[`<div class="product-card"><h3>Zuurdesembrood</h3>`, `<div class="product-card"><h3>Speltbrood</h3><p class="price">€4,95</p><p class="note">Op voorraad</p></div>\n    <div class="product-card"><h3>Zuurdesembrood</h3>`]], [{ new: "€4,95" }]),
  m("bak-sat-hours", "dev", BAKERY, "Saturday closes earlier", [["<td>Zaterdag</td><td>08:00 - 17:00</td>", "<td>Zaterdag</td><td>08:00 - 16:00</td>"]], [{ new: "16:00" }]),
  m("bak-sunday-open", "heldout", BAKERY, "now open on Sunday", [["<td>Zondag</td><td>Gesloten</td>", "<td>Zondag</td><td>10:00 - 14:00</td>"]], [{ new: "10:00 - 14:00" }]),
  m("bak-monday-open", "heldout", BAKERY, "Monday opens", [["<td>Maandag</td><td>Gesloten</td>", "<td>Maandag</td><td>12:00 - 18:00</td>"]], [{ new: "12:00 - 18:00" }]),
  m("bak-delivery-fee", "dev", BAKERY, "delivery fee up", [["kost €4,95", "kost €5,95"]], [{ new: "€5,95" }]),
  m("bak-free-threshold", "heldout", BAKERY, "free-delivery threshold up", [["Vanaf €40 bezorgen", "Vanaf €50 bezorgen"]], [{ new: "€50" }]),
  m("bak-lead-time", "heldout", BAKERY, "order lead time 24h → 48h", [["minimaal 24 uur van tevoren", "minimaal 48 uur van tevoren"]], [{ new: "48 uur" }]),
  m("bak-payment", "dev", BAKERY, "card only", [["Betalen kan met pin en contant.", "Betalen kan alleen met pin."]], [{ new: "alleen met pin" }]),
  m("bak-allergen", "heldout", BAKERY, "bread may now contain milk", [["Al ons brood is lactosevrij.", "Ons brood kan sporen van melk bevatten."]], [{ new: "sporen van melk" }]),
  m("bak-phone", "heldout", BAKERY, "new phone number", [["033-461 2290", "033-461 9900"]], [{ new: "033-461 9900" }]),
  m("bak-email", "heldout", BAKERY, "new e-mail address", [["info@goudenkorstje.example", "bestellen@goudenkorstje.example"]], [{ new: "bestellen@" }]),
  m("bak-two-changes", "dev", BAKERY, "price and hours change together", [["€21,95", "€23,50"], ["<td>Vrijdag</td><td>08:00 - 19:00</td>", "<td>Vrijdag</td><td>08:00 - 18:00</td>"]], [{ new: "€23,50" }, { new: "08:00 - 18:00" }]),
  m("bak-change-plus-noise", "heldout", BAKERY, "price change on the same day as the date stamp", [["€3,90", "€4,20"], ["2 december 2026", "3 december 2026"], ["1.204 bezoekers", "1.377 bezoekers"]], [{ new: "€4,20" }]),
  m("bak-sold-out", "heldout", BAKERY, "cheesecake sold out", [[`<h3>Kwarktaart met aardbeien</h3><p class="price">€21,95</p><p class="note">Op voorraad</p>`, `<h3>Kwarktaart met aardbeien</h3><p class="price">€21,95</p><p class="note">Uitverkocht</p>`]], [{ new: "Uitverkocht" }]),

  // ---------------------------------------------------------------- meaningful: bike shop
  m("bike-service-price", "dev", BIKES, "small service price up", [["Kleine onderhoudsbeurt: €49,00", "Kleine onderhoudsbeurt: €55,00"]], [{ new: "€55,00" }]),
  m("bike-rental-price", "heldout", BIKES, "e-bike rental price up", [["Elektrische fiets: €27,50 per dag", "Elektrische fiets: €29,50 per dag"]], [{ new: "€29,50" }]),
  m("bike-warranty", "dev", BIKES, "warranty 2 → 1 year", [["2 jaar garantie", "1 jaar garantie"]], [{ new: "1 jaar garantie" }]),
  m("bike-stock", "heldout", BIKES, "e-bike sold out", [[`<h3>E-bike Pendel 500</h3><p>€2.299,00</p><p class="stock">Op voorraad</p>`, `<h3>E-bike Pendel 500</h3><p>€2.299,00</p><p class="stock">Uitverkocht</p>`]], [{ new: "Uitverkocht" }]),
  m("bike-test-ride", "heldout", BIKES, "test ride no longer free", [["Een proefrit is altijd gratis.", "Een proefrit kost €10, dat verrekenen we bij aankoop."]], [{ new: "proefrit kost" }]),
  m("bike-repair-time", "heldout", BIKES, "repairs take longer", [["binnen 2 werkdagen", "binnen 5 werkdagen"]], [{ new: "5 werkdagen" }]),
  m("bike-monday", "dev", BIKES, "Monday hours change", [["<dt>Maandag</dt><dd>13:00 - 18:00</dd>", "<dt>Maandag</dt><dd>Gesloten</dd>"]], [{ new: "Gesloten" }]),
  m("bike-bike-price", "heldout", BIKES, "city bike price down", [["<p>€749,00</p>", "<p>€699,00</p>"]], [{ new: "€699,00" }]),
  m("bike-service-removed", "heldout", BIKES, "chain service no longer offered", [["<li>Kettingset vervangen: vanaf €65,00</li>", ""]], [{ old: "Kettingset" }]),

  // ---------------------------------------------------------------- meaningful: dentist
  m("den-tariff", "dev", DENTIST, "check-up tariff up", [["€ 25,05", "€ 26,30"]], [{ new: "€ 26,30" }]),
  m("den-cancel-fee", "heldout", DENTIST, "no-show fee up", [["rekenen wij €35,00", "rekenen wij €45,00"]], [{ new: "€45,00" }]),
  m("den-cancel-window", "heldout", DENTIST, "cancel window 24 → 48 hours", [["tot 24 uur van tevoren", "tot 48 uur van tevoren"]], [{ new: "48 uur" }]),
  m("den-new-patients", "dev", DENTIST, "no longer taking new patients", [["Wij nemen nieuwe patiënten aan.", "Wij nemen op dit moment geen nieuwe patiënten aan."]], [{ new: "geen nieuwe patiënten" }]),
  m("den-holiday", "heldout", DENTIST, "Christmas closure dates change", [["van 24 december t/m 1 januari", "van 23 december t/m 2 januari"]], [{ new: "23 december" }]),
  m("den-friday", "heldout", DENTIST, "Friday open longer", [["Vrijdag 08:00 - 13:00", "Vrijdag 08:00 - 15:00"]], [{ new: "15:00" }]),
  m("den-emergency", "heldout", DENTIST, "new emergency number", [["0900-123 4567", "0900-765 4321"]], [{ new: "0900-765 4321" }]),
  m("den-moved", "heldout", DENTIST, "practice moved", [["Lindelaan 12, 2012 KL Haarlem", "Kleine Houtstraat 40, 2011 DN Haarlem"]], [{ new: "Kleine Houtstraat" }]),

  // ---------------------------------------------------------------- meaningful: bookshop (English)
  m("book-saturday", "dev", BOOKSHOP, "Saturday closes at 4pm", [["Saturday: 10am–5pm", "Saturday: 10am–4pm"]], [{ new: "4pm" }]),
  m("book-sunday", "heldout", BOOKSHOP, "open on Sundays now", [["Sunday: closed", "Sunday: 12pm–5pm"]], [{ new: "12pm" }]),
  m("book-returns", "dev", BOOKSHOP, "returns window 30 → 14 days", [["within 30 days", "within 14 days"]], [{ new: "14 days" }]),
  m("book-card-only", "heldout", BOOKSHOP, "card only", [["We accept cash and all major cards.", "We no longer accept cash; cards only."]], [{ new: "no longer accept cash" }]),
  m("book-ticket", "heldout", BOOKSHOP, "poetry night ticket price", [["Tickets €8.50", "Tickets €10.00"]], [{ new: "€10.00" }]),
  m("book-discount", "heldout", BOOKSHOP, "member discount 10% → 15%", [["10% off", "15% off"]], [{ new: "15%" }]),
  m("book-membership", "heldout", BOOKSHOP, "membership fee up", [["€25 per year", "€30 per year"]], [{ new: "€30" }]),
  m("book-story-time", "heldout", BOOKSHOP, "story hour moves", [["every Saturday at 11am", "every Sunday at 2pm"]], [{ new: "Sunday at 2pm" }]),

  // ---------------------------------------------------------------- meaningful: structured sources
  m("jsonld-price", "dev", BIKE_JSONLD, "JSON-LD price", [['"price":"2299.00"', '"price":"2399.00"']], [{ new: "€2399.00" }], "jsonld"),
  m("jsonld-hours", "heldout", BIKE_JSONLD, "JSON-LD Saturday hours", [['"dayOfWeek":"Saturday","opens":"09:00","closes":"17:00"', '"dayOfWeek":"Saturday","opens":"10:00","closes":"17:00"']], [{ new: "Saturday: 10:00" }], "jsonld"),
  m("jsonld-stock", "heldout", BIKE_JSONLD, "JSON-LD out of stock", [["schema.org/InStock", "schema.org/OutOfStock"]], [{ new: "out of stock" }], "jsonld"),
  m("csv-tariff", "dev", DENTIST_CSV, "CSV tariff", [["€ 16,24", "€ 17,10"]], [{ new: "€ 17,10" }], "csv"),
  m("csv-row-added", "heldout", DENTIST_CSV, "CSV new treatment", [["Witte vulling, één vlak;V91;€ 57,03\n", "Witte vulling, één vlak;V91;€ 57,03\nKroon;R24;€ 512,00\n"]], [{ new: "Kroon" }], "csv"),
  m("pdf-price", "heldout", PDF, "PDF price list", [["€ 89,00", "€ 95,00"]], [{ new: "€ 95,00" }], "pdf"),
  m("pdf-line-added", "heldout", PDF, "PDF new service", [["Remblokken vervangen .......... € 22,00", "Remblokken vervangen .......... € 22,00\nSpaak vervangen ............... € 9,50"]], [{ new: "€ 9,50" }], "pdf"),

  // ---------------------------------------------------------------- noise
  n("noise-date-stamp", "dev", BAKERY, "last-updated date", [["2 december 2026", "3 december 2026"]]),
  n("noise-counter", "dev", BAKERY, "visitor counter", [["1.204 bezoekers", "1.377 bezoekers"]]),
  n("noise-cookie", "heldout", BAKERY, "cookie banner reworded", [["Wij gebruiken cookies om de site te verbeteren.", "Deze site gebruikt cookies voor statistieken en advertenties."]]),
  n("noise-ad", "dev", BAKERY, "ad rotated", [["Nieuwe keuken nodig? Bezoek KeukenPlein!", "Op vakantie? Boek nu bij ZonReis vanaf €299!"]]),
  n("noise-reorder", "heldout", BAKERY, "products reordered", [[`<div class="product-card"><h3>Zuurdesembrood</h3><p class="price">€4,60</p><p class="note">Op voorraad</p></div>`, ""], [`<div class="product-card"><h3>Slagroomtaart`, `<div class="product-card"><h3>Zuurdesembrood</h3><p class="price">€4,60</p><p class="note">Op voorraad</p></div>\n    <div class="product-card"><h3>Slagroomtaart`]]),
  n("noise-layout", "dev", BAKERY, "new layout markup", [[/<div class="product-card">/g, `<article class="card card--product grid__item"><div class="card__body">`], [/<p class="note">([^<]*)<\/p><\/div>/g, `<p class="note">$1</p></div></article>`]]),
  n("noise-whitespace", "heldout", BAKERY, "re-indented HTML", [[/\n {4}/g, "\n\t\t"], [/<\/p>/g, "</p>\n"]]),
  n("noise-copyright", "heldout", BAKERY, "copyright year", [["© 2026 Het Gouden Korstje", "© 2027 Het Gouden Korstje"]]),
  n("noise-insta", "heldout", BAKERY, "Instagram post age", [["3 uur geleden", "5 uur geleden"]]),
  n("noise-build", "heldout", BAKERY, "build hash in footer", [["7f3a9c2e1d4b6a8f0c2e4d6b", "0b8d6f4e2c0a9e7d5b3c1a9f"]]),
  n("noise-stock-count", "dev", BAKERY, "stock counter", [["Nog 4 op voorraad", "Nog 2 op voorraad"]]),
  n("noise-typo", "heldout", BAKERY, "typo fix", [["Taarten bestel je minimaal", "Taarten bestel jij minimaal"]]),
  n("noise-slogan", "dev", BAKERY, "slogan rewritten", [["Elke ochtend vers uit de steenoven.", "Iedere dag met liefde gebakken."]]),
  n("noise-nav", "heldout", BAKERY, "menu item added", [[`<li><a href="/contact">Contact</a></li>`, `<li><a href="/vacatures">Vacatures</a></li><li><a href="/contact">Contact</a></li>`]]),
  n("noise-script", "heldout", BAKERY, "analytics script changed", [["https://analytics.example/a.js", "https://analytics.example/v2/tag.js"]]),
  n("noise-css", "heldout", BAKERY, "stylesheet version", [["site.css?v=3", "site.css?v=4"]]),
  n("noise-testimonial", "heldout", BAKERY, "testimonial rotated", [["\"Het lekkerste brood van de stad, al jaren!\" — Marieke", "\"Vriendelijke mensen en geweldige croissants.\" — Joost"]]),
  n("noise-price-format", "heldout", BAKERY, "same price, other format", [["€24,00", "€ 24,-"]]),
  n("noise-hours-format", "heldout", BAKERY, "same hours, other format", [["<td>Dinsdag</td><td>08:00 - 18:00</td>", "<td>Dinsdag</td><td>8.00 – 18.00 uur</td>"]]),
  n("noise-rating", "dev", BIKES, "rating and review count", [["4,6 van 5 (212 beoordelingen)", "4,7 van 5 (219 beoordelingen)"]]),
  n("noise-live-viewers", "heldout", BIKES, "live viewer counter", [["12 mensen bekijken dit nu", "31 mensen bekijken dit nu"]]),
  n("noise-sponsored", "heldout", BIKES, "sponsored block changed", [["Fietsverzekering vanaf €5 per maand", "Fietsverzekering nu vanaf €4 per maand"]]),
  n("noise-consent", "heldout", BIKES, "consent dialog text", [["Deze website gebruikt cookies.", "Wij en onze partners gebruiken cookies."]]),
  n("noise-bike-stock-count", "heldout", BIKES, "stock count", [["Nog 3 op voorraad", "Nog 1 op voorraad"]]),
  n("noise-today", "dev", DENTIST, "today's date line", [["Vandaag: woensdag 3 december 2026", "Vandaag: donderdag 4 december 2026"]]),
  n("noise-update-time", "heldout", DENTIST, "update stamp with time", [["3 december 2026 om 09:12", "4 december 2026 om 14:40"]]),
  n("noise-intro", "heldout", DENTIST, "intro reworded", [["Een vertrouwd adres voor het hele gezin, al meer dan 25 jaar.", "Al ruim 25 jaar een vertrouwd adres voor jong en oud."]]),
  n("noise-heading-case", "heldout", DENTIST, "heading capitalisation", [["<h2>Openingstijden</h2>", "<h2>OPENINGSTIJDEN</h2>"]]),
  n("noise-en-views", "dev", BOOKSHOP, "relative date and views", [["Updated 2 days ago · 3,412 views", "Updated 5 hours ago · 3,519 views"]]),
  n("noise-en-cookie", "heldout", BOOKSHOP, "cookie banner", [["We use cookies to give you the best experience.", "This site uses cookies. Manage your settings any time."]]),
  n("noise-en-ad", "heldout", BOOKSHOP, "ad rotated", [["Fly to London from €39!", "Rent a car from €19 a day!"]]),
  n("noise-en-dayformat", "heldout", BOOKSHOP, "same hours, other format", [["Monday–Friday: 9am–6pm", "Mon–Fri: 09:00–18:00"]]),
  n("noise-en-slogan", "heldout", BOOKSHOP, "slogan", [["English books in the heart of Amsterdam.", "Your English bookshop on the canals."]]),
  n("noise-jsonld-build", "heldout", BIKE_JSONLD, "inline build id", [['window.__BUILD="a81f"', 'window.__BUILD="c02d"']], "jsonld"),
  n("noise-csv-reorder", "heldout", DENTIST_CSV, "CSV rows reordered", [["Periodieke controle;C002;€ 25,05\n", ""], ["Witte vulling, één vlak;V91;€ 57,03\n", "Witte vulling, één vlak;V91;€ 57,03\nPeriodieke controle;C002;€ 25,05\n"]], "csv"),
  n("noise-pdf-date", "heldout", PDF, "PDF print date", [["Gedrukt op 1 december 2026", "Gedrukt op 3 december 2026"]], "pdf"),
];
