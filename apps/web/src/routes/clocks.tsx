import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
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
  pastTheHour,
  playsWords,
  rowLengthWords,
  type ClockRow,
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
 *   .../clocks/week      which clock plays in which hour of the week, the days and the special days (`week.tsx`)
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

/** A clock is named in the address by `?clock=`, so "new" is nobody's name. */
export const clocksNewRoute = createRoute({
  getParentRoute: () => clocksRoute,
  path: "new",
  component: NewClockScreen,
});

export const CLOCKS = "/o/$org/s/$station/clocks";
const WEEK = "/o/$org/s/$station/clocks/week";
export const NEW_CLOCK = "/o/$org/s/$station/clocks/new";

/** The Clocks tab is the page that shows whichever clock is open, and not on the week's page. */
const ANY_CLOCK = { exact: true, includeSearch: false } as const;

/** The two pages, side by side. */
export function Pages({ programme }: { programme: Programme | undefined }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  return (
    <Tabs
      aria-label={say(lang, {
        en: say(lang, { en: "Clocks and the week", nl: "Klokken en de week" }),
        nl: "Klokken en de week",
      })}
    >
      <Tab asChild>
        <Link to={CLOCKS} params={params} activeOptions={ANY_CLOCK}>
          Clocks
          {programme !== undefined && <Mono className="font-normal text-text-muted">{programme.clocks.length}</Mono>}
        </Link>
      </Tab>
      <Tab asChild>
        <Link to={WEEK} params={params}>
          {say(lang, { en: "Week", nl: "Week" })}
        </Link>
      </Tab>
    </Tabs>
  );
}

/** What shows while the programme is on its way, or when it did not come. */
export function Reading({
  asked,
  children,
}: {
  asked: UseQueryResult<Programme>;
  children: (programme: Programme) => ReactNode;
}) {
  const lang = useLang();
  if (asked.data === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error, lang)} />
    ) : (
      <p className="m-0 text-text-muted">
        {say(lang, { en: "Reading the clocks…", nl: "De klokken worden gelezen…" })}
      </p>
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert
          tone="warning"
          title={say(lang, {
            en: say(lang, {
              en: "The clocks could not be read just now",
              nl: "De klokken konden net niet gelezen worden",
            }),
            nl: "De klokken konden net niet gelezen worden",
          })}
        >
          {say(lang, {
            en: "What shows here may have changed since.",
            nl: "Wat hier staat, is misschien intussen veranderd.",
          })}{" "}
          {errorWords(asked.error, lang)}
        </Alert>
      )}
      {children(asked.data)}
    </>
  );
}

function ClocksScreen() {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = clocksListRoute.useSearch();
  const params = stationRoute.useParams();
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;
  const may = station.permissions.includes(EDIT_CLOCKS);
  return (
    <StationScreen station={station} steps={[say(lang, { en: "Clocks", nl: "Klokken" })]}>
      <Pages programme={asked.data} />
      <Reading asked={asked}>
        {(programme) => {
          const chosen = chosenClock(programme.clocks, search.clock);
          if (chosen === null) {
            return (
              <Panel>
                <EmptyState
                  title={say(lang, {
                    en: say(lang, { en: "This station has no clocks yet", nl: "Deze zender heeft nog geen klokken" }),
                    nl: "Deze zender heeft nog geen klokken",
                  })}
                  action={
                    may ? (
                      <Button asChild variant="primary">
                        <Link to={NEW_CLOCK} params={params}>
                          {say(lang, { en: say(lang, { en: "New clock", nl: "Nieuwe klok" }), nl: "Nieuwe klok" })}
                        </Link>
                      </Button>
                    ) : undefined
                  }
                >
                  {say(lang, {
                    en: `A clock says what an hour holds: the news on the hour, the ad breaks, and the slots that are filled with songs. Clocks come in with the import from the system the station ran on${may ? ", or are made here." : "."}`,
                    nl: `Een klok zegt wat een uur bevat: het nieuws op het uur, de reclameblokken, en de keuzeplaatsen die met nummers gevuld worden. Klokken komen binnen met de import uit het systeem waarop de zender draaide${may ? ", of worden hier gemaakt." : "."}`,
                  })}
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
  const lang = useLang();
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
      title={say(lang, { en: say(lang, { en: "Clocks", nl: "Klokken" }), nl: "Klokken" })}
      actions={
        may ? (
          <Button asChild size="sm">
            <Link to={NEW_CLOCK} params={params}>
              {say(lang, { en: say(lang, { en: "New clock", nl: "Nieuwe klok" }), nl: "Nieuwe klok" })}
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
        <nav
          aria-label={say(lang, {
            en: say(lang, { en: "Clocks of the station", nl: "Klokken van de zender" }),
            nl: "Klokken van de zender",
          })}
        >
          <ChoiceList>
            {programme.clocks.map((clock) => {
              const rows = clockRows(clock, programme, lang);
              const toLook = clockNotes(clock, rows, programme, lang).length;
              return (
                <Choice key={clock.id} asChild chosen={clock.id === chosen}>
                  <Link to={CLOCKS} params={params} search={{ clock: clock.id }} data-clock={clock.id}>
                    <span className="flex min-w-0 flex-1 flex-col py-2">
                      <span className="truncate">{clock.name}</span>
                      <span className="text-label font-normal text-text-muted">
                        {clock.archived
                          ? say(lang, { en: "Archived", nl: "Gearchiveerd" })
                          : playsWords(clock.id, programme, lang)}
                      </span>
                    </span>
                    {toLook > 0 && (
                      <Badge tone="warning">
                        {toLook}
                        <span className="sr-only"> {say(lang, { en: "to look at", nl: "na te kijken" })}</span>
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
  const lang = useLang();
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
  const rows = clockRows(clock, programme, lang);
  const stats = clockStats(rows, clock);
  const about = [
    playsWords(clock.id, programme, lang),
    say(lang, {
      en: counted(clock.elements.length, "place", "places"),
      nl: counted(clock.elements.length, "plaats", "plaatsen"),
    }),
  ];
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
          {clock.archived && <Badge>{say(lang, { en: "Archived", nl: "Gearchiveerd" })}</Badge>}
          {may && open === null && (
            <>
              <Button size="sm" onClick={() => setOpen("change")}>
                {say(lang, { en: "Change", nl: "Wijzigen" })}
              </Button>
              <Button size="sm" onClick={() => setOpen("away")}>
                {clock.archived
                  ? say(lang, { en: "Bring back", nl: "Terugzetten" })
                  : say(lang, { en: "Archive", nl: "Archiveren" })}
              </Button>
            </>
          )}
        </>
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: `The clock ${clock.name}`, nl: `De klok ${clock.name}` })}
    >
      {open === "change" ? (
        <ClockEditor stationId={stationId} clock={clock} programme={programme} onDone={() => setOpen(null)} />
      ) : (
        <>
          {open === "away" && (
            <div className="flex flex-col gap-3 border-b border-line p-4">
              <Ask
                asked={awayWords(clock, programme, lang)}
                busy={away.isPending}
                onYes={() => away.mutate()}
                onNo={leave}
              />
              {away.isError && <Alert tone="error" title={errorWords(away.error, lang)} />}
            </div>
          )}
          {clock.archived && (
            <p className="m-0 border-b border-line p-4 text-text-secondary">
              {say(lang, {
                en: "This clock is archived. Hours that were planned with it keep their plan; a day should not name it any more.",
                nl: "Deze klok is gearchiveerd. Uren die ermee gepland werden, houden hun planning; een dag zou ze niet meer moeten noemen.",
              })}
            </p>
          )}
          <ClockFigures clock={clock} rows={rows} names={programme} />
          {rows.length > 0 && (
            <>
              <div className="overflow-x-auto">
                <Table
                  aria-label={say(lang, { en: `The places of ${clock.name}`, nl: `De plaatsen van ${clock.name}` })}
                >
                  <thead>
                    <tr>
                      <HeadCell align="right" className="max-sm:hidden">
                        {say(lang, { en: "Place", nl: "Plaats" })}
                      </HeadCell>
                      <HeadCell>{say(lang, { en: "Start", nl: "Start" })}</HeadCell>
                      <HeadCell>{say(lang, { en: "What plays", nl: "Wat speelt" })}</HeadCell>
                      <HeadCell align="right">{say(lang, { en: "Length", nl: "Duur" })}</HeadCell>
                      <HeadCell>{say(lang, { en: "Timing", nl: "Timing" })}</HeadCell>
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
                {say(lang, {
                  en: "A sketch of the hour: a slot counts with the usual length of what it picks from (~), so the starts between two fixed ones are about right. A fixed start is to the second.",
                  nl: "Een schets van het uur: een keuzeplaats telt met de gewone duur van waaruit ze kiest (~), dus de starts tussen twee vaste starts zijn ongeveer juist. Een vaste start is op de seconde.",
                })}
                {stats.reserve > 0 &&
                  say(lang, {
                    en: ` ${counted(stats.reserve, "place stands", "places stand")} in reserve: they play only when the hour runs short.`,
                    nl: ` ${counted(stats.reserve, "plaats staat", "plaatsen staan")} in reserve: ze spelen alleen als het uur te kort is.`,
                  })}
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
  const lang = useLang();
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
      {say(lang, { en: say(lang, { en: "Clocks", nl: "Klokken" }), nl: "Klokken" })}
    </Link>
  );
  return (
    <StationScreen station={station} steps={[all, say(lang, { en: "New clock", nl: "Nieuwe klok" })]}>
      {may ? (
        <Reading asked={asked}>
          {(programme) => (
            <Panel
              title={say(lang, { en: say(lang, { en: "New clock", nl: "Nieuwe klok" }), nl: "Nieuwe klok" })}
              padded={false}
              className="min-w-0"
              aria-label={say(lang, { en: say(lang, { en: "New clock", nl: "Nieuwe klok" }), nl: "Nieuwe klok" })}
            >
              <p className="m-0 border-b border-line p-4 text-text-secondary">
                {say(lang, {
                  en: "A clock says what an hour holds, place by place. Once it is made, a day of the week can name it for its hours; until then nothing plays it.",
                  nl: "Een klok zegt wat een uur bevat, plaats per plaats. Zodra ze gemaakt is, kan een dag van de week ze noemen voor zijn uren; tot dan speelt niets ze.",
                })}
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
        <Panel
          title={say(lang, { en: say(lang, { en: "New clock", nl: "Nieuwe klok" }), nl: "Nieuwe klok" })}
          padded={false}
        >
          <EmptyState
            title={say(lang, {
              en: say(lang, { en: "Making clocks is not yours", nl: "Klokken maken is niet aan jou" }),
              nl: "Klokken maken is niet aan jou",
            })}
            action={
              <Button asChild>
                <Link to={CLOCKS} params={params}>
                  {say(lang, { en: "Open the clocks", nl: "Open de klokken" })}
                </Link>
              </Button>
            }
          >
            {say(lang, {
              en: "An admin or a programmer of this station makes and changes its clocks.",
              nl: "Een beheerder of een programmator van deze zender maakt en wijzigt de klokken.",
            })}
          </EmptyState>
        </Panel>
      )}
    </StationScreen>
  );
}
