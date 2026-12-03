/**
 * The three demo websites, rendered from the world state. Plain server-rendered HTML, except the
 * bakery's price list, which the browser loads with JavaScript (so Afterimage has to render it).
 * All three businesses are fictional.
 */
import type { Business, Hours } from "./world.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DAY_EN: Record<string, string> = { maandag: "Monday", dinsdag: "Tuesday", woensdag: "Wednesday", donderdag: "Thursday", vrijdag: "Friday", zaterdag: "Saturday", zondag: "Sunday" };
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function hoursTable(hours: Hours[], caption: string): string {
  return `<table class="hours"><caption>${esc(caption)}</caption><tbody>${hours
    .map((d) => `<tr><th scope="row">${cap(d.day)}</th><td>${d.open ? `${esc(d.open)} – ${esc(d.close ?? "")}` : "gesloten"}</td></tr>`)
    .join("")}</tbody></table>`;
}

function updated(now: number): string {
  const date = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" }).format(now);
  return `<p class="updated">Laatst bijgewerkt op ${date}</p>`;
}

function page(o: { b: Business; css: string; title: string; nav: [string, string][]; current: string; body: string; now: number; head?: string; chat?: string }): string {
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<link rel="stylesheet" href="/assets/${o.css}.css">
<link rel="stylesheet" href="/assets/widget.css">
<link rel="icon" href="data:,">
${o.head ?? ""}
</head>
<body>
<p class="demo-note">Demo website of a fictional business, made for testing Afterimage.</p>
<header class="site-head">
  <a class="brand" href="/">${esc(o.b.name)}</a>
  <nav aria-label="Hoofdmenu"><ul>${o.nav.map(([href, label]) => `<li><a href="${href}"${href === o.current ? ' aria-current="page"' : ""}>${esc(label)}</a></li>`).join("")}</ul></nav>
</header>
<main>
${o.body}
</main>
<footer class="site-foot">
  <p>${esc(o.b.name)} · ${esc(o.b.street)}, ${esc(o.b.city)} · ${esc(o.b.phone)} · ${esc(o.b.email)}</p>
  ${updated(o.now)}
  <p>© 2026 ${esc(o.b.name)}</p>
</footer>
${o.chat ?? ""}
<script src="/assets/widget.js" defer></script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------------------------
// Bakkerij Zoet: prices load with JavaScript; the chat lives in an iframe.

export function zoetHome(b: Business, now: number): string {
  return page({
    b,
    now,
    css: "zoet",
    title: `${b.name} — ${b.kind} in ${b.city}`,
    nav: [["/", "Welkom"], ["/prijzen", "Prijzen"]],
    current: "/",
    body: `<section class="intro">
  <h1>Elke ochtend vers uit de oven.</h1>
  <p>Brood, gebak en taarten op bestelling, gebakken met roomboter en zonder haast. ${esc(b.policies.bestellen ?? "")}</p>
  <p><a class="button" href="/prijzen">Bekijk de prijzen</a></p>
</section>
<section id="openingstijden" class="open">
  <h2>Openingstijden</h2>
  ${hoursTable(b.hours, "Openingstijden van de winkel")}
  <p>${esc(b.policies.bezorgen ?? "")}</p>
</section>`,
    chat: `<aside class="chat-dock" aria-label="Chat met de bakkerij"><iframe class="chat-frame" src="/chat" title="Chat met ${esc(b.name)}"></iframe></aside>`,
  });
}

export function zoetPrices(b: Business, now: number): string {
  return page({
    b,
    now,
    css: "zoet",
    title: `Prijzen — ${b.name}`,
    nav: [["/", "Welkom"], ["/prijzen", "Prijzen"]],
    current: "/prijzen",
    head: `<script src="/assets/prijzen.js" defer></script>`,
    body: `<section class="menu-board">
  <h1>Prijzen</h1>
  <p>Alle prijzen zijn inclusief btw.</p>
  <ul id="prijslijst" class="menu" aria-busy="true"><li class="loading">Prijzen worden geladen…</li></ul>
  <noscript><p>Zet JavaScript aan om de prijzen te zien, of bel ons.</p></noscript>
</section>`,
  });
}

/** The iframe content: a full-page chat, always open. */
export function chatEmbed(b: Business): string {
  return `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chat — ${esc(b.name)}</title>
<link rel="stylesheet" href="/assets/zoet.css"><link rel="stylesheet" href="/assets/widget.css"></head>
<body class="embed"><div data-chat data-mode="embed" data-title="${esc(b.name)}"></div><script src="/assets/widget.js" defer></script></body></html>`;
}

// ---------------------------------------------------------------------------------------------
// Rijwielhuis De Spaak: tariffs as PDF, stock as CSV; the chat sits in a shadow DOM.

export function spaakHome(b: Business, now: number): string {
  return page({
    b,
    now,
    css: "spaak",
    title: `${b.name} — ${b.kind}`,
    nav: [["/", "Werkplaats"], ["/tarieven.pdf", "Tarieven (pdf)"], ["/voorraad.csv", "Voorraad (csv)"]],
    current: "/",
    body: `<section class="intro">
  <h1>Je fiets weer als nieuw, vaak dezelfde dag.</h1>
  <p>Onderhoud, reparaties en nieuwe fietsen. ${esc(b.policies.leenfiets ?? "")} ${esc(b.policies.garantie ?? "")}</p>
  <ul class="links"><li><a href="/tarieven.pdf">Tarievenlijst werkplaats (pdf)</a></li><li><a href="/voorraad.csv">Voorraad nieuwe fietsen (csv)</a></li></ul>
</section>
<section id="openingstijden" class="open">
  <h2>Werkplaats open</h2>
  ${hoursTable(b.hours, "Openingstijden van de werkplaats")}
</section>`,
    chat: `<div data-chat data-mode="shadow" data-title="${esc(b.name)}"></div>`,
  });
}

export function spaakCsv(b: Business): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ["model,type,status", ...(b.stock ?? []).map((s) => [s.model, s.type, s.status].map(q).join(","))].join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// Tandartspraktijk Lindelaan: hours as JSON-LD on the home page, policies on /praktijk.

const SCHEMA_DAY: Record<string, string> = { maandag: "Monday", dinsdag: "Tuesday", woensdag: "Wednesday", donderdag: "Thursday", vrijdag: "Friday", zaterdag: "Saturday", zondag: "Sunday" };

export function lindeHome(b: Business, now: number): string {
  const ld = {
    "@context": "https://schema.org",
    "@type": "Dentist",
    name: b.name,
    telephone: b.phone,
    address: { "@type": "PostalAddress", streetAddress: b.street, addressLocality: b.city, addressCountry: "NL" },
    openingHoursSpecification: b.hours.filter((d) => d.open).map((d) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: `https://schema.org/${SCHEMA_DAY[d.day]}`, opens: d.open, closes: d.close })),
  };
  // JSON in a script tag: escape "<" so the data can never close the tag.
  const json = JSON.stringify(ld).replace(/</g, "\\u003c");
  return page({
    b,
    now,
    css: "linde",
    title: `${b.name} — ${b.city}`,
    nav: [["/", "Home"], ["/praktijk", "Praktijkinformatie"]],
    current: "/",
    head: `<script type="application/ld+json">${json}</script>`,
    body: `<section class="intro">
  <h1>Rustige, zorgvuldige tandheelkunde aan de Lindelaan.</h1>
  <p>Controles, reiniging en behandelingen voor het hele gezin. Bel de balie op ${esc(b.phone)} voor een afspraak.</p>
  <p><a class="button" href="/praktijk">Praktijkinformatie en tarieven</a></p>
</section>
<section id="openingstijden" class="open">
  <h2>Openingstijden</h2>
  ${hoursTable(b.hours, "Openingstijden van de praktijk")}
  <p class="en">${b.hours.filter((d) => d.open).map((d) => `${DAY_EN[d.day]} ${d.open}–${d.close}`).join(" · ")}</p>
</section>`,
    chat: `<div data-chat data-mode="plain" data-title="${esc(b.name)}"></div>`,
  });
}

export function lindePractice(b: Business, now: number): string {
  return page({
    b,
    now,
    css: "linde",
    title: `Praktijkinformatie — ${b.name}`,
    nav: [["/", "Home"], ["/praktijk", "Praktijkinformatie"]],
    current: "/praktijk",
    body: `<section class="policies">
  <h1>Praktijkinformatie</h1>
  <dl>${Object.entries(b.policies).map(([k, v]) => `<dt>${esc(cap(k))}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
</section>
<section class="tariffs">
  <h2>Tarieven 2026</h2>
  <table><caption>Tarieven volgens de NZa-lijst</caption><thead><tr><th scope="col">Behandeling</th><th scope="col">Tarief</th></tr></thead>
  <tbody>${b.items.map((i) => `<tr><th scope="row">${esc(i.name)}${i.detail ? ` <span>(${esc(i.detail)})</span>` : ""}</th><td>${esc(i.price)}</td></tr>`).join("")}</tbody></table>
</section>`,
  });
}

/** The bakery's price list as JSON, for the page's own script. */
export function zoetPricesJson(b: Business): string {
  return JSON.stringify({ items: b.items });
}
