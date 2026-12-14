import type { Live } from "../api/live.ts";
import type { OnAir } from "../api/on-air.ts";
import type { Stream } from "../api/system.ts";
import { artistWords, kindWords, titleWords } from "./on-air-words.ts";

/**
 * The live player's choices and words, without the sound. What a station sounds like now comes
 * from its box on air, which sends what it plays while somebody listens; where the box cannot
 * be heard the station's own public stream stands in for it.
 */

/** Where the sound comes from. */
export type LiveSource = { kind: "box" } | { kind: "stream"; name: string; url: string };

/** Where the player stands, as the screen shows it. */
export type Listening =
  | { stage: "idle" }
  /** Asking whose sound there is. */
  | { stage: "asking" }
  /** The browser was given an address and waits for its sound. */
  | { stage: "starting"; source: LiveSource }
  | { stage: "playing"; source: LiveSource }
  /** Nothing could be played: there was nothing (`none`), or nothing that was tried played (`failed`). */
  | { stage: "trouble"; why: "none" | "failed" };

/**
 * What can be listened to, the best first: the box on air while it is heard and the browser can
 * be fed its sound part by part (`canFeed`), then each public
 * stream that a page may play (https: a page on https plays nothing over plain http) and that
 * was not found down, the ones heard well first.
 */
const goodFirst = (stream: Stream): number => (stream.state === "ok" ? 0 : 1);

export function sourcesOf(live: Live | null, streams: readonly Stream[], canFeed: boolean): LiveSource[] {
  const sources: LiveSource[] = [];
  if (canFeed && live?.box?.heard === true) sources.push({ kind: "box" });
  const playable = streams.filter((stream) => stream.url.startsWith("https://") && stream.state !== "down");
  for (const stream of playable.toSorted((a, b) => goodFirst(a) - goodFirst(b))) {
    sources.push({ kind: "stream", name: stream.name, url: stream.url });
  }
  return sources;
}

/** The source after `source` in `sources`; null at the end. */
export function sourceAfter(sources: readonly LiveSource[], source: LiveSource): LiveSource | null {
  const at = sources.findIndex((one) => sameSource(one, source));
  return sources[at + 1] ?? null;
}

export const sameSource = (a: LiveSource, b: LiveSource): boolean =>
  a.kind === "box" ? b.kind === "box" : b.kind === "stream" && a.url === b.url;

/** Where the sound comes from, in words. */
export const sourceWords = (source: LiveSource): string =>
  source.kind === "box" ? "From the box on air" : `From the public stream ${source.name}`;

export interface PlayerWords {
  title: string | null;
  detail: string | null;
  /** What the button does. */
  toggle: string;
  /** What is heard is the box on air itself. */
  live: boolean;
  /** The Grid player's state. */
  state: "idle" | "starting" | "playing" | "trouble";
}

/**
 * What the player says. While it plays it names what the station has on air (the On air
 * answer), with the artist; what comes from a public stream says so, since it is the
 * station's sound as listeners get it and not the box's.
 */
export function playerWords(listening: Listening, stationName: string, onAir: OnAir | null): PlayerWords {
  if (listening.stage === "idle") {
    return {
      title: "Listen live",
      detail: null,
      toggle: `Listen to ${stationName} live`,
      live: false,
      state: "idle",
    };
  }
  if (listening.stage === "asking") {
    return { title: "Tuning in…", detail: null, toggle: "Stop listening", live: false, state: "starting" };
  }
  if (listening.stage === "starting") {
    return {
      title: "Tuning in…",
      detail: sourceWords(listening.source),
      toggle: "Stop listening",
      live: false,
      state: "starting",
    };
  }
  if (listening.stage === "playing") {
    const fromBox = listening.source.kind === "box";
    const current = onAir?.current ?? null;
    const title = current === null ? "Live" : titleWords(current);
    const about = current === null ? null : (artistWords(current.artists) ?? kindWords(current));
    return {
      title,
      detail: fromBox ? about : sourceWords(listening.source),
      toggle: "Stop listening",
      live: fromBox,
      state: "playing",
    };
  }
  return {
    title: listening.why === "none" ? "Nothing to listen to" : "The sound does not come",
    detail:
      listening.why === "none"
        ? "No box on air is heard, and no public stream can play here"
        : "Neither the box nor a public stream could be played",
    toggle: `Try ${stationName} again`,
    live: false,
    state: "trouble",
  };
}

/** How many times in a row the box's sound may stop before the next source is tried. */
export const BOX_AGAIN_MOST = 2;

/** How the player is fed the box's sound (`feedLive` of `src/app/live-feed.ts`). */
export const FEED = {
  /** How often the player asks for the parts that came since its last ask. */
  askEveryMs: 1_000,
  /** Asks without a part, at the start, before the box is taken to send nothing. */
  firstWithinAsks: 15,
  /** Asks without a part, once the sound came, before the box is taken to have gone quiet. */
  quietAsks: 10,
  /** Seconds of sound kept behind what plays; the rest is given back. */
  keepSeconds: 30,
  /** Seconds the sound may lag behind what came before the player jumps ahead to it. */
  behindMostSeconds: 6,
} as const;

/** What the player does with the sound it holds: give some back, jump ahead, both or neither. */
export interface FeedMoves {
  /** Remove what lies before this second; null to keep it all. */
  removeUntil: number | null;
  /** Play from this second; null to play on. */
  jumpTo: number | null;
}

/**
 * Where the sound it holds runs from `start` to `end` seconds and it plays at `at`: what lies
 * further back than `FEED.keepSeconds` is given back, and a player that fell more than
 * `FEED.behindMostSeconds` behind (a tab that slept, a slow line) jumps to a second before the
 * newest, so that what is heard stays live.
 */
export function feedMoves(at: number, start: number, end: number): FeedMoves {
  const jumpTo = end - at > FEED.behindMostSeconds ? Math.max(start, end - 1) : null;
  const playsAt = jumpTo ?? at;
  const removeUntil = playsAt - start > FEED.keepSeconds ? playsAt - FEED.keepSeconds : null;
  return { removeUntil, jumpTo };
}
