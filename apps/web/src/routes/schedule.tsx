import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { HOUR_MS } from "@tinbox/scheduler";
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
  Icon,
  Mono,
  Panel,
  Row,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { Station } from "../api/orgs.ts";
import { generateDay, regenerateHour, type Schedule, type ScheduleHour } from "../api/schedule.ts";
import { useApi } from "../app/context.tsx";
import { scheduleDayQuery, stationKey } from "../app/queries.ts";
import { clockTime, wallClock } from "../lib/clock.ts";
import { lengthWords, markOf } from "../lib/on-air-words.ts";
import {
  chosenHour,
  clockWords,
  dayAsked,
  dayFrom,
  daySummary,
  dayWords,
  filledWords,
  hourInAddress,
  hourNotes,
  hourParts,
  hourSpanWords,
  hourStanding,
  hourStats,
  keyedHours,
  longDayWords,
  nearWords,
  planRows,
  todayAt,
  type KeyedHour,
  type PlanRow,
} from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What the station is planned to play: a day, its hours at the left, and one hour as the
 * generator laid it out, entry by entry, with what to look at before it plays.
 *
 * The API plans and this screen shows it. Who may programme the station can have a day without
 * a schedule generated, and an hour that has not started generated again.
 */

/** The address names the day and the hour: `?day=2026-12-08&hour=14`. Anything else in it is not asked for. */
const Search = z.object({
  day: z.string().optional().catch(undefined),
  hour: z.union([z.string(), z.number()]).optional().catch(undefined),
});

export const scheduleRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "schedule",
  validateSearch: (search) => Search.parse(search),
  component: ScheduleScreen,
});

const SCHEDULE = "/o/$org/s/$station/schedule";
const EDIT = "programming.edit";

/** Which day is today and which hour runs is looked at this often: a plan is not a countdown. */
const LOOK_EVERY_MS = 30_000;

function ScheduleScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = scheduleRoute.useSearch();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const day = dayAsked(search.day, today);
  const asked = useQuery({
    ...scheduleDayQuery(api, home.org.id, station?.id ?? "", day),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;

  const view = asked.data;
  return (
    <StationScreen station={station} steps={["Schedule"]}>
      <DayBar day={day} today={today} />
      {view === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the schedule…</p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert tone="warning" title="The schedule could not be read just now">
              What shows here may have changed since. {errorWords(asked.error)}
            </Alert>
          )}
          {view.hours.length === 0 ? (
            <NoPlan station={station} day={day} today={today} />
          ) : (
            <Day
              station={station}
              view={view}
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

/** The day in the address: today is not written, so the plain address always opens today. */
const dayInAddress = (day: string, today: string): string | undefined => (day === today ? undefined : day);

/** Which day shows, and the way to the days around it. */
function DayBar({ day, today }: { day: string; today: string }) {
  const params = stationRoute.useParams();
  const near = nearWords(day, today);
  const to = (other: string) => ({ day: dayInAddress(other, today) });
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Button asChild iconOnly aria-label="The day before">
          <Link to={SCHEDULE} params={params} search={to(dayFrom(day, -1))}>
            <Icon name="chevronLeft" />
          </Link>
        </Button>
        <Button asChild iconOnly aria-label="The day after">
          <Link to={SCHEDULE} params={params} search={to(dayFrom(day, 1))}>
            <Icon name="chevronRight" />
          </Link>
        </Button>
        <h2 className="m-0 ml-2 text-title">{dayWords(day)}</h2>
        {near !== null && <Badge>{near}</Badge>}
      </div>
      {day !== today && (
        <Button asChild>
          <Link to={SCHEDULE} params={params} search={{}}>
            Today
          </Link>
        </Button>
      )}
    </div>
  );
}

/** After a change to a station's schedule, everything read about the station is asked again. */
function useChange<T>(station: Station, work: () => Promise<T>) {
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: work,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: stationKey(home.org.id, station.id) }),
  });
}

/** A day without a schedule, and the way to give it one. */
function NoPlan({ station, day, today }: { station: Station; day: string; today: string }) {
  const api = useApi();
  const home = useOrgHome();
  const generate = useChange(station, () => generateDay(api, home.org.id, station.id, day));
  const over = day < today;
  const may = station.permissions.includes(EDIT);
  return (
    <>
      {generate.isError && <Alert tone="error" title={errorWords(generate.error)} />}
      <Panel>
        <EmptyState
          title={`Nothing is planned for ${dayWords(day)}`}
          action={
            !over &&
            may && (
              <Button variant="primary" disabled={generate.isPending} onClick={() => generate.mutate()}>
                {generate.isPending ? "Generating…" : "Generate this day"}
              </Button>
            )
          }
        >
          {over
            ? "This day is over, and no schedule was made for it."
            : may
              ? "Generating gives every hour the clock the station's week names for it, and fills it by the station's rules."
              : "Somebody who programmes the station can generate it."}
        </EmptyState>
      </Panel>
    </>
  );
}

function Day({
  station,
  view,
  day,
  today,
  asked,
  now,
}: {
  station: Station;
  view: Schedule;
  day: string;
  today: string;
  asked: string | undefined;
  now: Date;
}) {
  const keyed = keyedHours(view.hours);
  const chosen = chosenHour(keyed, asked, now.getTime());
  const notes = new Map(view.hours.map((hour) => [hour.id, hourNotes(hour, view, station.timezone)]));
  const summary = daySummary(view.hours, (hour) => notes.get(hour.id)?.length ?? 0, station.timezone, now);
  return (
    <>
      <p className="m-0 text-label font-normal text-text-muted">{summary.join(" · ")}</p>
      <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Hours
          hours={keyed}
          chosen={chosen?.key ?? null}
          view={view}
          notes={notes}
          day={dayInAddress(day, today)}
          timeZone={station.timezone}
          now={now}
        />
        {chosen !== null && (
          <Hour
            // Another hour starts afresh: a question that was open about the last one is gone.
            key={chosen.hour.id}
            station={station}
            hour={chosen.hour}
            view={view}
            notes={notes.get(chosen.hour.id) ?? []}
            now={now}
          />
        )}
      </div>
    </>
  );
}

/** The day's hours, to choose one from. */
function Hours({
  hours,
  chosen,
  view,
  notes,
  day,
  timeZone,
  now,
}: {
  hours: readonly KeyedHour[];
  chosen: string | null;
  view: Schedule;
  notes: ReadonlyMap<string, readonly string[]>;
  day: string | undefined;
  timeZone: string;
  now: Date;
}) {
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
      title="Hours"
      actions={<Mono className="text-text-muted">{hours.length}</Mono>}
      padded={false}
      className="min-w-0"
    >
      <div ref={list} className="relative max-lg:max-h-47 max-lg:overflow-y-auto">
        <nav aria-label="Hours of the day">
          <ChoiceList>
            {hours.map(({ key, hour }) => {
              const toLook = notes.get(hour.id)?.length ?? 0;
              const standing = hourStanding(hour, now.getTime());
              return (
                <Choice key={hour.id} asChild chosen={key === chosen}>
                  <Link to={SCHEDULE} params={params} search={{ day, hour: hourInAddress(key) }} data-hour={key}>
                    <Mono>{clockTime(new Date(hour.startsAt), timeZone)}</Mono>
                    <span className="min-w-0 flex-1 truncate font-normal">{clockWords(hour, view) ?? "No clock"}</span>
                    {standing === "on_air" && <Badge>Now</Badge>}
                    {toLook > 0 && (
                      <Badge tone="warning">
                        {toLook}
                        <span className="sr-only"> to look at</span>
                      </Badge>
                    )}
                    <HourBar compact className="w-13 flex-none" parts={hourParts(hour, view)} />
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

/** One hour: its figures, the hour as a strip, what to look at, and every entry in order. */
function Hour({
  station,
  hour,
  view,
  notes,
  now,
}: {
  station: Station;
  hour: ScheduleHour;
  view: Schedule;
  notes: readonly string[];
  now: Date;
}) {
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const [asking, setAsking] = useState(false);
  const again = useChange(station, () => regenerateHour(api, home.org.id, station.id, hour.id));
  const timeZone = station.timezone;
  const span = hourSpanWords(hour, timeZone);
  const standing = hourStanding(hour, now.getTime());
  const stats = hourStats(hour, view);
  const rows = planRows(hour, view);
  const clock = clockWords(hour, view);
  const about = [clock === null ? "No clock" : `Clock ${clock}`, longDayWords(hour.day)];
  const may = station.permissions.includes(EDIT) && standing === "ahead";
  return (
    <Panel
      title={
        <>
          {span} <span className="ml-2 font-normal text-text-muted">{about.join(" · ")}</span>
        </>
      }
      actions={
        may &&
        !asking && (
          <Button size="sm" disabled={again.isPending} onClick={() => setAsking(true)}>
            Regenerate hour
          </Button>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label={`The hour ${span}`}
    >
      {asking && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <p className="m-0">
            Regenerate {span}? Every pick of this hour is made again. What is locked or was placed by hand stays.
          </p>
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={again.isPending}
              onClick={() => again.mutate(undefined, { onSettled: () => setAsking(false) })}
            >
              {again.isPending ? "Regenerating…" : "Regenerate"}
            </Button>
            <Button size="sm" disabled={again.isPending} onClick={() => setAsking(false)}>
              Keep it as it is
            </Button>
          </div>
        </div>
      )}
      {again.isError && (
        <div className="border-b border-line p-4">
          <Alert tone="error" title={errorWords(again.error)} />
        </div>
      )}
      {standing !== "ahead" && (
        <p className="m-0 border-b border-line p-4 text-text-secondary">
          {standing === "on_air" ? (
            <>
              This hour is on air and stays as it is planned.{" "}
              <Link to="/o/$org/s/$station/on-air" params={params}>
                On air
              </Link>{" "}
              shows what the box plays of it.
            </>
          ) : (
            "This hour is over. This is how it was planned, not what was played."
          )}
        </p>
      )}
      <Stats className="border-b border-line">
        <Stat label="Filled" value={lengthWords(stats.filledMs)} note={filledWords(stats)} />
        <Stat label="Music" value={lengthWords(stats.music.ms)} note={counted(stats.music.count, "song", "songs")} />
        <Stat
          label="Breaks"
          value={lengthWords(stats.breaks.ms)}
          note={counted(stats.breaks.count, "break", "breaks")}
        />
        <Stat
          label="Bulletins"
          value={lengthWords(stats.bulletins.ms)}
          note={counted(stats.bulletins.count, "bulletin", "bulletins")}
        />
        {stats.picks.count > 0 && (
          <Stat label="Rule checks" value={`${stats.picks.met} / ${stats.picks.count}`} note="passed" />
        )}
      </Stats>
      <div className="border-b border-line px-4 pt-4 pb-3">
        <HourBar
          parts={hourParts(hour, view)}
          now={standing === "on_air" ? (now.getTime() - Date.parse(hour.startsAt)) / HOUR_MS : undefined}
        />
      </div>
      {notes.length > 0 && (
        <div className="border-b border-line p-4">
          <Alert tone="warning" quiet title={`${counted(notes.length, "thing", "things")} to look at in this hour`}>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-4" aria-label="To look at in this hour">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState title="Nothing is planned in this hour">
          A box with nothing planned plays its emergency list, so the station is not silent.
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table aria-label={`The plan of ${span}`}>
              <thead>
                <tr>
                  <HeadCell>Start</HeadCell>
                  <HeadCell>Title</HeadCell>
                  <HeadCell className="max-md:hidden">Artist</HeadCell>
                  <HeadCell className="max-md:hidden">Category</HeadCell>
                  <HeadCell align="right" className="max-sm:hidden">
                    Length
                  </HeadCell>
                  <HeadCell>Checks</HeadCell>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <PlanLine key={row.id} row={row} over={standing === "over"} timeZone={timeZone} />
                ))}
              </tbody>
            </Table>
          </div>
          {stats.reserve > 0 && (
            <p className="m-0 border-t border-line px-4 py-3 text-label font-normal text-text-muted">
              {counted(stats.reserve, "entry stands", "entries stand")} in reserve: the box plays from them only when
              the hour runs short.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

function PlanLine({ row, over, timeZone }: { row: PlanRow; over: boolean; timeZone: string }) {
  const mark = markOf(row.content);
  return (
    <Row state={over || row.startsAt === null ? "past" : undefined}>
      <Cell>{row.startsAt !== null && <Mono>{toTheSecond(row.startsAt, timeZone)}</Mono>}</Cell>
      <Cell>
        <span className="flex items-center gap-2">
          {mark !== null && <ContentMark type={mark} />}
          <span className="flex min-w-0 flex-col">
            <span className="wrap-anywhere">{row.title}</span>
            {row.artists !== null && (
              <span className="text-label font-normal text-text-muted md:hidden">{row.artists}</span>
            )}
          </span>
        </span>
      </Cell>
      <Cell className="max-md:hidden">{row.artists}</Cell>
      <Cell className="max-md:hidden">{row.category}</Cell>
      <Cell align="right" className="max-sm:hidden">
        {row.lengthMs > 0 && <Mono>{lengthWords(row.lengthMs)}</Mono>}
      </Cell>
      <Cell>
        <span className="flex flex-wrap gap-1 py-1">
          {row.checks.map((check) => (
            <Badge key={check.word} tone={check.tone}>
              {check.word}
            </Badge>
          ))}
        </span>
      </Cell>
    </Row>
  );
}
