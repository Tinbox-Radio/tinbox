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
      <Alert tone="error" title={errorWords(asked.error)} />
    ) : (
      <p className="m-0 text-text-muted">Reading the streams…</p>
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert tone="warning" title="The streams could not be read just now">
          What shows here may have changed since. {errorWords(asked.error)}
        </Alert>
      )}
      <Panel
        title="Streams"
        actions={
          streams.length === 0 ? null : <span className="text-label text-text-muted">{streamsWords(streams)}</span>
        }
        padded={false}
        aria-label="Streams"
      >
        {streams.length === 0 ? (
          <EmptyState title="No stream is listened to">
            Tinbox can listen to the station's public stream from outside, as a listener does, and raise an alert when
            it is down or silent. Add its address below.
          </EmptyState>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0" aria-label="The station's streams">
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
  const light = streamWords(stream);
  const listening = listen.isPending && listen.variables === stream.id;
  const unheard = listening ? null : unheardWords(stream);
  const at = (moment: string | null): string | null =>
    moment === null ? null : whenWords(new Date(moment), station.timezone, now);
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
              {listening ? "Listening…" : "Listen now"}
            </Button>
            <Button size="sm" onClick={() => start("change")}>
              Change
            </Button>
            <Button size="sm" onClick={() => start("stop")}>
              Stop listening
            </Button>
          </div>
        )}
      </div>
      {unheard !== null && <p className="m-0 text-text-secondary">{unheard}</p>}
      {stream.trouble !== null && <p className="m-0 text-text-secondary">{stream.trouble}</p>}
      {stream.hearsSilence === false && (
        <p className="m-0 text-text-secondary">
          Tinbox cannot decode this stream: it knows that the stream is up, not whether there is sound.
        </p>
      )}
      {stream.checkedAt !== null && (
        <Facts>
          <Fact label="Last listened to">{at(stream.checkedAt)}</Fact>
          {stream.levelDbfs !== null && (
            <Fact label="Loudest">
              <Mono>{loudnessWords(stream.levelDbfs)}</Mono>
            </Fact>
          )}
          {formatWords(stream.format) !== null && <Fact label="Format">{formatWords(stream.format)}</Fact>}
          {stream.badSince !== null && <Fact label="Wrong since">{at(stream.badSince)}</Fact>}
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
          asked={stopWords(stream)}
          busy={change.isPending}
          onYes={() => change.mutate("stop")}
          onNo={() => start(null)}
        />
      )}
      {change.isError && issueWords(change.error, "url") === null && (
        <Alert tone="error" title={errorWords(change.error)} />
      )}
      {listen.isError && listen.variables === stream.id && <Alert tone="error" title={errorWords(listen.error)} />}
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
  const [name, setName] = useState(stream.name);
  const [url, setUrl] = useState(stream.url);
  const [tried, setTried] = useState(false);
  const problems = { name: streamNameProblem(name), url: addressProblem(url) };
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
          label={`Name of ${stream.name}`}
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
          label={`Address of ${stream.name}`}
          hint="Another address forgets what was heard at this one."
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
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={onLeave}>
          Leave it as it is
        </Button>
      </div>
    </form>
  );
}

/** A new stream: a name and the address a player opens. It is listened to as soon as it is added. */
function AddStream({ station, onAdded }: { station: Station; onAdded: (stream: Stream) => void }) {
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
  const problems = { name: streamNameProblem(name), url: addressProblem(url) };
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
    <Panel title="Add a stream" aria-label="Add a stream">
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <p className="m-0 text-text-secondary">
          Tinbox listens to it every half minute from outside the station, and raises an alert when it is down or silent
          twice in a row.
        </p>
        <div className="flex flex-wrap items-start gap-3">
          <FormField
            className="min-w-0 grow basis-48"
            label="Name"
            hint="To tell it by, such as MP3 128."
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
            label="Address"
            hint="What a player opens to hear it, starting with http:// or https://."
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
        {add.isError && said === null && <Alert tone="error" title={errorWords(add.error)} />}
        <div>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {add.isPending ? "Adding…" : "Add the stream"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
