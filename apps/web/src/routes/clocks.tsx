import { useMutation, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link, Outlet, createRoute, useNavigate } from "@tanstack/react-router";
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
  Tab,
  Table,
  Tabs,
} from "@tinbox/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { saveClock, type Clock, type Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { programmeQuery } from "../app/queries.ts";
import { awayWords } from "../lib/clock-form-words.ts";
import {
  chosenClock,
  clockNotes,
  clockParts,
  clockRows,
  clockStats,
  hoursWithoutClock,
  pastTheHour,
  playsWords,
  rowLengthWords,
  runWords,
  specialDayRows,
  templateUseWords,
  templateWords,
  weekDays,
  weekTable,
  type ClockRow,
  type Run,
} from "../lib/clock-words.ts";
import { markOf } from "../lib/on-air-words.ts";
import { counted, errorWords } from "../lib/words.ts";
import { ClockEditor, EDIT_CLOCKS, useProgrammeChanged } from "./clock-form.tsx";
import { ClockFigures } from "./clock-sketch.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What a station sounds like, hour by hour.
 *
 *   .../clocks?clock=    the station's clocks, and one of them place by place, laid out in the hour
 *   .../clocks/new       a new clock, for who may change the programming
 *   .../clocks/week      which clock plays in which hour of the week, the days and the special days
 *
 * A clock is a recipe: its slots have no songs yet. The screen lays it out as the generator
 * would, with the usual length of what each slot picks from (`clockRows`). Everyone who sees
 * the station reads these; who holds `programming.edit` there makes a clock, changes one and
 * puts one away (`clock-form.tsx`).
 */
export const clocksRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "clocks",
  component: Outlet,
});

/** The address names the clock that is open: `?clock=clk_...`. Anything else in it is not asked for. */
const Search = z.object({ clock: z.string().optional().catch(undefined) });

export const clocksListRoute = createRoute({
  getParentRoute: () => clocksRoute,
  path: "/",
  validateSearch: (search) => Search.parse(search),
  component: ClocksScreen,
});

export const clocksWeekRoute = createRoute({
  getParentRoute: () => clocksRoute,
  path: "week",
  component: WeekScreen,
});

/** A clock is named in the address by `?clock=`, so "new" is nobody's name. */
export const clocksNewRoute = createRoute({
  getParentRoute: () => clocksRoute,
  path: "new",
  component: NewClockScreen,
});

const CLOCKS = "/o/$org/s/$station/clocks";
const WEEK = "/o/$org/s/$station/clocks/week";
const NEW_CLOCK = "/o/$org/s/$station/clocks/new";

/** The Clocks tab is the page that shows whichever clock is open, and not on the week's page. */
const ANY_CLOCK = { exact: true, includeSearch: false } as const;

/** The two pages, side by side. */
function Pages({ programme }: { programme: Programme | undefined }) {
  const params = stationRoute.useParams();
  return (
    <Tabs aria-label="Clocks and the week">
      <Tab asChild>
        <Link to={CLOCKS} params={params} activeOptions={ANY_CLOCK}>
          Clocks
          {programme !== undefined && <Mono className="font-normal text-text-muted">{programme.clocks.length}</Mono>}
        </Link>
      </Tab>
      <Tab asChild>
        <Link to={WEEK} params={params}>
          Week
        </Link>
      </Tab>
    </Tabs>
  );
}

/** What shows while the programme is on its way, or when it did not come. */
function Reading({
  asked,
  children,
}: {
  asked: UseQueryResult<Programme>;
  children: (programme: Programme) => ReactNode;
}) {
  if (asked.data === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error)} />
    ) : (
      <p className="m-0 text-text-muted">Reading the clocks…</p>
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert tone="warning" title="The clocks could not be read just now">
          What shows here may have changed since. {errorWords(asked.error)}
        </Alert>
      )}
      {children(asked.data)}
    </>
  );
}

function ClocksScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = clocksListRoute.useSearch();
  const params = stationRoute.useParams();
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;
  const may = station.permissions.includes(EDIT_CLOCKS);
  return (
    <StationScreen station={station} steps={["Clocks"]}>
      <Pages programme={asked.data} />
      <Reading asked={asked}>
        {(programme) => {
          const chosen = chosenClock(programme.clocks, search.clock);
          if (chosen === null) {
            return (
              <Panel>
                <EmptyState
                  title="This station has no clocks yet"
                  action={
                    may ? (
                      <Button asChild variant="primary">
                        <Link to={NEW_CLOCK} params={params}>
                          New clock
                        </Link>
                      </Button>
                    ) : undefined
                  }
                >
                  A clock says what an hour holds: the news on the hour, the breaks, and the slots that are filled with
                  songs. Clocks come in with the import from the system the station ran on
                  {may ? ", or are made here." : "."}
                </EmptyState>
              </Panel>
            );
          }
          return (
            <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
              <ClockList programme={programme} chosen={chosen.id} may={may} />
              <OneClock key={chosen.id} stationId={station.id} clock={chosen} programme={programme} may={may} />
            </div>
          );
        }}
      </Reading>
    </StationScreen>
  );
}

/** The station's clocks, to choose one from. */
function ClockList({ programme, chosen, may }: { programme: Programme; chosen: string; may: boolean }) {
  const params = stationRoute.useParams();
  const list = useRef<HTMLDivElement>(null);
  // On a narrow screen the list is a few rows high and scrolls: the clock that is open is brought
  // into it. Only the list moves, never the page.
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-clock="${chosen}"]`);
    if (!box || !row || box.scrollHeight <= box.clientHeight) return;
    box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
  }, [chosen]);
  return (
    <Panel
      title="Clocks"
      actions={
        may ? (
          <Button asChild size="sm">
            <Link to={NEW_CLOCK} params={params}>
              New clock
            </Link>
          </Button>
        ) : (
          <Mono className="text-text-muted">{programme.clocks.length}</Mono>
        )
      }
      padded={false}
      className="min-w-0"
    >
      <div ref={list} className="relative max-lg:max-h-58 max-lg:overflow-y-auto">
        <nav aria-label="Clocks of the station">
          <ChoiceList>
            {programme.clocks.map((clock) => {
              const rows = clockRows(clock, programme);
              const toLook = clockNotes(clock, rows, programme).length;
              return (
                <Choice key={clock.id} asChild chosen={clock.id === chosen}>
                  <Link to={CLOCKS} params={params} search={{ clock: clock.id }} data-clock={clock.id}>
                    <span className="flex min-w-0 flex-1 flex-col py-2">
                      <span className="truncate">{clock.name}</span>
                      <span className="text-label font-normal text-text-muted">
                        {clock.archived ? "Put away" : playsWords(clock.id, programme)}
                      </span>
                    </span>
                    {toLook > 0 && (
                      <Badge tone="warning">
                        {toLook}
                        <span className="sr-only"> to look at</span>
                      </Badge>
                    )}
                    <HourBar compact className="w-13 flex-none" parts={clockParts(rows)} />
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

/** What is open in a clock's panel besides the clock: its form, or the question before it is put away. */
type Open = "change" | "away";

/** One clock: its figures, the hour as a strip, what to look at, and every place in order. */
function OneClock({
  stationId,
  clock,
  programme,
  may,
}: {
  stationId: string;
  clock: Clock;
  programme: Programme;
  /** The person may change the station's programming. */
  may: boolean;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  const [open, setOpen] = useState<Open | null>(null);
  // Putting a clock away saves it whole, as it is read now, with only that changed.
  const away = useMutation({
    mutationFn: () =>
      saveClock(api, home.org.id, stationId, clock.id, {
        name: clock.name,
        elements: clock.elements,
        archived: !clock.archived,
      }),
    onSuccess: async () => {
      await changed();
      setOpen(null);
    },
  });
  const rows = clockRows(clock, programme);
  const stats = clockStats(rows, clock);
  const about = [playsWords(clock.id, programme), counted(clock.elements.length, "place", "places")];
  const leave = () => {
    away.reset();
    setOpen(null);
  };
  return (
    <Panel
      title={
        <>
          {clock.name} <span className="ml-2 font-normal text-text-muted">{about.join(" · ")}</span>
        </>
      }
      actions={
        <>
          {clock.archived && <Badge>Put away</Badge>}
          {may && open === null && (
            <>
              <Button size="sm" onClick={() => setOpen("change")}>
                Change
              </Button>
              <Button size="sm" onClick={() => setOpen("away")}>
                {clock.archived ? "Bring back" : "Put away"}
              </Button>
            </>
          )}
        </>
      }
      padded={false}
      className="min-w-0"
      aria-label={`The clock ${clock.name}`}
    >
      {open === "change" ? (
        <ClockEditor stationId={stationId} clock={clock} programme={programme} onDone={() => setOpen(null)} />
      ) : (
        <>
          {open === "away" && (
            <div className="flex flex-col gap-3 border-b border-line p-4">
              <Ask asked={awayWords(clock, programme)} busy={away.isPending} onYes={() => away.mutate()} onNo={leave} />
              {away.isError && <Alert tone="error" title={errorWords(away.error)} />}
            </div>
          )}
          {clock.archived && (
            <p className="m-0 border-b border-line p-4 text-text-secondary">
              This clock is put away. Hours that were planned with it keep their plan; a day should not name it any
              more.
            </p>
          )}
          <ClockFigures clock={clock} rows={rows} names={programme} />
          {rows.length > 0 && (
            <>
              <div className="overflow-x-auto">
                <Table aria-label={`The places of ${clock.name}`}>
                  <thead>
                    <tr>
                      <HeadCell align="right" className="max-sm:hidden">
                        Place
                      </HeadCell>
                      <HeadCell>Start</HeadCell>
                      <HeadCell>What plays</HeadCell>
                      <HeadCell align="right">Length</HeadCell>
                      <HeadCell>Timing</HeadCell>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <PlaceLine key={row.place} row={row} />
                    ))}
                  </tbody>
                </Table>
              </div>
              <p className="m-0 border-t border-line px-4 py-3 text-label font-normal text-text-muted">
                A sketch of the hour: a slot counts with the usual length of what it picks from (~), so the starts
                between two fixed ones are about right. A fixed start is to the second.
                {stats.reserve > 0 &&
                  ` ${counted(stats.reserve, "place stands", "places stand")} in reserve: they play only when the hour runs short.`}
              </p>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

function PlaceLine({ row }: { row: ClockRow }) {
  const mark = markOf(row.content);
  return (
    <Row state={row.offsetMs === null ? "past" : undefined}>
      <Cell align="right" className="max-sm:hidden">
        <Mono className="text-text-muted">{row.place}</Mono>
      </Cell>
      <Cell>
        {row.offsetMs !== null && (
          <Mono className={row.exact ? "font-semibold" : undefined}>{pastTheHour(row.offsetMs)}</Mono>
        )}
      </Cell>
      <Cell>
        <span className="flex items-center gap-2 py-1">
          {mark !== null && <ContentMark type={mark} />}
          <span className="flex min-w-0 flex-col">
            <span className="wrap-anywhere">{row.title}</span>
            {row.detail !== null && <span className="text-label font-normal text-text-muted">{row.detail}</span>}
          </span>
        </span>
      </Cell>
      <Cell align="right">
        <Mono>{rowLengthWords(row)}</Mono>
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

// ---------- A new clock ----------

/** A new clock, for who may change the station's programming; anybody else is told whose that is. */
function NewClockScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const navigate = useNavigate();
  const params = clocksNewRoute.useParams();
  const may = station?.permissions.includes(EDIT_CLOCKS) === true;
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null && may });
  if (station === null) return <NotFound />;
  const all = (
    <Link to={CLOCKS} params={params}>
      Clocks
    </Link>
  );
  return (
    <StationScreen station={station} steps={[all, "New clock"]}>
      {may ? (
        <Reading asked={asked}>
          {(programme) => (
            <Panel title="New clock" padded={false} className="min-w-0" aria-label="New clock">
              <p className="m-0 border-b border-line p-4 text-text-secondary">
                A clock says what an hour holds, place by place. Once it is made, a day of the week can name it for its
                hours; until then nothing plays it.
              </p>
              <ClockEditor
                stationId={station.id}
                programme={programme}
                onDone={(made) =>
                  void navigate({ to: CLOCKS, params, search: made === null ? {} : { clock: made.id } })
                }
              />
            </Panel>
          )}
        </Reading>
      ) : (
        <Panel title="New clock" padded={false}>
          <EmptyState
            title="Making clocks is not yours"
            action={
              <Button asChild>
                <Link to={CLOCKS} params={params}>
                  Open the clocks
                </Link>
              </Button>
            }
          >
            An admin or a programmer of this station makes and changes its clocks.
          </EmptyState>
        </Panel>
      )}
    </StationScreen>
  );
}

// ---------- The week ----------

function WeekScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;
  const all = (
    <Link to={CLOCKS} params={params}>
      Clocks
    </Link>
  );
  return (
    <StationScreen station={station} steps={[all, "Week"]}>
      <Pages programme={asked.data} />
      <Reading asked={asked}>
        {(programme) =>
          programme.dayTemplates.length === 0 ? (
            <Panel>
              <EmptyState title="No day is set up yet">
                A day says which clock plays in each of its hours, and the week says which day plays on Monday to
                Sunday. Both come in with the import from the system the station ran on.
              </EmptyState>
            </Panel>
          ) : (
            <>
              <Timetable programme={programme} />
              <Days programme={programme} />
              <SpecialDays programme={programme} />
            </>
          )
        }
      </Reading>
    </StationScreen>
  );
}

const twoDigits = (hour: number): string => String(hour).padStart(2, "0");

/** Monday to Sunday beside each other, the hours of the day below each other. */
function Timetable({ programme }: { programme: Programme }) {
  const days = weekDays(programme);
  const open = hoursWithoutClock(programme);
  return (
    <>
      {open > 0 && (
        <Alert
          tone="warning"
          quiet
          title={`${counted(open, "hour", "hours")} of the week ${open === 1 ? "has" : "have"} no clock`}
        >
          Nothing is planned in an hour without a clock: the box plays its emergency list then.
        </Alert>
      )}
      <Panel title="The week" padded={false} className="min-w-0" aria-label="The week">
        <div className="overflow-x-auto">
          <Table aria-label="Which clock plays in which hour of the week" className="min-w-180">
            <thead>
              <tr>
                <HeadCell>Hour</HeadCell>
                {days.map((day) => (
                  <HeadCell key={day.name} className="border-l border-line">
                    <span className="flex flex-col py-2">
                      <span className="text-text">
                        <span className="sm:hidden">{day.short}</span>
                        <span className="max-sm:hidden">{day.name}</span>
                      </span>
                      <span className="font-normal">{day.template?.name ?? "No day"}</span>
                    </span>
                  </HeadCell>
                ))}
              </tr>
            </thead>
            <tbody>
              {weekTable(days).map((row) => (
                <Row key={row.hour}>
                  <Cell>
                    <Mono className="text-text-muted">{twoDigits(row.hour)}:00</Mono>
                  </Cell>
                  {row.cells.map((cell) => (
                    <Cell
                      key={cell.weekday}
                      rowSpan={cell.hours}
                      // A run that reaches midnight ends on the table's last line, which has no rule under it.
                      className={`border-l border-line align-top ${row.hour + cell.hours === 24 ? "border-b-0" : ""}`}
                    >
                      <RunCell run={cell.run} programme={programme} />
                    </Cell>
                  ))}
                </Row>
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
    </>
  );
}

/** What one stretch of a day plays: the clock, as a link to it, and the hours it covers. */
function RunCell({ run, programme }: { run: Run | null; programme: Programme }) {
  const params = stationRoute.useParams();
  if (run === null) return <span className="flex py-2 text-text-muted">No day is set</span>;
  const clock = run.clockId === null ? undefined : programme.clocks.find((one) => one.id === run.clockId);
  return (
    <span className="flex flex-col py-2">
      {run.clockId === null ? (
        <span className="text-text-secondary">No clock</span>
      ) : clock === undefined ? (
        <span className="text-text-secondary">A clock that is gone</span>
      ) : (
        <Link to={CLOCKS} params={params} search={{ clock: clock.id }}>
          {clock.name}
        </Link>
      )}
      <Mono className="text-label text-text-muted">{runWords(run)}</Mono>
    </span>
  );
}

/** Every day template: when it plays and what its hours hold. */
function Days({ programme }: { programme: Programme }) {
  return (
    <Panel
      title="Days"
      actions={<Mono className="text-text-muted">{programme.dayTemplates.length}</Mono>}
      padded={false}
      className="min-w-0"
      aria-label="Days"
    >
      <div className="overflow-x-auto">
        <Table aria-label="The days a week is made of">
          <thead>
            <tr>
              <HeadCell>Day</HeadCell>
              <HeadCell>Plays on</HeadCell>
              <HeadCell>Its hours</HeadCell>
            </tr>
          </thead>
          <tbody>
            {programme.dayTemplates.map((template) => {
              const use = templateUseWords(template.id, programme);
              return (
                <Row key={template.id} state={use === "Not in use" ? "past" : undefined}>
                  <Cell>{template.name}</Cell>
                  <Cell>{use}</Cell>
                  <Cell>
                    <span className="flex py-2 text-text-secondary">{templateWords(template, programme.clocks)}</span>
                  </Cell>
                </Row>
              );
            })}
          </tbody>
        </Table>
      </div>
    </Panel>
  );
}

/** The days to come that play another day than their weekday's. */
function SpecialDays({ programme }: { programme: Programme }) {
  const rows = specialDayRows(programme);
  if (rows.length === 0) return null;
  return (
    <Panel
      title="Special days"
      actions={<Mono className="text-text-muted">{rows.length}</Mono>}
      padded={false}
      className="min-w-0"
      aria-label="Special days"
    >
      <Table aria-label="Days that play another day than their weekday's">
        <thead>
          <tr>
            <HeadCell>Date</HeadCell>
            <HeadCell>Plays the day</HeadCell>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row key={row.day}>
              <Cell>{row.words}</Cell>
              <Cell>{row.template}</Cell>
            </Row>
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}
