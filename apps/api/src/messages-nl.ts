import { z } from "zod";

/**
 * The API's own words for people, in Dutch: what a refusal says (`error.message`) and what is
 * wrong with a field (`error.issues[].message`). The code says them in English; `inDutch` gives
 * the Dutch for a reader whose browser asks for it (`accept-language`). The terms are the web
 * app's glossary's (zender, rubriek, uploaden, archiveren, ...), in Belgian Dutch with "je".
 *
 * `messages-nl.test.ts` reads every such sentence in the source and fails on one that is not
 * here, so a new refusal comes with its Dutch.
 */
export const DUTCH: Readonly<Record<string, string>> = {
  // The website's waitlist
  "Send this from the website.": "Stuur dit vanaf de website.",
  "Send the form as a form.": "Stuur het formulier als formulier.",
  // Every call
  "Not found.": "Niet gevonden.",
  "Sign in first.": "Meld je eerst aan.",
  "Your role does not allow this.": "Je rol laat dit niet toe.",
  "The request is not valid.": "Wat er gevraagd werd, klopt niet.",
  "Send the body as application/json.": "Stuur de inhoud als application/json.",
  "Something went wrong on our side.": "Er liep iets mis bij ons.",
  "The request is too large.": "Wat er gestuurd werd, is te groot.",
  "Give something to change.": "Geef iets om te wijzigen.",
  "Names something that does not exist at this station.": "Noemt iets dat niet bestaat bij deze zender.",
  "Names something that does not exist in this organisation.": "Noemt iets dat niet bestaat in deze organisatie.",
  "Something still uses this, so it cannot be removed.": "Iets gebruikt dit nog, dus het kan niet verwijderd worden.",
  "This name is in use already.": "Deze naam is al in gebruik.",
  "This name is in use already at this station.": "Deze naam is al in gebruik bij deze zender.",

  // People and stations
  "Accounts are made by invitation.": "Een account maak je met een uitnodiging.",
  "Choose a name and a password to make your account.": "Kies een naam en een wachtwoord voor je account.",
  "This person is a member already.": "Deze persoon is al lid.",
  "An organisation keeps at least one owner.": "Een organisatie houdt minstens één eigenaar.",
  "An organisation with this slug exists already.": "Er bestaat al een organisatie met dit adres.",
  "A station with this slug exists already.": "Er bestaat al een zender met dit adres.",
  "Unknown station.": "Onbekende zender.",
  "Unknown or archived station.": "Onbekende of gearchiveerde zender.",
  "Only someone who can see this station can hear about its alerts.":
    "Alleen wie deze zender ziet, kan over zijn meldingen verwittigd worden.",

  // Library
  "A category with this name exists here already.": "Hier bestaat al een categorie met deze naam.",
  "A day part with this name exists already.": "Er bestaat al een dagdeel met deze naam.",
  "An artist with this name exists already.": "Er bestaat al een artiest met deze naam.",
  "An attribute with this name exists already.": "Er bestaat al een kenmerk met deze naam.",
  "Items still use this day part.": "Items gebruiken dit dagdeel nog.",
  "Move its items and sub-categories elsewhere first.": "Verplaats eerst de items en subcategorieën ervan.",
  "A category cannot sit below itself.": "Een categorie kan niet onder zichzelf staan.",
  "Unknown day part.": "Onbekend dagdeel.",
  "Unknown category.": "Onbekende categorie.",
  "Unknown attribute or value.": "Onbekend kenmerk of onbekende waarde.",
  "Not a value of this attribute.": "Geen waarde van dit kenmerk.",
  "A value is listed twice.": "Een waarde staat er twee keer.",
  "Playback must stop after it starts.": "Het afspelen moet stoppen nadat het begint.",
  "Must lie between the start and the end of playback.": "Moet tussen het begin en het einde van het afspelen liggen.",
  "Send the audio file as the body of the request.": "Stuur het audiobestand mee als inhoud.",
  "This is no upload of this item's audio. Send the file again.":
    "Dit is geen upload van de audio van dit item. Upload het bestand opnieuw.",
  "The file has not arrived whole. Send it again.": "Het bestand is niet volledig aangekomen. Upload het opnieuw.",
  "The file holds no audio that Tinbox can play.": "Het bestand bevat geen audio die Tinbox kan afspelen.",
  "There is nothing to hear in the file.": "Er is niets te horen in het bestand.",

  // Clocks and the schedule
  "Must be later than the fixed or soft start before it.": "Moet later zijn dan het vaste of zachte begin ervoor.",
  "This hour is on air or over, so its schedule stays as it is.":
    "Dit uur is op antenne of voorbij, dus de planning ervan blijft zoals ze is.",
  "This entry starts at a time the clock sets, so it stays where it is. Another item can be put in its place.":
    "Dit begint op een tijd die de klok vastlegt, dus het blijft waar het staat. Je kunt er wel een ander item zetten.",
  "Only an item can be taken out of an hour. A bulletin and a break are filled by their own pages.":
    "Alleen een item kan uit een uur gehaald worden. Een bulletin en een reclameblok vul je op hun eigen pagina.",
  "This item is not in the library or has no known length.":
    "Dit item staat niet in de bibliotheek of heeft geen gekende lengte.",
  "That is no other entry of this hour.": "Dat is geen ander onderdeel van dit uur.",
  "Only an item's place can be changed or locked.": "Alleen de plaats van een item kan gewijzigd of vastgezet worden.",
  "This category is not in the library.": "Deze categorie staat niet in de bibliotheek.",
  "Say what to look for: words, or an item.": "Zeg wat je zoekt: woorden, of een item.",
  "The last day comes before the first.": "De laatste dag valt voor de eerste.",

  // Ads
  "A campaign of its advertiser plays this spot, so it stays theirs.":
    "Een campagne van deze adverteerder speelt deze spot, dus hij blijft van hen.",
  "Only a spot or a promo from the library can be an advertiser's spot.":
    "Alleen een spot of een promo uit de bibliotheek kan een spot van een adverteerder zijn.",
  "Its spots have been on air, so it stays for the reports.":
    "De spots ervan zijn op antenne geweest, dus het blijft voor de rapporten.",
  "Its spots have been on air. Cancel it instead: it stays in the reports.":
    "De spots ervan zijn op antenne geweest. Annuleer de campagne: zo blijft ze in de rapporten.",
  "Another ad source fills this break type already: one source per break type.":
    "Een andere reclamebron vult dit bloktype al: één bron per bloktype.",
  "The last day lies before the first.": "De laatste dag valt voor de eerste.",
  "This spot is listed twice.": "Deze spot staat er twee keer.",
  "The spot ends before it starts.": "De spot eindigt voor hij begint.",
  "This rule is listed twice.": "Deze regel staat er twee keer.",
  "This name is listed twice.": "Deze naam staat er twee keer.",
  "Two names stand for the same break.": "Twee namen staan voor hetzelfde reclameblok.",
  "Ends before it starts.": "Eindigt voor het begint.",
  "A report covers a year at most.": "Een rapport loopt over hoogstens een jaar.",
  "This hour is on air or over, so its breaks stay as they are.":
    "Dit uur is op antenne of voorbij, dus de reclameblokken ervan blijven zoals ze zijn.",
  "The hour has no such break.": "Het uur heeft zo geen reclameblok.",
  "An ad source fills this break type: its spots come from the source's file.":
    "Een reclamebron vult dit bloktype: de spots komen uit het bestand van die bron.",
  "An ad source placed this spot. Change it in that planner.":
    "Een reclamebron plaatste deze spot. Wijzig hem in die planner.",
  "The break holds as much as its type allows.": "Het reclameblok bevat zoveel als zijn bloktype toelaat.",
  "Only a spot or a promo from the library can go in a break.":
    "Alleen een spot of een promo uit de bibliotheek kan in een reclameblok.",
  "The campaign does not play this spot at this station that day.":
    "De campagne speelt deze spot die dag niet bij deze zender.",
  "A campaign asked for this play. Change the campaign instead.":
    "Een campagne vroeg om deze uitzending. Wijzig in de plaats de campagne.",
  "The file is larger than a day's file can be.": "Het bestand is groter dan het bestand van een dag kan zijn.",

  // Bulletins
  "This feed has no source to read: its bulletins are sent in.":
    "Deze rubriek heeft geen bron om op te halen: de bulletins ervan worden geüpload.",
  "This feed is archived, so it takes no bulletins.": "Deze rubriek is gearchiveerd, dus ze neemt geen bulletins aan.",
  "This feed is archived, so its source is not read.":
    "Deze rubriek is gearchiveerd, dus de bron wordt niet opgehaald.",
  "The feed was changed while its source was being read. Try again.":
    "De rubriek werd gewijzigd terwijl de bron werd opgehaald. Probeer opnieuw.",
  "The source was read a moment ago. Try again in a few seconds.":
    "De bron werd net opgehaald. Probeer over enkele seconden opnieuw.",
  "Say how old a bulletin may be, in minutes.": "Zeg hoe oud een bulletin mag zijn, in minuten.",
  "Only the rule max_age has a maximum age.": "Alleen de regel max_age heeft een maximale leeftijd.",
  "Choose the item that plays instead.": "Kies het item dat in de plaats speelt.",
  "Only the fallback item names an item.": "Alleen het reserve-item noemt een item.",
  "Must be a web address that starts with http:// or https://.":
    "Moet een webadres zijn dat begint met http:// of https://.",
  "Leave the name and password out of the address.": "Laat de naam en het wachtwoord uit het adres.",
  "A name and password need an https:// address.": "Een naam en wachtwoord vragen een https://-adres.",

  // Streams, devices and boxes
  "Another stream of this station has this name.": "Een andere stream van deze zender heeft deze naam.",
  "This stream is archived, so it is not listened to.":
    "Deze stream is gearchiveerd, dus er wordt niet naar geluisterd.",
  "The stream was changed while it was listened to. Try again.":
    "De stream werd gewijzigd terwijl ernaar geluisterd werd. Probeer opnieuw.",
  "The stream was listened to a moment ago. Try again in a few seconds.":
    "Er werd net naar de stream geluisterd. Probeer over enkele seconden opnieuw.",
  "Leave the name and password out: a public stream has none.":
    "Laat de naam en het wachtwoord weg: een openbare stream heeft er geen.",
  "Port 0 is not a port a stream can be on.": "Poort 0 is geen poort waarop een stream kan staan.",
  "This address is not on the public internet.": "Dit adres staat niet op het openbare internet.",
  "Another device of this station has this name.": "Een ander studiotoestel van deze zender heeft deze naam.",
  "Tinbox has no driver of this name. Pick one from the list of drivers.":
    "Tinbox heeft geen driver met deze naam. Kies er een uit de lijst.",
  "Use letters, digits and signs only.": "Gebruik alleen letters, cijfers en tekens.",
  "There is a space at the start or the end.": "Er staat een spatie aan het begin of het einde.",
  "Give a name or a role to change.": "Geef een naam of een rol om te wijzigen.",
  "This code does not work. A code works once, for a day.":
    "Deze code werkt niet. Een code werkt één keer, gedurende een dag.",
  "This box's access was taken away. Make a new box instead.":
    "De toegang van deze box werd ingetrokken. Maak in de plaats een nieuwe box.",
  "There is no new system for this box.": "Er is geen nieuw systeem voor deze box.",
  "This batch names another box.": "Dit pakket noemt een andere box.",
  "This is not an Ed25519 public key.": "Dit is geen publieke Ed25519-sleutel.",
  "A part of the live sound holds sound.": "Een deel van het live geluid bevat geluid.",
  "A part of the live sound is sent as audio/mpeg.": "Een deel van het live geluid wordt als audio/mpeg gestuurd.",
  "When a part played is said as an RFC 3339 time.": "Wanneer een deel speelde, wordt als RFC 3339-tijd gegeven.",
};

/** Sentences with a name or a number in them: the English as a pattern, and its Dutch. */
const PATTERNS: readonly (readonly [RegExp, (...said: string[]) => string])[] = [
  [
    /^A station has at most (\d+) devices that are read\.$/,
    (n = "") => `Een zender leest hoogstens ${n} studiotoestellen uit.`,
  ],
  [
    /^A station has at most (\d+) streams that are listened to\.$/,
    (n = "") => `Een zender luistert naar hoogstens ${n} streams.`,
  ],
  [
    /^This hour holds (\d+) entries, and that is the most an hour takes\.$/,
    (n = "") => `Dit uur bevat ${n} onderdelen, en meer neemt een uur niet.`,
  ],
  [/^(.+) is not a break type of this station\.$/, (id = "") => `${id} is geen bloktype van deze zender.`],
  [/^The file is for (.+), not for (.+)\.$/, (a = "", b = "") => `Het bestand is voor ${a}, niet voor ${b}.`],
  [/^(.+) is not a spot of this advertiser\.$/, (id = "") => `${id} is geen spot van deze adverteerder.`],
  [
    /^(.+) is not a rule of this campaign at that station\.$/,
    (id = "") => `${id} is geen regel van deze campagne bij die zender.`,
  ],
];

/**
 * The Dutch of one of the API's sentences. One it does not know (a check of Zod's own, say)
 * stays as it was for a refusal, and becomes a plain "this is not right" for a field.
 */
export function inDutch(english: string, kind: "message" | "issue" = "message"): string {
  const known = DUTCH[english];
  if (known !== undefined) return known;
  for (const [pattern, dutch] of PATTERNS) {
    const found = pattern.exec(english);
    if (found) return dutch(...found.slice(1));
  }
  return kind === "issue" ? "Dit klopt niet." : english;
}

const Refusal = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});

/** A refusal of the API's own (`ErrorBody`) said in Dutch; any other answer stays as it is. */
export async function saidInDutch(answer: Response): Promise<Response> {
  if (!(answer.headers.get("content-type") ?? "").startsWith("application/json")) return answer;
  let body: unknown;
  try {
    body = await answer.clone().json();
  } catch {
    return answer;
  }
  const read = Refusal.safeParse(body);
  if (!read.success) return answer;
  const { code, message, issues } = read.data.error;
  const said = {
    error: {
      code,
      message: inDutch(message),
      ...(issues === undefined
        ? {}
        : { issues: issues.map((issue) => ({ path: issue.path, message: inDutch(issue.message, "issue") })) }),
    },
  };
  const headers = new Headers(answer.headers);
  headers.delete("content-length");
  headers.set("content-language", "nl-BE");
  return new Response(JSON.stringify(said), { status: answer.status, headers });
}
