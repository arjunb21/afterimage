import { describe, expect, it } from "vitest";
import { refineChanges } from "../src/detect/refine.ts";
import type { DetectedChange } from "../src/detect/diff.ts";
import type { LlmClient } from "../src/llm/ollama.ts";

const wording: DetectedChange = {
  type: "updated", entity: "Betalen kan met pin", attribute: "text",
  oldText: "Betalen kan met pin en contant.", newText: "Betalen kan alleen met pin.",
  oldKeys: [], newKeys: [], factKey: "k", meaningful: true, reason: "a negation or restriction word changed", context: "Betalen",
};
const price: DetectedChange = {
  type: "updated", entity: "Grote slagroomtaart", attribute: "price", oldText: "€24,00", newText: "€27,00",
  oldKeys: ["money:24.00"], newKeys: ["money:27.00"], factKey: "p", meaningful: true, reason: "a value changed", context: "Grote slagroomtaart",
};

function fakeLlm(reply: unknown | ((user: string) => unknown)): LlmClient & { calls: number } {
  const c = {
    calls: 0,
    async chatJson(opts: { user: string }) {
      c.calls++;
      const r = typeof reply === "function" ? (reply as (u: string) => unknown)(opts.user) : reply;
      if (r instanceof Error) throw r;
      return r;
    },
    async chatText() { return ""; },
  };
  return c as unknown as LlmClient & { calls: number };
}

describe("LLM fact extraction", () => {
  it("names the fact with the model's entity and attribute", async () => {
    const llm = fakeLlm({ meaningful: true, entity: "betaalmethoden", attribute: "payment methods", old_value: "pin en contant", new_value: "alleen pin" });
    const [c] = await refineChanges([wording], { llm, model: "m" });
    expect(c).toMatchObject({ entity: "betaalmethoden", attribute: "payment methods", method: "llm", oldValue: "pin en contant", newValue: "alleen pin" });
  });

  it("does not let the model overrule 'meaningful' (the rules decide, see D8)", async () => {
    const llm = fakeLlm({ meaningful: false, entity: "x", attribute: "y", old_value: "", new_value: "" });
    const [c] = await refineChanges([wording], { llm, model: "m" });
    expect(c!.meaningful).toBe(true);
  });

  it("never lets the model drop a change in a value (prices, times are decided by rules)", async () => {
    const llm = fakeLlm({ meaningful: false, entity: "Grote slagroomtaart", attribute: "price", old_value: "€24", new_value: "€27" });
    const [c] = await refineChanges([price], { llm, model: "m" });
    expect(c!.meaningful).toBe(true);
  });

  it("rejects a made-up entity that appears nowhere in the text", async () => {
    const llm = fakeLlm({ meaningful: true, entity: "Chocoladefabriek Amsterdam", attribute: "price", old_value: "€24", new_value: "€27" });
    const [c] = await refineChanges([price], { llm, model: "m" });
    expect(c!.entity).toBe("Grote slagroomtaart");
  });

  it("falls back to the rules when the model fails", async () => {
    const llm = fakeLlm(new Error("connection refused"));
    const [c] = await refineChanges([price, wording], { llm, model: "m" });
    expect(c).toMatchObject({ entity: "Grote slagroomtaart", method: "rules" });
  });

  it("works with no model at all", async () => {
    const out = await refineChanges([price], { llm: undefined, model: "m" });
    expect(out[0]!.method).toBe("rules");
    expect(out[0]!.oldValue).toBe("€24.00");
  });
});

describe("fact names stay clean", () => {
  const cake: DetectedChange = { ...price, entity: "Slagroomtaart groot", context: "Prijzen", oldText: "Slagroomtaart groot (8–10 personen) €22,00", newText: "Slagroomtaart groot (8–10 personen) €24,50" };
  const stock: DetectedChange = { ...price, entity: "Pendel 500", attribute: "status", oldText: "Pendel 500, e-bike, op voorraad", newText: "Pendel 500, e-bike, uitverkocht", oldKeys: ["status:in_stock"], newKeys: ["status:out_of_stock"] };
  const hours: DetectedChange = { ...price, entity: "Bakkerij Zoet", attribute: "opening hours (sat)", oldText: "Zaterdag 08:00 – 17:00", newText: "Zaterdag 08:00 – 15:00", context: "Openingstijden" };
  const tariff: DetectedChange = { ...price, entity: "Tarieven 2026", context: "Tarieven 2026", oldText: "Kleine onderhoudsbeurt €49,00", newText: "Kleine onderhoudsbeurt €59,00" };
  const name = async (c: DetectedChange, entity: string, attribute = "price") =>
    (await refineChanges([c], { llm: fakeLlm({ meaningful: true, entity, attribute, old_value: "", new_value: "" }), model: "m", business: "Bakkerij Zoet" }))[0]!;

  it("keeps the more specific rules name when the model only adds the property ('Slagroomtaart prijs')", async () => {
    expect((await name(cake, "Slagroomtaart prijs")).entity).toBe("Slagroomtaart groot");
  });
  it("drops a property word from the name ('Pendel 500 status')", async () => {
    const c = await name(stock, "Pendel 500 status", "product availability");
    expect(c.entity).toBe("Pendel 500");
    expect(c.attribute).toBe("product availability");
  });
  it("keeps the business as the name of opening hours, not a heading ('Openingstijden')", async () => {
    expect((await name(hours, "Openingstijden", "opening hours")).entity).toBe("Bakkerij Zoet");
  });
  it("never renames a fact whose name comes from the page's own structure (a CSV key column)", async () => {
    expect((await name({ ...stock, entityFromPage: true }, "bike", "stock status")).entity).toBe("Pendel 500");
  });
  it("still uses the model's name when the rules only had a heading", async () => {
    expect((await name(tariff, "Kleine onderhoudsbeurt prijs")).entity).toBe("Kleine onderhoudsbeurt");
  });
});
