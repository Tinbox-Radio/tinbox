import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { Alert, Button, Cell, EmptyState, HeadCell, Mono, Panel, Row, Table } from "@tinbox/ui";
import { useState, type ReactNode } from "react";
import { removeDay, removeSpecialDay, type Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { programmeQuery } from "../app/queries.ts";
import {
  hoursWithoutClock,
  runWords,
  specialDayRows,
  templateUseWords,
  templateWords,
  weekDays,
  weekTable,
  type Run,
} from "../lib/clock-words.ts";
import { isDayFree, removeDayWords, removeSpecialWords, typedWeekOf, weekBodyOf } from "../lib/week-form-words.ts";
import { counted, errorWords } from "../lib/words.ts";
import { EDIT_CLOCKS, useProgrammeChanged } from "./clock-form.tsx";
import { CLOCKS, NEW_CLOCK, Pages, Reading, clocksRoute } from "./clocks.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";
import { DayEditor, SpecialDayEditor, WeekEditor } from "./week-form.tsx";

/**
 * `.../clocks/week`: which clock plays in which hour of the week, the days a week is made of
 * and the special days to come, for anyone who sees the station.
 *
 * Who holds `programming.edit` there says the week anew, makes a day, changes one, removes
 * one nothing plays, and adds, changes and takes out a special day (`week-form.tsx`). One of
 * those is open at a time (`Open`), inside the panel of what it changes. While the week is
 * changed, the table shows it as the form has it.
 */
export const clocksWeekRoute = createRoute({
  getParentRoute: () => clocksRoute,
  path: "week",
  component: WeekScreen,
});

/** What is open on the page: a form, or a question before something is removed. */
type Open =
  | { what: "week" }
  /** A day's form; `id` is null for a new day. */
  | { what: "day"; id: string | null }
  | { what: "remove-day"; id: string }
  /** A special day's form; `day` is null for a new one. */
  | { what: "special"; day: string | null }
  | { what: "remove-special"; day: string };

interface Editing {
  stationId: string;
  timeZone: string;
  /** The person may change the station's programming. */
  may: boolean;
  open: Open | null;
  onOpen: (open: Open | null) => void;
}

function WeekScreen() {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const [open, setOpen] = useState<Open | null>(null);
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;
  const editing: Editing = {
    stationId: station.id,
    timeZone: station.timezone,
    may: station.permissions.includes(EDIT_CLOCKS),
    open,
    onOpen: setOpen,
  };
  const all = (
    <Link to={CLOCKS} params={params}>
      {say(lang, { en: "Clocks", nl: "Klokken" })}
    </Link>
  );
  return (
    <StationScreen station={station} steps={[all, say(lang, { en: "Week", nl: "Week" })]}>
      <Pages programme={asked.data} />
      <Reading asked={asked}>
        {(programme) =>
          programme.dayTemplates.length === 0 ? (
            <NoDays programme={programme} editing={editing} />
          ) : (
            <>
              <Timetable programme={programme} editing={editing} />
              <Days programme={programme} editing={editing} />
              <SpecialDays programme={programme} editing={editing} />
            </>
          )
        }
      </Reading>
    </StationScreen>
  );
}

/** A station without a day: what a day is, and for who may make one, the way to the first. */
function NoDays({ programme, editing }: { programme: Programme; editing: Editing }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const { may, open, onOpen } = editing;
  if (may && open?.what === "day" && open.id === null) {
    return (
      <Panel
        title={say(lang, { en: say(lang, { en: "New day", nl: "Nieuwe dag" }), nl: "Nieuwe dag" })}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, { en: say(lang, { en: "Days", nl: "Dagen" }), nl: "Dagen" })}
      >
        <DayEditor stationId={editing.stationId} programme={programme} onDone={() => onOpen(null)} />
      </Panel>
    );
  }
  const hasClock = programme.clocks.some((clock) => !clock.archived);
  return (
    <Panel>
      <EmptyState
        title={say(lang, {
          en: say(lang, { en: "No day is set up yet", nl: "Er is nog geen dag ingesteld" }),
          nl: "Er is nog geen dag ingesteld",
        })}
        action={
          !may ? undefined : hasClock ? (
            <Button variant="primary" onClick={() => onOpen({ what: "day", id: null })}>
              {say(lang, { en: say(lang, { en: "New day", nl: "Nieuwe dag" }), nl: "Nieuwe dag" })}
            </Button>
          ) : (
            <Button asChild variant="primary">
              <Link to={NEW_CLOCK} params={params}>
                {say(lang, { en: "New clock", nl: "Nieuwe klok" })}
              </Link>
            </Button>
          )
        }
      >
        {say(lang, {
          en: "A day says which clock plays in each of its hours, and the week says which day plays on Monday to Sunday.",
          nl: "Een dag zegt welke klok in elk van zijn uren speelt, en de week zegt welke dag speelt van maandag tot zondag.",
        })}{" "}
        {!may
          ? say(lang, {
              en: "Both come in with the import from the system the station ran on.",
              nl: "Beide komen binnen met de import uit het systeem waarop de zender draaide.",
            })
          : hasClock
            ? say(lang, {
                en: "Both come in with the import from the system the station ran on, or are made here.",
                nl: "Beide komen binnen met de import uit het systeem waarop de zender draaide, of worden hier gemaakt.",
              })
            : say(lang, {
                en: "A day names clocks, so the station needs a clock first.",
                nl: "Een dag noemt klokken, dus de zender heeft eerst een klok nodig.",
              })}
      </EmptyState>
    </Panel>
  );
}

// ---------- The week ----------

/** The week's table, and for who may change the week, the way into its form. */
function Timetable({ programme, editing }: { programme: Programme; editing: Editing }) {
  const lang = useLang();
  const { may, open, onOpen } = editing;
  if (may && open?.what === "week") return <ChangedWeek programme={programme} editing={editing} />;
  return (
    <WeekPanel
      programme={programme}
      actions={
        may ? (
          <Button size="sm" onClick={() => onOpen({ what: "week" })}>
            {say(lang, { en: "Change the week", nl: "Week wijzigen" })}
          </Button>
        ) : undefined
      }
    />
  );
}

/** The week while it is changed: the form, and the table as the form has it. */
function ChangedWeek({ programme, editing }: { programme: Programme; editing: Editing }) {
  const [typed, setTyped] = useState(() => typedWeekOf(programme.week));
  return (
    <WeekPanel programme={{ ...programme, week: weekBodyOf(typed) }}>
      <WeekEditor
        stationId={editing.stationId}
        programme={programme}
        typed={typed}
        onChange={setTyped}
        onDone={() => editing.onOpen(null)}
      />
    </WeekPanel>
  );
}

const twoDigits = (hour: number): string => String(hour).padStart(2, "0");

/** Monday to Sunday beside each other, the hours of the day below each other. */
function WeekPanel({
  programme,
  actions,
  children,
}: {
  programme: Programme;
  actions?: ReactNode;
  /** What stands above the table: the week's form. */
  children?: ReactNode;
}) {
  const lang = useLang();
  const days = weekDays(programme, lang);
  const open = hoursWithoutClock(programme);
  return (
    <>
      {open > 0 && (
        <Alert
          tone="warning"
          quiet
          title={say(lang, {
            en: `${counted(open, "hour", "hours")} of the week ${open === 1 ? "has" : "have"} no clock`,
            nl: `${counted(open, "uur", "uren")} van de week ${open === 1 ? "heeft" : "hebben"} geen klok`,
          })}
        >
          {say(lang, {
            en: "Nothing is planned in an hour without a clock: the box plays its emergency list then.",
            nl: "In een uur zonder klok is niets gepland: de box speelt dan zijn noodlijst.",
          })}
        </Alert>
      )}
      <Panel
        title={say(lang, { en: say(lang, { en: "The week", nl: "De week" }), nl: "De week" })}
        actions={actions}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, { en: say(lang, { en: "The week", nl: "De week" }), nl: "De week" })}
      >
        {children}
        <div className="overflow-x-auto">
          <Table
            aria-label={say(lang, {
              en: say(lang, {
                en: "Which clock plays in which hour of the week",
                nl: "Welke klok in welk uur van de week speelt",
              }),
              nl: "Welke klok in welk uur van de week speelt",
            })}
            className="min-w-180"
          >
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "Hour", nl: "Uur" })}</HeadCell>
                {days.map((day) => (
                  <HeadCell key={day.name} className="border-l border-line">
                    <span className="flex flex-col py-2">
                      <span className="text-text">
                        <span className="sm:hidden">{day.short}</span>
                        <span className="max-sm:hidden">{day.name}</span>
                      </span>
                      <span className="font-normal">
                        {day.template?.name ?? say(lang, { en: "No day", nl: "Geen dag" })}
                      </span>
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
  const lang = useLang();
  const params = stationRoute.useParams();
  if (run === null)
    return (
      <span className="flex py-2 text-text-muted">{say(lang, { en: "No day is set", nl: "Geen dag ingesteld" })}</span>
    );
  const clock = run.clockId === null ? undefined : programme.clocks.find((one) => one.id === run.clockId);
  return (
    <span className="flex flex-col py-2">
      {run.clockId === null ? (
        <span className="text-text-secondary">{say(lang, { en: "No clock", nl: "Geen klok" })}</span>
      ) : clock === undefined ? (
        <span className="text-text-secondary">
          {say(lang, { en: "A clock that is gone", nl: "Een klok die er niet meer is" })}
        </span>
      ) : (
        <Link to={CLOCKS} params={params} search={{ clock: clock.id }}>
          {clock.name}
        </Link>
      )}
      <Mono className="text-label text-text-muted">{runWords(run, lang)}</Mono>
    </span>
  );
}

// ---------- The days ----------

/** Every day template: when it plays and what its hours hold; for who may, the ways to change them. */
function Days({ programme, editing }: { programme: Programme; editing: Editing }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const { stationId, may, open, onOpen } = editing;
  const changed = useProgrammeChanged(stationId);
  const remove = useMutation({
    mutationFn: (templateId: string) => removeDay(api, home.org.id, stationId, templateId),
    onSuccess: async () => {
      await changed();
      onOpen(null);
    },
  });
  const leave = () => {
    remove.reset();
    onOpen(null);
  };
  const find = (id: string | null) => programme.dayTemplates.find((template) => template.id === id);
  const formOf = may && open?.what === "day" ? open : null;
  const changing = formOf === null ? undefined : find(formOf.id);
  const removing = may && open?.what === "remove-day" ? find(open.id) : undefined;
  // A day that went while its form was open has no form any more.
  const form = formOf !== null && (formOf.id === null || changing !== undefined);
  return (
    <Panel
      title={
        !form
          ? say(lang, { en: "Days", nl: "Dagen" })
          : changing === undefined
            ? say(lang, { en: "New day", nl: "Nieuwe dag" })
            : say(lang, { en: `Change ${changing.name}`, nl: `${changing.name} wijzigen` })
      }
      actions={
        !may ? (
          <Mono className="text-text-muted">{programme.dayTemplates.length}</Mono>
        ) : form ? undefined : (
          <Button size="sm" onClick={() => onOpen({ what: "day", id: null })}>
            {say(lang, { en: say(lang, { en: "New day", nl: "Nieuwe dag" }), nl: "Nieuwe dag" })}
          </Button>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: say(lang, { en: "Days", nl: "Dagen" }), nl: "Dagen" })}
    >
      {form ? (
        <DayEditor
          key={changing?.id ?? "new"}
          stationId={stationId}
          {...(changing === undefined ? {} : { template: changing })}
          programme={programme}
          onDone={() => onOpen(null)}
        />
      ) : (
        <>
          {removing !== undefined && (
            <div className="flex flex-col gap-3 border-b border-line p-4">
              <Ask
                asked={removeDayWords(removing, lang)}
                busy={remove.isPending}
                onYes={() => remove.mutate(removing.id)}
                onNo={leave}
              />
              {remove.isError && <Alert tone="error" title={errorWords(remove.error, lang)} />}
            </div>
          )}
          <div className="overflow-x-auto">
            <Table
              aria-label={say(lang, {
                en: say(lang, { en: "The days a week is made of", nl: "De dagen waaruit een week bestaat" }),
                nl: "De dagen waaruit een week bestaat",
              })}
            >
              <thead>
                <tr>
                  <HeadCell>{say(lang, { en: "Day", nl: "Dag" })}</HeadCell>
                  <HeadCell>{say(lang, { en: "Plays on", nl: "Speelt op" })}</HeadCell>
                  <HeadCell>{say(lang, { en: "Its hours", nl: "Zijn uren" })}</HeadCell>
                  {may && (
                    <HeadCell>
                      <span className="sr-only">{say(lang, { en: "Change it", nl: "Wijzigen" })}</span>
                    </HeadCell>
                  )}
                </tr>
              </thead>
              <tbody>
                {programme.dayTemplates.map((template) => {
                  const use = templateUseWords(template.id, programme, lang);
                  return (
                    <Row
                      key={template.id}
                      state={use === say(lang, { en: "Not in use", nl: "Niet in gebruik" }) ? "past" : undefined}
                    >
                      <Cell>{template.name}</Cell>
                      <Cell>{use}</Cell>
                      <Cell>
                        <span className="flex py-2 text-text-secondary">
                          {templateWords(template, programme.clocks, lang)}
                        </span>
                      </Cell>
                      {may && (
                        <Cell align="right">
                          <span className="flex justify-end gap-2 py-1">
                            <Button
                              size="sm"
                              aria-label={say(lang, { en: `Change ${template.name}`, nl: `${template.name} wijzigen` })}
                              onClick={() => onOpen({ what: "day", id: template.id })}
                            >
                              {say(lang, { en: "Change", nl: "Wijzigen" })}
                            </Button>
                            {isDayFree(template.id, programme) && (
                              <Button
                                size="sm"
                                aria-label={say(lang, {
                                  en: `Remove ${template.name}`,
                                  nl: `${template.name} verwijderen`,
                                })}
                                onClick={() => onOpen({ what: "remove-day", id: template.id })}
                              >
                                {say(lang, { en: "Remove", nl: "Verwijderen" })}
                              </Button>
                            )}
                          </span>
                        </Cell>
                      )}
                    </Row>
                  );
                })}
              </tbody>
            </Table>
          </div>
        </>
      )}
    </Panel>
  );
}

// ---------- The special days ----------

/** The days to come that play another day than their weekday's; for who may, the ways to change them. */
function SpecialDays({ programme, editing }: { programme: Programme; editing: Editing }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const { stationId, may, open, onOpen } = editing;
  const changed = useProgrammeChanged(stationId);
  const remove = useMutation({
    mutationFn: (day: string) => removeSpecialDay(api, home.org.id, stationId, day),
    onSuccess: async () => {
      await changed();
      onOpen(null);
    },
  });
  const leave = () => {
    remove.reset();
    onOpen(null);
  };
  const rows = specialDayRows(programme, lang);
  if (rows.length === 0 && !may) return null;
  const find = (day: string | null) => programme.specialDays.find((special) => special.day === day);
  const formOf = may && open?.what === "special" ? open : null;
  const changing = formOf === null ? undefined : find(formOf.day);
  const removing = may && open?.what === "remove-special" ? find(open.day) : undefined;
  // A special day that went while its form was open has no form any more.
  const form = formOf !== null && (formOf.day === null || changing !== undefined);
  return (
    <Panel
      title={say(lang, { en: say(lang, { en: "Special days", nl: "Speciale dagen" }), nl: "Speciale dagen" })}
      actions={
        !may ? (
          <Mono className="text-text-muted">{rows.length}</Mono>
        ) : form ? undefined : (
          <Button size="sm" onClick={() => onOpen({ what: "special", day: null })}>
            {say(lang, { en: "Add a special day", nl: "Speciale dag toevoegen" })}
          </Button>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: say(lang, { en: "Special days", nl: "Speciale dagen" }), nl: "Speciale dagen" })}
    >
      {form && (
        <SpecialDayEditor
          key={changing?.day ?? "new"}
          stationId={stationId}
          timeZone={editing.timeZone}
          {...(changing === undefined ? {} : { special: changing })}
          programme={programme}
          onDone={() => onOpen(null)}
        />
      )}
      {removing !== undefined && (
        <div className="flex flex-col gap-3 border-b border-line p-4">
          <Ask
            asked={removeSpecialWords(removing, programme, lang)}
            busy={remove.isPending}
            onYes={() => remove.mutate(removing.day)}
            onNo={leave}
          />
          {remove.isError && <Alert tone="error" title={errorWords(remove.error, lang)} />}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="m-0 p-4 text-text-secondary">
          {say(lang, {
            en: "No special day is set. A special day plays another day than its weekday's: a holiday that sounds like a Sunday, for one.",
            nl: "Er is geen speciale dag ingesteld. Een speciale dag speelt een andere dag dan die van zijn weekdag: een feestdag die klinkt als een zondag, bijvoorbeeld.",
          })}
        </p>
      ) : (
        <Table
          aria-label={say(lang, {
            en: say(lang, {
              en: "Days that play another day than their weekday's",
              nl: "Dagen die een andere dag spelen dan die van hun weekdag",
            }),
            nl: "Dagen die een andere dag spelen dan die van hun weekdag",
          })}
        >
          <thead>
            <tr>
              <HeadCell>{say(lang, { en: "Date", nl: "Datum" })}</HeadCell>
              <HeadCell>{say(lang, { en: "Plays the day", nl: "Speelt de dag" })}</HeadCell>
              {may && (
                <HeadCell>
                  <span className="sr-only">{say(lang, { en: "Change it", nl: "Wijzigen" })}</span>
                </HeadCell>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Row key={row.day}>
                <Cell>{row.words}</Cell>
                <Cell>{row.template}</Cell>
                {may && (
                  <Cell align="right">
                    <span className="flex justify-end gap-2 py-1">
                      <Button
                        size="sm"
                        aria-label={say(lang, { en: `Change ${row.words}`, nl: `${row.words} wijzigen` })}
                        onClick={() => onOpen({ what: "special", day: row.day })}
                      >
                        {say(lang, { en: "Change", nl: "Wijzigen" })}
                      </Button>
                      <Button
                        size="sm"
                        aria-label={say(lang, { en: `Take ${row.words} out`, nl: `${row.words} weghalen` })}
                        onClick={() => onOpen({ what: "remove-special", day: row.day })}
                      >
                        {say(lang, { en: "Take out", nl: "Weghalen" })}
                      </Button>
                    </span>
                  </Cell>
                )}
              </Row>
            ))}
          </tbody>
        </Table>
      )}
    </Panel>
  );
}
