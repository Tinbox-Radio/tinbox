import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CheckField, FileField, FormField, SelectField } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import {
  ItemKind,
  changeItem,
  makeItem,
  sendItemAudio,
  type Attribute,
  type Category,
  type DayPart,
  type LibraryItem,
} from "../api/library.ts";
import { useApi } from "../app/context.tsx";
import { attributesQuery, categoriesQuery, dayPartsQuery, orgQuery } from "../app/queries.ts";
import {
  cuesChoices,
  asksForCues,
  audioFileProblem,
  audioRefusedWords,
  cuesAsked,
  cuesChoiceOf,
  cuesProblem,
  cuesWords,
  givenWords,
  type CuesChoice,
} from "../lib/item-audio-words.ts";
import {
  cueField,
  CUE_POINTS,
  MAX_ARTISTS,
  blankItem,
  cueProblems,
  cuesChange,
  hasProblems,
  itemChange,
  itemProblems,
  newItemOf,
  typedCuesOf,
  typedOf,
  type ItemProblems,
  type TypedItem,
} from "../lib/item-form-words.ts";
import { KIND_ORDER, categoryTree, cueWords, kindWords } from "../lib/library-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";

/**
 * The forms that make and change a library item: what it is (`ChangeItem`, `AddItem`) and where
 * it starts and ends on air (`ChangeCues`). For who holds `library.edit`; the pages around them
 * are in `library.tsx`.
 *
 * A form sends only what differs from the item as it was read (`itemChange`, `cuesChange` of
 * `src/lib/item-form-words.ts`), so two people who change different things of one item both
 * keep theirs. The API is the judge; what shows at a glance is said before anything is sent.
 */

/** Who may change the library: a programmer or an admin at any of the organisation's stations. */
export const EDIT_LIBRARY = "library.edit";

/**
 * After a change to the library everything read about the organisation is asked again: an
 * item's title and length show on the stations' screens too.
 */
export function useLibraryChanged(): () => Promise<void> {
  const api = useApi();
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: orgQuery(api, home.org.id).queryKey });
}

/** What the fields of an item choose from. A list that has not come yet offers nothing. */
function useChoices(): {
  categories: readonly Category[];
  dayParts: readonly DayPart[];
  attributes: readonly Attribute[];
} {
  const api = useApi();
  const home = useOrgHome();
  const categories = useQuery(categoriesQuery(api, home.org.id)).data ?? [];
  const dayParts = useQuery(dayPartsQuery(api, home.org.id)).data ?? [];
  const attributes = useQuery(attributesQuery(api, home.org.id)).data ?? [];
  return { categories, dayParts, attributes };
}

/** The API's own words about a field it alone can judge: a day part or a category that is gone. */
const refusalWords = (refused: unknown): string | null =>
  issueWords(refused, "dayPartId") ?? issueWords(refused, "categoryIds") ?? issueWords(refused, "attributes");

/** Another title, kind, artists, categories and so on for an item. */
export function ChangeItem({ item, onDone }: { item: LibraryItem; onDone: () => void }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useLibraryChanged();
  const [typed, setTyped] = useState(() => typedOf(item));
  const [tried, setTried] = useState(false);
  const change = itemChange(item, typed);
  const save = useMutation({
    mutationFn: () => changeItem(api, home.org.id, item.id, change ?? {}),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const problems = itemProblems(typed, lang);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasProblems(problems)) return;
    if (change === null) onDone();
    else save.mutate();
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Change ${item.title}`, nl: `${item.title} wijzigen` })}
    >
      <ItemFields
        of={item}
        typed={typed}
        problems={tried ? problems : {}}
        onTyped={(next) => {
          // What the API said to the last try is about that try.
          if (save.isError) save.reset();
          setTyped(next);
        }}
      />
      {save.isError && <Alert tone="error" title={refusalWords(save.error) ?? errorWords(save.error, lang)} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? say(lang, { en: "Saving…", nl: "Bewaren…" }) : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button type="button" disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}

/** A new item: what it is. Its audio comes after it. */
export function AddItem({ onMade }: { onMade: (made: LibraryItem) => void }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useLibraryChanged();
  const [typed, setTyped] = useState(blankItem);
  const [tried, setTried] = useState(false);
  const add = useMutation({
    mutationFn: () => makeItem(api, home.org.id, newItemOf(typed)),
    onSuccess: async (made) => {
      await changed();
      onMade(made);
    },
  });
  const problems = itemProblems(typed, lang);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!hasProblems(problems)) add.mutate();
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: say(lang, { en: "New item", nl: "Nieuw item" }), nl: "Nieuw item" })}
    >
      <ItemFields
        typed={typed}
        problems={tried ? problems : {}}
        onTyped={(next) => {
          if (add.isError) add.reset();
          setTyped(next);
        }}
      />
      {add.isError && <Alert tone="error" title={refusalWords(add.error) ?? errorWords(add.error, lang)} />}
      <div>
        <Button type="submit" variant="primary" disabled={add.isPending || add.isSuccess}>
          {add.isPending
            ? say(lang, { en: "Adding…", nl: "Toevoegen…" })
            : say(lang, { en: "Add the item", nl: "Item toevoegen" })}
        </Button>
      </div>
    </form>
  );
}

const DEPTHS = ["", "pl-4", "pl-8", "pl-12"] as const;
const LEGEND = "p-0 text-label font-medium text-text-secondary";

/** The fields of an item, for a new one or for the one that is changed (`of`). */
function ItemFields({
  of,
  typed,
  problems,
  onTyped,
}: {
  of?: LibraryItem;
  typed: TypedItem;
  problems: ItemProblems;
  onTyped: (next: TypedItem) => void;
}) {
  const lang = useLang();
  const { categories, dayParts, attributes } = useChoices();
  const set = (field: "title" | "year" | "album" | "code" | "dayPartId", value: string) =>
    onTyped({ ...typed, [field]: value });
  const artists = (next: string[]) => onTyped({ ...typed, artists: next });
  // An item may still keep to a day part, or lie in a category, that the lists no longer have.
  const partGone = typed.dayPartId !== "" && !dayParts.some((part) => part.id === typed.dayPartId);
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <FormField
          className="min-w-0 grow-[3] basis-72"
          label={say(lang, { en: say(lang, { en: "Title", nl: "Titel" }), nl: "Titel" })}
          value={typed.title}
          onChange={(event) => set("title", event.target.value)}
          error={problems.title}
          autoComplete="off"
        />
        <SelectField
          className="min-w-0 grow basis-40"
          label={say(lang, { en: say(lang, { en: "Kind", nl: "Soort" }), nl: "Soort" })}
          hint={
            of === undefined
              ? say(lang, {
                  en: "What it is on air: a song, a jingle, a spot.",
                  nl: "Wat het op antenne is: een nummer, een jingle, een spot.",
                })
              : undefined
          }
          value={typed.kind}
          onChange={(event) => {
            const kind = ItemKind.safeParse(event.target.value);
            if (kind.success) onTyped({ ...typed, kind: kind.data });
          }}
        >
          {KIND_ORDER.map((kind) => (
            <option key={kind} value={kind}>
              {kindWords(kind, lang)}
            </option>
          ))}
        </SelectField>
      </div>

      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className={LEGEND}>{say(lang, { en: "Artists", nl: "Artiesten" })}</legend>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {typed.artists.map((name, index) => (
            // The fields of a form never change places while somebody types, so their position names them.
            // oxlint-disable-next-line react/no-array-index-key
            <li key={index} className="flex flex-wrap items-end gap-2">
              <FormField
                className="min-w-0 grow basis-56"
                label={
                  typed.artists.length === 1
                    ? say(lang, { en: "Artist", nl: "Artiest" })
                    : say(lang, { en: `Artist ${index + 1}`, nl: `Artiest ${index + 1}` })
                }
                value={name}
                onChange={(event) => artists(typed.artists.map((was, at) => (at === index ? event.target.value : was)))}
                error={problems.artist?.[index]}
                autoComplete="off"
              />
              {typed.artists.length > 1 && (
                <Button
                  aria-label={say(lang, { en: `Remove artist ${index + 1}`, nl: `Artiest ${index + 1} verwijderen` })}
                  onClick={() => artists(typed.artists.filter((_, at) => at !== index))}
                >
                  {say(lang, { en: "Remove", nl: "Verwijderen" })}
                </Button>
              )}
            </li>
          ))}
        </ul>
        {problems.artists !== undefined && (
          <p className="m-0 text-label text-error" role="alert">
            {problems.artists}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            disabled={typed.artists.length >= MAX_ARTISTS}
            onClick={() => artists([...typed.artists, ""])}
          >
            {say(lang, { en: "Add an artist", nl: "Artiest toevoegen" })}
          </Button>
          <span className="text-label text-text-muted">
            {say(lang, {
              en: "First-named first. A name the library does not have yet becomes a new artist.",
              nl: "De eerstgenoemde eerst. Een naam die de bibliotheek nog niet heeft, wordt een nieuwe artiest.",
            })}
          </span>
        </div>
      </fieldset>

      <div className="flex flex-wrap items-start gap-3">
        <FormField
          className="min-w-0 grow basis-24"
          label={say(lang, { en: say(lang, { en: "Year", nl: "Jaar" }), nl: "Jaar" })}
          value={typed.year}
          onChange={(event) => set("year", event.target.value)}
          error={problems.year}
          inputMode="numeric"
          autoComplete="off"
        />
        <FormField
          className="min-w-0 grow-[3] basis-56"
          label={say(lang, {
            en: say(lang, { en: "Album", nl: "Album" }),
            nl: say(lang, { en: "Album", nl: "Album" }),
          })}
          value={typed.album}
          onChange={(event) => set("album", event.target.value)}
          error={problems.album}
          autoComplete="off"
        />
        <FormField
          className="min-w-0 grow basis-32"
          label={say(lang, { en: say(lang, { en: "Code", nl: "Code" }), nl: say(lang, { en: "Code", nl: "Code" }) })}
          hint={say(lang, {
            en: say(lang, {
              en: "The station's own number for it, such as a spot's.",
              nl: "Het eigen nummer van de zender ervoor, zoals bij een spot.",
            }),
            nl: "Het eigen nummer van de zender ervoor, zoals bij een spot.",
          })}
          value={typed.code}
          onChange={(event) => set("code", event.target.value)}
          error={problems.code}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </div>

      {(dayParts.length > 0 || partGone) && (
        <SelectField
          className="max-w-md"
          label={say(lang, { en: say(lang, { en: "Plays in", nl: "Speelt in" }), nl: "Speelt in" })}
          hint={say(lang, {
            en: say(lang, {
              en: "An item that keeps to a day part is picked only in that part's hours.",
              nl: "Een item dat bij een dagdeel hoort, wordt alleen in de uren van dat dagdeel gekozen.",
            }),
            nl: "Een item dat bij een dagdeel hoort, wordt alleen in de uren van dat dagdeel gekozen.",
          })}
          value={typed.dayPartId}
          onChange={(event) => set("dayPartId", event.target.value)}
        >
          <option value="">{say(lang, { en: "Any hour", nl: "Elk uur" })}</option>
          {partGone && (
            <option value={typed.dayPartId}>
              {say(lang, { en: "A day part that is gone", nl: "Een dagdeel dat niet meer bestaat" })}
            </option>
          )}
          {dayParts.map((part) => (
            <option key={part.id} value={part.id}>
              {part.name}
            </option>
          ))}
        </SelectField>
      )}

      {categories.length > 0 && (
        <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
          <legend className={LEGEND}>{say(lang, { en: "Categories", nl: "Categorieën" })}</legend>
          <div className="flex max-h-64 flex-col overflow-y-auto rounded-control border border-line bg-surface px-3 py-2">
            {categoryTree(categories).map(({ category, depth }) => (
              <CheckField
                key={category.id}
                className={DEPTHS[Math.min(depth, DEPTHS.length - 1)] ?? ""}
                label={category.name}
                checked={typed.categoryIds.includes(category.id)}
                onChange={(event) =>
                  onTyped({
                    ...typed,
                    categoryIds: event.target.checked
                      ? [...typed.categoryIds, category.id]
                      : typed.categoryIds.filter((id) => id !== category.id),
                  })
                }
              />
            ))}
          </div>
          <span className="text-label text-text-muted">
            {say(lang, {
              en: "A rotation picks from the categories a clock names: an item in none of them is only played where a clock names the item itself.",
              nl: "Een rotatie kiest uit de categorieën die een klok noemt: een item in geen ervan speelt alleen waar een klok het item zelf noemt.",
            })}
          </span>
        </fieldset>
      )}

      {attributes.length > 0 && (
        <div className="flex flex-wrap items-start gap-3">
          {attributes.map((attribute) => {
            const value = typed.attributes[attribute.id] ?? "";
            const gone = value !== "" && !attribute.values.some((one) => one.id === value);
            return (
              <SelectField
                key={attribute.id}
                className="max-w-md min-w-0 grow basis-40"
                label={attribute.name}
                value={value}
                onChange={(event) =>
                  onTyped({ ...typed, attributes: { ...typed.attributes, [attribute.id]: event.target.value } })
                }
              >
                <option value="">{say(lang, { en: "Not said", nl: "Niet vermeld" })}</option>
                {gone && (
                  <option value={value}>
                    {say(lang, { en: "A value that is gone", nl: "Een waarde die niet meer bestaat" })}
                  </option>
                )}
                {attribute.values.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </SelectField>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Other cue points for an item: each a place in its file, or nothing. */
export function ChangeCues({ item, onDone }: { item: LibraryItem; onDone: () => void }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useLibraryChanged();
  const [typed, setTyped] = useState(() => typedCuesOf(item));
  const [tried, setTried] = useState(false);
  const problems = cueProblems(item, typed, lang);
  const save = useMutation({
    mutationFn: () => {
      const cues = cuesChange(item, typed);
      return cues === undefined ? Promise.resolve(item) : changeItem(api, home.org.id, item.id, { cues });
    },
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasProblems(problems)) return;
    if (cuesChange(item, typed) === undefined) onDone();
    else save.mutate();
  };
  const fileMs = item.audio?.durationMs ?? null;
  const none = CUE_POINTS.every((point) => typed[point].trim() === "");
  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Cue points of ${item.title}`, nl: `Cuepunten van ${item.title}` })}
    >
      <p className="m-0 text-text-secondary">
        {say(lang, {
          en: "A cue point is a place in the file, written as minutes and seconds: 3:25, or 3:25.4 to the tenth.",
          nl: "Een cuepunt is een plaats in het bestand, geschreven als minuten en seconden: 3:25, of 3:25.4 tot op het tiende.",
        })}{" "}
        {fileMs === null
          ? say(lang, { en: "How long the file is, is not known.", nl: "Hoe lang het bestand is, is niet gekend." })
          : say(lang, { en: `The file is ${cueWords(fileMs)} long.`, nl: `Het bestand is ${cueWords(fileMs)} lang.` })}
      </p>
      <div className="flex flex-wrap items-start gap-3">
        {CUE_POINTS.map((point) => (
          <FormField
            key={point}
            className="min-w-0 grow basis-40"
            label={cueField(point, lang).label}
            hint={cueField(point, lang).hint}
            value={typed[point]}
            onChange={(event) => {
              if (save.isError) save.reset();
              setTyped({ ...typed, [point]: event.target.value });
            }}
            error={tried ? problems[point] : undefined}
            inputMode="decimal"
            autoComplete="off"
          />
        ))}
      </div>
      {none && item.cues !== null && (
        <p className="m-0 text-text-secondary">
          {say(lang, {
            en: "Without cue points the file plays from its first second to its last.",
            nl: "Zonder cuepunten speelt het bestand van de eerste tot de laatste seconde.",
          })}
        </p>
      )}
      {save.isError && <Alert tone="error" title={errorWords(save.error, lang)} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? say(lang, { en: "Saving…", nl: "Bewaren…" }) : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button type="button" disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave them as they are", nl: "Laat ze zoals ze zijn" })}
        </Button>
      </div>
    </form>
  );
}

/**
 * A file sent in as the item's audio: the first one, or one that takes the place of another.
 * The browser hands the file to the API as it is; what is in it only the API can tell. `onDone`
 * gets what to say once the item plays the file, and nothing when the form is left.
 */
export function SendAudio({ item: read, onDone }: { item: LibraryItem; onDone: (said: string | null) => void }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useLibraryChanged();
  // The form asks about the item as it was when it opened, also while the item is read again.
  const [item] = useState(read);
  const [file, setFile] = useState<File | null>(null);
  const [choice, setChoice] = useState<CuesChoice | null>(null);
  const [tried, setTried] = useState(false);
  const send = useMutation({
    mutationFn: (chosen: File) =>
      sendItemAudio(api, home.org.id, item.id, chosen, chosen.name, cuesAsked(item, choice)),
    onSuccess: async (given) => {
      await changed();
      onDone(givenWords(given, lang));
    },
  });
  const problem = audioFileProblem(file, lang);
  const unsaid = cuesProblem(item, choice, lang);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (file === null || problem !== null || unsaid !== null) return;
    send.mutate(file);
  };
  const stays = cuesWords(item, lang);
  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Audio for ${item.title}`, nl: `Audio voor ${item.title}` })}
    >
      <FileField
        label={say(lang, { en: `Audio file for ${item.title}`, nl: `Audiobestand voor ${item.title}` })}
        hint={
          item.audio === null
            ? say(lang, {
                en: "1 GB at most. Tinbox measures it and stores it, and the item plays it from then on.",
                nl: "Hoogstens 1 GB. Tinbox meet het en slaat het op, en het item speelt het vanaf dan.",
              })
            : say(lang, {
                en: "1 GB at most. Tinbox measures it and stores it, and the item plays it instead of the file it has.",
                nl: "Hoogstens 1 GB. Tinbox meet het en slaat het op, en het item speelt het in de plaats van zijn huidige bestand.",
              })
        }
        accept="audio/*,.mp3,.mp2,.wav,.aif,.aiff,.flac,.ogg"
        disabled={send.isPending}
        onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          // What was said of the last file is about that file.
          send.reset();
        }}
        error={(tried ? problem : null) ?? (send.isError ? audioRefusedWords(send.error, lang) : null)}
      />
      {asksForCues(item) ? (
        <SelectField
          className="max-w-md"
          label={say(lang, { en: say(lang, { en: "Its cue points", nl: "De cuepunten" }), nl: "De cuepunten" })}
          hint={say(lang, {
            en: say(lang, {
              en: "They were set for the file it has. In another recording they lie elsewhere.",
              nl: "Ze werden gezet voor het bestand dat het heeft. In een andere opname liggen ze elders.",
            }),
            nl: "Ze werden gezet voor het bestand dat het heeft. In een andere opname liggen ze elders.",
          })}
          value={choice ?? ""}
          disabled={send.isPending}
          onChange={(event) => setChoice(cuesChoiceOf(event.target.value))}
          error={tried ? unsaid : undefined}
        >
          <option value="">{say(lang, { en: "Choose…", nl: "Kies…" })}</option>
          {cuesChoices(lang).map((offered) => (
            <option key={offered.value} value={offered.value}>
              {offered.label}
            </option>
          ))}
        </SelectField>
      ) : (
        stays !== null && <p className="m-0 text-text-secondary">{stays}</p>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={send.isPending}>
          {send.isPending
            ? say(lang, { en: "Sending…", nl: "Uploaden…" })
            : say(lang, { en: "Send it in", nl: "Uploaden" })}
        </Button>
        <Button type="button" disabled={send.isPending} onClick={() => onDone(null)}>
          {item.audio === null
            ? say(lang, { en: "Not now", nl: "Niet nu" })
            : say(lang, { en: "Leave the file as it is", nl: "Laat het bestand zoals het is" })}
        </Button>
      </div>
    </form>
  );
}
