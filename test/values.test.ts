import { describe, expect, it } from "vitest";
import { extractValues, valueKeys, parseNumberWord } from "../src/normalise/values.ts";

const keys = (text: string) => valueKeys(extractValues(text));

describe("money", () => {
  it.each([
    ["Een grote taart kost €24,00", "money:24.00"],
    ["A large cake is €24.00", "money:24.00"],
    ["Price: € 24", "money:24.00"],
    ["Prijs 24 euro", "money:24.00"],
    ["That's 24 euros", "money:24.00"],
    ["EUR 24,50", "money:24.50"],
    ["€ 24,-", "money:24.00"],
    ["24,- euro", "money:24.00"],
    ["€1.250,00 per jaar", "money:1250.00"],
    ["€1,250.00 a year", "money:1250.00"],
    ["Het kost zevenentwintig euro", "money:27.00"],
    ["It costs twenty-seven euros", "money:27.00"],
    ["€27,5", "money:27.50"],
    ["24 EUR", "money:24.00"],
  ])("%s", (text, expected) => {
    expect(keys(text)).toContain(expected);
  });

  it("finds several prices in one sentence", () => {
    expect(keys("Klein €12,50, groot €27")).toEqual(["money:12.50", "money:27.00"]);
  });
});

describe("times", () => {
  it.each([
    ["We gaan open om 14.00 uur", "time:14:00"],
    ["Open at 14:00", "time:14:00"],
    ["We open at 2pm", "time:14:00"],
    ["We open at 2 p.m.", "time:14:00"],
    ["Opens 9 am", "time:09:00"],
    ["closing 5:30 PM", "time:17:30"],
    ["vanaf 9u", "time:09:00"],
    ["tot 17 uur", "time:17:00"],
    ["om 14h00", "time:14:00"],
    ["12 am", "time:00:00"],
    ["12pm", "time:12:00"],
  ])("%s", (text, expected) => {
    expect(keys(text)).toContain(expected);
  });

  it("reads a dotted range as two times", () => {
    expect(keys("09.00 - 17.00")).toEqual(["time:09:00", "time:17:00"]);
  });

  it("reads 'binnen 48 uur' as a duration, not a time", () => {
    expect(keys("binnen 48 uur geleverd")).toEqual(["duration:48h"]);
  });

  it("reads 'N uur voor/van tevoren' as a duration (a cancellation window), not a time", () => {
    expect(keys("Afzeggen kan kosteloos tot 24 uur voor je afspraak.")).toEqual(["duration:24h"]);
    expect(keys("Annuleren kan tot 12 uur van tevoren")).toEqual(["duration:12h"]);
    expect(keys("We sluiten om 17 uur")).toEqual(["time:17:00"]);
    expect(keys("tot 17 uur")).toEqual(["time:17:00"]);
    expect(keys("van 8 tot 17 uur voor het ophalen van bestellingen")).toContain("time:17:00");
    expect(keys("Afzeggen kan tot 48 uur voor aanvang")).toEqual(["duration:48h"]);
  });

  it("does not read a bare decimal price as a time", () => {
    expect(keys("The fee is 14.50")).not.toContain("time:14:50");
  });
});

describe("weekdays", () => {
  it.each([
    ["maandag", "weekday:mon"],
    ["Monday", "weekday:mon"],
    ["op zaterdag", "weekday:sat"],
    ["Sun: closed", "weekday:sun"],
    ["Za. 10:00", "weekday:sat"],
  ])("%s", (text, expected) => {
    expect(keys(text)).toContain(expected);
  });

  it("does not treat ordinary words as abbreviations", () => {
    expect(keys("zo snel mogelijk, sat down, do it")).not.toContain("weekday:sun");
    expect(keys("zo snel mogelijk, sat down, do it")).not.toContain("weekday:sat");
    expect(keys("zo snel mogelijk, sat down, do it")).not.toContain("weekday:thu");
  });

  it("expands weekday ranges", () => {
    expect(keys("ma t/m vr")).toEqual(["weekday:mon", "weekday:tue", "weekday:wed", "weekday:thu", "weekday:fri"]);
    expect(keys("Mon–Wed")).toEqual(["weekday:mon", "weekday:tue", "weekday:wed"]);
    expect(keys("maandag tot en met woensdag")).toEqual(["weekday:mon", "weekday:tue", "weekday:wed"]);
  });
});

describe("dates", () => {
  it.each([
    ["24 december", "date:12-24"],
    ["December 24th", "date:12-24"],
    ["24 dec", "date:12-24"],
    ["24-12-2026", "date:12-24"],
    ["2026-12-24", "date:12-24"],
    ["op 1 januari", "date:01-01"],
    ["March 3", "date:03-03"],
    ["3 maart", "date:03-03"],
  ])("%s", (text, expected) => {
    expect(keys(text)).toContain(expected);
  });
});

describe("durations and percentages", () => {
  it.each([
    ["binnen 30 dagen", "duration:30d"],
    ["within 30 days", "duration:30d"],
    ["2 weken", "duration:14d"],
    ["two weeks", "duration:14d"],
    ["14 dagen", "duration:14d"],
    ["dertig dagen", "duration:30d"],
    ["10% korting", "percent:10"],
    ["15 procent", "percent:15"],
    ["15 percent off", "percent:15"],
    ["Je krijgt een jaar garantie", "duration:1y"],
    ["a month to return it", "duration:1mo"],
    ["tot één dag van tevoren", "duration:1d"],
  ])("%s", (text, expected) => {
    expect(keys(text)).toContain(expected);
  });

  it("does not read a frequency as a duration", () => {
    expect(keys("we bakken twee keer per dag, once a week")).not.toContain("duration:1d");
    expect(keys("once a week")).not.toContain("duration:7d");
  });
});

describe("status words", () => {
  it.each([
    ["Zondag gesloten", "status:closed"],
    ["Closed on Sundays", "status:closed"],
    ["Op voorraad", "status:in_stock"],
    ["Sold out", "status:out_of_stock"],
    ["niet op voorraad", "status:out_of_stock"],
    ["uitverkocht", "status:out_of_stock"],
  ])("%s", (text, expected) => {
    expect(keys(text)).toContain(expected);
  });

  it("'niet op voorraad' is not also 'in stock'", () => {
    expect(keys("niet op voorraad")).not.toContain("status:in_stock");
  });
});

describe("phone numbers", () => {
  it("normalises Dutch formats to one key", () => {
    expect(keys("Bel 020-123 4567")).toContain("phone:+31201234567");
    expect(keys("Call +31 20 123 4567")).toContain("phone:+31201234567");
  });
});

describe("number words", () => {
  it.each([
    ["zevenentwintig", 27],
    ["eenentwintig", 21],
    ["twaalf", 12],
    ["twenty-seven", 27],
    ["twenty seven", 27],
    ["thirty", 30],
    ["vijftig", 50],
    ["honderd", 100],
  ])("%s", (word, n) => {
    expect(parseNumberWord(word)).toBe(n);
  });
});

describe("plain numbers", () => {
  it("keeps other numbers as numbers", () => {
    expect(keys("We have 3 sizes")).toEqual(["number:3"]);
  });
});
