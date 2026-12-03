/**
 * The change script: change the demo businesses' websites, and fix their agents.
 *
 *   node demo/change.ts list                 the scenarios
 *   node demo/change.ts apply <id>|all       change a website (the agents do not know yet)
 *   node demo/change.ts sync [business]      the weekly sync: widgets copy the website again
 *   node demo/change.ts faq [business]       someone updates the FAQ by hand
 *   node demo/change.ts status               what each agent knows vs the website
 *   node demo/change.ts reset                back to the start
 */
import { applyScenario, DEFAULT_STATE_FILE, factLines, freshState, loadState, saveState, SCENARIOS, syncWidget, updateFaq, type BusinessId } from "./world.ts";

const [cmd = "list", arg] = process.argv.slice(2);
const file = process.env.DEMO_STATE_FILE ?? DEFAULT_STATE_FILE;
const out = (l = "") => process.stdout.write(`${l}\n`);
const ids: BusinessId[] = ["zoet", "spaak", "linde"];
const pick = (a: string | undefined): BusinessId[] => {
  if (!a || a === "all") return ids;
  if (!ids.includes(a as BusinessId)) throw new Error(`unknown business "${a}" (zoet, spaak, linde)`);
  return [a as BusinessId];
};

try {
  const s = loadState(file);
  switch (cmd) {
    case "list":
      for (const sc of SCENARIOS) out(`${s.applied.includes(sc.id) ? "[x]" : "[ ]"} ${sc.id.padEnd(13)} ${sc.description}  (${sc.source})`);
      break;
    case "apply": {
      const todo = arg === "all" ? SCENARIOS.map((x) => x.id) : [arg ?? ""];
      for (const id of todo) out(`changed: ${applyScenario(s, id).description}`);
      saveState(s, file);
      out("The websites changed. The widgets learn it at their next weekly sync, the FAQs when someone updates them by hand.");
      break;
    }
    case "sync":
      for (const id of pick(arg)) syncWidget(s, id);
      saveState(s, file);
      out(`weekly sync done for ${pick(arg).join(", ")}: the widgets now know the current websites`);
      break;
    case "faq":
      for (const id of pick(arg)) updateFaq(s, id);
      saveState(s, file);
      out(`FAQ updated by hand for ${pick(arg).join(", ")}`);
      break;
    case "status":
      for (const id of ids) {
        const site = new Set(factLines(s.businesses[id]));
        const behind = (facts: string[]) => facts.filter((f) => !site.has(f)).length;
        out(`${s.businesses[id].name}: widget ${behind(s.widget[id].facts) ? `${behind(s.widget[id].facts)} fact(s) behind` : "current"}, FAQ ${behind(s.faq[id].facts) ? `${behind(s.faq[id].facts)} fact(s) behind` : "current"}, assistant always current`);
      }
      break;
    case "reset":
      saveState(freshState(), file);
      out("demo world reset");
      break;
    default:
      throw new Error(`unknown command "${cmd}" (list, apply, sync, faq, status, reset)`);
  }
} catch (e) {
  process.stderr.write(`change: ${(e as Error).message}\n`);
  process.exitCode = 1;
}
