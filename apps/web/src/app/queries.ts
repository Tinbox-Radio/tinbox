import { QueryCache, QueryClient, infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";
import { readFill, readProof, type ProofAsked } from "../api/ad-reports.ts";
import { readAdsBook, readBreaks, readBreaksFrom } from "../api/ads.ts";
import { readBulletins, readEditions } from "../api/bulletins.ts";
import { isApiError, isSignedOut, type Api } from "../api/client.ts";
import { readFeeds } from "../api/feeds.ts";
import { readInvitation } from "../api/invitations.ts";
import { readLog, readQuality, searchLog, type LogSearchAsked } from "../api/log.ts";
import {
  readAttributes,
  readAudioCheck,
  readCategories,
  readDayParts,
  readItem,
  readWaveform,
  readItems,
  type ItemsAsked,
} from "../api/library.ts";
import { readAlert, readAlertHistory, readMonitoring, readRecipients } from "../api/monitoring.ts";
import { readLive } from "../api/live.ts";
import { readOnAir } from "../api/on-air.ts";
import { readOrg } from "../api/orgs.ts";
import { readInvitations, readMembers } from "../api/people.ts";
import { readTrail, type TrailAsk } from "../api/trail.ts";
import { readAdSources, readSourceDays } from "../api/ad-sources.ts";
import { readPlayoutSettings } from "../api/playout.ts";
import { readPool, readProgramme } from "../api/programme.ts";
import { readScheduleDay } from "../api/schedule.ts";
import { readMe } from "../api/session.ts";
import { readBoxes, readDevices, readDrivers, readStreams } from "../api/system.ts";
import { askAgainIn, screenNow } from "../lib/on-air-words.ts";

const SECOND = 1000;

/** How often a screen that shows how a station stands asks again. */
export const LIVE_EVERY_MS = 10 * SECOND;

/** Asking again helps when no answer came or the API itself broke; a refusal stays a refusal. */
export function worthAnotherTry(failures: number, error: unknown): boolean {
  if (failures >= 2) return false;
  return !isApiError(error) || error.status === 0 || error.status >= 500;
}

/**
 * Marks the question "who is signed in?". "Nobody" is one of its answers and whoever asks deals
 * with it; it is never the news that a session has ended.
 */
const ASKS_WHO = "asksWhoIsSignedIn";

export interface Queries {
  client: QueryClient;
  /** Tell whom to call when any answer says the session has ended. Returns how to stop that. */
  onSignedOut(listener: () => void): () => void;
}

/** The app's one store of what it has read from the API. */
export function createQueries(): Queries {
  const listeners = new Set<() => void>();
  const client = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (!isSignedOut(error) || query.meta?.[ASKS_WHO] === true) return;
        for (const listener of listeners) listener();
      },
    }),
    defaultOptions: {
      queries: { staleTime: 5 * SECOND, retry: worthAnotherTry },
      mutations: { retry: false },
    },
  });
  return {
    client,
    onSignedOut(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const meQuery = (api: Api) =>
  queryOptions({
    queryKey: ["me"] as const,
    queryFn: ({ signal }) => readMe(api, { signal }),
    staleTime: 60 * SECOND,
    meta: { [ASKS_WHO]: true },
  });

/** The screen that asks to sign in. */
export const SIGN_IN_PATH = "/sign-in";

/**
 * A session ended while a screen was open: where the way back leads once signed in again, or
 * null when nothing is to be done. That is so on a screen anyone may see, and when the browser is
 * on its way to the sign-in screen already: the answers that arrive late for the screen being
 * left must not send it there a second time.
 */
export function wayBackAfterSignIn(
  onScreenForMembers: boolean,
  goingTo: { pathname: string; href: string },
): string | null {
  if (!onScreenForMembers || goingTo.pathname === SIGN_IN_PATH) return null;
  return goingTo.href;
}

export const orgQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: ["org", orgId] as const,
    queryFn: ({ signal }) => readOrg(api, orgId, { signal }),
    staleTime: 30 * SECOND,
  });

/**
 * The organisation's people and the invitations that are out, for its owners: asked when their
 * page opens and after a change. Their keys start with the organisation's own, as everything
 * read about it does, so a change to who may do what makes all of it stale at once.
 */
export const membersQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: ["org", orgId, "members"] as const,
    queryFn: ({ signal }) => readMembers(api, orgId, { signal }),
  });

export const invitationsQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: ["org", orgId, "invitations"] as const,
    queryFn: ({ signal }) => readInvitations(api, orgId, { signal }),
  });

/** Everything read about one station starts with this key: what a change there makes stale. */
export const stationKey = (orgId: string, stationId: string) => ["org", orgId, "station", stationId] as const;

/**
 * A page of the audit trail: a station's, or without a station the whole organisation's. Every
 * change makes it stale with what it changed (its key lies under the station's or the
 * organisation's); while another page or another kind is read, the answer before stays on the
 * screen.
 */
export const trailQuery = (api: Api, orgId: string, stationId: string | null, asked: TrailAsk) =>
  queryOptions({
    queryKey:
      stationId === null
        ? (["org", orgId, "trail", asked] as const)
        : ([...stationKey(orgId, stationId), "trail", asked] as const),
    queryFn: ({ signal }) => readTrail(api, orgId, stationId, asked, { signal }),
    placeholderData: keepPreviousData,
  });

export const monitoringQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "monitoring"] as const,
    queryFn: ({ signal }) => readMonitoring(api, orgId, stationId, { signal }),
    refetchInterval: LIVE_EVERY_MS,
  });

/** The station's ad sources: other planners whose file of the day fills some of its break types. */
export const adSourcesQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "ad-sources"] as const,
    queryFn: ({ signal }) => readAdSources(api, orgId, stationId, { signal }),
  });

/** The days from `from` on whose file came in from a source; asked again every minute, as a planner's file may come any time. */
export const sourceDaysQuery = (
  api: Api,
  orgId: string,
  stationId: string,
  sourceId: string,
  from: string,
  days: number,
) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "ad-sources", sourceId, "days", from, days] as const,
    queryFn: ({ signal }) => readSourceDays(api, orgId, stationId, sourceId, from, days, { signal }),
    refetchInterval: 60 * SECOND,
  });

/** How the station's boxes play: its loudness, its ceiling and where its emergency list comes from. */
export const playoutSettingsQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "playout", "settings"] as const,
    queryFn: ({ signal }) => readPlayoutSettings(api, orgId, stationId, { signal }),
  });

/** Who hears of the station's alerts, and who could: asked when its page opens and after a change. */
export const recipientsQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "recipients"] as const,
    queryFn: ({ signal }) => readRecipients(api, orgId, stationId, { signal }),
  });

/** The alerts that are over, a page at a time, the newest first. */
export const alertHistoryQuery = (api: Api, orgId: string, stationId: string) =>
  infiniteQueryOptions({
    queryKey: [...stationKey(orgId, stationId), "alerts", "over"] as const,
    queryFn: ({ pageParam, signal }) => readAlertHistory(api, orgId, stationId, pageParam, { signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.more ? last.alerts.at(-1)?.id : undefined),
  });

/** One alert with who was told. It is asked again while it is open: it may end at any moment. */
export const alertQuery = (api: Api, orgId: string, stationId: string, alertId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "alerts", "one", alertId] as const,
    queryFn: ({ signal }) => readAlert(api, orgId, stationId, alertId, { signal }),
    refetchInterval: (query) => (query.state.data?.state === "resolved" ? false : LIVE_EVERY_MS),
  });

export const invitationQuery = (api: Api, token: string) =>
  queryOptions({
    queryKey: ["invitation", token] as const,
    queryFn: ({ signal }) => readInvitation(api, token, { signal }),
    staleTime: 60 * SECOND,
  });

/** The station's boxes, streams and studio devices: asked again as often as its light. */
export const boxesQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "boxes"] as const,
    queryFn: ({ signal }) => readBoxes(api, orgId, stationId, { signal }),
    refetchInterval: LIVE_EVERY_MS,
  });

/** Whose sound listening live would be: asked when somebody presses play, never on its own. */
export const liveQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "live"] as const,
    queryFn: ({ signal }) => readLive(api, orgId, stationId, { signal }),
    staleTime: 0,
  });

export const streamsQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "streams"] as const,
    queryFn: ({ signal }) => readStreams(api, orgId, stationId, { signal }),
    refetchInterval: LIVE_EVERY_MS,
  });

export const devicesQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "devices"] as const,
    queryFn: ({ signal }) => readDevices(api, orgId, stationId, { signal }),
    refetchInterval: LIVE_EVERY_MS,
  });

/** The models of studio device Tinbox can read. They change with a release of Tinbox only, so they never go stale by time. */
export const driversQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "drivers"] as const,
    queryFn: ({ signal }) => readDrivers(api, orgId, stationId, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });

/**
 * What the station plays now. Asked every few seconds, and faster around a hand-over: what goes
 * on air next is only known once the box has said so. An answer is never served from before: a
 * countdown is counted from the moment the API gave it.
 */
export const onAirQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "on-air"] as const,
    queryFn: ({ signal }) => readOnAir(api, orgId, stationId, { signal }),
    staleTime: 0,
    refetchInterval: ({ state }) =>
      askAgainIn(state.data, state.data === undefined ? 0 : screenNow(Date.now(), state.data, state.dataUpdatedAt)),
  });

/** Everything read of a station's schedule starts with this key. */
export const scheduleKey = (orgId: string, stationId: string) => [...stationKey(orgId, stationId), "schedule"] as const;

/**
 * The planned hours of one of the station's days. A plan changes when somebody changes it, not
 * by itself, so it is not asked again on a timer.
 */
export const scheduleDayQuery = (api: Api, orgId: string, stationId: string, day: string) =>
  queryOptions({
    queryKey: [...scheduleKey(orgId, stationId), day] as const,
    queryFn: ({ signal }) => readScheduleDay(api, orgId, stationId, day, { signal }),
  });

/** How often the Log screen asks again for a day that is still filling. */
export const LOG_EVERY_MS = 30 * SECOND;

/**
 * What went on air on one of the station's days. A day that is over is read once: nothing is
 * added to it but what a box that was cut off still brings, and the next look at it asks
 * again. Today fills by itself, so it is asked again every half minute (`filling`).
 */
export const logDayQuery = (api: Api, orgId: string, stationId: string, day: string, filling: boolean) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "log", day] as const,
    queryFn: ({ signal }) => readLog(api, orgId, stationId, day, { signal }),
    refetchInterval: filling ? LOG_EVERY_MS : false,
  });

/** How often the on-air quality report is asked again while its days are still filling. */
export const QUALITY_EVERY_MS = 60 * SECOND;

/**
 * How the station sounded over a number of days from this one. Days that are over are read
 * once; a period that today lies in fills by itself, so it is asked again every minute
 * (`filling`).
 */
export const qualityQuery = (
  api: Api,
  orgId: string,
  stationId: string,
  from: string,
  days: number,
  filling: boolean,
) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "log", "quality", from, days] as const,
    queryFn: ({ signal }) => readQuality(api, orgId, stationId, from, days, { signal }),
    refetchInterval: filling ? QUALITY_EVERY_MS : false,
  });

/**
 * Every time something aired at the station, a page at a time. While another page or other
 * words are read, the answer before stays on the screen.
 */
export const logSearchQuery = (api: Api, orgId: string, stationId: string, asked: LogSearchAsked) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "log", "search", asked] as const,
    queryFn: ({ signal }) => searchLog(api, orgId, stationId, asked, { signal }),
    placeholderData: keepPreviousData,
  });

/**
 * The ad breaks of one of the station's days with the spots that stand in them. The planner
 * moves them when a campaign, a clock or a spot changes, not by itself, so it is not asked
 * again on a timer.
 */
export const breaksDayQuery = (api: Api, orgId: string, stationId: string, day: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "ads", "breaks", day] as const,
    queryFn: ({ signal }) => readBreaks(api, orgId, stationId, day, { signal }),
  });

/** The ad breaks of the station's week that starts on this day: where every campaign's plays stand in it. */
export const breaksWeekQuery = (api: Api, orgId: string, stationId: string, from: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "ads", "breaks", from, "week"] as const,
    queryFn: ({ signal }) => readBreaksFrom(api, orgId, stationId, from, 7, { signal }),
  });

/**
 * What the organisation has booked and for whom: campaigns, clients, sectors and spots. It is
 * every station's, like the library, and changes when somebody changes it.
 */
export const adsBookQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: ["org", orgId, "ads", "book"] as const,
    queryFn: ({ signal }) => readAdsBook(api, orgId, { signal }),
  });

/**
 * How full the station's breaks are in the week that starts on this day. Like the breaks
 * themselves it moves when a spot is planned, not by itself.
 */
export const fillWeekQuery = (api: Api, orgId: string, stationId: string, from: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "ads", "fill", from] as const,
    queryFn: ({ signal }) => readFill(api, orgId, stationId, from, 7, { signal }),
  });

/** How often the proof of play is asked again. */
export const PROOF_EVERY_MS = 60 * SECOND;

/**
 * Proof of play for a period. While the period has not ended (`moves`) it changes without
 * anybody changing anything, as the station's box says what it played, so it is asked again
 * every minute then.
 */
export const proofQuery = (api: Api, orgId: string, stationId: string, asked: ProofAsked, moves: boolean) =>
  queryOptions({
    queryKey: [
      ...stationKey(orgId, stationId),
      "ads",
      "proof",
      asked.from,
      asked.to,
      asked.advertiserId ?? null,
    ] as const,
    queryFn: ({ signal }) => readProof(api, orgId, stationId, asked, { signal }),
    refetchInterval: moves ? PROOF_EVERY_MS : false,
  });

/**
 * What the station sounds like: its clocks, its week and its rules. It changes when somebody
 * changes it, so it is not asked again on a timer.
 */
export const programmeQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "programme"] as const,
    queryFn: ({ signal }) => readProgramme(api, orgId, stationId, { signal }),
  });

/**
 * What a slot for these categories would pick from, for a clock that is being made: the
 * programme knows only the pools of the slots that exist. `key` is the set's `poolKey`.
 */
export const poolQuery = (api: Api, orgId: string, stationId: string, key: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "pool", key] as const,
    queryFn: ({ signal }) => readPool(api, orgId, stationId, key.split(" "), { signal }),
    staleTime: 30 * SECOND,
  });

/** Everything read of a station's bulletins starts with this key: what a bulletin that came in makes stale. */
export const bulletinsKey = (orgId: string, stationId: string) =>
  [...stationKey(orgId, stationId), "bulletins"] as const;

/** How often the Bulletins screen asks again. */
export const BULLETINS_EVERY_MS = 30 * SECOND;

/**
 * How the station's feeds stand. It changes without anybody changing anything: a deadline
 * passes, a source is read, a bulletin comes in. So it is asked again every half minute.
 */
export const bulletinsQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...bulletinsKey(orgId, stationId), "now"] as const,
    queryFn: ({ signal }) => readBulletins(api, orgId, stationId, { signal }),
    refetchInterval: BULLETINS_EVERY_MS,
  });

/** What came in for one feed, the newest first: asked again as often, since a source brings bulletins by itself. */
export const editionsQuery = (api: Api, orgId: string, stationId: string, feedId: string) =>
  queryOptions({
    queryKey: [...bulletinsKey(orgId, stationId), "editions", feedId] as const,
    queryFn: ({ signal }) => readEditions(api, orgId, stationId, feedId, { signal }),
    refetchInterval: BULLETINS_EVERY_MS,
  });

/**
 * The station's feeds as things to set up, also the ones put away, with where each source is
 * read from. That is programming: only who may change the feeds asks. A change to the station's
 * programme asks it again, as everything under the station's key.
 */
export const feedsQuery = (api: Api, orgId: string, stationId: string) =>
  queryOptions({
    queryKey: [...stationKey(orgId, stationId), "feeds"] as const,
    queryFn: ({ signal }) => readFeeds(api, orgId, stationId, { signal }),
  });

/** Everything read of an organisation's library starts with this key. */
export const libraryKey = (orgId: string) => ["org", orgId, "library"] as const;

/**
 * A page of the library's items. While the next question is on its way (another word typed,
 * another page) the last answer stays on the screen, so the list does not blink empty.
 */
export const itemsQuery = (api: Api, orgId: string, asked: ItemsAsked) =>
  queryOptions({
    queryKey: [...libraryKey(orgId), "items", asked] as const,
    queryFn: ({ signal }) => readItems(api, orgId, asked, { signal }),
    placeholderData: keepPreviousData,
  });

export const itemQuery = (api: Api, orgId: string, itemId: string) =>
  queryOptions({
    queryKey: [...libraryKey(orgId), "item", itemId] as const,
    queryFn: ({ signal }) => readItem(api, orgId, itemId, { signal }),
  });

/** A file's waveform: it changes only when the file is measured again, so it is asked for once. */
export const waveformQuery = (api: Api, orgId: string, fileId: string) =>
  queryOptions({
    queryKey: [...libraryKey(orgId), "waveform", fileId] as const,
    queryFn: ({ signal }) => readWaveform(api, orgId, fileId, { signal }),
    staleTime: 60 * 60_000,
  });

export const categoriesQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: [...libraryKey(orgId), "categories"] as const,
    queryFn: ({ signal }) => readCategories(api, orgId, { signal }),
    staleTime: 30 * SECOND,
  });

/** The day parts an item can keep to: asked by a form that changes an item. */
export const dayPartsQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: [...libraryKey(orgId), "day-parts"] as const,
    queryFn: ({ signal }) => readDayParts(api, orgId, { signal }),
    staleTime: 30 * SECOND,
  });

/** The organisation's own attributes with their values: asked by a form that changes an item. */
export const attributesQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: [...libraryKey(orgId), "attributes"] as const,
    queryFn: ({ signal }) => readAttributes(api, orgId, { signal }),
    staleTime: 30 * SECOND,
  });

/** How the library's audio stands as a whole: counted over every item, so not asked on every keystroke. */
export const audioCheckQuery = (api: Api, orgId: string) =>
  queryOptions({
    queryKey: [...libraryKey(orgId), "audio-check"] as const,
    queryFn: ({ signal }) => readAudioCheck(api, orgId, { signal }),
    staleTime: 30 * SECOND,
  });
