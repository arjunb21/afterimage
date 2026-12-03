import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractHtml } from "../src/extract/html.ts";
import { extractJsonLd } from "../src/extract/jsonld.ts";
import { extractCsv } from "../src/extract/csv.ts";
import { extractPdf } from "../src/extract/pdf.ts";

const texts = (records: { text: string }[]) => records.map((r) => r.text);

describe("HTML", () => {
  const page = `<!doctype html><html><head><title>Prijzen</title><style>.x{}</style><script>var t = Date.now()</script></head>
  <body>
    <nav><a href="/">Home</a><a href="/prijzen">Prijzen</a></nav>
    <div id="cookie-banner">Wij gebruiken cookies. <button>Accepteren</button></div>
    <main>
      <h1>Onze taarten</h1>
      <div class="product"><h3>Grote slagroomtaart</h3><p class="price">€24,00</p></div>
      <div class="product"><h3>Appeltaart</h3><p class="price">€18,50</p></div>
      <div class="ad">Advertentie: Koop nu een nieuwe auto!</div>
      <h2>Openingstijden</h2>
      <table><tr><th>Dag</th><th>Tijd</th></tr><tr><td>Maandag</td><td>08:00 - 18:00</td></tr><tr><td>Zondag</td><td>Gesloten</td></tr></table>
      <dl><dt>Bezorgen</dt><dd>Binnen 2 dagen, €4,95</dd></dl>
      <p>Laatst bijgewerkt: 3 december 2026</p>
      <ul><li>Vers gebakken</li><li>Ambachtelijk</li></ul>
      <p hidden>verborgen tekst</p>
    </main>
    <footer><p>© 2026 Bakkerij De Zoete Inval · Bel 020-123 4567</p></footer>
  </body></html>`;

  const records = extractHtml(page);

  it("keeps the content and drops scripts, navigation, cookie banners, ads and hidden text", () => {
    const t = texts(records).join("\n");
    expect(t).toContain("Grote slagroomtaart");
    expect(t).toContain("€24,00");
    expect(t).not.toContain("Date.now");
    expect(t).not.toContain("Accepteren");
    expect(t).not.toContain("Advertentie");
    expect(t).not.toContain("verborgen");
    expect(t).not.toMatch(/^Home/m);
  });

  it("gives a price under a product heading that heading as context", () => {
    const price = records.find((r) => r.text === "€24,00");
    expect(price?.context).toBe("Grote slagroomtaart");
  });

  it("turns table rows into one record each, named by their first cell", () => {
    const row = records.find((r) => r.text.startsWith("Maandag"));
    expect(row?.text).toBe("Maandag | 08:00 - 18:00");
    expect(row?.entity).toBe("Maandag");
    expect(row?.context).toBe("Openingstijden");
  });

  it("turns definition lists into term: description", () => {
    const r = records.find((x) => x.text.startsWith("Bezorgen"));
    expect(r?.text).toBe("Bezorgen: Binnen 2 dagen, €4,95");
    expect(r?.entity).toBe("Bezorgen");
  });

  it("keeps the footer (it often holds the phone number and hours)", () => {
    expect(texts(records).some((t) => t.includes("020-123 4567"))).toBe(true);
  });

  it("can be scoped with include_selector and ignore_selectors", () => {
    const scoped = extractHtml(page, { includeSelector: "main", ignoreSelectors: ["dl"] });
    const t = texts(scoped).join("\n");
    expect(t).not.toContain("020-123 4567");
    expect(t).not.toContain("Bezorgen");
    expect(t).toContain("Appeltaart");
  });

  it("does not drop a class that merely contains the letters 'ad'", () => {
    const r = extractHtml(`<div class="product-head">Brood €3</div><div class="shadow-lg">Taart €9</div>`);
    expect(texts(r)).toEqual(["Brood €3", "Taart €9"]);
  });

  it("respects data-afterimage-ignore", () => {
    const r = extractHtml(`<p>Taart €9</p><p data-afterimage-ignore>Bezoekers vandaag: 312</p>`);
    expect(texts(r)).toEqual(["Taart €9"]);
  });
});

describe("JSON-LD", () => {
  const html = `<html><head>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Stadsfiets Comfort","offers":{"@type":"Offer","price":"649.00","priceCurrency":"EUR","availability":"https://schema.org/InStock"}}</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BikeStore","name":"Fietsenmakerij Spaak","telephone":"+31 30 123 4567",
     "openingHoursSpecification":[{"@type":"OpeningHoursSpecification","dayOfWeek":["Monday","Tuesday"],"opens":"09:00","closes":"18:00"},
                                  {"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Sunday","opens":"00:00","closes":"00:00"}]},
     {"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Kan ik mijn fiets huren?","acceptedAnswer":{"@type":"Answer","text":"Ja, vanaf €15 per dag."}}]}]}</script>
  <script type="application/ld+json">{ not json </script>
  </head><body></body></html>`;

  const records = extractJsonLd(html);

  it("reads product prices and availability", () => {
    const price = records.find((r) => r.key === "jsonld:product:stadsfiets comfort:price");
    expect(price).toMatchObject({ entity: "Stadsfiets Comfort", attribute: "price", text: "€649.00" });
    const avail = records.find((r) => r.attribute === "availability");
    expect(avail?.text).toBe("in stock");
  });

  it("reads opening hours per day, and closed days", () => {
    const mon = records.find((r) => r.attribute === "opening hours (monday)");
    expect(mon?.text).toBe("Monday: 09:00 - 18:00");
    const sun = records.find((r) => r.attribute === "opening hours (sunday)");
    expect(sun?.text).toBe("Sunday: closed");
  });

  it("reads telephone and FAQ answers, and skips broken blocks", () => {
    expect(records.find((r) => r.attribute === "telephone")?.text).toBe("+31 30 123 4567");
    expect(records.find((r) => r.entity === "Kan ik mijn fiets huren?")?.text).toBe("Ja, vanaf €15 per dag.");
  });

  it("accepts a bare JSON document too", () => {
    const r = extractJsonLd(`{"@type":"Product","name":"Bel","offers":{"price":12.5,"priceCurrency":"EUR"}}`);
    expect(r[0]?.text).toBe("€12.50");
  });
});

describe("CSV", () => {
  it("makes one record per cell, named by the key column, and detects ';'", () => {
    const csv = "Behandeling;Tarief;Duur\nControle;€ 25,00;15 minuten\nGebitsreiniging;€ 64,50;30 minuten\n";
    const r = extractCsv(csv);
    expect(r).toContainEqual(expect.objectContaining({ key: "csv:controle:tarief", entity: "Controle", attribute: "Tarief", text: "Controle — Tarief: € 25,00" }));
    expect(r).toHaveLength(4);
  });

  it("uses a configured key column", () => {
    const r = extractCsv("sku,name,price\n1,Bel,12\n2,Slot,30\n", { keyColumn: "name" });
    expect(r.map((x) => x.key)).toEqual(["csv:bel:sku", "csv:bel:price", "csv:slot:sku", "csv:slot:price"]);
  });
});

describe("PDF", () => {
  it("extracts lines of text with the last heading as context", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([400, 400]);
    page.drawText("Werkplaatstarieven", { x: 40, y: 350, size: 16, font });
    page.drawText("Kleine beurt .......... EUR 49,00", { x: 40, y: 320, size: 11, font });
    page.drawText("Grote beurt .......... EUR 89,00", { x: 40, y: 300, size: 11, font });
    const bytes = await doc.save();
    const r = await extractPdf(bytes);
    const line = r.find((x) => x.text.includes("Kleine beurt"));
    expect(line?.text).toMatch(/Kleine beurt .*EUR 49,00/);
    expect(line?.context).toBe("Werkplaatstarieven");
  });
});
