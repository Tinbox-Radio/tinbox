import { useMutation } from "@tanstack/react-query";
import { Alert, Button, CheckField, FormField } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { changeBreakType, makeBreakType, type BreakType } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import {
  blankBreakType,
  BREAK_TYPE_SAVING,
  breakTypeChange,
  breakTypeProblems,
  hasBreakTypeProblems,
  limitNote,
  newBreakTypeOf,
  POSITION_CHOICES,
  tuneNote,
  tuneOf,
  typedBreakTypeOf,
  typeSaveWords,
  withPosition,
  type TypedBreakType,
  type TypedTune,
} from "../lib/break-type-form-words.ts";
import { byAnother, nameRefused } from "../lib/clock-form-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { useProgrammeChanged } from "./clock-form.tsx";
import { ItemPicker } from "./item-picker.tsx";
import { useOrgHome } from "./org.tsx";

/**
 * The form that makes a break type or changes one: its name, what a break of it usually holds
 * and may hold, the tunes it opens and closes with, and the places in it a campaign's rule may
 * ask for. Its rules and words are in `src/lib/break-type-form-words.ts`.
 *
 * A new break type is sent whole; a change sends only what differs, and a form that says what
 * the break type says sends nothing. The API plans the campaigns again after either.
 */
export function BreakTypeEditor({
  stationId,
  id,
  type,
  onDone,
}: {
  stationId: string;
  /** The break type that is changed, with its id; neither for a new one. */
  id?: string;
  type?: BreakType;
  /** The form is left, with the break type saved or not. */
  onDone: () => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  // The form is about the break type as it was when it opened, whatever is read of it since.
  const [was] = useState(id === undefined || type === undefined ? undefined : { id, type });
  const [typed, setTyped] = useState(() => (was === undefined ? blankBreakType() : typedBreakTypeOf(was.type)));
  const [tried, setTried] = useState(false);

  const save = useMutation({
    mutationFn: async (): Promise<void> => {
      if (was === undefined) {
        const body = newBreakTypeOf(typed);
        if (body !== null) await makeBreakType(api, home.org.id, stationId, body);
        return;
      }
      const change = breakTypeChange(was.type, typed);
      if (change !== null) await changeBreakType(api, home.org.id, stationId, was.id, change);
    },
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const all = breakTypeProblems(typed);
  const problems = tried ? all : {};
  const change = (next: TypedBreakType) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasBreakTypeProblems(all)) return;
    if (was !== undefined && breakTypeChange(was.type, typed) === null) onDone();
    else save.mutate();
  };
  const nameTaken = nameRefused(save.error);
  const note = limitNote(typed);
  // Somebody else's change shows as a break type that no longer says what this form opened with.
  const since =
    was !== undefined &&
    type !== undefined &&
    breakTypeChange(type, typedBreakTypeOf(was.type)) !== null &&
    byAnother(save.status);

  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={was === undefined ? "New break type" : `Change ${was.type.name}`}
    >
      <FormField
        className="max-w-md"
        label="Name"
        hint={was === undefined ? "What the clocks and the campaigns call it, such as After the news." : undefined}
        maxLength={200}
        autoComplete="off"
        value={typed.name}
        onChange={(event) => change({ ...typed, name: event.target.value })}
        error={problems.name ?? nameTaken}
      />
      <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-3">
        <FormField
          label="Its spots usually take"
          hint="As 2:00. An hour is planned with this until the spots of a break are known."
          autoComplete="off"
          value={typed.usual}
          onChange={(event) => change({ ...typed, usual: event.target.value })}
          error={problems.usual}
        />
        <FormField
          label="Most spots"
          hint="Empty for no limit."
          inputMode="numeric"
          autoComplete="off"
          value={typed.mostSpots}
          onChange={(event) => change({ ...typed, mostSpots: event.target.value })}
          error={problems.mostSpots}
        />
        <FormField
          label="Most time of its spots"
          hint="As 3:00. Empty for no limit."
          autoComplete="off"
          value={typed.mostTime}
          onChange={(event) => change({ ...typed, mostTime: event.target.value })}
          error={problems.mostTime}
        />
      </div>
      {note !== null && <Alert tone="warning" quiet title={note} />}
      <div className="grid max-w-3xl items-start gap-4 md:grid-cols-2">
        <TuneField
          label="Opens with"
          hint={TUNE_HINT}
          none="Open without a tune"
          tune={typed.opens}
          note={tuneNote(typed.opens)}
          onChange={(opens) => change({ ...typed, opens })}
        />
        <TuneField
          label="Closes with"
          hint={TUNE_HINT}
          none="Close without a tune"
          tune={typed.closes}
          note={tuneNote(typed.closes)}
          onChange={(closes) => change({ ...typed, closes })}
        />
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="p-0 text-label font-medium text-text-secondary">A rule may ask for</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {POSITION_CHOICES.map((choice) => (
            <CheckField
              key={choice.id}
              label={choice.name}
              checked={typed.positions.includes(choice.id)}
              onChange={(event) => change(withPosition(typed, choice.id, event.target.checked))}
            />
          ))}
        </div>
        <p className="m-0 text-label text-text-muted">
          The places in a break of this type that a campaign may ask for by name. Any place can always be asked for.
        </p>
      </fieldset>
      {since && (
        <Alert tone="warning" quiet title="This break type was changed by somebody else since this form opened">
          Saving changes what differs here from what it was when the form opened.
        </Alert>
      )}
      {save.isError && nameTaken === undefined && (
        <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error)} />
      )}
      <p className="m-0 text-label text-text-muted">{BREAK_TYPE_SAVING}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {typeSaveWords(was?.type, save.isPending)}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          Leave it as it is
        </Button>
      </div>
    </form>
  );
}

const TUNE_HINT = "Type a few letters of the tune's title or its code. Left empty, a break has none.";

/**
 * One item of the library that something plays, or none: the tune a break or a bulletin opens
 * or closes with, the item that stands in for a bulletin. A form that has one of these says
 * what it is called, how to find it, and what follows when it cannot go on air (`note`).
 */
export function TuneField({
  label,
  hint,
  none,
  tune,
  note,
  error,
  onChange,
}: {
  label: string;
  /** Under the search field: how to find the item, and what leaving it empty means. */
  hint: string;
  /** The button that takes the item away; left out where one has to be chosen. */
  none?: string;
  tune: TypedTune | null;
  /** Said under an item that cannot go on air as it is. */
  note: string | null;
  /** What is wrong with the choice. */
  error?: string | undefined;
  onChange: (tune: TypedTune | null) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ItemPicker label={label} hint={hint} picked={tune} error={error} onPick={(item) => onChange(tuneOf(item))} />
      {note !== null && <p className="m-0 text-label text-warning">{note}</p>}
      {tune !== null && none !== undefined && (
        <div>
          <Button size="sm" onClick={() => onChange(null)}>
            {none}
          </Button>
        </div>
      )}
    </div>
  );
}
