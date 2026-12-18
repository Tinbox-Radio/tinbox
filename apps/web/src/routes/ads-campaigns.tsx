import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  ContentMark,
  EmptyState,
  HeadCell,
  Icon,
  Mono,
  Panel,
  Row,
  SegmentedControl,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import {
  removeCampaign,
  saveCampaign,
  type AdsBook,
  type Breaks,
  type Campaign,
  type StationPlanning,
} from "../api/ads.ts";
import type { Station } from "../api/orgs.ts";
import type { Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { adsBookQuery, breaksWeekQuery, programmeQuery } from "../app/queries.ts";
import {
  bodyOfCampaign,
  canRemove,
  cancelButton,
  cancelWords,
  changeRefused,
  clientChoices,
  planningWords,
  removeWords,
} from "../lib/campaign-form-words.ts";
import {
  ENDING_SOON_DAYS,
  SHOWS,
  apartWords,
  bookStats,
  campaignLine,
  campaignNotes,
  campaignRows,
  campaignsAt,
  clientWords,
  dateWords,
  elsewhereWords,
  mondayOf,
  namesOf,
  playCounts,
  ruleDetail,
  rulesAt,
  runsWords,
  showAsked,
  showCounts,
  showWords,
  spotRows,
  stateOf,
  weekAsked,
  weekDayWords,
  weekGrid,
  weekHeading,
  weekInAddress,
  weekNearWords,
  weekWords,
  type BookNames,
  type BreakTypeNames,
  type CampaignRow,
  type CampaignState,
  type RuleDetail,
  type Show,
  type WeekGrid,
  type WeekPlay,
} from "../lib/campaign-words.ts";
import { say, type Lang } from "../lib/language.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { addRefused, dropRuleWords, ruleFormName, withoutRule } from "../lib/rule-form-words.ts";
import { dayFrom, hourInAddress, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { EDIT_CLIENTS, useAdsChanged } from "./ads-advertiser-form.tsx";
import { CampaignEditor } from "./ads-campaign-form.tsx";
import { RuleEditor } from "./ads-rule-form.tsx";
import {
  ADS,
  ADVERTISER,
  AdsPages,
  CAMPAIGN,
  CAMPAIGNS,
  LOOK_EVERY_MS,
  NEW_ADVERTISER,
  NEW_CAMPAIGN,
  SEE_CLIENTS,
  adsRoute,
} from "./ads.tsx";
import { dayInAddress } from "./day-bar.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What is booked at a station.
 *
 *   .../ads/campaigns?show=             the campaigns that ask something of this station: whose
 *                                       each is, what it plays, how often, and how it stands
 *   .../ads/campaigns/new?client=       a new campaign, for who may edit the ads
 *   .../ads/campaigns/$campaignId?week= one campaign: its spots, its airing plans hour by hour,
 *                                       and where its plays stand in a week; `plan=new` opens
 *                                       the form of a new airing plan (after booking)
 *
 * All are for who may see the advertisers (`ads.view`). The organisation books a campaign once for
 * all its stations; a station's screen shows what it asks of that station. To read, no question
 * of its own is asked of the API: the book, the station's break types and the breaks of a week
 * are put together here (`src/lib/campaign-words.ts`).
 *
 * Who may edit the ads (`ads.edit`) books a campaign, and on its page changes it, cancels it,
 * starts it again and removes one that has not started; a campaign with an airing plan at a station
 * takes the right to plan that station's ads too (`changeRefused`). Nobody else is shown a
 * button. The form is `CampaignEditor` (`ads-campaign-form.tsx`), its words and rules are in
 * `src/lib/campaign-form-words.ts`. What the campaign asks of this station, its airing plans
 * (the API's rules), is added, changed and taken away plan by plan: `RuleEditor` (`ads-rule-form.tsx`,
 * `src/lib/rule-form-words.ts`), for who may also plan this station's ads. Booking takes two
 * steps: a new campaign is saved, and its page opens on the form of its first airing plan here.
 */

/** The address says which campaigns show: `?show=ending`. Without it, those that run or are to come. */
const ListSearch = z.object({ show: z.string().optional().catch(undefined) });

export const adsCampaignsRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "campaigns",
  validateSearch: (search) => ListSearch.parse(search),
  component: CampaignsScreen,
});

/** The address may name the advertiser a new campaign is for: `?client=adv_…`. */
const NewSearch = z.object({ client: z.string().optional().catch(undefined) });

/** A name of its own goes before a campaign's id: no campaign is called "new". */
export const adsCampaignNewRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "campaigns/new",
  validateSearch: (search) => NewSearch.parse(search),
  component: NewCampaignScreen,
});

/**
 * The address names the week whose plays show, by a day of it: `?week=2026-12-21`. Without it,
 * this week. `?plan=new` opens the form of a new airing plan, as booking does.
 */
const OneSearch = z.object({
  week: z.string().optional().catch(undefined),
  plan: z.literal("new").optional().catch(undefined),
});

export const adsCampaignRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "campaigns/$campaignId",
  validateSearch: (search) => OneSearch.parse(search),
  component: CampaignScreen,
});

/** The way back to the Ads screen, as a step of the trail. */
export function AdsStep() {
  const params = stationRoute.useParams();
  const lang = useLang();
  return (
    <Link to={ADS} params={params}>
      {say(lang, { en: "Ads", nl: "Reclame" })}
    </Link>
  );
}

/** What somebody reads who may not see what is booked: the ad breaks are theirs, the advertisers are not. */
export function NotYours({ what }: { what: "Campaigns" | "Advertisers" }) {
  const params = stationRoute.useParams();
  const lang = useLang();
  const title =
    what === "Campaigns"
      ? say(lang, { en: "Campaigns are not yours to see", nl: "De campagnes zijn niet voor jou" })
      : say(lang, { en: "Advertisers are not yours to see", nl: "De adverteerders zijn niet voor jou" });
  return (
    <Panel>
      <EmptyState
        title={title}
        action={
          <Button asChild>
            <Link to={ADS} params={params}>
              {say(lang, { en: "Open the ad breaks", nl: "Open de reclameblokken" })}
            </Link>
          </Button>
        }
      >
        {say(lang, {
          en: "What is booked, and for whom, shows to who plans or sells the station's ads. The ad breaks of a day are open to everybody at the station.",
          nl: "Wat geboekt is, en voor wie, zie je als je de reclame van de zender plant of verkoopt. De reclameblokken van een dag zijn open voor iedereen bij de zender.",
        })}
      </EmptyState>
    </Panel>
  );
}

const BOOKING_STEPS = { en: "Book it in two steps", nl: "Boeken in twee stappen" } as const;
const CAMPAIGNS_WORD = { en: "Campaigns", nl: "Campagnes" } as const;
const NEW_CAMPAIGN_WORD = { en: "New campaign", nl: "Nieuwe campagne" } as const;
const WHAT_SHOWS_CHANGED = {
  en: "What shows here may have changed since.",
  nl: "Wat je hier ziet, kan intussen veranderd zijn.",
} as const;

function CampaignsScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = adsCampaignsRoute.useSearch();
  const lang = useLang();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const sees = home.permissions.includes(SEE_CLIENTS);
  const on = { enabled: station !== null && sees };
  const stationId = station?.id ?? "";
  const book = useQuery({ ...adsBookQuery(api, home.org.id), ...on });
  const programme = useQuery({ ...programmeQuery(api, home.org.id, stationId), ...on });
  const week = useQuery({ ...breaksWeekQuery(api, home.org.id, stationId, mondayOf(today)), ...on });
  if (station === null) return <NotFound />;

  const failed = book.error ?? programme.error ?? week.error;
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, say(lang, CAMPAIGNS_WORD)]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Campaigns" />
      ) : book.data === undefined || programme.data === undefined || week.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the campaigns…", nl: "De campagnes worden gelezen…" })}
          </p>
        ) : (
          <Alert tone="error" title={errorWords(failed, lang)} />
        )
      ) : (
        <>
          {failed !== null && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The campaigns could not be read just now",
                nl: "De campagnes konden net niet gelezen worden",
              })}
            >
              {say(lang, WHAT_SHOWS_CHANGED)} {errorWords(failed, lang)}
            </Alert>
          )}
          <Campaigns
            station={station}
            book={book.data}
            breakTypes={programme.data.breakTypes}
            week={week.data}
            show={showAsked(search.show)}
            today={today}
          />
        </>
      )}
    </StationScreen>
  );
}

/** What a choice of the list says when it holds nothing. */
const NONE: Readonly<Record<Show, { en: string; nl: string }>> = {
  live: { en: "No campaign runs or is still to come", nl: "Geen campagne loopt of is gepland" },
  ending: {
    en: `No campaign ends within ${ENDING_SOON_DAYS} days`,
    nl: `Geen campagne eindigt binnen ${ENDING_SOON_DAYS} dagen`,
  },
  over: { en: "No campaign is over", nl: "Geen campagne is afgelopen" },
  all: { en: "No campaign yet", nl: "Nog geen campagne" },
};

/** The station's campaigns: their figures, which of them show, and the list. */
function Campaigns({
  station,
  book,
  breakTypes,
  week,
  show,
  today,
}: {
  station: Station;
  book: AdsBook;
  breakTypes: BreakTypeNames;
  week: Breaks;
  show: Show;
  today: string;
}) {
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const lang = useLang();
  const add = home.permissions.includes(EDIT_CLIENTS) ? (
    <Button asChild size="sm">
      <Link to={NEW_CAMPAIGN} params={params}>
        {say(lang, NEW_CAMPAIGN_WORD)}
      </Link>
    </Button>
  ) : undefined;
  const here = campaignsAt(book.campaigns, station.id);
  if (here.length === 0) {
    return (
      <Panel>
        <EmptyState
          title={say(lang, {
            en: "No campaign asks anything of this station yet",
            nl: "Nog geen campagne speelt op deze zender",
          })}
          action={add}
        >
          {add === undefined
            ? say(lang, {
                en: "A campaign books an advertiser's spots into the ad breaks: how often, in which hours and in which ad breaks. Campaigns come in with the import from the planner the station used.",
                nl: "Een campagne boekt de spots van een adverteerder in de reclameblokken: hoe vaak, in welke uren en in welke reclameblokken. Campagnes komen binnen met de import uit de planner die de zender gebruikte.",
              })
            : say(lang, {
                en: "A campaign books an advertiser's spots into the ad breaks: how often, in which hours and in which ad breaks. Campaigns come in with the import from the planner the station used, or are booked here.",
                nl: "Een campagne boekt de spots van een adverteerder in de reclameblokken: hoe vaak, in welke uren en in welke reclameblokken. Campagnes komen binnen met de import uit de planner die de zender gebruikte, of je boekt ze hier.",
              })}
        </EmptyState>
      </Panel>
    );
  }
  const names = namesOf(book);
  const plays = playCounts(week);
  const stats = bookStats(here, names, plays, today);
  const counts = showCounts(here, today);
  const rows = campaignRows(here, show, { stationId: station.id, today, names, breakTypes, plays }, lang);
  const monday = mondayOf(today);
  return (
    <>
      <Panel padded={false} aria-label={say(lang, { en: "The campaigns in figures", nl: "De campagnes in cijfers" })}>
        <Stats>
          <Stat
            label={say(lang, { en: "Running", nl: "Lopend" })}
            value={stats.running}
            note={
              stats.toCome === 0
                ? say(lang, { en: "none still to start", nl: "geen enkele moet nog starten" })
                : say(lang, { en: `${stats.toCome} still to start`, nl: `${stats.toCome} nog te starten` })
            }
          />
          <Stat
            label={say(lang, { en: "Plays this week", nl: "Uitzendingen deze week" })}
            value={stats.plays}
            note={say(lang, { en: "in the week of ", nl: "in de week van " }) + dateWords(monday, today, lang)}
          />
          <Stat
            label={say(lang, { en: "Ending soon", nl: "Eindigt binnenkort" })}
            value={stats.endingSoon}
            note={
              stats.firstEnds === null
                ? say(lang, { en: `none within ${ENDING_SOON_DAYS} days`, nl: `geen binnen ${ENDING_SOON_DAYS} dagen` })
                : say(lang, { en: "the first on ", nl: "de eerste op " }) + dateWords(stats.firstEnds, today, lang)
            }
          />
          <Stat
            label={say(lang, { en: "To look at", nl: "Na te kijken" })}
            value={stats.toLookAt}
            note={
              stats.toLookAt === 0
                ? say(lang, { en: "nothing is in a campaign's way", nl: "niets staat een campagne in de weg" })
                : stats.toLookAt === 1
                  ? say(lang, { en: "campaign", nl: "campagne" })
                  : say(lang, { en: "campaigns", nl: "campagnes" })
            }
          />
        </Stats>
      </Panel>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          aria-label={say(lang, { en: "Which campaigns show", nl: "Welke campagnes je ziet" })}
          value={show}
          onValueChange={(asked) =>
            void navigate({
              to: CAMPAIGNS,
              params,
              search: { show: asked === "live" ? undefined : asked },
              replace: true,
            })
          }
          options={SHOWS.map((value) => ({
            value,
            label: (
              <span className="flex items-center gap-2 whitespace-nowrap">
                {showWords(value, lang)}
                <Mono className="font-normal text-text-muted">{counts[value]}</Mono>
              </span>
            ),
          }))}
        />
      </div>
      <Panel
        title={say(lang, CAMPAIGNS_WORD)}
        actions={
          <span className="flex items-center gap-3">
            <Mono className="text-text-muted">{rows.length}</Mono>
            {add}
          </span>
        }
        padded={false}
        className="min-w-0"
        aria-label={say(lang, CAMPAIGNS_WORD)}
      >
        {rows.length === 0 ? (
          <EmptyState title={say(lang, NONE[show])} />
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={`${say(lang, CAMPAIGNS_WORD)}: ${showWords(show, lang).toLowerCase()}`}>
              <thead>
                <tr>
                  <HeadCell>{say(lang, { en: "Campaign", nl: "Campagne" })}</HeadCell>
                  <HeadCell className="max-lg:hidden">Spot</HeadCell>
                  <HeadCell className="max-md:hidden">
                    {say(lang, { en: "At this station", nl: "Op deze zender" })}
                  </HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    {say(lang, { en: "This week", nl: "Deze week" })}
                  </HeadCell>
                  <HeadCell className="max-sm:hidden">{say(lang, { en: "Runs", nl: "Looptijd" })}</HeadCell>
                  <HeadCell>{say(lang, { en: "State", nl: "Stand" })}</HeadCell>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <CampaignLine key={row.id} row={row} />
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}

/** How a campaign or an advertiser stands, as badges: the state, and that it ends soon. */
export function State({ state }: { state: CampaignState }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge tone={state.tone}>{state.word}</Badge>
      {state.ends !== null && <Badge tone="warning">{state.ends}</Badge>}
    </span>
  );
}

/**
 * A campaign in a list. Its name opens it. A list of one advertiser's campaigns does not say the
 * advertiser again (`ofOne`), and says where a campaign plays that asks nothing of this station.
 */
export function CampaignLine({ row, ofOne = false }: { row: CampaignRow; ofOne?: boolean }) {
  const params = stationRoute.useParams();
  const lang = useLang();
  return (
    <Row>
      <Cell>
        <span className="flex min-w-0 flex-col gap-0.5 py-1">
          <Link to={CAMPAIGN} params={{ ...params, campaignId: row.id }} className="wrap-anywhere">
            {row.name}
          </Link>
          {!ofOne && (
            <span className="text-label font-normal wrap-anywhere text-text-muted">
              <span>{row.client.name}</span>
              {row.client.sector !== null && <span> · {row.client.sector}</span>}
            </span>
          )}
          {row.notes.length > 0 && (
            <span className="flex flex-wrap gap-1 pt-0.5">
              {row.notes.map((note) => (
                <Badge key={note.said} tone="warning">
                  {note.badge}
                </Badge>
              ))}
            </span>
          )}
        </span>
      </Cell>
      <Cell className="max-lg:hidden">{row.spots}</Cell>
      <Cell className="max-md:hidden">
        {row.rules.length === 0 ? (
          <span className="text-text-muted">{row.elsewhere ?? say(lang, { en: "Nothing yet", nl: "Nog niets" })}</span>
        ) : (
          <span className="flex flex-col gap-1 py-1">
            {row.rules.map((rule) => (
              <span key={rule.id} className="flex flex-col">
                <span>{rule.asks}</span>
                <Mono className="text-label text-text-muted">{rule.hours}</Mono>
              </span>
            ))}
          </span>
        )}
      </Cell>
      <Cell align="right">{row.plays !== null && <Mono>{row.plays}</Mono>}</Cell>
      <Cell className="whitespace-nowrap max-sm:hidden">{row.runs}</Cell>
      <Cell>
        <State state={row.state} />
      </Cell>
    </Row>
  );
}

/** A new campaign, for who may edit the ads; anybody else is told whose that is. */
function NewCampaignScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const navigate = useNavigate();
  const params = adsCampaignNewRoute.useParams();
  const search = adsCampaignNewRoute.useSearch();
  const lang = useLang();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const sees = home.permissions.includes(SEE_CLIENTS);
  const edits = home.permissions.includes(EDIT_CLIENTS);
  // The advertisers and their spots to choose from are the book's: the page a new campaign joins is told from it too.
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: station !== null && sees && edits });
  if (station === null) return <NotFound />;

  const all = (
    <Link key="campaigns" to={CAMPAIGNS} params={params}>
      {say(lang, CAMPAIGNS_WORD)}
    </Link>
  );
  const title = say(lang, NEW_CAMPAIGN_WORD);
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, all, title]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Campaigns" />
      ) : !edits ? (
        <Panel title={title} padded={false}>
          <EmptyState
            title={say(lang, { en: "Campaigns are not yours to book", nl: "Campagnes boeken is niet aan jou" })}
            action={
              <Button asChild>
                <Link to={CAMPAIGNS} params={params}>
                  {say(lang, { en: "Open the campaigns", nl: "Open de campagnes" })}
                </Link>
              </Button>
            }
          >
            {say(lang, {
              en: "An admin or who sells the ads of one of the organisation's stations books campaigns.",
              nl: "Een beheerder of wie de reclame van een van de zenders van de organisatie verkoopt, boekt campagnes.",
            })}
          </EmptyState>
        </Panel>
      ) : book.data === undefined ? (
        book.error === null ? (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the advertisers…", nl: "De adverteerders worden gelezen…" })}
          </p>
        ) : (
          <Alert tone="error" title={errorWords(book.error, lang)} />
        )
      ) : clientChoices(book.data).length === 0 ? (
        <Panel title={title} padded={false}>
          <EmptyState
            title={say(lang, { en: "There is nobody to book for yet", nl: "Er is nog niemand om voor te boeken" })}
            action={
              <Button asChild>
                <Link to={NEW_ADVERTISER} params={params}>
                  {say(lang, { en: "New advertiser", nl: "Nieuwe adverteerder" })}
                </Link>
              </Button>
            }
          >
            {say(lang, {
              en: "A campaign plays an advertiser's spots. Add the advertiser first; their spots are added on their page.",
              nl: "Een campagne speelt de spots van een adverteerder. Voeg eerst de adverteerder toe; hun spots voeg je toe op hun pagina.",
            })}
          </EmptyState>
        </Panel>
      ) : (
        <Panel title={title} aria-label={title}>
          <div className="flex flex-col gap-4">
            <ol
              className="m-0 flex list-decimal flex-col gap-1 pl-5 text-text-secondary"
              aria-label={say(lang, BOOKING_STEPS)}
            >
              <li>
                {say(lang, {
                  en: "Who it is for, which spots and from when to when: below.",
                  nl: "Voor wie, welke spots en van wanneer tot wanneer: hieronder.",
                })}
              </li>
              <li>
                {say(lang, {
                  en: `How often and when it plays at ${station.name}: its airing plan, right after you save.`,
                  nl: `Hoe vaak en wanneer ze speelt op ${station.name}: haar uitzendplan, meteen nadat je bewaart.`,
                })}
              </li>
            </ol>
            <CampaignEditor
              clientId={search.client ?? null}
              book={book.data}
              today={today}
              onDone={(saved) =>
                void navigate(
                  saved === undefined
                    ? { to: CAMPAIGNS, params }
                    : // The second step of booking: what the new campaign asks of this station.
                      { to: CAMPAIGN, params: { ...params, campaignId: saved.id }, search: { plan: "new" } },
                )
              }
            />
          </div>
        </Panel>
      )}
    </StationScreen>
  );
}

function CampaignScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = adsCampaignRoute.useParams();
  const search = adsCampaignRoute.useSearch();
  const lang = useLang();
  const navigate = useNavigate();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const monday = weekAsked(search.week, today);
  const sees = home.permissions.includes(SEE_CLIENTS);
  const on = { enabled: station !== null && sees };
  const stationId = station?.id ?? "";
  const book = useQuery({ ...adsBookQuery(api, home.org.id), ...on });
  const programme = useQuery({ ...programmeQuery(api, home.org.id, stationId), ...on });
  const week = useQuery({ ...breaksWeekQuery(api, home.org.id, stationId, monday), ...on });
  if (station === null) return <NotFound />;

  const at = { org: params.org, station: params.station };
  const all = (
    <Link key="campaigns" to={CAMPAIGNS} params={at}>
      {say(lang, CAMPAIGNS_WORD)}
    </Link>
  );
  const campaign = book.data?.campaigns.find((one) => one.id === params.campaignId);
  const failed = book.error ?? programme.error;
  const campaignWord = say(lang, { en: "Campaign", nl: "Campagne" });
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, all, campaign?.name ?? campaignWord]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Campaigns" />
      ) : book.data === undefined || programme.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the campaign…", nl: "De campagne wordt gelezen…" })}
          </p>
        ) : (
          <Alert tone="error" title={errorWords(failed, lang)} />
        )
      ) : campaign === undefined ? (
        <Panel title={campaignWord} padded={false}>
          <EmptyState title={say(lang, { en: "This campaign does not exist", nl: "Deze campagne bestaat niet" })}>
            {say(lang, {
              en: "It may belong to another organisation.",
              nl: "Misschien hoort ze bij een andere organisatie.",
            })}
          </EmptyState>
        </Panel>
      ) : (
        <>
          {failed !== null && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The campaign could not be read just now",
                nl: "De campagne kon net niet gelezen worden",
              })}
            >
              {say(lang, WHAT_SHOWS_CHANGED)} {errorWords(failed, lang)}
            </Alert>
          )}
          <OneCampaign
            // What is open on one campaign's page is not open on another's.
            key={campaign.id}
            station={station}
            campaign={campaign}
            book={book.data}
            names={namesOf(book.data)}
            programme={programme.data}
            today={today}
            newPlan={search.plan === "new"}
            // The form asked for by the address opens once: a reload or the way back does not open it again.
            onNewPlanOpened={() =>
              void navigate({ to: CAMPAIGN, params, search: { week: search.week }, replace: true })
            }
          />
          <Plays
            campaign={campaign}
            monday={monday}
            today={today}
            week={week.data}
            failed={week.isError ? errorWords(week.error, lang) : null}
          />
        </>
      )}
    </StationScreen>
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2">{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-text-secondary">{label}</dt>
      <dd className="m-0 min-w-0 wrap-anywhere">{children}</dd>
    </>
  );
}

/** What planning did with a campaign after it was saved: a line for each station it has an airing plan at. */
function Planned({ planning }: { planning: readonly StationPlanning[] }) {
  const home = useOrgHome();
  const lang = useLang();
  const said = planningWords(planning, home.stations, lang);
  if (said.length === 0) return null;
  return (
    <Alert
      tone={said.some((line) => line.short) ? "warning" : "ok"}
      quiet
      title={say(lang, { en: "The campaign was planned again", nl: "De campagne is opnieuw ingepland" })}
    >
      <ul
        className="m-0 flex list-disc flex-col gap-1 pl-4"
        aria-label={say(lang, { en: "What planning did", nl: "Wat de planning deed" })}
      >
        {said.map((line) => (
          <li key={line.said}>{line.said}</li>
        ))}
      </ul>
    </Alert>
  );
}

/**
 * What is open on a campaign's page: the form that changes it, a question about it, the form
 * for a new airing plan at this station, or the form or the question of one of its plans here.
 */
type Open =
  | { what: "change" | "cancel" | "remove" | "new-rule" }
  | { what: "change-rule" | "drop-rule"; ruleId: string }
  | null;

/** What planning did with the last save, and whether the campaign or one of its airing plans was saved. */
interface Told {
  about: "campaign" | "rules";
  planning: readonly StationPlanning[];
}

const NOTHING_TOLD: Told = { about: "campaign", planning: [] };

/**
 * One campaign: whose it is and how it stands, its spots, and what it asks of this station.
 * Who may change it is shown the buttons for it; one thing is open at a time.
 */
function OneCampaign({
  station,
  campaign,
  book,
  names,
  programme,
  today,
  newPlan,
  onNewPlanOpened,
}: {
  station: Station;
  campaign: Campaign;
  book: AdsBook;
  names: BookNames;
  programme: Programme;
  today: string;
  /** The address asks for the form of a new airing plan: the second step of booking. */
  newPlan: boolean;
  onNewPlanOpened: () => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const changed = useAdsChanged();
  const lang = useLang();
  const [asked, setOpen] = useState<Open>(() => (newPlan ? { what: "new-rule" } : null));
  // The address has done its work once the form is open: it is taken out, so a reload shows the page.
  useEffect(() => {
    if (newPlan) onNewPlanOpened();
  }, [newPlan, onNewPlanOpened]);
  // What planning did with the last save, until something else is started.
  const [told, setTold] = useState<Told>(NOTHING_TOLD);
  const cancel = useMutation({
    mutationFn: (cancelled: boolean) =>
      saveCampaign(api, home.org.id, campaign.id, bodyOfCampaign(campaign, cancelled)),
    onSuccess: async (saved) => {
      await changed();
      setTold({ about: "campaign", planning: saved.planning });
      setOpen(null);
    },
  });
  const drop = useMutation({
    mutationFn: (ruleId: string) => saveCampaign(api, home.org.id, campaign.id, withoutRule(campaign, ruleId)),
    onSuccess: async (saved) => {
      await changed();
      setTold({ about: "rules", planning: saved.planning });
      setOpen(null);
    },
  });
  const remove = useMutation({
    mutationFn: () => removeCampaign(api, home.org.id, campaign.id),
    onSuccess: async () => {
      // The list first: the page of a campaign that is gone has nothing to say.
      await navigate({ to: CAMPAIGNS, params });
      await changed();
    },
  });
  const start = (what: Open, next: Told = NOTHING_TOLD) => {
    cancel.reset();
    remove.reset();
    drop.reset();
    setTold(next);
    setOpen(what);
  };
  const edits = home.permissions.includes(EDIT_CLIENTS);
  const refused = edits ? changeRefused(campaign, home) : null;
  const may = edits && refused === null;
  // An airing plan here is planning this station's ads, also where the campaign asks nothing of it yet.
  const noRuleHere = may ? addRefused(home, station) : null;
  const mayRule = may && noRuleHere === null;
  const client = clientWords(campaign, names, lang);
  const notes = campaignNotes(campaign, names, lang);
  const rules = rulesAt(campaign, station.id);
  // An airing plan that somebody took away since has nothing open any more.
  // A new airing plan asked for by the address is not opened for who may not plan this station.
  const open: Open =
    asked === null ||
    ("ruleId" in asked && !rules.some((rule) => rule.id === asked.ruleId)) ||
    (asked.what === "new-rule" && !mayRule)
      ? null
      : asked;
  const elsewhere = elsewhereWords(campaign, station.id, home.stations, lang);
  const spots = spotRows(campaign, names, today, lang);
  const changing = may && open?.what === "change";
  if (changing) {
    return (
      <Panel
        title={campaign.name}
        actions={<State state={stateOf(campaign, today, lang)} />}
        aria-label={campaign.name}
      >
        <CampaignEditor
          campaign={campaign}
          book={book}
          today={today}
          onDone={(saved) => start(null, { about: "campaign", planning: saved?.planning ?? [] })}
        />
      </Panel>
    );
  }
  const ruleDone = (saved?: { planning: readonly StationPlanning[] }) =>
    start(null, { about: "rules", planning: saved?.planning ?? [] });
  return (
    <>
      <Panel
        title={campaign.name}
        actions={
          <span className="flex flex-wrap items-center justify-end gap-2">
            <State state={stateOf(campaign, today, lang)} />
            {may && open === null && (
              <>
                <Button size="sm" onClick={() => start({ what: "change" })}>
                  {say(lang, CHANGE)}
                </Button>
                <Button size="sm" onClick={() => start({ what: "cancel" })}>
                  {cancelButton(campaign, lang)}
                </Button>
                {canRemove(campaign, today) && (
                  <Button size="sm" onClick={() => start({ what: "remove" })}>
                    {say(lang, { en: "Remove", nl: "Verwijderen" })}
                  </Button>
                )}
              </>
            )}
          </span>
        }
        aria-label={campaign.name}
      >
        <div className="flex flex-col gap-4">
          {may && open?.what === "cancel" && (
            <Ask
              asked={cancelWords(campaign, today, lang)}
              busy={cancel.isPending}
              onYes={() => cancel.mutate(campaign.status !== "cancelled")}
              onNo={() => start(null)}
            />
          )}
          {may && open?.what === "remove" && (
            <Ask
              asked={removeWords(campaign, lang)}
              busy={remove.isPending}
              onYes={() => remove.mutate()}
              onNo={() => start(null)}
            />
          )}
          {cancel.isError && <Alert tone="error" title={errorWords(cancel.error, lang)} />}
          {remove.isError && <Alert tone="error" title={errorWords(remove.error, lang)} />}
          {told.about === "campaign" && <Planned planning={told.planning} />}
          <p className="m-0 text-text-secondary">{campaignLine(campaign, client, rules.length, lang)}</p>
          {notes.length > 0 && (
            <Alert
              tone="warning"
              quiet
              title={say(lang, {
                en: `${counted(notes.length, "thing is", "things are")} in the way of this campaign`,
                nl: `${counted(notes.length, "ding staat", "dingen staan")} deze campagne in de weg`,
              })}
            >
              <ul
                className="m-0 flex list-disc flex-col gap-1 pl-4"
                aria-label={say(lang, { en: "In the way of this campaign", nl: "Wat deze campagne in de weg staat" })}
              >
                {notes.map((note) => (
                  <li key={note.said}>{note.said}</li>
                ))}
              </ul>
            </Alert>
          )}
          <Facts>
            <Fact label={say(lang, { en: "Advertiser", nl: "Adverteerder" })}>
              <span className="flex flex-wrap items-center gap-2">
                {names.advertisers.has(campaign.advertiserId) ? (
                  <Link to={ADVERTISER} params={{ ...params, advertiserId: campaign.advertiserId }}>
                    {client.name}
                  </Link>
                ) : (
                  <span>{client.name}</span>
                )}
                {client.archived && <Badge>{say(lang, { en: "Archived", nl: "Gearchiveerd" })}</Badge>}
              </span>
            </Fact>
            <Fact label="Sector">
              {client.sector ?? (
                <span className="text-text-muted">
                  {say(lang, {
                    en: "None, so it is kept apart from no other advertiser",
                    nl: "Geen, dus ze wordt van geen enkele andere adverteerder gescheiden",
                  })}
                </span>
              )}
            </Fact>
            <Fact label={say(lang, { en: "Runs", nl: "Looptijd" })}>
              {runsWords(campaign.startsOn, campaign.endsOn, lang)}
            </Fact>
            {campaign.reference !== null && (
              <Fact label={say(lang, { en: "Reference", nl: "Referentie" })}>
                <Mono>{campaign.reference}</Mono>
              </Fact>
            )}
            <Fact label={say(lang, { en: "In an ad break", nl: "In een reclameblok" })}>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {apartWords(campaign, lang).map((said) => (
                  <li key={said}>{said}</li>
                ))}
              </ul>
            </Fact>
            {elsewhere !== null && <Fact label={say(lang, { en: "Stations", nl: "Zenders" })}>{elsewhere}</Fact>}
            {campaign.notes !== null && (
              <Fact label={say(lang, { en: "Notes", nl: "Notities" })}>
                <span className="whitespace-pre-line">{campaign.notes}</span>
              </Fact>
            )}
          </Facts>
          {refused !== null && <p className="m-0 text-label text-text-muted">{refused}</p>}
        </div>
      </Panel>
      <Panel
        title="Spots"
        actions={<Mono className="text-text-muted">{spots.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label="Spots"
      >
        {spots.length === 0 ? (
          <EmptyState title={say(lang, { en: "No spot yet", nl: "Nog geen spot" })}>
            {say(lang, {
              en: "A campaign plays the spots it is given, each by its share.",
              nl: "Een campagne speelt de spots die ze krijgt, elk volgens zijn aandeel.",
            })}
          </EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={say(lang, { en: `The spots of ${campaign.name}`, nl: `De spots van ${campaign.name}` })}>
              <thead>
                <tr>
                  <HeadCell>Spot</HeadCell>
                  <HeadCell align="right">{say(lang, { en: "Length", nl: "Duur" })}</HeadCell>
                  <HeadCell align="right">{say(lang, { en: "Share", nl: "Aandeel" })}</HeadCell>
                </tr>
              </thead>
              <tbody>
                {spots.map((spot) => (
                  <Row key={spot.itemId}>
                    <Cell>
                      <span className="flex items-center gap-2 py-1">
                        <ContentMark type="ads" />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="wrap-anywhere">{spot.title}</span>
                          {(spot.code !== null || spot.runs !== null) && (
                            <span className="text-label font-normal wrap-anywhere text-text-muted">
                              {[spot.code, spot.runs].filter((said) => said !== null).join(" · ")}
                            </span>
                          )}
                          {spot.problem !== null && (
                            <span className="pt-0.5">
                              <Badge tone="warning">{spot.problem}</Badge>
                            </span>
                          )}
                        </span>
                      </span>
                    </Cell>
                    <Cell align="right" className="align-top">
                      <Mono className="inline-block py-1">
                        {spot.lengthMs === null ? "?" : lengthWords(spot.lengthMs)}
                      </Mono>
                    </Cell>
                    <Cell align="right" className="align-top">
                      <Mono className="inline-block py-1">{spot.share}%</Mono>
                    </Cell>
                  </Row>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Panel>
      {told.about === "rules" && <Planned planning={told.planning} />}
      {rules.length === 0 && open?.what !== "new-rule" && (
        <Panel title={say(lang, PLANS)} aria-label={say(lang, PLANS)}>
          <EmptyState
            title={say(lang, { en: "It does not play at this station yet", nl: "Ze speelt nog niet op deze zender" })}
            action={
              mayRule && open === null ? (
                <Button size="sm" onClick={() => start({ what: "new-rule" })}>
                  {say(lang, ADD_PLAN)}
                </Button>
              ) : undefined
            }
          >
            {elsewhere === null
              ? say(lang, {
                  en: "An airing plan says how often a campaign plays at a station, in which hours and in which ad breaks.",
                  nl: "Een uitzendplan zegt hoe vaak een campagne speelt op een zender, in welke uren en in welke reclameblokken.",
                })
              : `${elsewhere}.`}
            {noRuleHere !== null && ` ${noRuleHere}`}
          </EmptyState>
        </Panel>
      )}
      {rules.map((rule, index) => (
        <OneRule
          key={rule.id}
          detail={ruleDetail(rule, index + 1, programme.breakTypes, lang)}
          actions={
            mayRule &&
            open === null && (
              <>
                <Button
                  size="sm"
                  aria-label={say(lang, {
                    en: `Change airing plan ${index + 1}`,
                    nl: `Uitzendplan ${index + 1} wijzigen`,
                  })}
                  onClick={() => start({ what: "change-rule", ruleId: rule.id })}
                >
                  {say(lang, CHANGE)}
                </Button>
                <Button
                  size="sm"
                  aria-label={say(lang, {
                    en: `Take airing plan ${index + 1} away`,
                    nl: `Uitzendplan ${index + 1} weghalen`,
                  })}
                  onClick={() => start({ what: "drop-rule", ruleId: rule.id })}
                >
                  {say(lang, { en: "Take away", nl: "Weghalen" })}
                </Button>
              </>
            )
          }
          above={
            mayRule &&
            open?.what === "drop-rule" &&
            open.ruleId === rule.id && (
              <>
                <Ask
                  asked={dropRuleWords(index + 1, station.name, lang)}
                  busy={drop.isPending}
                  onYes={() => drop.mutate(rule.id)}
                  onNo={() => start(null)}
                />
                {drop.isError && <Alert tone="error" title={errorWords(drop.error, lang)} />}
              </>
            )
          }
          form={
            mayRule &&
            open?.what === "change-rule" &&
            open.ruleId === rule.id && (
              <RuleEditor
                campaign={campaign}
                rule={rule}
                nr={index + 1}
                station={station}
                programme={programme}
                onDone={ruleDone}
              />
            )
          }
        />
      ))}
      {mayRule && open?.what === "new-rule" && (
        <Panel title={ruleFormName(null, lang)} aria-label={ruleFormName(null, lang)}>
          <RuleEditor campaign={campaign} station={station} programme={programme} onDone={ruleDone} />
        </Panel>
      )}
      {mayRule && open === null && rules.length > 0 && (
        <div>
          <Button size="sm" onClick={() => start({ what: "new-rule" })}>
            {say(lang, ADD_PLAN)}
          </Button>
        </div>
      )}
    </>
  );
}

const PLAYS = { en: "Plays", nl: "Uitzendingen" } as const;
const CHANGE = { en: "Change", nl: "Wijzigen" } as const;
const PLANS = { en: "Airing plans", nl: "Uitzendplannen" } as const;
const ADD_PLAN = { en: "Add an airing plan", nl: "Uitzendplan toevoegen" } as const;

/** The hours of the day a ruler names, each over the first of the six columns it stands for. */
const RULER = [
  { hour: "00", at: "col-start-1" },
  { hour: "06", at: "col-start-7" },
  { hour: "12", at: "col-start-13" },
  { hour: "18", at: "col-start-19" },
] as const;

/**
 * One airing plan: how it wants its plays placed, and the hours of the week it may play in. Who may
 * change it gets its buttons; a question about it stands above it, its form in its place.
 */
function OneRule({
  detail,
  actions,
  above,
  form,
}: {
  detail: RuleDetail;
  actions?: ReactNode;
  above?: ReactNode;
  form?: ReactNode;
}) {
  const lang = useLang();
  const head = (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <span className="text-label text-text-muted">
        {say(lang, { en: `${detail.aWeek} a week`, nl: `${detail.aWeek} per week` })}
      </span>
      {actions}
    </span>
  );
  if (form !== undefined && form !== false && form !== null) {
    return (
      <Panel title={detail.heading} actions={head} aria-label={detail.heading}>
        {form}
      </Panel>
    );
  }
  return (
    <Panel title={detail.heading} actions={head} aria-label={detail.heading}>
      <div className="flex flex-col gap-4">
        {above}
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Facts>
            <Fact label={say(lang, { en: "Ad breaks", nl: "Reclameblokken" })}>{detail.breaks}</Fact>
            <Fact label={say(lang, { en: "Place", nl: "Plaats" })}>{detail.place}</Fact>
            <Fact label={say(lang, { en: "Spread", nl: "Spreiding" })}>{detail.spread}</Fact>
            <Fact label={say(lang, { en: "Weeks", nl: "Weken" })}>{detail.weeks}</Fact>
          </Facts>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_2rem] items-end gap-2 text-label text-text-muted">
              <span>{say(lang, { en: "Hours", nl: "Uren" })}</span>
              <span className="grid grid-cols-24 gap-px" aria-hidden>
                {RULER.map((mark) => (
                  <Mono key={mark.hour} className={`${mark.at} col-span-6`}>
                    {mark.hour}
                  </Mono>
                ))}
              </span>
              <span className="text-right">{say(lang, PLAYS)}</span>
            </div>
            <ul
              className="m-0 flex list-none flex-col gap-1 p-0"
              aria-label={say(lang, { en: "Its hours and plays, day by day", nl: "Uren en uitzendingen, dag per dag" })}
            >
              {detail.perDay.map((day) => (
                // Positioned, so that the words for screen readers stay inside the line.
                <li key={day.day} className="relative grid grid-cols-[2.5rem_minmax(0,1fr)_2rem] items-center gap-2">
                  <span className="text-label text-text-secondary">{day.day}</span>
                  <span className="grid grid-cols-24 gap-px" aria-hidden>
                    {day.hours.map((named, hour) => (
                      <span
                        // The hours of a day never change places, so their position names them.
                        // oxlint-disable-next-line react/no-array-index-key
                        key={hour}
                        className="h-4 rounded-badge bg-subtle data-named:bg-ads"
                        data-named={named ? "" : undefined}
                      />
                    ))}
                  </span>
                  <span className="sr-only">{day.said}:</span>
                  <Mono className="text-right">{day.plays}</Mono>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </Panel>
  );
}

/** Where a campaign's plays stand in a week: a row per day, a column per hour it plays in. */
function Plays({
  campaign,
  monday,
  today,
  week,
  failed,
}: {
  campaign: Campaign;
  monday: string;
  today: string;
  week: Breaks | undefined;
  failed: string | null;
}) {
  const params = adsCampaignRoute.useParams();
  const lang = useLang();
  const near = weekNearWords(monday, today, lang);
  const heading = weekHeading(monday, today, lang);
  const on = (other: string) => ({ week: weekInAddress(other, today) });
  const grid = week === undefined ? null : weekGrid(week, campaign.id, monday);
  const thisWeek = say(lang, { en: "This week", nl: "Deze week" });
  return (
    <Panel
      title={say(lang, PLAYS)}
      // A week without a play says so below, once.
      actions={
        grid !== null && grid.plays > 0 && <span className="text-label text-text-muted">{weekWords(grid, lang)}</span>
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, PLAYS)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Button asChild iconOnly aria-label={say(lang, { en: "The week before", nl: "De week ervoor" })}>
            <Link to={CAMPAIGN} params={params} search={on(dayFrom(monday, -7))}>
              <Icon name="chevronLeft" />
            </Link>
          </Button>
          <Button asChild iconOnly aria-label={say(lang, { en: "The week after", nl: "De week erna" })}>
            <Link to={CAMPAIGN} params={params} search={on(dayFrom(monday, 7))}>
              <Icon name="chevronRight" />
            </Link>
          </Button>
          <h3 className="m-0 ml-2 text-body font-medium">{heading}</h3>
          {near !== null && <Badge>{near}</Badge>}
        </div>
        {near !== thisWeek && (
          <Button asChild>
            <Link to={CAMPAIGN} params={params} search={{}}>
              {thisWeek}
            </Link>
          </Button>
        )}
      </div>
      {grid === null ? (
        failed === null ? (
          <p className="m-0 px-4 py-6 text-text-muted">
            {say(lang, { en: "Reading the week…", nl: "De week wordt gelezen…" })}
          </p>
        ) : (
          <div className="p-4">
            <Alert tone="error" title={failed} />
          </div>
        )
      ) : grid.plays === 0 ? (
        <EmptyState title={say(lang, { en: "No plays in this week", nl: "Geen uitzendingen in deze week" })}>
          {campaign.endsOn < monday
            ? say(lang, { en: "The campaign was over by then.", nl: "De campagne was toen al afgelopen." })
            : campaign.startsOn > dayFrom(monday, 6)
              ? say(lang, { en: "The campaign has not started by then.", nl: "De campagne is dan nog niet gestart." })
              : say(lang, {
                  en: "No spot of this campaign stands in an ad break of these seven days.",
                  nl: "Geen spot van deze campagne staat in een reclameblok van deze zeven dagen.",
                })}
        </EmptyState>
      ) : (
        <WeekTable grid={grid} heading={heading} today={today} lang={lang} />
      )}
    </Panel>
  );
}

const two = (hour: number): string => String(hour).padStart(2, "0");

/** The week's plays as a grid. A play opens the break it stands in. */
function WeekTable({ grid, heading, today, lang }: { grid: WeekGrid; heading: string; today: string; lang: Lang }) {
  return (
    <>
      <div className="relative overflow-x-auto">
        <Table
          aria-label={say(lang, {
            en: `The plays of the ${heading.toLowerCase()}`,
            nl: `De uitzendingen van de ${heading.toLowerCase()}`,
          })}
        >
          <thead>
            <tr>
              <HeadCell>{say(lang, { en: "Day", nl: "Dag" })}</HeadCell>
              {grid.hours.map((hour) => (
                <HeadCell key={hour} className="px-0 text-center">
                  <Mono>{two(hour)}</Mono>
                </HeadCell>
              ))}
              {/* What is left of the width is this column's, so the hours stand side by side. */}
              <HeadCell className="w-full">{say(lang, PLAYS)}</HeadCell>
            </tr>
          </thead>
          <tbody>
            {grid.days.map((day) => (
              <Row key={day.day} state={day.day < today ? "past" : undefined}>
                <Cell>
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    {weekDayWords(day.day, lang)}
                    {day.day === today && <Badge>{say(lang, { en: "Today", nl: "Vandaag" })}</Badge>}
                  </span>
                </Cell>
                {day.cells.map((plays, index) => (
                  // The hours of the grid never change places, so their position names them.
                  // oxlint-disable-next-line react/no-array-index-key
                  <Cell key={index} className="p-0">
                    <span className="flex">
                      {plays.map((play) => (
                        <PlayLink key={play.id} play={play} today={today} hour={grid.hours[index] ?? 0} />
                      ))}
                    </span>
                  </Cell>
                ))}
                <Cell>
                  <Mono>{day.plays}</Mono>
                </Cell>
              </Row>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-3 text-label text-text-muted">
        <span className="flex items-center gap-2">
          <span className="size-3 rounded-badge bg-ads" aria-hidden />
          {say(lang, { en: "A play: it opens its ad break", nl: "Een uitzending: ze opent haar reclameblok" })}
        </span>
        {grid.gaveUp > 0 && (
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-badge border-2 border-warning" aria-hidden />
            {say(lang, {
              en: "It gave up a wish of the campaign to get its place",
              nl: "Ze liet een wens van de campagne los om haar plaats te krijgen",
            })}
          </span>
        )}
      </p>
    </>
  );
}

/** One play in the week's grid: a mark that leads to its ad break on the Ad breaks page. */
function PlayLink({ play, today, hour }: { play: WeekPlay; today: string; hour: number }) {
  const params = stationRoute.useParams();
  const lang = useLang();
  const gaveUp = play.dropped.length > 0;
  const when = `${weekDayWords(play.day, lang)}, ${two(hour)}:00`;
  return (
    <Link
      to={ADS}
      params={params}
      search={{ day: dayInAddress(play.day, today), hour: hourInAddress(play.hourKey), nr: play.nr }}
      className="flex size-10 items-center justify-center hover:bg-hover"
      aria-label={say(lang, {
        en: `${when}${gaveUp ? ", gave up a wish" : ""}: open the ad break`,
        nl: `${when}${gaveUp ? ", liet een wens los" : ""}: open het reclameblok`,
      })}
    >
      {/* A play that gave up a wish is hollow: told by its shape, not by a colour alone. */}
      <span
        className="size-3 rounded-badge border-2 border-ads bg-ads data-gave-up:border-warning data-gave-up:bg-transparent data-past:opacity-50"
        data-gave-up={gaveUp ? "" : undefined}
        data-past={play.started ? "" : undefined}
      />
    </Link>
  );
}
