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
  daysFitWords,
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
import { useLang } from "../app/language.tsx";
import { say, type Lang } from "../lib/language.ts";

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
  lang: Lang;
  /** How the station stands; undefined while that is not read (or could not be). */
  monitoring: Monitoring | undefined;
}

/** A moment on the station's clock, as short as it can be said. */
const at = (moment: string, told: Told): string => whenWords(new Date(moment), told.timeZone, told.now, told.lang);

/** The same for a moment that may never have come. */
const when = (moment: string | null, told: Told): string | null => (moment === null ? null : at(moment, told));

function Devices() {
  const lang = useLang();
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

  const told: Told = { timeZone: station.timezone, now, lang, monitoring: stand.data };
  // A box whose access was taken away plays nothing and tells nothing: it is history.
  const inUse = boxes.data?.filter((box) => box.state !== "revoked");
  return (
    <StationScreen station={station} steps={[say(lang, { en: "Devices", nl: "Toestellen" })]}>
      {stand.data === undefined && stand.isError && (
        // Without the alerts nothing here can say that a box is fine, so it says that instead.
        <Alert
          tone="warning"
          title={say(lang, {
            en: "The station's alerts could not be read",
            nl: "De meldingen van de zender konden niet gelezen worden",
          })}
        >
          {say(lang, {
            en: "The boxes show without their light, and nothing here says what is wrong.",
            nl: "De boxen staan er zonder hun lampje, en niets hier zegt wat er fout is.",
          })}{" "}
          {errorWords(stand.error, lang)}
        </Alert>
      )}
      <Section
        title={say(lang, { en: "Boxes", nl: "Boxen" })}
        things={inUse}
        error={boxes.error}
        one={"box"}
        many={say(lang, { en: "boxes", nl: "boxen" })}
        reading={say(lang, { en: "Reading the boxes…", nl: "We lezen de boxen…" })}
        empty={
          <EmptyState
            title={say(lang, { en: "No box yet", nl: "Nog geen box" })}
            action={
              station.permissions.includes(MANAGE_BOXES) ? (
                <Button asChild>
                  <Link to={SETTINGS} params={params}>
                    {say(lang, { en: "Add a box", nl: "Een box toevoegen" })}
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {say(lang, {
              en: "The box that plays this station shows here once it is added, with what it measures about itself.",
              nl: "De box die deze zender speelt, staat hier zodra hij toegevoegd is, met wat hij over zichzelf meet.",
            })}
          </EmptyState>
        }
      >
        {(box) => <BoxEntry key={box.id} box={box} told={told} />}
      </Section>
      <Section
        title={"Streams"}
        things={streams.data}
        error={streams.error}
        one={"stream"}
        many={"streams"}
        reading={say(lang, { en: "Reading the streams…", nl: "We lezen de streams…" })}
        empty={
          <EmptyState
            title={say(lang, { en: "No stream is listened to", nl: "Er wordt naar geen stream geluisterd" })}
            action={
              station.permissions.includes(MANAGE_MONITORING) ? (
                <Button asChild>
                  <Link to={SETTINGS_STREAMS} params={params}>
                    {say(lang, { en: "Add a stream", nl: "Een stream toevoegen" })}
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {say(lang, {
              en: "Tinbox can listen to the station's public stream and tell when it is down or silent.",
              nl: "Tinbox kan naar de publieke stream van de zender luisteren en zeggen wanneer die onbereikbaar of stil is.",
            })}
          </EmptyState>
        }
      >
        {(stream) => <StreamEntry key={stream.id} stream={stream} told={told} />}
      </Section>
      <Section
        title={say(lang, { en: "Studio devices", nl: "Studiotoestellen" })}
        things={devices.data}
        error={devices.error}
        one={say(lang, { en: "device", nl: "studiotoestel" })}
        many={say(lang, { en: "devices", nl: "studiotoestellen" })}
        reading={say(lang, { en: "Reading the studio devices…", nl: "We lezen de studiotoestellen…" })}
        empty={
          <EmptyState
            title={say(lang, { en: "No studio device is read", nl: "Er wordt geen studiotoestel uitgelezen" })}
            action={
              station.permissions.includes(MANAGE_MONITORING) ? (
                <Button asChild>
                  <Link to={SETTINGS_DEVICES} params={params}>
                    {say(lang, { en: "Add a device", nl: "Een studiotoestel toevoegen" })}
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {say(lang, {
              en: "The box can read an encoder, a processor, a transmitter or a UPS at the station and tell what they say.",
              nl: "De box kan een encoder, een processor, een zendinstallatie of een UPS van de zender uitlezen en zeggen wat ze melden.",
            })}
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
  const lang = useLang();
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
            <Alert tone="error" title={errorWords(error, lang)} />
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
  const lang = useLang();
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
                {levelWords(alert.severity, lang).word}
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
function Value({ words, missing }: { words: string | null; missing?: string }) {
  const lang = useLang();
  if (words === null) {
    return <span className="text-text-muted">{missing ?? say(lang, { en: "Not told", nl: "Niet gemeld" })}</span>;
  }
  return /\d/.test(words) ? <Mono>{words}</Mono> : <span>{words}</span>;
}

const Note = ({ children }: { children: ReactNode }) => <p className="m-0 text-text-secondary">{children}</p>;

/** The open alerts about one thing, and nothing while the station's alerts are not read. */
const aboutOf = (told: Told, kind: string, id: string): StationAlert[] =>
  told.monitoring === undefined ? [] : alertsAbout(told.monitoring.alerts, kind, id);

function BoxEntry({ box, told }: { box: Box; told: Told }) {
  const lang = useLang();
  const about = aboutOf(told, "box", box.id);
  const light =
    told.monitoring === undefined ? null : boxWords(box, standingOf(about, told.monitoring.watch.late), told.lang);
  const { health } = box;
  return (
    <Entry
      name={box.name}
      tag={roleWords(box.role, told.lang)}
      light={light}
      about={about}
      sub={
        health === null
          ? undefined
          : say(lang, {
              en: `Its own numbers as of ${at(health.at, told)}`,
              nl: `Zijn eigen cijfers van ${at(health.at, told)}`,
            })
      }
    >
      {box.state === "pending" ? (
        <Note>
          {say(lang, {
            en: "No machine has enrolled as this box yet. What it measures shows here once one has.",
            nl: "Er heeft zich nog geen machine als deze box aangemeld. Wat hij meet, staat hier zodra dat gebeurd is.",
          })}
        </Note>
      ) : (
        <Facts>
          <Fact label={say(lang, { en: "Last heard", nl: "Laatst gehoord" })}>
            <Value words={when(box.lastSeenAt, told)} missing={say(lang, { en: "Never", nl: "Nooit" })} />
          </Fact>
          <Fact label={say(lang, { en: "Sound card", nl: "Geluidskaart" })}>
            <Value
              words={
                health === null || health.usbSoundCards === null
                  ? null
                  : soundCardWords(health.usbSoundCards, told.lang)
              }
            />
          </Fact>
          <Fact label={"Audio"}>
            <Value
              words={audioFilesWords(health?.audioFilesWanted ?? null, health?.audioFilesMissing ?? null, told.lang)}
            />
          </Fact>
          {health !== null && health.audioDaysFit !== null && (
            <Fact label={say(lang, { en: "Room for", nl: "Ruimte voor" })}>
              <Value words={daysFitWords(health.audioDaysFit, told.lang)} />
            </Fact>
          )}
          {systemUpdateWords(box, told.now, told.lang) !== null && (
            <Fact label={"Update"}>
              <Value words={systemUpdateWords(box, told.now, told.lang)} />
            </Fact>
          )}
          <Fact label={say(lang, { en: "Disk", nl: "Schijf" })}>
            <Value words={freeWords(health?.diskFreeBytes ?? null, health?.diskTotalBytes ?? null, told.lang)} />
          </Fact>
          <Fact label={say(lang, { en: "Memory", nl: "Geheugen" })}>
            <Value
              words={freeWords(health?.memoryAvailableBytes ?? null, health?.memoryTotalBytes ?? null, told.lang)}
            />
          </Fact>
          <Fact label={say(lang, { en: "Temperature", nl: "Temperatuur" })}>
            <Value
              words={health === null || health.temperatureC === null ? null : temperatureWords(health.temperatureC)}
            />
          </Fact>
          <Fact label={say(lang, { en: "Load", nl: "Belasting" })}>
            <Value words={health === null || health.load1m === null ? null : loadWords(health.load1m)} />
          </Fact>
          <Fact label={say(lang, { en: "Running since", nl: "Draait sinds" })}>
            <Value words={when(health?.upSince ?? null, told)} />
          </Fact>
          <Fact label={say(lang, { en: "Clock", nl: "Klok" })}>
            <Value
              words={box.clock === null ? null : clockWords(box.clock.offsetMs, told.lang)}
              missing={say(lang, { en: "Not measured", nl: "Niet gemeten" })}
            />
          </Fact>
          <Fact label={"Software"}>
            <Value words={box.agentVersion} />
          </Fact>
          <Fact label={say(lang, { en: "System", nl: "Systeem" })}>
            <Value words={box.systemVersion} />
          </Fact>
        </Facts>
      )}
    </Entry>
  );
}

function StreamEntry({ stream, told }: { stream: Stream; told: Told }) {
  const lang = useLang();
  return (
    <Entry
      name={stream.name}
      sub={<Mono>{stream.url}</Mono>}
      light={streamWords(stream, told.lang)}
      about={aboutOf(told, "stream", stream.id)}
    >
      {stream.trouble !== null && <Note>{stream.trouble}</Note>}
      {stream.hearsSilence === false && (
        <Note>
          {say(lang, {
            en: "Tinbox cannot decode this stream: it knows that the stream is up, not whether there is sound.",
            nl: "Tinbox kan deze stream niet decoderen: het weet dat de stream bereikbaar is, niet of er geluid is.",
          })}
        </Note>
      )}
      <Facts>
        <Fact label={say(lang, { en: "Last listened to", nl: "Laatst beluisterd" })}>
          <Value words={when(stream.checkedAt, told)} missing={say(lang, { en: "Never", nl: "Nooit" })} />
        </Fact>
        <Fact label={say(lang, { en: "Loudest", nl: "Luidste" })}>
          <Value
            words={stream.levelDbfs === null ? null : loudnessWords(stream.levelDbfs)}
            missing={say(lang, { en: "Not measured", nl: "Niet gemeten" })}
          />
        </Fact>
        <Fact label={say(lang, { en: "Format", nl: "Formaat" })}>
          <Value
            words={formatWords(stream.format, told.lang)}
            missing={say(lang, { en: "Not known", nl: "Niet bekend" })}
          />
        </Fact>
        {stream.badSince !== null && (
          <Fact label={say(lang, { en: "Wrong since", nl: "Fout sinds" })}>
            <Value words={when(stream.badSince, told)} />
          </Fact>
        )}
      </Facts>
    </Entry>
  );
}

function DeviceEntry({ device, told }: { device: Device; told: Told }) {
  const lang = useLang();
  const last = when(device.toldAt, told);
  return (
    <Entry
      name={device.name}
      sub={
        <>
          {device.model ??
            say(lang, { en: "A model Tinbox no longer reads", nl: "Een model dat Tinbox niet meer uitleest" })}
          , at <Mono>{device.host}</Mono>
        </>
      }
      light={deviceWords(device, told.lang)}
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
            ? say(lang, {
                en: "It does not answer the box, so what it reads is not known.",
                nl: "Het antwoordt de box niet, dus wat het meet is niet bekend.",
              })
            : say(lang, {
                en: "The box has not told about this device lately, so what it reads is not known.",
                nl: "De box heeft de laatste tijd niets over dit studiotoestel gemeld, dus wat het meet is niet bekend.",
              })}
          {last !== null &&
            say(lang, {
              en: ` The box last told about it ${last}.`,
              nl: ` De box meldde er het laatst iets over om ${last}.`,
            })}
        </Note>
      )}
    </Entry>
  );
}

/** A reading in the driver's words, with the driver's judgement where it is not simply right. */
function ReadingValue({ reading }: { reading: DeviceReading }) {
  const lang = useLang();
  const off = reading.level === "warning" || reading.level === "error" ? levelWords(reading.level, lang) : null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Value words={reading.text} missing={say(lang, { en: "Not known", nl: "Niet bekend" })} />
      {off !== null && <Badge tone={off.tone}>{off.word}</Badge>}
    </span>
  );
}
