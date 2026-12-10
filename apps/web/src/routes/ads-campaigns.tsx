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
import { useState, type ReactNode } from "react";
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
  SHOW_WORDS,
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
 *   .../ads/campaigns/$campaignId?week= one campaign: its spots, its rules hour by hour, and
 *                                       where its plays stand in a week
 *
 * All are for who may see the clients (`ads.view`). The organisation books a campaign once for
 * all its stations; a station's screen shows what it asks of that station. To read, no question
 * of its own is asked of the API: the book, the station's break types and the breaks of a week
 * are put together here (`src/lib/campaign-words.ts`).
 *
 * Who may edit the ads (`ads.edit`) books a campaign, and on its page changes it, cancels it,
 * starts it again and removes one that has not started; a campaign with a rule at a station
 * takes the right to plan that station's ads too (`changeRefused`). Nobody else is shown a
 * button. The form is `CampaignEditor` (`ads-campaign-form.tsx`), its words and rules are in
 * `src/lib/campaign-form-words.ts`. What the campaign asks of this station, its rules, is
 * added, changed and taken away rule by rule: `RuleEditor` (`ads-rule-form.tsx`,
 * `src/lib/rule-form-words.ts`), for who may also plan this station's ads.
 */

/** The address says which campaigns show: `?show=ending`. Without it, those that run or are to come. */
const ListSearch = z.object({ show: z.string().optional().catch(undefined) });

export const adsCampaignsRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "campaigns",
  validateSearch: (search) => ListSearch.parse(search),
  component: CampaignsScreen,
});

/** The address may name the client a new campaign is for: `?client=adv_…`. */
const NewSearch = z.object({ client: z.string().optional().catch(undefined) });

/** A name of its own goes before a campaign's id: no campaign is called "new". */
export const adsCampaignNewRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "campaigns/new",
  validateSearch: (search) => NewSearch.parse(search),
  component: NewCampaignScreen,
});

/** The address names the week whose plays show, by a day of it: `?week=2026-12-21`. Without it, this week. */
const OneSearch = z.object({ week: z.string().optional().catch(undefined) });

export const adsCampaignRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "campaigns/$campaignId",
  validateSearch: (search) => OneSearch.parse(search),
  component: CampaignScreen,
});

/** The way back to the Ads screen, as a step of the trail. */
export function AdsStep() {
  const params = stationRoute.useParams();
  return (
    <Link to={ADS} params={params}>
      Ads
    </Link>
  );
}

/** What somebody reads who may not see what is booked: the breaks are theirs, the clients are not. */
export function NotYours({ what }: { what: "Campaigns" | "Advertisers" }) {
  const params = stationRoute.useParams();
  return (
    <Panel>
      <EmptyState
        title={`${what} are not yours to see`}
        action={
          <Button asChild>
            <Link to={ADS} params={params}>
              Open the breaks
            </Link>
          </Button>
        }
      >
        What is booked, and for whom, shows to who plans or sells the station's ads. The breaks of a day are open to
        everybody at the station.
      </EmptyState>
    </Panel>
  );
}

function CampaignsScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = adsCampaignsRoute.useSearch();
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
    <StationScreen station={station} steps={[<AdsStep key="ads" />, "Campaigns"]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Campaigns" />
      ) : book.data === undefined || programme.data === undefined || week.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">Reading the campaigns…</p>
        ) : (
          <Alert tone="error" title={errorWords(failed)} />
        )
      ) : (
        <>
          {failed !== null && (
            <Alert tone="warning" title="The campaigns could not be read just now">
              What shows here may have changed since. {errorWords(failed)}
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
const NONE: Readonly<Record<Show, string>> = {
  live: "No campaign runs or is still to come",
  ending: `No campaign ends within ${ENDING_SOON_DAYS} days`,
  over: "No campaign is over",
  all: "No campaign yet",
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
  const add = home.permissions.includes(EDIT_CLIENTS) ? (
    <Button asChild size="sm">
      <Link to={NEW_CAMPAIGN} params={params}>
        New campaign
      </Link>
    </Button>
  ) : undefined;
  const here = campaignsAt(book.campaigns, station.id);
  if (here.length === 0) {
    return (
      <Panel>
        <EmptyState title="No campaign asks anything of this station yet" action={add}>
          A campaign books a client's spots into the breaks: how often, in which hours and in which breaks. Campaigns
          come in with the import from the planner the station used{add === undefined ? "." : ", or are booked here."}
        </EmptyState>
      </Panel>
    );
  }
  const names = namesOf(book);
  const plays = playCounts(week);
  const stats = bookStats(here, names, plays, today);
  const counts = showCounts(here, today);
  const rows = campaignRows(here, show, { stationId: station.id, today, names, breakTypes, plays });
  const monday = mondayOf(today);
  return (
    <>
      <Panel padded={false} aria-label="The campaigns in figures">
        <Stats>
          <Stat
            label="Running"
            value={stats.running}
            note={stats.toCome === 0 ? "none still to start" : `${stats.toCome} still to start`}
          />
          <Stat label="Plays this week" value={stats.plays} note={`in the week of ${dateWords(monday, today)}`} />
          <Stat
            label="Ending soon"
            value={stats.endingSoon}
            note={
              stats.firstEnds === null
                ? `none within ${ENDING_SOON_DAYS} days`
                : `the first on ${dateWords(stats.firstEnds, today)}`
            }
          />
          <Stat
            label="To look at"
            value={stats.toLookAt}
            note={
              stats.toLookAt === 0 ? "nothing is in a campaign's way" : stats.toLookAt === 1 ? "campaign" : "campaigns"
            }
          />
        </Stats>
      </Panel>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          aria-label="Which campaigns show"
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
                {SHOW_WORDS[value]}
                <Mono className="font-normal text-text-muted">{counts[value]}</Mono>
              </span>
            ),
          }))}
        />
      </div>
      <Panel
        title="Campaigns"
        actions={
          <span className="flex items-center gap-3">
            <Mono className="text-text-muted">{rows.length}</Mono>
            {add}
          </span>
        }
        padded={false}
        className="min-w-0"
        aria-label="Campaigns"
      >
        {rows.length === 0 ? (
          <EmptyState title={NONE[show]} />
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={`Campaigns: ${SHOW_WORDS[show].toLowerCase()}`}>
              <thead>
                <tr>
                  <HeadCell>Campaign</HeadCell>
                  <HeadCell className="max-lg:hidden">Spot</HeadCell>
                  <HeadCell className="max-md:hidden">Asks of this station</HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    This week
                  </HeadCell>
                  <HeadCell className="max-sm:hidden">Runs</HeadCell>
                  <HeadCell>State</HeadCell>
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

/** How a campaign or a client stands, as badges: the state, and that it ends soon. */
export function State({ state }: { state: CampaignState }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge tone={state.tone}>{state.word}</Badge>
      {state.ends !== null && <Badge tone="warning">{state.ends}</Badge>}
    </span>
  );
}

/**
 * A campaign in a list. Its name opens it. A list of one client's campaigns does not say the
 * client again (`ofOne`), and says where a campaign plays that asks nothing of this station.
 */
export function CampaignLine({ row, ofOne = false }: { row: CampaignRow; ofOne?: boolean }) {
  const params = stationRoute.useParams();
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
          <span className="text-text-muted">{row.elsewhere ?? "Nothing yet"}</span>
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
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const sees = home.permissions.includes(SEE_CLIENTS);
  const edits = home.permissions.includes(EDIT_CLIENTS);
  // The clients and their spots to choose from are the book's: the page a new campaign joins is told from it too.
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: station !== null && sees && edits });
  if (station === null) return <NotFound />;

  const all = (
    <Link key="campaigns" to={CAMPAIGNS} params={params}>
      Campaigns
    </Link>
  );
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, all, "New campaign"]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Campaigns" />
      ) : !edits ? (
        <Panel title="New campaign" padded={false}>
          <EmptyState
            title="Booking a campaign is not yours"
            action={
              <Button asChild>
                <Link to={CAMPAIGNS} params={params}>
                  Open the campaigns
                </Link>
              </Button>
            }
          >
            An admin or who sells the ads of one of the organisation's stations books campaigns.
          </EmptyState>
        </Panel>
      ) : book.data === undefined ? (
        book.error === null ? (
          <p className="m-0 text-text-muted">Reading the clients…</p>
        ) : (
          <Alert tone="error" title={errorWords(book.error)} />
        )
      ) : clientChoices(book.data).length === 0 ? (
        <Panel title="New campaign" padded={false}>
          <EmptyState
            title="There is nobody to book for yet"
            action={
              <Button asChild>
                <Link to={NEW_ADVERTISER} params={params}>
                  New advertiser
                </Link>
              </Button>
            }
          >
            A campaign plays a client's spots. Add the client first; their spots are added on their page.
          </EmptyState>
        </Panel>
      ) : (
        <Panel title="New campaign" aria-label="New campaign">
          <div className="flex flex-col gap-4">
            <p className="m-0 text-text-secondary">
              A campaign books a client's spots for a run of days, once for all the organisation's stations. What it
              asks of a station comes after: its rules.
            </p>
            <CampaignEditor
              clientId={search.client ?? null}
              book={book.data}
              today={today}
              onDone={(saved) =>
                void navigate(
                  saved === undefined
                    ? { to: CAMPAIGNS, params }
                    : { to: CAMPAIGN, params: { ...params, campaignId: saved.id } },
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
      Campaigns
    </Link>
  );
  const campaign = book.data?.campaigns.find((one) => one.id === params.campaignId);
  const failed = book.error ?? programme.error;
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, all, campaign?.name ?? "Campaign"]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Campaigns" />
      ) : book.data === undefined || programme.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">Reading the campaign…</p>
        ) : (
          <Alert tone="error" title={errorWords(failed)} />
        )
      ) : campaign === undefined ? (
        <Panel title="Campaign" padded={false}>
          <EmptyState title="This campaign does not exist">It may belong to another organisation.</EmptyState>
        </Panel>
      ) : (
        <>
          {failed !== null && (
            <Alert tone="warning" title="The campaign could not be read just now">
              What shows here may have changed since. {errorWords(failed)}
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
          />
          <Plays
            campaign={campaign}
            monday={monday}
            today={today}
            week={week.data}
            failed={week.isError ? errorWords(week.error) : null}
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

/** What planning did with a campaign after it was saved: a line for each station it has a rule at. */
function Planned({ planning }: { planning: readonly StationPlanning[] }) {
  const home = useOrgHome();
  const said = planningWords(planning, home.stations);
  if (said.length === 0) return null;
  return (
    <Alert tone={said.some((line) => line.short) ? "warning" : "ok"} quiet title="The campaign was planned again">
      <ul className="m-0 flex list-disc flex-col gap-1 pl-4" aria-label="What planning did">
        {said.map((line) => (
          <li key={line.said}>{line.said}</li>
        ))}
      </ul>
    </Alert>
  );
}

/**
 * What is open on a campaign's page: the form that changes it, a question about it, the form
 * for a new rule at this station, or the form or the question of one of its rules here.
 */
type Open =
  | { what: "change" | "cancel" | "remove" | "new-rule" }
  | { what: "change-rule" | "drop-rule"; ruleId: string }
  | null;

/** What planning did with the last save, and whether the campaign or one of its rules was saved. */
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
}: {
  station: Station;
  campaign: Campaign;
  book: AdsBook;
  names: BookNames;
  programme: Programme;
  today: string;
}) {
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const changed = useAdsChanged();
  const [asked, setOpen] = useState<Open>(null);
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
  // A rule here is planning this station's ads, also where the campaign asks nothing of it yet.
  const noRuleHere = may ? addRefused(home, station) : null;
  const mayRule = may && noRuleHere === null;
  const client = clientWords(campaign, names);
  const notes = campaignNotes(campaign, names);
  const rules = rulesAt(campaign, station.id);
  // A rule that somebody took away since has nothing open any more.
  const open: Open =
    asked !== null && "ruleId" in asked && !rules.some((rule) => rule.id === asked.ruleId) ? null : asked;
  const elsewhere = elsewhereWords(campaign, station.id, home.stations);
  const spots = spotRows(campaign, names, today);
  const changing = may && open?.what === "change";
  if (changing) {
    return (
      <Panel title={campaign.name} actions={<State state={stateOf(campaign, today)} />} aria-label={campaign.name}>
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
            <State state={stateOf(campaign, today)} />
            {may && open === null && (
              <>
                <Button size="sm" onClick={() => start({ what: "change" })}>
                  Change
                </Button>
                <Button size="sm" onClick={() => start({ what: "cancel" })}>
                  {cancelButton(campaign)}
                </Button>
                {canRemove(campaign, today) && (
                  <Button size="sm" onClick={() => start({ what: "remove" })}>
                    Remove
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
              asked={cancelWords(campaign, today)}
              busy={cancel.isPending}
              onYes={() => cancel.mutate(campaign.status !== "cancelled")}
              onNo={() => start(null)}
            />
          )}
          {may && open?.what === "remove" && (
            <Ask
              asked={removeWords(campaign)}
              busy={remove.isPending}
              onYes={() => remove.mutate()}
              onNo={() => start(null)}
            />
          )}
          {cancel.isError && <Alert tone="error" title={errorWords(cancel.error)} />}
          {remove.isError && <Alert tone="error" title={errorWords(remove.error)} />}
          {told.about === "campaign" && <Planned planning={told.planning} />}
          <p className="m-0 text-text-secondary">{campaignLine(campaign, client, rules.length)}</p>
          {notes.length > 0 && (
            <Alert
              tone="warning"
              quiet
              title={`${counted(notes.length, "thing is", "things are")} in the way of this campaign`}
            >
              <ul className="m-0 flex list-disc flex-col gap-1 pl-4" aria-label="In the way of this campaign">
                {notes.map((note) => (
                  <li key={note.said}>{note.said}</li>
                ))}
              </ul>
            </Alert>
          )}
          <Facts>
            <Fact label="Client">
              <span className="flex flex-wrap items-center gap-2">
                {names.advertisers.has(campaign.advertiserId) ? (
                  <Link to={ADVERTISER} params={{ ...params, advertiserId: campaign.advertiserId }}>
                    {client.name}
                  </Link>
                ) : (
                  <span>{client.name}</span>
                )}
                {client.archived && <Badge>Put away</Badge>}
              </span>
            </Fact>
            <Fact label="Sector">
              {client.sector ?? <span className="text-text-muted">None, so it is kept apart from no other client</span>}
            </Fact>
            <Fact label="Runs">{runsWords(campaign.startsOn, campaign.endsOn)}</Fact>
            {campaign.reference !== null && (
              <Fact label="Reference">
                <Mono>{campaign.reference}</Mono>
              </Fact>
            )}
            <Fact label="In a break">
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {apartWords(campaign).map((said) => (
                  <li key={said}>{said}</li>
                ))}
              </ul>
            </Fact>
            {elsewhere !== null && <Fact label="Stations">{elsewhere}</Fact>}
            {campaign.notes !== null && (
              <Fact label="Notes">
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
          <EmptyState title="No spot yet">A campaign plays the spots it is given, each by its share.</EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={`The spots of ${campaign.name}`}>
              <thead>
                <tr>
                  <HeadCell>Spot</HeadCell>
                  <HeadCell align="right">Length</HeadCell>
                  <HeadCell align="right">Share</HeadCell>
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
        <Panel title="Rules" aria-label="Rules">
          <EmptyState
            title="It asks nothing of this station"
            action={
              mayRule && open === null ? (
                <Button size="sm" onClick={() => start({ what: "new-rule" })}>
                  Add a rule
                </Button>
              ) : undefined
            }
          >
            {elsewhere === null
              ? "A rule says how often a campaign plays at a station, in which hours and in which breaks."
              : `${elsewhere}.`}
            {noRuleHere !== null && ` ${noRuleHere}`}
          </EmptyState>
        </Panel>
      )}
      {rules.map((rule, index) => (
        <OneRule
          key={rule.id}
          detail={ruleDetail(rule, index + 1, programme.breakTypes)}
          actions={
            mayRule &&
            open === null && (
              <>
                <Button
                  size="sm"
                  aria-label={`Change rule ${index + 1}`}
                  onClick={() => start({ what: "change-rule", ruleId: rule.id })}
                >
                  Change
                </Button>
                <Button
                  size="sm"
                  aria-label={`Take rule ${index + 1} away`}
                  onClick={() => start({ what: "drop-rule", ruleId: rule.id })}
                >
                  Take away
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
                  asked={dropRuleWords(index + 1, station.name)}
                  busy={drop.isPending}
                  onYes={() => drop.mutate(rule.id)}
                  onNo={() => start(null)}
                />
                {drop.isError && <Alert tone="error" title={errorWords(drop.error)} />}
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
        <Panel title={ruleFormName(null)} aria-label={ruleFormName(null)}>
          <RuleEditor campaign={campaign} station={station} programme={programme} onDone={ruleDone} />
        </Panel>
      )}
      {mayRule && open === null && rules.length > 0 && (
        <div>
          <Button size="sm" onClick={() => start({ what: "new-rule" })}>
            Add a rule
          </Button>
        </div>
      )}
    </>
  );
}

/** The hours of the day a ruler names, each over the first of the six columns it stands for. */
const RULER = [
  { hour: "00", at: "col-start-1" },
  { hour: "06", at: "col-start-7" },
  { hour: "12", at: "col-start-13" },
  { hour: "18", at: "col-start-19" },
] as const;

/**
 * One rule: how it wants its plays placed, and the hours of the week it may play in. Who may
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
  const head = (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <span className="text-label text-text-muted">{detail.aWeek} a week</span>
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
            <Fact label="Breaks">{detail.breaks}</Fact>
            <Fact label="Place">{detail.place}</Fact>
            <Fact label="Spread">{detail.spread}</Fact>
            <Fact label="Weeks">{detail.weeks}</Fact>
          </Facts>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_2rem] items-end gap-2 text-label text-text-muted">
              <span>Hours</span>
              <span className="grid grid-cols-24 gap-px" aria-hidden>
                {RULER.map((mark) => (
                  <Mono key={mark.hour} className={`${mark.at} col-span-6`}>
                    {mark.hour}
                  </Mono>
                ))}
              </span>
              <span className="text-right">Plays</span>
            </div>
            <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Its hours and plays, day by day">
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
  const near = weekNearWords(monday, today);
  const heading = weekHeading(monday, today);
  const on = (other: string) => ({ week: weekInAddress(other, today) });
  const grid = week === undefined ? null : weekGrid(week, campaign.id, monday);
  return (
    <Panel
      title="Plays"
      // A week without a play says so below, once.
      actions={grid !== null && grid.plays > 0 && <span className="text-label text-text-muted">{weekWords(grid)}</span>}
      padded={false}
      className="min-w-0"
      aria-label="Plays"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Button asChild iconOnly aria-label="The week before">
            <Link to={CAMPAIGN} params={params} search={on(dayFrom(monday, -7))}>
              <Icon name="chevronLeft" />
            </Link>
          </Button>
          <Button asChild iconOnly aria-label="The week after">
            <Link to={CAMPAIGN} params={params} search={on(dayFrom(monday, 7))}>
              <Icon name="chevronRight" />
            </Link>
          </Button>
          <h3 className="m-0 ml-2 text-body font-medium">{heading}</h3>
          {near !== null && <Badge>{near}</Badge>}
        </div>
        {near !== "This week" && (
          <Button asChild>
            <Link to={CAMPAIGN} params={params} search={{}}>
              This week
            </Link>
          </Button>
        )}
      </div>
      {grid === null ? (
        failed === null ? (
          <p className="m-0 px-4 py-6 text-text-muted">Reading the week…</p>
        ) : (
          <div className="p-4">
            <Alert tone="error" title={failed} />
          </div>
        )
      ) : grid.plays === 0 ? (
        <EmptyState title="No plays in this week">
          {campaign.endsOn < monday
            ? "The campaign was over by then."
            : campaign.startsOn > dayFrom(monday, 6)
              ? "The campaign has not started by then."
              : "No spot of this campaign stands in a break of these seven days."}
        </EmptyState>
      ) : (
        <WeekTable grid={grid} heading={heading} today={today} />
      )}
    </Panel>
  );
}

const two = (hour: number): string => String(hour).padStart(2, "0");

/** The week's plays as a grid. A play opens the break it stands in. */
function WeekTable({ grid, heading, today }: { grid: WeekGrid; heading: string; today: string }) {
  return (
    <>
      <div className="relative overflow-x-auto">
        <Table aria-label={`The plays of the ${heading.toLowerCase()}`}>
          <thead>
            <tr>
              <HeadCell>Day</HeadCell>
              {grid.hours.map((hour) => (
                <HeadCell key={hour} className="px-0 text-center">
                  <Mono>{two(hour)}</Mono>
                </HeadCell>
              ))}
              {/* What is left of the width is this column's, so the hours stand side by side. */}
              <HeadCell className="w-full">Plays</HeadCell>
            </tr>
          </thead>
          <tbody>
            {grid.days.map((day) => (
              <Row key={day.day} state={day.day < today ? "past" : undefined}>
                <Cell>
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    {weekDayWords(day.day)}
                    {day.day === today && <Badge>Today</Badge>}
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
          <span className="size-3 rounded-badge bg-ads" aria-hidden />A play: it opens its break
        </span>
        {grid.gaveUp > 0 && (
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-badge border-2 border-warning" aria-hidden />
            It gave up a wish of the campaign to get its place
          </span>
        )}
      </p>
    </>
  );
}

/** One play in the week's grid: a mark that leads to its break on the Breaks page. */
function PlayLink({ play, today, hour }: { play: WeekPlay; today: string; hour: number }) {
  const params = stationRoute.useParams();
  const gaveUp = play.dropped.length > 0;
  return (
    <Link
      to={ADS}
      params={params}
      search={{ day: dayInAddress(play.day, today), hour: hourInAddress(play.hourKey), nr: play.nr }}
      className="flex size-10 items-center justify-center hover:bg-hover"
      aria-label={`${weekDayWords(play.day)}, ${two(hour)}:00${gaveUp ? ", gave up a wish" : ""}: open the break`}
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
