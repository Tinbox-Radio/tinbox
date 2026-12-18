import { useQuery } from "@tanstack/react-query";
import { Button, Choice, ChoiceList, ContentMark, FormField, Mono } from "@tinbox/ui";
import { useState } from "react";
import type { ItemKind, LibraryItem } from "../api/library.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { itemsQuery } from "../app/queries.ts";
import { PICKER_SHOWS, pickerAsked, pickedLine, resultLine, resultsWords } from "../lib/item-picker-words.ts";
import { say } from "../lib/language.ts";
import { kindMark } from "../lib/library-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { useTyped } from "../lib/use-typed.ts";
import { errorWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";

/** What shows of the item that is chosen. */
export interface Picked {
  title: string;
  artists: readonly string[];
  /** None for an item nothing is known of any more. */
  kind: ItemKind | null;
  lengthMs: number | null;
}

/**
 * One item of the library, chosen by searching for it: the library is too long for a list.
 *
 * While nothing is chosen, a search field with what it finds under it; once something is, the
 * item with a button to choose another. Items that are put away are not found: the search
 * asks the library as its own screen does. The words are in `src/lib/item-picker-words.ts`.
 */
export function ItemPicker({
  label,
  hint,
  picked,
  error,
  onPick,
}: {
  /** What is chosen, as the field is called: "Item". */
  label: string;
  /** What stands under the search field, where the field can say more than how to search. */
  hint?: string;
  /** The item that is chosen now. */
  picked: Picked | null;
  /** What is wrong with the choice. */
  error?: string | undefined;
  onPick: (item: LibraryItem) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const lang = useLang();
  /** The search is open: always while nothing is chosen, and when another is asked for. */
  const [another, setAnother] = useState(false);
  const [asked, setAsked] = useState("");
  const [typed, setTyped] = useTyped(asked, setAsked);
  const searching = picked === null || another;
  const found = useQuery({ ...itemsQuery(api, home.org.id, pickerAsked(asked)), enabled: searching && asked !== "" });

  if (!searching) {
    const mark = picked.kind === null ? null : kindMark(picked.kind);
    const line = pickedLine(picked, lang);
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-label font-medium text-text-secondary">{label}</span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex min-w-0 items-center gap-2">
            {mark !== null && <ContentMark type={mark} />}
            <span className="flex min-w-0 flex-col">
              <span className="wrap-anywhere">{picked.title}</span>
              {line !== null && <span className="text-label font-normal text-text-muted">{line}</span>}
            </span>
          </span>
          <Button size="sm" onClick={() => setAnother(true)}>
            {say(lang, { en: "Choose another", nl: "Een ander kiezen" })}
          </Button>
        </div>
        {error !== undefined && (
          <p className="m-0 text-label text-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  const said =
    asked === "" ? null : resultsWords(asked, found.data, found.isError ? errorWords(found.error, lang) : null, lang);
  const pick = (item: LibraryItem) => {
    onPick(item);
    setAnother(false);
    setTyped("");
    setAsked("");
  };
  const shown = asked === "" ? [] : (found.data?.items.slice(0, PICKER_SHOWS) ?? []);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <FormField
        type="search"
        label={
          picked === null ? label : say(lang, { en: `${label}: choose another`, nl: `${label}: een ander kiezen` })
        }
        placeholder={say(lang, { en: "Search title, artist or code", nl: "Zoek op titel, artiest of code" })}
        hint={
          hint ??
          say(lang, {
            en: "Type a few letters of its title, an artist or its code.",
            nl: "Typ een paar letters van de titel, een artiest of de code.",
          })
        }
        error={error}
        maxLength={100}
        autoComplete="off"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // Enter in a search never sends the form around it. It takes the item when the search
          // for what stands in the field found exactly one.
          event.preventDefault();
          const [only, ...others] = shown;
          if (only !== undefined && others.length === 0 && typed.trim() === asked && !found.isPlaceholderData)
            pick(only);
        }}
      />
      {shown.length > 0 && (
        <div className="overflow-hidden rounded-control border border-line bg-surface">
          <ChoiceList
            aria-label={say(lang, { en: `${label}: what the search found`, nl: `${label}: wat de zoekopdracht vond` })}
          >
            {shown.map((item) => {
              const mark = kindMark(item.kind);
              const line = resultLine(item, lang);
              return (
                <Choice key={item.id} asChild>
                  <button type="button" className="w-full cursor-pointer py-2 text-left" onClick={() => pick(item)}>
                    {mark !== null && <ContentMark type={mark} />}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="wrap-anywhere text-text">{item.title}</span>
                      {line !== null && <span className="text-label font-normal text-text-muted">{line}</span>}
                    </span>
                    {item.lengthMs !== null && <Mono className="text-text-muted">{lengthWords(item.lengthMs)}</Mono>}
                  </button>
                </Choice>
              );
            })}
          </ChoiceList>
        </div>
      )}
      {said !== null && <output className="text-label text-text-muted">{said}</output>}
      {picked !== null && (
        <div>
          <Button size="sm" onClick={() => setAnother(false)}>
            {say(lang, { en: `Keep “${picked.title}”`, nl: `“${picked.title}” houden` })}
          </Button>
        </div>
      )}
    </div>
  );
}
