import { describe, expect, it } from "vitest";
import { detectChanges, factKeyOf } from "../src/detect/diff.ts";
import { maskNoise, isNoiseRecord } from "../src/detect/noise.ts";
import { extractHtml } from "../src/extract/html.ts";
import type { ContentRecord } from "../src/types.ts";

const page = (body: string) => extractHtml(`<html><body><main>${body}</main></body></html>`);
const meaningful = (a: ContentRecord[], b: ContentRecord[], entity?: string) =>
  detectChanges(a, b, entity === undefined ? {} : { defaultEntity: entity }).filter((c) => c.meaningful);

const shop = `
<h1>Bakkerij De Zoete Inval</h1>
<div class="card"><h3>Grote slagroomtaart</h3><p>€24,00</p></div>
<div class="card"><h3>Appeltaart</h3><p>€18,50</p></div>
<h2>Openingstijden</h2>
<table><tr><td>Maandag</td><td>08:00 - 18:00</td></tr><tr><td>Zondag</td><td>Gesloten</td></tr></table>
<h2>Retourbeleid</h2>
<p>Ongeopende producten kun je binnen 14 dagen terugbrengen.</p>
<p>Betalen kan met pin en contant.</p>
<p>Vers gebakken, elke dag weer.</p>
<p>Laatst bijgewerkt: 3 december 2026</p>
<p>Nog 3 op voorraad</p>
`;

describe("noise", () => {
  it.each([
    ["Laatst bijgewerkt: 3 december 2026", "Laatst bijgewerkt: 4 december 2026"],
    ["Last updated on 3 December 2026", "Last updated on 4 December 2026"],
    ["Geplaatst 3 minuten geleden", "Geplaatst 12 minuten geleden"],
    ["Posted 2 hours ago", "Posted 5 hours ago"],
    ["© 2025 Bakkerij", "© 2026 Bakkerij"],
    ["312 bezoekers vandaag", "498 bezoekers vandaag"],
    ["1.204 views", "1.380 views"],
    ["Nog 3 op voorraad", "Nog 2 op voorraad"],
    ["Only 3 left in stock", "Only 1 left in stock"],
    ["sessie a8f3c9d2e1b4f6a7c8d9e0f1a2b3c4d5", "sessie 0f9e8d7c6b5a49382716051f2e3d4c5b"],
    ["Rendered 2026-12-03T10:15:22Z", "Rendered 2026-12-03T10:16:40Z"],
    ["4,7 van 5 (128 beoordelingen)", "4,8 van 5 (131 beoordelingen)"],
    ["Rated 4.7 out of 5 from 128 reviews", "Rated 4.7 out of 5 from 131 reviews"],
  ])("%s ≈ %s", (a, b) => {
    expect(maskNoise(a)).toBe(maskNoise(b));
  });

  it("keeps the stock status itself", () => {
    expect(maskNoise("Nog 3 op voorraad")).not.toBe(maskNoise("Uitverkocht"));
  });

  it("recognises cookie notices written without a class", () => {
    expect(isNoiseRecord("We use cookies to improve your experience. Accept all")).toBe(true);
    expect(isNoiseRecord("Advertentie")).toBe(true);
    expect(isNoiseRecord("Grote taart €24")).toBe(false);
  });
});

describe("meaningful changes", () => {
  const before = page(shop);

  it("finds a price change in a product card and names the product", () => {
    const after = page(shop.replace("€24,00", "€27,00"));
    const changes = meaningful(before, after);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      type: "updated",
      entity: "Grote slagroomtaart",
      attribute: "price",
      oldText: "€24,00",
      newText: "€27,00",
      oldKeys: ["money:24.00"],
      newKeys: ["money:27.00"],
    });
  });

  it("finds an opening-hours change and names the day", () => {
    const after = page(shop.replace("08:00 - 18:00", "08:00 - 17:00"));
    const [c] = meaningful(before, after, "Bakkerij De Zoete Inval");
    expect(c).toMatchObject({ entity: "Bakkerij De Zoete Inval", attribute: "opening hours (mon)" });
  });

  it("finds a closed day that now opens", () => {
    const after = page(shop.replace("<td>Gesloten</td>", "<td>10:00 - 14:00</td>"));
    const [c] = meaningful(before, after, "Bakkerij");
    expect(c?.attribute).toBe("opening hours (sun)");
    expect(c?.oldKeys).toContain("status:closed");
    expect(c?.newKeys).toContain("time:10:00");
  });

  it("finds a policy change in a period", () => {
    const after = page(shop.replace("binnen 14 dagen", "binnen 30 dagen"));
    const [c] = meaningful(before, after);
    expect(c?.oldKeys).toContain("duration:14d");
    expect(c?.newKeys).toContain("duration:30d");
  });

  it("finds a policy change in words", () => {
    const after = page(shop.replace("Betalen kan met pin en contant.", "Betalen kan alleen met pin."));
    const changes = meaningful(before, after);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.attribute).toBe("text");
  });

  it("finds a product that was removed and one that was added", () => {
    const removed = page(shop.replace(`<div class="card"><h3>Appeltaart</h3><p>€18,50</p></div>`, ""));
    const r = meaningful(before, removed);
    expect(r.some((c) => c.type === "removed" && c.entity === "Appeltaart" && c.oldKeys.includes("money:18.50"))).toBe(true);

    const added = page(shop.replace("<h2>Openingstijden</h2>", `<div class="card"><h3>Kwarktaart</h3><p>€21,00</p></div><h2>Openingstijden</h2>`));
    const a = meaningful(before, added);
    expect(a.some((c) => c.type === "added" && c.entity === "Kwarktaart" && c.newKeys.includes("money:21.00"))).toBe(true);
  });

  it("finds stock going from available to sold out", () => {
    const after = page(shop.replace("Nog 3 op voorraad", "Uitverkocht"));
    expect(meaningful(before, after)).toHaveLength(1);
  });
});

describe("noise edits do not count", () => {
  const before = page(shop);
  it.each([
    ["date stamp", shop.replace("3 december 2026", "4 december 2026")],
    ["stock counter", shop.replace("Nog 3 op voorraad", "Nog 2 op voorraad")],
    ["reordered cards", shop.replace(`<div class="card"><h3>Grote slagroomtaart</h3><p>€24,00</p></div>\n<div class="card"><h3>Appeltaart</h3><p>€18,50</p></div>`, `<div class="card"><h3>Appeltaart</h3><p>€18,50</p></div>\n<div class="card"><h3>Grote slagroomtaart</h3><p>€24,00</p></div>`)],
    ["new layout wrappers and classes", shop.replace(/<div class="card">/g, `<section class="tile tile--v2"><div class="inner">`).replace(/<\/p><\/div>/g, "</p></div></section>")],
    ["whitespace", shop.replace(/<p>/g, "<p>\n   ")],
    ["typo fix", shop.replace("Ongeopende producten kun je", "Ongeopende producten kun jij")],
    ["marketing wording", shop.replace("Vers gebakken, elke dag weer.", "Elke ochtend vers uit de oven.")],
    ["cookie banner added", shop + `<div class="cookie-consent">Wij gebruiken cookies</div>`],
    ["ad rotated", shop + `<aside class="ad-slot">Nieuwe auto? Kijk hier!</aside>`],
  ])("%s", (_name, html) => {
    expect(meaningful(before, page(html))).toEqual([]);
  });
});

describe("keyed records", () => {
  it("matches CSV cells by key, even when rows move", () => {
    const a: ContentRecord[] = [
      { key: "csv:controle:tarief", entity: "Controle", attribute: "Tarief", text: "Controle — Tarief: € 25,00" },
      { key: "csv:reiniging:tarief", entity: "Reiniging", attribute: "Tarief", text: "Reiniging — Tarief: € 64,50" },
    ];
    const b = [{ ...a[1]! }, { ...a[0]!, text: "Controle — Tarief: € 27,50" }];
    const c = meaningful(a, b);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ entity: "Controle", attribute: "Tarief", oldKeys: ["money:25.00"], newKeys: ["money:27.50"] });
  });
});

describe("fact keys", () => {
  it("stay the same when only the value changes", () => {
    expect(factKeyOf({ text: "€24,00", context: "Grote slagroomtaart" })).toBe(factKeyOf({ text: "€27,00", context: "Grote slagroomtaart" }));
    expect(factKeyOf({ text: "Maandag | 08:00 - 18:00" })).toBe(factKeyOf({ text: "Maandag | 08:00 - 17:00" }));
  });
});
