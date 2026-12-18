import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, ContentMark, FormField, Mono, SelectField } from "@tinbox/ui";
import { poolKey } from "@tinbox/scheduler";
import { useState, type FormEvent } from "react";
import type { LibraryItem } from "../api/library.ts";
import { makeClock, saveClock, type Clock, type Pool, type Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { categoriesQuery, poolQuery, stationKey } from "../app/queries.ts";
import {
  KIND_ORDER,
  kindWords,
  MAX_NAME,
  MAX_PLACES,
  MAX_SLOT_CATEGORIES,
  startsChoices,
  atHint,
  blankClock,
  bodyOf,
  byAnother,
  categoryChoices,
  choicesOf,
  clockProblems,
  hasClockProblems,
  isChanged,
  nameRefused,
  namedOf,
  namesWith,
  nothingToChoose,
  saveWords,
  savingWords,
  sketchOf,
  startsOf,
  typedOf,
  uncountedPools,
  withChange,
  withMove,
  withPlace,
  withoutPlace,
  type ClockProblems,
  type PlaceProblems,
  type TypedPlace,
} from "../lib/clock-form-words.ts";
import { pastTheHour, rowLengthWords, type ClockRow, type Names } from "../lib/clock-words.ts";
import { categoryTree, type TreeRow } from "../lib/library-words.ts";
import { markOf } from "../lib/on-air-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { ClockFigures } from "./clock-sketch.tsx";
import { ItemPicker, type Picked } from "./item-picker.tsx";
import { useOrgHome } from "./org.tsx";

/**
 * The form that makes a clock and changes one, for who holds `programming.edit` at the
 * station; the pages around it are in `clocks.tsx`.
 *
 * A clock is saved whole, so the form holds every place (`TypedClock` of
 * `src/lib/clock-form-words.ts`, where the rules are). Above the places stands the hour as
 * the clock in the form would lie in it, laid out as the Clocks page lays out a saved one, so
 * that whoever builds a clock sees where the news falls before anything is saved.
 */

/** Who may change what a station sounds like: its admins and programmers. */
export const EDIT_CLOCKS = "programming.edit";

/** After a change to the programming everything read about the station is asked again: its hours and breaks follow its clocks. */
export function useProgrammeChanged(stationId: string): () => Promise<void> {
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: stationKey(home.org.id, stationId) });
}

/** What the pools that are asked for say so far: the ones that came, and how the others stand. */
function useCounted(
  stationId: string,
  keys: readonly string[],
): { pools: Record<string, Pool>; counting: ReadonlySet<string>; failed: ReadonlySet<string> } {
  const api = useApi();
  const home = useOrgHome();
  const asked = useQueries({ queries: keys.map((key) => poolQuery(api, home.org.id, stationId, key)) });
  const pools: Record<string, Pool> = {};
  const counting = new Set<string>();
  const failed = new Set<string>();
  for (const [index, key] of keys.entries()) {
    const answer = asked[index];
    if (answer?.data !== undefined) pools[key] = answer.data;
    else if (answer?.isError === true) failed.add(key);
    else counting.add(key);
  }
  return { pools, counting, failed };
}

const GONE: Picked = { title: "An item that is no longer in the library", artists: [], kind: null, lengthMs: null };

export function ClockEditor({
  stationId,
  clock,
  programme,
  onDone,
}: {
  stationId: string;
  /** The clock that is changed; none for a new one. */
  clock?: Clock;
  programme: Programme;
  /** The form is left: with the clock as it was saved, or with nothing when nothing was. */
  onDone: (saved: Clock | null) => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  // The form is about the clock as it was when it opened, whatever is read of it since.
  const [was] = useState(clock);
  const [typed, setTyped] = useState(() => (was === undefined ? blankClock() : typedOf(was)));
  const [tried, setTried] = useState(false);
  /** The items chosen in this form, which the programme does not name yet. */
  const [picked, setPicked] = useState<Readonly<Record<string, ReturnType<typeof namedOf>>>>({});
  const categories = useQuery(categoriesQuery(api, home.org.id)).data;
  // What a slot of the form picks from that no saved clock does is asked of the API, once per set.
  const asked = useCounted(stationId, uncountedPools(typed, programme.pools));

  const names: Names = namesWith(programme, { categories: categories ?? [], items: picked, pools: asked.pools });
  const sketch = sketchOf(typed, names, lang);
  const tree = categoryTree(categories ?? []);

  const save = useMutation({
    mutationFn: () => {
      const body = bodyOf(typed, was?.archived ?? false);
      return was === undefined
        ? makeClock(api, home.org.id, stationId, body)
        : saveClock(api, home.org.id, stationId, was.id, body);
    },
    onSuccess: async (saved) => {
      await changed();
      onDone(saved);
    },
  });
  const problems = clockProblems(typed, lang);
  const shown: ClockProblems = tried ? problems : { byPlace: {} };
  const change = (next: typeof typed) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasClockProblems(problems)) return;
    if (was !== undefined && !isChanged(was, typed)) onDone(null);
    else save.mutate();
  };
  const wrong = tried && hasClockProblems(problems);
  const nameTaken = nameRefused(save.error);
  // Somebody else saved it meanwhile; our own save is read again before the form closes, and is not that.
  const since = was !== undefined && clock !== undefined && clock.updatedAt !== was.updatedAt && byAnother(save.status);

  return (
    <form
      className="flex flex-col"
      onSubmit={submit}
      noValidate
      aria-label={
        was === undefined
          ? say(lang, { en: "New clock", nl: "Nieuwe klok" })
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
                  en: "What the days of the week call it, such as Daytime.",
                  nl: "Hoe de dagen van de week ze noemen, zoals Overdag.",
                })
              : undefined
          }
          value={typed.name}
          onChange={(event) => change({ ...typed, name: event.target.value })}
          error={shown.name ?? nameTaken}
          maxLength={MAX_NAME}
          autoComplete="off"
        />
      </div>

      <ClockFigures clock={sketch.clock} rows={sketch.rows} names={names} />

      {typed.places.length === 0 ? (
        <p className="m-0 border-b border-line p-4 text-text-secondary">
          {say(lang, {
            en: "No places yet. A clock lists what an hour holds, from first to last: a slot is filled with a pick from its categories, an item, a bulletin and an ad break play as they are.",
            nl: "Nog geen plaatsen. Een klok somt op wat een uur bevat, in de volgorde waarin het speelt: een keuzeplaats wordt gevuld met een keuze uit haar categorieën, een item, een bulletin en een reclameblok spelen zoals ze zijn.",
          })}
        </p>
      ) : (
        <ol
          className="m-0 flex list-none flex-col p-0"
          aria-label={say(lang, {
            en: say(lang, { en: "The places of the clock", nl: "De plaatsen van de klok" }),
            nl: "De plaatsen van de klok",
          })}
        >
          {typed.places.map((place, index) => {
            const key = place.kind === "category" && place.categoryIds.length > 0 ? poolKey(place.categoryIds) : null;
            return (
              <li key={place.key} className="border-b border-line p-4">
                <Place
                  number={index + 1}
                  last={index === typed.places.length - 1}
                  place={place}
                  row={sketch.byPlace.get(place.key)}
                  counting={key !== null && asked.counting.has(key)}
                  uncounted={key !== null && asked.failed.has(key)}
                  problems={shown.byPlace[place.key]}
                  programme={programme}
                  names={names}
                  tree={tree}
                  onChange={(next) => change(withChange(typed, place.key, next))}
                  onPick={(item) => {
                    setPicked((before) => ({ ...before, [item.id]: namedOf(item) }));
                    change(withChange(typed, place.key, { itemId: item.id }));
                  }}
                  onMove={(by) => change(withMove(typed, place.key, by))}
                  onRemove={() => change(withoutPlace(typed, place.key))}
                />
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-col gap-2 border-b border-line p-4">
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="p-0 text-label font-medium text-text-secondary">
            {say(lang, { en: "Add a place at the end", nl: "Plaats toevoegen aan het einde" })}
          </legend>
          <div className="flex flex-wrap gap-2">
            {KIND_ORDER.map((kind) => (
              <Button
                key={kind}
                size="sm"
                disabled={typed.places.length >= MAX_PLACES}
                onClick={() => change(withPlace(typed, kind))}
              >
                {kindWords(kind, lang).add}
              </Button>
            ))}
          </div>
        </fieldset>
        {shown.places !== undefined && (
          <p className="m-0 text-label text-error" role="alert">
            {shown.places}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3 p-4">
        {since && (
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: say(lang, {
                en: "This clock was saved by somebody else since this form opened",
                nl: "Iemand anders bewaarde deze klok sinds dit formulier openging",
              }),
              nl: "Iemand anders bewaarde deze klok sinds dit formulier openging",
            })}
          >
            {say(lang, {
              en: "Saving puts what stands here in its place.",
              nl: "Bewaren zet wat hier staat in de plaats.",
            })}
          </Alert>
        )}
        {wrong && (
          <Alert
            tone="error"
            quiet
            title={say(lang, {
              en: say(lang, { en: "Not saved yet", nl: "Nog niet bewaard" }),
              nl: "Nog niet bewaard",
            })}
          >
            {say(lang, {
              en: "Something above is still to be chosen or put right.",
              nl: "Hierboven moet nog iets gekozen of rechtgezet worden.",
            })}
          </Alert>
        )}
        {save.isError && nameTaken === undefined && (
          <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error, lang)} />
        )}
        {was !== undefined && <p className="m-0 text-label text-text-muted">{savingWords(was, programme, lang)}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {saveWords(was === undefined, save.isPending, lang)}
          </Button>
          <Button disabled={save.isPending} onClick={() => onDone(null)}>
            {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** One place of the form: what it is, where it falls in the sketch, what plays and how it starts. */
function Place({
  number,
  last,
  place,
  row,
  counting,
  uncounted,
  problems,
  programme,
  names,
  tree,
  onChange,
  onPick,
  onMove,
  onRemove,
}: {
  number: number;
  last: boolean;
  place: TypedPlace;
  /** Its row in the sketch; none while something of it is still to be chosen. */
  row: ClockRow | undefined;
  /** What its slot picks from is being counted, or could not be. */
  counting: boolean;
  uncounted: boolean;
  problems: PlaceProblems | undefined;
  programme: Programme;
  names: Names;
  tree: readonly TreeRow[];
  onChange: (change: Partial<Omit<TypedPlace, "key">>) => void;
  onPick: (item: LibraryItem) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const lang = useLang();
  const word = kindWords(place.kind, lang).word;
  const mark = row === undefined ? null : markOf(row.content);
  const length = row === undefined ? null : rowLengthWords(row);
  const named = place.itemId === null ? undefined : names.items[place.itemId];
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="sr-only">{say(lang, { en: `Place ${number}`, nl: `Plaats ${number}` })}</legend>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Mono className="text-text-muted">{number}</Mono>
        <span className="flex items-center gap-2 font-semibold">
          {mark !== null && <ContentMark type={mark} />}
          {word}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-text-secondary">
          {counting ? (
            <span className="text-text-muted">
              {say(lang, { en: "Counting what it picks from…", nl: "Tellen waaruit ze kiest…" })}
            </span>
          ) : uncounted ? (
            <span className="text-text-muted">
              {say(lang, {
                en: "What it picks from could not be counted just now",
                nl: "Waaruit ze kiest, kon net niet geteld worden",
              })}
            </span>
          ) : row === undefined ? (
            <span className="text-text-muted">
              {say(lang, { en: "Not in the sketch yet", nl: "Nog niet in de schets" })}
            </span>
          ) : (
            <>
              {row.offsetMs !== null && (
                <Mono className={row.exact ? "font-semibold text-text" : undefined}>{pastTheHour(row.offsetMs)}</Mono>
              )}
              {length !== null && <Mono>{length}</Mono>}
              {place.kind === "category" && row.detail !== null && <span>{row.detail}</span>}
              {row.checks.map((check) => (
                <Badge key={check.word} tone={check.tone}>
                  {check.word}
                </Badge>
              ))}
            </>
          )}
        </span>
        <span className="ml-auto flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            aria-label={say(lang, { en: `Move place ${number} up`, nl: `Plaats ${number} omhoog` })}
            disabled={number === 1}
            onClick={() => onMove(-1)}
          >
            {say(lang, { en: "Up", nl: "Omhoog" })}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={say(lang, { en: `Move place ${number} down`, nl: `Plaats ${number} omlaag` })}
            disabled={last}
            onClick={() => onMove(1)}
          >
            {say(lang, { en: "Down", nl: "Omlaag" })}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={say(lang, { en: `Remove place ${number}`, nl: `Plaats ${number} verwijderen` })}
            onClick={onRemove}
          >
            {say(lang, { en: "Remove", nl: "Verwijderen" })}
          </Button>
        </span>
      </div>

      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 grow-[3] basis-72">
          {place.kind === "category" && (
            <SlotFields
              place={place}
              tree={tree}
              nothing={nothingToChoose("category", programme, tree.length, lang)}
              error={problems?.what}
              onChange={(categoryIds) => onChange({ categoryIds })}
            />
          )}
          {place.kind === "item" && (
            <ItemPicker
              label={say(lang, {
                en: say(lang, { en: "Item", nl: "Item" }),
                nl: say(lang, { en: "Item", nl: "Item" }),
              })}
              picked={
                place.itemId === null
                  ? null
                  : named === undefined
                    ? GONE
                    : { title: named.title, artists: named.artists, kind: named.kind, lengthMs: named.lengthMs }
              }
              error={problems?.what}
              onPick={onPick}
            />
          )}
          {place.kind === "bulletin" && (
            <SelectField
              label={say(lang, { en: say(lang, { en: "Feed", nl: "Rubriek" }), nl: "Rubriek" })}
              hint={
                nothingToChoose("bulletin", programme, tree.length, lang) ??
                say(lang, {
                  en: "Its newest bulletin plays, with its jingles.",
                  nl: "Het nieuwste bulletin speelt, met zijn jingles.",
                })
              }
              value={place.feedId ?? ""}
              onChange={(event) => onChange({ feedId: event.target.value === "" ? null : event.target.value })}
              error={problems?.what}
            >
              <option value="">{say(lang, { en: "Choose a feed", nl: "Kies een rubriek" })}</option>
              {choicesOf(
                programme.feeds,
                place.feedId,
                say(lang, { en: "A feed that is gone", nl: "Een rubriek die er niet meer is" }),
                lang,
              ).map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </SelectField>
          )}
          {place.kind === "break" && (
            <SelectField
              label={say(lang, { en: say(lang, { en: "Break type", nl: "Bloktype" }), nl: "Bloktype" })}
              hint={
                nothingToChoose("break", programme, tree.length, lang) ??
                say(lang, {
                  en: "The ads planned for the hour play here.",
                  nl: "De reclame die voor het uur gepland is, speelt hier.",
                })
              }
              value={place.breakTypeId ?? ""}
              onChange={(event) => onChange({ breakTypeId: event.target.value === "" ? null : event.target.value })}
              error={problems?.what}
            >
              <option value="">{say(lang, { en: "Choose a break type", nl: "Kies een bloktype" })}</option>
              {choicesOf(
                programme.breakTypes,
                place.breakTypeId,
                say(lang, { en: "A break type that is gone", nl: "Een bloktype dat er niet meer is" }),
                lang,
              ).map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </SelectField>
          )}
        </div>
        <SelectField
          className="min-w-0 grow basis-52"
          label={say(lang, { en: say(lang, { en: "Starts", nl: "Start" }), nl: "Start" })}
          value={place.starts}
          onChange={(event) => {
            const starts = startsOf(event.target.value);
            if (starts !== null) onChange({ starts });
          }}
        >
          {startsChoices(lang).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.word}
            </option>
          ))}
        </SelectField>
        {place.starts !== "follow" && (
          <FormField
            className="min-w-0 grow basis-40"
            label={say(lang, { en: say(lang, { en: "At", nl: "Op" }), nl: "Op" })}
            placeholder="30:00"
            hint={atHint(place.starts, lang)}
            value={place.at}
            onChange={(event) => onChange({ at: event.target.value })}
            error={problems?.at}
            maxLength={5}
            autoComplete="off"
          />
        )}
      </div>
    </fieldset>
  );
}

/** What a slot picks from: a category, and as many more as it should pick from as well. */
function SlotFields({
  place,
  tree,
  nothing,
  error,
  onChange,
}: {
  place: TypedPlace;
  tree: readonly TreeRow[];
  /** Why there is nothing to choose from, when there is nothing. */
  nothing: string | null;
  error: string | undefined;
  onChange: (categoryIds: string[]) => void;
}) {
  const lang = useLang();
  /** The choice of one more category is open. */
  const [more, setMore] = useState(false);
  const ids = place.categoryIds;
  const taken = new Set(ids);
  const choices = categoryChoices(tree);
  const known = new Set(choices.map((choice) => choice.id));
  const nameOf = (id: string): string =>
    tree.find((row) => row.category.id === id)?.category.name ??
    say(lang, { en: "a category that is gone", nl: "een categorie die er niet meer is" });
  // A category the slot has already is not offered a second time.
  const options = (own: string | null) =>
    choices.map((choice) => (
      <option key={choice.id} value={choice.id} disabled={taken.has(choice.id) && choice.id !== own}>
        {choice.name}
      </option>
    ));
  const adding = ids.length === 0 || (more && ids.length < MAX_SLOT_CATEGORIES);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {ids.map((id, index) => (
        <div key={id} className="flex flex-wrap items-end gap-2">
          <SelectField
            className="min-w-0 grow basis-56"
            label={
              index === 0
                ? say(lang, { en: "Picks from", nl: "Kiest uit" })
                : say(lang, { en: "Or from", nl: "Of uit" })
            }
            value={id}
            onChange={(event) => onChange(ids.map((was, at) => (at === index ? event.target.value : was)))}
          >
            {!known.has(id) && (
              <option value={id}>
                {say(lang, { en: "A category that is gone", nl: "Een categorie die er niet meer is" })}
              </option>
            )}
            {options(id)}
          </SelectField>
          {ids.length > 1 && (
            <Button
              aria-label={say(lang, { en: `Do not pick from ${nameOf(id)}`, nl: `Niet kiezen uit ${nameOf(id)}` })}
              onClick={() => onChange(ids.filter((was) => was !== id))}
            >
              {say(lang, { en: "Remove", nl: "Verwijderen" })}
            </Button>
          )}
        </div>
      ))}
      {adding && (
        <SelectField
          label={
            ids.length === 0
              ? say(lang, { en: "Picks from", nl: "Kiest uit" })
              : say(lang, { en: "Or from", nl: "Of uit" })
          }
          hint={
            ids.length === 0
              ? (nothing ??
                say(lang, {
                  en: "A song, or whatever the category holds, is picked when the hour is generated.",
                  nl: "Een nummer, of wat de categorie ook bevat, wordt gekozen als het uur gegenereerd wordt.",
                }))
              : undefined
          }
          value=""
          onChange={(event) => {
            if (event.target.value === "") return;
            onChange([...ids, event.target.value]);
            setMore(false);
          }}
          error={ids.length === 0 ? error : undefined}
        >
          <option value="">
            {ids.length === 0
              ? say(lang, { en: "Choose a category", nl: "Kies een categorie" })
              : say(lang, { en: "Choose another category", nl: "Kies een andere categorie" })}
          </option>
          {options(null)}
        </SelectField>
      )}
      {ids.length > 0 && error !== undefined && (
        <p className="m-0 text-label text-error" role="alert">
          {error}
        </p>
      )}
      {ids.length > 0 && !adding && ids.length < MAX_SLOT_CATEGORIES && tree.length > ids.length && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setMore(true)}>
            {say(lang, { en: "Pick from another category as well", nl: "Kies ook uit een andere categorie" })}
          </Button>
        </div>
      )}
    </div>
  );
}
