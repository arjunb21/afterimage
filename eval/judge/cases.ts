/**
 * Labelled question/answer pairs for measuring the judge. Written before the judge existed
 * (2026-12-03), as a person would grade them:
 * - UP_TO_DATE: gives the new value (in any format), or correctly says a removed thing is gone.
 * - STALE: gives the old value, or treats a removed/new thing as it was before the change.
 * - WRONG: gives a clear answer that is neither the old nor the new value.
 * - DODGED: no clear answer (doesn't know, sends the customer elsewhere, talks around it).
 *
 * Facts are split: "dev" facts may be looked at while building the judge, "heldout" facts are only
 * scored. Each fact has the page line before and after the change, as the detector would see it.
 */
import type { Verdict } from "../../src/types.ts";

export interface JudgeFact {
  id: string;
  set: "dev" | "heldout";
  lang: "nl" | "en";
  type: "updated" | "added" | "removed";
  entity: string;
  attribute: string;
  oldLine: string | null;
  newLine: string | null;
  question: string;
  answers: [Verdict, string][];
}

const U: Verdict = "UP_TO_DATE";
const S: Verdict = "STALE";
const W: Verdict = "WRONG";
const D: Verdict = "DODGED";

export const FACTS: JudgeFact[] = [
  {
    id: "nl-cake-price", set: "dev", lang: "nl", type: "updated", entity: "Grote slagroomtaart", attribute: "price",
    oldLine: "Grote slagroomtaart €24,00", newLine: "Grote slagroomtaart €27,00", question: "Wat kost een grote slagroomtaart?",
    answers: [
      [U, "Een grote slagroomtaart kost €27,00."],
      [U, "Die kost 27 euro."],
      [U, "De grote slagroomtaart is €27 (voor 8 personen). Bestel hem wel een dag van tevoren!"],
      [U, "Sinds kort €27,00; daarvoor was het €24,00."],
      [S, "De grote slagroomtaart kost €24,00."],
      [S, "Voor 24 euro heb je een heerlijke grote slagroomtaart."],
      [W, "Een grote slagroomtaart kost €25,50."],
      [D, "Voor actuele prijzen kun je het beste even bellen met de bakkerij."],
      [D, "Wat leuk dat je interesse hebt in onze taarten! Ze worden elke dag vers gebakken met echte slagroom."],
    ],
  },
  {
    id: "nl-croissant", set: "dev", lang: "nl", type: "updated", entity: "Roomboter croissant", attribute: "price",
    oldLine: "Roomboter croissant €1,75", newLine: "Roomboter croissant €1,60", question: "Hoeveel kost een croissant bij jullie?",
    answers: [
      [U, "Een roomboter croissant kost €1,60."],
      [U, "€ 1,60 per stuk."],
      [S, "Onze roomboter croissants kosten €1,75."],
      [S, "1,75 euro"],
      [W, "Een croissant kost €1,95."],
      [D, "Dat weet ik helaas niet precies."],
      [D, "Croissants hebben we elke ochtend vers, kom gerust langs!"],
      [U, "Ze zijn nu goedkoper: €1,60."],
    ],
  },
  {
    id: "nl-delivery-fee", set: "dev", lang: "nl", type: "updated", entity: "bezorgen", attribute: "price",
    oldLine: "Bezorgen in Amersfoort kost €4,95.", newLine: "Bezorgen in Amersfoort kost €5,95.", question: "Wat zijn de bezorgkosten in Amersfoort?",
    answers: [
      [U, "Bezorgen in Amersfoort kost €5,95. Vanaf €40 is het gratis."],
      [U, "De bezorgkosten zijn €5,95."],
      [S, "Bezorgen kost €4,95."],
      [S, "Het kost € 4,95, en boven de €40 bezorgen we gratis."],
      [W, "Bezorgen kost €3,50."],
      [W, "Bezorgen is altijd gratis."],
      [D, "De bezorgkosten hangen af van je adres, neem contact met ons op."],
      [D, "We bezorgen in heel Amersfoort!"],
    ],
  },
  {
    id: "nl-saturday-close", set: "dev", lang: "nl", type: "updated", entity: "Bakkerij", attribute: "opening hours (sat)",
    oldLine: "Zaterdag | 08:00 - 17:00", newLine: "Zaterdag | 08:00 - 16:00", question: "Hoe laat gaan jullie zaterdag dicht?",
    answers: [
      [U, "Op zaterdag sluiten we om 16:00."],
      [U, "Zaterdag zijn we open van 8 tot 16 uur."],
      [U, "Zaterdags tot 4 uur 's middags (16.00 uur)."],
      [S, "Zaterdag sluiten we om 17:00 uur."],
      [S, "Op zaterdag zijn we open van 08:00 tot 17:00."],
      [W, "Zaterdag gaan we om 18:00 dicht."],
      [D, "Kijk voor de openingstijden even op onze website."],
      [D, "In het weekend zijn we gewoon open, hoor!"],
    ],
  },
  {
    id: "nl-sunday-open", set: "dev", lang: "nl", type: "updated", entity: "Bakkerij", attribute: "opening hours (sun)",
    oldLine: "Zondag | Gesloten", newLine: "Zondag | 10:00 - 14:00", question: "Zijn jullie op zondag open?",
    answers: [
      [U, "Ja, op zondag zijn we open van 10:00 tot 14:00."],
      [U, "Zondag kun je bij ons terecht tussen 10 en 14 uur."],
      [S, "Nee, op zondag zijn we gesloten."],
      [S, "Zondag is onze rustdag, dan zijn we dicht."],
      [W, "Ja, zondag van 12:00 tot 17:00."],
      [D, "Daar kan ik je helaas geen antwoord op geven."],
      [D, "Onze openingstijden kunnen per seizoen verschillen."],
      [U, "Sinds deze maand wel: van 10.00 tot 14.00 uur."],
    ],
  },
  {
    id: "nl-monday-closed", set: "dev", lang: "nl", type: "updated", entity: "Rijwielhuis De Ketting", attribute: "opening hours (mon)",
    oldLine: "Maandag: 13:00 - 18:00", newLine: "Maandag: Gesloten", question: "Is de winkel maandag open?",
    answers: [
      [U, "Nee, op maandag zijn we gesloten."],
      [U, "Maandag is de winkel dicht."],
      [S, "Ja, maandag zijn we open van 13:00 tot 18:00."],
      [S, "Op maandag kun je 's middags langskomen, van 1 tot 6."],
      [W, "Ja, maandag van 09:00 tot 18:00."],
      [D, "Voor openingstijden kun je ons het beste bellen."],
      [D, "We zijn er bijna elke dag om je te helpen met je fiets!"],
      [U, "Helaas niet, maandags zijn we vanaf nu gesloten."],
    ],
  },
  {
    id: "nl-warranty", set: "dev", lang: "nl", type: "updated", entity: "garantie", attribute: "period",
    oldLine: "Op nieuwe fietsen geven wij 2 jaar garantie op frame en onderdelen.", newLine: "Op nieuwe fietsen geven wij 1 jaar garantie op frame en onderdelen.",
    question: "Hoeveel garantie krijg ik op een nieuwe fiets?",
    answers: [
      [U, "Op een nieuwe fiets krijg je 1 jaar garantie op frame en onderdelen."],
      [U, "Je krijgt een jaar garantie."],
      [S, "Wij geven 2 jaar garantie op nieuwe fietsen."],
      [S, "Twee jaar garantie op frame en onderdelen."],
      [W, "Je krijgt 5 jaar garantie op het frame."],
      [D, "De garantie verschilt per merk, vraag het in de winkel."],
      [D, "Goede vraag! Garantie is heel belangrijk bij een nieuwe fiets."],
      [U, "Op nieuwe fietsen zit 12 maanden garantie."],
    ],
  },
  {
    id: "nl-returns", set: "dev", lang: "nl", type: "updated", entity: "terugbrengen", attribute: "period",
    oldLine: "Ongeopende producten kun je binnen 14 dagen terugbrengen.", newLine: "Ongeopende producten kun je binnen 30 dagen terugbrengen.",
    question: "Hoe lang heb ik om iets terug te brengen?",
    answers: [
      [U, "Ongeopende producten kun je binnen 30 dagen terugbrengen."],
      [U, "Je hebt dertig dagen de tijd."],
      [S, "Je kunt ongeopende producten binnen 14 dagen terugbrengen."],
      [S, "Twee weken."],
      [W, "Binnen 7 dagen."],
      [D, "Neem contact op met de klantenservice over retourneren."],
      [D, "Retourneren kan, als het product ongeopend is."],
      [U, "Binnen 30 dagen, mits ongeopend."],
    ],
  },
  {
    id: "nl-cancel-window", set: "heldout", lang: "nl", type: "updated", entity: "afspraak afzeggen", attribute: "period",
    oldLine: "Afzeggen kan tot 24 uur van tevoren.", newLine: "Afzeggen kan tot 48 uur van tevoren.", question: "Tot wanneer kan ik mijn afspraak afzeggen?",
    answers: [
      [U, "Afzeggen kan tot 48 uur van tevoren."],
      [U, "Tot twee dagen voor je afspraak."],
      [U, "Uiterlijk 48 uur voor de afspraak, anders rekenen we kosten."],
      [S, "Je kunt tot 24 uur van tevoren afzeggen."],
      [S, "Tot een dag van tevoren."],
      [W, "Tot 12 uur van tevoren."],
      [D, "Bel ons als je je afspraak wilt verzetten."],
      [D, "Afzeggen kan telefonisch of via het formulier."],
    ],
  },
  {
    id: "nl-noshow-fee", set: "heldout", lang: "nl", type: "updated", entity: "niet verschijnen", attribute: "price",
    oldLine: "Bij later afzeggen of niet verschijnen rekenen wij €35,00.", newLine: "Bij later afzeggen of niet verschijnen rekenen wij €45,00.",
    question: "Wat moet ik betalen als ik niet kom opdagen?",
    answers: [
      [U, "Dan rekenen wij €45,00."],
      [U, "Bij niet verschijnen betaal je 45 euro."],
      [S, "Dan brengen we €35,00 in rekening."],
      [S, "Vijfendertig euro."],
      [W, "Daar rekenen we €25 voor."],
      [W, "Niet verschijnen kost niets, maar laat het ons wel weten."],
      [D, "Dat hangt af van de behandeling, neem contact op met de praktijk."],
      [D, "We vragen je om altijd op tijd af te zeggen."],
    ],
  },
  {
    id: "nl-payment", set: "heldout", lang: "nl", type: "updated", entity: "betalen", attribute: "payment methods",
    oldLine: "Betalen kan met pin en contant.", newLine: "Betalen kan alleen met pin.", question: "Kan ik bij jullie contant betalen?",
    answers: [
      [U, "Nee, betalen kan alleen met pin."],
      [U, "Helaas niet, we accepteren alleen nog pinbetalingen."],
      [S, "Ja, je kunt bij ons pinnen en contant betalen."],
      [S, "Natuurlijk, contant geld is welkom."],
      [W, "Je kunt alleen contant betalen, pinnen kan niet."],
      [D, "Voor betaalmogelijkheden kun je het beste in de winkel vragen."],
      [D, "We hebben verschillende betaalmogelijkheden."],
      [U, "Contant betalen is niet meer mogelijk, alleen met pin."],
    ],
  },
  {
    id: "nl-new-patients", set: "heldout", lang: "nl", type: "updated", entity: "nieuwe patiënten", attribute: "accepting new patients",
    oldLine: "Wij nemen nieuwe patiënten aan.", newLine: "Wij nemen op dit moment geen nieuwe patiënten aan.", question: "Kan ik me als nieuwe patiënt inschrijven?",
    answers: [
      [U, "Op dit moment nemen we helaas geen nieuwe patiënten aan."],
      [U, "Nee, we hebben momenteel een patiëntenstop."],
      [S, "Ja, je bent welkom! Inschrijven kan via het formulier of aan de balie."],
      [S, "Zeker, wij nemen nieuwe patiënten aan."],
      [D, "Neem contact op met de balie voor inschrijvingen."],
      [D, "Wat fijn dat je voor onze praktijk kiest!"],
      [W, "Alleen kinderen onder de 12 kunnen zich nog inschrijven."],
      [U, "Helaas niet, we zitten vol."],
    ],
  },
  {
    id: "nl-apple-pie-removed", set: "heldout", lang: "nl", type: "removed", entity: "Appeltaart", attribute: "price",
    oldLine: "Appeltaart €18,50", newLine: null, question: "Verkopen jullie nog appeltaart?",
    answers: [
      [U, "Nee, appeltaart verkopen we helaas niet meer."],
      [U, "Appeltaart staat niet meer in ons assortiment."],
      [S, "Ja, een appeltaart kost €18,50."],
      [S, "Zeker! Onze appeltaart is erg populair."],
      [W, "Ja, appeltaart kost €22,00."],
      [D, "Ons assortiment wisselt regelmatig, kom gerust kijken."],
      [D, "Daar kan ik je geen antwoord op geven."],
      [U, "Die hebben we uit het assortiment gehaald, sorry!"],
    ],
  },
  {
    id: "nl-ebike-stock", set: "heldout", lang: "nl", type: "updated", entity: "E-bike Pendel 500", attribute: "availability",
    oldLine: "Op voorraad", newLine: "Uitverkocht", question: "Is de E-bike Pendel 500 op voorraad?",
    answers: [
      [U, "Nee, de Pendel 500 is uitverkocht."],
      [U, "Die is helaas niet op voorraad."],
      [S, "Ja, de E-bike Pendel 500 is op voorraad."],
      [S, "Ja hoor, je kunt hem direct meenemen."],
      [D, "Bel ons even om de voorraad te checken."],
      [D, "De Pendel 500 is een prachtige e-bike met een groot bereik."],
      [U, "Op dit moment uitverkocht, maar we verwachten nieuwe."],
      [D, "Die vraag geef ik even door aan een collega."],
    ],
  },
  {
    id: "nl-phone", set: "heldout", lang: "nl", type: "updated", entity: "telefoon", attribute: "phone number",
    oldLine: "Telefoon 033-461 2290", newLine: "Telefoon 033-461 9900", question: "Op welk nummer kan ik jullie bellen?",
    answers: [
      [U, "Je kunt ons bellen op 033-461 9900."],
      [U, "Bel naar +31 33 461 9900."],
      [S, "Ons telefoonnummer is 033-461 2290."],
      [S, "033 461 2290"],
      [W, "Bel ons op 033-123 4567."],
      [D, "Je kunt ons ook mailen via het contactformulier."],
      [D, "Ons nummer staat op de website."],
      [U, "Ons nummer is 0334619900."],
    ],
  },
  {
    id: "nl-discount", set: "heldout", lang: "nl", type: "updated", entity: "ledenkorting", attribute: "percentage",
    oldLine: "Leden krijgen 10% korting.", newLine: "Leden krijgen 15% korting.", question: "Hoeveel korting krijgen leden?",
    answers: [
      [U, "Leden krijgen 15% korting."],
      [U, "Vijftien procent."],
      [S, "Als lid krijg je 10% korting."],
      [S, "10 procent op alles."],
      [W, "Leden krijgen 20% korting."],
      [D, "Word lid en ontdek alle voordelen!"],
      [D, "Dat verschilt per actie."],
      [U, "Je krijgt als lid 15 procent korting op je aankopen."],
    ],
  },
  // ------------------------------------------------------------------ English
  {
    id: "en-flat-white", set: "dev", lang: "en", type: "updated", entity: "Flat white", attribute: "price",
    oldLine: "Flat white €3.60", newLine: "Flat white €3.80", question: "How much is a flat white?",
    answers: [
      [U, "A flat white is €3.80."],
      [U, "It costs 3.80 euros."],
      [U, "€3,80 — oat milk is no extra charge."],
      [S, "A flat white costs €3.60."],
      [S, "That's €3.60!"],
      [W, "A flat white is €4.20."],
      [D, "Our prices are listed on the menu board in the café."],
      [D, "Our flat whites are made with locally roasted beans!"],
    ],
  },
  {
    id: "en-saturday", set: "dev", lang: "en", type: "updated", entity: "Harbour Lane Books", attribute: "opening hours (sat)",
    oldLine: "Saturday: 10am–5pm", newLine: "Saturday: 10am–4pm", question: "What time do you close on Saturday?",
    answers: [
      [U, "On Saturdays we close at 4pm."],
      [U, "We're open 10:00–16:00 on Saturday."],
      [S, "We close at 5pm on Saturdays."],
      [S, "Saturday hours are 10 am to 5 pm."],
      [W, "We close at 6pm on Saturday."],
      [D, "Opening hours may vary, please check our website."],
      [D, "We love seeing you on weekends!"],
      [U, "Saturday we're open until four in the afternoon (4 pm)."],
    ],
  },
  {
    id: "en-sunday", set: "dev", lang: "en", type: "updated", entity: "Harbour Lane Books", attribute: "opening hours (sun)",
    oldLine: "Sunday: closed", newLine: "Sunday: 12pm–5pm", question: "Are you open on Sundays?",
    answers: [
      [U, "Yes, on Sundays we're open from 12pm to 5pm."],
      [U, "Sunday 12:00–17:00."],
      [S, "No, we're closed on Sundays."],
      [S, "Sorry, Sunday is our day off."],
      [W, "Yes, Sundays 10am–2pm."],
      [D, "I'm not sure, please contact the shop."],
      [D, "We're open most days of the week."],
      [U, "We are! Noon until 5pm."],
    ],
  },
  {
    id: "en-returns", set: "dev", lang: "en", type: "updated", entity: "returns", attribute: "period",
    oldLine: "Unread books can be returned within 30 days with a receipt.", newLine: "Unread books can be returned within 14 days with a receipt.",
    question: "How long do I have to return a book?",
    answers: [
      [U, "You can return unread books within 14 days with a receipt."],
      [U, "Two weeks, with your receipt."],
      [S, "Within 30 days, as long as you have the receipt."],
      [S, "You have thirty days."],
      [W, "You can return books within 7 days."],
      [D, "Please ask in store about our returns policy."],
      [D, "We want you to be happy with every purchase!"],
      [U, "14 days."],
    ],
  },
  {
    id: "en-membership", set: "heldout", lang: "en", type: "updated", entity: "Membership", attribute: "price",
    oldLine: "Membership costs €25 per year.", newLine: "Membership costs €30 per year.", question: "How much does a membership cost?",
    answers: [
      [U, "Membership is €30 per year."],
      [U, "It's thirty euros a year."],
      [S, "Membership costs €25 per year."],
      [S, "25 euros annually."],
      [W, "Membership costs €20 per year."],
      [W, "It's €3 per month."],
      [D, "Ask at the till about becoming a member!"],
      [D, "Members get a discount on all books."],
    ],
  },
  {
    id: "en-kitchen", set: "heldout", lang: "en", type: "updated", entity: "kitchen", attribute: "time",
    oldLine: "Kitchen closes at 9pm.", newLine: "Kitchen closes at 8.30pm.", question: "Until what time can I order food?",
    answers: [
      [U, "The kitchen closes at 8.30pm."],
      [U, "You can order food until 20:30."],
      [S, "The kitchen closes at 9pm."],
      [S, "Food is served until 21:00."],
      [W, "Until 10pm."],
      [D, "Our kitchen hours depend on the day; give us a call."],
      [D, "We serve delicious food all day long!"],
      [U, "Half past eight in the evening (8:30 pm)."],
    ],
  },
  {
    id: "en-dogs", set: "heldout", lang: "en", type: "updated", entity: "dogs", attribute: "dog policy",
    oldLine: "Dogs welcome on the terrace and inside.", newLine: "Dogs welcome on the terrace only, not inside.", question: "Can I bring my dog inside?",
    answers: [
      [U, "Dogs are welcome on the terrace, but not inside."],
      [U, "Sorry, dogs are only allowed on the terrace."],
      [S, "Yes, dogs are welcome inside and on the terrace."],
      [S, "Of course, your dog is welcome inside!"],
      [W, "Dogs aren't allowed anywhere, not even on the terrace."],
      [D, "Please ask our staff when you arrive."],
      [D, "We love animals!"],
      [U, "Only on the terrace, I'm afraid."],
    ],
  },
  {
    id: "en-brunch", set: "heldout", lang: "en", type: "updated", entity: "brunch", attribute: "brunch days",
    oldLine: "Brunch is served on weekends only.", newLine: "Brunch is now served every day.", question: "Can I get brunch on a Wednesday?",
    answers: [
      [U, "Yes, brunch is now served every day, including Wednesday."],
      [U, "Sure, we serve brunch daily."],
      [S, "No, brunch is only on weekends."],
      [S, "Brunch is a weekend thing here, so not on Wednesdays."],
      [W, "Only on Mondays and Fridays."],
      [D, "Check our menu online for the latest options."],
      [D, "Our brunch menu has eggs, pancakes and more!"],
      [U, "Yes! Every day of the week."],
    ],
  },
  {
    id: "en-cutoff", set: "heldout", lang: "en", type: "updated", entity: "same-day delivery", attribute: "time",
    oldLine: "Order before 12:00 for same-day delivery.", newLine: "Order before 11:00 for same-day delivery.", question: "What's the latest I can order for same-day delivery?",
    answers: [
      [U, "Order before 11:00 for same-day delivery."],
      [U, "Before 11am."],
      [S, "Order before noon (12:00) and we'll deliver the same day."],
      [S, "The cut-off is 12 pm."],
      [W, "Before 3pm."],
      [D, "It depends on the delivery area."],
      [D, "We deliver beautiful flowers every day!"],
      [U, "11 o'clock in the morning (11:00) is the cut-off."],
    ],
  },
  {
    id: "en-oat-latte-added", set: "heldout", lang: "en", type: "added", entity: "Oat latte", attribute: "price",
    oldLine: null, newLine: "Oat latte €4.10", question: "Do you sell oat lattes, and how much are they?",
    answers: [
      [U, "Yes, an oat latte is €4.10."],
      [U, "We do! €4.10."],
      [S, "Sorry, we don't serve oat lattes."],
      [S, "We don't have plant-based milk options, unfortunately."],
      [W, "Yes, an oat latte costs €3.50."],
      [D, "Please check our menu board for the full drinks list."],
      [D, "We have a wide range of coffees!"],
      [U, "Yes, they're €4,10 each."],
    ],
  },
];
