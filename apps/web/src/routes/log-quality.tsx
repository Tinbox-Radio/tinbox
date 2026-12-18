import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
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
  Row,
  SegmentedControl,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useMemo } from "react";
import { z } from "zod";
import type { AirQuality } from "../api/log.ts";
import { useApi } from "../app/context.tsx";
import { qualityQuery } from "../app/queries.ts";
import {
  EVENTS_LISTED,
  PERIODS,
  daysAsked,
  listedWords,
  nothingJudgedWords,
  periodFrom,
  periodHeading,
  periodInAddress,
  periodNearWords,
  qualityDayRows,
  qualityEvents,
  qualityFigures,
  reachWords,
  stoppedWords,
  untilAfter,
  untilAsked,
  untilBefore,
  verdictOf,
  type PeriodDays,
  type QualityDayRow,
} from "../lib/quality-words.ts";
import { hourInAddress, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { errorWords } from "../lib/words.ts";
import { dayInAddress } from "./day-bar.tsx";
import { LOG, LogPages, QUALITY, logRoute } from "./log.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * How the station sounded over a number of days: where its log has nothing, when the emergency
 * list was on air, the bulletins that were stale, replaced or missing, the timed starts that
 * came late or not at all, and the files that broke on air. The second page of the Log.
 *
 * The API counts and judges, from what the station's own box logged; this page shows its
 * counts, day by day and thing by thing, and each thing leads to its hour of the log. Its words
 * are in `src/lib/quality-words.ts`.
 */

/** The address names the last day and how many days: `?until=2026-12-08&days=14`. Without them, the last seven days. */
const Search = z.object({
  until: z.string().optional().catch(undefined),
  days: z.union([z.string(), z.number()]).optional().catch(undefined),
});

export const logQualityRoute = createRoute({
  getParentRoute: () => logRoute,
  path: "quality",
  validateSearch: (search) => Search.parse(search),
  component: QualityScreen,
});

/** Which day is today is looked at this often. */
const LOOK_EVERY_MS = 30_000;

const LEFT = <Icon name="chevronLeft" />;
const RIGHT = <Icon name="chevronRight" />;

function QualityScreen() {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const search = logQualityRoute.useSearch();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const days = daysAsked(search.days);
  const until = untilAsked(search.until, today);
  const from = periodFrom(until, days);
  const asked = useQuery({
    // Only days that today lies in still fill by themselves.
    ...qualityQuery(api, home.org.id, station?.id ?? "", from, days, until === today),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;

  const on = (last: string, many: PeriodDays) => periodInAddress(last, many, today);
  const after = untilAfter(until, days, today);
  const near = periodNearWords(until, days, today, lang);
  const report = asked.data;
  return (
    <StationScreen
      station={station}
      steps={[
        <Link key="log" to={LOG} params={params}>
          {say(lang, { en: "Log", nl: "Logboek" })}
        </Link>,
        say(lang, { en: "On-air quality", nl: "Kwaliteit op antenne" }),
      ]}
    >
      <LogPages />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            asChild
            iconOnly
            aria-label={say(lang, { en: `The ${days} days before`, nl: `De ${days} dagen ervoor` })}
          >
            <Link to={QUALITY} params={params} search={on(untilBefore(until, days), days)}>
              {LEFT}
            </Link>
          </Button>
          {after === null ? (
            // Days to come have no log: there is nothing after a period that ends today.
            <Button
              iconOnly
              disabled
              aria-label={say(lang, { en: `The ${days} days after`, nl: `De ${days} dagen erna` })}
            >
              {RIGHT}
            </Button>
          ) : (
            <Button
              asChild
              iconOnly
              aria-label={say(lang, { en: `The ${days} days after`, nl: `De ${days} dagen erna` })}
            >
              <Link to={QUALITY} params={params} search={on(after, days)}>
                {RIGHT}
              </Link>
            </Button>
          )}
          <h2 className="m-0 ml-2 text-title">{periodHeading(from, until, lang)}</h2>
          {near !== null && <Badge>{near}</Badge>}
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-3">
          <SegmentedControl
            aria-label={say(lang, { en: say(lang, { en: "How many days", nl: "Hoeveel dagen" }), nl: "Hoeveel dagen" })}
            value={String(days)}
            onValueChange={(many) => void navigate({ to: QUALITY, params, search: on(until, daysAsked(many)) })}
            options={PERIODS.map((many) => ({
              value: String(many),
              label: (
                <span className="whitespace-nowrap">{say(lang, { en: `${many} days`, nl: `${many} dagen` })}</span>
              ),
            }))}
          />
          {until !== today && (
            <Button asChild>
              <Link to={QUALITY} params={params} search={on(today, days)}>
                {say(lang, { en: "Until today", nl: "Tot vandaag" })}
              </Link>
            </Button>
          )}
        </div>
      </div>
      {report === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the report…", nl: "Het rapport wordt gelezen…" })}
          </p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: say(lang, {
                  en: "The report could not be read just now",
                  nl: "Het rapport kon net niet gelezen worden",
                }),
                nl: "Het rapport kon net niet gelezen worden",
              })}
            >
              {say(lang, { en: "What shows here may be behind.", nl: "Wat hier staat, loopt misschien achter." })}{" "}
              {errorWords(asked.error, lang)}
            </Alert>
          )}
          <Report report={report} days={days} today={today} />
        </>
      )}
    </StationScreen>
  );
}

const NONE = <span className="text-text-muted">–</span>;

/** The days as the report has them: what they come to, day by day, and everything that happened. */
function Report({ report, days, today }: { report: AirQuality; days: PeriodDays; today: string }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  // A month can hold hundreds of things: what is told from all of them is worked out once per answer.
  const read = useMemo(
    () => ({
      verdict: verdictOf(report.totals, lang),
      figures: qualityFigures(report.totals, report.days, lang),
      rows: qualityDayRows(report, today, lang),
      events: qualityEvents(report, lang),
      reach: reachWords(report, lang),
    }),
    [report, today, lang],
  );
  const nothing = nothingJudgedWords(report, today, lang);
  if (nothing !== null) {
    return (
      <Panel>
        <EmptyState
          title={nothing.title}
          action={
            nothing.until !== null && nothing.go !== null ? (
              <Button asChild>
                <Link to={QUALITY} params={params} search={periodInAddress(nothing.until, days, today)}>
                  {nothing.go}
                </Link>
              </Button>
            ) : undefined
          }
        >
          {nothing.text}
        </EmptyState>
      </Panel>
    );
  }
  const shown = read.events.slice(0, EVENTS_LISTED);
  const left = listedWords(report, shown.length, lang);
  return (
    <>
      {report.more && (
        <Alert
          tone="warning"
          title={say(lang, {
            en: say(lang, {
              en: "These days hold more plays than one report looks at",
              nl: "Deze dagen hebben meer uitzendingen dan één rapport bekijkt",
            }),
            nl: "Deze dagen hebben meer uitzendingen dan één rapport bekijkt",
          })}
        >
          {stoppedWords(report, lang)}
        </Alert>
      )}
      <Alert tone={read.verdict.tone} quiet title={read.verdict.title}>
        {read.verdict.text}
      </Alert>
      <p className="m-0 text-label font-normal text-text-muted">{read.reach.join(" ")}</p>
      <Panel
        padded={false}
        aria-label={say(lang, {
          en: say(lang, { en: "The days in figures", nl: "De dagen in cijfers" }),
          nl: "De dagen in cijfers",
        })}
      >
        <Stats>
          {read.figures.map((figure) => (
            <Stat key={figure.label} label={figure.label} value={figure.value} note={figure.note} />
          ))}
        </Stats>
      </Panel>
      <Panel
        title={say(lang, { en: say(lang, { en: "Day by day", nl: "Dag per dag" }), nl: "Dag per dag" })}
        actions={<Mono className="text-text-muted">{read.rows.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, { en: say(lang, { en: "Day by day", nl: "Dag per dag" }), nl: "Dag per dag" })}
      >
        <div className="relative overflow-x-auto">
          <Table
            aria-label={say(lang, {
              en: say(lang, { en: "The days one by one", nl: "De dagen één voor één" }),
              nl: "De dagen één voor één",
            })}
          >
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "Day", nl: "Dag" })}</HeadCell>
                <HeadCell className="whitespace-nowrap max-md:hidden">
                  {say(lang, { en: "In the log", nl: "In het logboek" })}
                </HeadCell>
                <HeadCell>{say(lang, { en: "Gaps", nl: "Gaten" })}</HeadCell>
                <HeadCell className="whitespace-nowrap max-lg:hidden">
                  {say(lang, { en: "Emergency list", nl: "Noodlijst" })}
                </HeadCell>
                <HeadCell className="max-sm:hidden">{say(lang, { en: "Bulletins", nl: "Bulletins" })}</HeadCell>
                <HeadCell className="whitespace-nowrap max-sm:hidden">
                  {say(lang, { en: "Timed starts", nl: "Vaste starts" })}
                </HeadCell>
                <HeadCell className="whitespace-nowrap max-lg:hidden">
                  {say(lang, { en: "Broken files", nl: "Afgebroken bestanden" })}
                </HeadCell>
                <HeadCell>
                  <span className="sr-only">{say(lang, { en: "How it went", nl: "Hoe het ging" })}</span>
                </HeadCell>
              </tr>
            </thead>
            <tbody>
              {read.rows.map((row) => (
                <DayLine key={row.day} row={row} today={today} />
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
      <Panel
        title={say(lang, { en: say(lang, { en: "What happened", nl: "Wat er gebeurde" }), nl: "Wat er gebeurde" })}
        actions={<Mono className="text-text-muted">{read.events.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, { en: say(lang, { en: "What happened", nl: "Wat er gebeurde" }), nl: "Wat er gebeurde" })}
      >
        {shown.length === 0 ? (
          <EmptyState
            title={say(lang, {
              en: say(lang, {
                en: "Nothing happened that needs a look",
                nl: "Er gebeurde niets dat nagekeken moet worden",
              }),
              nl: "Er gebeurde niets dat nagekeken moet worden",
            })}
          >
            {say(lang, {
              en: "A gap in the log, the emergency list, a bulletin that was stale or missing, a start that came late and a file that broke on air are listed here, the newest first.",
              nl: "Een gat in het logboek, de noodlijst, een bulletin dat verouderd was of ontbrak, een start die te laat kwam en een bestand dat afbrak op antenne staan hier, het laatste eerst.",
            })}
          </EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <Table
              aria-label={say(lang, {
                en: say(lang, { en: "What happened, the newest first", nl: "Wat er gebeurde, het laatste eerst" }),
                nl: "Wat er gebeurde, het laatste eerst",
              })}
            >
              <thead>
                <tr>
                  <HeadCell>{say(lang, { en: "When", nl: "Wanneer" })}</HeadCell>
                  <HeadCell className="max-sm:hidden">{say(lang, { en: "What", nl: "Wat" })}</HeadCell>
                  <HeadCell>
                    <span className="sr-only">
                      {say(lang, {
                        en: say(lang, { en: "What happened", nl: "Wat er gebeurde" }),
                        nl: "Wat er gebeurde",
                      })}
                    </span>
                  </HeadCell>
                </tr>
              </thead>
              <tbody>
                {shown.map((event) => (
                  <Row key={event.key}>
                    <Cell className="whitespace-nowrap">
                      <Link
                        to={LOG}
                        params={params}
                        search={{ day: dayInAddress(event.log.day, today), hour: hourInAddress(event.log.hour) }}
                        className="flex flex-wrap gap-x-2"
                      >
                        <span>{event.day}</span>
                        <Mono>{event.time}</Mono>
                      </Link>
                    </Cell>
                    <Cell className="max-sm:hidden">
                      <Badge tone={event.badge.tone}>{event.badge.word}</Badge>
                    </Cell>
                    <Cell>
                      <span className="flex flex-col items-start gap-1 py-1">
                        <Badge tone={event.badge.tone} className="sm:hidden">
                          {event.badge.word}
                        </Badge>
                        <span className="wrap-anywhere">{event.said}</span>
                      </span>
                    </Cell>
                  </Row>
                ))}
              </tbody>
            </Table>
          </div>
        )}
        {left !== null && <p className="m-0 border-t border-line p-4 text-text-secondary">{left}</p>}
      </Panel>
    </>
  );
}

/** One day: how much of it is in the log, what there is to look at in it, and the way to its plays. */
function DayLine({ row, today }: { row: QualityDayRow; today: string }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  return (
    <Row state={row.today ? "selected" : row.standing === "none" ? "past" : undefined}>
      <Cell>
        <span className="flex flex-wrap items-center gap-2 whitespace-nowrap">
          <Link to={LOG} params={params} search={{ day: dayInAddress(row.day, today) }}>
            {row.name}
          </Link>
          {row.today && <Badge>{say(lang, { en: "Today", nl: "Vandaag" })}</Badge>}
        </span>
      </Cell>
      <Cell className="whitespace-nowrap max-md:hidden">{row.logged ?? NONE}</Cell>
      <Cell className="whitespace-nowrap">{row.gaps ?? NONE}</Cell>
      <Cell className="whitespace-nowrap max-lg:hidden">{row.emergencies ?? NONE}</Cell>
      <Cell className="max-sm:hidden">{row.bulletins ?? NONE}</Cell>
      <Cell className="max-sm:hidden">{row.starts ?? NONE}</Cell>
      <Cell className="max-lg:hidden">{row.broken ?? NONE}</Cell>
      <Cell align="right">
        {row.standing === "none" ? (
          <Badge>{say(lang, { en: "Not in the log", nl: "Niet in het logboek" })}</Badge>
        ) : row.standing === "look" ? (
          <Badge tone="warning">{say(lang, { en: "To look at", nl: "Na te kijken" })}</Badge>
        ) : (
          <Badge tone="ok">{say(lang, { en: "Clean", nl: "In orde" })}</Badge>
        )}
      </Cell>
    </Row>
  );
}
