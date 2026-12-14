import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { Alert, Badge, Button, EmptyState, Mono, Panel } from "@tinbox/ui";
import type { ReactNode } from "react";
import type { Alert as StationAlert, Monitoring } from "../api/monitoring.ts";
import type { Box, Device, DeviceReading, Stream } from "../api/system.ts";
import { useApi } from "../app/context.tsx";
import { boxesQuery, devicesQuery, monitoringQuery, streamsQuery } from "../app/queries.ts";
import { whenWords } from "../lib/clock.ts";
import {
  alertsAbout,
  audioFilesWords,
  systemUpdateWords,
  boxWords,
  clockWords,
  deviceWords,
  formatWords,
  freeWords,
  labelWords,
  loadWords,
  loudnessWords,
  roleWords,
  soundCardWords,
  standingOf,
  streamWords,
  temperatureWords,
} from "../lib/system-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords, levelWords, type LevelWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { MANAGE_BOXES, MANAGE_MONITORING, SETTINGS, SETTINGS_DEVICES, SETTINGS_STREAMS } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What a station runs on: its boxes with what they measure about themselves, the public streams
 * Tinbox listens to and the studio devices the box reads. To read, not to change: adding and
 * changing them belongs to the station's settings, which a station that lacks one of them points
 * to for who may set it up.
 *
 * The screen judges nothing. A light is what the API says (a stream's last look, whether a
 * device answers) or what the open alerts about the thing say; a number is shown as it was told.
 */
export const devicesRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "devices",
  component: Devices,
});

/** What every block needs to tell when and how: the station's clock, this moment, what is open. */
interface Told {
  timeZone: string;
  now: Date;
  /** How the station stands; undefined while that is not read (or could not be). */
  monitoring: Monitoring | undefined;
}

/** A moment on the station's clock, as short as it can be said. */
const at = (moment: string, told: Told): string => whenWords(new Date(moment), told.timeZone, told.now);

/** The same for a moment that may never have come. */
const when = (moment: string | null, told: Told): string | null => (moment === null ? null : at(moment, told));

function Devices() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const now = useNow(30_000);
  const asked = { enabled: station !== null };
  const stand = useQuery({ ...monitoringQuery(api, home.org.id, station?.id ?? ""), ...asked });
  const boxes = useQuery({ ...boxesQuery(api, home.org.id, station?.id ?? ""), ...asked });
  const streams = useQuery({ ...streamsQuery(api, home.org.id, station?.id ?? ""), ...asked });
  const devices = useQuery({ ...devicesQuery(api, home.org.id, station?.id ?? ""), ...asked });
  if (station === null) return <NotFound />;

  const told: Told = { timeZone: station.timezone, now, monitoring: stand.data };
  // A box whose access was taken away plays nothing and tells nothing: it is history.
  const inUse = boxes.data?.filter((box) => box.state !== "revoked");
  return (
    <StationScreen station={station} steps={["Devices"]}>
      {stand.data === undefined && stand.isError && (
        // Without the alerts nothing here can say that a box is fine, so it says that instead.
        <Alert tone="warning" title="The station's alerts could not be read">
          The boxes show without their light, and nothing here says what is wrong. {errorWords(stand.error)}
        </Alert>
      )}
      <Section
        title="Boxes"
        things={inUse}
        error={boxes.error}
        one="box"
        many="boxes"
        reading="Reading the boxes…"
        empty={
          <EmptyState
            title="No box yet"
            action={
              station.permissions.includes(MANAGE_BOXES) ? (
                <Button asChild>
                  <Link to={SETTINGS} params={params}>
                    Add a box
                  </Link>
                </Button>
              ) : undefined
            }
          >
            The box that plays this station shows here once it is added, with what it measures about itself.
          </EmptyState>
        }
      >
        {(box) => <BoxEntry key={box.id} box={box} told={told} />}
      </Section>
      <Section
        title="Streams"
        things={streams.data}
        error={streams.error}
        one="stream"
        many="streams"
        reading="Reading the streams…"
        empty={
          <EmptyState
            title="No stream is listened to"
            action={
              station.permissions.includes(MANAGE_MONITORING) ? (
                <Button asChild>
                  <Link to={SETTINGS_STREAMS} params={params}>
                    Add a stream
                  </Link>
                </Button>
              ) : undefined
            }
          >
            Tinbox can listen to the station's public stream and tell when it is down or silent.
          </EmptyState>
        }
      >
        {(stream) => <StreamEntry key={stream.id} stream={stream} told={told} />}
      </Section>
      <Section
        title="Studio devices"
        things={devices.data}
        error={devices.error}
        one="device"
        many="devices"
        reading="Reading the studio devices…"
        empty={
          <EmptyState
            title="No studio device is read"
            action={
              station.permissions.includes(MANAGE_MONITORING) ? (
                <Button asChild>
                  <Link to={SETTINGS_DEVICES} params={params}>
                    Add a device
                  </Link>
                </Button>
              ) : undefined
            }
          >
            The box can read an encoder, a processor, a transmitter or a UPS at the station and tell what they say.
          </EmptyState>
        }
      >
        {(device) => <DeviceEntry key={device.id} device={device} told={told} />}
      </Section>
    </StationScreen>
  );
}

/** One kind of thing in a panel: its count, and the things under each other with a hairline between. */
function Section<Thing>({
  title,
  things,
  error,
  one,
  many,
  reading,
  empty,
  children,
}: {
  title: string;
  /** Undefined while they are not read. */
  things: readonly Thing[] | undefined;
  error: unknown;
  one: string;
  many: string;
  reading: string;
  empty: ReactNode;
  children: (thing: Thing) => ReactNode;
}) {
  return (
    <Panel
      title={title}
      actions={
        things !== undefined &&
        things.length > 0 && <span className="text-label text-text-muted">{counted(things.length, one, many)}</span>
      }
      padded={false}
    >
      {things === undefined ? (
        error === null ? (
          <p className="m-0 p-4 text-text-muted">{reading}</p>
        ) : (
          <div className="p-4">
            <Alert tone="error" title={errorWords(error)} />
          </div>
        )
      ) : things.length === 0 ? (
        empty
      ) : (
        <ul className="m-0 list-none divide-y divide-line p-0" aria-label={title}>
          {things.map(children)}
        </ul>
      )}
    </Panel>
  );
}

/** One box, stream or device: its name and light, what is wrong with it, and what is known about it. */
function Entry({
  name,
  sub,
  tag,
  light,
  about,
  children,
}: {
  name: string;
  /** What it is or where, under the name. */
  sub?: ReactNode;
  /** A word beside the name that is no judgement: what the box is for. */
  tag?: string;
  /** Null while it is not known how the station stands. */
  light: LevelWords | null;
  /** The open alerts about it. */
  about: readonly StationAlert[];
  children?: ReactNode;
}) {
  const params = stationRoute.useParams();
  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="m-0 flex flex-wrap items-center gap-2 text-body font-semibold">
            {name}
            {tag !== undefined && <Badge>{tag}</Badge>}
          </h3>
          {sub !== undefined && <span className="text-label wrap-anywhere text-text-muted">{sub}</span>}
        </div>
        {light !== null && (
          <Badge className="shrink-0" tone={light.tone}>
            {light.word}
          </Badge>
        )}
      </div>
      {about.length > 0 && (
        <div className="flex flex-col gap-1">
          {about.map((alert) => (
            <p key={alert.id} className="m-0 flex items-baseline gap-2">
              <Badge className="shrink-0" tone={alert.severity}>
                {levelWords(alert.severity).word}
              </Badge>
              <Link to="/o/$org/s/$station/alerts/$alertId" params={{ ...params, alertId: alert.id }}>
                {alert.title}
              </Link>
            </p>
          ))}
        </div>
      )}
      {children}
    </li>
  );
}

/** What is known about a thing, as labels with their values: two across, four on a wide screen. */
function Facts({ children }: { children: ReactNode }) {
  return <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3 lg:grid-cols-4">{children}</dl>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-label text-text-muted">{label}</dt>
      <dd className="m-0">{children}</dd>
    </div>
  );
}

/**
 * A value that was told, or the words for one that was not. Numbers stand in the type for
 * numbers; a value that is only words ("mains") reads as words.
 */
function Value({ words, missing = "Not told" }: { words: string | null; missing?: string }) {
  if (words === null) return <span className="text-text-muted">{missing}</span>;
  return /\d/.test(words) ? <Mono>{words}</Mono> : <span>{words}</span>;
}

const Note = ({ children }: { children: ReactNode }) => <p className="m-0 text-text-secondary">{children}</p>;

/** The open alerts about one thing, and nothing while the station's alerts are not read. */
const aboutOf = (told: Told, kind: string, id: string): StationAlert[] =>
  told.monitoring === undefined ? [] : alertsAbout(told.monitoring.alerts, kind, id);

function BoxEntry({ box, told }: { box: Box; told: Told }) {
  const about = aboutOf(told, "box", box.id);
  const light = told.monitoring === undefined ? null : boxWords(box, standingOf(about, told.monitoring.watch.late));
  const { health } = box;
  return (
    <Entry
      name={box.name}
      tag={roleWords(box.role)}
      light={light}
      about={about}
      sub={health === null ? undefined : `Its own numbers as of ${at(health.at, told)}`}
    >
      {box.state === "pending" ? (
        <Note>No machine has enrolled as this box yet. What it measures shows here once one has.</Note>
      ) : (
        <Facts>
          <Fact label="Last heard">
            <Value words={when(box.lastSeenAt, told)} missing="Never" />
          </Fact>
          <Fact label="Sound card">
            <Value
              words={health === null || health.usbSoundCards === null ? null : soundCardWords(health.usbSoundCards)}
            />
          </Fact>
          <Fact label="Audio">
            <Value words={audioFilesWords(health?.audioFilesWanted ?? null, health?.audioFilesMissing ?? null)} />
          </Fact>
          {systemUpdateWords(box, told.now) !== null && (
            <Fact label="Update">
              <Value words={systemUpdateWords(box, told.now)} />
            </Fact>
          )}
          <Fact label="Disk">
            <Value words={freeWords(health?.diskFreeBytes ?? null, health?.diskTotalBytes ?? null)} />
          </Fact>
          <Fact label="Memory">
            <Value words={freeWords(health?.memoryAvailableBytes ?? null, health?.memoryTotalBytes ?? null)} />
          </Fact>
          <Fact label="Temperature">
            <Value
              words={health === null || health.temperatureC === null ? null : temperatureWords(health.temperatureC)}
            />
          </Fact>
          <Fact label="Load">
            <Value words={health === null || health.load1m === null ? null : loadWords(health.load1m)} />
          </Fact>
          <Fact label="Running since">
            <Value words={when(health?.upSince ?? null, told)} />
          </Fact>
          <Fact label="Clock">
            <Value words={box.clock === null ? null : clockWords(box.clock.offsetMs)} missing="Not measured" />
          </Fact>
          <Fact label="Software">
            <Value words={box.agentVersion} />
          </Fact>
          <Fact label="System">
            <Value words={box.systemVersion} />
          </Fact>
        </Facts>
      )}
    </Entry>
  );
}

function StreamEntry({ stream, told }: { stream: Stream; told: Told }) {
  return (
    <Entry
      name={stream.name}
      sub={<Mono>{stream.url}</Mono>}
      light={streamWords(stream)}
      about={aboutOf(told, "stream", stream.id)}
    >
      {stream.trouble !== null && <Note>{stream.trouble}</Note>}
      {stream.hearsSilence === false && (
        <Note>Tinbox cannot decode this stream: it knows that the stream is up, not whether there is sound.</Note>
      )}
      <Facts>
        <Fact label="Last listened to">
          <Value words={when(stream.checkedAt, told)} missing="Never" />
        </Fact>
        <Fact label="Loudest">
          <Value words={stream.levelDbfs === null ? null : loudnessWords(stream.levelDbfs)} missing="Not measured" />
        </Fact>
        <Fact label="Format">
          <Value words={formatWords(stream.format)} missing="Not known" />
        </Fact>
        {stream.badSince !== null && (
          <Fact label="Wrong since">
            <Value words={when(stream.badSince, told)} />
          </Fact>
        )}
      </Facts>
    </Entry>
  );
}

function DeviceEntry({ device, told }: { device: Device; told: Told }) {
  const last = when(device.toldAt, told);
  return (
    <Entry
      name={device.name}
      sub={
        <>
          {device.model ?? "A model Tinbox no longer reads"}, at <Mono>{device.host}</Mono>
        </>
      }
      light={deviceWords(device)}
      about={aboutOf(told, "device", device.id)}
    >
      {device.state === "answers" ? (
        <Facts>
          {device.readings.map((reading) => (
            <Fact key={reading.metric} label={labelWords(reading.label)}>
              <ReadingValue reading={reading} />
            </Fact>
          ))}
        </Facts>
      ) : (
        // What a device said before it went quiet is not how it is now, so nothing of it is shown.
        <Note>
          {device.state === "silent"
            ? "It does not answer the box, so what it reads is not known."
            : "The box has not told about this device lately, so what it reads is not known."}
          {last !== null && ` The box last told about it ${last}.`}
        </Note>
      )}
    </Entry>
  );
}

/** A reading in the driver's words, with the driver's judgement where it is not simply right. */
function ReadingValue({ reading }: { reading: DeviceReading }) {
  const off = reading.level === "warning" || reading.level === "error" ? levelWords(reading.level) : null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Value words={reading.text} missing="Not known" />
      {off !== null && <Badge tone={off.tone}>{off.word}</Badge>}
    </span>
  );
}
