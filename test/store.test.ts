import { describe, expect, it } from "vitest";
import { Store } from "../src/store/store.ts";

const fact = (key: string, value: string, keys: string[]) => ({ factKey: key, entity: key, attribute: "price", valueText: value, valueKeys: keys });

describe("store", () => {
  it("keeps snapshots and returns the latest per source", () => {
    const s = Store.open(":memory:");
    s.saveSnapshot({ clientId: "c", sourceId: "a", fetchedAt: 1, hash: "h1", render: "fetch", records: [{ text: "one" }] });
    const id2 = s.saveSnapshot({ clientId: "c", sourceId: "a", fetchedAt: 2, hash: "h2", render: "browser", records: [{ text: "two" }] });
    const latest = s.latestSnapshot("c", "a");
    expect(latest?.id).toBe(id2);
    expect(latest?.records).toEqual([{ text: "two" }]);
    expect(s.latestSnapshot("c", "b")).toBeUndefined();
  });

  it("keeps a version history of facts", () => {
    const s = Store.open(":memory:");
    s.syncFacts("c", "a", [fact("taart", "€24", ["money:24.00"]), fact("brood", "€3", ["money:3.00"])], 100, 1);
    let r = s.syncFacts("c", "a", [fact("taart", "€27", ["money:27.00"]), fact("brood", "€3", ["money:3.00"])], 200, 2);
    expect(r).toEqual({ opened: 1, closed: 1 });
    r = s.syncFacts("c", "a", [fact("taart", "€27", ["money:27.00"])], 300, 3);
    expect(r).toEqual({ opened: 0, closed: 1 });
    const history = s.factHistory("c", "a", "taart");
    expect(history.map((f) => [f.valueText, f.validFrom, f.validTo])).toEqual([
      ["€24", 100, 200],
      ["€27", 200, null],
    ]);
    expect(s.currentFacts("c").map((f) => f.factKey)).toEqual(["taart"]);
  });

  it("records source failures for backoff, and clears them on success", () => {
    const s = Store.open(":memory:");
    s.markSourceFailure("c", "a", 10, "HTTP 503", 70);
    s.markSourceFailure("c", "a", 70, "HTTP 503", 190);
    expect(s.sourceState("c", "a")).toMatchObject({ consecutiveFailures: 2, lastError: "HTTP 503", nextAttemptAt: 190 });
    s.markSourceSuccess("c", "a", 200, "fetch");
    expect(s.sourceState("c", "a")).toMatchObject({ consecutiveFailures: 0, lastError: null, lastSuccessAt: 200 });
  });

  it("stores change events", () => {
    const s = Store.open(":memory:");
    const id = s.saveChange({
      clientId: "c", sourceId: "a", type: "updated", entity: "taart", attribute: "price", oldText: "€24", newText: "€27",
      oldValue: "€24.00", newValue: "€27.00", oldKeys: ["money:24.00"], newKeys: ["money:27.00"], factKey: "taart",
      meaningful: true, reason: "a value changed", method: "rules", detectedAt: 500, previousFetchAt: 400, snapshotId: 2,
    });
    const c = s.getChange(id)!;
    expect(c).toMatchObject({ entity: "taart", newKeys: ["money:27.00"], meaningful: true, previousFetchAt: 400 });
    expect(s.listChanges({ clientId: "c" })).toHaveLength(1);
  });

  it("purges old snapshots but always keeps the latest one per source", () => {
    const s = Store.open(":memory:");
    for (let t = 1; t <= 5; t++) s.saveSnapshot({ clientId: "c", sourceId: "a", fetchedAt: t, hash: `h${t}`, render: "fetch", records: [] });
    const r = s.purge("c", { snapshotsBefore: 100, answersBefore: 0, screenshotsBefore: 0 });
    expect(r.snapshots).toBe(4);
    expect(s.latestSnapshot("c", "a")?.fetchedAt).toBe(5);
  });
});
