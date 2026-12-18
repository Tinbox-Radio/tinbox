import type { Live } from "../api/live.ts";
import type { OnAirNow } from "../api/on-air.ts";
import type { Stream } from "../api/system.ts";
import { artistWords, kindWords, titleWords } from "./on-air-words.ts";
import { say, type Lang } from "./language.ts";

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
export const sourceWords = (source: LiveSource, lang: Lang = "en"): string =>
  source.kind === "box"
    ? say(lang, { en: "From the box on air", nl: "Van de box op antenne" })
    : say(lang, { en: `From the public stream ${source.name}`, nl: `Van de publieke stream ${source.name}` });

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
 * What the player says. While it plays it names the clip on air (as the listener hears it,
 * `followHeard`), with the artist; what comes from a public stream says so, since it is the
 * station's sound as listeners get it and not the box's.
 */
export function playerWords(
  listening: Listening,
  stationName: string,
  current: OnAirNow | null,
  /** While the box is still getting the audio it plays: how far it is ("312 of 840 files"). */
  getting: string | null = null,
  lang: Lang = "en",
): PlayerWords {
  if (listening.stage === "idle") {
    return {
      title: say(lang, { en: "Listen live", nl: "Live luisteren" }),
      detail: null,
      toggle: say(lang, { en: `Listen to ${stationName} live`, nl: `Live naar ${stationName} luisteren` }),
      live: false,
      state: "idle",
    };
  }
  if (listening.stage === "asking") {
    return {
      title: say(lang, { en: "Tuning in…", nl: "Afstemmen…" }),
      detail: null,
      toggle: say(lang, { en: "Stop listening", nl: "Stoppen met luisteren" }),
      live: false,
      state: "starting",
    };
  }
  if (listening.stage === "starting") {
    return {
      title: say(lang, { en: "Tuning in…", nl: "Afstemmen…" }),
      detail: sourceWords(listening.source, lang),
      toggle: say(lang, { en: "Stop listening", nl: "Stoppen met luisteren" }),
      live: false,
      state: "starting",
    };
  }
  if (listening.stage === "playing") {
    const fromBox = listening.source.kind === "box";
    if (fromBox && current === null && getting !== null) {
      // Silent, and why: a box plays a day once all its audio is there.
      return {
        title: say(lang, { en: "Getting its audio", nl: "Haalt zijn audio op" }),
        detail: getting,
        toggle: say(lang, { en: "Stop listening", nl: "Stoppen met luisteren" }),
        live: false,
        state: "playing",
      };
    }
    const title = current === null ? say(lang, { en: "Live", nl: "Live" }) : titleWords(current, lang);
    const about = current === null ? null : (artistWords(current.artists) ?? kindWords(current, lang));
    return {
      title,
      detail: fromBox ? about : sourceWords(listening.source, lang),
      toggle: say(lang, { en: "Stop listening", nl: "Stoppen met luisteren" }),
      live: fromBox,
      state: "playing",
    };
  }
  return {
    title:
      listening.why === "none"
        ? say(lang, { en: "Nothing to listen to", nl: "Niets om naar te luisteren" })
        : say(lang, { en: "The sound does not come", nl: "Het geluid komt niet" }),
    detail:
      listening.why === "none"
        ? say(lang, {
            en: "No box on air is heard, and no public stream can play here",
            nl: "Er wordt geen box op antenne gehoord, en hier kan geen publieke stream spelen",
          })
        : say(lang, {
            en: "Neither the box nor a public stream could be played",
            nl: "Noch de box, noch een publieke stream kon gespeeld worden",
          }),
    toggle: say(lang, { en: `Try ${stationName} again`, nl: `${stationName} opnieuw proberen` }),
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
  /**
   * Seconds of sound the player keeps in hand ahead of what it plays: enough for a part that
   * comes late. A part waits up to half a second at the box, its way to the cloud, up to an ask
   * (`askEveryMs`) and its way here: with less in hand the sound stops now and then.
   */
  leadSeconds: 3,
  /** Seconds more than that before it plays a little faster to catch up. */
  catchUpAfterSeconds: 1.5,
  /** How much faster it then plays: not to be heard, a second gained in twenty. */
  catchUpRate: 1.05,
  /** Seconds the sound may lag behind what came before the player jumps ahead to it. */
  behindMostSeconds: 7,
  /** An ask not answered in this time is given up and counts as an ask without a part. */
  askMostMs: 4_000,
  /** A moment told for the sound this much later than the one held: the sound jumped, not the line. */
  heardJumpMs: 1_500,
  /** How far a later moment moves the one held: a slow answer is not a late sound. */
  heardDrift: 0.1,
} as const;

/**
 * What an answer to an ask for parts means (`status` null: no answer came, or not in time):
 * sound (or none yet); a miss, which the feed rides out like an ask without a part, as the line
 * or the cloud may be back at the next ask; or a refusal, which ends the feed.
 */
export function askAnswer(status: number | null): "sound" | "missed" | "refused" {
  if (status === 200 || status === 204) return "sound";
  if (status === null || status === 408 || status === 429 || status >= 500) return "missed";
  return "refused";
}

/**
 * Which moment the player's time 0 stands for, from one answer of the box's sound: `playedAt`
 * is when a place of what was handed over played, `atSeconds` where that place lies on the
 * player's time. The box's own word (`said`: when the start played, by its clock) is taken as
 * it is. Without it, the end of the sound played about when it came in: one that came in
 * quickly tells the truth best (a slow line only makes the moment later), so an earlier moment
 * is taken at once and a later one moves the held one only a little, unless it is so much later
 * that the sound itself jumped ahead.
 */
export function heardOffset(held: number | null, playedAt: number, atSeconds: number, said: boolean): number {
  const told = playedAt - atSeconds * 1000;
  if (said || held === null || told < held || told - held > FEED.heardJumpMs) return told;
  return held + (told - held) * FEED.heardDrift;
}

/** What the player does with the sound it holds: give some back, jump ahead, speed, or nothing. */
export interface FeedMoves {
  /** Remove what lies before this second; null to keep it all. */
  removeUntil: number | null;
  /** Play from this second; null to play on. */
  jumpTo: number | null;
  /** How fast to play: 1, or a little faster while it catches up. */
  rate: number;
}

/**
 * Where the sound it holds runs from `start` to `end` seconds, it plays at `at` and at `rate`:
 * what lies further back than `FEED.keepSeconds` is given back. A player that holds more than
 * it needs ahead plays a little faster until it holds `FEED.leadSeconds` again, so that what is
 * heard stays as near live as the asks allow; one that fell more than `FEED.behindMostSeconds`
 * behind (a tab that slept, a slow line) jumps there at once.
 */
export function feedMoves(at: number, start: number, end: number, rate: number): FeedMoves {
  const ahead = end - at;
  const jumpTo = ahead > FEED.behindMostSeconds ? Math.max(start, end - FEED.leadSeconds) : null;
  const playsAt = jumpTo ?? at;
  const removeUntil = playsAt - start > FEED.keepSeconds ? playsAt - FEED.keepSeconds : null;
  let next = rate;
  if (jumpTo !== null || ahead <= FEED.leadSeconds) next = 1;
  else if (ahead > FEED.leadSeconds + FEED.catchUpAfterSeconds) next = FEED.catchUpRate;
  return { removeUntil, jumpTo, rate: next };
}
