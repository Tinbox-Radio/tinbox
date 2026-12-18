import { useMutation } from "@tanstack/react-query";
import {
  Alert,
  Badge,
  Button,
  Cell,
  ContentMark,
  EmptyState,
  FormField,
  HeadCell,
  Mono,
  Panel,
  Row,
  Table,
} from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { dropSpot, saveSpot, type AdsBook, type Advertiser, type Spot } from "../api/ads.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { clientSpotRows, type ClientSpotRow, type Standing } from "../lib/advertiser-words.ts";
import { say } from "../lib/language.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import {
  MOST_VOICE,
  blankSpot,
  canTakeAway,
  spotItemOf,
  hasSpotProblems,
  isVoiceChanged,
  movesFromWords,
  spotProblems,
  spotSaveWords,
  spotsNote,
  takeAwayWords,
  voiceHint,
  voiceOf,
  voiceProblem,
  voiceSaving,
  type SpotProblems,
  type TypedSpot,
} from "../lib/spot-form-words.ts";
import { LEAVE_IT, errorWords } from "../lib/words.ts";
import { EDIT_CLIENTS, useAdsChanged } from "./ads-advertiser-form.tsx";
import { ItemPicker } from "./item-picker.tsx";
import { useOrgHome } from "./org.tsx";
import { Ask } from "./settings.tsx";

const ADD_SPOT = { en: "Add a spot", nl: "Spot toevoegen" } as const;
const VOICE = { en: "Voice", nl: "Stem" } as const;

/** What is open in the panel: the form that adds a spot, the one that says who speaks one, or a question. */
type Open = { what: "add" } | { what: "voice"; itemId: string } | { what: "away"; itemId: string } | null;

/**
 * An advertiser's spots: the items of the library that are theirs. Who may change the advertisers
 * (`ads.edit`) adds one, says anew who speaks one and takes one away that no campaign names;
 * one of those is open at a time, and nobody else is shown a button. The words and rules are
 * in `src/lib/spot-form-words.ts`.
 */
export function ClientSpots({ client, standing, book }: { client: Advertiser; standing: Standing; book: AdsBook }) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useAdsChanged();
  const lang = useLang();
  const [open, setOpen] = useState<Open>(null);
  const away = useMutation({
    mutationFn: (itemId: string) => dropSpot(api, home.org.id, itemId),
    onSuccess: async () => {
      await changed();
      setOpen(null);
    },
  });
  const start = (what: Open) => {
    away.reset();
    setOpen(what);
  };
  const may = home.permissions.includes(EDIT_CLIENTS);
  const rows = clientSpotRows(client.id, book, standing, lang);
  const theirs = (itemId: string): Spot | undefined =>
    book.spots.find((spot) => spot.itemId === itemId && spot.advertiserId === client.id);
  // A spot that went while its form or its question was open has neither any more.
  const adding = may && open?.what === "add";
  const speaking = may && open?.what === "voice" ? theirs(open.itemId) : undefined;
  const asking = may && open?.what === "away" ? theirs(open.itemId) : undefined;
  const form = adding || speaking !== undefined;
  return (
    <Panel
      title={
        adding
          ? say(lang, ADD_SPOT)
          : speaking !== undefined
            ? say(lang, { en: `Who speaks ${speaking.title}`, nl: `Wie ${speaking.title} inspreekt` })
            : "Spots"
      }
      actions={
        form ? undefined : may ? (
          <Button size="sm" onClick={() => start({ what: "add" })}>
            {say(lang, ADD_SPOT)}
          </Button>
        ) : (
          <Mono className="text-text-muted">{rows.length}</Mono>
        )
      }
      padded={form}
      className="min-w-0"
      aria-label="Spots"
    >
      {adding ? (
        <AddSpot client={client} book={book} onDone={() => start(null)} />
      ) : speaking !== undefined ? (
        <ChangeVoice key={speaking.itemId} spot={speaking} book={book} onDone={() => start(null)} />
      ) : (
        <>
          {asking !== undefined && (
            <div className="flex flex-col gap-3 border-b border-line p-4">
              <Ask
                asked={takeAwayWords(asking, client, lang)}
                busy={away.isPending}
                onYes={() => away.mutate(asking.itemId)}
                onNo={() => start(null)}
              />
              {away.isError && <Alert tone="error" title={errorWords(away.error, lang)} />}
            </div>
          )}
          {rows.length === 0 ? (
            <EmptyState title={say(lang, { en: "No spot yet", nl: "Nog geen spot" })}>
              {say(lang, {
                en: "An advertiser's spots are the library's items that are theirs; a campaign plays the spots it is given.",
                nl: "De spots van een adverteerder zijn de items uit de bibliotheek die van hen zijn; een campagne speelt de spots die ze krijgt.",
              })}
            </EmptyState>
          ) : (
            <>
              <div className="relative overflow-x-auto">
                <Table aria-label={say(lang, { en: `The spots of ${client.name}`, nl: `De spots van ${client.name}` })}>
                  <thead>
                    <tr>
                      <HeadCell>Spot</HeadCell>
                      <HeadCell className="max-sm:hidden">{say(lang, VOICE)}</HeadCell>
                      <HeadCell align="right">{say(lang, { en: "Length", nl: "Duur" })}</HeadCell>
                      <HeadCell className={may ? undefined : "w-full"}>
                        {say(lang, { en: "Plays", nl: "Uitzendingen" })}
                      </HeadCell>
                      {may && (
                        <HeadCell className="w-full">
                          <span className="sr-only">{say(lang, { en: "Change it", nl: "Wijzigen" })}</span>
                        </HeadCell>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <SpotLine
                        key={row.itemId}
                        row={row}
                        {...(may
                          ? {
                              onVoice: () => start({ what: "voice", itemId: row.itemId }),
                              ...(canTakeAway(row.itemId, book)
                                ? { onAway: () => start({ what: "away", itemId: row.itemId }) }
                                : {}),
                            }
                          : {})}
                      />
                    ))}
                  </tbody>
                </Table>
              </div>
              {may && <p className="m-0 border-t border-line p-4 text-text-secondary">{spotsNote(lang)}</p>}
            </>
          )}
        </>
      )}
    </Panel>
  );
}

function SpotLine({
  row,
  onVoice,
  onAway,
}: {
  row: ClientSpotRow;
  /** For who may change the advertisers: the way into the form, and into the question where one may be asked. */
  onVoice?: () => void;
  onAway?: () => void;
}) {
  const lang = useLang();
  return (
    <Row>
      <Cell>
        <span className="flex items-center gap-2 py-1">
          <ContentMark type="ads" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="whitespace-nowrap">{row.title}</span>
            {row.code !== null && <span className="text-label font-normal text-text-muted">{row.code}</span>}
            {row.problem !== null && (
              <span className="pt-0.5">
                <Badge tone="warning">{row.problem}</Badge>
              </span>
            )}
          </span>
        </span>
      </Cell>
      <Cell className="whitespace-nowrap max-sm:hidden">{row.voice}</Cell>
      <Cell align="right">
        <Mono>{row.lengthMs === null ? "?" : lengthWords(row.lengthMs)}</Mono>
      </Cell>
      <Cell className="whitespace-nowrap">
        <span className={row.inUse ? undefined : "text-text-muted"}>{row.used}</span>
      </Cell>
      {onVoice !== undefined && (
        <Cell align="right">
          <span className="flex justify-end gap-2 py-1">
            <Button
              size="sm"
              className="whitespace-nowrap"
              aria-label={say(lang, {
                en: `Change who speaks ${row.title}`,
                nl: `Wijzigen wie ${row.title} inspreekt`,
              })}
              onClick={onVoice}
            >
              {say(lang, { en: "Change", nl: "Wijzigen" })}
            </Button>
            {onAway !== undefined && (
              <Button
                size="sm"
                className="whitespace-nowrap"
                aria-label={say(lang, { en: `Take ${row.title} away`, nl: `${row.title} weghalen` })}
                onClick={onAway}
              >
                {say(lang, { en: "Take away", nl: "Weghalen" })}
              </Button>
            )}
          </span>
        </Cell>
      )}
    </Row>
  );
}

/** The form that makes an item of the library a spot of the advertiser. */
function AddSpot({ client, book, onDone }: { client: Advertiser; book: AdsBook; onDone: () => void }) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useAdsChanged();
  const lang = useLang();
  const [typed, setTyped] = useState<TypedSpot>(blankSpot);
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (itemId: string) =>
      saveSpot(api, home.org.id, itemId, { advertiserId: client.id, voice: voiceOf(typed.voice) }),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const all = spotProblems(typed, client.id, book, lang);
  // Before the form is sent only what is wrong with the chosen item shows, as soon as it is
  // chosen: nothing more can be typed about it.
  const problems: SpotProblems = tried ? all : typed.item !== null && all.item !== undefined ? { item: all.item } : {};
  const set = (next: Partial<TypedSpot>) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped({ ...typed, ...next });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (typed.item === null || hasSpotProblems(all)) return;
    save.mutate(typed.item.id);
  };
  const moves = movesFromWords(typed, client.id, book, lang);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Add a spot to ${client.name}`, nl: `Spot toevoegen aan ${client.name}` })}
    >
      <div className="flex max-w-xl flex-col gap-2">
        <ItemPicker
          label="Spot"
          hint={say(lang, {
            en: "Type a few letters of its title or its code. Only a spot or a promo of the library can be an advertiser's spot.",
            nl: "Typ een paar letters van de titel of de code. Alleen een spot of een promo uit de bibliotheek kan een spot van een adverteerder zijn.",
          })}
          picked={
            typed.item === null
              ? null
              : { title: typed.item.title, artists: [], kind: typed.item.kind, lengthMs: typed.item.lengthMs }
          }
          error={problems.item}
          onPick={(item) => set({ item: spotItemOf(item) })}
        />
        {moves !== null && problems.item === undefined && <Alert tone="warning" quiet title={moves} />}
      </div>
      <FormField
        className="max-w-xl"
        label={say(lang, VOICE)}
        hint={voiceHint(book, lang)}
        maxLength={MOST_VOICE}
        autoComplete="off"
        value={typed.voice}
        onChange={(event) => set({ voice: event.target.value })}
        error={problems.voice}
      />
      {save.isError && <Alert tone="error" title={errorWords(save.error, lang)} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {spotSaveWords(true, save.isPending, lang)}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, LEAVE_IT)}
        </Button>
      </div>
    </form>
  );
}

/** The form that says anew who speaks a spot. A form that says what is known already sends nothing. */
function ChangeVoice({ spot, book, onDone }: { spot: Spot; book: AdsBook; onDone: () => void }) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useAdsChanged();
  const lang = useLang();
  // The form is about the spot as it was when it opened, whatever is read of it since.
  const [was] = useState(spot);
  const [voice, setVoice] = useState(was.voice ?? "");
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: () => saveSpot(api, home.org.id, was.itemId, { advertiserId: was.advertiserId, voice: voiceOf(voice) }),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const problem = voiceProblem(voice, lang);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem !== null) return;
    if (isVoiceChanged(was, voice)) save.mutate();
    else onDone();
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Who speaks ${was.title}`, nl: `Wie ${was.title} inspreekt` })}
    >
      <FormField
        className="max-w-xl"
        label={say(lang, VOICE)}
        hint={voiceHint(book, lang)}
        maxLength={MOST_VOICE}
        autoComplete="off"
        value={voice}
        onChange={(event) => {
          if (save.isError) save.reset();
          setVoice(event.target.value);
        }}
        error={tried ? (problem ?? undefined) : undefined}
      />
      {save.isError && <Alert tone="error" title={errorWords(save.error, lang)} />}
      <p className="m-0 text-label text-text-muted">{voiceSaving(lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {spotSaveWords(false, save.isPending, lang)}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, LEAVE_IT)}
        </Button>
      </div>
    </form>
  );
}
