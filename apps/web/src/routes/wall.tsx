import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { Badge, Button, ContentMark, HourBar, LiveBadge, Meter, Mono, Wall, WallList, WallPart } from "@tinbox/ui";
import { useEffect, useState, type ReactNode } from "react";
import type { Monitoring } from "../api/monitoring.ts";
import type { OnAir, OnAirContent, OnAirNow, OnAirRow } from "../api/on-air.ts";
import type { Device, Stream } from "../api/system.ts";
import { useApi } from "../app/context.tsx";
import { FIRST_PAGE } from "../app/pages.ts";
import { devicesQuery, monitoringQuery, onAirQuery, streamsQuery } from "../app/queries.ts";
import { alertsWords } from "../lib/alert-words.ts";
import { wallClock } from "../lib/clock.ts";
import {
  artistWords,
  categoryWords,
  gettingWords,
  heardWords,
  hourWords,
  kindWords,
  lengthWords,
  markOf,
  progressOf,
  remainingWords,
  titleWords,
  unheardWords,
} from "../lib/on-air-words.ts";
import { useNow } from "../lib/use-now.ts";
import { keepAwake } from "../lib/wall-screen.ts";
import {
  WALL_COMING,
  aheadOf,
  alertsLight,
  comingOf,
  heldOffset,
  hourParts,
  hourShare,
  onAirLight,
  readingsOf,
} from "../lib/wall-words.ts";
import { errorWords } from "../lib/words.ts";
import { ClipSound } from "./clip-sound.tsx";
import { useFollowHeard } from "./live-player.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { stationRoute, useStation } from "./station.tsx";

/**
 * A station on a screen that hangs in a studio: its clock, the clip on air with the time it has
 * left, the next start that keeps to the clock, the hour as a strip, what comes up, and how the
 * station stands. It only reads, for anyone who sees the station, and stands outside the frame:
 * no sidebar and no top bar (`OrgFrame` leaves them out for this address).
 *
 * Like the On air screen it decides nothing: the box says what plays, the API sets it against
 * the plan and judges what is measured. The clock, the countdowns and the line through the hour
 * all read one moment, on the API's clock, so that they never disagree by a second.
 */
export const wallRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "wall",
  component: WallScreen,
});

/** How often the wall looks at the clock: often enough that a second never shows late. */
const TICK_MS = 250;

/** The screen stays awake while the wall is open; the lock goes with the screen. */
function useAwake(): void {
  useEffect(() => keepAwake(document, "wakeLock" in navigator ? navigator.wakeLock : undefined), []);
}

/** Whether the wall fills the whole screen, and the way to make it so and to end it. */
function useFullScreen(): { can: boolean; on: boolean; toggle: () => void } {
  const [on, setOn] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const changed = (): void => setOn(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const toggle = (): void => {
    const asked = on ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    // A browser may refuse: the button then changes nothing, and says what it said before.
    asked.catch(() => undefined);
  };
  return { can: document.fullscreenEnabled, on, toggle };
}

function WallScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const stationId = station?.id ?? "";
  const there = station !== null;
  const asked = useQuery({ ...onAirQuery(api, home.org.id, stationId), enabled: there });
  const monitoring = useQuery({ ...monitoringQuery(api, home.org.id, stationId), enabled: there });
  const streams = useQuery({ ...streamsQuery(api, home.org.id, stationId), enabled: there });
  const devices = useQuery({ ...devicesQuery(api, home.org.id, stationId), enabled: there });
  const browserNow = useNow(TICK_MS).getTime();
  const screen = useFullScreen();
  useAwake();

  // How far the API's clock is ahead of this browser's, as its answers tell it (`heldOffset`).
  const view = asked.data;
  const [offset, setOffset] = useState<number | null>(null);
  if (view !== undefined) {
    const kept = heldOffset(offset, Date.parse(view.now) - asked.dataUpdatedAt);
    if (kept !== offset) setOffset(kept);
  }
  if (station === null) return <NotFound />;

  const nowMs = browserNow + (offset ?? 0);
  const clock = wallClock(new Date(nowMs), station.timezone);
  const place = { org: home.org.slug, station: station.slug };
  return (
    <Wall
      title={station.name}
      lights={view !== undefined && <Lights view={view} monitoring={monitoring.data} />}
      clock={
        <>
          <span className="text-wall-lead text-text-secondary">{clock.day}</span>
          <Mono className="text-wall-clock">{clock.time}</Mono>
        </>
      }
      foot={
        <>
          <Link to={FIRST_PAGE} params={place}>
            Leave the wall screen
          </Link>
          {screen.can && (
            <Button size="sm" variant="ghost" onClick={screen.toggle}>
              {screen.on ? "Leave full screen" : "Full screen"}
            </Button>
          )}
        </>
      }
    >
      {view === undefined ? (
        <WallPart>
          <p className="m-0 text-wall-lead text-text-secondary">
            {asked.isError ? errorWords(asked.error) : "Reading what is on air…"}
          </p>
        </WallPart>
      ) : (
        <>
          {asked.isError && (
            // The clock runs on, but what plays may be another clip by now.
            <p className="m-0 text-warning">
              What is on air could not be read just now: what shows here is from{" "}
              <Mono>{wallClock(new Date(view.now), station.timezone).time}</Mono>. {errorWords(asked.error)}
            </p>
          )}
          <Now stationId={station.id} view={view} nowMs={nowMs} timeZone={station.timezone} />
          <Hour view={view} nowMs={nowMs} timeZone={station.timezone} />
          <div className="grid flex-1 items-start gap-wall-gap lg:grid-cols-[3fr_2fr]">
            <Coming view={view} timeZone={station.timezone} />
            <Standing
              view={view}
              monitoring={monitoring.data}
              streams={streams.data}
              devices={devices.data}
              timeZone={station.timezone}
            />
          </div>
        </>
      )}
    </Wall>
  );
}

/** The mark of what something sounds like, when it has one. */
function Mark({ content }: { content: OnAirContent | null }) {
  const type = markOf(content);
  return type === null ? null : <ContentMark type={type} />;
}

/** A moment on the station's clock, to the second. */
const toTheSecond = (at: string, timeZone: string): string => wallClock(new Date(at), timeZone).time;

/** The wall's two lights: whether the station is on air, and whether anything is wrong at it. */
function Lights({ view, monitoring }: { view: OnAir; monitoring: Monitoring | undefined }) {
  const onAir = onAirLight(view);
  const alerts = monitoring === undefined ? null : alertsLight(monitoring);
  return (
    <>
      {onAir.live ? <LiveBadge>{onAir.word}</LiveBadge> : <Badge tone={onAir.tone}>{onAir.word}</Badge>}
      {alerts !== null && <Badge tone={alerts.tone}>{alerts.word}</Badge>}
    </>
  );
}

/** Something to say where the clip on air would stand: a line as large as an artist, and a sentence. */
function Said({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="m-0 text-wall-lead font-semibold">{title}</h2>
      <p className="m-0 text-text-secondary">{children}</p>
    </div>
  );
}

/** The clip on air, with the time it has left. */
function Now({
  stationId,
  view,
  nowMs,
  timeZone,
}: {
  stationId: string;
  view: OnAir;
  nowMs: number;
  timeZone: string;
}) {
  const { box, current } = view;
  // While the live player plays the box here, the wall shows what is heard, a few seconds late.
  const followed = useFollowHeard(stationId, current, nowMs);
  if (box === null) {
    return (
      <WallPart title="Now">
        <Said title="No box plays this station yet">
          What is on air shows here once a box is added to the station and plays it.
        </Said>
      </WallPart>
    );
  }
  const unheard = unheardWords(box, timeZone, new Date(view.now));
  if (current === null) {
    const getting = gettingWords(box);
    return (
      <WallPart title="Now">
        {unheard === null && getting !== null ? (
          <Said title={getting.title}>{getting.text}</Said>
        ) : unheard === null ? (
          <Said title={`${box.name} has not said what is on air`}>
            A box tells Tinbox when something goes on air. Between two clips this shows for a moment; when it stays, the
            box is not playing.
          </Said>
        ) : (
          <Said title={unheard.title}>{unheard.text}</Said>
        )}
      </WallPart>
    );
  }
  const clip = followed?.clip ?? current;
  const behindMs = unheard === null ? (followed?.behindMs ?? null) : null;
  return (
    <WallPart
      title={
        unheard === null
          ? behindMs === null
            ? "Now"
            : `Now · ${heardWords(behindMs)}`
          : "On air when the box last spoke"
      }
      aside={<Kind current={clip} />}
    >
      {unheard !== null && (
        <p className="m-0 text-warning">
          {unheard.title}. {unheard.text}
        </p>
      )}
      <Playing current={clip} heard={box.heard} nowMs={followed?.atMs ?? nowMs} timeZone={timeZone} />
    </WallPart>
  );
}

/** What the clip on air is, with its colour: "Music · Hits". */
function Kind({ current }: { current: OnAirNow }) {
  const kind = kindWords(current);
  if (kind === null) return null;
  return (
    <span className="flex items-center gap-wall-nudge">
      <Mark content={current.content} />
      {kind}
    </span>
  );
}

function Playing({
  current,
  heard,
  nowMs,
  timeZone,
}: {
  current: OnAirNow;
  heard: boolean;
  nowMs: number;
  timeZone: string;
}) {
  const progress = progressOf(current, nowMs);
  const artists = artistWords(current.artists);
  // What an unheard box had on air may be long over: no countdown is made of it.
  const counts = heard && progress.totalMs !== null && progress.leftMs !== null && progress.fraction !== null;
  const intro = current.introMs !== null && progress.intro !== null ? lengthWords(current.introMs) : null;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-wall-gap gap-y-2">
        <div className="flex min-w-0 flex-col">
          <h2 className="m-0 line-clamp-2 text-wall-title wrap-anywhere">{titleWords(current)}</h2>
          {artists !== null && <span className="text-wall-lead text-text-secondary">{artists}</span>}
        </div>
        {counts && (
          <div className="flex items-baseline gap-wall-gap">
            <span className="text-text-muted">Remaining</span>
            <Mono className="text-wall-count">{remainingWords(progress.leftMs ?? 0)}</Mono>
          </div>
        )}
      </div>
      {counts ? (
        <div className="flex flex-col">
          <ClipSound current={current} progress={progress} heard={heard} wall />
          <div className="flex justify-between gap-wall-gap text-text-muted">
            <span>
              <span className="sr-only">Played </span>
              <Mono className="text-text-secondary">{lengthWords(progress.elapsedMs)}</Mono>
            </span>
            {intro !== null && (
              <span>
                Intro <Mono>{intro}</Mono>
              </span>
            )}
            <span>
              <span className="sr-only">of </span>
              <Mono className="text-text-secondary">{lengthWords(progress.totalMs ?? 0)}</Mono>
            </span>
          </div>
        </div>
      ) : (
        <p className="m-0 text-text-muted">
          Started <Mono className="text-text-secondary">{toTheSecond(current.startedAt, timeZone)}</Mono>
        </p>
      )}
    </>
  );
}

/** The hour as a strip, with the moment in it and what the wall counts down to besides the clip. */
function Hour({ view, nowMs, timeZone }: { view: OnAir; nowMs: number; timeZone: string }) {
  const ahead = aheadOf(view, nowMs);
  return (
    <WallPart
      title={`Hour ${hourWords(view.hour, timeZone)}`}
      aside={
        <span className="flex flex-wrap items-baseline justify-end gap-x-wall-nudge text-wall-text font-normal text-text-secondary">
          {ahead.title === null ? (
            "The hour ends"
          ) : (
            <>
              Next fixed start
              <span className="font-semibold text-text">{ahead.title}</span>
            </>
          )}
          <Mono>{toTheSecond(ahead.at, timeZone)}</Mono>
          in
          <Mono className="text-wall-lead text-text">{lengthWords(ahead.leftMs)}</Mono>
        </span>
      }
    >
      <HourBar parts={hourParts(view.hour)} now={hourShare(view.hour, nowMs)} />
    </WallPart>
  );
}

/** Why the wall names nothing as coming up. */
function nothingComing(view: OnAir): string {
  if (view.box === null) return "Nothing plays here until the station has a box.";
  if (!view.box.heard) return "What comes next is not known while the box is not heard.";
  return view.hour.scheduled
    ? "Nothing more is planned for this hour."
    : "Nothing is planned for this hour. A box with nothing planned plays its emergency list.";
}

/** What is expected to go on air after the clip that plays, the soonest first and largest. */
function Coming({ view, timeZone }: { view: OnAir; timeZone: string }) {
  const coming = comingOf(view).slice(0, WALL_COMING);
  return (
    <WallPart title="Coming up">
      {coming.length === 0 ? (
        <p className="m-0 text-text-secondary">{nothingComing(view)}</p>
      ) : (
        <WallList ordered aria-label="Coming up">
          {coming.map((row, index) => (
            <ComingRow
              // An entry of the plan has its id; what has none is told apart by its place.
              key={row.entryId ?? index}
              row={row}
              first={index === 0}
              timeZone={timeZone}
            />
          ))}
        </WallList>
      )}
    </WallPart>
  );
}

function ComingRow({ row, first, timeZone }: { row: OnAirRow; first: boolean; timeZone: string }) {
  const about = artistWords(row.artists) ?? categoryWords(row);
  return (
    <li className={first ? "text-wall-lead" : undefined}>
      {row.expectedAt !== null && <Mono className="text-text-secondary">{toTheSecond(row.expectedAt, timeZone)}</Mono>}
      <span className="flex min-w-0 flex-1 items-baseline gap-x-wall-nudge">
        <span className="self-center">
          <Mark content={row.content} />
        </span>
        <span className="truncate font-semibold">{titleWords(row)}</span>
        {/* Where a line is short of room, who it is by gives way before what it is. */}
        {about !== null && <span className="shrink-4 truncate text-text-secondary">{about}</span>}
      </span>
      {row.start === "fixed" && <Badge>Fixed</Badge>}
      {row.lengthMs !== null && <Mono className="text-text-secondary">{lengthWords(row.lengthMs)}</Mono>}
    </li>
  );
}

/** How the station stands: what is wrong at it, its box, its streams as last heard and its studio devices. */
function Standing({
  view,
  monitoring,
  streams,
  devices,
  timeZone,
}: {
  view: OnAir;
  monitoring: Monitoring | undefined;
  streams: readonly Stream[] | undefined;
  devices: readonly Device[] | undefined;
  timeZone: string;
}) {
  const { readings, more } = readingsOf(view, streams ?? [], devices ?? [], timeZone, new Date(view.now));
  const alerts = monitoring === undefined || monitoring.alerts.length === 0 ? null : alertsLight(monitoring);
  return (
    <WallPart title="The station">
      {alerts !== null && monitoring !== undefined && (
        <p className="m-0 flex items-baseline gap-x-wall-nudge">
          <Badge tone={alerts.tone}>{alerts.tone === "error" ? "Error" : "Warning"}</Badge>
          <span className="min-w-0 font-semibold wrap-anywhere">{alertsWords(monitoring)}</span>
        </p>
      )}
      {readings.length === 0 ? (
        <p className="m-0 text-text-secondary">This station has no box, no stream and no studio device yet.</p>
      ) : (
        <WallList aria-label="What the station runs on">
          {readings.map((reading) => (
            <li key={reading.key}>
              <span className="truncate font-semibold">{reading.name}</span>
              <span className="min-w-0 flex-1 truncate text-wall-label text-text-secondary">{reading.detail}</span>
              <Badge tone={reading.light.tone}>{reading.light.word}</Badge>
              {reading.level !== undefined && <Meter className="basis-full" value={reading.level} />}
            </li>
          ))}
        </WallList>
      )}
      {more > 0 && <p className="m-0 text-wall-label text-text-muted">And {more} more on the Devices screen.</p>}
    </WallPart>
  );
}
