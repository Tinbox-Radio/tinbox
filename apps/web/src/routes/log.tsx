import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, createRoute } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  Choice,
  ChoiceList,
  ContentMark,
  EmptyState,
  HeadCell,
  HourBar,
  Mono,
  Panel,
  Row,
  Stat,
  Stats,
  Tab,
  Table,
  Tabs,
  type HourPart,
} from "@tinbox/ui";
import { useEffect, useMemo, useRef } from "react";
import { z } from "zod";
import type { LogPlay, PlayLog } from "../api/log.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { logDayQuery } from "../app/queries.ts";
import { clockTime, wallClock } from "../lib/clock.ts";
import {
  chosenLogHour,
  daySaid,
  emptyWords,
  gapSaying,
  gapRowWords,
  gapsIn,
  gapsOf,
  hourFigures,
  hourNotes,
  hourSaid,
  logHours,
  logParts,
  logRows,
  moreWords,
  playMarks,
  playTitle,
  startedHours,
  type Gap,
  type LogHour,
} from "../lib/log-words.ts";
import { artistWords, lengthWords, markOf } from "../lib/on-air-words.ts";
import {
  dayAsked,
  dayWords,
  hourInAddress,
  hourSpanWords,
  hourStanding,
  longDayWords,
  todayAt,
} from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { DayBar, dayInAddress } from "./day-bar.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What the station played.
 *
 *   .../log?day=&hour=             a day of its play log, its hours at the left, and one hour
 *                                  play by play as the box on air reported it or as an importer
 *                                  brought it (this file)
 *   .../log/quality?until=&days=   how the station sounded over a number of days
 *                                  (`log-quality.tsx`)
 *   .../log/search?q=&item=&days=  every time a title, an artist or a bulletin aired
 *                                  (`log-search.tsx`)
 *
 * The log is the record and these pages only read it: what was planned is the Schedule's to
 * say, what plays now On air's. This page's words and sums are in `src/lib/log-words.ts`.
 */
export const logRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "log",
  component: Outlet,
});

/** The address names the day and the hour: `?day=2026-12-08&hour=14`. Anything else in it is not asked for. */
const Search = z.object({
  day: z.string().optional().catch(undefined),
  hour: z.union([z.string(), z.number()]).optional().catch(undefined),
});

export const logDayRoute = createRoute({
  getParentRoute: () => logRoute,
  path: "/",
  validateSearch: (search) => Search.parse(search),
  component: LogScreen,
});

export const LOG = "/o/$org/s/$station/log";
export const QUALITY = "/o/$org/s/$station/log/quality";
export const SEARCH = "/o/$org/s/$station/log/search";
const SCHEDULE = "/o/$org/s/$station/schedule";
const ITEM = "/o/$org/s/$station/library/$itemId";

/** Which day is today and which hour runs is looked at this often. */
const LOOK_EVERY_MS = 30_000;

/** The Plays tab is the page of whichever day and hour is open, and not of the report. */
const ANY_DAY = { exact: true, includeSearch: false } as const;

/** The pages of the Log, side by side: the plays of a day, how the station sounded over several, and looking something up. */
export function LogPages() {
  const lang = useLang();
  const params = stationRoute.useParams();
  return (
    <Tabs
      aria-label={say(lang, {
        en: say(lang, { en: "The pages of the Log", nl: "De pagina's van het logboek" }),
        nl: "De pagina's van het logboek",
      })}
    >
      <Tab asChild>
        <Link to={LOG} params={params} activeOptions={ANY_DAY}>
          {say(lang, { en: "Plays", nl: "Uitzendingen" })}
        </Link>
      </Tab>
      <Tab asChild>
        <Link to={QUALITY} params={params}>
          {say(lang, { en: "On-air quality", nl: "Kwaliteit op antenne" })}
        </Link>
      </Tab>
      <Tab asChild>
        <Link to={SEARCH} params={params}>
          {say(lang, { en: "Search", nl: "Zoeken" })}
        </Link>
      </Tab>
    </Tabs>
  );
}

function LogScreen() {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = logDayRoute.useSearch();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const day = dayAsked(search.day, today);
  const asked = useQuery({
    // Only today still fills by itself.
    ...logDayQuery(api, home.org.id, station?.id ?? "", day, day === today),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;

  const log = asked.data;
  return (
    <StationScreen station={station} steps={[say(lang, { en: "Log", nl: "Logboek" })]}>
      <LogPages />
      <DayBar day={day} today={today} to={LOG} />
      {log === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the log…", nl: "Het logboek wordt gelezen…" })}
          </p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: say(lang, {
                  en: "The log could not be read just now",
                  nl: "Het logboek kon net niet gelezen worden",
                }),
                nl: "Het logboek kon net niet gelezen worden",
              })}
            >
              {say(lang, { en: "What shows here may be behind.", nl: "Wat hier staat, loopt misschien achter." })}{" "}
              {errorWords(asked.error, lang)}
            </Alert>
          )}
          {log.plays.length === 0 ? (
            <NoPlays log={log} today={today} />
          ) : (
            <Day
              station={station}
              log={log}
              day={day}
              today={today}
              asked={search.hour === undefined ? undefined : String(search.hour)}
              now={now}
            />
          )}
        </>
      )}
    </StationScreen>
  );
}

/** A day the log has nothing for, with why, and the way to where there is something. */
function NoPlays({ log, today }: { log: PlayLog; today: string }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const words = emptyWords(log, today, lang);
  return (
    <Panel>
      <EmptyState
        title={words.title}
        action={
          words.firstDay !== null ? (
            <Button asChild>
              <Link to={LOG} params={params} search={{ day: dayInAddress(words.firstDay, today) }}>
                {say(lang, { en: "Go to", nl: "Naar" })} {dayWords(words.firstDay, lang)}
              </Link>
            </Button>
          ) : log.day > today ? (
            <Button asChild>
              <Link to={SCHEDULE} params={params} search={{ day: log.day }}>
                {say(lang, { en: "Open the schedule of this day", nl: "Open de planning van deze dag" })}
              </Link>
            </Button>
          ) : undefined
        }
      >
        {words.text}
      </EmptyState>
    </Panel>
  );
}

function Day({
  station,
  log,
  day,
  today,
  asked,
  now,
}: {
  station: Station;
  log: PlayLog;
  day: string;
  today: string;
  asked: string | undefined;
  now: Date;
}) {
  const lang = useLang();
  const timeZone = station.timezone;
  // A day can hold thousands of plays: what is told from all of them is worked out once per answer.
  const read = useMemo(() => {
    const hours = logHours(log);
    const gaps = gapsOf(log.plays);
    return {
      hours,
      gaps,
      notes: new Map(hours.map((hour) => [hour.key, hourNotes(hour, gaps, timeZone, lang)])),
      parts: new Map(hours.map((hour) => [hour.key, logParts(log.plays, hour)])),
    };
  }, [log, timeZone, lang]);
  const hours = startedHours(read.hours, now.getTime());
  const chosen = chosenLogHour(hours, asked, now.getTime());
  const inAddress = dayInAddress(day, today);
  return (
    <>
      <p className="m-0 text-label font-normal text-text-muted">{daySaid(log.plays, read.gaps, lang).join(" · ")}</p>
      {log.more && (
        <Alert
          tone="warning"
          title={say(lang, {
            en: say(lang, {
              en: "This day has more plays than one page shows",
              nl: "Deze dag heeft meer uitzendingen dan één pagina toont",
            }),
            nl: "Deze dag heeft meer uitzendingen dan één pagina toont",
          })}
        >
          {moreWords(log.plays.length, lang)}
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Hours
          hours={hours}
          chosen={chosen?.key ?? null}
          notes={read.notes}
          parts={read.parts}
          day={inAddress}
          timeZone={timeZone}
          now={now}
        />
        {chosen !== null && (
          <Hour
            hour={chosen}
            gaps={read.gaps}
            notes={read.notes.get(chosen.key) ?? []}
            parts={read.parts.get(chosen.key) ?? []}
            day={day}
            inAddress={inAddress}
            timeZone={timeZone}
            now={now}
          />
        )}
      </div>
    </>
  );
}

/** The day's hours that have started, to choose one from. */
function Hours({
  hours,
  chosen,
  notes,
  parts,
  day,
  timeZone,
  now,
}: {
  hours: readonly LogHour[];
  chosen: string | null;
  notes: ReadonlyMap<string, readonly string[]>;
  parts: ReadonlyMap<string, readonly HourPart[]>;
  day: string | undefined;
  timeZone: string;
  now: Date;
}) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const list = useRef<HTMLDivElement>(null);
  // On a narrow screen the list is a few rows high and scrolls: the hour that is open is brought
  // into it. Only the list moves, never the page.
  useEffect(() => {
    const box = list.current;
    const row = chosen === null ? null : box?.querySelector<HTMLElement>(`[data-hour="${chosen}"]`);
    if (!box || !row || box.scrollHeight <= box.clientHeight) return;
    box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
  }, [chosen]);
  return (
    <Panel
      title={say(lang, { en: say(lang, { en: "Hours", nl: "Uren" }), nl: "Uren" })}
      actions={<Mono className="text-text-muted">{hours.length}</Mono>}
      padded={false}
      className="min-w-0"
    >
      <div ref={list} className="relative max-lg:max-h-47 max-lg:overflow-y-auto">
        <nav
          aria-label={say(lang, {
            en: say(lang, { en: "Hours of the day", nl: "Uren van de dag" }),
            nl: "Uren van de dag",
          })}
        >
          <ChoiceList>
            {hours.map((hour) => {
              const toLook = notes.get(hour.key)?.length ?? 0;
              return (
                <Choice key={hour.key} asChild chosen={hour.key === chosen}>
                  <Link to={LOG} params={params} search={{ day, hour: hourInAddress(hour.key) }} data-hour={hour.key}>
                    <Mono>{clockTime(new Date(hour.startsAt), timeZone)}</Mono>
                    <span className="min-w-0 flex-1 truncate font-normal">{hourSaid(hour, lang)}</span>
                    {hourStanding(hour, now.getTime()) === "on_air" && (
                      <Badge>{say(lang, { en: "Now", nl: "Nu" })}</Badge>
                    )}
                    {toLook > 0 && (
                      <Badge tone="warning">
                        {toLook}
                        <span className="sr-only"> {say(lang, { en: "to look at", nl: "na te kijken" })}</span>
                      </Badge>
                    )}
                    <HourBar compact className="w-13 flex-none" parts={parts.get(hour.key) ?? []} />
                  </Link>
                </Choice>
              );
            })}
          </ChoiceList>
        </nav>
      </div>
    </Panel>
  );
}

/** A moment on the station's clock, to the second. */
const toTheSecond = (at: number, timeZone: string): string => wallClock(new Date(at), timeZone).time;

/**
 * The artists get a column of their own once the log's own box has room for one, as in the
 * Schedule's plan; below that they stand under the title. How long a clip played is what a log
 * is read for, so that column always shows.
 */
export const WIDE = "hidden @2xl:table-cell";

/** The columns a gap's words run across: all but the one with the time. */
const AFTER_START = 4;

/** One hour: its figures, the hour as a strip, what to look at, and everything that played in order. */
function Hour({
  hour,
  gaps,
  notes,
  parts,
  day,
  inAddress,
  timeZone,
  now,
}: {
  hour: LogHour;
  gaps: readonly Gap[];
  notes: readonly string[];
  parts: readonly HourPart[];
  day: string;
  /** The day as the address has it: nothing for today. */
  inAddress: string | undefined;
  timeZone: string;
  now: Date;
}) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const span = hourSpanWords(hour, timeZone);
  const onAir = hourStanding(hour, now.getTime()) === "on_air";
  const figures = hourFigures(hour.plays);
  const rows = logRows(hour, gaps);
  const silent = gapsIn(gaps, hour).length > 0;
  return (
    <Panel
      title={
        <>
          {span} <span className="ml-2 font-normal text-text-muted">{longDayWords(day, lang)}</span>
        </>
      }
      actions={
        <Button asChild size="sm">
          <Link to={SCHEDULE} params={params} search={{ day: inAddress, hour: hourInAddress(hour.key) }}>
            {say(lang, { en: "The plan of this hour", nl: "De planning van dit uur" })}
          </Link>
        </Button>
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: `The log of ${span}`, nl: `Het logboek van ${span}` })}
    >
      {onAir && (
        <p className="m-0 border-b border-line p-4 text-text-secondary">
          {say(lang, {
            en: "This hour is on air. A clip is in the log once it has ended;",
            nl: "Dit uur is op antenne. Iets staat in het logboek zodra het afgelopen is;",
          })}{" "}
          <Link to="/o/$org/s/$station/on-air" params={params}>
            {say(lang, { en: "On air", nl: "Op antenne" })}
          </Link>{" "}
          {say(lang, { en: "shows what plays now.", nl: "toont wat nu speelt." })}
        </p>
      )}
      <Stats className="border-b border-line">
        <Stat
          label={say(lang, { en: say(lang, { en: "Logged", nl: "In het logboek" }), nl: "In het logboek" })}
          value={lengthWords(figures.all.ms)}
          note={say(lang, {
            en: counted(figures.all.count, "play", "plays"),
            nl: counted(figures.all.count, "uitzending", "uitzendingen"),
          })}
        />
        <Stat
          label={say(lang, { en: say(lang, { en: "Music", nl: "Muziek" }), nl: "Muziek" })}
          value={lengthWords(figures.music.ms)}
          note={say(lang, {
            en: counted(figures.music.count, "song", "songs"),
            nl: counted(figures.music.count, "nummer", "nummers"),
          })}
        />
        <Stat
          label={say(lang, { en: say(lang, { en: "Ads", nl: "Reclame" }), nl: "Reclame" })}
          value={lengthWords(figures.ads.ms)}
          note={counted(figures.ads.count, "spot", "spots")}
        />
        <Stat
          label={say(lang, {
            en: say(lang, { en: "Bulletins", nl: "Bulletins" }),
            nl: say(lang, { en: "Bulletins", nl: "Bulletins" }),
          })}
          value={lengthWords(figures.bulletins.ms)}
          note={counted(figures.bulletins.count, "bulletin", "bulletins")}
        />
        {figures.other.count > 0 && (
          <Stat
            label={say(lang, { en: say(lang, { en: "Other", nl: "Andere" }), nl: "Andere" })}
            value={lengthWords(figures.other.ms)}
            note={counted(figures.other.count, "item", "items")}
          />
        )}
      </Stats>
      {/* Everything in the log is over: the strip does not fade what played, as a plan on air does. */}
      <div className="border-b border-line px-4 pt-4 pb-3">
        <HourBar parts={parts} />
      </div>
      {notes.length > 0 && (
        <div className="border-b border-line p-4">
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: `${counted(notes.length, "thing", "things")} to look at in this hour`,
              nl: `${counted(notes.length, "punt", "punten")} na te kijken in dit uur`,
            })}
          >
            <ul
              className="m-0 flex list-disc flex-col gap-1 pl-4"
              aria-label={say(lang, {
                en: say(lang, { en: "To look at in this hour", nl: "Na te kijken in dit uur" }),
                nl: "Na te kijken in dit uur",
              })}
            >
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            {silent && <p className="m-0 pt-2">{gapSaying(lang)}</p>}
          </Alert>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState
          title={say(lang, {
            en: say(lang, { en: "Nothing is in the log for this hour", nl: "Het logboek heeft niets voor dit uur" }),
            nl: "Het logboek heeft niets voor dit uur",
          })}
        >
          {onAir
            ? say(lang, {
                en: "What the box plays shows here once a clip has ended.",
                nl: "Wat de box speelt, verschijnt hier zodra het afgelopen is.",
              })
            : say(lang, {
                en: "No box reported a play in this hour, and none was imported.",
                nl: "Geen box meldde iets in dit uur, en er werd niets geïmporteerd.",
              })}
        </EmptyState>
      ) : (
        <div className="@container relative overflow-x-auto">
          <Table aria-label={say(lang, { en: `What played ${span}`, nl: `Wat speelde ${span}` })}>
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "Start", nl: "Start" })}</HeadCell>
                <HeadCell>{say(lang, { en: "Title", nl: "Titel" })}</HeadCell>
                <HeadCell className={WIDE}>{say(lang, { en: "Artist", nl: "Artiest" })}</HeadCell>
                <HeadCell align="right">{say(lang, { en: "Length", nl: "Duur" })}</HeadCell>
                <HeadCell>
                  <span className="sr-only">{say(lang, { en: "How it went", nl: "Hoe het ging" })}</span>
                </HeadCell>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) =>
                row.kind === "gap" ? (
                  <Row key={`gap-${row.gap.from}`} state="past">
                    <Cell>
                      <Mono>{toTheSecond(row.gap.from, timeZone)}</Mono>
                    </Cell>
                    <Cell colSpan={AFTER_START}>{gapRowWords(row.gap, timeZone, lang)}</Cell>
                  </Row>
                ) : (
                  <PlayLine key={row.play.id} play={row.play} timeZone={timeZone} />
                ),
              )}
            </tbody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

/** One play: when it started, what it was, how long it was on air and what there is to say of it. */
function PlayLine({ play, timeZone }: { play: LogPlay; timeZone: string }) {
  return (
    <Row>
      <Cell>
        <Mono>{toTheSecond(Date.parse(play.startedAt), timeZone)}</Mono>
      </Cell>
      <PlayCells play={play} />
    </Row>
  );
}

/**
 * What a play was, in the cells after its time: its title (which leads to its item in the
 * library; a bulletin goes by its feed's name), its artists, how long it was on air and what
 * did not go as planned. The Search page lists plays with the same cells. The artists stand
 * under the title until the table's own box (a `@container`) has room for their column.
 */
export function PlayCells({ play }: { play: LogPlay }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const mark = markOf(play.content);
  const artists = artistWords(play.artists);
  const title = playTitle(play, lang);
  return (
    <>
      <Cell>
        <span className="flex items-center gap-2">
          {mark !== null && <ContentMark type={mark} />}
          <span className="flex min-w-0 flex-col">
            {play.itemId !== null && play.title !== null ? (
              <Link to={ITEM} params={{ ...params, itemId: play.itemId }} className="wrap-anywhere">
                {title}
              </Link>
            ) : (
              <span className="wrap-anywhere">{title}</span>
            )}
            {artists !== null && <span className="text-label font-normal text-text-muted @2xl:hidden">{artists}</span>}
          </span>
        </span>
      </Cell>
      <Cell className={WIDE}>{artists}</Cell>
      <Cell align="right">{play.playedMs !== null && <Mono>{lengthWords(play.playedMs)}</Mono>}</Cell>
      <Cell>
        <span className="flex flex-wrap gap-1 py-1">
          {playMarks(play, lang).map((said) => (
            <Badge key={said.word} tone={said.tone}>
              {said.word}
            </Badge>
          ))}
        </span>
      </Cell>
    </>
  );
}
