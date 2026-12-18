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
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Mono,
  Panel,
  Row,
  SelectField,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import type { LibraryItem } from "../api/library.ts";
import type { Station } from "../api/orgs.ts";
import {
  addEntry,
  changeEntry,
  generateDay,
  regenerateHour,
  takeOutEntry,
  type EntryAdd,
  type EntryChange,
  type Schedule,
  type ScheduleEntry,
  type ScheduleHour,
} from "../api/schedule.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { scheduleDayQuery, stationKey } from "../app/queries.ts";
import { clockTime, wallClock } from "../lib/clock.ts";
import {
  againSaying,
  changingNote,
  entryActsOf,
  entrySaid,
  lockWord,
  swapSaying,
  swapItemOf,
  swapLengthNote,
  swapNotes,
  swapOf,
  swapProblem,
  swapWords,
  type EntryActs,
  type SwapItem,
} from "../lib/entry-change-words.ts";
import {
  addSaying,
  addNotes,
  addOf,
  addProblems,
  addSaid,
  addWords,
  blankAdd,
  moveOf,
  moveProblem,
  moveSaid,
  moveSaying,
  moveWords,
  placeChoices,
  standsAfter,
  takeOutAsked,
  type TypedAdd,
} from "../lib/entry-place-words.ts";
import { lengthWords, markOf } from "../lib/on-air-words.ts";
import {
  chosenHour,
  clockWords,
  dayAsked,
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
  planRows,
  todayAt,
  type KeyedHour,
  type PlanRow,
} from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { isPicked, whyNote, whyTitle, whyWords, type Picked, type WhyOther } from "../lib/why-words.ts";
import { counted, errorWords, issueWords } from "../lib/words.ts";
import { DayBar, dayInAddress } from "./day-bar.tsx";
import { ItemPicker } from "./item-picker.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What the station is planned to play: a day, its hours at the left, and one hour as the
 * generator laid it out, entry by entry, with what to look at before it plays. Every pick of
 * the generator says why it is there (`src/lib/why-words.ts`): what it was picked from, its
 * turn in the rotation, what was passed over and what would have played otherwise.
 *
 * The API plans and this screen shows it. Who may programme the station can have a day without
 * a schedule generated, and in an hour that has not started have every pick made again, put
 * another item of the library in an entry's place, say which entries stay when the hour is
 * generated again (`src/lib/entry-change-words.ts`), add an item of the library to the hour,
 * move an entry to another place in it and take one out (`src/lib/entry-place-words.ts`).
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
  const lang = useLang();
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
    <StationScreen station={station} steps={[say(lang, { en: "Schedule", nl: "Planning" })]}>
      <DayBar day={day} today={today} to={SCHEDULE} />
      {view === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the schedule…", nl: "De planning wordt gelezen…" })}
          </p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: say(lang, {
                  en: "The schedule could not be read just now",
                  nl: "De planning kon net niet gelezen worden",
                }),
                nl: "De planning kon net niet gelezen worden",
              })}
            >
              {say(lang, {
                en: "What shows here may have changed since.",
                nl: "Wat hier staat, is misschien intussen veranderd.",
              })}{" "}
              {errorWords(asked.error, lang)}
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

/** After a change to a station's schedule, everything read about the station is asked again. */
function useChange<T>(station: Station, work: () => Promise<T>) {
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: work,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: stationKey(home.org.id, station.id) }),
  });
}

/** The same, for a change that is told what to change. */
function useSent<S>(station: Station, send: (sent: S) => Promise<unknown>) {
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: stationKey(home.org.id, station.id) }),
  });
}

/** One entry of an hour is changed. */
function useEntryChange(station: Station) {
  const api = useApi();
  const home = useOrgHome();
  return useSent(station, (sent: { id: string; change: EntryChange }) =>
    changeEntry(api, home.org.id, station.id, sent.id, sent.change),
  );
}

/** A day without a schedule, and the way to give it one. */
function NoPlan({ station, day, today }: { station: Station; day: string; today: string }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const generate = useChange(station, () => generateDay(api, home.org.id, station.id, day));
  const over = day < today;
  const may = station.permissions.includes(EDIT);
  return (
    <>
      {generate.isError && <Alert tone="error" title={errorWords(generate.error, lang)} />}
      <Panel>
        <EmptyState
          title={say(lang, {
            en: `Nothing is planned for ${dayWords(day)}`,
            nl: `Niets gepland voor ${dayWords(day, lang)}`,
          })}
          action={
            !over &&
            may && (
              <Button variant="primary" disabled={generate.isPending} onClick={() => generate.mutate()}>
                {generate.isPending
                  ? say(lang, { en: "Generating…", nl: "Genereren…" })
                  : say(lang, { en: "Generate this day", nl: "Deze dag genereren" })}
              </Button>
            )
          }
        >
          {over
            ? say(lang, {
                en: "This day is over, and no schedule was made for it.",
                nl: "Deze dag is voorbij, en er werd geen planning voor gemaakt.",
              })
            : may
              ? say(lang, {
                  en: "Generating gives every hour the clock the station's week names for it, and fills it by the station's rules.",
                  nl: "Genereren geeft elk uur de klok die de week van de zender ervoor noemt, en vult het volgens de regels van de zender.",
                })
              : say(lang, {
                  en: "Somebody who programmes the station can generate it.",
                  nl: "Iemand die de zender programmeert, kan ze genereren.",
                })}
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
  const lang = useLang();
  const keyed = keyedHours(view.hours);
  const chosen = chosenHour(keyed, asked, now.getTime());
  const notes = new Map(view.hours.map((hour) => [hour.id, hourNotes(hour, view, station.timezone, lang)]));
  const summary = daySummary(view.hours, (hour) => notes.get(hour.id)?.length ?? 0, station.timezone, now, lang);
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
            inLog={{ day: dayInAddress(day, today), hour: hourInAddress(chosen.key) }}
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
      title={say(lang, { en: "Hours", nl: "Uren" })}
      actions={<Mono className="text-text-muted">{hours.length}</Mono>}
      padded={false}
      className="min-w-0"
    >
      <div ref={list} className="relative max-lg:max-h-47 max-lg:overflow-y-auto">
        <nav aria-label={say(lang, { en: "Hours of the day", nl: "Uren van de dag" })}>
          <ChoiceList>
            {hours.map(({ key, hour }) => {
              const toLook = notes.get(hour.id)?.length ?? 0;
              const standing = hourStanding(hour, now.getTime());
              return (
                <Choice key={hour.id} asChild chosen={key === chosen}>
                  <Link to={SCHEDULE} params={params} search={{ day, hour: hourInAddress(key) }} data-hour={key}>
                    <Mono>{clockTime(new Date(hour.startsAt), timeZone)}</Mono>
                    <span className="min-w-0 flex-1 truncate font-normal">
                      {clockWords(hour, view) ?? say(lang, { en: "No clock", nl: "Geen klok" })}
                    </span>
                    {standing === "on_air" && <Badge>{say(lang, { en: "Now", nl: "Nu" })}</Badge>}
                    {toLook > 0 && (
                      <Badge tone="warning">
                        {toLook}
                        <span className="sr-only">{say(lang, { en: " to look at", nl: " na te kijken" })}</span>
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

/**
 * What is open in an hour's panel: the question before it is generated again, the form that
 * adds an item, or under one of its entries the form that replaces it, the form that moves it,
 * the question before it is taken out, or why the generator picked it.
 */
type Open = { what: "again" } | { what: "add" } | { what: OfEntry | "why"; id: string } | null;
/** What only who may change the hour opens under an entry. */
type OfEntry = "swap" | "move" | "out";

/** The table's columns, for a row that takes its whole width. */
const COLUMNS = 7;

/**
 * Which columns the plan shows goes by the room its own box has, not the window: beside the
 * sidebar and the hours a wide window leaves the plan less than a narrow one gives it alone.
 * The lengths show once there is room for them, the artists and the buttons get a column of
 * their own in a wider box (below that they stand under the title), the categories in the widest.
 */
const ROOMY = "hidden @md:table-cell";
const WIDE = "hidden @2xl:table-cell";
const WIDEST = "hidden @3xl:table-cell";

/** One hour: its figures, the hour as a strip, what to look at, and every entry in order. */
function Hour({
  station,
  hour,
  view,
  notes,
  inLog,
  now,
}: {
  station: Station;
  hour: ScheduleHour;
  view: Schedule;
  notes: readonly string[];
  /** The same hour in the play log's address. */
  inLog: { day: string | undefined; hour: number | string };
  now: Date;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const [open, setOpen] = useState<Open>(null);
  const again = useChange(station, () => regenerateHour(api, home.org.id, station.id, hour.id));
  const hold = useEntryChange(station);
  const out = useSent(station, (id: string) => takeOutEntry(api, home.org.id, station.id, id));
  const entries = new Map(hour.entries.map((entry) => [entry.id, entry]));
  const start = (next: Open) => {
    // What the API said to the last change is about that change.
    if (again.isError) again.reset();
    if (hold.isError) hold.reset();
    if (out.isError) out.reset();
    setOpen(next);
  };
  const busy = again.isPending || hold.isPending || out.isPending;
  const timeZone = station.timezone;
  const span = hourSpanWords(hour, timeZone);
  const standing = hourStanding(hour, now.getTime());
  const stats = hourStats(hour, view);
  const rows = planRows(hour, view, lang);
  const clock = clockWords(hour, view);
  const about = [
    clock === null
      ? say(lang, { en: "No clock", nl: "Geen klok" })
      : say(lang, { en: `Clock ${clock}`, nl: `Klok ${clock}` }),
    longDayWords(hour.day, lang),
  ];
  const may = station.permissions.includes(EDIT) && standing === "ahead";
  // An hour that went on air while a question or a form was open takes it along, and so does
  // an entry that somebody else took out of the hour meanwhile.
  const asking = may && open?.what === "again";
  const adding = may && open?.what === "add";
  const under = open !== null && "id" in open ? { what: open.what, entry: entries.get(open.id) ?? null } : null;
  const heldFor = may && under !== null && under.what !== "why" ? under.what : null;
  const held = heldFor === null ? null : (under?.entry ?? null);
  // Why a pick is there is for everyone who sees the hour, whenever it plays.
  const asked =
    under !== null && under.what === "why" && under.entry !== null && isPicked(under.entry) ? under.entry : null;
  return (
    <Panel
      title={
        <>
          {span} <span className="ml-2 font-normal text-text-muted">{about.join(" · ")}</span>
        </>
      }
      actions={
        may && (
          <span className="flex flex-wrap justify-end gap-2">
            {!adding && (
              <Button size="sm" disabled={busy} onClick={() => start({ what: "add" })}>
                {say(lang, { en: "Add item", nl: "Item toevoegen" })}
              </Button>
            )}
            {!asking && (
              <Button size="sm" disabled={busy} onClick={() => start({ what: "again" })}>
                {say(lang, { en: "Regenerate hour", nl: "Uur opnieuw genereren" })}
              </Button>
            )}
          </span>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: `The hour ${span}`, nl: `Het uur ${span}` })}
    >
      {asking && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <p className="m-0">
            {say(lang, { en: `Regenerate ${span}?`, nl: `${span} opnieuw genereren?` })} {againSaying(lang)}
          </p>
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={again.isPending}
              onClick={() => again.mutate(undefined, { onSettled: () => setOpen(null) })}
            >
              {again.isPending
                ? say(lang, { en: "Regenerating…", nl: "Opnieuw genereren…" })
                : say(lang, { en: "Regenerate", nl: "Opnieuw genereren" })}
            </Button>
            <Button size="sm" disabled={again.isPending} onClick={() => setOpen(null)}>
              {say(lang, { en: "Keep it as it is", nl: "Laat het zoals het is" })}
            </Button>
          </div>
        </div>
      )}
      {adding && (
        <div className="border-b border-line">
          <AddEntry station={station} hour={hour} rows={rows} onDone={() => setOpen(null)} />
        </div>
      )}
      {again.isError && (
        <div className="border-b border-line p-4">
          <Alert tone="error" title={errorWords(again.error, lang)} />
        </div>
      )}
      {hold.isError && (
        <div className="border-b border-line p-4">
          <Alert tone="error" title={issueWords(hold.error, "") ?? errorWords(hold.error, lang)} />
        </div>
      )}
      {standing !== "ahead" && (
        <p className="m-0 border-b border-line p-4 text-text-secondary">
          {standing === "on_air" ? (
            <>
              {say(lang, {
                en: "This hour is on air and stays as it is planned.",
                nl: "Dit uur is op antenne en blijft zoals het gepland is.",
              })}{" "}
              <Link to="/o/$org/s/$station/on-air" params={params}>
                {say(lang, { en: "On air", nl: "Op antenne" })}
              </Link>{" "}
              {say(lang, { en: "shows what the box plays of it.", nl: "toont wat de box ervan speelt." })}
            </>
          ) : (
            <>
              {say(lang, {
                en: "This hour is over. This is how it was planned, not what was played:",
                nl: "Dit uur is voorbij. Zo was het gepland, niet wat gespeeld werd:",
              })}{" "}
              <Link to="/o/$org/s/$station/log" params={params} search={inLog}>
                {say(lang, { en: "the log", nl: "het logboek" })}
              </Link>{" "}
              {say(lang, { en: "has that.", nl: "heeft dat." })}
            </>
          )}
        </p>
      )}
      <Stats className="border-b border-line">
        <Stat
          label={say(lang, { en: "Filled", nl: "Gevuld" })}
          value={lengthWords(stats.filledMs)}
          note={filledWords(stats, lang)}
        />
        <Stat
          label={say(lang, { en: "Music", nl: "Muziek" })}
          value={lengthWords(stats.music.ms)}
          note={say(lang, {
            en: counted(stats.music.count, "song", "songs"),
            nl: counted(stats.music.count, "nummer", "nummers"),
          })}
        />
        <Stat
          label={say(lang, { en: "Ad breaks", nl: "Reclameblokken" })}
          value={lengthWords(stats.breaks.ms)}
          note={say(lang, {
            en: counted(stats.breaks.count, "ad break", "ad breaks"),
            nl: counted(stats.breaks.count, "reclameblok", "reclameblokken"),
          })}
        />
        <Stat
          label={say(lang, { en: "Bulletins", nl: "Bulletins" })}
          value={lengthWords(stats.bulletins.ms)}
          note={say(lang, {
            en: counted(stats.bulletins.count, "bulletin", "bulletins"),
            nl: counted(stats.bulletins.count, "bulletin", "bulletins"),
          })}
        />
        {stats.picks.count > 0 && (
          <Stat
            label={say(lang, { en: "Rule checks", nl: "Regelcontroles" })}
            value={`${stats.picks.met} / ${stats.picks.count}`}
            note={say(lang, { en: "passed", nl: "geslaagd" })}
          />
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
              aria-label={say(lang, { en: "To look at in this hour", nl: "Na te kijken in dit uur" })}
            >
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState title={say(lang, { en: "Nothing is planned in this hour", nl: "In dit uur is niets gepland" })}>
          {say(lang, {
            en: "A box with nothing planned plays its emergency list, so the station is not silent.",
            nl: "Een box zonder planning speelt zijn noodlijst, zodat de zender niet stil valt.",
          })}
        </EmptyState>
      ) : (
        <>
          <div className="@container relative overflow-x-auto">
            <Table aria-label={say(lang, { en: `The plan of ${span}`, nl: `De planning van ${span}` })}>
              <thead>
                <tr>
                  <HeadCell>{say(lang, { en: "Start", nl: "Start" })}</HeadCell>
                  <HeadCell>{say(lang, { en: "Title", nl: "Titel" })}</HeadCell>
                  <HeadCell className={WIDE}>{say(lang, { en: "Artist", nl: "Artiest" })}</HeadCell>
                  <HeadCell className={WIDEST}>{say(lang, { en: "Category", nl: "Categorie" })}</HeadCell>
                  <HeadCell align="right" className={ROOMY}>
                    {say(lang, { en: "Length", nl: "Duur" })}
                  </HeadCell>
                  <HeadCell>{say(lang, { en: "Checks", nl: "Controles" })}</HeadCell>
                  {may && (
                    <HeadCell className={WIDE}>
                      <span className="sr-only">{say(lang, { en: "Change", nl: "Wijzigen" })}</span>
                    </HeadCell>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const entry = entries.get(row.id);
                  const said = entrySaid(row, rows, timeZone, lang);
                  const mine = held !== null && held.id === row.id ? heldFor : null;
                  const why = asked !== null && asked.id === row.id ? asked : null;
                  return (
                    <Fragment key={row.id}>
                      <PlanLine
                        row={row}
                        over={standing === "over"}
                        timeZone={timeZone}
                        open={mine}
                        why={
                          entry !== undefined && isPicked(entry)
                            ? {
                                said,
                                open: why !== null,
                                onToggle: () => start(why === null ? { what: "why", id: row.id } : null),
                              }
                            : undefined
                        }
                        does={
                          may && entry !== undefined
                            ? {
                                acts: entryActsOf(entry, hour.entries.length - 1),
                                said,
                                busy,
                                onSwap: () => start({ what: "swap", id: row.id }),
                                onMove: () => start({ what: "move", id: row.id }),
                                onOut: () => start({ what: "out", id: row.id }),
                                onLock: (locked) => {
                                  start(null);
                                  hold.mutate({ id: row.id, change: { locked } });
                                },
                              }
                            : undefined
                        }
                      />
                      {held !== null && mine !== null && (
                        <Row>
                          <Cell colSpan={COLUMNS} className="bg-subtle p-0">
                            {/* A table wider than its box scrolls sideways; the form stays as wide as the box, in sight. */}
                            <div className="sticky left-0 max-w-[100cqw]">
                              {mine === "swap" ? (
                                <SwapEntry
                                  station={station}
                                  hour={hour}
                                  entry={held}
                                  said={said}
                                  onDone={() => setOpen(null)}
                                />
                              ) : mine === "move" ? (
                                <MoveEntry
                                  station={station}
                                  hour={hour}
                                  rows={rows}
                                  entry={held}
                                  said={said}
                                  onDone={() => setOpen(null)}
                                />
                              ) : (
                                <div className="flex max-w-170 flex-col gap-3 p-4">
                                  {out.isError && <Alert tone="error" title={errorWords(out.error, lang)} />}
                                  <Ask
                                    asked={takeOutAsked(said, held, hour, lang)}
                                    busy={out.isPending}
                                    onYes={() => out.mutate(held.id, { onSuccess: () => setOpen(null) })}
                                    onNo={() => start(null)}
                                  />
                                </div>
                              )}
                            </div>
                          </Cell>
                        </Row>
                      )}
                      {why !== null && (
                        <Row>
                          <Cell colSpan={COLUMNS} className="bg-subtle p-0">
                            <div className="sticky left-0 max-w-[100cqw]">
                              <WhyPick
                                entry={why}
                                view={view}
                                timeZone={timeZone}
                                said={said}
                                onClose={() => setOpen(null)}
                              />
                            </div>
                          </Cell>
                        </Row>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </Table>
          </div>
          {may && (
            <p className="m-0 border-t border-line px-4 py-3 text-label font-normal text-text-muted">
              {changingNote(lang)}
            </p>
          )}
          {stats.reserve > 0 && (
            <p className="m-0 border-t border-line px-4 py-3 text-label font-normal text-text-muted">
              {say(lang, {
                en: `${counted(stats.reserve, "entry stands", "entries stand")} in reserve: the box plays from them only when the hour runs short.`,
                nl: `${counted(stats.reserve, "onderdeel staat", "onderdelen staan")} in reserve: de box speelt ze alleen als het uur te kort is.`,
              })}
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

/** The button of a pick that opens and closes why it is there. */
interface EntryWhy {
  /** What the entry goes by on its button. */
  said: string;
  open: boolean;
  onToggle: () => void;
}

/** What who may change the hour can do to one of its entries. */
interface EntryDoes {
  acts: EntryActs;
  /** What the entry goes by on its buttons. */
  said: string;
  busy: boolean;
  onSwap: () => void;
  onMove: () => void;
  onOut: () => void;
  onLock: (locked: boolean) => void;
}

function PlanLine({
  row,
  over,
  timeZone,
  open = null,
  does,
  why,
}: {
  row: PlanRow;
  over: boolean;
  timeZone: string;
  /** What is open under it: a form, or the question before it is taken out. */
  open?: OfEntry | null;
  does?: EntryDoes | undefined;
  /** For a pick of the generator: the button that says why it is there. */
  why?: EntryWhy | undefined;
}) {
  const lang = useLang();
  const mark = markOf(row.content);
  const swapping = open === "swap";
  const chosen = open !== null || why?.open === true;
  return (
    <Row state={chosen ? "selected" : over || row.startsAt === null ? "past" : undefined}>
      <Cell>{row.startsAt !== null && <Mono>{toTheSecond(row.startsAt, timeZone)}</Mono>}</Cell>
      <Cell>
        <span className="flex items-center gap-2">
          {mark !== null && <ContentMark type={mark} />}
          <span className="flex min-w-0 flex-col">
            <span className="wrap-anywhere">{row.title}</span>
            {row.artists !== null && (
              <span className="text-label font-normal text-text-muted @2xl:hidden">{row.artists}</span>
            )}
            {/* A narrow box has no room for a column of buttons: there they stand under the title. */}
            {does !== undefined && <EntryButtons does={does} swapping={swapping} className="pt-1 pb-2 @2xl:hidden" />}
          </span>
        </span>
      </Cell>
      <Cell className={WIDE}>{row.artists}</Cell>
      <Cell className={WIDEST}>{row.category}</Cell>
      <Cell align="right" className={ROOMY}>
        {row.lengthMs > 0 && <Mono>{lengthWords(row.lengthMs)}</Mono>}
      </Cell>
      <Cell>
        <span className="flex flex-wrap items-center gap-1 py-1">
          {row.checks.map((check) => (
            <Badge key={check.word} tone={check.tone}>
              {check.word}
            </Badge>
          ))}
          {why !== undefined && (
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={why.open}
              aria-label={say(lang, { en: `Why ${why.said}`, nl: `Waarom ${why.said}` })}
              onClick={why.onToggle}
            >
              {say(lang, { en: "Why", nl: "Waarom" })}
            </Button>
          )}
        </span>
      </Cell>
      {does !== undefined && (
        <Cell align="right" className={WIDE}>
          <EntryButtons does={does} swapping={swapping} className="justify-end" />
        </Cell>
      )}
    </Row>
  );
}

/**
 * What may be done to one entry: "Replace" as a button, the rest in a menu beside it. An entry
 * whose replacing form is open has no button to open it.
 */
function EntryButtons({ does, swapping, className }: { does: EntryDoes; swapping: boolean; className: string }) {
  const lang = useLang();
  const { acts } = does;
  const lock = acts.lock;
  const replace = acts.replace && !swapping;
  const more = acts.move || lock !== null || acts.out;
  if (!replace && !more) return null;
  return (
    <span className={`flex gap-2 ${className}`}>
      {replace && (
        <Button
          size="sm"
          disabled={does.busy}
          aria-label={say(lang, { en: `Replace ${does.said}`, nl: `${does.said} vervangen` })}
          onClick={does.onSwap}
        >
          {say(lang, { en: "Replace", nl: "Vervangen" })}
        </Button>
      )}
      {more && (
        <Menu>
          <MenuTrigger asChild>
            <Button
              size="sm"
              disabled={does.busy}
              aria-label={say(lang, { en: `More for ${does.said}`, nl: `Meer voor ${does.said}` })}
            >
              {say(lang, { en: "More", nl: "Meer" })}
            </Button>
          </MenuTrigger>
          <MenuContent
            align="end"
            aria-label={say(lang, { en: `More for ${does.said}`, nl: `Meer voor ${does.said}` })}
          >
            {acts.move && <MenuItem onSelect={does.onMove}>{say(lang, { en: "Move", nl: "Verplaatsen" })}</MenuItem>}
            {lock !== null && <MenuItem onSelect={() => does.onLock(lock === "lock")}>{lockWord(lock, lang)}</MenuItem>}
            {acts.out && <MenuItem onSelect={does.onOut}>{say(lang, { en: "Take out", nl: "Weghalen" })}</MenuItem>}
          </MenuContent>
        </Menu>
      )}
    </span>
  );
}

/**
 * Why the generator picked this item for its slot, as it recorded it then: what it was picked
 * from, its turn in the rotation, what was passed over and what would have played otherwise.
 */
function WhyPick({
  entry,
  view,
  timeZone,
  said,
  onClose,
}: {
  entry: Picked;
  view: Schedule;
  timeZone: string;
  /** What the entry goes by on its buttons. */
  said: string;
  onClose: () => void;
}) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const words = whyWords(entry, view, timeZone, lang);
  return (
    <section
      className="flex max-w-170 flex-col gap-4 p-4"
      aria-label={say(lang, { en: `Why ${said}`, nl: `Waarom ${said}` })}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="m-0 text-body font-semibold">{whyTitle(entry, view, lang)}</h3>
          <p className="m-0 wrap-anywhere text-text-secondary">{words.said}</p>
        </div>
        <Button size="sm" onClick={onClose}>
          {say(lang, { en: "Close", nl: "Sluiten" })}
        </Button>
      </div>
      <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2">
        {words.facts.map((fact) => (
          <Fragment key={fact.label}>
            <dt className="text-text-secondary">{fact.label}</dt>
            <dd className="m-0 min-w-0 wrap-anywhere">{fact.text}</dd>
          </Fragment>
        ))}
      </dl>
      {words.passedOver.length > 0 && (
        <WhyOthers
          title={say(lang, { en: "Passed over", nl: "Overgeslagen" })}
          note={say(lang, {
            en: "These had rested longer. A rule stopped each of them.",
            nl: "Die hadden langer gerust. Een regel hield elk ervan tegen.",
          })}
          others={words.passedOver}
          more={words.passedOverMore}
        />
      )}
      {words.nextInLine.length > 0 && (
        <WhyOthers
          title={say(lang, { en: "Next in line", nl: "Volgende in de rij" })}
          note={say(lang, { en: "These would have played otherwise.", nl: "Die hadden anders gespeeld." })}
          others={words.nextInLine}
          more={null}
        />
      )}
      <p className="m-0 text-label font-normal text-text-muted">
        {whyNote(lang)}{" "}
        {say(lang, {
          en: "What the generator goes by is on the",
          nl: "Waar de generator zich aan houdt, staat op de pagina",
        })}{" "}
        <Link to="/o/$org/s/$station/rules" params={params}>
          {say(lang, { en: "Rules", nl: "Regels" })}
        </Link>
        {say(lang, { en: " page.", nl: "." })}
      </p>
    </section>
  );
}

/** The other items a pick's record names, in its order. */
function WhyOthers({
  title,
  note,
  others,
  more,
}: {
  title: string;
  note: string;
  others: readonly WhyOther[];
  /** "and 3 more", when the record lists fewer than there were. */
  more: string | null;
}) {
  return (
    <div className="flex flex-col gap-1">
      <h4 className="m-0 text-body font-medium">{title}</h4>
      <p className="m-0 text-text-secondary">{note}</p>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-4" aria-label={title}>
        {others.map((other) => (
          <li key={other.id} className="wrap-anywhere">
            {other.said}
            {other.stopped !== null && <span className="text-text-muted"> · {other.stopped}</span>}
          </li>
        ))}
        {more !== null && <li className="text-text-muted">{more}</li>}
      </ul>
    </div>
  );
}

/** What of an hour the forms that place an item in it read. */
type PlaceRows = readonly Pick<PlanRow, "id" | "title" | "startsAt">[];

/** The form that adds an item of the library to an hour, after one of its entries. */
function AddEntry({
  station,
  hour,
  rows,
  onDone,
}: {
  station: Station;
  hour: ScheduleHour;
  rows: PlaceRows;
  onDone: () => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const add = useSent(station, (body: EntryAdd) => addEntry(api, home.org.id, station.id, hour.id, body));
  const timeZone = station.timezone;
  const places = placeChoices(hour, rows, timeZone, lang);
  const [typed, setTyped] = useState<TypedAdd>(() => blankAdd(places));
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // What is typed next is the search.
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
  }, []);
  const problems = addProblems(typed, places, lang);
  const notes = addNotes(typed, hour, timeZone, lang);
  const comes = addSaid(typed, hour, timeZone, lang);
  const span = hourSpanWords(hour, timeZone);
  const set = (next: TypedAdd) => {
    // What the API said to the last try is about that try.
    if (add.isError) add.reset();
    setTyped(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const body = addOf(typed, places);
    if (body === null) return;
    add.mutate(body, { onSuccess: onDone });
  };
  const item = typed.item;
  return (
    <form
      ref={form}
      className="flex max-w-170 flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Add an item to ${span}`, nl: `Een item toevoegen aan ${span}` })}
    >
      <p className="m-0 font-semibold">
        {say(lang, {
          en: say(lang, { en: `Add an item to ${span}`, nl: `Een item toevoegen aan ${span}` }),
          nl: `Een item toevoegen aan ${span}`,
        })}
      </p>
      <div className="flex flex-col gap-2">
        <ItemPicker
          label={say(lang, { en: "Item", nl: "Item" })}
          hint={say(lang, {
            en: "Type a few letters of its title, an artist or its code. Any item of the library can be added.",
            nl: "Typ een paar letters van de titel, een artiest of de code. Elk item van de bibliotheek kan toegevoegd worden.",
          })}
          picked={
            item === null
              ? null
              : { title: item.title, artists: item.artists, kind: item.kind, lengthMs: item.lengthMs }
          }
          // Before the form is sent only what is wrong with the chosen item shows, as soon as it is chosen.
          error={tried || item !== null ? problems.item : undefined}
          onPick={(found) => set({ ...typed, item: swapItemOf(found) })}
        />
        {notes.length > 0 && (
          <Alert tone="warning" quiet title={notes[0]}>
            {notes.length > 1 ? notes.slice(1).join(" ") : undefined}
          </Alert>
        )}
      </div>
      <div className="flex flex-col gap-2">
        {/* An hour with one place has nothing to choose. */}
        {places.length > 1 && (
          <SelectField
            label={say(lang, { en: "Comes after", nl: "Komt na" })}
            hint={say(lang, {
              en: "The entry of this hour it follows. What stands after it starts later, up to the next fixed start.",
              nl: "Het onderdeel van dit uur dat het volgt. Wat erna staat, begint later, tot aan de volgende vaste start.",
            })}
            error={tried || typed.place !== "" ? problems.place : undefined}
            value={typed.place}
            onChange={(event) => set({ ...typed, place: event.target.value })}
          >
            <option value="">{say(lang, { en: "Choose an entry", nl: "Kies een onderdeel" })}</option>
            {places.map((place) => (
              <option key={place.value} value={place.value}>
                {place.label}
              </option>
            ))}
          </SelectField>
        )}
        {comes.length > 0 && <p className="m-0 text-text-secondary">{comes.join(" ")}</p>}
      </div>
      {add.isError && (
        <Alert
          tone="error"
          title={issueWords(add.error, "itemId") ?? issueWords(add.error, "after") ?? errorWords(add.error, lang)}
        />
      )}
      <p className="m-0 text-label text-text-muted">{addSaying(lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={add.isPending || add.isSuccess}>
          {addWords(add.isPending, lang)}
        </Button>
        <Button disabled={add.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}

/** The form that moves an entry to another place in its hour. */
function MoveEntry({
  station,
  hour,
  rows,
  entry,
  said,
  onDone,
}: {
  station: Station;
  hour: ScheduleHour;
  rows: PlaceRows;
  entry: ScheduleEntry;
  said: string;
  onDone: () => void;
}) {
  const lang = useLang();
  const change = useEntryChange(station);
  const timeZone = station.timezone;
  const places = placeChoices(hour, rows, timeZone, lang, entry.id);
  // It opens on the place the entry has: nothing moves until another is chosen.
  const [place, setPlace] = useState(() => standsAfter(hour, entry.id));
  const problem = moveProblem(place, places, lang);
  const comes = moveSaid(place, entry, hour, timeZone, lang);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem !== null) return;
    const body = moveOf(place, entry, hour, places);
    // The place it has is no move: nothing is sent.
    if (body === null) onDone();
    else change.mutate({ id: entry.id, change: body }, { onSuccess: onDone });
  };
  return (
    <form
      className="flex max-w-170 flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Move ${said}`, nl: `${said} verplaatsen` })}
    >
      <p className="m-0 font-semibold">
        {say(lang, { en: say(lang, { en: `Move ${said}`, nl: `${said} verplaatsen` }), nl: `${said} verplaatsen` })}
      </p>
      <div className="flex flex-col gap-2">
        <SelectField
          label={say(lang, { en: "Comes after", nl: "Komt na" })}
          hint={say(lang, {
            en: "The entry of this hour it follows. An entry with a fixed start keeps its time, whatever stands before it.",
            nl: "Het onderdeel van dit uur dat het volgt. Een onderdeel met een vaste start houdt zijn tijd, wat er ook voor staat.",
          })}
          error={problem ?? undefined}
          value={place}
          onChange={(event) => {
            // What the API said to the last try is about that try.
            if (change.isError) change.reset();
            setPlace(event.target.value);
          }}
        >
          {places.map((one) => (
            <option key={one.value} value={one.value}>
              {one.label}
            </option>
          ))}
        </SelectField>
        {comes.length > 0 && <p className="m-0 text-text-secondary">{comes.join(" ")}</p>}
      </div>
      {change.isError && (
        <Alert
          tone="error"
          title={issueWords(change.error, "after") ?? issueWords(change.error, "") ?? errorWords(change.error, lang)}
        />
      )}
      <p className="m-0 text-label text-text-muted">{moveSaying(entry, lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={change.isPending || change.isSuccess}>
          {moveWords(change.isPending, lang)}
        </Button>
        <Button disabled={change.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it where it is", nl: "Laat het waar het staat" })}
        </Button>
      </div>
    </form>
  );
}

/** The form that puts another item of the library in an entry's place. */
function SwapEntry({
  station,
  hour,
  entry,
  said,
  onDone,
}: {
  station: Station;
  hour: ScheduleHour;
  entry: ScheduleEntry;
  said: string;
  onDone: () => void;
}) {
  const lang = useLang();
  const change = useEntryChange(station);
  const [item, setItem] = useState<SwapItem | null>(null);
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // The form opens under the entry somebody chose, far from the top of the page: what is typed
  // next is the search.
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
  }, []);
  const problem = swapProblem(item, entry, lang);
  const notes = swapNotes(item, entry, hour, station.timezone, lang);
  const length = swapLengthNote(item, entry, lang);
  const pick = (found: LibraryItem) => {
    // What the API said to the last try is about that try.
    if (change.isError) change.reset();
    setItem(swapItemOf(found));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const body = swapOf(item, entry);
    if (body === null) return;
    change.mutate({ id: entry.id, change: body }, { onSuccess: onDone });
  };
  return (
    <form
      ref={form}
      className="flex max-w-170 flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Replace ${said}`, nl: `${said} vervangen` })}
    >
      <p className="m-0 font-semibold">
        {say(lang, { en: say(lang, { en: `Replace ${said}`, nl: `${said} vervangen` }), nl: `${said} vervangen` })}
      </p>
      <div className="flex flex-col gap-2">
        <ItemPicker
          label={say(lang, { en: "Item", nl: "Item" })}
          hint={say(lang, {
            en: "Type a few letters of its title, an artist or its code. Any item of the library can stand here.",
            nl: "Typ een paar letters van de titel, een artiest of de code. Elk item van de bibliotheek kan hier staan.",
          })}
          picked={
            item === null
              ? null
              : { title: item.title, artists: item.artists, kind: item.kind, lengthMs: item.lengthMs }
          }
          // Before the form is sent only what is wrong with the chosen item shows, as soon as it is chosen.
          error={tried || item !== null ? (problem ?? undefined) : undefined}
          onPick={pick}
        />
        {notes.length > 0 && (
          <Alert tone="warning" quiet title={notes[0]}>
            {notes.length > 1 ? notes.slice(1).join(" ") : undefined}
          </Alert>
        )}
        {length !== null && <p className="m-0 text-label text-text-muted">{length}</p>}
      </div>
      {change.isError && (
        <Alert
          tone="error"
          title={issueWords(change.error, "itemId") ?? issueWords(change.error, "") ?? errorWords(change.error, lang)}
        />
      )}
      <p className="m-0 text-label text-text-muted">{swapSaying(lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={change.isPending || change.isSuccess}>
          {swapWords(change.isPending, lang)}
        </Button>
        <Button disabled={change.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}
