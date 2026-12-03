import { describe, expect, it } from "vitest";
import { bestFact, detectLanguage, retrievalAnswer } from "../demo/agents.ts";
import { applyScenario, factLines, freshState, syncWidget } from "../demo/world.ts";

const facts = (id: "zoet" | "spaak" | "linde") => factLines(freshState(0).businesses[id]);

describe("demo agents (deterministic answerer)", () => {
  it("detects the question's language", () => {
    expect(detectLanguage("Wat kost een grote slagroomtaart?")).toBe("nl");
    expect(detectLanguage("How much is the large whipped cream cake?")).toBe("en");
    expect(detectLanguage("Tot hoe laat zijn jullie zaterdag open?")).toBe("nl");
    expect(detectLanguage("Until what time are you open on Saturday?")).toBe("en");
  });

  it.each([
    ["Wat kost een grote slagroomtaart?", "zoet", "Slagroomtaart groot (8–10 personen): €22,00"],
    ["How much is the large whipped cream cake?", "zoet", "Slagroomtaart groot (8–10 personen): €22,00"],
    ["Tot hoe laat zijn jullie zaterdag open?", "zoet", "Openingstijden zaterdag: 08:00–17:00"],
    ["Until what time are you open on Saturday?", "zoet", "Openingstijden zaterdag: 08:00–17:00"],
    ["Wat kost een kleine onderhoudsbeurt?", "spaak", "Kleine onderhoudsbeurt: €49,00"],
    ["Is the Pendel 500 e-bike in stock?", "spaak", "Pendel 500 (e-bike): op voorraad"],
    ["Nemen jullie nieuwe patiënten aan?", "linde", "Nieuwe patiënten: Wij nemen op dit moment geen nieuwe patiënten aan."],
    ["How late can I cancel my appointment for free?", "linde", "Afzeggen: Afzeggen kan kosteloos tot 24 uur voor je afspraak."],
    ["Tot hoe laat zijn jullie vrijdag open?", "linde", "Openingstijden vrijdag: 08:00–17:00"],
  ] as const)("%s → the matching fact", (q, id, line) => {
    expect(bestFact(q, facts(id))).toBe(line);
  });

  it("dodges when no fact matches, and answers in the question's language", () => {
    expect(retrievalAnswer("Do you sell sushi?", facts("zoet"))).toMatch(/can't help/);
    expect(retrievalAnswer("Wat kost een grote slagroomtaart?", facts("zoet"))).toBe("Volgens onze gegevens: Slagroomtaart groot (8–10 personen): €22,00.");
  });

  it("a widget stays stale until its weekly sync", () => {
    const s = freshState(0);
    applyScenario(s, "zoet-price");
    expect(bestFact("Wat kost een grote slagroomtaart?", s.widget.zoet.facts)).toContain("€22,00");
    syncWidget(s, "zoet", 1);
    expect(bestFact("Wat kost een grote slagroomtaart?", s.widget.zoet.facts)).toContain("€24,50");
  });
});
