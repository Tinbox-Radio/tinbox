import type { Advertiser, AdvertiserBody, AdvertiserChange, Sector } from "../api/ads.ts";
import type { Standing } from "./advertiser-words.ts";
import type { Asked } from "./clock-form-words.ts";
import { nameKey } from "./item-form-words.ts";
import { say, type Lang } from "./language.ts";
import { counted } from "./words.ts";

/**
 * The form that makes or changes an advertiser (the code's client): what was typed, what shows
 * to be wrong with it before anything is sent, and what is sent. An advertiser is the organisation's, so the form is
 * the same at every station. Whether a mail address is one, and that a name is taken, the API
 * says.
 */

/** The choice of the sector field that names a sector the organisation does not have yet. */
export const NEW_SECTOR = "new";

/** The form as it was typed: text, until it is checked. */
export interface TypedAdvertiser {
  name: string;
  /** A sector's id, empty for none, or `NEW_SECTOR` for the one named in `newSector`. */
  sector: string;
  newSector: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  vat: string;
  reference: string;
  manager: string;
  notes: string;
}

export const blankAdvertiser = (): TypedAdvertiser => ({
  name: "",
  sector: "",
  newSector: "",
  contact: "",
  phone: "",
  email: "",
  address: "",
  vat: "",
  reference: "",
  manager: "",
  notes: "",
});

/** The form of an advertiser that exists: what is known of them, and nothing where nothing is. */
export const typedAdvertiserOf = (client: Advertiser): TypedAdvertiser => ({
  name: client.name,
  sector: client.sectorId ?? "",
  newSector: "",
  contact: client.contactName ?? "",
  phone: client.phone ?? "",
  email: client.email ?? "",
  address: client.address ?? "",
  vat: client.vatNumber ?? "",
  reference: client.reference ?? "",
  manager: client.accountManager ?? "",
  notes: client.notes ?? "",
});

// ---------- The sector ----------

/** What the form asks for as the advertiser's sector. */
export type SectorAsked =
  | { kind: "none" }
  /** One the organisation has. */
  | { kind: "known"; id: string }
  /** One to make first, by this name. */
  | { kind: "new"; name: string };

/**
 * The sector the form asks for. A new sector by the name of one that exists, in whatever
 * spelling, is that one: the API would refuse a second by its name.
 */
export function sectorAsked(
  typed: Pick<TypedAdvertiser, "sector" | "newSector">,
  sectors: readonly Sector[],
): SectorAsked {
  if (typed.sector === "") return { kind: "none" };
  if (typed.sector !== NEW_SECTOR) return { kind: "known", id: typed.sector };
  const key = nameKey(typed.newSector);
  const known = sectors.find((sector) => nameKey(sector.name) === key);
  return known === undefined ? { kind: "new", name: typed.newSector.trim() } : { kind: "known", id: known.id };
}

/** What a sector is for, under the field that chooses it. */
export const sectorHint = (lang: Lang): string =>
  say(lang, {
    en: "A line of business, such as bakeries. Where a campaign asks for it, two advertisers of one sector do not share an ad break.",
    nl: "Een branche, zoals bakkerijen. Waar een campagne erom vraagt, delen twee adverteerders uit één sector geen reclameblok.",
  });

/** Under the name of a new sector: that the organisation has it already, when it has. */
export function newSectorHint(
  typed: Pick<TypedAdvertiser, "sector" | "newSector">,
  sectors: readonly Sector[],
  lang: Lang,
): string {
  const asked = sectorAsked(typed, sectors);
  if (typed.sector === NEW_SECTOR && asked.kind === "known") {
    const known = sectors.find((sector) => sector.id === asked.id);
    if (known !== undefined) {
      return say(lang, {
        en: `"${known.name}" is a sector already: the advertiser joins it.`,
        nl: `"${known.name}" is al een sector: de adverteerder komt erbij.`,
      });
    }
  }
  return say(lang, {
    en: "It is made with the advertiser, for others to join.",
    nl: "Hij wordt met de adverteerder gemaakt, zodat anderen erbij kunnen.",
  });
}

/**
 * The sectors the field offers. One the advertiser is in stays on offer when the list no longer
 * has it (somebody removed it while the form was open): the field then still says what is set.
 */
export function sectorChoices(
  sectors: readonly Sector[],
  typed: Pick<TypedAdvertiser, "sector">,
  lang: Lang = "en",
): Sector[] {
  const gone =
    typed.sector !== "" && typed.sector !== NEW_SECTOR && !sectors.some((sector) => sector.id === typed.sector);
  const name = say(lang, { en: "A sector that is gone", nl: "Een sector die er niet meer is" });
  return gone ? [...sectors, { id: typed.sector, name }] : [...sectors];
}

// ---------- What shows to be wrong ----------

/** The most characters the API takes for each text. */
export const MOST = {
  name: 200,
  newSector: 200,
  contact: 200,
  phone: 60,
  email: 254,
  address: 500,
  vat: 40,
  reference: 60,
  manager: 200,
  notes: 4000,
} as const satisfies Partial<Record<keyof TypedAdvertiser, number>>;

type Text = keyof typeof MOST;

export type AdvertiserProblems = Partial<Record<Text, string>>;

const TEXTS: readonly Text[] = [
  "name",
  "newSector",
  "contact",
  "phone",
  "email",
  "address",
  "vat",
  "reference",
  "manager",
  "notes",
];

/** Something before an @, and after it a name with a dot in it: what every mail address has. */
const LOOKS_LIKE_MAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/u;

/** What shows to be wrong with the form before anything is sent. */
export function advertiserProblems(typed: TypedAdvertiser, lang: Lang): AdvertiserProblems {
  const problems: AdvertiserProblems = {};
  for (const text of TEXTS) {
    if (text === "newSector" && typed.sector !== NEW_SECTOR) continue;
    if (typed[text].trim().length > MOST[text]) {
      problems[text] = say(lang, {
        en: `This takes ${MOST[text]} characters at most.`,
        nl: `Dit is hoogstens ${MOST[text]} tekens lang.`,
      });
    }
  }
  if (nameKey(typed.name) === "") {
    problems.name = say(lang, { en: "Give the advertiser a name.", nl: "Geef de adverteerder een naam." });
  }
  if (typed.sector === NEW_SECTOR && nameKey(typed.newSector) === "") {
    problems.newSector = say(lang, {
      en: "Give the sector a name, or choose another.",
      nl: "Geef de sector een naam, of kies een andere.",
    });
  }
  const email = typed.email.trim();
  if (email !== "" && problems.email === undefined && !LOOKS_LIKE_MAIL.test(email)) {
    problems.email = say(lang, {
      en: "This does not look like a mail address.",
      nl: "Dit lijkt geen mailadres.",
    });
  }
  return problems;
}

export const hasAdvertiserProblems = (problems: AdvertiserProblems): boolean => Object.keys(problems).length > 0;

// ---------- What is sent ----------

/** A text as it is sent: without the white space around it, and null when nothing is left. */
const said = (text: string): string | null => {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
};

/** A new client, whole. The sector is the one the form asked for, made first where it was new. */
export const advertiserBodyOf = (typed: TypedAdvertiser, sectorId: string | null): AdvertiserBody => ({
  name: typed.name.trim(),
  sectorId,
  reference: said(typed.reference),
  contactName: said(typed.contact),
  email: said(typed.email),
  phone: said(typed.phone),
  address: said(typed.address),
  vatNumber: said(typed.vat),
  accountManager: said(typed.manager),
  notes: said(typed.notes),
});

const FIELDS = [
  "name",
  "sectorId",
  "reference",
  "contactName",
  "email",
  "phone",
  "address",
  "vatNumber",
  "accountManager",
  "notes",
] as const satisfies readonly (keyof AdvertiserBody)[];

/**
 * What differs between the client and the form: only that is sent. Null when nothing differs,
 * and then nothing is sent at all.
 */
export function advertiserChange(
  was: Advertiser,
  typed: TypedAdvertiser,
  sectorId: string | null,
): AdvertiserChange | null {
  const now = advertiserBodyOf(typed, sectorId);
  const change: AdvertiserChange = {};
  let differs = false;
  for (const field of FIELDS) {
    if (now[field] === was[field]) continue;
    differs = true;
    // Each field is copied under its own name, so the name and its value stay one kind.
    if (field === "name") change.name = now.name;
    else change[field] = now[field];
  }
  return differs ? change : null;
}

/**
 * Whether saving the form changes anything: a field differs, or a sector has to be made (the
 * client then joins it, which differs too).
 */
export function isAdvertiserChanged(was: Advertiser, typed: TypedAdvertiser, sectors: readonly Sector[]): boolean {
  const asked = sectorAsked(typed, sectors);
  if (asked.kind === "new") return true;
  return advertiserChange(was, typed, asked.kind === "known" ? asked.id : null) !== null;
}

/**
 * What saving does beyond the client's own page, said beside the button: another sector moves
 * spots, because it decides whose spots a campaign keeps out of its breaks.
 */
export function advertiserSavingWords(
  was: Pick<Advertiser, "sectorId"> | undefined,
  typed: Pick<TypedAdvertiser, "sector" | "newSector">,
  sectors: readonly Sector[],
  standing: Pick<Standing, "live"> | undefined,
  lang: Lang,
): string | null {
  if (was === undefined || standing === undefined || standing.live.length === 0) return null;
  const asked = sectorAsked(typed, sectors);
  const sectorId = asked.kind === "known" ? asked.id : null;
  if (asked.kind !== "new" && sectorId === was.sectorId) return null;
  const count = standing.live.length;
  return say(lang, {
    en: `Another sector plans their ${count === 1 ? "campaign" : `${count} campaigns`} again at every station: which spots share an ad break with theirs follows the sector.`,
    nl: `Een andere sector plant ${count === 1 ? "hun campagne" : `hun ${count} campagnes`} opnieuw in op elke zender: welke spots een reclameblok met de hunne delen, volgt de sector.`,
  });
}

/** What the button that saves says. */
export const advertiserSaveWords = (isNew: boolean, saving: boolean, lang: Lang): string =>
  isNew
    ? saving
      ? say(lang, { en: "Adding the advertiser…", nl: "Adverteerder toevoegen…" })
      : say(lang, { en: "Add the advertiser", nl: "Adverteerder toevoegen" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save", nl: "Bewaren" });

// ---------- Archiving an advertiser ----------

/** What is asked before an advertiser is archived or brought back. */
export function awayAdvertiserWords(
  client: Pick<Advertiser, "name" | "archived">,
  standing: Pick<Standing, "live">,
  lang: Lang,
): Asked {
  if (client.archived) {
    return {
      question: say(lang, { en: `Bring "${client.name}" back?`, nl: `"${client.name}" terugzetten?` }),
      said: say(lang, {
        en: "They stand among the organisation's advertisers again, also while nothing is booked for them.",
        nl: "Ze staan weer tussen de adverteerders van de organisatie, ook zolang er niets voor hen geboekt is.",
      }),
      yes: say(lang, { en: "Bring them back", nl: "Terugzetten" }),
      doing: say(lang, { en: "Bringing them back…", nl: "Terugzetten…" }),
    };
  }
  const booked = standing.live.length;
  return {
    question: say(lang, { en: `Archive "${client.name}"?`, nl: `"${client.name}" archiveren?` }),
    said:
      booked > 0
        ? say(lang, {
            en: `Nothing changes on air: their ${counted(booked, "campaign", "campaigns")} that ${booked === 1 ? "runs or is" : "run or are"} to come ${booked === 1 ? "plays" : "play"} on. They stay among the booked advertisers until then, and after that show only under All.`,
            nl: `Op antenne verandert niets: ${booked === 1 ? "hun campagne die loopt of gepland is, speelt" : `hun ${booked} campagnes die lopen of gepland zijn, spelen`} verder. Tot dan blijven ze bij de geboekte adverteerders, daarna zie je ze alleen onder Alle.`,
          })
        : say(lang, {
            en: "They leave the advertisers with nothing booked and show only under All. What aired for them stays in the reports.",
            nl: "Ze verdwijnen uit de adverteerders zonder boeking en staan alleen nog onder Alle. Wat voor hen uitgezonden is, blijft in de rapporten.",
          }),
    yes: say(lang, { en: "Archive them", nl: "Archiveren" }),
    doing: say(lang, { en: "Archiving them…", nl: "Archiveren…" }),
  };
}
