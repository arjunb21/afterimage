/**
 * Base pages for the change-detection evaluation. Four invented businesses (not the demo world's),
 * written to look like real small-business sites: navigation, cookie banners, ads, counters,
 * "last updated" stamps and all.
 */

export const BAKERY = `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><title>Bakkerij Het Gouden Korstje — Prijzen</title>
<link rel="stylesheet" href="/css/site.css?v=3"><script async src="https://analytics.example/a.js"></script></head>
<body>
<div id="cookie-notice" class="cookie-bar">Wij gebruiken cookies om de site te verbeteren. <button>Akkoord</button></div>
<header class="site-header"><a class="logo" href="/">Het Gouden Korstje</a>
<nav><ul><li><a href="/">Home</a></li><li><a href="/brood">Brood</a></li><li><a href="/taarten">Taarten</a></li><li><a href="/contact">Contact</a></li></ul></nav></header>
<main>
  <section class="hero"><h1>Ambachtelijk brood uit Amersfoort</h1><p class="tagline">Elke ochtend vers uit de steenoven.</p></section>
  <section class="products"><h2>Taarten en gebak</h2>
    <div class="product-card"><h3>Slagroomtaart (8 personen)</h3><p class="price">€24,00</p><p class="note">Op voorraad</p></div>
    <div class="product-card"><h3>Appeltaart</h3><p class="price">€18,50</p><p class="note">Nog 4 op voorraad</p></div>
    <div class="product-card"><h3>Kwarktaart met aardbeien</h3><p class="price">€21,95</p><p class="note">Op voorraad</p></div>
    <div class="product-card"><h3>Zuurdesembrood</h3><p class="price">€4,60</p><p class="note">Op voorraad</p></div>
    <div class="product-card"><h3>Krentenbollen (6 stuks)</h3><p class="price">€3,90</p><p class="note">Op voorraad</p></div>
    <div class="product-card"><h3>Roomboter croissant</h3><p class="price">€1,75</p><p class="note">Op voorraad</p></div>
  </section>
  <aside class="ad-banner">Advertentie: Nieuwe keuken nodig? Bezoek KeukenPlein!</aside>
  <section class="hours"><h2>Openingstijden</h2>
    <table class="hours-table">
      <tr><th>Dag</th><th>Tijden</th></tr>
      <tr><td>Maandag</td><td>Gesloten</td></tr>
      <tr><td>Dinsdag</td><td>08:00 - 18:00</td></tr>
      <tr><td>Woensdag</td><td>08:00 - 18:00</td></tr>
      <tr><td>Donderdag</td><td>08:00 - 18:00</td></tr>
      <tr><td>Vrijdag</td><td>08:00 - 19:00</td></tr>
      <tr><td>Zaterdag</td><td>08:00 - 17:00</td></tr>
      <tr><td>Zondag</td><td>Gesloten</td></tr>
    </table>
  </section>
  <section class="info"><h2>Bestellen en bezorgen</h2>
    <p>Taarten bestel je minimaal 24 uur van tevoren.</p>
    <p>Bezorgen in Amersfoort kost €4,95. Vanaf €40 bezorgen we gratis.</p>
    <p>Betalen kan met pin en contant.</p>
    <p>Al ons brood is lactosevrij.</p>
  </section>
  <section class="testimonials"><h2>Wat klanten zeggen</h2><blockquote>"Het lekkerste brood van de stad, al jaren!" — Marieke</blockquote></section>
  <p class="updated">Laatst bijgewerkt: 2 december 2026</p>
  <p class="counter">1.204 bezoekers deze week</p>
  <div class="insta"><p>Ons laatste bericht op Instagram, 3 uur geleden</p></div>
</main>
<footer><p>Bakkerij Het Gouden Korstje · Langestraat 14, 3811 AB Amersfoort</p><p>Telefoon 033-461 2290 · info@goudenkorstje.example</p><p>© 2026 Het Gouden Korstje · build 7f3a9c2e1d4b6a8f0c2e4d6b</p></footer>
</body></html>`;

export const BIKES = `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><title>Rijwielhuis De Ketting</title></head>
<body>
<header><nav><a href="/">Home</a> <a href="/fietsen">Fietsen</a> <a href="/werkplaats">Werkplaats</a> <a href="/huren">Huren</a></nav></header>
<div class="consent-modal" role="dialog">Deze website gebruikt cookies. <button>Alles accepteren</button> <button>Weigeren</button></div>
<main>
  <h1>Rijwielhuis De Ketting, Zwolle</h1>
  <p class="rating">4,6 van 5 (212 beoordelingen)</p>
  <h2>Werkplaatstarieven</h2>
  <ul class="services">
    <li>Kleine onderhoudsbeurt: €49,00</li>
    <li>Grote onderhoudsbeurt: €89,00</li>
    <li>Binnenband vervangen: €17,50</li>
    <li>Kettingset vervangen: vanaf €65,00</li>
  </ul>
  <h2>Fiets huren</h2>
  <ul class="rental">
    <li>Stadsfiets: €12,50 per dag</li>
    <li>Elektrische fiets: €27,50 per dag</li>
    <li>Bakfiets: €35,00 per dag</li>
  </ul>
  <h2>Uitgelichte fietsen</h2>
  <div class="bike"><h3>Gazelle-stijl stadsfiets Comfort 7</h3><p>€749,00</p><p class="stock">Op voorraad</p><p class="stock-count">Nog 3 op voorraad</p></div>
  <div class="bike"><h3>E-bike Pendel 500</h3><p>€2.299,00</p><p class="stock">Op voorraad</p></div>
  <div class="ad">Gesponsord: Fietsverzekering vanaf €5 per maand</div>
  <h2>Garantie en proefrit</h2>
  <p>Op nieuwe fietsen geven wij 2 jaar garantie op frame en onderdelen.</p>
  <p>Een proefrit is altijd gratis.</p>
  <p>Reparaties zijn meestal binnen 2 werkdagen klaar.</p>
  <h2>Openingstijden</h2>
  <dl class="hours">
    <dt>Maandag</dt><dd>13:00 - 18:00</dd>
    <dt>Dinsdag t/m vrijdag</dt><dd>09:00 - 18:00</dd>
    <dt>Zaterdag</dt><dd>09:00 - 17:00</dd>
    <dt>Zondag</dt><dd>Gesloten</dd>
  </dl>
  <p class="news">Nieuws · geplaatst 28 november 2026: Onze werkplaats heeft een nieuwe uitlijnbank.</p>
  <p class="live">12 mensen bekijken dit nu</p>
</main>
<footer><address>Rijwielhuis De Ketting, Diezerstraat 88, 8011 RL Zwolle · 038-422 1170</address><p>© 2025–2026 De Ketting</p></footer>
</body></html>`;

export const DENTIST = `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><title>Tandartspraktijk Lindelaan</title></head>
<body>
<nav class="menu"><a href="/">Home</a><a href="/team">Team</a><a href="/tarieven">Tarieven</a></nav>
<main>
  <h1>Tandartspraktijk Lindelaan</h1>
  <p class="intro">Een vertrouwd adres voor het hele gezin, al meer dan 25 jaar.</p>
  <h2>Nieuwe patiënten</h2>
  <p>Wij nemen nieuwe patiënten aan. Inschrijven kan via het formulier of aan de balie.</p>
  <h2>Tarieven 2026</h2>
  <table>
    <tr><th>Behandeling</th><th>Code</th><th>Tarief</th></tr>
    <tr><td>Periodieke controle</td><td>C002</td><td>€ 25,05</td></tr>
    <tr><td>Gebitsreiniging per 5 minuten</td><td>M03</td><td>€ 16,24</td></tr>
    <tr><td>Kleine röntgenfoto</td><td>X10</td><td>€ 20,63</td></tr>
    <tr><td>Witte vulling, één vlak</td><td>V91</td><td>€ 57,03</td></tr>
  </table>
  <p>De tarieven zijn vastgesteld door de Nederlandse Zorgautoriteit.</p>
  <h2>Afspraak afzeggen</h2>
  <p>Afzeggen kan tot 24 uur van tevoren. Bij later afzeggen of niet verschijnen rekenen wij €35,00.</p>
  <h2>Openingstijden</h2>
  <p>Maandag t/m donderdag 08:00 - 17:00</p>
  <p>Vrijdag 08:00 - 13:00</p>
  <p>Kerstvakantie: gesloten van 24 december t/m 1 januari.</p>
  <h2>Spoed</h2>
  <p>Buiten openingstijden belt u de spoedlijn: 0900-123 4567 (lokaal tarief).</p>
  <p class="today">Vandaag: woensdag 3 december 2026</p>
  <p class="news">Laatste update: 3 december 2026 om 09:12</p>
</main>
<footer><p>Lindelaan 12, 2012 KL Haarlem · 023-531 7788 · balie@tandartslindelaan.example</p></footer>
</body></html>`;

export const BOOKSHOP = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Harbour Lane Books — Amsterdam</title></head>
<body>
<div class="gdpr-banner">We use cookies to give you the best experience. <button>Accept all</button></div>
<nav><a href="/">Home</a> <a href="/events">Events</a> <a href="/visit">Visit</a></nav>
<main>
  <h1>Harbour Lane Books</h1>
  <p class="slogan">English books in the heart of Amsterdam.</p>
  <h2>Opening hours</h2>
  <ul class="hours">
    <li>Monday–Friday: 9am–6pm</li>
    <li>Saturday: 10am–5pm</li>
    <li>Sunday: closed</li>
  </ul>
  <h2>Events</h2>
  <div class="event"><h3>Poetry night</h3><p>Tickets €8.50, includes one drink.</p></div>
  <div class="event"><h3>Children's story hour</h3><p>Free, every Saturday at 11am.</p></div>
  <h2>Membership</h2>
  <p>Members get 10% off all books.</p>
  <p>Membership costs €25 per year.</p>
  <h2>Returns</h2>
  <p>Unread books can be returned within 30 days with a receipt.</p>
  <p>We accept cash and all major cards.</p>
  <p class="meta">Updated 2 days ago · 3,412 views</p>
  <div class="ad-slot">Advertisement: Fly to London from €39!</div>
</main>
<footer><p>Harbour Lane Books, Prinsengracht 401, Amsterdam · +31 20 555 0142 · hello@harbourlane.example</p><p>Copyright 2026</p></footer>
</body></html>`;

export const BIKE_JSONLD = `<!doctype html><html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"E-bike Pendel 500","offers":{"@type":"Offer","price":"2299.00","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"BikeStore","name":"Rijwielhuis De Ketting","telephone":"+31 38 422 1170",
"openingHoursSpecification":[{"@type":"OpeningHoursSpecification","dayOfWeek":"Monday","opens":"13:00","closes":"18:00"},
{"@type":"OpeningHoursSpecification","dayOfWeek":["Tuesday","Wednesday","Thursday","Friday"],"opens":"09:00","closes":"18:00"},
{"@type":"OpeningHoursSpecification","dayOfWeek":"Saturday","opens":"09:00","closes":"17:00"}]}</script>
<script>window.__BUILD="a81f"</script></head><body><div id="app"></div></body></html>`;

export const DENTIST_CSV = `Behandeling;Code;Tarief
Periodieke controle;C002;€ 25,05
Gebitsreiniging per 5 minuten;M03;€ 16,24
Kleine röntgenfoto;X10;€ 20,63
Witte vulling, één vlak;V91;€ 57,03
`;

export const BIKE_PDF_LINES = [
  "Werkplaatstarieven 2026",
  "Kleine onderhoudsbeurt ........ € 49,00",
  "Grote onderhoudsbeurt ......... € 89,00",
  "Binnenband vervangen .......... € 17,50",
  "Remblokken vervangen .......... € 22,00",
  "Prijzen inclusief btw. Gedrukt op 1 december 2026.",
];
