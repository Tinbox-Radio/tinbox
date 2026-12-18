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
import { useLang } from "../app/language.tsx";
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
import { LOCALES, say, type Lang, type Said } from "../lib/language.ts";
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

const BREAK_FILL: Said = { en: "Break fill", nl: "Bezetting" };
const PROOF_OF_PLAY: Said = { en: "Proof of play", nl: "Uitzendbewijs" };
const WHAT_SHOWS_CHANGED: Said = {
  en: "What shows here may have changed since.",
  nl: "Wat hier staat, kan intussen veranderd zijn.",
};
const REPORTS_WORD: Said = { en: "Reports", nl: "Rapporten" };
const BREAKS_WORD: Said = { en: "Ad breaks", nl: "Reclameblokken" };
const WITH_A_SPOT: Said = { en: "With a spot", nl: "Met een spot" };
const SPOTS_WORD: Said = { en: "Spots", nl: "Spots" };
const SPOT_TIME: Said = { en: "Time of spots", nl: "Tijd van spots" };
const FREE_PLACES: Said = { en: "Free places", nl: "Vrije plaatsen" };
const FREE_TIME: Said = { en: "Free time", nl: "Vrije tijd" };
const FILLED: Said = { en: "Filled", nl: "Gevuld" };
const FULL: Said = { en: "Full", nl: "Vol" };
const PLANNED: Said = { en: "Planned", nl: "Gepland" };
const AIRED: Said = { en: "Aired", nl: "Uitgezonden" };
const MISSED: Said = { en: "Missed", nl: "Gemist" };
const NOT_PLANNED: Said = { en: "Not planned", nl: "Niet gepland" };
const STILL_TO_COME: Said = { en: "Still to come", nl: "Nog te komen" };

/** Which of the two reports shows. Only who may see the clients has two to choose from. */
function Reports({ shown }: { shown: Report }) {
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const lang = useLang();
  return (
    <div className="max-w-full overflow-x-auto">
      <SegmentedControl
        aria-label={say(lang, { en: "Which report shows", nl: "Welk rapport je ziet" })}
        value={shown}
        onValueChange={(asked) => void navigate({ to: asked === "fill" ? REPORTS : PROOF, params })}
        options={[
          { value: "fill", label: <span className="whitespace-nowrap">{say(lang, BREAK_FILL)}</span> },
          { value: "proof", label: <span className="whitespace-nowrap">{say(lang, PROOF_OF_PLAY)}</span> },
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
  const lang = useLang();
  const earlier =
    unit === "week"
      ? { en: "The week before", nl: "De week ervoor" }
      : { en: "The month before", nl: "De maand ervoor" };
  const later =
    unit === "week" ? { en: "The week after", nl: "De week erna" } : { en: "The month after", nl: "De maand erna" };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Button asChild iconOnly aria-label={say(lang, earlier)}>
          {before}
        </Button>
        <Button asChild iconOnly aria-label={say(lang, later)}>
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
  const lang = useLang();
  const today = todayAt(now, station?.timezone ?? "UTC");
  const monday = weekAsked(search.week, today);
  const asked = useQuery({
    ...fillWeekQuery(api, home.org.id, station?.id ?? "", monday),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;

  const on = (other: string) => ({ week: weekInAddress(other, today) });
  const near = weekNearWords(monday, today, lang);
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, say(lang, REPORTS_WORD)]}>
      <AdsPages station={station} />
      {home.permissions.includes(SEE_CLIENTS) && <Reports shown="fill" />}
      <PeriodBar
        unit="week"
        heading={weekHeading(monday, today, lang)}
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
          weekInAddress(monday, today) === undefined ? null : (
            <Link to={REPORTS} params={params} search={{}}>
              {say(lang, { en: "This week", nl: "Deze week" })}
            </Link>
          )
        }
      />
      {asked.data === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">{say(lang, { en: "Reading the week…", nl: "De week wordt gelezen…" })}</p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The week could not be read just now",
                nl: "De week kon net niet gelezen worden",
              })}
            >
              {say(lang, WHAT_SHOWS_CHANGED)} {errorWords(asked.error, lang)}
            </Alert>
          )}
          <FillOf report={asked.data} today={today} lang={lang} />
        </>
      )}
    </StationScreen>
  );
}

const noLimit = (lang: Lang) => (
  <span className="text-text-muted">{say(lang, { en: "No limit", nl: "Geen grens" })}</span>
);
const NONE = <span className="text-text-muted">–</span>;

/** How full a group of breaks is: a bar and its percentage, "Full" where nothing more fits. */
function Filled({ row, lang }: { row: Pick<FillRow, "share" | "filled" | "full">; lang: Lang }) {
  if (row.share === null || row.filled === null) return noLimit(lang);
  return (
    <span className="flex items-center justify-end gap-2">
      {row.full && <Badge tone="warning">{say(lang, FULL)}</Badge>}
      <Progress value={row.share} className="w-16 max-sm:hidden" />
      <Mono className="w-10 text-right">{row.filled}</Mono>
    </span>
  );
}

/** A week's breaks: its figures, then by break type, by hour of the day and by day. */
function FillOf({ report, today, lang }: { report: Fill; today: string; lang: Lang }) {
  const params = stationRoute.useParams();
  const totals = fillTotals(report, lang);
  if (totals.breaks === 0) {
    return (
      <Panel>
        <EmptyState title={say(lang, { en: "No ad breaks in this week", nl: "Geen reclameblokken in deze week" })}>
          {say(lang, {
            en: "An ad break is counted once a clock that plays in the week has one. Where the ad breaks lie shows under Break setup.",
            nl: "Een reclameblok telt zodra een klok die in de week speelt er een heeft. Waar de reclameblokken liggen, zie je onder Blokinstellingen.",
          })}
        </EmptyState>
      </Panel>
    );
  }
  const types = fillTypeRows(report);
  const days = fillDayRows(report, today, lang);
  const hours = fillHours(report);
  return (
    <>
      <Panel
        padded={false}
        aria-label={say(lang, {
          en: "The week's ad breaks in figures",
          nl: "De reclameblokken van de week in cijfers",
        })}
      >
        <Stats>
          <Stat label={say(lang, BREAKS_WORD)} value={totals.breaks} note={usedWords(totals, lang)} />
          <Stat
            label={say(lang, SPOTS_WORD)}
            value={totals.spots}
            note={say(lang, { en: `${totals.spotTime} of spots`, nl: `${totals.spotTime} aan spots` })}
          />
          <Stat
            label={say(lang, FREE_PLACES)}
            value={totals.free ?? say(lang, { en: "No limit", nl: "Geen grens" })}
            note={
              totals.freeTime === null
                ? say(lang, { en: "no limit to the time", nl: "geen grens aan de tijd" })
                : say(lang, { en: `${totals.freeTime} free`, nl: `${totals.freeTime} vrij` })
            }
          />
          <Stat
            label={say(lang, FILLED)}
            value={totals.filled ?? "–"}
            note={
              totals.filled === null
                ? say(lang, { en: "a break type sets no limit", nl: "een bloktype zet geen grens" })
                : say(lang, { en: "of what the ad breaks may hold", nl: "van wat de reclameblokken mogen bevatten" })
            }
          />
        </Stats>
      </Panel>
      <Panel
        title={say(lang, { en: "By break type", nl: "Per bloktype" })}
        actions={<Mono className="text-text-muted">{types.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, { en: "By break type", nl: "Per bloktype" })}
      >
        <div className="relative overflow-x-auto">
          <Table
            aria-label={say(lang, {
              en: "The week's ad breaks by break type",
              nl: "De reclameblokken van de week per bloktype",
            })}
          >
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "Break type", nl: "Bloktype" })}</HeadCell>
                <FillHeads lang={lang} />
              </tr>
            </thead>
            <tbody>
              {types.map((row) => (
                <Row key={row.key}>
                  <Cell className="font-medium wrap-anywhere">{row.name}</Cell>
                  <FillFigures row={row} lang={lang} />
                </Row>
              ))}
            </tbody>
          </Table>
        </div>
        <p className="m-0 border-t border-line p-4 text-text-secondary">
          {say(lang, {
            en: "Filled sets the spots against the places the ad breaks may hold, and for a break type that limits only its time, the spots’ time against that. Only the break types with an ad break in the week are listed.",
            nl: "Gevuld zet de spots af tegen de plaatsen die de reclameblokken mogen bevatten, en voor een bloktype dat alleen zijn tijd begrenst, de tijd van de spots tegen die tijd. Alleen de bloktypes met een reclameblok in de week staan hier.",
          })}
        </p>
      </Panel>
      <Hours hours={hours} lang={lang} />
      <Panel
        title={say(lang, { en: "By day", nl: "Per dag" })}
        actions={<Mono className="text-text-muted">{days.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, { en: "By day", nl: "Per dag" })}
      >
        <div className="relative overflow-x-auto">
          <Table
            aria-label={say(lang, { en: "The week's ad breaks by day", nl: "De reclameblokken van de week per dag" })}
          >
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "Day", nl: "Dag" })}</HeadCell>
                <FillHeads lang={lang} />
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
                      {row.today && <Badge>{say(lang, { en: "Today", nl: "Vandaag" })}</Badge>}
                    </span>
                  </Cell>
                  <FillFigures row={row} lang={lang} />
                </Row>
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
    </>
  );
}

/** The headings of the figures, after the name: both tables share them. */
function FillHeads({ lang }: { lang: Lang }) {
  return (
    <>
      <HeadCell align="right" className="max-sm:hidden">
        {say(lang, BREAKS_WORD)}
      </HeadCell>
      <HeadCell align="right" className="whitespace-nowrap max-md:hidden">
        {say(lang, WITH_A_SPOT)}
      </HeadCell>
      <HeadCell align="right">{say(lang, SPOTS_WORD)}</HeadCell>
      <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
        {say(lang, SPOT_TIME)}
      </HeadCell>
      <HeadCell align="right" className="whitespace-nowrap">
        {say(lang, FREE_PLACES)}
      </HeadCell>
      <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
        {say(lang, FREE_TIME)}
      </HeadCell>
      <HeadCell align="right">{say(lang, FILLED)}</HeadCell>
    </>
  );
}

/** The figures of a group of breaks, after its name: the cells both tables share. */
function FillFigures({ row, lang }: { row: FillRow; lang: Lang }) {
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
      <Cell align="right">{row.free === null ? noLimit(lang) : <Mono>{row.free}</Mono>}</Cell>
      <Cell align="right" className="max-lg:hidden">
        {row.freeTime === null ? noLimit(lang) : <Mono>{row.freeTime}</Mono>}
      </Cell>
      <Cell align="right">
        <Filled row={row} lang={lang} />
      </Cell>
    </>
  );
}

/** The week by hour of the day and break type: where there is room, and where there is none. */
function Hours({ hours, lang }: { hours: FillHours; lang: Lang }) {
  const title = say(lang, { en: "By hour of the day", nl: "Per uur van de dag" });
  return (
    <Panel
      title={title}
      actions={
        <span className="text-label text-text-muted">
          {say(lang, { en: "the week’s days together", nl: "de dagen van de week samen" })}
        </span>
      }
      padded={false}
      className="min-w-0"
      aria-label={title}
    >
      <div className="relative overflow-x-auto">
        <Table
          aria-label={say(lang, {
            en: "The week's ad breaks by hour of the day",
            nl: "De reclameblokken van de week per uur van de dag",
          })}
        >
          <thead>
            <tr>
              <HeadCell>{say(lang, { en: "Hour", nl: "Uur" })}</HeadCell>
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
                  <Cell key={hours.types[index]?.id ?? index}>
                    {cell === null ? NONE : <HourCell cell={cell} lang={lang} />}
                  </Cell>
                ))}
              </Row>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="m-0 border-t border-line p-4 text-text-secondary">
        {say(lang, {
          en: "Each cell holds the spots of that hour over the days of the week, and how many its ad breaks may hold together. A dash is an hour without an ad break of that type.",
          nl: "Elke cel bevat de spots van dat uur over de dagen van de week, en hoeveel de reclameblokken samen mogen bevatten. Een streepje is een uur zonder reclameblok van dat type.",
        })}
      </p>
    </Panel>
  );
}

function HourCell({ cell, lang }: { cell: FillCell; lang: Lang }) {
  return (
    <span className="flex flex-col gap-0.5 py-1">
      <span className="flex flex-wrap items-center gap-2 whitespace-nowrap">
        <span>
          <Mono>{cell.spots}</Mono>
          {cell.room !== null && (
            <span className="text-text-muted"> {say(lang, { en: `of ${cell.room}`, nl: `van ${cell.room}` })}</span>
          )}
        </span>
        {cell.full && <Badge tone="warning">{say(lang, FULL)}</Badge>}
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
  const lang = useLang();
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
  const near = monthNearWords(month, today, lang);
  const heading = monthHeading(month, lang);
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, say(lang, REPORTS_WORD)]}>
      <AdsPages station={station} />
      {!sees ? (
        <Panel>
          <EmptyState
            title={say(lang, {
              en: "Proof of play is not yours to see",
              nl: "Het uitzendbewijs is niet voor jou",
            })}
            action={
              <Button asChild>
                <Link to={REPORTS} params={params}>
                  {say(lang, { en: "Open the break fill", nl: "Open de bezetting" })}
                </Link>
              </Button>
            }
          >
            {say(lang, {
              en: "It says whose spots went on air, so it shows to who plans or sells the station’s ads. How full the ad breaks are is open to everybody at the station.",
              nl: "Het zegt wiens spots op antenne gingen, dus het is voor wie de reclame van de zender plant of verkoopt. Hoe vol de reclameblokken zitten, ziet iedereen bij de zender.",
            })}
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
              monthInAddress(month, today) === undefined ? null : (
                <Link to={PROOF} params={params} search={{ advertiser: client?.id }}>
                  {say(lang, { en: "This month", nl: "Deze maand" })}
                </Link>
              )
            }
          />
          <div className="flex flex-wrap items-end justify-between gap-3">
            <SelectField
              label={say(lang, { en: "Advertiser", nl: "Adverteerder" })}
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
              <option value="">{say(lang, { en: "All advertisers", nl: "Alle adverteerders" })}</option>
              {clientsByName(book.data?.advertisers ?? [], lang).map((one) => (
                <option key={one.id} value={one.id}>
                  {one.archived
                    ? say(lang, { en: `${one.name} (archived)`, nl: `${one.name} (gearchiveerd)` })
                    : one.name}
                </option>
              ))}
            </SelectField>
            {report.data !== undefined && report.data.advertisers.length > 0 && (
              <Button asChild>
                {/* The browser fetches the file itself, with the session it has. */}
                <a href={proofFileAddress(home.org.id, station.id, asked)} download>
                  {say(lang, { en: "Download as CSV", nl: "Downloaden als CSV" })}
                </a>
              </Button>
            )}
          </div>
          {book.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The advertisers could not be read just now",
                nl: "De adverteerders konden net niet gelezen worden",
              })}
            >
              {book.data === undefined
                ? say(lang, {
                    en: "The report shows everybody's spots.",
                    nl: "Het rapport toont de spots van iedereen.",
                  })
                : say(lang, {
                    en: "The list may have changed since.",
                    nl: "De lijst kan intussen veranderd zijn.",
                  })}{" "}
              {errorWords(book.error, lang)}
            </Alert>
          )}
          {report.data === undefined ? (
            report.isError ? (
              <Alert tone="error" title={errorWords(report.error, lang)} />
            ) : (
              <p className="m-0 text-text-muted">
                {say(lang, { en: "Reading the month…", nl: "De maand wordt gelezen…" })}
              </p>
            )
          ) : (
            <>
              {report.isError && (
                <Alert
                  tone="warning"
                  title={say(lang, {
                    en: "The month could not be read just now",
                    nl: "De maand kon net niet gelezen worden",
                  })}
                >
                  {say(lang, WHAT_SHOWS_CHANGED)} {errorWords(report.error, lang)}
                </Alert>
              )}
              <ProofOf
                report={report.data}
                heading={heading}
                only={client?.name ?? null}
                timeZone={station.timezone}
                now={now}
                lang={lang}
              />
            </>
          )}
        </>
      )}
    </StationScreen>
  );
}

const clientsByName = (clients: readonly Advertiser[], lang: Lang): Advertiser[] =>
  clients.toSorted((a, b) => a.name.localeCompare(b.name, LOCALES[lang], { sensitivity: "base" }));

/** A month's proof of play: its figures, how far the play log reaches, and every client's spots. */
function ProofOf({
  report,
  heading,
  only,
  timeZone,
  now,
  lang,
}: {
  report: Proof;
  heading: string;
  /** The one client whose spots show; null for everybody's. */
  only: string | null;
  timeZone: string;
  now: Date;
  lang: Lang;
}) {
  const rows = proofRows(report, lang);
  if (rows.length === 0) {
    return (
      <Panel>
        <EmptyState title={nothingWords(heading, only !== null, lang)}>
          {say(lang, {
            en: "A spot shows here once it is planned into an ad break of the month, or the station’s box says it went on air.",
            nl: "Een spot staat hier zodra hij in een reclameblok van de maand gepland is, of de box van de zender zegt dat hij op antenne ging.",
          })}
        </EmptyState>
      </Panel>
    );
  }
  const { totals } = report;
  // The station's own spots are nobody's: they are in the figures, and no advertiser is counted for them.
  const clients = report.advertisers.filter((one) => one.advertiserId !== null).length;
  return (
    <>
      <Panel padded={false} aria-label={say(lang, { en: "Proof of play in figures", nl: "Uitzendbewijs in cijfers" })}>
        <Stats>
          <Stat
            label={say(lang, PLANNED)}
            value={totals.planned}
            note={
              only ??
              say(lang, {
                en: `for ${counted(clients, "advertiser", "advertisers")}`,
                nl: `voor ${counted(clients, "adverteerder", "adverteerders")}`,
              })
            }
          />
          <Stat label={say(lang, AIRED)} value={totals.aired} note={airedWords(totals, lang)} />
          <Stat
            label={say(lang, MISSED)}
            value={totals.missed}
            note={
              totals.missed === 0
                ? say(lang, { en: "nothing planned stayed off air", nl: "niets geplands bleef van antenne" })
                : say(lang, { en: "planned, and not on air", nl: "gepland, en niet op antenne" })
            }
          />
          <Stat
            label={say(lang, NOT_PLANNED)}
            value={totals.unplanned}
            note={say(lang, { en: "on air without a plan", nl: "op antenne zonder planning" })}
          />
          <Stat
            label={say(lang, STILL_TO_COME)}
            value={totals.pending}
            note={say(lang, { en: "the box has not said yet", nl: "de box heeft het nog niet gezegd" })}
          />
        </Stats>
      </Panel>
      <p className="m-0 text-text-secondary">{logWords(report, timeZone, now, lang)}</p>
      <Panel
        title={
          only === null
            ? say(lang, { en: "By advertiser, campaign and spot", nl: "Per adverteerder, campagne en spot" })
            : say(lang, { en: "By campaign and spot", nl: "Per campagne en spot" })
        }
        padded={false}
        className="min-w-0"
        aria-label={say(lang, PROOF_OF_PLAY)}
      >
        <div className="relative overflow-x-auto">
          <Table aria-label={say(lang, { en: `Proof of play for ${heading}`, nl: `Uitzendbewijs voor ${heading}` })}>
            <thead>
              <tr>
                <HeadCell>
                  {say(lang, { en: "Advertiser, campaign and spot", nl: "Adverteerder, campagne en spot" })}
                </HeadCell>
                <HeadCell align="right">{say(lang, PLANNED)}</HeadCell>
                <HeadCell align="right">{say(lang, AIRED)}</HeadCell>
                <HeadCell align="right">{say(lang, MISSED)}</HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-md:hidden">
                  {say(lang, NOT_PLANNED)}
                </HeadCell>
                <HeadCell align="right" className="whitespace-nowrap max-md:hidden">
                  {say(lang, STILL_TO_COME)}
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
          {say(lang, {
            en: "A planned spot has aired when the box says the same spot went on air in its hour, or up to ten minutes outside it. It is missed when the box has said what played past that hour and the spot was not among it. Not planned is a spot on air without a plan: put on by hand, or from before Tinbox planned the station.",
            nl: "Een geplande spot is uitgezonden als de box zegt dat dezelfde spot in zijn uur op antenne ging, of tot tien minuten erbuiten. Hij is gemist als de box gezegd heeft wat er na dat uur speelde en de spot er niet bij was. Niet gepland is een spot op antenne zonder planning: met de hand gestart, of van voor Tinbox de zender plande.",
          })}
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
