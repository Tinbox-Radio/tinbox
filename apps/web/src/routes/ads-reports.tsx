import { useQuery } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  EmptyState,
  HeadCell,
  Icon,
  Mono,
  Panel,
  Progress,
  Row,
  SegmentedControl,
  SelectField,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import type { ReactElement, ReactNode } from "react";
import { z } from "zod";
import { proofFileAddress, type Fill, type Proof, type ProofAsked } from "../api/ad-reports.ts";
import type { Advertiser } from "../api/ads.ts";
import { useApi } from "../app/context.tsx";
import { adsBookQuery, fillWeekQuery, proofQuery } from "../app/queries.ts";
import { weekAsked, weekHeading, weekInAddress, weekNearWords } from "../lib/campaign-words.ts";
import {
  airedWords,
  fillDayRows,
  fillHours,
  fillTotals,
  fillTypeRows,
  logWords,
  monthAsked,
  monthDays,
  monthFrom,
  monthHeading,
  monthInAddress,
  monthNearWords,
  nothingWords,
  proofRows,
  usedWords,
  type FillCell,
  type FillHours,
  type FillRow,
  type ProofRow,
} from "../lib/report-words.ts";
import { dayFrom, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { AdsStep } from "./ads-campaigns.tsx";
import { ADS, ADVERTISER, AdsPages, CAMPAIGN, LOOK_EVERY_MS, PROOF, REPORTS, SEE_CLIENTS, adsRoute } from "./ads.tsx";
import { dayInAddress } from "./day-bar.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What the ads of a station add up to.
 *
 *   .../ads/reports?week=                    how full the breaks of a week are: by break type,
 *                                            by hour of the day and by day. It names no client,
 *                                            so it is for anyone who sees the station.
 *   .../ads/reports/proof?month=&advertiser= proof of play for a month: what was planned set
 *                                            against what the box said went on air, per client,
 *                                            campaign and spot, and the same as a file for a
 *                                            spreadsheet. Only for who may see the clients.
 *
 * The API counts; these pages show its counts and say what they mean (`src/lib/report-words.ts`).
 */

/** The address names the week by a day of it: `?week=2026-12-21`. Without it, this week. */
const FillSearch = z.object({ week: z.string().optional().catch(undefined) });

export const adsReportsRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "reports",
  validateSearch: (search) => FillSearch.parse(search),
  component: FillScreen,
});

/** The address names the month, `?month=2026-11`, and whose spots show. Without them: this month, everybody's. */
const ProofSearch = z.object({
  month: z.string().optional().catch(undefined),
  advertiser: z.string().optional().catch(undefined),
});

export const adsProofRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "reports/proof",
  validateSearch: (search) => ProofSearch.parse(search),
  component: ProofScreen,
});

type Report = "fill" | "proof";

/** Which of the two reports shows. Only who may see the clients has two to choose from. */
function Reports({ shown }: { shown: Report }) {
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  return (
    <div className="max-w-full overflow-x-auto">
      <SegmentedControl
        aria-label="Which report shows"
        value={shown}
        onValueChange={(asked) => void navigate({ to: asked === "fill" ? REPORTS : PROOF, params })}
        options={[
          { value: "fill", label: <span className="whitespace-nowrap">Break fill</span> },
          { value: "proof", label: <span className="whitespace-nowrap">Proof of play</span> },
        ]}
      />
    </div>
  );
}

/**
 * Which period a report shows, and the way to the periods around it. Each of `before`, `after`
 * and `home` is a link around what it shows: its arrow, or its words.
 */
function PeriodBar({
  heading,
  near,
  before,
  after,
  home,
  unit,
}: {
  heading: string;
  near: string | null;
  before: ReactElement;
  after: ReactElement;
  /** The way back to the period of today; null on it. */
  home: ReactElement | null;
  unit: "week" | "month";
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Button asChild iconOnly aria-label={`The ${unit} before`}>
          {before}
        </Button>
        <Button asChild iconOnly aria-label={`The ${unit} after`}>
          {after}
        </Button>
        <h2 className="m-0 ml-2 text-title">{heading}</h2>
        {near !== null && <Badge>{near}</Badge>}
      </div>
      {home !== null && <Button asChild>{home}</Button>}
    </div>
  );
}

const LEFT = <Icon name="chevronLeft" />;
const RIGHT = <Icon name="chevronRight" />;

// ---------- How full the breaks are ----------

function FillScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const search = adsReportsRoute.useSearch();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const monday = weekAsked(search.week, today);
  const asked = useQuery({
    ...fillWeekQuery(api, home.org.id, station?.id ?? "", monday),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;

  const on = (other: string) => ({ week: weekInAddress(other, today) });
  const near = weekNearWords(monday, today);
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, "Reports"]}>
      <AdsPages station={station} />
      {home.permissions.includes(SEE_CLIENTS) && <Reports shown="fill" />}
      <PeriodBar
        unit="week"
        heading={weekHeading(monday, today)}
        near={near}
        before={
          <Link to={REPORTS} params={params} search={on(dayFrom(monday, -7))}>
            {LEFT}
          </Link>
        }
        after={
          <Link to={REPORTS} params={params} search={on(dayFrom(monday, 7))}>
            {RIGHT}
          </Link>
        }
        home={
          near === "This week" ? null : (
            <Link to={REPORTS} params={params} search={{}}>
              This week
            </Link>
          )
        }
      />
      {asked.data === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the week…</p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert tone="warning" title="The week could not be read just now">
              What shows here may have changed since. {errorWords(asked.error)}
            </Alert>
          )}
          <FillOf report={asked.data} today={today} />
        </>
      )}
    </StationScreen>
  );
}

const NO_LIMIT = <span className="text-text-muted">No limit</span>;
const NONE = <span className="text-text-muted">–</span>;

/** How full a group of breaks is: a bar and its percentage, "Full" where nothing more fits. */
function Filled({ row }: { row: Pick<FillRow, "share" | "filled" | "full"> }) {
  if (row.share === null || row.filled === null) return NO_LIMIT;
  return (
    <span className="flex items-center justify-end gap-2">
      {row.full && <Badge tone="warning">Full</Badge>}
      <Progress value={row.share} className="w-16 max-sm:hidden" />
      <Mono className="w-10 text-right">{row.filled}</Mono>
    </span>
  );
}

/** A week's breaks: its figures, then by break type, by hour of the day and by day. */
function FillOf({ report, today }: { report: Fill; today: string }) {
  const params = stationRoute.useParams();
  const totals = fillTotals(report);
  if (totals.breaks === 0) {
    return (
      <Panel>
        <EmptyState title="No breaks in this week">
          A break is counted once a clock that plays in the week has one. Where the breaks lie shows under Break setup.
        </EmptyState>
      </Panel>
    );
  }
  const types = fillTypeRows(report);
  const days = fillDayRows(report, today);
  const hours = fillHours(report);
  return (
    <>
      <Panel padded={false} aria-label="The week's breaks in figures">
        <Stats>
          <Stat label="Breaks" value={totals.breaks} note={usedWords(totals)} />
          <Stat label="Spots" value={totals.spots} note={`${totals.spotTime} of spots`} />
          <Stat
            label="Free places"
            value={totals.free ?? "No limit"}
            note={totals.freeTime === null ? "no limit to the time" : `${totals.freeTime} free`}
          />
          <Stat
            label="Filled"
            value={totals.filled ?? "–"}
            note={totals.filled === null ? "a break type sets no limit" : "of what the breaks may hold"}
          />
        </Stats>
      </Panel>
      <Panel
        title="By break type"
        actions={<Mono className="text-text-muted">{types.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label="By break type"
      >
        <div className="relative overflow-x-auto">
          <Table aria-label="The week's breaks by break type">
            <thead>
              <tr>
                <HeadCell>Break type</HeadCell>
                <HeadCell align="right" className="max-sm:hidden">
                  Breaks
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-md:hidden">
                  With a spot
                </HeadCell>
                <HeadCell align="right">Spots</HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
                  Time of spots
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap">
                  Free places
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
                  Free time
                </HeadCell>
                <HeadCell align="right">Filled</HeadCell>
              </tr>
            </thead>
            <tbody>
              {types.map((row) => (
                <Row key={row.key}>
                  <Cell className="font-medium wrap-anywhere">{row.name}</Cell>
                  <FillFigures row={row} />
                </Row>
              ))}
            </tbody>
          </Table>
        </div>
        <p className="m-0 border-t border-line p-4 text-text-secondary">
          Filled sets the spots against the places the breaks may hold, and for a break type that limits only its time,
          the spots&rsquo; time against that. Only the break types with a break in the week are listed.
        </p>
      </Panel>
      <Hours hours={hours} />
      <Panel
        title="By day"
        actions={<Mono className="text-text-muted">{days.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label="By day"
      >
        <div className="relative overflow-x-auto">
          <Table aria-label="The week's breaks by day">
            <thead>
              <tr>
                <HeadCell>Day</HeadCell>
                <HeadCell align="right" className="max-sm:hidden">
                  Breaks
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-md:hidden">
                  With a spot
                </HeadCell>
                <HeadCell align="right">Spots</HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
                  Time of spots
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap">
                  Free places
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
                  Free time
                </HeadCell>
                <HeadCell align="right">Filled</HeadCell>
              </tr>
            </thead>
            <tbody>
              {days.map((row) => (
                <Row key={row.key} state={row.today ? "selected" : undefined}>
                  <Cell>
                    <span className="flex flex-wrap items-center gap-2 whitespace-nowrap">
                      <Link to={ADS} params={params} search={{ day: dayInAddress(row.day, today) }}>
                        {row.name}
                      </Link>
                      {row.today && <Badge>Today</Badge>}
                    </span>
                  </Cell>
                  <FillFigures row={row} />
                </Row>
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
    </>
  );
}

/** The figures of a group of breaks, after its name: the cells both tables share. */
function FillFigures({ row }: { row: FillRow }) {
  return (
    <>
      <Cell align="right" className="max-sm:hidden">
        <Mono>{row.breaks}</Mono>
      </Cell>
      <Cell align="right" className="max-md:hidden">
        <Mono>{row.used}</Mono>
      </Cell>
      <Cell align="right">
        <Mono>{row.spots}</Mono>
      </Cell>
      <Cell align="right" className="max-lg:hidden">
        <Mono>{row.spotTime}</Mono>
      </Cell>
      <Cell align="right">{row.free === null ? NO_LIMIT : <Mono>{row.free}</Mono>}</Cell>
      <Cell align="right" className="max-lg:hidden">
        {row.freeTime === null ? NO_LIMIT : <Mono>{row.freeTime}</Mono>}
      </Cell>
      <Cell align="right">
        <Filled row={row} />
      </Cell>
    </>
  );
}

/** The week by hour of the day and break type: where there is room, and where there is none. */
function Hours({ hours }: { hours: FillHours }) {
  return (
    <Panel
      title="By hour of the day"
      actions={<span className="text-label text-text-muted">the week&rsquo;s days together</span>}
      padded={false}
      className="min-w-0"
      aria-label="By hour of the day"
    >
      <div className="relative overflow-x-auto">
        <Table aria-label="The week's breaks by hour of the day">
          <thead>
            <tr>
              <HeadCell>Hour</HeadCell>
              {hours.types.map((type) => (
                <HeadCell key={type.id} className="min-w-32">
                  {type.name}
                </HeadCell>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours.rows.map((row) => (
              <Row key={row.hour}>
                <Cell>
                  <Mono>{row.label}</Mono>
                </Cell>
                {row.cells.map((cell, index) => (
                  <Cell key={hours.types[index]?.id ?? index}>{cell === null ? NONE : <HourCell cell={cell} />}</Cell>
                ))}
              </Row>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="m-0 border-t border-line p-4 text-text-secondary">
        Each cell holds the spots of that hour over the days of the week, and how many its breaks may hold together. A
        dash is an hour without a break of that type.
      </p>
    </Panel>
  );
}

function HourCell({ cell }: { cell: FillCell }) {
  return (
    <span className="flex flex-col gap-0.5 py-1">
      <span className="flex flex-wrap items-center gap-2 whitespace-nowrap">
        <span>
          <Mono>{cell.spots}</Mono>
          {cell.room !== null && <span className="text-text-muted"> of {cell.room}</span>}
        </span>
        {cell.full && <Badge tone="warning">Full</Badge>}
      </span>
      {cell.share !== null && <Progress value={cell.share} className="max-w-24" />}
    </span>
  );
}

// ---------- Proof of play ----------

function ProofScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const search = adsProofRoute.useSearch();
  const navigate = useNavigate();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const sees = home.permissions.includes(SEE_CLIENTS);
  const month = monthAsked(search.month, today);
  const { from, to } = monthDays(month);
  const stationId = station?.id ?? "";
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: station !== null && sees });
  // Whose spots show is only somebody the book knows: anything else in the address is everybody.
  const client =
    search.advertiser === undefined ? undefined : book.data?.advertisers.find((one) => one.id === search.advertiser);
  const waits = search.advertiser !== undefined && book.isPending;
  const asked: ProofAsked = { from, to, advertiserId: client?.id };
  const report = useQuery({
    // A month that has not ended still moves, as the box says what it played.
    ...proofQuery(api, home.org.id, stationId, asked, to >= today),
    enabled: station !== null && sees && !waits,
  });
  if (station === null) return <NotFound />;

  const on = (other: string) => ({ month: monthInAddress(other, today), advertiser: client?.id });
  const near = monthNearWords(month, today);
  const heading = monthHeading(month);
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, "Reports"]}>
      <AdsPages station={station} />
      {!sees ? (
        <Panel>
          <EmptyState
            title="Proof of play is not yours to see"
            action={
              <Button asChild>
                <Link to={REPORTS} params={params}>
                  Open the break fill
                </Link>
              </Button>
            }
          >
            It says whose spots went on air, so it shows to who plans or sells the station&rsquo;s ads. How full the
            breaks are is open to everybody at the station.
          </EmptyState>
        </Panel>
      ) : (
        <>
          <Reports shown="proof" />
          <PeriodBar
            unit="month"
            heading={heading}
            near={near}
            before={
              <Link to={PROOF} params={params} search={on(monthFrom(month, -1))}>
                {LEFT}
              </Link>
            }
            after={
              <Link to={PROOF} params={params} search={on(monthFrom(month, 1))}>
                {RIGHT}
              </Link>
            }
            home={
              near === "This month" ? null : (
                <Link to={PROOF} params={params} search={{ advertiser: client?.id }}>
                  This month
                </Link>
              )
            }
          />
          <div className="flex flex-wrap items-end justify-between gap-3">
            <SelectField
              label="Advertiser"
              className="w-72 max-w-full"
              value={client?.id ?? ""}
              disabled={book.data === undefined}
              onChange={(event) =>
                void navigate({
                  to: PROOF,
                  params,
                  search: {
                    month: monthInAddress(month, today),
                    advertiser: event.target.value === "" ? undefined : event.target.value,
                  },
                  replace: true,
                })
              }
            >
              <option value="">All advertisers</option>
              {clientsByName(book.data?.advertisers ?? []).map((one) => (
                <option key={one.id} value={one.id}>
                  {one.archived ? `${one.name} (put away)` : one.name}
                </option>
              ))}
            </SelectField>
            {report.data !== undefined && report.data.advertisers.length > 0 && (
              <Button asChild>
                {/* The browser fetches the file itself, with the session it has. */}
                <a href={proofFileAddress(home.org.id, station.id, asked)} download>
                  Download as CSV
                </a>
              </Button>
            )}
          </div>
          {book.isError && (
            <Alert tone="warning" title="The advertisers could not be read just now">
              {book.data === undefined ? "The report shows everybody's spots." : "The list may have changed since."}{" "}
              {errorWords(book.error)}
            </Alert>
          )}
          {report.data === undefined ? (
            report.isError ? (
              <Alert tone="error" title={errorWords(report.error)} />
            ) : (
              <p className="m-0 text-text-muted">Reading the month…</p>
            )
          ) : (
            <>
              {report.isError && (
                <Alert tone="warning" title="The month could not be read just now">
                  What shows here may have changed since. {errorWords(report.error)}
                </Alert>
              )}
              <ProofOf
                report={report.data}
                heading={heading}
                only={client?.name ?? null}
                timeZone={station.timezone}
                now={now}
              />
            </>
          )}
        </>
      )}
    </StationScreen>
  );
}

const clientsByName = (clients: readonly Advertiser[]): Advertiser[] =>
  clients.toSorted((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

/** A month's proof of play: its figures, how far the play log reaches, and every client's spots. */
function ProofOf({
  report,
  heading,
  only,
  timeZone,
  now,
}: {
  report: Proof;
  heading: string;
  /** The one client whose spots show; null for everybody's. */
  only: string | null;
  timeZone: string;
  now: Date;
}) {
  const rows = proofRows(report);
  if (rows.length === 0) {
    return (
      <Panel>
        <EmptyState title={nothingWords(heading, only !== null)}>
          A spot shows here once it is planned into a break of the month, or the station&rsquo;s box says it went on
          air.
        </EmptyState>
      </Panel>
    );
  }
  const { totals } = report;
  // The station's own spots are nobody's: they are in the figures, and no advertiser is counted for them.
  const clients = report.advertisers.filter((one) => one.advertiserId !== null).length;
  return (
    <>
      <Panel padded={false} aria-label="Proof of play in figures">
        <Stats>
          <Stat
            label="Planned"
            value={totals.planned}
            note={only ?? `for ${counted(clients, "advertiser", "advertisers")}`}
          />
          <Stat label="Aired" value={totals.aired} note={airedWords(totals)} />
          <Stat
            label="Missed"
            value={totals.missed}
            note={totals.missed === 0 ? "nothing planned stayed off air" : "planned, and not on air"}
          />
          <Stat label="Not planned" value={totals.unplanned} note="on air without a plan" />
          <Stat label="Still to come" value={totals.pending} note="the box has not said yet" />
        </Stats>
      </Panel>
      <p className="m-0 text-text-secondary">{logWords(report, timeZone, now)}</p>
      <Panel
        title={only === null ? "By advertiser, campaign and spot" : "By campaign and spot"}
        padded={false}
        className="min-w-0"
        aria-label="Proof of play"
      >
        <div className="relative overflow-x-auto">
          <Table aria-label={`Proof of play for ${heading}`}>
            <thead>
              <tr>
                <HeadCell>Advertiser, campaign and spot</HeadCell>
                <HeadCell align="right">Planned</HeadCell>
                <HeadCell align="right">Aired</HeadCell>
                <HeadCell align="right">Missed</HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-md:hidden">
                  Not planned
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-md:hidden">
                  Still to come
                </HeadCell>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <ProofLine key={row.key} row={row} />
              ))}
            </tbody>
          </Table>
        </div>
        <p className="m-0 border-t border-line p-4 text-text-secondary">
          A planned spot has aired when the box says the same spot went on air in its hour, or up to ten minutes outside
          it. It is missed when the box has said what played past that hour and the spot was not among it. Not planned
          is a spot on air without a plan: put on by hand, or from before Tinbox planned the station.
        </p>
      </Panel>
    </>
  );
}

/** How deep a row of the table stands under its client. */
const INDENT: Readonly<Record<ProofRow["level"], string>> = {
  advertiser: "font-medium",
  campaign: "pl-6",
  spot: "pl-12 text-text-secondary",
};

function ProofLine({ row }: { row: ProofRow }) {
  const params = stationRoute.useParams();
  const { counts } = row;
  return (
    <Row>
      <Cell>
        <span className={`flex flex-wrap items-baseline gap-x-2 wrap-anywhere ${INDENT[row.level]}`}>
          <ProofName row={row} params={params} />
          {row.code !== null && <Mono className="text-label text-text-muted">{row.code}</Mono>}
        </span>
      </Cell>
      <Cell align="right">
        <Mono>{counts.planned}</Mono>
      </Cell>
      <Cell align="right">
        <Mono>{counts.aired}</Mono>
      </Cell>
      <Cell align="right">
        {counts.missed === 0 ? (
          <Mono className="text-text-muted">0</Mono>
        ) : (
          <Badge tone="warning">{counts.missed}</Badge>
        )}
      </Cell>
      <Cell align="right" className="max-md:hidden">
        <Mono className={counts.unplanned === 0 ? "text-text-muted" : undefined}>{counts.unplanned}</Mono>
      </Cell>
      <Cell align="right" className="max-md:hidden">
        <Mono className={counts.pending === 0 ? "text-text-muted" : undefined}>{counts.pending}</Mono>
      </Cell>
    </Row>
  );
}

/** A row's name: a client and a campaign lead to their own page, a spot is only named. */
function ProofName({ row, params }: { row: ProofRow; params: { org: string; station: string } }): ReactNode {
  if (row.level === "advertiser" && row.advertiserId !== null) {
    return (
      <Link to={ADVERTISER} params={{ ...params, advertiserId: row.advertiserId }}>
        {row.name}
      </Link>
    );
  }
  if (row.level === "campaign" && row.campaignId !== null) {
    return (
      <Link to={CAMPAIGN} params={{ ...params, campaignId: row.campaignId }}>
        {row.name}
      </Link>
    );
  }
  return <span>{row.name}</span>;
}
