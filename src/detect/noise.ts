/**
 * Noise: parts of a page that change all the time but are never a fact a customer asks an agent
 * about. They are masked before comparing two versions of a page, so they never trigger an alert.
 *
 * Masking is deliberately narrow: "Laatst bijgewerkt: 3 december" is noise, but "Gesloten op
 * 24 december" is a fact, so dates are only masked after an "updated/posted" phrase.
 */

const DATEISH = String.raw`(?:\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}(?:e|st|nd|rd|th)?\s+[\p{L}]{3,10}\.?(?:\s+\d{4})?|[\p{L}]{3,10}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?(?:\s+\d{4})?|vandaag|gisteren|today|yesterday)`;
const CLOCK = String.raw`(?:\s*(?:om|at|,)?\s*\d{1,2}[:.]\d{2}(?::\d{2})?(?:\s*uur)?)?`;

const RULES: [RegExp, string][] = [
  // "Laatst bijgewerkt: 3 december 2026 om 10:15", "Last updated on Dec 3, 2026"
  [
    new RegExp(
      String.raw`(?:laatst\s+bijgewerkt|laatste\s+update|bijgewerkt|last\s+updated|last\s+modified|updated|gewijzigd|gepubliceerd|published|geplaatst|posted|gedrukt|afgedrukt|printed|gegenereerd|generated|aangemaakt|created)\s*:?\s*(?:op|on)?\s*${DATEISH}${CLOCK}`,
      "giu",
    ),
    "{updated}",
  ],
  // "3 minuten geleden", "2 hours ago"
  [/\b\d+\s*(?:seconden|seconde|seconds?|secs?|minuten|minuut|minutes?|mins?|uur|uren|hours?|hrs?|dagen|dag|days?|weken|week|weeks?)\s+(?:geleden|ago)\b/giu, "{ago}"],
  [/\b(?:zojuist|net nu|just now|a moment ago)\b/giu, "{ago}"],
  // ISO timestamps and clocks with seconds
  [/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/gu, "{timestamp}"],
  [/\b\d{1,2}:\d{2}:\d{2}\b/gu, "{clock}"],
  // "Vandaag: dinsdag 3 december", "Today is Tuesday, December 3"
  [/\b(?:vandaag|today)\s*(?:is(?:\s+het)?)?\s*:?\s*(?:[\p{L}]+dag|[\p{L}]+day)?,?\s*\d{1,2}\s+[\p{L}]{3,10}(?:\s+\d{4})?/giu, "{today}"],
  [/\b(?:vandaag|today)\s*(?:is(?:\s+het)?)?\s*:?\s*(?:[\p{L}]+dag|[\p{L}]+day),?\s*[\p{L}]{3,10}\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?/giu, "{today}"],
  // Copyright years
  [/(?:©|\(c\)|copyright)\s*\d{4}(?:\s*[-–]\s*\d{4})?/giu, "© {year}"],
  // Counters: views, visitors, people watching
  [
    /\b\d[\d.,]*\s*(?:views|weergaven|bezoekers|visitors|keer bekeken|times viewed|kijkers|viewers|mensen bekijken dit|people are viewing(?: this)?|online|likes|volgers|followers|shares)\b/giu,
    "{counter}",
  ],
  [/\b(?:bekeken|viewed)\s+\d[\d.,]*\s*(?:keer|times)\b/giu, "{counter}"],
  // Ratings and review counts
  [/\b\d(?:[.,]\d)?\s*(?:van|out of|\/)\s*5(?:\s*(?:sterren|stars))?/giu, "{rating}"],
  [/\b\d[\d.,]*\s*(?:beoordelingen|reviews?|recensies|ratings?|sterren|stars)\b/giu, "{reviews}"],
  // Stock counters: the count is noise, the status ("op voorraad") is not.
  [/\b(?:nog|still|only|slechts|maar)\s+\d+\s+(?=(?:op voorraad|stuks? op voorraad|left|in stock|beschikbaar|available))/giu, "{count} "],
  [/\b\d+\s+(?:stuks?\s+)?(?=op voorraad|in stock)/giu, "{count} "],
  // Session ids, hashes, cache busters
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu, "{token}"],
  [/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\b/gu, "{token}"],
];

/** Lower-cases, collapses spaces and replaces every noise pattern with a placeholder. */
export function maskNoise(text: string): string {
  let t = text.normalize("NFKC");
  for (const [re, repl] of RULES) t = t.replace(re, repl);
  return t.replace(/\s+/g, " ").trim().toLowerCase();
}

const COOKIE = /cookie/i;
const COOKIE_ACTION = /(accept|akkoord|toestaan|allow|weiger|reject|we use|wij gebruiken|gebruikt cookies|uses cookies|instellingen|settings|privacy|toestemming|consent)/i;
const AD_LABEL = /^(advertentie|advertisement|advertorial|gesponsord|sponsored|reclame|ad)\b\s*:?/i;

/** Records that are noise as a whole: cookie notices, ad labels, or nothing but noise placeholders. */
export function isNoiseRecord(text: string): boolean {
  if (COOKIE.test(text) && COOKIE_ACTION.test(text)) return true;
  if (AD_LABEL.test(text.trim())) return true;
  const rest = maskNoise(text)
    .replace(/\{[a-z]+\}/g, "")
    .replace(/© ?/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
  return rest.length === 0;
}
