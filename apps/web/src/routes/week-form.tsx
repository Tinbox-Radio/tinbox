import { useLang } from "../app/language.tsx";
import { say, type Lang, type Said } from "../lib/language.ts";
import { useMutation } from "@tanstack/react-query";
import { Alert, Button, FormField, Mono, SelectField } from "@tinbox/ui";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import {
  makeDay,
  saveDay,
  saveSpecialDay,
  saveWeek,
  type DayTemplate,
  type Programme,
  type SpecialDay,
} from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { MAX_NAME, byAnother, nameRefused } from "../lib/clock-form-words.ts";
import { weekdaysOf } from "../lib/clock-words.ts";
import { dayWords, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import {
  specialSaving,
  weekSaving,
  blankDay,
  blankSpecial,
  canAddStretch,
  clockChoices,
  dayBodyOf,
  dayChoices,
  dayProblems,
  daySaveWords,
  daySavingWords,
  hasSpecialProblems,
  hourWords,
  isDayChanged,
  isWeekChanged,
  openHours,
  specialChoiceHint,
  specialDateHint,
  specialOf,
  specialProblems,
  startsFor,
  stretchWords,
  typedDayOf,
  typedWeekOf,
  weekBodyOf,
  withStretch,
  withStretchChange,
  withWeekday,
  withoutStretch,
  type SpecialProblems,
  type TypedSpecial,
  type TypedWeek,
} from "../lib/week-form-words.ts";
import { counted, errorWords, issueWords } from "../lib/words.ts";
import { useProgrammeChanged } from "./clock-form.tsx";
import { useOrgHome } from "./org.tsx";

/**
 * The forms of the Week page, for who holds `programming.edit` at the station: a day made
 * and changed, the week said anew, a special day added and changed. The page around them is
 * `week.tsx`; their rules are in `src/lib/week-form-words.ts`.
 *
 * A form is about its thing as it was when the form opened. What it would do to the hours is
 * said beside its button, and a form that says what is saved already sends nothing.
 */

/** A value of a form that is said, not chosen: under its label, as high as the fields beside it. */
const SAID = "flex h-(--tb-size-control) items-center";
const LABEL = "text-label font-medium text-text-secondary";

/** How often the form of a special day looks which day it is. */
const LOOK_EVERY_MS = 60_000;

const CHANGED: Readonly<Record<"day" | "week" | "special", Said>> = {
  day: {
    en: "This day was changed by somebody else since this form opened",
    nl: "Iemand anders wijzigde deze dag sinds dit formulier openging",
  },
  week: {
    en: "This week was changed by somebody else since this form opened",
    nl: "Iemand anders wijzigde deze week sinds dit formulier openging",
  },
  special: {
    en: "This special day was changed by somebody else since this form opened",
    nl: "Iemand anders wijzigde deze speciale dag sinds dit formulier openging",
  },
};
const changedBy = (who: "day" | "week" | "special", lang: Lang): string => say(lang, CHANGED[who]);

// ---------- A day ----------

export function DayEditor({
  stationId,
  template,
  programme,
  onDone,
}: {
  stationId: string;
  /** The day that is changed; none for a new one. */
  template?: DayTemplate;
  programme: Programme;
  /** The form is left, with the day saved or not. */
  onDone: () => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  const formId = useId();
  const fromId = (key: string): string => `${formId}-from-${key}`;
  // The form is about the day as it was when it opened, whatever is read of it since.
  const [was] = useState(template);
  const [typed, setTyped] = useState(() => (was === undefined ? blankDay() : typedDayOf(was)));
  const [tried, setTried] = useState(false);
  // A stretch whose start was chosen may have moved in the list: the keyboard stays with it.
  const moved = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (moved.current === null) return;
    document.getElementById(fromId(moved.current))?.focus();
    moved.current = null;
  });

  const save = useMutation({
    mutationFn: () => {
      const body = dayBodyOf(typed);
      return was === undefined
        ? makeDay(api, home.org.id, stationId, body)
        : saveDay(api, home.org.id, stationId, was.id, body);
    },
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const problems = dayProblems(typed, lang);
  const change = (next: typeof typed) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problems.name !== undefined) return;
    if (was !== undefined && !isDayChanged(was, typed)) onDone();
    else save.mutate();
  };
  const nameTaken = nameRefused(save.error);
  const open = openHours(typed);
  const since =
    was !== undefined && template !== undefined && isDayChanged(template, typedDayOf(was)) && byAnother(save.status);

  return (
    <form
      className="flex flex-col"
      onSubmit={submit}
      noValidate
      aria-label={
        was === undefined
          ? say(lang, { en: "New day", nl: "Nieuwe dag" })
          : say(lang, { en: `Change ${was.name}`, nl: `${was.name} wijzigen` })
      }
    >
      <div className="border-b border-line p-4">
        <FormField
          className="max-w-md"
          label={say(lang, { en: say(lang, { en: "Name", nl: "Naam" }), nl: "Naam" })}
          hint={
            was === undefined
              ? say(lang, {
                  en: "What the week calls it, such as Weekday or Sunday.",
                  nl: "Hoe de week hem noemt, zoals Weekdag of Zondag.",
                })
              : undefined
          }
          value={typed.name}
          onChange={(event) => change({ ...typed, name: event.target.value })}
          error={(tried ? problems.name : undefined) ?? nameTaken}
          maxLength={MAX_NAME}
          autoComplete="off"
        />
      </div>

      <ol
        className="m-0 flex list-none flex-col p-0"
        aria-label={say(lang, {
          en: say(lang, { en: "The stretches of the day", nl: "De stukken van de dag" }),
          nl: "De stukken van de dag",
        })}
      >
        {typed.stretches.map((stretch, index) => (
          <li key={stretch.key} className="border-b border-line p-4">
            <fieldset className="m-0 flex min-w-0 flex-wrap items-end gap-3 border-0 p-0">
              <legend className="sr-only">Stretch {index + 1}</legend>
              {index === 0 ? (
                <div className="flex w-24 flex-col gap-1">
                  <span className={LABEL}>
                    {say(lang, { en: say(lang, { en: "From", nl: "Vanaf" }), nl: "Vanaf" })}
                  </span>
                  <Mono className={SAID}>{hourWords(0)}</Mono>
                </div>
              ) : (
                <SelectField
                  id={fromId(stretch.key)}
                  className="w-24"
                  label={say(lang, { en: say(lang, { en: "From", nl: "Vanaf" }), nl: "Vanaf" })}
                  value={stretch.from}
                  onChange={(event) => {
                    moved.current = stretch.key;
                    change(withStretchChange(typed, stretch.key, { from: Number(event.target.value) }));
                  }}
                >
                  {startsFor(typed, stretch.key).map((hour) => (
                    <option key={hour} value={hour}>
                      {hourWords(hour)}
                    </option>
                  ))}
                </SelectField>
              )}
              <SelectField
                className="min-w-48 flex-1 sm:max-w-xs"
                label={say(lang, { en: say(lang, { en: "Plays", nl: "Speelt" }), nl: "Speelt" })}
                value={stretch.clockId}
                onChange={(event) => change(withStretchChange(typed, stretch.key, { clockId: event.target.value }))}
              >
                <option value="">{say(lang, { en: "No clock", nl: "Geen klok" })}</option>
                {clockChoices(programme.clocks, stretch.clockId, lang).map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.name}
                  </option>
                ))}
              </SelectField>
              <Mono className={`${SAID} text-label text-text-muted`}>{stretchWords(typed, stretch.key, lang)}</Mono>
              {typed.stretches.length > 1 && (
                <span className={SAID}>
                  <Button
                    size="sm"
                    aria-label={say(lang, {
                      en: `Remove the stretch from ${hourWords(stretch.from)}`,
                      nl: `Stuk vanaf ${hourWords(stretch.from)} verwijderen`,
                    })}
                    onClick={() => change(withoutStretch(typed, stretch.key))}
                  >
                    {say(lang, { en: "Remove", nl: "Verwijderen" })}
                  </Button>
                </span>
              )}
            </fieldset>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
        <Button size="sm" disabled={!canAddStretch(typed)} onClick={() => change(withStretch(typed))}>
          {say(lang, { en: "Add a stretch", nl: "Stuk toevoegen" })}
        </Button>
        <p className="m-0 text-label text-text-muted">
          {say(lang, {
            en: "A stretch starts at its hour, and its clock plays every hour until the next stretch starts.",
            nl: "Een stuk start op zijn uur, en zijn klok speelt elk uur tot het volgende stuk start.",
          })}
        </p>
      </div>

      <div className="flex flex-col gap-3 p-4">
        {open > 0 && (
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: `${counted(open, "hour", "hours")} of this day ${open === 1 ? "has" : "have"} no clock`,
              nl: `${counted(open, "uur", "uren")} van deze dag ${open === 1 ? "heeft" : "hebben"} geen klok`,
            })}
          >
            {say(lang, {
              en: "Nothing is planned in an hour without a clock: the box plays its emergency list then.",
              nl: "In een uur zonder klok is niets gepland: de box speelt dan zijn noodlijst.",
            })}
          </Alert>
        )}
        {since && (
          <Alert tone="warning" quiet title={changedBy("day", lang)}>
            {say(lang, {
              en: "Saving puts what stands here in its place.",
              nl: "Bewaren zet wat hier staat in de plaats.",
            })}
          </Alert>
        )}
        {save.isError && nameTaken === undefined && (
          <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error, lang)} />
        )}
        <p className="m-0 text-label text-text-muted">{daySavingWords(was, programme, lang)}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {daySaveWords(was === undefined, save.isPending, lang)}
          </Button>
          <Button disabled={save.isPending} onClick={onDone}>
            {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
          </Button>
        </div>
      </div>
    </form>
  );
}

// ---------- The week ----------

/**
 * The week said anew: a day for each of Monday to Sunday. What is chosen is the page's to
 * hold (`typed`), so that the table beside the form shows the week as it would be.
 */
export function WeekEditor({
  stationId,
  programme,
  typed,
  onChange,
  onDone,
}: {
  stationId: string;
  programme: Programme;
  typed: TypedWeek;
  onChange: (typed: string[]) => void;
  onDone: () => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  // The form is about the week as it was when it opened, whatever is read of it since.
  const [was] = useState(programme.week);
  const save = useMutation({
    mutationFn: () => saveWeek(api, home.org.id, stationId, weekBodyOf(typed)),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isWeekChanged(was, typed)) save.mutate();
    else onDone();
  };
  const since = isWeekChanged(programme.week, typedWeekOf(was)) && byAnother(save.status);
  return (
    <form
      className="flex flex-col gap-3 border-b border-line p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: say(lang, { en: "Change the week", nl: "Week wijzigen" }), nl: "Week wijzigen" })}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {weekdaysOf(lang).map((weekday, index) => {
          const chosen = typed[index] ?? "";
          const name = weekday.name.charAt(0).toUpperCase() + weekday.name.slice(1);
          return (
            <SelectField
              key={name}
              label={name}
              value={chosen}
              onChange={(event) => {
                if (save.isError) save.reset();
                onChange(withWeekday(typed, index, event.target.value));
              }}
            >
              <option value="">{say(lang, { en: "No day", nl: "Geen dag" })}</option>
              {dayChoices(programme.dayTemplates, chosen, lang).map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </SelectField>
          );
        })}
      </div>
      {since && (
        <Alert tone="warning" quiet title={changedBy("week", lang)}>
          {say(lang, {
            en: "Saving puts what stands here in its place.",
            nl: "Bewaren zet wat hier staat in de plaats.",
          })}
        </Alert>
      )}
      {save.isError && <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error, lang)} />}
      <p className="m-0 text-label text-text-muted">
        {say(lang, { en: "The table shows the week as it would be.", nl: "De tabel toont de week zoals ze zou zijn." })}{" "}
        {weekSaving(lang)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {save.isPending ? say(lang, { en: "Saving…", nl: "Bewaren…" }) : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}

// ---------- A special day ----------

export function SpecialDayEditor({
  stationId,
  timeZone,
  special,
  programme,
  onDone,
}: {
  stationId: string;
  /** The station's time zone: a special day is a date there. */
  timeZone: string;
  /** The special day that is changed; none for a new one. */
  special?: SpecialDay;
  programme: Programme;
  onDone: () => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  const today = todayAt(useNow(LOOK_EVERY_MS), timeZone);
  // The form is about the special day as it was when it opened, whatever is read of it since.
  const [was] = useState(special);
  const [typed, setTyped] = useState<TypedSpecial>(() => (was === undefined ? blankSpecial() : { ...was }));
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (body: SpecialDay) => saveSpecialDay(api, home.org.id, stationId, body),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const problems = specialProblems(typed, today, lang);
  const shown: SpecialProblems = tried ? problems : {};
  const change = (next: TypedSpecial) => {
    if (save.isError) save.reset();
    setTyped(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const body = specialOf(typed);
    if (hasSpecialProblems(problems) || body === null) return;
    if (was !== undefined && was.templateId === body.templateId) onDone();
    else save.mutate(body);
  };
  const since =
    was !== undefined && special !== undefined && special.templateId !== was.templateId && byAnother(save.status);
  return (
    <form
      className="flex flex-col gap-3 border-b border-line p-4"
      onSubmit={submit}
      noValidate
      aria-label={
        was === undefined
          ? say(lang, {
              en: say(lang, { en: "Add a special day", nl: "Speciale dag toevoegen" }),
              nl: "Speciale dag toevoegen",
            })
          : say(lang, { en: `Change ${dayWords(was.day, lang)}`, nl: `${dayWords(was.day, lang)} wijzigen` })
      }
    >
      <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
        {was === undefined ? (
          <FormField
            type="date"
            label={say(lang, { en: say(lang, { en: "Date", nl: "Datum" }), nl: "Datum" })}
            min={today}
            value={typed.day}
            onChange={(event) => change({ ...typed, day: event.target.value })}
            error={shown.day}
            hint={specialDateHint(typed.day, programme, lang)}
          />
        ) : (
          <div className="flex flex-col gap-1">
            <span className={LABEL}>{say(lang, { en: say(lang, { en: "Date", nl: "Datum" }), nl: "Datum" })}</span>
            <span className={SAID}>{dayWords(was.day, lang)}</span>
          </div>
        )}
        <SelectField
          label={say(lang, { en: say(lang, { en: "Plays the day", nl: "Speelt de dag" }), nl: "Speelt de dag" })}
          value={typed.templateId}
          onChange={(event) => change({ ...typed, templateId: event.target.value })}
          error={shown.templateId}
          hint={specialChoiceHint(typed, programme, lang)}
        >
          <option value="">{say(lang, { en: "Choose a day", nl: "Kies een dag" })}</option>
          {dayChoices(programme.dayTemplates, typed.templateId, lang).map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </SelectField>
      </div>
      {since && (
        <Alert tone="warning" quiet title={changedBy("special", lang)}>
          {say(lang, {
            en: "Saving puts what stands here in its place.",
            nl: "Bewaren zet wat hier staat in de plaats.",
          })}
        </Alert>
      )}
      {save.isError && <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error, lang)} />}
      <p className="m-0 text-label text-text-muted">{specialSaving(lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {was === undefined
            ? save.isPending
              ? say(lang, { en: "Adding…", nl: "Toevoegen…" })
              : say(lang, { en: "Add the special day", nl: "Speciale dag toevoegen" })
            : save.isPending
              ? say(lang, { en: "Saving…", nl: "Bewaren…" })
              : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}
