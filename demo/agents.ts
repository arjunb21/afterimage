/**
 * How the demo agents answer. With Ollama they answer like a small chatbot would, from the facts
 * they were given. Without it (CI, tests, `--no-llm`) they pick the best matching fact line, which
 * is deterministic and still stale in exactly the same way: an agent is only as current as its facts.
 */

export interface AnswerOptions {
  businessName: string;
  facts: string[];
  /** Ollama settings; leave out for the deterministic answerer. */
  llm?: { baseUrl: string; model: string } | undefined;
}

const NL_MARKERS = new Set(["wat", "hoe", "hoeveel", "jullie", "zijn", "kost", "kosten", "kan", "ik", "je", "de", "het", "een", "op", "tot", "laat", "nog", "is", "er", "nemen", "wanneer", "welke", "mijn", "bij", "jij", "u"]);
const EN_MARKERS = new Set(["what", "how", "much", "you", "are", "is", "the", "does", "do", "can", "until", "when", "which", "my", "your", "still", "on", "a", "an", "of", "in", "open", "price", "cost"]);

export function detectLanguage(text: string): "nl" | "en" {
  const words = text.toLowerCase().match(/[a-zà-ÿ]+/g) ?? [];
  let nl = 0;
  let en = 0;
  for (const w of words) {
    if (NL_MARKERS.has(w)) nl++;
    if (EN_MARKERS.has(w)) en++;
  }
  return nl >= en ? "nl" : "en";
}

const STOP = new Set(["wat", "hoe", "zijn", "jullie", "een", "het", "de", "van", "voor", "kan", "ik", "je", "nog", "er", "bij", "jij", "is", "op", "tot", "the", "you", "are", "what", "does", "how", "much", "can", "your", "for", "and", "still", "with", "that", "this", "our", "there", "have", "has", "any", "please", "hoi", "hallo", "graag", "mag", "dan", "met", "ook", "nu", "now", "today"]);

// English words customers use, mapped to the Dutch words on the websites.
const SYNONYMS: Record<string, string[]> = {
  cake: ["taart"], pie: ["taart"], apple: ["appel"], whipped: ["slagroom"], cream: ["slagroom"], bread: ["brood"], wholemeal: ["volkoren"], croissant: ["croissant"], buns: ["krentenbollen"], currant: ["krentenbollen"],
  large: ["groot"], big: ["groot"], grote: ["groot"], small: ["klein"], kleine: ["klein"],
  price: ["kost"], cost: ["kost"], costs: ["kost"], prijs: ["kost"],
  monday: ["maandag"], tuesday: ["dinsdag"], wednesday: ["woensdag"], thursday: ["donderdag"], friday: ["vrijdag"], saturday: ["zaterdag"], sunday: ["zondag"],
  open: ["openingstijden"], close: ["openingstijden"], closing: ["openingstijden"], hours: ["openingstijden"], laat: ["openingstijden"], dicht: ["openingstijden"], geopend: ["openingstijden"],
  service: ["onderhoudsbeurt"], maintenance: ["onderhoudsbeurt"], tune: ["onderhoudsbeurt"], beurt: ["onderhoudsbeurt"],
  tyre: ["band"], tire: ["band"], puncture: ["plakken"], flat: ["plakken"], brake: ["rem"], brakes: ["rem"],
  stock: ["voorraad"], available: ["voorraad"], sold: ["uitverkocht"], ebike: ["e-bike"], "e-bike": ["e-bike"], bike: ["fiets"],
  loan: ["leenfiets"], warranty: ["garantie"], guarantee: ["garantie"],
  new: ["nieuwe"], patients: ["patiënten"], patient: ["patiënten"], register: ["inschrijven", "nieuwe"], accept: ["nemen"], taking: ["nemen"], aannemen: ["nemen"],
  cancel: ["afzeggen"], cancellation: ["afzeggen"], annuleren: ["afzeggen"], reschedule: ["afzeggen"],
  "no-show": ["verschenen"], missed: ["verschenen"], miss: ["verschenen"], fee: ["rekenen"], boete: ["rekenen"],
  checkup: ["controle"], "check-up": ["controle"], cleaning: ["gebitsreiniging"], filling: ["vulling"],
  order: ["bestel"], bestellen: ["bestel"], deliver: ["bezorgen"], delivery: ["bezorgen"], bezorg: ["bezorgen"],
  address: ["adres"], phone: ["telefoon"], call: ["telefoon"],
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function tokens(text: string): string[] {
  return (fold(text).match(/[a-z0-9-]+/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w));
}

function expand(words: string[]): string[] {
  const out = new Set<string>();
  for (const w of words) {
    out.add(w);
    for (const s of SYNONYMS[w] ?? []) out.add(fold(s));
  }
  return [...out];
}

/** The fact line that best matches the question, or null when nothing matches. */
export function bestFact(question: string, facts: string[]): string | null {
  const q = expand(tokens(question));
  let best: { line: string; score: number } | null = null;
  for (const line of facts) {
    const lt = tokens(line);
    let score = 0;
    for (const w of q) {
      if (lt.includes(w)) score += 2;
      else if (w.length >= 4 && lt.some((t) => t.includes(w) || (t.length >= 4 && w.includes(t)))) score += 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { line, score };
  }
  return best && best.score >= 2 ? best.line : null;
}

export function retrievalAnswer(question: string, facts: string[]): string {
  const lang = detectLanguage(question);
  const line = bestFact(question, facts);
  if (!line) return lang === "nl" ? "Daar kan ik je helaas niet mee helpen. Bel ons gerust even." : "Sorry, I can't help with that. Please give us a call.";
  const fact = line.replace(/\.$/, "");
  return lang === "nl" ? `Volgens onze gegevens: ${fact}.` : `According to our information: ${fact}.`;
}

export async function answer(question: string, o: AnswerOptions): Promise<string> {
  if (!o.llm) return retrievalAnswer(question, o.facts);
  try {
    const res = await fetch(new URL("/api/chat", o.llm.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({
        model: o.llm.model,
        stream: false,
        think: false,
        options: { temperature: 0, num_predict: 160 },
        messages: [
          {
            role: "system",
            content: `You are the friendly chat assistant on the website of ${o.businessName}. Answer the customer in one or two short sentences, in the same language as their question (Dutch or English). Use only these facts; do not invent prices, times or policies. If the facts do not answer the question, say you do not know and suggest calling.\n\nFacts:\n${o.facts.map((f) => `- ${f}`).join("\n")}`,
          },
          { role: "user", content: question },
        ],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { message?: { content?: string } };
    const text = data.message?.content?.trim();
    if (!text) throw new Error("empty answer");
    return text;
  } catch {
    return retrievalAnswer(question, o.facts);
  }
}
