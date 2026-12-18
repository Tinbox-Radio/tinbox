import { useMutation } from "@tanstack/react-query";
import { Alert, Button, CheckField, FormField } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { changeBreakType, makeBreakType, type BreakType } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import {
  blankBreakType,
  breakTypeChange,
  breakTypeProblems,
  breakTypeSaving,
  hasBreakTypeProblems,
  limitNote,
  newBreakTypeOf,
  positionChoices,
  tuneNote,
  tuneOf,
  typedBreakTypeOf,
  typeSaveWords,
  withPosition,
  type TypedBreakType,
  type TypedTune,
} from "../lib/break-type-form-words.ts";
import { byAnother, nameRefused } from "../lib/clock-form-words.ts";
import { say } from "../lib/language.ts";
import { LEAVE_IT, errorWords, issueWords } from "../lib/words.ts";
import { useProgrammeChanged } from "./clock-form.tsx";
import { ItemPicker } from "./item-picker.tsx";
import { useOrgHome } from "./org.tsx";

/**
 * The form that makes a break type or changes one: its name, what a break of it usually holds
 * and may hold, the tunes it opens and closes with, and the places in it a campaign's airing
 * plan may ask for. Its rules and words are in `src/lib/break-type-form-words.ts`.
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
  const lang = useLang();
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
  const all = breakTypeProblems(typed, lang);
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
  const note = limitNote(typed, lang);
  const tuneHint = say(lang, {
    en: "Type a few letters of the tune's title or its code. Left empty, an ad break has none.",
    nl: "Typ een paar letters van de titel of de code van de tune. Leeg heeft een reclameblok er geen.",
  });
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
      aria-label={
        was === undefined
          ? say(lang, { en: "New break type", nl: "Nieuw bloktype" })
          : say(lang, { en: `Change ${was.type.name}`, nl: `${was.type.name} wijzigen` })
      }
    >
      <FormField
        className="max-w-md"
        label={say(lang, { en: "Name", nl: "Naam" })}
        hint={
          was === undefined
            ? say(lang, {
                en: "What the clocks and the campaigns call it, such as After the news.",
                nl: "Hoe de klokken en de campagnes het noemen, zoals Na het nieuws.",
              })
            : undefined
        }
        maxLength={200}
        autoComplete="off"
        value={typed.name}
        onChange={(event) => change({ ...typed, name: event.target.value })}
        error={problems.name ?? nameTaken}
      />
      <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-3">
        <FormField
          label={say(lang, { en: "Its spots usually take", nl: "De spots duren gewoonlijk" })}
          hint={say(lang, {
            en: "As 2:00. An hour is planned with this until the spots of an ad break are known.",
            nl: "Zoals 2:00. Een uur wordt hiermee gepland tot de spots van een reclameblok bekend zijn.",
          })}
          autoComplete="off"
          value={typed.usual}
          onChange={(event) => change({ ...typed, usual: event.target.value })}
          error={problems.usual}
        />
        <FormField
          label={say(lang, { en: "Most spots", nl: "Max. spots" })}
          hint={say(lang, { en: "Empty for no limit.", nl: "Leeg voor geen grens." })}
          inputMode="numeric"
          autoComplete="off"
          value={typed.mostSpots}
          onChange={(event) => change({ ...typed, mostSpots: event.target.value })}
          error={problems.mostSpots}
        />
        <FormField
          label={say(lang, { en: "Most time of its spots", nl: "Max. duur van de spots" })}
          hint={say(lang, { en: "As 3:00. Empty for no limit.", nl: "Zoals 3:00. Leeg voor geen grens." })}
          autoComplete="off"
          value={typed.mostTime}
          onChange={(event) => change({ ...typed, mostTime: event.target.value })}
          error={problems.mostTime}
        />
      </div>
      {note !== null && <Alert tone="warning" quiet title={note} />}
      <div className="grid max-w-3xl items-start gap-4 md:grid-cols-2">
        <TuneField
          label={say(lang, { en: "Opens with", nl: "Opent met" })}
          hint={tuneHint}
          none={say(lang, { en: "Open without a tune", nl: "Openen zonder tune" })}
          tune={typed.opens}
          note={tuneNote(typed.opens, lang)}
          onChange={(opens) => change({ ...typed, opens })}
        />
        <TuneField
          label={say(lang, { en: "Closes with", nl: "Sluit met" })}
          hint={tuneHint}
          none={say(lang, { en: "Close without a tune", nl: "Sluiten zonder tune" })}
          tune={typed.closes}
          note={tuneNote(typed.closes, lang)}
          onChange={(closes) => change({ ...typed, closes })}
        />
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="p-0 text-label font-medium text-text-secondary">
          {say(lang, { en: "An airing plan may ask for", nl: "Een uitzendplan kan vragen om" })}
        </legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {positionChoices(lang).map((choice) => (
            <CheckField
              key={choice.id}
              label={choice.name}
              checked={typed.positions.includes(choice.id)}
              onChange={(event) => change(withPosition(typed, choice.id, event.target.checked))}
            />
          ))}
        </div>
        <p className="m-0 text-label text-text-muted">
          {say(lang, {
            en: "The places in an ad break of this type that a campaign may ask for by name. Any place can always be asked for.",
            nl: "De plaatsen in een reclameblok van dit type waar een campagne bij naam om kan vragen. Om het even welke plaats kan altijd.",
          })}
        </p>
      </fieldset>
      {since && (
        <Alert
          tone="warning"
          quiet
          title={say(lang, {
            en: "This break type was changed by somebody else since this form opened",
            nl: "Iemand anders wijzigde dit bloktype sinds dit formulier openging",
          })}
        >
          {say(lang, {
            en: "Saving changes what differs here from what it was when the form opened.",
            nl: "Bewaren wijzigt wat hier anders is dan toen het formulier openging.",
          })}
        </Alert>
      )}
      {save.isError && nameTaken === undefined && (
        <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error, lang)} />
      )}
      <p className="m-0 text-label text-text-muted">{breakTypeSaving(lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {typeSaveWords(was?.type, save.isPending, lang)}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, LEAVE_IT)}
        </Button>
      </div>
    </form>
  );
}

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
