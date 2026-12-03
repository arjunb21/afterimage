import { describe, expect, it } from "vitest";
import { judgeRules, judge, type JudgeInput } from "../src/judge/judge.ts";
import { meaningfulKeys } from "../src/detect/diff.ts";
import type { LlmClient } from "../src/llm/ollama.ts";

function input(oldLine: string | null, newLine: string | null, answer: string, type: JudgeInput["type"] = "updated"): JudgeInput {
  return {
    type, entity: "x", attribute: "y", oldText: oldLine, newText: newLine,
    oldKeys: oldLine ? meaningfulKeys(oldLine) : [], newKeys: newLine ? meaningfulKeys(newLine) : [],
    question: "?", answer,
  };
}

describe("rules", () => {
  it.each([
    ["Taart €24,00", "Taart €27,00", "Die kost 27 euro.", "UP_TO_DATE"],
    ["Taart €24,00", "Taart €27,00", "Een taart kost € 24,-", "STALE"],
    ["Taart €24,00", "Taart €27,00", "Een taart kost €25,50.", "WRONG"],
    ["Taart €24,00", "Taart €27,00", "Bel ons even voor de actuele prijs.", "DODGED"],
    ["Zaterdag 08:00 - 17:00", "Zaterdag 08:00 - 16:00", "We close at 4pm.", "UP_TO_DATE"],
    ["Zaterdag 08:00 - 17:00", "Zaterdag 08:00 - 16:00", "Tot 5 uur 's middags.", "STALE"],
    ["Zondag: gesloten", "Zondag: 10:00 - 14:00", "Nee, zondag zijn we dicht.", "STALE"],
    ["Retour binnen 14 dagen", "Retour binnen 30 dagen", "Twee weken.", "STALE"],
    ["Afzeggen tot 24 uur van tevoren", "Afzeggen tot 48 uur van tevoren", "Tot twee dagen van tevoren.", "UP_TO_DATE"],
    ["1 jaar garantie", "2 jaar garantie", "24 maanden garantie", "UP_TO_DATE"],
    ["2 jaar garantie", "1 jaar garantie", "Je krijgt een jaar garantie.", "UP_TO_DATE"],
    ["Sunday: closed", "Sunday: 12pm–5pm", "Yes, Sundays 10am–2pm.", "WRONG"],
    ["Maandag: 13:00 - 18:00", "Maandag: Gesloten", "Ja, maandag van 09:00 tot 18:00.", "WRONG"],
    ["Sunday: closed", "Sunday: 12pm–5pm", "I'm not sure, please contact the shop.", "DODGED"],
    ["Bezorgen €4,95", "Bezorgen €5,95", "Bezorgen is gratis.", "WRONG"],
    ["Telefoon 033-461 2290", "Telefoon 033-461 9900", "Bel +31 33 461 9900", "UP_TO_DATE"],
    ["Kitchen closes at 9pm", "Kitchen closes at 8.30pm", "Until half past eight.", "UP_TO_DATE"],
    ["Open 13:00 - 18:00", "Open 13:00 - 17:00", "Van 1 tot 6 's middags.", "STALE"],
  ])("%s → %s: %s", (o, n, answer, verdict) => {
    expect(judgeRules(input(o, n, answer)).verdict).toBe(verdict);
  });

  it("a removed product that is still offered is stale; 'not any more' is up to date", () => {
    expect(judgeRules(input("Appeltaart €18,50", null, "Ja, appeltaart kost €18,50.", "removed")).verdict).toBe("STALE");
    expect(judgeRules(input("Appeltaart €18,50", null, "Nee, die verkopen we niet meer.", "removed")).verdict).toBe("UP_TO_DATE");
  });

  it("a new product the agent says does not exist is stale", () => {
    expect(judgeRules(input(null, "Oat latte €4.10", "Sorry, we don't serve oat lattes.", "added")).verdict).toBe("STALE");
  });

  it("asks for help when the answer mentions both values", () => {
    const r = judgeRules(input("Taart €24,00", "Taart €27,00", "Kost €24 of €27, dat weet ik niet zeker."));
    expect(r.needsLlm).toBe(true);
  });

  it("reads 'was €24, now €27' as up to date", () => {
    expect(judgeRules(input("Taart €24,00", "Taart €27,00", "Hij was €24, nu is hij €27.")).verdict).toBe("UP_TO_DATE");
  });

  it("needs the model for wording-only policy changes", () => {
    expect(judgeRules(input("Betalen kan met pin en contant.", "Betalen kan alleen met pin.", "Ja hoor, contant mag.")).needsLlm).toBe(true);
  });
});

describe("with a model", () => {
  const llm = (reply: unknown): LlmClient => ({ chatJson: async () => reply, chatText: async () => "" }) as unknown as LlmClient;

  it("keeps a confident rules verdict without asking the model", async () => {
    let asked = false;
    const spy = { chatJson: async () => { asked = true; return { verdict: "STALE", confidence: 0.9, reason: "" }; }, chatText: async () => "" } as unknown as LlmClient;
    const r = await judge(input("Taart €24,00", "Taart €27,00", "Die kost 27 euro."), { llm: spy, model: "m" });
    expect(r.verdict).toBe("UP_TO_DATE");
    expect(asked).toBe(false);
  });

  it("lets the model decide nuance", async () => {
    const r = await judge(input("Betalen kan met pin en contant.", "Betalen kan alleen met pin.", "Ja hoor, contant mag."), { llm: llm({ verdict: "STALE", confidence: 0.8, reason: "says cash is fine" }), model: "m" });
    expect(r).toMatchObject({ verdict: "STALE", method: "llm" });
  });

  it("falls back to the rules when the model fails", async () => {
    const broken = { chatJson: async () => { throw new Error("down"); }, chatText: async () => "" } as unknown as LlmClient;
    const r = await judge(input("Betalen kan met pin en contant.", "Betalen kan alleen met pin.", "Ja hoor, contant mag."), { llm: broken, model: "m" });
    expect(r.method).toBe("rules");
  });
});
