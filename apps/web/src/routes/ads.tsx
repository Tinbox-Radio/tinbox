import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, createRoute } from "@tanstack/react-router";
import { HOUR_MS } from "@tinbox/scheduler";
import {
  Alert,
  Badge,
  Cell,
  ContentMark,
  EmptyState,
  HeadCell,
  Mono,
  Panel,
  Row,
  Stat,
  Stats,
  Tab,
  Table,
  Tabs,
} from "@tinbox/ui";
import { useEffect, useRef } from "react";
import { z } from "zod";
import type { Breaks } from "../api/ads.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { adsBookQuery, breaksDayQuery } from "../app/queries.ts";
import {
  breakColumns,
  breakHeading,
  breakNotes,
  breakRows,
  chosenBreak,
  clientsWords,
  dayStats,
  emptyWords,
  filledWords,
  roomWords,
  shownBreaks,
  spotLines,
  standingWords,
  type BreakCell,
  type BreakColumn,
  type BreakRow,
  type Chosen,
  type SpotLine,
} from "../lib/ad-words.ts";
import { campaignsAt, isOver } from "../lib/campaign-words.ts";
import { clockTime } from "../lib/clock.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { dayAsked, dayWords, hourInAddress, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { DayBar, dayInAddress } from "./day-bar.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * The station's ads.
 *
 *   .../ads?day=&hour=&nr=        a day's breaks as a grid of its hours with the spots that stand
 *                                 in each, and one break spot by spot (this file)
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
  return (
    <Tabs aria-label="The pages of Ads">
      <Tab asChild>
        <Link to={ADS} params={params} activeOptions={ANY_BREAK}>
          Breaks
        </Link>
      </Tab>
      {sees && (
        <Tab asChild>
          <Link to={CAMPAIGNS} params={params}>
            Campaigns
            {live !== null && <Mono className="font-normal text-text-muted">{live}</Mono>}
          </Link>
        </Tab>
      )}
      {sees && (
        <Tab asChild>
          <Link to={ADVERTISERS} params={params}>
            Advertisers
            {clients !== null && <Mono className="font-normal text-text-muted">{clients}</Mono>}
          </Link>
        </Tab>
      )}
      <Tab asChild>
        <Link to={SETUP} params={params}>
          Break setup
        </Link>
      </Tab>
      <Tab asChild>
        <Link to={REPORTS} params={params}>
          Reports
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
    <StationScreen station={station} steps={["Ads"]}>
      <AdsPages station={station} />
      <DayBar day={day} today={today} to={ADS} />
      {view === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the breaks…</p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert tone="warning" title="The breaks could not be read just now">
              What shows here may have changed since. {errorWords(asked.error)}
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
  const columns = breakColumns(view);
  const rows = breakRows(view, columns);
  if (rows.length === 0) {
    return (
      <Panel>
        <EmptyState title={`No ad breaks on ${dayWords(day)}`}>
          A break is a place in a clock. The breaks of a day show here once its hours play a clock that has one.
        </EmptyState>
      </Panel>
    );
  }
  const stats = dayStats(view, seesClients);
  const chosen = chosenBreak(rows, columns, askedHour, askedNr);
  return (
    <>
      <Panel padded={false} aria-label="The day in figures">
        <Stats>
          <Stat label="Spots" value={stats.spots} note={clientsWords(stats)} />
          <Stat
            label="Spot time"
            value={lengthWords(stats.spotMs)}
            note={stats.maxMs === null ? null : `of ${lengthWords(stats.maxMs)} at most`}
          />
          <Stat label="Breaks used" value={`${stats.used} / ${stats.breaks}`} note={emptyWords(stats)} />
          {stats.toCome !== null && (
            <Stat label="Still to come" value={stats.toCome} note="in hours that have not started" />
          )}
          <Stat
            label="To look at"
            value={stats.flagged}
            note={stats.flagged === 0 ? "every spot stands as asked" : stats.flagged === 1 ? "break" : "breaks"}
          />
        </Stats>
      </Panel>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Grid
          rows={rows}
          columns={columns}
          chosen={chosen}
          day={dayInAddress(day, today)}
          heading={dayWords(day)}
          timeZone={station.timezone}
          now={now}
        />
        {chosen !== null && <OneBreak chosen={chosen} view={view} seesClients={seesClients} station={station} />}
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
      title="Breaks"
      actions={
        <Mono className="text-text-muted">{rows.reduce((sum, row) => sum + row.cells.filter(Boolean).length, 0)}</Mono>
      }
      padded={false}
      className="min-w-0"
      aria-label="Breaks"
    >
      {/* Positioned, so that the words for screen readers inside it scroll with it and never widen the page. */}
      <div ref={box} className="relative overflow-x-auto max-xl:max-h-96 max-xl:overflow-y-auto">
        <Table aria-label={`The ad breaks of ${heading}`} className="min-w-140">
          <thead>
            <tr>
              <HeadCell>Hour</HeadCell>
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
                      {live && <Badge>Now</Badge>}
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
          {first ?? (cell.of.waiting ? "Waiting for the file" : "Empty")}
        </span>
        <span className="flex flex-none items-center gap-2">
          {cell.notes > 0 && (
            <Badge tone="warning">
              {cell.notes}
              <span className="sr-only"> to look at</span>
            </Badge>
          )}
          <Mono className="text-label text-text-muted">{cell.count}</Mono>
        </span>
      </span>
      {cell.of.spots.slice(1).map((spot, index) => (
        // A client can stand twice in a break, so a line goes by its spot.
        <span key={spot.id} className="min-w-0 truncate">
          {cell.names[index + 1]}
        </span>
      ))}
    </Link>
  );
}

/** One break: where it stands, how full it is, what to look at, and its spots in the order they play. */
function OneBreak({
  chosen,
  view,
  seesClients,
  station,
}: {
  chosen: Chosen;
  view: Breaks;
  seesClients: boolean;
  station: Station;
}) {
  const of = chosen.cell.of;
  const heading = breakHeading(chosen, station.timezone);
  const type = view.breakTypes[of.breakTypeId];
  const opens = type?.opensWith ?? null;
  const closes = type?.closesWith ?? null;
  const lines = spotLines(of, view, station.timezone);
  const notes = breakNotes(of, view);
  const free = roomWords(of);
  const source = of.sourceId === null ? undefined : view.sources[of.sourceId];
  return (
    <Panel
      title={heading}
      actions={of.sourceId !== null && <Badge>{`Filled by ${source?.name ?? "an ad source"}`}</Badge>}
      padded={false}
      className="min-w-0"
      aria-label={`The break of ${heading}`}
    >
      <div className="flex flex-col gap-1 border-b border-line px-4 py-3">
        <span>{standingWords(of, station.timezone)}</span>
        <span className="text-text-secondary">
          {filledWords(of)}
          {free !== null && <> · {free}</>}
        </span>
        {of.lengthMs > 0 && (
          <span className="text-label font-normal text-text-muted">
            On air for {lengthWords(of.lengthMs)}
            {opens !== null || closes !== null ? ", with the tunes around its spots" : ""}
          </span>
        )}
      </div>
      {notes.length > 0 && (
        <div className="border-b border-line p-4">
          <Alert tone="warning" quiet title={`${counted(notes.length, "thing", "things")} to look at in this break`}>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-4" aria-label="To look at in this break">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {lines.length === 0 ? (
        <p className="m-0 px-4 py-6 text-text-muted">
          {of.waiting
            ? "Its spots come with the file of the day."
            : "No spot stands in this break, so it does not play: the music goes on."}
        </p>
      ) : (
        <div className="relative overflow-x-auto">
          <Table aria-label={`The spots of ${heading}`}>
            <thead>
              <tr>
                <HeadCell>What plays</HeadCell>
                <HeadCell align="right">Length</HeadCell>
              </tr>
            </thead>
            <tbody>
              {opens !== null && <Tune said="Opens the break" tune={opens} />}
              {lines.map((line) => (
                <SpotRow key={line.id} line={line} seesClients={seesClients} />
              ))}
              {closes !== null && <Tune said="Closes the break" tune={closes} />}
            </tbody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

/** The tune a break type opens or closes its breaks with. */
function Tune({ said, tune }: { said: string; tune: { title: string; lengthMs: number } }) {
  return (
    <Row>
      <Cell>
        <span className="flex items-center gap-2 py-1">
          <ContentMark type="jingles" />
          <span className="flex min-w-0 flex-col">
            <span className="wrap-anywhere">{tune.title}</span>
            <span className="text-label font-normal text-text-muted">{said}</span>
          </span>
        </span>
      </Cell>
      <Cell align="right">
        <Mono>{lengthWords(tune.lengthMs)}</Mono>
      </Cell>
    </Row>
  );
}

/** A spot of the break: whose it is for who may know, its own title and code, and what stands out. */
function SpotRow({ line, seesClients }: { line: SpotLine; seesClients: boolean }) {
  const below = [
    ...(line.client === null ? [] : [line.title]),
    ...(line.code === null ? [] : [line.code]),
    ...(line.campaign === null ? [] : [line.campaign]),
  ];
  return (
    <Row>
      <Cell>
        <span className="flex items-center gap-2 py-1">
          <ContentMark type="ads" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="wrap-anywhere">
              <span>{line.client ?? line.title}</span>
              {line.sector !== null && <span className="font-normal text-text-muted"> · {line.sector}</span>}
              {seesClients && line.client === null && (
                <span className="font-normal text-text-muted"> · the station's own</span>
              )}
            </span>
            {below.length > 0 && (
              <span className="text-label font-normal wrap-anywhere text-text-muted">{below.join(" · ")}</span>
            )}
            {line.checks.length > 0 && (
              <span className="flex flex-wrap gap-1 pt-0.5">
                {line.checks.map((check) => (
                  <Badge key={check.word} tone={check.tone}>
                    {check.word}
                  </Badge>
                ))}
              </span>
            )}
          </span>
        </span>
      </Cell>
      <Cell align="right" className="align-top">
        <Mono className="inline-block py-1">{line.lengthMs === null ? "?" : lengthWords(line.lengthMs)}</Mono>
      </Cell>
    </Row>
  );
}
