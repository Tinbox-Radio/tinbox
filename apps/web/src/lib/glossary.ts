import type { Lang } from "./language.ts";

/**
 * One word for each idea, in every language. A screen that says "break" in one place and
 * "ad block" in another makes a person wonder whether they are two things; so does a Dutch
 * screen that says "reclameblok" here and "reclamepauze" there.
 *
 * Each term names the idea (`means`), the word every screen uses for it, and the words a
 * screen must not use for it (`avoid`). `glossary.test.ts` reads every sentence written for
 * people (`en:` and `nl:` in the source) and fails on an avoided word, so the screens keep to
 * this list. A word is avoided as a whole word, in any case, and with any ending in Dutch
 * compounds only where the entry says so with a `*` ("reclamepauze*").
 *
 * The Dutch is Belgian Dutch, and speaks to a person as "je".
 */
export interface Term {
  /** What the word stands for in Tinbox, for whoever adds a sentence. */
  means: string;
  /** The word, as it stands in a sentence (singular, lower case unless it is a name). */
  word: Readonly<Record<Lang, string>>;
  /** Other words for the same idea, which no screen uses. */
  avoid?: Readonly<Partial<Record<Lang, readonly string[]>>>;
}

export const GLOSSARY = {
  // The organisation and its people
  organisation: {
    means: "Who pays for Tinbox: one or more stations that share a library and their advertisers.",
    word: { en: "organisation", nl: "organisatie" },
    avoid: { en: ["organization", "company"], nl: ["bedrijf", "onderneming"] },
  },
  station: {
    means: "One radio station of the organisation, with its own clocks, schedule and box.",
    word: { en: "station", nl: "zender" },
    avoid: { en: ["channel"], nl: ["station", "kanaal", "radiostation"] },
  },
  member: {
    means: "A person who can sign in to the organisation.",
    word: { en: "member", nl: "lid" },
    avoid: { en: ["user"], nl: ["gebruiker"] },
  },
  owner: {
    means: "A member who runs the organisation: its people, everything at every station.",
    word: { en: "owner", nl: "eigenaar" },
  },
  invitation: {
    means: "The mail that lets somebody become a member.",
    word: { en: "invitation", nl: "uitnodiging" },
  },
  signIn: {
    means: "Getting into Tinbox with a mail address and a password.",
    word: { en: "sign in", nl: "aanmelden" },
    avoid: { en: ["log in", "login"], nl: ["inloggen", "login"] },
  },
  signOut: {
    means: "Leaving Tinbox on this browser.",
    word: { en: "sign out", nl: "afmelden" },
    avoid: { en: ["log out", "logout"], nl: ["uitloggen"] },
  },
  language: {
    means: "The language a person reads Tinbox in; their own setting.",
    word: { en: "language", nl: "taal" },
  },

  // What plays
  library: {
    means: "Every song, spot, jingle and other recording the organisation has.",
    word: { en: "library", nl: "bibliotheek" },
    avoid: { nl: ["mediatheek", "databank"] },
  },
  item: {
    means: "One recording in the library, with its file and cue points.",
    word: { en: "item", nl: "item" },
    avoid: { en: ["track"], nl: ["fragment"] },
  },
  audioFile: {
    means: "The recording an item plays.",
    word: { en: "audio file", nl: "audiobestand" },
    avoid: { nl: ["geluidsbestand", "audiofile"] },
  },
  upload: {
    means: "Sending a file from this computer to Tinbox.",
    word: { en: "upload", nl: "uploaden" },
    avoid: { en: ["send in"], nl: ["opladen", "insturen", "doorsturen"] },
  },
  archive: {
    means: "Putting something away: it stays, but nothing plans with it until it is brought back.",
    word: { en: "archive", nl: "archiveren" },
    avoid: { en: ["put away", "put it away"], nl: ["opbergen"] },
  },
  remove: {
    means: "Taking something away for good, where nothing of it stays, unlike archiving.",
    word: { en: "remove", nl: "verwijderen" },
    avoid: { nl: ["wissen"] },
  },
  restore: {
    means: "Bringing back what was archived.",
    word: { en: "bring back", nl: "terugzetten" },
    avoid: { en: ["unarchive"], nl: ["herstellen", "dearchiveren"] },
  },
  cuePoints: {
    means: "Where in its file an item starts, ends, and its intro and outro lie.",
    word: { en: "cue points", nl: "cuepunten" },
  },
  clock: {
    means: "The plan of one hour: which places it has and what fills each.",
    word: { en: "clock", nl: "klok" },
    avoid: { en: ["hour template", "format clock"], nl: ["uurklok", "formatklok"] },
  },
  slot: {
    means: "A place of a clock that the generator fills with an item from one or more categories.",
    word: { en: "slot", nl: "keuzeplaats" },
  },
  week: {
    means: "Which clock plays in which hour of every weekday.",
    word: { en: "week", nl: "week" },
  },
  schedule: {
    means: "What a station plays hour by hour, made from its clocks: its planning.",
    word: { en: "schedule", nl: "planning" },
    avoid: { en: ["playlist", "rundown"], nl: ["speellijst", "draaiboek", "playlist"] },
  },
  onAir: {
    means: "What the station plays at this moment.",
    word: { en: "on air", nl: "op antenne" },
    avoid: { nl: ["in de ether"] },
  },
  log: {
    means: "What the station really played, as the box reported it.",
    word: { en: "log", nl: "logboek" },
    avoid: { en: ["as-run", "history"], nl: ["uitzendlog", "geschiedenis"] },
  },
  rotationRules: {
    means: "What the schedule keeps to when it picks songs: how far apart, which day parts.",
    word: { en: "rules", nl: "regels" },
  },

  // Ads
  ads: {
    means: "Everything about selling and playing advertising.",
    word: { en: "ads", nl: "reclame" },
    avoid: { en: ["commercials", "adverts"], nl: ["advertenties", "commercials"] },
  },
  adBreak: {
    means: "A moment in an hour where spots play together.",
    word: { en: "break", nl: "reclameblok" },
    avoid: { en: ["ad block", "commercial break", "ad slot"], nl: ["reclamepauze*", "blok", "reclameslot"] },
  },
  breakType: {
    means: "A kind of break with its limits and tunes, such as 'After the news'.",
    word: { en: "break type", nl: "bloktype" },
    avoid: { nl: ["soort blok", "reclamebloktype"] },
  },
  spot: {
    means: "One advertisement: an item of kind spot or promo that a campaign plays.",
    word: { en: "spot", nl: "spot" },
    avoid: { en: ["advert", "commercial"], nl: ["reclamespot", "advertentie"] },
  },
  advertiser: {
    means: "Who buys airtime: a business whose spots campaigns play.",
    word: { en: "advertiser", nl: "adverteerder" },
    avoid: { en: ["client", "customer"], nl: ["klant"] },
  },
  sector: {
    means: "The trade an advertiser is in, so that two competitors never share a break.",
    word: { en: "sector", nl: "sector" },
    avoid: { nl: ["branche"] },
  },
  campaign: {
    means: "What an advertiser booked: their spots, for a run of days.",
    word: { en: "campaign", nl: "campagne" },
    avoid: { en: ["order", "booking"], nl: ["order", "bestelling", "boeking"] },
  },
  book: {
    means: "Making a campaign: the advertiser has bought it.",
    word: { en: "book", nl: "boeken" },
    avoid: { nl: ["inplannen", "reserveren"] },
  },
  airingPlan: {
    means: "What a campaign asks of one station: how often, in which hours and breaks.",
    word: { en: "airing plan", nl: "uitzendplan" },
    avoid: { nl: ["plaatsingsregel"] },
  },
  play: {
    means: "One time a spot or a song goes on air.",
    word: { en: "play", nl: "uitzending" },
    avoid: { en: ["spin"], nl: ["afspeling", "plaatsing"] },
  },
  placedByHand: {
    means: "A spot a person put in a break themselves, which the planner keeps.",
    word: { en: "placed by hand", nl: "met de hand geplaatst" },
    avoid: { nl: ["manueel", "handmatig"] },
  },
  proofOfPlay: {
    means: "What an advertiser is shown: which of their spots aired and when.",
    word: { en: "proof of play", nl: "uitzendbewijs" },
    avoid: { nl: ["zendbewijs", "bewijs van uitzending"] },
  },

  // News
  bulletin: {
    means: "One recording of the news, the weather or another feed, for the hours it is fresh.",
    word: { en: "bulletin", nl: "bulletin" },
    avoid: { en: ["edition", "newscast"], nl: ["editie", "nieuwsuitzending"] },
  },
  feed: {
    means: "A series of bulletins with its own place in the clocks, such as News or Weather.",
    word: { en: "feed", nl: "rubriek" },
    avoid: { en: ["channel", "series"], nl: ["feed", "reeks", "kanaal"] },
  },
  fresh: {
    means: "A bulletin that is new enough to air.",
    word: { en: "fresh", nl: "actueel" },
    avoid: { en: ["current", "up to date"], nl: ["vers", "recent"] },
  },
  source: {
    means: "Where Tinbox fetches a feed's bulletins by itself: a web address or an FTP server.",
    word: { en: "source", nl: "bron" },
  },
  fallback: {
    means: "What plays when a feed has no fresh bulletin.",
    word: { en: "fallback", nl: "vervanging" },
    avoid: { nl: ["fallback", "noodoplossing"] },
  },

  // The system
  box: {
    means: "The computer at the station that plays the schedule, also when the internet is down.",
    word: { en: "box", nl: "box" },
    avoid: { en: ["player", "playout server"], nl: ["kastje", "speler"] },
  },
  alert: {
    means: "Something wrong at a station that somebody should know: a silent box, a late bulletin.",
    word: { en: "alert", nl: "melding" },
    avoid: { en: ["alarm"], nl: ["alarm", "notificatie"] },
  },
  device: {
    means: "A machine in the studio the box reads, such as an encoder or a UPS.",
    word: { en: "studio device", nl: "studiotoestel" },
    avoid: { nl: ["apparaat", "studioapparaat"] },
  },
  stream: {
    means: "The station's sound on the internet, which Tinbox listens to.",
    word: { en: "stream", nl: "stream" },
    avoid: { nl: ["webstream", "livestream"] },
  },
  settings: {
    means: "What an admin sets up for a station.",
    word: { en: "settings", nl: "instellingen" },
    avoid: { nl: ["configuratie", "voorkeuren"] },
  },
  emergencyList: {
    means: "The songs the box plays when it has nothing else.",
    word: { en: "emergency list", nl: "noodlijst" },
    avoid: { nl: ["noodplaylist", "reservelijst"] },
  },
} as const satisfies Record<string, Term>;

export type TermName = keyof typeof GLOSSARY;

/** Every term in one list, for the test and for the page that shows the glossary. */
export const TERMS: readonly (Term & { name: string })[] = Object.entries(GLOSSARY).map(([name, term]) => ({
  name,
  ...term,
}));
