import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  ContentMark,
  EmptyState,
  HeadCell,
  LiveBadge,
  Mono,
  Panel,
  Row,
  Table,
  type RowState,
} from "@tinbox/ui";
import type { OnAir, OnAirContent, OnAirNow, OnAirRow } from "../api/on-air.ts";
import { useApi } from "../app/context.tsx";
import { WALL_PAGE } from "../app/pages.ts";
import { onAirQuery } from "../app/queries.ts";
import { clockTime, wallClock } from "../lib/clock.ts";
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
  rowLengthMs,
  rowStart,
  screenNow,
  stateWords,
  titleWords,
  unheardWords,
} from "../lib/on-air-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { ClipSound } from "./clip-sound.tsx";
import { useFollowHeard } from "./live-player.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * What the station plays now: the clip on air with the time it has left, what comes next, and
 * the hour with how each entry went.
 *
 * The box says what plays and the API sets it against the plan; the screen decides nothing. It
 * counts down on the API's clock, asks again every few seconds, and says so when the box is not
 * heard: what shows then is what the box said last, and nothing is called live.
 */
export const onAirRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "on-air",
  component: OnAirScreen,
});

/** How often the countdown looks at the clock: often enough that a second never shows late. */
const TICK_MS = 250;

function OnAirScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const asked = useQuery({ ...onAirQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;

  const view = asked.data;
  const unheard = view === undefined ? null : unheardWords(view.box, station.timezone, new Date(view.now));
  return (
    <StationScreen
      station={station}
      steps={["On air"]}
      actions={
        // The same, for a screen that hangs in the studio.
        <Button asChild size="sm">
          <Link to={WALL_PAGE} params={{ org: home.org.slug, station: station.slug }}>
            Wall screen
          </Link>
        </Button>
      }
    >
      {view === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading what is on air…</p>
        )
      ) : (
        <>
          {asked.isError && (
            // The countdown runs on from the last answer, which may be the wrong one by now.
            <Alert tone="warning" title="What is on air could not be read just now">
              What shows here is from <Mono>{wallClock(new Date(view.now), station.timezone).time}</Mono>.{" "}
              {errorWords(asked.error)}
            </Alert>
          )}
          {unheard !== null && (
            <Alert tone="warning" title={unheard.title}>
              {unheard.text}
            </Alert>
          )}
          <Now stationId={station.id} view={view} timeZone={station.timezone} readAt={asked.dataUpdatedAt} />
          <Hour view={view} timeZone={station.timezone} />
        </>
      )}
    </StationScreen>
  );
}

/** The mark of what something sounds like, when it has one. */
function Mark({ content }: { content: OnAirContent | null }) {
  const type = markOf(content);
  return type === null ? null : <ContentMark type={type} />;
}

/** A moment on the station's clock, to the second. */
const toTheSecond = (at: string, timeZone: string): string => wallClock(new Date(at), timeZone).time;

/** The clip on air and what comes after it. */
function Now({
  stationId,
  view,
  timeZone,
  readAt,
}: {
  stationId: string;
  view: OnAir;
  timeZone: string;
  readAt: number;
}) {
  const { box, current } = view;
  if (box === null) {
    return (
      <Panel>
        <EmptyState title="No box plays this station yet">
          What is on air shows here once a box is added to the station and plays it.
        </EmptyState>
      </Panel>
    );
  }
  if (current === null) {
    // A box that is not heard and said nothing: the warning above says all there is to say.
    if (!box.heard) return null;
    const getting = gettingWords(box);
    if (getting !== null) {
      return (
        <Panel>
          <EmptyState title={getting.title}>{getting.text}</EmptyState>
        </Panel>
      );
    }
    return (
      <Panel>
        <EmptyState title={`${box.name} has not said what is on air`}>
          A box tells Tinbox when something goes on air. Between two clips this shows for a moment; when it stays, the
          box is not playing.
        </EmptyState>
      </Panel>
    );
  }
  return (
    <Panel aria-label="Now playing">
      <div className="flex flex-col gap-4">
        <Playing
          stationId={stationId}
          current={current}
          heard={box.heard}
          view={view}
          timeZone={timeZone}
          readAt={readAt}
        />
        {box.heard && view.next.length > 0 && <UpNext rows={view.next} timeZone={timeZone} />}
      </div>
    </Panel>
  );
}

function Playing({
  stationId,
  current,
  heard,
  view,
  timeZone,
  readAt,
}: {
  stationId: string;
  current: OnAirNow;
  heard: boolean;
  view: OnAir;
  timeZone: string;
  readAt: number;
}) {
  const browserNow = useNow(TICK_MS);
  const nowMs = screenNow(browserNow.getTime(), view, readAt);
  // While the live player plays the box, what it shows is what is heard, a few seconds late.
  const followed = useFollowHeard(stationId, current, nowMs) ?? { clip: current, atMs: nowMs, behindMs: null };
  const clip = followed.clip;
  const progress = progressOf(clip, followed.atMs);
  const kind = kindWords(clip);
  const artists = artistWords(clip.artists);
  // What an unheard box had on air may be long over: no countdown is made of it.
  const counts = heard && progress.totalMs !== null && progress.leftMs !== null && progress.fraction !== null;
  const intro = clip.introMs !== null && progress.intro !== null ? lengthWords(clip.introMs) : null;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {heard ? <LiveBadge /> : <Badge>Last heard</Badge>}
          <span className="text-label text-text-muted">{heard ? "Now playing" : "On air when the box last spoke"}</span>
          {heard && followed.behindMs !== null && (
            <span className="text-label font-normal text-text-muted">{heardWords(followed.behindMs)}</span>
          )}
          {kind !== null && (
            <span className="flex items-center gap-2 text-label font-normal text-text-secondary">
              <Mark content={clip.content} />
              {kind}
            </span>
          )}
        </div>
        <span className="text-label font-normal text-text-muted">
          Started <Mono className="text-text-secondary">{toTheSecond(clip.startedAt, timeZone)}</Mono>
          {heard && clip.endsAt !== null && (
            <>
              {clip.cut ? " · is cut off at " : " · ends "}
              <Mono className="text-text-secondary">{toTheSecond(clip.endsAt, timeZone)}</Mono>
            </>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="m-0 text-display wrap-anywhere">{titleWords(clip)}</h2>
          {artists !== null && <span className="text-text-secondary">{artists}</span>}
        </div>
        {counts && (
          <div className="flex items-baseline gap-2">
            <span className="text-label text-text-muted">Remaining</span>
            <Mono className="text-display">{remainingWords(progress.leftMs ?? 0)}</Mono>
          </div>
        )}
      </div>
      {counts && (
        <div className="flex flex-col gap-1">
          <ClipSound current={clip} progress={progress} heard={heard} />
          <div className="flex justify-between gap-3 text-label font-normal text-text-muted">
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
      )}
    </>
  );
}

/** What is expected to go on air next, the soonest first. */
function UpNext({ rows, timeZone }: { rows: readonly OnAirRow[]; timeZone: string }) {
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="m-0 text-label text-text-secondary">Up next</h3>
      <ol className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Up next">
        {rows.map((row, index) => {
          const artists = artistWords(row.artists);
          const length = rowLengthMs(row);
          const about = [artists ?? categoryWords(row), length === null ? null : lengthWords(length)];
          return (
            <li
              // An entry of the plan has its id; what has none is told apart by its place.
              key={row.entryId ?? index}
              className="flex min-w-0 flex-[1_1_220px] items-start gap-3 rounded-control border border-line px-3 py-2"
            >
              {row.expectedAt !== null && (
                <Mono className="text-text-secondary">{clockTime(new Date(row.expectedAt), timeZone)}</Mono>
              )}
              <div className="flex min-w-0 flex-col">
                <span className="flex items-center gap-2 font-semibold">
                  <Mark content={row.content} />
                  <span className="wrap-anywhere">{titleWords(row)}</span>
                </span>
                <span className="text-label font-normal text-text-muted">
                  {about.filter((word) => word !== null).join(" · ")}
                </span>
              </div>
              {row.start === "fixed" && <Badge className="ml-auto shrink-0">Fixed</Badge>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The hour as its box played it so far, and as it is planned from here. */
function Hour({ view, timeZone }: { view: OnAir; timeZone: string }) {
  const { hour } = view;
  const heard = view.box?.heard === true;
  return (
    <Panel
      title={`Hour ${hourWords(hour, timeZone)}`}
      actions={
        hour.rows.length > 0 && (
          <span className="text-label text-text-muted">{counted(hour.rows.length, "item", "items")}</span>
        )
      }
      padded={false}
    >
      {!hour.scheduled && hour.rows.length > 0 && (
        <p className="m-0 border-b border-line p-4 text-text-secondary">
          Nothing was planned for this hour. This is what the box said it played.
        </p>
      )}
      {hour.rows.length === 0 ? (
        <EmptyState title="Nothing is planned for this hour">
          A box with nothing planned plays its emergency list, so the station is not silent.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label={`The hour from ${hourWords(hour, timeZone)}`}>
            <thead>
              <tr>
                <HeadCell>Start</HeadCell>
                <HeadCell>Title</HeadCell>
                <HeadCell className="max-md:hidden">Artist</HeadCell>
                <HeadCell className="max-md:hidden">Category</HeadCell>
                <HeadCell align="right" className="max-sm:hidden">
                  Length
                </HeadCell>
                <HeadCell align="right">State</HeadCell>
              </tr>
            </thead>
            <tbody>
              {hour.rows.map((row, index) => (
                <HourRow
                  // What aired without being planned has no id of its own: its place tells it apart.
                  key={row.entryId ?? `aired-${index}`}
                  row={row}
                  heard={heard}
                  timeZone={timeZone}
                />
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

const PAST: ReadonlySet<OnAirRow["state"]> = new Set(["played", "skipped", "failed"]);

function HourRow({ row, heard, timeZone }: { row: OnAirRow; heard: boolean; timeZone: string }) {
  const state = stateWords(row, heard);
  const look: RowState | undefined = state.live ? "live" : PAST.has(row.state) ? "past" : undefined;
  const start = rowStart(row);
  const length = rowLengthMs(row);
  const artists = artistWords(row.artists);
  return (
    <Row state={look}>
      <Cell>{start !== null && <Mono>{toTheSecond(start, timeZone)}</Mono>}</Cell>
      <Cell>
        <span className="flex items-center gap-2">
          <Mark content={row.content} />
          <span className="flex min-w-0 flex-col">
            <span className="wrap-anywhere">{titleWords(row)}</span>
            {artists !== null && <span className="text-label font-normal text-text-muted md:hidden">{artists}</span>}
          </span>
        </span>
      </Cell>
      <Cell className="max-md:hidden">{artists}</Cell>
      <Cell className="max-md:hidden">{categoryWords(row)}</Cell>
      <Cell align="right" className="max-sm:hidden">
        {length !== null && <Mono>{lengthWords(length)}</Mono>}
      </Cell>
      <Cell align="right">{state.live ? <LiveBadge /> : <Badge tone={state.tone}>{state.word}</Badge>}</Cell>
    </Row>
  );
}
