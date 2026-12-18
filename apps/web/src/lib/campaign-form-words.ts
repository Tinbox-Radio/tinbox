import type { AdsBook, Campaign, CampaignBody, CampaignRule, StationPlanning } from "../api/ads.ts";
import { dateWords, daysFromTo } from "./campaign-words.ts";
import type { Asked } from "./clock-form-words.ts";
import { nameKey } from "./item-form-words.ts";
import { listed, say, type Lang } from "./language.ts";
import { counted } from "./words.ts";

/**
 * The words and rules of the form that books a campaign or changes one
 * (`src/routes/ads-campaign-form.tsx`): whose it is, its name, the days it runs, which spots
 * may not share an ad break with its own, and which of the advertiser's spots it plays. What it
 * asks of a station, its airing plans (the API's rules), is not in this form: a save sends them
 * back as they were.
 */

/** One of the advertiser's spots as the form has it. */
export interface TypedCampaignSpot {
  itemId: string;
  title: string;
  /** Whether the campaign plays it. */
  plays: boolean;
  /** Against the campaign's other spots: 2 plays twice as often as 1. Text until it is checked. */
  share: string;
  /** Its own first and last day, as the browser's date field gives them; empty for the campaign's. */
  from: string;
  to: string;
}

export interface TypedCampaign {
  /** The advertiser's id; empty while none is chosen. */
  client: string;
  name: string;
  reference: string;
  /** First and last day on air, as the browser's date field gives them: 2026-12-24, or empty. */
  from: string;
  to: string;
  apart: { advertiser: boolean; sector: boolean; voice: boolean };
  notes: string;
  spots: TypedCampaignSpot[];
}

/** The most each text takes, as the API has it. */
export const MOST = { name: 200, reference: 60, notes: 4000 } as const;

/** The largest share a spot may have. */
export const MOST_SHARE = 100;

const GONE = { en: "A spot that is gone", nl: "Een spot die er niet meer is" } as const;

type Held = Campaign["spots"][number];

/**
 * The spots the form offers for an advertiser: theirs that are not archived, and whatever the
 * campaign plays already, by title. An advertiser with one spot to choose from has it chosen: a
 * campaign without a spot plays nothing.
 */
export function spotsFor(
  clientId: string,
  held: readonly Held[],
  book: Pick<AdsBook, "spots">,
  lang: Lang = "en",
): TypedCampaignSpot[] {
  const playing = new Map(held.map((spot) => [spot.itemId, spot]));
  const theirs = book.spots.filter(
    (spot) => playing.has(spot.itemId) || (spot.advertiserId === clientId && !spot.archived),
  );
  const known = new Set(theirs.map((spot) => spot.itemId));
  const rows = [
    ...theirs.map((spot) => ({ itemId: spot.itemId, title: spot.title })),
    ...held.filter((spot) => !known.has(spot.itemId)).map((spot) => ({ itemId: spot.itemId, title: say(lang, GONE) })),
  ].toSorted((a, b) => a.title.localeCompare(b.title) || a.itemId.localeCompare(b.itemId));
  const only = held.length === 0 && rows.length === 1;
  return rows.map((row) => {
    const has = playing.get(row.itemId);
    return {
      ...row,
      plays: has !== undefined || only,
      share: String(has?.share ?? 1),
      from: has?.startsOn ?? "",
      to: has?.endsOn ?? "",
    };
  });
}

/** The form before anything is typed, for an advertiser when one is known. */
export function blankCampaign(
  clientId: string | null,
  book: Pick<AdsBook, "spots" | "advertisers">,
  lang: Lang = "en",
): TypedCampaign {
  const client = book.advertisers.find((one) => one.id === clientId && !one.archived)?.id ?? "";
  return {
    client,
    name: "",
    reference: "",
    from: "",
    to: "",
    apart: { advertiser: true, sector: true, voice: false },
    notes: "",
    spots: client === "" ? [] : spotsFor(client, [], book, lang),
  };
}

/** The form as it opens on a campaign. */
export const typedCampaignOf = (
  campaign: Campaign,
  book: Pick<AdsBook, "spots">,
  lang: Lang = "en",
): TypedCampaign => ({
  client: campaign.advertiserId,
  name: campaign.name,
  reference: campaign.reference ?? "",
  from: campaign.startsOn,
  to: campaign.endsOn,
  apart: { ...campaign.separation },
  notes: campaign.notes ?? "",
  spots: spotsFor(campaign.advertiserId, campaign.spots, book, lang),
});

/** Another advertiser: the spots to choose from are theirs. */
export const withClient = (
  typed: TypedCampaign,
  clientId: string,
  book: Pick<AdsBook, "spots">,
  lang: Lang = "en",
): TypedCampaign => ({
  ...typed,
  client: clientId,
  spots: clientId === "" ? [] : spotsFor(clientId, [], book, lang),
});

/** The form with one of its spots changed. */
export const withSpot = (typed: TypedCampaign, itemId: string, next: Partial<TypedCampaignSpot>): TypedCampaign => ({
  ...typed,
  spots: typed.spots.map((spot) => (spot.itemId === itemId ? { ...spot, ...next } : spot)),
});

/** The advertisers a campaign can be booked for: those not archived, by name. */
export const clientChoices = (book: Pick<AdsBook, "advertisers">): { id: string; name: string }[] =>
  book.advertisers
    .filter((one) => !one.archived)
    .map((one) => ({ id: one.id, name: one.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** Whether a date field holds a day. */
const isDay = (typed: string): boolean => DAY.test(typed) && !Number.isNaN(Date.parse(`${typed}T12:00:00Z`));

/** A share as it is sent: a whole number from 1 to 100; null for anything else. */
export function shareOf(typed: string): number | null {
  const text = typed.trim();
  if (!/^\d{1,3}$/u.test(text)) return null;
  const share = Number(text);
  return share >= 1 && share <= MOST_SHARE ? share : null;
}

/** What is wrong with a spot the campaign plays: with its share, or with its own days. */
export interface SpotProblem {
  share?: string;
  days?: string;
}

export interface CampaignProblems {
  client?: string;
  name?: string;
  reference?: string;
  from?: string;
  to?: string;
  notes?: string;
  /** By the spot's item. */
  spots?: Record<string, SpotProblem>;
}

/** What shows to be wrong with the form before anything is sent. */
export function campaignProblems(typed: TypedCampaign, lang: Lang): CampaignProblems {
  const problems: CampaignProblems = {};
  if (typed.client === "") {
    problems.client = say(lang, {
      en: "Choose the advertiser the campaign is for.",
      nl: "Kies de adverteerder voor wie de campagne is.",
    });
  }
  if (nameKey(typed.name) === "") {
    problems.name = say(lang, { en: "Give the campaign a name.", nl: "Geef de campagne een naam." });
  }
  for (const text of ["name", "reference", "notes"] as const) {
    if (typed[text].trim().length > MOST[text]) {
      problems[text] = say(lang, {
        en: `This takes ${MOST[text]} characters at most.`,
        nl: `Dit is hoogstens ${MOST[text]} tekens lang.`,
      });
    }
  }
  const from = isDay(typed.from);
  const to = isDay(typed.to);
  if (!from) problems.from = say(lang, { en: "Choose its first day on air.", nl: "Kies de eerste dag op antenne." });
  if (!to) problems.to = say(lang, { en: "Choose its last day on air.", nl: "Kies de laatste dag op antenne." });
  else if (from && typed.to < typed.from) {
    problems.to = say(lang, { en: "The last day lies before the first.", nl: "De laatste dag ligt voor de eerste." });
  }

  // A spot runs on the campaign's days where it has none of its own: its days are judged once
  // the campaign's are in order.
  const inOrder = from && to && typed.from <= typed.to;
  const spots: Record<string, SpotProblem> = {};
  for (const spot of typed.spots) {
    if (!spot.plays) continue;
    const problem: SpotProblem = {};
    if (shareOf(spot.share) === null) {
      problem.share = say(lang, {
        en: `A share is a whole number from 1 to ${MOST_SHARE}.`,
        nl: `Een aandeel is een geheel getal van 1 tot ${MOST_SHARE}.`,
      });
    }
    if ((spot.from !== "" && !isDay(spot.from)) || (spot.to !== "" && !isDay(spot.to))) {
      problem.days = say(lang, {
        en: "Its days are dates, or left empty.",
        nl: "De dagen zijn datums, of blijven leeg.",
      });
    } else if (inOrder && (spot.from === "" ? typed.from : spot.from) > (spot.to === "" ? typed.to : spot.to)) {
      problem.days = say(lang, { en: "The spot ends before it starts.", nl: "De spot eindigt voor hij begint." });
    }
    if (Object.keys(problem).length > 0) spots[spot.itemId] = problem;
  }
  if (Object.keys(spots).length > 0) problems.spots = spots;
  return problems;
}

/**
 * Under the days, once both are chosen: how long the campaign is on air, and that it plays
 * nothing when its last day has passed. Null while a day is missing or they are out of order.
 */
export function runSaid(typed: Pick<TypedCampaign, "from" | "to">, today: string, lang: Lang): string | null {
  if (!isDay(typed.from) || !isDay(typed.to) || typed.to < typed.from) return null;
  const count = daysFromTo(typed.from, typed.to) + 1;
  const days = say(lang, { en: counted(count, "day", "days"), nl: counted(count, "dag", "dagen") });
  if (typed.to < today) {
    return say(lang, {
      en: `${days}, all of them past: it plays nothing.`,
      nl: `${days}, allemaal voorbij: ze speelt niets.`,
    });
  }
  return typed.from <= today
    ? say(lang, {
        en: `${days} on air, and it has started: it is planned from today on.`,
        nl: `${days} op antenne, en ze is gestart: ze wordt ingepland vanaf vandaag.`,
      })
    : say(lang, { en: `${days} on air.`, nl: `${days} op antenne.` });
}

export const hasCampaignProblems = (problems: CampaignProblems): boolean => Object.keys(problems).length > 0;

const textOf = (typed: string): string | null => {
  const text = typed.trim();
  return text === "" ? null : text;
};

/**
 * The campaign as it is sent: whole, with the airing plans (rules) it has. Only a form without problems says
 * one (`campaignProblems`); a share that cannot be read counts as 1.
 */
export function campaignBodyOf(typed: TypedCampaign, rules: readonly CampaignRule[], cancelled: boolean): CampaignBody {
  return {
    advertiserId: typed.client,
    name: typed.name.trim(),
    reference: textOf(typed.reference),
    startsOn: typed.from,
    endsOn: typed.to,
    cancelled,
    separation: { ...typed.apart },
    notes: textOf(typed.notes),
    spots: typed.spots
      .filter((spot) => spot.plays)
      .map((spot) => ({
        itemId: spot.itemId,
        share: shareOf(spot.share) ?? 1,
        startsOn: textOf(spot.from),
        endsOn: textOf(spot.to),
      })),
    rules: rules.map((rule) => ({ ...rule })),
  };
}

/** The campaign as it would be sent unchanged, for `cancelled` to be said anew. */
export const bodyOfCampaign = (campaign: Campaign, cancelled: boolean): CampaignBody => ({
  advertiserId: campaign.advertiserId,
  name: campaign.name,
  reference: campaign.reference,
  startsOn: campaign.startsOn,
  endsOn: campaign.endsOn,
  cancelled,
  separation: { ...campaign.separation },
  notes: campaign.notes,
  spots: campaign.spots.map((spot) => ({ ...spot })),
  rules: campaign.rules.map((rule) => ({ ...rule })),
});

/** A campaign's spots as one text, whatever their order. */
const spotsKey = (spots: readonly Held[]): string =>
  spots
    .map((spot) => [spot.itemId, spot.share, spot.startsOn ?? "", spot.endsOn ?? ""].join(" "))
    .toSorted()
    .join("|");

/** Whether the form says something else than the campaign does. The order of its spots says nothing. */
export function isCampaignChanged(was: Campaign, typed: TypedCampaign): boolean {
  const body = campaignBodyOf(typed, was.rules, was.status === "cancelled");
  return (
    body.advertiserId !== was.advertiserId ||
    body.name !== was.name ||
    body.reference !== was.reference ||
    body.startsOn !== was.startsOn ||
    body.endsOn !== was.endsOn ||
    body.notes !== was.notes ||
    body.separation.advertiser !== was.separation.advertiser ||
    body.separation.sector !== was.separation.sector ||
    body.separation.voice !== was.separation.voice ||
    spotsKey(body.spots) !== spotsKey(was.spots)
  );
}

/**
 * The part of the campaign's plays each chosen spot takes, in percent, by its item. Empty while
 * a share cannot be read.
 */
export function sharesOf(typed: Pick<TypedCampaign, "spots">): Map<string, number> {
  const playing = typed.spots.filter((spot) => spot.plays);
  const shares = playing.map((spot) => shareOf(spot.share));
  const all = shares.reduce<number>((sum, share) => sum + (share ?? 0), 0);
  if (all === 0 || shares.includes(null)) return new Map();
  return new Map(playing.map((spot, index) => [spot.itemId, Math.round(((shares[index] ?? 0) / all) * 100)]));
}

/** Under the spots: what the choice comes to. */
export function spotsSaid(typed: Pick<TypedCampaign, "client" | "spots">, lang: Lang): string {
  if (typed.client === "") {
    return say(lang, {
      en: "Choose the advertiser first: a campaign plays their spots.",
      nl: "Kies eerst de adverteerder: een campagne speelt hun spots.",
    });
  }
  if (typed.spots.length === 0) {
    return say(lang, {
      en: "This advertiser has no spot yet. A spot is added on their page; the campaign can be booked now and given its spot later.",
      nl: "Deze adverteerder heeft nog geen spot. Een spot voeg je toe op hun pagina; je kunt de campagne nu boeken en haar spot later geven.",
    });
  }
  const playing = typed.spots.filter((spot) => spot.plays).length;
  if (playing === 0) {
    return say(lang, {
      en: "No spot is chosen: the campaign plays nothing until it has one.",
      nl: "Geen spot gekozen: de campagne speelt niets tot ze er een heeft.",
    });
  }
  if (playing === 1) {
    return say(lang, {
      en: "One spot takes all of the campaign's plays.",
      nl: "Eén spot krijgt alle uitzendingen van de campagne.",
    });
  }
  return say(lang, {
    en: `${playing} spots share the campaign's plays by their share: 2 plays twice as often as 1.`,
    nl: `${playing} spots delen de uitzendingen van de campagne volgens hun aandeel: 2 speelt twee keer zo vaak als 1.`,
  });
}

/**
 * What the API says of the spots alone, in words: one of them is not the advertiser's any more.
 * Its own message names the item by its id.
 */
export const spotNotTheirs = (lang: Lang): string =>
  say(lang, {
    en: "A spot chosen here is not this advertiser's any more. Leave the form and open it again: it then offers their spots as they are now.",
    nl: "Een spot die hier gekozen is, hoort niet meer bij deze adverteerder. Verlaat het formulier en open het opnieuw: dan biedt het hun spots aan zoals ze nu zijn.",
  });

/** What the button that saves says. */
export const campaignSaveWords = (isNew: boolean, saving: boolean, lang: Lang): string =>
  isNew
    ? saving
      ? say(lang, { en: "The campaign is being booked…", nl: "De campagne wordt geboekt…" })
      : say(lang, { en: "Book the campaign", nl: "Campagne boeken" })
    : saving
      ? say(lang, { en: "Saving…", nl: "Bewaren…" })
      : say(lang, { en: "Save", nl: "Bewaren" });

/** Said above the buttons of the form that changes a campaign with an airing plan. */
export const campaignSaving = (lang: Lang): string =>
  say(lang, {
    en: "Saving plans the campaign again from today on, at every station it has an airing plan at. What aired stays as it was.",
    nl: "Bewaren plant de campagne opnieuw in vanaf vandaag, op elke zender waar ze een uitzendplan heeft. Wat al uitgezonden is, blijft zoals het was.",
  });

/** Said above the button that books a campaign. */
export const campaignBooking = (lang: Lang): string =>
  say(lang, {
    en: "Next comes its airing plan: how often it plays at this station, in which hours and in which ad breaks.",
    nl: "Daarna volgt haar uitzendplan: hoe vaak ze speelt op deze zender, in welke uren en in welke reclameblokken.",
  });

// ---------- What planning said ----------

const REASONS: Readonly<Record<string, { en: string; nl: string }>> = {
  no_spot: { en: "because none of its spots runs on that day", nl: "omdat geen van haar spots die dag loopt" },
  no_break: {
    en: "because the station has no ad break in the hours it asks for",
    nl: "omdat de zender geen reclameblok heeft in de gevraagde uren",
  },
  full: {
    en: "because the ad breaks it may play in were full",
    nl: "omdat de reclameblokken waarin ze mag spelen vol waren",
  },
};

/** A reason the API gives that this page has no words for yet. */
const SOME_REASON = { en: "for a reason this page does not know", nl: "om een reden die deze pagina niet kent" };

/**
 * What planning did with the campaign, a line per station it has an airing plan at: how many
 * plays stand in the ad breaks from today on, and how many found no place and why. The API tells the plays
 * without a place day by day, and no more than the first lines of a long list: where the lines
 * do not add up to all of them, the reasons are named without a count. The stations come in the
 * order the organisation lists them, one the reader has no part in last.
 */
export function planningWords(
  planning: readonly StationPlanning[],
  stations: readonly { id: string; name: string }[],
  lang: Lang,
): { said: string; short: boolean }[] {
  const place = (stationId: string): number => {
    const index = stations.findIndex((station) => station.id === stationId);
    return index === -1 ? stations.length : index;
  };
  const inOrder = planning.toSorted(
    (a, b) => place(a.stationId) - place(b.stationId) || a.stationId.localeCompare(b.stationId),
  );
  return inOrder.map((at) => {
    const name =
      stations.find((station) => station.id === at.stationId)?.name ??
      say(lang, { en: "Another station", nl: "Een andere zender" });
    const stands =
      at.planned === 0
        ? say(lang, {
            en: "nothing of it stands in the ad breaks from today on",
            nl: "niets ervan staat in de reclameblokken vanaf vandaag",
          })
        : say(lang, {
            en: `${counted(at.planned, "play stands", "plays stand")} in the ad breaks from today on`,
            nl: `${counted(at.planned, "uitzending staat", "uitzendingen staan")} in de reclameblokken vanaf vandaag`,
          });
    if (at.unplacedPlays === 0) return { said: `${name}: ${stands}.`, short: false };
    const by = new Map<string, number>();
    for (const line of at.unplaced) {
      const why = say(lang, REASONS[line.reason] ?? SOME_REASON);
      by.set(why, (by.get(why) ?? 0) + line.count);
    }
    const reasons = [...by].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const told = reasons.reduce((sum, [, count]) => sum + count, 0);
    const [most] = reasons;
    const why =
      most === undefined
        ? ""
        : reasons.length === 1
          ? `, ${most[0]}`
          : told < at.unplacedPlays
            ? say(lang, { en: `, many of them ${most[0]}`, nl: `, veel ervan ${most[0]}` })
            : `: ${reasons.map(([reason, count]) => `${count} ${reason}`).join(", ")}`;
    return {
      said: say(lang, {
        en: `${name}: ${stands}. ${counted(at.unplacedPlays, "play", "plays")} found no place${why}.`,
        nl: `${name}: ${stands}. ${counted(at.unplacedPlays, "uitzending", "uitzendingen")} vond geen plaats${why}.`,
      }),
      short: true,
    };
  });
}

// ---------- Who may change it ----------

/** What it takes to plan a station's ads. Booking and changing campaigns takes `ads.edit` of the organisation too. */
export const PLAN_ADS = "ads.plan";

interface Rights {
  permissions: readonly string[];
  stations: readonly { id: string; name: string; permissions: readonly string[] }[];
}

/**
 * Why somebody who may change campaigns may not change this one; null when they may. Its airing
 * plans say what plays at a station, so saving it takes the right to plan the ads at every
 * station it has an airing plan at.
 */
export function changeRefused(campaign: Pick<Campaign, "rules">, home: Rights, lang: Lang = "en"): string | null {
  const stationIds = [...new Set(campaign.rules.map((rule) => rule.stationId))];
  const missing = stationIds.filter(
    (id) => !home.stations.some((station) => station.id === id && station.permissions.includes(PLAN_ADS)),
  );
  if (missing.length === 0) return null;
  const names = missing.flatMap((id) => {
    const station = home.stations.find((one) => one.id === id);
    return station === undefined ? [] : [station.name];
  });
  const unnamed = missing.length - names.length;
  const where = listed(lang, [
    ...names,
    ...(unnamed === 0
      ? []
      : [
          unnamed === 1
            ? say(lang, { en: "a station you have no part in", nl: "een zender waar je geen deel van uitmaakt" })
            : say(lang, {
                en: `${unnamed} stations you have no part in`,
                nl: `${unnamed} zenders waar je geen deel van uitmaakt`,
              }),
        ]),
  ]);
  return say(lang, {
    en: `It plays at ${where}: changing it takes the right to plan the ads there too.`,
    nl: `Ze speelt op ${where}: om ze te wijzigen moet je daar ook de reclame mogen plannen.`,
  });
}

// ---------- Cancelling and removing ----------

/** The button that cancels a campaign, or starts a cancelled one again. */
export const cancelButton = (campaign: Pick<Campaign, "status">, lang: Lang): string =>
  campaign.status === "cancelled"
    ? say(lang, { en: "Start again", nl: "Opnieuw starten" })
    : say(lang, { en: "Cancel campaign", nl: "Campagne annuleren" });

/** What is asked before a campaign is cancelled or started again. */
export function cancelWords(
  campaign: Pick<Campaign, "name" | "status" | "endsOn" | "rules">,
  today: string,
  lang: Lang,
): Asked {
  if (campaign.status === "cancelled") {
    const last = dateWords(campaign.endsOn, today, lang);
    return {
      question: say(lang, { en: `Start "${campaign.name}" again?`, nl: `"${campaign.name}" opnieuw starten?` }),
      said:
        campaign.endsOn < today
          ? say(lang, {
              en: `Its last day was ${last}, so it plays nothing more; it only stops counting as cancelled.`,
              nl: `Haar laatste dag was ${last}, dus ze speelt niets meer; ze telt alleen niet meer als geannuleerd.`,
            })
          : campaign.rules.length === 0
            ? say(lang, {
                en: "It counts as booked again. It has no airing plan yet, so nothing is planned.",
                nl: "Ze telt weer als geboekt. Ze heeft nog geen uitzendplan, dus er wordt niets ingepland.",
              })
            : say(lang, {
                en: "It is planned again from today on, at every station it has an airing plan at.",
                nl: "Ze wordt opnieuw ingepland vanaf vandaag, op elke zender waar ze een uitzendplan heeft.",
              }),
      yes: say(lang, { en: "Start it again", nl: "Opnieuw starten" }),
      doing: say(lang, { en: "Starting it again…", nl: "Opnieuw starten…" }),
    };
  }
  return {
    question: say(lang, { en: `Cancel "${campaign.name}"?`, nl: `"${campaign.name}" annuleren?` }),
    said: say(lang, {
      en: "It plays nothing from now on, at any station, and its places in the ad breaks to come are given up. What aired stays in the reports. It can be started again.",
      nl: "Ze speelt vanaf nu niets meer, op geen enkele zender, en haar plaatsen in de komende reclameblokken worden vrijgegeven. Wat uitgezonden is, blijft in de rapporten. Je kunt ze opnieuw starten.",
    }),
    yes: say(lang, { en: "Cancel it", nl: "Annuleren" }),
    doing: say(lang, { en: "Cancelling it…", nl: "Annuleren…" }),
  };
}

/**
 * A campaign whose first day is still to come has not been on air: it can be removed, also
 * when it was cancelled. One that has started is cancelled instead, and stays for the reports.
 */
export const canRemove = (campaign: Pick<Campaign, "status" | "startsOn">, today: string): boolean =>
  campaign.status === "planned" || (campaign.status === "cancelled" && campaign.startsOn > today);

/** What is asked before a campaign is removed. */
export const removeWords = (campaign: Pick<Campaign, "name">, lang: Lang): Asked => ({
  question: say(lang, { en: `Remove "${campaign.name}"?`, nl: `"${campaign.name}" verwijderen?` }),
  said: say(lang, {
    en: "It has not started, so nothing of it aired. It is gone for good, with its airing plans and its places in the ad breaks to come.",
    nl: "Ze is niet gestart, dus er is niets van uitgezonden. Ze verdwijnt voorgoed, met haar uitzendplannen en haar plaatsen in de komende reclameblokken.",
  }),
  yes: say(lang, { en: "Remove it", nl: "Verwijderen" }),
  doing: say(lang, { en: "Removing it…", nl: "Verwijderen…" }),
});
