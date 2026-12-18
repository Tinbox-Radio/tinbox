import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, createRoute, useNavigate } from "@tanstack/react-router";
import { HOUR_MS } from "@tinbox/scheduler";
import { Alert, Badge, Cell, EmptyState, HeadCell, Mono, Panel, Row, Stat, Stats, Tab, Table, Tabs } from "@tinbox/ui";
import { useEffect, useRef } from "react";
import { z } from "zod";
import type { Breaks } from "../api/ads.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { adsBookQuery, breaksDayQuery } from "../app/queries.ts";
import {
  breakColumns,
  breakRows,
  chosenBreak,
  clientsWords,
  dayStats,
  emptyWords,
  shownBreaks,
  type BreakCell,
  type BreakColumn,
  type BreakRow,
  type Chosen,
} from "../lib/ad-words.ts";
import { campaignsAt, isOver } from "../lib/campaign-words.ts";
import { clockTime } from "../lib/clock.ts";
import { say } from "../lib/language.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { addressOf, breakId } from "../lib/placement-words.ts";
import { dayAsked, dayWords, hourInAddress, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { OneBreak } from "./ads-break.tsx";
import { DayBar, dayInAddress } from "./day-bar.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * The station's ads.
 *
 *   .../ads?day=&hour=&nr=        a day's breaks as a grid of its hours with the spots that stand
 *                                 in each (this file), and one break spot by spot, where who
 *                                 plans the ads places and moves spots by hand (`ads-break.tsx`)
 *   .../ads/campaigns             what is booked: the campaigns, and one of them with its spots,
 *                                 its rules and its plays of a week (`ads-campaigns.tsx`)
 *   .../ads/advertisers           who the station sells to (`ads-advertisers.tsx`)
 *   .../ads/setup                 the break types, where the breaks lie in the clocks and where
 *                                 their spots come from (`ads-setup.tsx`)
 *   .../ads/reports               how full the breaks of a week are, and proof of play for a
 *                                 month (`ads-reports.tsx`)
 *
 * The API plans the spots into the breaks and these screens show where they landed. Who may see
 * the clients reads their names; everybody else reads the spots by their own titles, and has
 * the breaks and how they are set up.
 */
export const adsRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "ads",
  component: Outlet,
});

/** The address names the day and a break of it: `?day=2026-12-16&hour=14&nr=2`, the hour's second break. */
const Search = z.object({
  day: z.string().optional().catch(undefined),
  hour: z.union([z.string(), z.number()]).optional().catch(undefined),
  nr: z.number().int().positive().optional().catch(undefined),
});

export const adsBreaksRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "/",
  validateSearch: (search) => Search.parse(search),
  component: AdsScreen,
});

export const ADS = "/o/$org/s/$station/ads";
export const CAMPAIGNS = "/o/$org/s/$station/ads/campaigns";
export const CAMPAIGN = "/o/$org/s/$station/ads/campaigns/$campaignId";
export const NEW_CAMPAIGN = "/o/$org/s/$station/ads/campaigns/new";
export const ADVERTISERS = "/o/$org/s/$station/ads/advertisers";
export const ADVERTISER = "/o/$org/s/$station/ads/advertisers/$advertiserId";
export const NEW_ADVERTISER = "/o/$org/s/$station/ads/advertisers/new";
export const SETUP = "/o/$org/s/$station/ads/setup";
export const SOURCES = "/o/$org/s/$station/ads/sources";
export const REPORTS = "/o/$org/s/$station/ads/reports";
export const PROOF = "/o/$org/s/$station/ads/reports/proof";
/** Who holds this in the organisation sees whose spots these are, and what is booked for whom. */
export const SEE_CLIENTS = "ads.view";

/** Which day is today and which hour runs is looked at this often: a plan is not a countdown. */
export const LOOK_EVERY_MS = 30_000;

/** The Breaks tab is the page of whichever day and break is open, and not of the campaigns. */
const ANY_BREAK = { exact: true, includeSearch: false } as const;

/**
 * The pages of the Ads screen, side by side. The breaks, how they are set up and how full they
 * are (the reports' first page) are for anyone who sees the station; what is booked and for whom
 * only for who may see the clients.
 */
export function AdsPages({ station }: { station: Station }) {
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const sees = home.permissions.includes(SEE_CLIENTS);
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: sees });
  const live =
    book.data === undefined
      ? null
      : campaignsAt(book.data.campaigns, station.id).filter((campaign) => !isOver(campaign)).length;
  const clients = book.data === undefined ? null : book.data.advertisers.filter((client) => !client.archived).length;
  const lang = useLang();
  return (
    <Tabs aria-label={say(lang, { en: "The pages of Ads", nl: "De pagina's van Reclame" })}>
      <Tab asChild>
        <Link to={ADS} params={params} activeOptions={ANY_BREAK}>
          {say(lang, { en: "Ad breaks", nl: "Reclameblokken" })}
        </Link>
      </Tab>
      {sees && (
        <Tab asChild>
          <Link to={CAMPAIGNS} params={params}>
            {say(lang, { en: "Campaigns", nl: "Campagnes" })}
            {live !== null && <Mono className="font-normal text-text-muted">{live}</Mono>}
          </Link>
        </Tab>
      )}
      {sees && (
        <Tab asChild>
          <Link to={ADVERTISERS} params={params}>
            {say(lang, { en: "Advertisers", nl: "Adverteerders" })}
            {clients !== null && <Mono className="font-normal text-text-muted">{clients}</Mono>}
          </Link>
        </Tab>
      )}
      <Tab asChild>
        <Link to={SETUP} params={params}>
          {say(lang, { en: "Break setup", nl: "Blokinstellingen" })}
        </Link>
      </Tab>
      <Tab asChild>
        <Link to={SOURCES} params={params}>
          {say(lang, { en: "Sources", nl: "Bronnen" })}
        </Link>
      </Tab>
      <Tab asChild>
        <Link to={REPORTS} params={params}>
          {say(lang, { en: "Reports", nl: "Rapporten" })}
        </Link>
      </Tab>
    </Tabs>
  );
}

function AdsScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = adsBreaksRoute.useSearch();
  const lang = useLang();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const day = dayAsked(search.day, today);
  const asked = useQuery({
    ...breaksDayQuery(api, home.org.id, station?.id ?? "", day),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;

  const view = asked.data;
  return (
    <StationScreen station={station} steps={[say(lang, { en: "Ads", nl: "Reclame" })]}>
      <AdsPages station={station} />
      <DayBar day={day} today={today} to={ADS} />
      {view === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Loading the ad breaks…", nl: "De reclameblokken laden…" })}
          </p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The ad breaks could not be loaded just now",
                nl: "De reclameblokken konden nu niet geladen worden",
              })}
            >
              {say(lang, {
                en: "What shows here may have changed since.",
                nl: "Wat hier staat, kan intussen veranderd zijn.",
              })}{" "}
              {errorWords(asked.error, lang)}
            </Alert>
          )}
          <Day
            station={station}
            view={shownBreaks(view)}
            day={day}
            today={today}
            askedHour={search.hour === undefined ? undefined : String(search.hour)}
            askedNr={search.nr}
            seesClients={home.permissions.includes(SEE_CLIENTS)}
            now={now}
          />
        </>
      )}
    </StationScreen>
  );
}

/** A day: its figures, its breaks hour by hour, and one break beside them. */
function Day({
  station,
  view,
  day,
  today,
  askedHour,
  askedNr,
  seesClients,
  now,
}: {
  station: Station;
  view: Breaks;
  day: string;
  today: string;
  askedHour: string | undefined;
  askedNr: number | undefined;
  seesClients: boolean;
  now: Date;
}) {
  const navigate = useNavigate();
  const params = stationRoute.useParams();
  const lang = useLang();
  const columns = breakColumns(view, lang);
  const rows = breakRows(view, columns, lang);
  if (rows.length === 0) {
    const on = dayWords(day, lang);
    return (
      <Panel>
        <EmptyState title={say(lang, { en: `No ad breaks on ${on}`, nl: `Geen reclameblokken op ${on}` })}>
          {say(lang, {
            en: "An ad break is a place in a clock. The ad breaks of a day show here once its hours play a clock that has one.",
            nl: "Een reclameblok is een plaats in een klok. De reclameblokken van een dag staan hier zodra de uren een klok spelen die er een heeft.",
          })}
        </EmptyState>
      </Panel>
    );
  }
  const stats = dayStats(view, seesClients);
  const chosen = chosenBreak(rows, columns, askedHour, askedNr);
  return (
    <>
      <Panel padded={false} aria-label={say(lang, { en: "The day in figures", nl: "De dag in cijfers" })}>
        <Stats>
          <Stat label="Spots" value={stats.spots} note={clientsWords(stats, lang)} />
          <Stat
            label={say(lang, { en: "Spot time", nl: "Spottijd" })}
            value={lengthWords(stats.spotMs)}
            note={
              stats.maxMs === null
                ? null
                : say(lang, {
                    en: `of ${lengthWords(stats.maxMs)} at most`,
                    nl: `van hoogstens ${lengthWords(stats.maxMs)}`,
                  })
            }
          />
          <Stat
            label={say(lang, { en: "Ad breaks used", nl: "Reclameblokken gebruikt" })}
            value={`${stats.used} / ${stats.breaks}`}
            note={emptyWords(stats, lang)}
          />
          {stats.toCome !== null && (
            <Stat
              label={say(lang, { en: "Still to come", nl: "Nog te komen" })}
              value={stats.toCome}
              note={say(lang, { en: "in hours that have not started", nl: "in uren die nog niet begonnen zijn" })}
            />
          )}
          <Stat
            label={say(lang, { en: "To look at", nl: "Na te kijken" })}
            value={stats.flagged}
            note={
              stats.flagged === 0
                ? say(lang, { en: "every spot stands as asked", nl: "elke spot staat zoals gevraagd" })
                : stats.flagged === 1
                  ? say(lang, { en: "ad break", nl: "reclameblok" })
                  : say(lang, { en: "ad breaks", nl: "reclameblokken" })
            }
          />
        </Stats>
      </Panel>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Grid
          rows={rows}
          columns={columns}
          chosen={chosen}
          day={dayInAddress(day, today)}
          heading={dayWords(day, lang)}
          timeZone={station.timezone}
          now={now}
        />
        {chosen !== null && (
          // Another break is another panel: what was open in one is not open in the next.
          <OneBreak
            key={breakId(chosen.cell.of)}
            chosen={chosen}
            view={view}
            columns={columns}
            seesClients={seesClients}
            station={station}
            onShow={(of) => {
              const at = addressOf(of, rows);
              if (at === null) return;
              void navigate({
                to: ADS,
                params,
                search: { day: dayInAddress(day, today), hour: hourInAddress(at.hour), nr: at.nr },
              });
            }}
          />
        )}
      </div>
    </>
  );
}

/** The day's breaks: a row per hour, a column per break an hour can have. */
function Grid({
  rows,
  columns,
  chosen,
  day,
  heading,
  timeZone,
  now,
}: {
  rows: readonly BreakRow[];
  columns: readonly BreakColumn[];
  chosen: Chosen | null;
  day: string | undefined;
  heading: string;
  timeZone: string;
  now: Date;
}) {
  const at = now.getTime();
  const lang = useLang();
  const box = useRef<HTMLDivElement>(null);
  const open = chosen?.row.key ?? null;
  // Where the open break shows below the grid and not beside it, the grid is a box that scrolls:
  // the hour of the open break is brought into it when it lies outside. Only the box moves.
  useEffect(() => {
    const shown = box.current;
    const row = open === null ? null : shown?.querySelector<HTMLElement>(`[data-hour="${open}"]`);
    if (!shown || !row || shown.scrollHeight <= shown.clientHeight) return;
    const top = row.offsetTop;
    if (top >= shown.scrollTop && top + row.offsetHeight <= shown.scrollTop + shown.clientHeight) return;
    shown.scrollTop = top - (shown.clientHeight - row.offsetHeight) / 2;
  }, [open]);
  return (
    <Panel
      title={say(lang, { en: "Ad breaks", nl: "Reclameblokken" })}
      actions={
        <Mono className="text-text-muted">{rows.reduce((sum, row) => sum + row.cells.filter(Boolean).length, 0)}</Mono>
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: "Ad breaks", nl: "Reclameblokken" })}
    >
      {/* Positioned, so that the words for screen readers inside it scroll with it and never widen the page. */}
      <div ref={box} className="relative overflow-x-auto max-xl:max-h-96 max-xl:overflow-y-auto">
        <Table
          aria-label={say(lang, { en: `The ad breaks of ${heading}`, nl: `De reclameblokken van ${heading}` })}
          className="min-w-140"
        >
          <thead>
            <tr>
              <HeadCell>{say(lang, { en: "Hour", nl: "Uur" })}</HeadCell>
              {columns.map((column) => (
                <HeadCell key={column.key}>
                  <span className="flex flex-col py-1">
                    <span>{column.title}</span>
                    {column.limits !== null && (
                      <span className="font-normal text-text-muted normal-case">{column.limits}</span>
                    )}
                  </span>
                </HeadCell>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const starts = Date.parse(row.startsAt);
              const live = starts <= at && at < starts + HOUR_MS;
              const time = clockTime(new Date(row.startsAt), timeZone);
              return (
                <Row key={row.startsAt} state={live ? "live" : row.started ? "past" : undefined} data-hour={row.key}>
                  <Cell className="align-top">
                    <span className="flex items-center gap-2 py-2">
                      <Mono>{time}</Mono>
                      {live && <Badge>{say(lang, { en: "Now", nl: "Nu" })}</Badge>}
                    </span>
                  </Cell>
                  {row.cells.map((cell, index) => {
                    const column = columns[index];
                    if (column === undefined) return null;
                    return (
                      <Cell key={column.key} className="p-0 align-top">
                        {cell !== null && (
                          <BreakLink
                            row={row}
                            cell={cell}
                            day={day}
                            said={`${time}, ${column.title}`}
                            chosen={chosen?.cell === cell}
                          />
                        )}
                      </Cell>
                    );
                  })}
                </Row>
              );
            })}
          </tbody>
        </Table>
      </div>
    </Panel>
  );
}

/** One break in the grid: what its spots go by and how full it is. It opens the break beside the grid. */
function BreakLink({
  row,
  cell,
  day,
  said,
  chosen,
}: {
  row: BreakRow;
  cell: BreakCell;
  day: string | undefined;
  said: string;
  chosen: boolean;
}) {
  const params = stationRoute.useParams();
  const lang = useLang();
  const [first] = cell.names;
  return (
    <Link
      to={ADS}
      params={params}
      search={{ day, hour: hourInAddress(row.key), nr: cell.nr }}
      className="flex h-full min-h-10 flex-col gap-0.5 px-3 py-2 text-text no-underline hover:bg-hover hover:no-underline data-chosen:bg-selected-row"
      data-chosen={chosen ? "" : undefined}
      aria-current={chosen ? "true" : undefined}
      aria-label={`${said}: ${counted(cell.names.length, "spot", "spots")}`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className={first === undefined ? "text-text-muted" : "min-w-0 truncate"}>
          {first ??
            (cell.of.waiting
              ? say(lang, { en: "Waiting for the file", nl: "Wacht op het bestand" })
              : say(lang, { en: "Empty", nl: "Leeg" }))}
        </span>
        <span className="flex flex-none items-center gap-2">
          {cell.notes > 0 && (
            <Badge tone="warning">
              {cell.notes}
              <span className="sr-only">{say(lang, { en: " to look at", nl: " na te kijken" })}</span>
            </Badge>
          )}
          <Mono className="text-label text-text-muted">{cell.count}</Mono>
        </span>
      </span>
      {cell.of.spots.slice(1).map((spot, index) => (
        // An advertiser can stand twice in an ad break, so a line goes by its spot.
        <span key={spot.id} className="min-w-0 truncate">
          {cell.names[index + 1]}
        </span>
      ))}
    </Link>
  );
}
