import { useMutation, useQuery, type UseMutationResult } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Alert, Badge, Button, EmptyState, FormField, Mono, Panel } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import type { Station } from "../api/orgs.ts";
import { changeStream, dropStream, listenToStream, makeStream, type Stream } from "../api/system.ts";
import { useApi } from "../app/context.tsx";
import { streamsQuery } from "../app/queries.ts";
import { whenWords } from "../lib/clock.ts";
import {
  addressProblem,
  stopWords,
  streamChange,
  streamNameProblem,
  streamsWords,
  unheardWords,
  type StreamChange,
} from "../lib/stream-words.ts";
import { formatWords, loudnessWords, streamWords } from "../lib/system-words.ts";
import { useNow } from "../lib/use-now.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { Ask, Fact, Facts, MANAGE_MONITORING, SettingsScreen, settingsRoute, useStationChanged } from "./settings.tsx";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";

/**
 * The public streams of a station that Tinbox listens to from outside, as a listener does:
 * add one by its address, change its name or address, have it listened to now, end the
 * listening. For who holds `monitoring.manage`.
 *
 * The API is the judge of an address and of what was heard; the screen checks what shows
 * without asking (`src/lib/stream-words.ts`) and says a stream's state in the Devices screen's
 * words. A stream that was just added, or got another address, is listened to at once, so that
 * whoever typed the address sees whether it works.
 */
export const settingsStreamsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "streams",
  component: StreamsScreen,
});

function StreamsScreen() {
  return (
    <SettingsScreen needs={MANAGE_MONITORING} page="Streams">
      {(station) => <Streams station={station} />}
    </SettingsScreen>
  );
}

/** The one listening that runs at a time, known to every entry: `variables` is the stream's id. */
type Listening = UseMutationResult<Stream, Error, string>;

function Streams({ station }: { station: Station }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const now = useNow(30_000);
  const changed = useStationChanged(station);
  const asked = useQuery(streamsQuery(api, home.org.id, station.id));
  const listen = useMutation({
    mutationFn: (streamId: string) => listenToStream(api, home.org.id, station.id, streamId),
    // Heard or not, how the stream stands is read again.
    onSettled: changed,
  });
  const streams = asked.data;
  if (streams === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error, lang)} />
    ) : (
      <p className="m-0 text-text-muted">{say(lang, { en: "Reading the streams…", nl: "We lezen de streams…" })}</p>
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert
          tone="warning"
          title={say(lang, {
            en: "The streams could not be read just now",
            nl: "De streams konden nu niet gelezen worden",
          })}
        >
          {say(lang, {
            en: "What shows here may have changed since.",
            nl: "Wat hier staat, kan sindsdien veranderd zijn.",
          })}{" "}
          {errorWords(asked.error, lang)}
        </Alert>
      )}
      <Panel
        title={"Streams"}
        actions={
          streams.length === 0 ? null : (
            <span className="text-label text-text-muted">{streamsWords(streams, lang)}</span>
          )
        }
        padded={false}
        aria-label={"Streams"}
      >
        {streams.length === 0 ? (
          <EmptyState title={say(lang, { en: "No stream is listened to", nl: "Er wordt naar geen stream geluisterd" })}>
            {say(lang, {
              en: "Tinbox can listen to the station's public stream from outside, as a listener does, and raise an alert when it is down or silent. Add its address below.",
              nl: "Tinbox kan van buitenaf naar de publieke stream van de zender luisteren, zoals een luisteraar, en een melding geven als die onbereikbaar of stil is. Voeg het adres hieronder toe.",
            })}
          </EmptyState>
        ) : (
          <ul
            className="m-0 flex list-none flex-col p-0"
            aria-label={say(lang, { en: "The station's streams", nl: "De streams van de zender" })}
          >
            {streams.map((stream) => (
              <StreamEntry key={stream.id} station={station} stream={stream} now={now} listen={listen} />
            ))}
          </ul>
        )}
      </Panel>
      <AddStream station={station} onAdded={(stream) => listen.mutate(stream.id)} />
    </>
  );
}

type Open = "change" | "stop";

/** One stream: how it was last heard, and what may be done to it. One thing is open at a time. */
function StreamEntry({
  station,
  stream,
  now,
  listen,
}: {
  station: Station;
  stream: Stream;
  now: Date;
  listen: Listening;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useStationChanged(station);
  const [open, setOpen] = useState<Open | null>(null);
  const change = useMutation({
    mutationFn: (what: StreamChange | "stop"): Promise<Stream> =>
      what === "stop"
        ? dropStream(api, home.org.id, station.id, stream.id)
        : changeStream(api, home.org.id, station.id, stream.id, what),
    onSuccess: async (after, what) => {
      await changed();
      setOpen(null);
      // Another address is another stream to the ear: listen to it at once.
      if (what !== "stop" && what.url !== undefined) listen.mutate(after.id);
    },
  });
  const light = streamWords(stream, lang);
  const listening = listen.isPending && listen.variables === stream.id;
  const unheard = listening ? null : unheardWords(stream, lang);
  const at = (moment: string | null): string | null =>
    moment === null ? null : whenWords(new Date(moment), station.timezone, now, lang);
  const start = (what: Open | null) => {
    // What the API said to the last try is about that try.
    change.reset();
    setOpen(what);
  };
  return (
    <li className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0" aria-label={stream.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="m-0 text-body font-semibold wrap-anywhere">{stream.name}</h3>
            <Badge tone={light.tone}>{listening ? "Listening…" : light.word}</Badge>
          </div>
          <Mono className="text-label wrap-anywhere text-text-muted">{stream.url}</Mono>
        </div>
        {open === null && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={listen.isPending} onClick={() => listen.mutate(stream.id)}>
              {listening ? "Listening…" : say(lang, { en: "Listen now", nl: "Nu luisteren" })}
            </Button>
            <Button size="sm" onClick={() => start("change")}>
              {say(lang, { en: "Change", nl: "Wijzigen" })}
            </Button>
            <Button size="sm" onClick={() => start("stop")}>
              {say(lang, { en: "Stop listening", nl: "Stoppen met luisteren" })}
            </Button>
          </div>
        )}
      </div>
      {unheard !== null && <p className="m-0 text-text-secondary">{unheard}</p>}
      {stream.trouble !== null && <p className="m-0 text-text-secondary">{stream.trouble}</p>}
      {stream.hearsSilence === false && (
        <p className="m-0 text-text-secondary">
          {say(lang, {
            en: "Tinbox cannot decode this stream: it knows that the stream is up, not whether there is sound.",
            nl: "Tinbox kan deze stream niet decoderen: het weet dat de stream bereikbaar is, niet of er geluid is.",
          })}
        </p>
      )}
      {stream.checkedAt !== null && (
        <Facts>
          <Fact label={say(lang, { en: "Last listened to", nl: "Laatst beluisterd" })}>{at(stream.checkedAt)}</Fact>
          {stream.levelDbfs !== null && (
            <Fact label={say(lang, { en: "Loudest", nl: "Luidste" })}>
              <Mono>{loudnessWords(stream.levelDbfs)}</Mono>
            </Fact>
          )}
          {formatWords(stream.format, lang) !== null && (
            <Fact label={say(lang, { en: "Format", nl: "Formaat" })}>{formatWords(stream.format, lang)}</Fact>
          )}
          {stream.badSince !== null && (
            <Fact label={say(lang, { en: "Wrong since", nl: "Fout sinds" })}>{at(stream.badSince)}</Fact>
          )}
        </Facts>
      )}
      {open === "change" && (
        <ChangeStream
          stream={stream}
          busy={change.isPending}
          refused={change.error}
          onEdit={() => {
            if (change.isError) change.reset();
          }}
          onSave={(what) => change.mutate(what)}
          onLeave={() => start(null)}
        />
      )}
      {open === "stop" && (
        <Ask
          asked={stopWords(stream, lang)}
          busy={change.isPending}
          onYes={() => change.mutate("stop")}
          onNo={() => start(null)}
        />
      )}
      {change.isError && issueWords(change.error, "url") === null && (
        <Alert tone="error" title={errorWords(change.error, lang)} />
      )}
      {listen.isError && listen.variables === stream.id && (
        <Alert tone="error" title={errorWords(listen.error, lang)} />
      )}
    </li>
  );
}

/** Another name or address for a stream. */
function ChangeStream({
  stream,
  busy,
  refused,
  onEdit,
  onSave,
  onLeave,
}: {
  stream: Stream;
  busy: boolean;
  /** What the API said to the last try, if it refused it. */
  refused: unknown;
  /** Something was typed: what the API said of the last try is about that try, not this one. */
  onEdit: () => void;
  onSave: (change: StreamChange) => void;
  onLeave: () => void;
}) {
  const lang = useLang();
  const [name, setName] = useState(stream.name);
  const [url, setUrl] = useState(stream.url);
  const [tried, setTried] = useState(false);
  const problems = { name: streamNameProblem(name, lang), url: addressProblem(url, lang) };
  const save = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problems.name !== null || problems.url !== null) return;
    const what = streamChange(stream, { name, url });
    if (what === null) onLeave();
    else onSave(what);
  };
  const said = issueWords(refused, "url");
  return (
    <form className="flex flex-col gap-3 rounded-control bg-subtle p-3" onSubmit={save} noValidate>
      <div className="flex flex-wrap items-start gap-3">
        <FormField
          className="min-w-0 grow basis-48"
          label={say(lang, { en: `Name of ${stream.name}`, nl: `Naam van ${stream.name}` })}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            onEdit();
          }}
          error={tried ? problems.name : null}
          autoComplete="off"
        />
        <FormField
          className="min-w-0 grow-3 basis-80"
          label={say(lang, { en: `Address of ${stream.name}`, nl: `Adres van ${stream.name}` })}
          hint={say(lang, {
            en: "Another address forgets what was heard at this one.",
            nl: "Een ander adres vergeet wat er op dit adres gehoord werd.",
          })}
          value={url}
          onChange={(event) => {
            setUrl(event.target.value);
            onEdit();
          }}
          error={(tried ? problems.url : null) ?? said}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {busy ? "Saving…" : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={onLeave}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}

/** A new stream: a name and the address a player opens. It is listened to as soon as it is added. */
function AddStream({ station, onAdded }: { station: Station; onAdded: (stream: Stream) => void }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useStationChanged(station);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [tried, setTried] = useState(false);
  const add = useMutation({
    mutationFn: (stream: { name: string; url: string }) => makeStream(api, home.org.id, station.id, stream),
    onSuccess: async (made) => {
      await changed();
      setName("");
      setUrl("");
      setTried(false);
      onAdded(made);
    },
  });
  const problems = { name: streamNameProblem(name, lang), url: addressProblem(url, lang) };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problems.name !== null || problems.url !== null) return;
    add.mutate({ name: name.trim(), url: url.trim() });
  };
  // What the API said to the last try is about that try: it goes when something else is typed.
  const edited = () => {
    if (add.isError) add.reset();
  };
  const said = issueWords(add.error, "url");
  return (
    <Panel
      title={say(lang, { en: "Add a stream", nl: "Een stream toevoegen" })}
      aria-label={say(lang, { en: "Add a stream", nl: "Een stream toevoegen" })}
    >
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <p className="m-0 text-text-secondary">
          {say(lang, {
            en: "Tinbox listens to it every half minute from outside the station, and raises an alert when it is down or silent twice in a row.",
            nl: "Tinbox luistert er elke halve minuut naar van buiten de zender, en geeft een melding als ze twee keer na elkaar onbereikbaar of stil is.",
          })}
        </p>
        <div className="flex flex-wrap items-start gap-3">
          <FormField
            className="min-w-0 grow basis-48"
            label={say(lang, { en: "Name", nl: "Naam" })}
            hint={say(lang, { en: "To tell it by, such as MP3 128.", nl: "Om ze te herkennen, zoals MP3 128." })}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              edited();
            }}
            error={tried ? problems.name : null}
            autoComplete="off"
          />
          <FormField
            className="min-w-0 grow-3 basis-80"
            label={say(lang, { en: "Address", nl: "Adres" })}
            hint={say(lang, {
              en: "What listeners open to hear it, starting with http:// or https://.",
              nl: "Wat luisteraars openen om ze te horen, beginnend met http:// of https://.",
            })}
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              edited();
            }}
            error={(tried ? problems.url : null) ?? said}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        {add.isError && said === null && <Alert tone="error" title={errorWords(add.error, lang)} />}
        <div>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {add.isPending ? "Adding…" : say(lang, { en: "Add the stream", nl: "Stream toevoegen" })}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
