import { useMutation } from "@tanstack/react-query";
import { Alert, Button, CheckField, FormField, SelectField } from "@tinbox/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { changeFeed, makeFeed, type FeedSettings } from "../api/feeds.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { byAnother, nameRefused } from "../lib/clock-form-words.ts";
import {
  blankFeed,
  feedChange,
  feedProblems,
  feedRefusedWords,
  feedSaveWords,
  feedSaving,
  feedTuneNote,
  freshChoices,
  hasFeedProblems,
  kindChoices,
  lengthNote,
  minutesHint,
  newFeedOf,
  passwordHint,
  passwordStanding,
  sourceChoices,
  startsOver,
  typedFeedOf,
  withoutChoices,
  type FeedTunes,
  type TypedFeed,
} from "../lib/feed-form-words.ts";
import { say } from "../lib/language.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { TuneField } from "./break-type-form.tsx";
import { useProgrammeChanged } from "./clock-form.tsx";
import { useOrgHome } from "./org.tsx";

/** One of a list's values, as a select hands it back; the one that stands when it hands back anything else. */
const chosenOf = <T extends string>(choices: readonly { id: T }[], value: string, stands: T): T =>
  choices.find((choice) => choice.id === value)?.id ?? stands;

/** A part of the form with a name of its own. */
function Part({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="mb-3 p-0 font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}

/**
 * The form that makes a feed or changes one: its name and kind, how long a bulletin usually
 * takes and the tunes around it, where its bulletins come from, and when one is good to air.
 * Its rules and words are in `src/lib/feed-form-words.ts`.
 *
 * A new feed is sent whole; a change sends only what differs, and a form that says what the
 * feed says sends nothing. A source's password is typed, sent and never comes back: the form
 * opens without one and an empty field keeps what is stored. The call that carries it is
 * `mutate()` with nothing, and what is sent is read inside `mutationFn`, so nothing TanStack
 * Query keeps of a call ever holds a password; the form is gone once the feed is saved.
 */
export function FeedEditor({
  stationId,
  feed,
  tunes,
  onDone,
}: {
  stationId: string;
  /** The feed that is changed, with the items it names; neither for a new one. */
  feed?: FeedSettings;
  tunes?: FeedTunes;
  /** The form is left: with the feed that was made, or with nothing new. */
  onDone: (made?: string) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  const lang = useLang();
  const KIND_CHOICES = kindChoices(lang);
  const SOURCE_CHOICES = sourceChoices(lang);
  const FRESH_CHOICES = freshChoices(lang);
  const WITHOUT_CHOICES = withoutChoices(lang);
  // The form is about the feed as it was when it opened, whatever is read of it since.
  const [was] = useState(feed === undefined || tunes === undefined ? undefined : { feed, tunes });
  const [typed, setTyped] = useState(() => (was === undefined ? blankFeed() : typedFeedOf(was.feed, was.tunes)));
  const [tried, setTried] = useState(false);

  const save = useMutation({
    // Called with nothing: what is sent is read here, so no record of the call holds a password.
    mutationFn: async (): Promise<string | undefined> => {
      if (was === undefined) {
        const body = newFeedOf(typed);
        return body === null ? undefined : (await makeFeed(api, home.org.id, stationId, body)).id;
      }
      const change = feedChange(was.feed, typed);
      if (change !== null) await changeFeed(api, home.org.id, stationId, was.feed.id, change);
      return undefined;
    },
    onSuccess: async (made) => {
      await changed();
      onDone(made);
    },
  });
  const all = feedProblems(typed, lang);
  const refused = feedRefusedWords(save.error);
  const problems = { ...refused, ...(tried ? all : {}) };
  const set = (next: Partial<TypedFeed>) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped({ ...typed, ...next });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasFeedProblems(all)) return;
    if (was !== undefined && feedChange(was.feed, typed) === null) onDone();
    else save.mutate();
  };
  const nameTaken = nameRefused(save.error);
  const signsIn = typed.from === "ftp" || (typed.from === "http" && typed.account.trim() !== "");
  const stored = passwordStanding(was?.feed, typed);
  const over = was !== undefined && startsOver(feedChange(was.feed, typed));
  const length = lengthNote(typed, lang);
  // Somebody else's change shows as a feed that no longer says what this form opened with.
  const since =
    was !== undefined &&
    feed !== undefined &&
    feedChange(feed, typedFeedOf(was.feed, was.tunes)) !== null &&
    byAnother(save.status);

  return (
    <form
      className="flex flex-col gap-6 p-4"
      onSubmit={submit}
      noValidate
      aria-label={
        was === undefined
          ? say(lang, { en: "New feed", nl: "Nieuwe rubriek" })
          : say(lang, { en: `Change ${was.feed.name}`, nl: `${was.feed.name} wijzigen` })
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <FormField
            label={say(lang, { en: "Name", nl: "Naam" })}
            hint={
              was === undefined
                ? say(lang, {
                    en: "What the clocks call it, such as News or Weather.",
                    nl: "Hoe de klokken ze noemen, zoals Nieuws of Weer.",
                  })
                : undefined
            }
            maxLength={200}
            autoComplete="off"
            value={typed.name}
            onChange={(event) => set({ name: event.target.value })}
            error={problems.name ?? nameTaken}
          />
          <SelectField
            label={say(lang, { en: "Kind", nl: "Soort" })}
            value={typed.kind}
            onChange={(event) => set({ kind: chosenOf(KIND_CHOICES, event.target.value, typed.kind) })}
          >
            {KIND_CHOICES.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </SelectField>
          <FormField
            label={say(lang, { en: "A bulletin usually takes", nl: "Een bulletin duurt meestal" })}
            hint={say(lang, {
              en: "As 3:00. An hour is planned with this.",
              nl: "Als 3:00. Een uur wordt hiermee gepland.",
            })}
            autoComplete="off"
            value={typed.usual}
            onChange={(event) => set({ usual: event.target.value })}
            error={problems.usual}
          />
        </div>
        {length !== null && <Alert tone="warning" quiet title={length} />}
        <div className="grid max-w-3xl items-start gap-4 md:grid-cols-2">
          <TuneField
            label={say(lang, { en: "Opens with", nl: "Opent met" })}
            hint={say(lang, {
              en: "Type a few letters of the tune's title or its code. Left empty, a bulletin has none.",
              nl: "Typ een paar letters van de titel of de code van de tune. Leeg: een bulletin heeft er geen.",
            })}
            none={say(lang, { en: "Open without a tune", nl: "Openen zonder tune" })}
            tune={typed.opens}
            note={feedTuneNote(typed.opens, "tune", lang)}
            onChange={(opens) => set({ opens })}
          />
          <TuneField
            label={say(lang, { en: "Closes with", nl: "Sluit af met" })}
            hint={say(lang, {
              en: "Type a few letters of the tune's title or its code. Left empty, a bulletin has none.",
              nl: "Typ een paar letters van de titel of de code van de tune. Leeg: een bulletin heeft er geen.",
            })}
            none={say(lang, { en: "Close without a tune", nl: "Afsluiten zonder tune" })}
            tune={typed.closes}
            note={feedTuneNote(typed.closes, "tune", lang)}
            onChange={(closes) => set({ closes })}
          />
        </div>
      </div>

      <Part legend={say(lang, { en: "Where its bulletins come from", nl: "Waar de bulletins vandaan komen" })}>
        <SelectField
          className="max-w-md"
          label={say(lang, { en: "Comes from", nl: "Komt van" })}
          hint={
            typed.from === "upload"
              ? say(lang, {
                  en: "Whoever edits the bulletins uploads a file on this page, as often as there is a new one.",
                  nl: "Wie de bulletins verzorgt, uploadt een bestand op deze pagina, telkens er een nieuw is.",
                })
              : say(lang, {
                  en: "A file can still be uploaded on this page: it plays until the source brings another.",
                  nl: "Je kunt op deze pagina nog altijd een bestand uploaden: het speelt tot de bron een ander brengt.",
                })
          }
          value={typed.from}
          onChange={(event) => set({ from: chosenOf(SOURCE_CHOICES, event.target.value, typed.from) })}
        >
          {SOURCE_CHOICES.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </SelectField>
        {typed.from === "http" && (
          <FormField
            className="max-w-3xl"
            label={say(lang, { en: "Web address", nl: "Webadres" })}
            hint={say(lang, {
              en: "The address of the audio file itself. A link shared from Dropbox or Google Drive works too.",
              nl: "Het adres van het audiobestand zelf. Een gedeelde link van Dropbox of Google Drive werkt ook.",
            })}
            type="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={typed.address}
            onChange={(event) => set({ address: event.target.value })}
            error={problems.address}
          />
        )}
        {typed.from === "ftp" && (
          <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <FormField
              label={say(lang, { en: "Server", nl: "Server" })}
              hint={say(lang, { en: "Its name, such as ftp.example.com.", nl: "De naam, zoals ftp.example.com." })}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed.server}
              onChange={(event) => set({ server: event.target.value })}
              error={problems.server}
            />
            <FormField
              label={say(lang, { en: "Port", nl: "Poort" })}
              hint={say(lang, { en: "21 unless the server says otherwise.", nl: "21, tenzij de server anders zegt." })}
              inputMode="numeric"
              autoComplete="off"
              value={typed.port}
              onChange={(event) => set({ port: event.target.value })}
              error={problems.port}
            />
            <FormField
              className="sm:col-span-2"
              label={say(lang, { en: "File on the server", nl: "Bestand op de server" })}
              hint={say(lang, {
                en: "The file that is replaced with every new bulletin, such as news/latest.mp3.",
                nl: "Het bestand dat bij elk nieuw bulletin vervangen wordt, zoals nieuws/laatste.mp3.",
              })}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed.file}
              onChange={(event) => set({ file: event.target.value })}
              error={problems.file}
            />
          </div>
        )}
        {typed.from !== "upload" && (
          <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
            <FormField
              label={say(lang, { en: "Name to sign in with", nl: "Naam om mee aan te melden" })}
              hint={
                typed.from === "ftp"
                  ? say(lang, {
                      en: "Empty for a server that takes anybody.",
                      nl: "Leeg voor een server die iedereen toelaat.",
                    })
                  : say(lang, {
                      en: "Only for an address that asks for a name and password.",
                      nl: "Alleen voor een adres dat een naam en wachtwoord vraagt.",
                    })
              }
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed.account}
              onChange={(event) => set({ account: event.target.value })}
              error={problems.account}
            />
            {signsIn && (
              <FormField
                label={say(lang, { en: "Password", nl: "Wachtwoord" })}
                hint={passwordHint(was?.feed, typed, lang)}
                type="password"
                autoComplete="new-password"
                value={typed.password}
                onChange={(event) => set({ password: event.target.value })}
                error={problems.password}
              />
            )}
          </div>
        )}
        {signsIn && stored === "kept" && typed.password === "" && (
          <CheckField
            label={say(lang, { en: "Forget the password that is kept", nl: "Vergeet het bewaarde wachtwoord" })}
            checked={typed.forget}
            onChange={(event) => set({ forget: event.target.checked })}
          />
        )}
        {typed.from === "ftp" && (
          <CheckField
            label={say(lang, {
              en: "Ask the server for encryption, and do not fetch without it",
              nl: "Vraag de server om versleuteling, en haal niets op zonder",
            })}
            checked={typed.secure}
            onChange={(event) => set({ secure: event.target.checked })}
          />
        )}
        {typed.from !== "upload" && (
          <FormField
            className="max-w-xs"
            label={say(lang, { en: "Fetch every, in minutes", nl: "Ophalen om de, in minuten" })}
            hint={minutesHint(
              typed.every,
              1440,
              say(lang, {
                en: "Tinbox takes a bulletin in when the file has changed.",
                nl: "Tinbox neemt een bulletin binnen als het bestand veranderd is.",
              }),
              lang,
            )}
            inputMode="numeric"
            autoComplete="off"
            value={typed.every}
            onChange={(event) => set({ every: event.target.value })}
            error={problems.every}
          />
        )}
        {over && (
          <p className="m-0 text-text-secondary">
            {say(lang, {
              en: "Tinbox starts over with this source: it fetches it at once, and how the last tries went is forgotten.",
              nl: "Tinbox begint opnieuw met deze bron: ze wordt meteen opgehaald, en hoe de vorige pogingen liepen, wordt vergeten.",
            })}
          </p>
        )}
      </Part>

      <Part
        legend={say(lang, { en: "When a bulletin is good to air", nl: "Wanneer een bulletin uitgezonden mag worden" })}
      >
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
          <SelectField
            label={say(lang, { en: "Counts as fresh", nl: "Telt als actueel" })}
            value={typed.fresh}
            onChange={(event) => set({ fresh: chosenOf(FRESH_CHOICES, event.target.value, typed.fresh) })}
          >
            {FRESH_CHOICES.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </SelectField>
          {typed.fresh === "max_age" && (
            <FormField
              label={say(lang, { en: "Fresh for, in minutes", nl: "Actueel gedurende, in minuten" })}
              hint={minutesHint(
                typed.maxAge,
                10_080,
                say(lang, {
                  en: "Counted from when Tinbox had it until it airs.",
                  nl: "Geteld van wanneer Tinbox het had tot de uitzending.",
                }),
                lang,
              )}
              inputMode="numeric"
              autoComplete="off"
              value={typed.maxAge}
              onChange={(event) => set({ maxAge: event.target.value })}
              error={problems.maxAge}
            />
          )}
        </div>
        <FormField
          className="max-w-xs"
          label={say(lang, {
            en: "Has to be in, minutes before it airs",
            nl: "Moet binnen zijn, minuten voor de uitzending",
          })}
          hint={minutesHint(
            typed.lead,
            1440,
            say(lang, {
              en: "Past that without a fresh one, the station is told it is late.",
              nl: "Is er daarna nog geen actueel bulletin, dan krijgt de zender een melding dat het te laat is.",
            }),
            lang,
          )}
          inputMode="numeric"
          autoComplete="off"
          value={typed.lead}
          onChange={(event) => set({ lead: event.target.value })}
          error={problems.lead}
        />
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
          <SelectField
            label={say(lang, { en: "Without a fresh one", nl: "Zonder actueel bulletin" })}
            value={typed.without}
            onChange={(event) => set({ without: chosenOf(WITHOUT_CHOICES, event.target.value, typed.without) })}
          >
            {WITHOUT_CHOICES.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </SelectField>
          {typed.without === "item" && (
            <TuneField
              label={say(lang, { en: "Plays instead", nl: "Speelt in de plaats" })}
              hint={say(lang, {
                en: "Type a few letters of its title or its code.",
                nl: "Typ een paar letters van de titel of de code.",
              })}
              tune={typed.instead}
              note={feedTuneNote(typed.instead, "instead", lang)}
              error={problems.instead}
              onChange={(instead) => set({ instead })}
            />
          )}
        </div>
      </Part>

      <div className="flex flex-col gap-3">
        {since && (
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: "This feed was changed by somebody else since this form opened",
              nl: "Iemand anders wijzigde deze rubriek sinds dit formulier openging",
            })}
          >
            {say(lang, {
              en: "Saving changes what differs here from what it was when the form opened.",
              nl: "Bewaren wijzigt wat hier verschilt van hoe het was toen het formulier openging.",
            })}
          </Alert>
        )}
        {save.isError && nameTaken === undefined && !hasFeedProblems(refused) && (
          <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error, lang)} />
        )}
        <p className="m-0 text-label text-text-muted">
          {was === undefined
            ? say(lang, {
                en: "A feed plays once a clock has a place for it: give it one on the Clocks screen.",
                nl: "Een rubriek speelt zodra een klok er een plaats voor heeft: geef ze er een op het scherm Klokken.",
              })
            : feedSaving(lang)}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {feedSaveWords(was === undefined, save.isPending, lang)}
          </Button>
          <Button disabled={save.isPending} onClick={() => onDone()}>
            {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
          </Button>
        </div>
      </div>
    </form>
  );
}
