import { useMutation } from "@tanstack/react-query";
import { Alert, Button, CheckField, FormField, SelectField } from "@tinbox/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { changeFeed, makeFeed, type FeedSettings } from "../api/feeds.ts";
import { useApi } from "../app/context.tsx";
import { byAnother, nameRefused } from "../lib/clock-form-words.ts";
import {
  blankFeed,
  FEED_SAVING,
  feedChange,
  feedProblems,
  feedRefusedWords,
  feedSaveWords,
  feedTuneNote,
  FRESH_CHOICES,
  hasFeedProblems,
  KIND_CHOICES,
  lengthNote,
  minutesHint,
  newFeedOf,
  passwordHint,
  passwordStanding,
  SOURCE_CHOICES,
  startsOver,
  typedFeedOf,
  WITHOUT_CHOICES,
  type FeedTunes,
  type TypedFeed,
} from "../lib/feed-form-words.ts";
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
  const all = feedProblems(typed);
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
  const length = lengthNote(typed);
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
      aria-label={was === undefined ? "New feed" : `Change ${was.feed.name}`}
    >
      <div className="flex flex-col gap-3">
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <FormField
            label="Name"
            hint={was === undefined ? "What the clocks call it, such as News or Weather." : undefined}
            maxLength={200}
            autoComplete="off"
            value={typed.name}
            onChange={(event) => set({ name: event.target.value })}
            error={problems.name ?? nameTaken}
          />
          <SelectField
            label="Kind"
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
            label="A bulletin usually takes"
            hint="As 3:00. An hour is planned with this."
            autoComplete="off"
            value={typed.usual}
            onChange={(event) => set({ usual: event.target.value })}
            error={problems.usual}
          />
        </div>
        {length !== null && <Alert tone="warning" quiet title={length} />}
        <div className="grid max-w-3xl items-start gap-4 md:grid-cols-2">
          <TuneField
            label="Opens with"
            hint="Type a few letters of the tune's title or its code. Left empty, a bulletin has none."
            none="Open without a tune"
            tune={typed.opens}
            note={feedTuneNote(typed.opens, "tune")}
            onChange={(opens) => set({ opens })}
          />
          <TuneField
            label="Closes with"
            hint="Type a few letters of the tune's title or its code. Left empty, a bulletin has none."
            none="Close without a tune"
            tune={typed.closes}
            note={feedTuneNote(typed.closes, "tune")}
            onChange={(closes) => set({ closes })}
          />
        </div>
      </div>

      <Part legend="Where its bulletins come from">
        <SelectField
          className="max-w-md"
          label="Comes from"
          hint={
            typed.from === "upload"
              ? "Whoever edits the bulletins sends a file in on this page, as often as there is a new one."
              : "A file can still be sent in on this page: it plays until the source brings another."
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
            label="Web address"
            hint="The address of the audio file itself. A link shared from Dropbox or Google Drive works too."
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
              label="Server"
              hint="Its name, such as ftp.example.com."
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed.server}
              onChange={(event) => set({ server: event.target.value })}
              error={problems.server}
            />
            <FormField
              label="Port"
              hint="21 unless the server says otherwise."
              inputMode="numeric"
              autoComplete="off"
              value={typed.port}
              onChange={(event) => set({ port: event.target.value })}
              error={problems.port}
            />
            <FormField
              className="sm:col-span-2"
              label="File on the server"
              hint="The file that is replaced with every new bulletin, such as news/latest.mp3."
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
              label="Name to sign in with"
              hint={
                typed.from === "ftp"
                  ? "Empty for a server that takes anybody."
                  : "Only for an address that asks for a name and password."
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
                label="Password"
                hint={passwordHint(was?.feed, typed)}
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
            label="Forget the password that is kept"
            checked={typed.forget}
            onChange={(event) => set({ forget: event.target.checked })}
          />
        )}
        {typed.from === "ftp" && (
          <CheckField
            label="Ask the server for encryption, and do not read without it"
            checked={typed.secure}
            onChange={(event) => set({ secure: event.target.checked })}
          />
        )}
        {typed.from !== "upload" && (
          <FormField
            className="max-w-xs"
            label="Read every, in minutes"
            hint={minutesHint(typed.every, 1440, "Tinbox takes a bulletin in when the file has changed.")}
            inputMode="numeric"
            autoComplete="off"
            value={typed.every}
            onChange={(event) => set({ every: event.target.value })}
            error={problems.every}
          />
        )}
        {over && (
          <p className="m-0 text-text-secondary">
            Tinbox starts over with this source: it reads it at once, and how the last looks went is forgotten.
          </p>
        )}
      </Part>

      <Part legend="When a bulletin is good to air">
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
          <SelectField
            label="Counts as fresh"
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
              label="Fresh for, in minutes"
              hint={minutesHint(typed.maxAge, 10_080, "Counted from when Tinbox had it until it airs.")}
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
          label="Has to be in, minutes before it airs"
          hint={minutesHint(typed.lead, 1440, "Past that without a fresh one, the station is told it is late.")}
          inputMode="numeric"
          autoComplete="off"
          value={typed.lead}
          onChange={(event) => set({ lead: event.target.value })}
          error={problems.lead}
        />
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
          <SelectField
            label="Without a fresh one"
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
              label="Plays instead"
              hint="Type a few letters of its title or its code."
              tune={typed.instead}
              note={feedTuneNote(typed.instead, "instead")}
              error={problems.instead}
              onChange={(instead) => set({ instead })}
            />
          )}
        </div>
      </Part>

      <div className="flex flex-col gap-3">
        {since && (
          <Alert tone="warning" quiet title="This feed was changed by somebody else since this form opened">
            Saving changes what differs here from what it was when the form opened.
          </Alert>
        )}
        {save.isError && nameTaken === undefined && !hasFeedProblems(refused) && (
          <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error)} />
        )}
        <p className="m-0 text-label text-text-muted">
          {was === undefined
            ? "A feed plays once a clock has a place for it: give it one on the Clocks screen."
            : FEED_SAVING}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {feedSaveWords(was === undefined, save.isPending)}
          </Button>
          <Button disabled={save.isPending} onClick={() => onDone()}>
            Leave it as it is
          </Button>
        </div>
      </div>
    </form>
  );
}
