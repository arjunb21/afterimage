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
