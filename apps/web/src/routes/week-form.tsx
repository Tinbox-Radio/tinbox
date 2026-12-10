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
import { WEEKDAYS } from "../lib/clock-words.ts";
import { dayWords, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import {
  SPECIAL_SAVING,
  WEEK_SAVING,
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

const changedBy = (who: string): string => `This ${who} was changed by somebody else since this form opened`;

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
  const problems = dayProblems(typed);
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
      aria-label={was === undefined ? "New day" : `Change ${was.name}`}
    >
      <div className="border-b border-line p-4">
        <FormField
          className="max-w-md"
          label="Name"
          hint={was === undefined ? "What the week calls it, such as Weekday or Sunday." : undefined}
          value={typed.name}
          onChange={(event) => change({ ...typed, name: event.target.value })}
          error={(tried ? problems.name : undefined) ?? nameTaken}
          maxLength={MAX_NAME}
          autoComplete="off"
        />
      </div>

      <ol className="m-0 flex list-none flex-col p-0" aria-label="The stretches of the day">
        {typed.stretches.map((stretch, index) => (
          <li key={stretch.key} className="border-b border-line p-4">
            <fieldset className="m-0 flex min-w-0 flex-wrap items-end gap-3 border-0 p-0">
              <legend className="sr-only">Stretch {index + 1}</legend>
              {index === 0 ? (
                <div className="flex w-24 flex-col gap-1">
                  <span className={LABEL}>From</span>
                  <Mono className={SAID}>{hourWords(0)}</Mono>
                </div>
              ) : (
                <SelectField
                  id={fromId(stretch.key)}
                  className="w-24"
                  label="From"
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
                label="Plays"
                value={stretch.clockId}
                onChange={(event) => change(withStretchChange(typed, stretch.key, { clockId: event.target.value }))}
              >
                <option value="">No clock</option>
                {clockChoices(programme.clocks, stretch.clockId).map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.name}
                  </option>
                ))}
              </SelectField>
              <Mono className={`${SAID} text-label text-text-muted`}>{stretchWords(typed, stretch.key)}</Mono>
              {typed.stretches.length > 1 && (
                <span className={SAID}>
                  <Button
                    size="sm"
                    aria-label={`Remove the stretch from ${hourWords(stretch.from)}`}
                    onClick={() => change(withoutStretch(typed, stretch.key))}
                  >
                    Remove
                  </Button>
                </span>
              )}
            </fieldset>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
        <Button size="sm" disabled={!canAddStretch(typed)} onClick={() => change(withStretch(typed))}>
          Add a stretch
        </Button>
        <p className="m-0 text-label text-text-muted">
          A stretch starts at its hour, and its clock plays every hour until the next stretch starts.
        </p>
      </div>

      <div className="flex flex-col gap-3 p-4">
        {open > 0 && (
          <Alert
            tone="warning"
            quiet
            title={`${counted(open, "hour", "hours")} of this day ${open === 1 ? "has" : "have"} no clock`}
          >
            Nothing is planned in an hour without a clock: the box plays its emergency list then.
          </Alert>
        )}
        {since && (
          <Alert tone="warning" quiet title={changedBy("day")}>
            Saving puts what stands here in its place.
          </Alert>
        )}
        {save.isError && nameTaken === undefined && (
          <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error)} />
        )}
        <p className="m-0 text-label text-text-muted">{daySavingWords(was, programme)}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {daySaveWords(was === undefined, save.isPending)}
          </Button>
          <Button disabled={save.isPending} onClick={onDone}>
            Leave it as it is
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
      aria-label="Change the week"
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {WEEKDAYS.map((weekday, index) => {
          const chosen = typed[index] ?? "";
          return (
            <SelectField
              key={weekday.name}
              label={weekday.name}
              value={chosen}
              onChange={(event) => {
                if (save.isError) save.reset();
                onChange(withWeekday(typed, index, event.target.value));
              }}
            >
              <option value="">No day</option>
              {dayChoices(programme.dayTemplates, chosen).map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </SelectField>
          );
        })}
      </div>
      {since && (
        <Alert tone="warning" quiet title={changedBy("week")}>
          Saving puts what stands here in its place.
        </Alert>
      )}
      {save.isError && <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error)} />}
      <p className="m-0 text-label text-text-muted">The table shows the week as it would be. {WEEK_SAVING}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          Leave it as it is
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
  const problems = specialProblems(typed, today);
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
      aria-label={was === undefined ? "Add a special day" : `Change ${dayWords(was.day)}`}
    >
      <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
        {was === undefined ? (
          <FormField
            type="date"
            label="Date"
            min={today}
            value={typed.day}
            onChange={(event) => change({ ...typed, day: event.target.value })}
            error={shown.day}
            hint={specialDateHint(typed.day, programme)}
          />
        ) : (
          <div className="flex flex-col gap-1">
            <span className={LABEL}>Date</span>
            <span className={SAID}>{dayWords(was.day)}</span>
          </div>
        )}
        <SelectField
          label="Plays the day"
          value={typed.templateId}
          onChange={(event) => change({ ...typed, templateId: event.target.value })}
          error={shown.templateId}
          hint={specialChoiceHint(typed, programme)}
        >
          <option value="">Choose a day</option>
          {dayChoices(programme.dayTemplates, typed.templateId).map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </SelectField>
      </div>
      {since && (
        <Alert tone="warning" quiet title={changedBy("special day")}>
          Saving puts what stands here in its place.
        </Alert>
      )}
      {save.isError && <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error)} />}
      <p className="m-0 text-label text-text-muted">{SPECIAL_SAVING}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {was === undefined
            ? save.isPending
              ? "Adding…"
              : "Add the special day"
            : save.isPending
              ? "Saving…"
              : "Save"}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          Leave it as it is
        </Button>
      </div>
    </form>
  );
}
