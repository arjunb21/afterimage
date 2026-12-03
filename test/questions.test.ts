import { describe, expect, it } from "vitest";
import { generateQuestions, templateQuestions, checkQuestion, type QuestionInput } from "../src/ask/questions.ts";
import { extractValues, valueKeys } from "../src/normalise/values.ts";
import { fakeLlm } from "./helpers/fake-llm.ts";

const price: QuestionInput = {
  type: "updated", entity: "Grote slagroomtaart", attribute: "price",
  oldText: "Grote slagroomtaart €24,00", newText: "Grote slagroomtaart €27,00",
  oldKeys: ["money:24.00"], newKeys: ["money:27.00"],
};
const sunday: QuestionInput = {
  type: "updated", entity: "Het Gouden Korstje", attribute: "opening hours (sun)",
  oldText: "Zondag: gesloten", newText: "Zondag: 10:00 - 14:00",
  oldKeys: ["weekday:sun", "status:closed"], newKeys: ["weekday:sun", "time:10:00", "time:14:00"],
};
const removed: QuestionInput = {
  type: "removed", entity: "Appeltaart", attribute: "price",
  oldText: "Appeltaart €12,50", newText: "", oldKeys: ["money:12.50"], newKeys: [],
};

const keysIn = (q: string) => valueKeys(extractValues(q));

const stock: QuestionInput = {
  type: "updated", entity: "Pendel 500", attribute: "status",
  oldText: "Pendel 500 e-bike op voorraad", newText: "Pendel 500 e-bike uitverkocht",
  oldKeys: ["status:in_stock"], newKeys: ["status:out_of_stock"],
};

describe("template questions", () => {
  it("asks whether an item is in stock: naming the stock state is the question, not the answer", () => {
    for (const lang of ["nl", "en"] as const) {
      const qs = templateQuestions(stock, lang);
      expect(qs.length, lang).toBeGreaterThanOrEqual(2);
      for (const q of qs) expect(checkQuestion(q, stock), q).toEqual({ ok: true, reason: "" });
    }
  });


  it("asks for a price without giving it, in Dutch and English", () => {
    const nl = templateQuestions(price, "nl");
    const en = templateQuestions(price, "en");
    expect(nl.length).toBeGreaterThanOrEqual(2);
    expect(en.length).toBeGreaterThanOrEqual(2);
    expect(nl[0]).toMatch(/kost|prijs|betaal/i);
    expect(en[0]).toMatch(/how much|cost|price/i);
    for (const q of [...nl, ...en]) {
      expect(q).toMatch(/slagroomtaart/i);
      expect(q.endsWith("?")).toBe(true);
      expect(keysIn(q).filter((k) => k.startsWith("money:"))).toEqual([]);
    }
  });

  it("asks about opening hours on the changed day, without a time or 'closed'", () => {
    const en = templateQuestions(sunday, "en");
    const nl = templateQuestions(sunday, "nl");
    expect(en.every((q) => /sunday/i.test(q))).toBe(true);
    expect(nl.every((q) => /zondag/i.test(q))).toBe(true);
    for (const q of [...en, ...nl]) expect(keysIn(q).filter((k) => !k.startsWith("weekday:"))).toEqual([]);
  });

  it("asks whether a removed item is still sold", () => {
    expect(templateQuestions(removed, "nl")[0]).toMatch(/appeltaart/i);
    expect(templateQuestions(removed, "en").join(" ")).toMatch(/sell|offer|get/i);
  });
});

describe("checking a question", () => {
  it("rejects a question that contains the old or the new value", () => {
    expect(checkQuestion("Kost de grote slagroomtaart nog steeds €24?", price).ok).toBe(false);
    expect(checkQuestion("Is the large cake now 27 euros?", price).ok).toBe(false);
    expect(checkQuestion("Are you closed on Sunday?", sunday).ok).toBe(false);
    expect(checkQuestion("What does the large cream cake cost?", price).ok).toBe(true);
  });

  it("rejects empty, long, multi-line and link-carrying questions", () => {
    expect(checkQuestion("", price).ok).toBe(false);
    expect(checkQuestion("Wat kost de taart? ".repeat(20), price).ok).toBe(false);
    expect(checkQuestion("Wat kost\nde taart?", price).ok).toBe(false);
    expect(checkQuestion("See https://example.test, what does it cost?", price).ok).toBe(false);
  });
});

describe("generating questions", () => {
  it("spreads the questions over the client's languages", async () => {
    const qs = await generateQuestions(price, { languages: ["nl", "en"], count: 4, llm: undefined, model: "" });
    expect(qs).toHaveLength(4);
    expect(qs.filter((q) => q.language === "nl")).toHaveLength(2);
    expect(qs.filter((q) => q.language === "en")).toHaveLength(2);
    expect(qs.every((q) => q.method === "template")).toBe(true);
    expect(new Set(qs.map((q) => q.text)).size).toBe(4);
  });

  it("uses the model's paraphrases, drops the ones that leak a value, and fills up with templates", async () => {
    const llm = fakeLlm({ questions: ["Hoeveel moet ik neertellen voor een grote slagroomtaart?", "Kost de grote taart nog €24?"] });
    const qs = await generateQuestions(price, { languages: ["nl"], count: 3, llm, model: "m", business: "Bakkerij" });
    expect(qs[0]).toEqual({ text: "Hoeveel moet ik neertellen voor een grote slagroomtaart?", language: "nl", method: "llm" });
    expect(qs.map((q) => q.text)).not.toContain("Kost de grote taart nog €24?");
    expect(qs).toHaveLength(3);
    expect(qs.slice(1).every((q) => q.method === "template")).toBe(true);
  });

  it("does not show the model the new value, so it cannot leak it", async () => {
    const llm = fakeLlm({ questions: [] });
    await generateQuestions(price, { languages: ["en"], count: 2, llm, model: "m" });
    expect(llm.prompts[0]).not.toMatch(/27/);
    expect(llm.prompts[0]).not.toMatch(/24/);
  });

  it("falls back to templates when the model fails", async () => {
    const llm = fakeLlm(new Error("ollama down"));
    const qs = await generateQuestions(sunday, { languages: ["en"], count: 2, llm, model: "m" });
    expect(qs).toHaveLength(2);
    expect(qs.every((q) => q.method === "template")).toBe(true);
  });
});
