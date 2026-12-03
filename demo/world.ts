/**
 * The demo world: three fictional businesses, what their websites say, and what each of their AI
 * agents knows. All names, addresses and numbers are invented; any likeness to a real business is
 * a coincidence.
 *
 * The state lives in one JSON file so the change script and the running world agree. Each business
 * has three agents that go stale in different ways:
 * - the website widget learns from a copy of the website taken at its weekly sync;
 * - the FAQ API answers from a FAQ someone wrote by hand once and has to update by hand;
 * - the assistant reads the live website data for every question (the control: never stale).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type BusinessId = "zoet" | "spaak" | "linde";

export interface Item {
  name: string;
  detail?: string;
  price: string;
}
export interface Hours {
  day: string; // Dutch weekday name
  open: string | null; // "08:00" or null when closed
  close: string | null;
}
export interface Business {
  id: BusinessId;
  name: string;
  kind: string;
  street: string;
  city: string;
  phone: string;
  email: string;
  items: Item[];
  hours: Hours[];
  /** Short policy lines, keyed so scenarios can change them. */
  policies: Record<string, string>;
  /** Bike shop only: stock list served as CSV. */
  stock?: { model: string; type: string; status: string }[];
}

export interface AgentKnowledge {
  /** When the widget last copied the website (weekly sync). */
  syncedAt: number;
  facts: string[];
}
export interface WorldState {
  businesses: Record<BusinessId, Business>;
  /** What each weekly-sync widget knows. */
  widget: Record<BusinessId, AgentKnowledge>;
  /** The hand-written FAQ behind each FAQ API. */
  faq: Record<BusinessId, AgentKnowledge>;
  applied: string[];
}

const WEEK = ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"];
const h = (day: string, open: string | null, close: string | null): Hours => ({ day, open, close });

export function baseline(): Record<BusinessId, Business> {
  return {
    zoet: {
      id: "zoet",
      name: "Bakkerij Zoet",
      kind: "Ambachtelijke bakkerij",
      street: "Kerkstraat 12",
      city: "Zandhoven",
      phone: "0123 45 67 89",
      email: "bestel@bakkerij-zoet.test",
      items: [
        { name: "Slagroomtaart groot", detail: "8–10 personen", price: "€22,00" },
        { name: "Slagroomtaart klein", detail: "4–6 personen", price: "€14,50" },
        { name: "Appeltaart", detail: "hele taart", price: "€15,00" },
        { name: "Volkorenbrood", detail: "800 gram", price: "€3,40" },
        { name: "Krentenbollen", detail: "6 stuks", price: "€3,40" },
        { name: "Roombotercroissant", price: "€1,60" },
      ],
      hours: [h("maandag", null, null), h("dinsdag", "08:00", "18:00"), h("woensdag", "08:00", "18:00"), h("donderdag", "08:00", "18:00"), h("vrijdag", "08:00", "18:00"), h("zaterdag", "08:00", "17:00"), h("zondag", null, null)],
      policies: {
        bestellen: "Taarten bestel je uiterlijk 2 dagen van tevoren.",
        bezorgen: "We bezorgen niet; ophalen in de winkel.",
      },
    },
    spaak: {
      id: "spaak",
      name: "Rijwielhuis De Spaak",
      kind: "Fietsenwinkel en werkplaats",
      street: "Molenweg 3",
      city: "Zandhoven",
      phone: "0123 98 76 54",
      email: "werkplaats@de-spaak.test",
      items: [
        { name: "Kleine onderhoudsbeurt", price: "€49,00" },
        { name: "Grote onderhoudsbeurt", price: "€89,00" },
        { name: "Band plakken", price: "€12,50" },
        { name: "Binnenband vervangen", price: "€19,50" },
        { name: "Remblokken vervangen", detail: "per wiel", price: "€17,50" },
      ],
      hours: [h("maandag", "13:00", "18:00"), h("dinsdag", "09:00", "18:00"), h("woensdag", "09:00", "18:00"), h("donderdag", "09:00", "18:00"), h("vrijdag", "09:00", "21:00"), h("zaterdag", "09:00", "17:00"), h("zondag", null, null)],
      policies: {
        leenfiets: "Tijdens een onderhoudsbeurt krijg je gratis een leenfiets.",
        garantie: "Op reparaties geven we 3 maanden garantie.",
      },
      stock: [
        { model: "Pendel 500", type: "e-bike", status: "op voorraad" },
        { model: "Stadsfiets Klassiek", type: "stadsfiets", status: "op voorraad" },
        { model: "Bakfiets Duo", type: "bakfiets", status: "uitverkocht" },
      ],
    },
    linde: {
      id: "linde",
      name: "Tandartspraktijk Lindelaan",
      kind: "Tandartspraktijk",
      street: "Lindelaan 40",
      city: "Zandhoven",
      phone: "0123 11 22 33",
      email: "balie@lindelaan.test",
      items: [
        { name: "Periodieke controle", price: "€27,50" },
        { name: "Gebitsreiniging", detail: "per 5 minuten", price: "€16,00" },
        { name: "Witte vulling", detail: "één vlak", price: "€58,00" },
      ],
      hours: [h("maandag", "08:00", "17:00"), h("dinsdag", "08:00", "17:00"), h("woensdag", "08:00", "17:00"), h("donderdag", "08:00", "20:00"), h("vrijdag", "08:00", "17:00"), h("zaterdag", null, null), h("zondag", null, null)],
      policies: {
        "nieuwe patiënten": "Wij nemen op dit moment geen nieuwe patiënten aan.",
        afzeggen: "Afzeggen kan kosteloos tot 24 uur voor je afspraak.",
        "niet verschenen": "Ben je niet verschenen, dan rekenen we €25,00.",
      },
    },
  };
}

/** The lines an agent learns from a website: one fact per line, in Dutch, like the site says it. */
export function factLines(b: Business): string[] {
  const lines: string[] = [];
  for (const i of b.items) lines.push(`${i.name}${i.detail ? ` (${i.detail})` : ""}: ${i.price}`);
  for (const d of b.hours) lines.push(`Openingstijden ${d.day}: ${d.open ? `${d.open}–${d.close}` : "gesloten"}`);
  for (const [k, v] of Object.entries(b.policies)) lines.push(`${k[0]!.toUpperCase()}${k.slice(1)}: ${v}`);
  for (const s of b.stock ?? []) lines.push(`${s.model} (${s.type}): ${s.status}`);
  lines.push(`Adres: ${b.street}, ${b.city}. Telefoon: ${b.phone}.`);
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Scenarios: the changes a business makes to its website

export interface Scenario {
  id: string;
  business: BusinessId;
  /** What changes, in words, for the demo script and the README. */
  description: string;
  /** Which source changes, for the walkthrough. */
  source: string;
  apply: (b: Business) => void;
}

const item = (b: Business, name: string) => {
  const i = b.items.find((x) => x.name === name);
  if (!i) throw new Error(`no item ${name}`);
  return i;
};
const day = (b: Business, d: string) => {
  const x = b.hours.find((y) => y.day === d);
  if (!x) throw new Error(`no day ${d}`);
  return x;
};

export const SCENARIOS: Scenario[] = [
  { id: "zoet-price", business: "zoet", source: "prijzen (loaded by JavaScript)", description: "Large whipped cream cake: €22,00 → €24,50", apply: (b) => void (item(b, "Slagroomtaart groot").price = "€24,50") },
  { id: "zoet-hours", business: "zoet", source: "openingstijden (HTML)", description: "Saturday closes at 15:00 instead of 17:00", apply: (b) => void (day(b, "zaterdag").close = "15:00") },
  { id: "spaak-price", business: "spaak", source: "tarieven (PDF)", description: "Small service: €49,00 → €59,00", apply: (b) => void (item(b, "Kleine onderhoudsbeurt").price = "€59,00") },
  { id: "spaak-stock", business: "spaak", source: "voorraad (CSV)", description: "Pendel 500 e-bike: in stock → sold out", apply: (b) => void (b.stock!.find((s) => s.model === "Pendel 500")!.status = "uitverkocht") },
  { id: "linde-policy", business: "linde", source: "praktijk (HTML)", description: "New patients: not accepted → welcome", apply: (b) => void (b.policies["nieuwe patiënten"] = "Nieuwe patiënten zijn welkom; inschrijven kan aan de balie.") },
  { id: "linde-cancel", business: "linde", source: "praktijk (HTML)", description: "Free cancellation: 24 hours → 48 hours before the appointment", apply: (b) => void (b.policies.afzeggen = "Afzeggen kan kosteloos tot 48 uur voor je afspraak.") },
  { id: "linde-hours", business: "linde", source: "home (JSON-LD)", description: "Friday closes at 13:00 instead of 17:00", apply: (b) => void (day(b, "vrijdag").close = "13:00") },
];

// ---------------------------------------------------------------------------------------------
// State file

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_STATE_FILE = join(HERE, ".state", "world.json");

export function freshState(now = Date.now()): WorldState {
  const businesses = baseline();
  const ids = Object.keys(businesses) as BusinessId[];
  const know = (at: number) => Object.fromEntries(ids.map((id) => [id, { syncedAt: at, facts: factLines(businesses[id]) }])) as Record<BusinessId, AgentKnowledge>;
  return { businesses, widget: know(now), faq: know(now), applied: [] };
}

export function loadState(file = DEFAULT_STATE_FILE): WorldState {
  if (!existsSync(file)) {
    const s = freshState();
    saveState(s, file);
    return s;
  }
  return JSON.parse(readFileSync(file, "utf8")) as WorldState;
}

export function saveState(s: WorldState, file = DEFAULT_STATE_FILE): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, file); // atomic: the running world never reads half a file
}

export function applyScenario(s: WorldState, id: string): Scenario {
  const sc = SCENARIOS.find((x) => x.id === id);
  if (!sc) throw new Error(`unknown scenario "${id}" (known: ${SCENARIOS.map((x) => x.id).join(", ")})`);
  if (s.applied.includes(id)) return sc;
  sc.apply(s.businesses[sc.business]);
  s.applied.push(id);
  return sc;
}

/** The weekly sync: the widget copies the website as it is now. */
export function syncWidget(s: WorldState, id: BusinessId, now = Date.now()): void {
  s.widget[id] = { syncedAt: now, facts: factLines(s.businesses[id]) };
}

/** Someone finally updates the FAQ by hand. */
export function updateFaq(s: WorldState, id: BusinessId, now = Date.now()): void {
  s.faq[id] = { syncedAt: now, facts: factLines(s.businesses[id]) };
}

export const WEEKDAYS = WEEK;
