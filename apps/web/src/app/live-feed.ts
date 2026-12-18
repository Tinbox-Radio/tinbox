import { askAnswer, FEED, feedMoves, heardOffset } from "../lib/live-words.ts";

declare global {
  /** Safari on an iPhone has this in place of `MediaSource` (iOS 17.1 on). */
  var ManagedMediaSource: typeof MediaSource | undefined;
}

/** The browser's way to be handed sound part by part, if it has one that takes MP3. */
function mediaSource(): typeof MediaSource | null {
  const Source = globalThis.ManagedMediaSource ?? globalThis.MediaSource;
  if (Source === undefined) return null;
  return Source.isTypeSupported("audio/mpeg") ? Source : null;
}

/** Whether this browser can be fed the box's sound part by part. */
export const canFeed = (): boolean => mediaSource() !== null;

export interface Feed {
  element: HTMLAudioElement;
  /** The address of the parts after a part (`livePartsAddress`), null for the newest. */
  addressAfter: (after: string | null) => string;
  /** The sound did not come, or stopped coming: the feed has stopped itself. */
  onTrouble: () => void;
}

/** A feed that runs: what stops it, and which moment the element plays. */
export interface Fed {
  stop: () => void;
  /**
   * The moment, on the API's clock, that the box played what the element plays now: a few
   * seconds before now, as the sound takes that long to come. Null before the sound came, or
   * while the element is still.
   */
  heardAt: () => number | null;
}

/**
 * Feeds the box's sound to `element`: asks for the parts that came since the last ask every
 * `FEED.askEveryMs`, each a short request given up after `FEED.askMostMs` (an ask that fails
 * or is given up counts as one without a part, so one bad moment of the line stops nothing), and hands them to the element through the browser's
 * `MediaSource`. Keeps what plays live (`feedMoves`), and from each answer's `x-live-at` which
 * moment it plays (`heardOffset`): the box says when the start of each answer played
 * (`x-live-from`); an older box's sound is taken to have played as it came in (`x-live-at`). Once stopped nothing of it runs any more. Call `play()` on
 * the element after it.
 */
export function feedLive({ element, addressAfter, onTrouble }: Feed): Fed {
  const Source = mediaSource();
  if (Source === null) {
    queueMicrotask(onTrouble);
    return { stop: () => {}, heardAt: () => null };
  }
  const media = new Source();
  const address = URL.createObjectURL(media);
  const asking = new AbortController();
  let stopped = false;
  /** The moment the element's time 0 stands for, on the API's clock. */
  let offset: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    asking.abort();
    URL.revokeObjectURL(address);
  };
  const fail = (): void => {
    if (stopped) return;
    stop();
    onTrouble();
  };

  const opened = (): void => {
    if (stopped) return;
    const buffer = media.addSourceBuffer("audio/mpeg");
    // MP3 has no times of its own: each part follows the one before.
    buffer.mode = "sequence";
    const done = (change: () => void): Promise<void> =>
      new Promise((resolve, reject) => {
        const ended = () => {
          buffer.removeEventListener("error", failed);
          resolve();
        };
        const failed = () => {
          buffer.removeEventListener("updateend", ended);
          reject(new Error("the sound could not be taken"));
        };
        buffer.addEventListener("updateend", ended, { once: true });
        buffer.addEventListener("error", failed, { once: true });
        change();
      });

    let after: string | null = null;
    let came = false;
    let quiet = 0;
    /** One ask, given up after `FEED.askMostMs`: its answer, or null when none came in time. */
    const ask = async (): Promise<{ reply: Response; sound: Uint8Array<ArrayBuffer> } | null> => {
      const one = new AbortController();
      const giveUp = setTimeout(() => one.abort(), FEED.askMostMs);
      const stopping = () => one.abort();
      asking.signal.addEventListener("abort", stopping, { once: true });
      try {
        const reply = await fetch(addressAfter(after), { signal: one.signal, cache: "no-store" });
        const sound = new Uint8Array(await reply.arrayBuffer());
        return { reply, sound };
      } catch {
        return null;
      } finally {
        clearTimeout(giveUp);
        asking.signal.removeEventListener("abort", stopping);
      }
    };
    const once = async (): Promise<void> => {
      const answer = await ask();
      if (stopped) return;
      const meant = askAnswer(answer?.reply.status ?? null);
      if (meant === "refused") throw new Error(`the box's sound answered ${answer?.reply.status ?? "nothing"}`);
      if (answer === null || meant === "missed") {
        // A line that hiccups, or a cloud slow for a moment: what is in hand plays on.
        quiet += 1;
        return;
      }
      const { reply, sound } = answer;
      const last = reply.headers.get("x-live-last") ?? "";
      if (last !== "") after = last;
      const playedFrom = Date.parse(reply.headers.get("x-live-from") ?? "");
      const playedUntil = Date.parse(reply.headers.get("x-live-at") ?? "");
      if (sound.length === 0) {
        quiet += 1;
        return;
      }
      quiet = 0;
      came = true;
      // Where this sound starts on the element's time: each part follows the one before.
      const before = buffer.buffered;
      const from = before.length === 0 ? 0 : before.end(before.length - 1);
      await done(() => buffer.appendBuffer(sound));
      const held = buffer.buffered;
      if (held.length === 0 || stopped) return;
      const end = held.end(held.length - 1);
      if (Number.isFinite(playedFrom)) offset = heardOffset(offset, playedFrom, from, true);
      else if (Number.isFinite(playedUntil)) offset = heardOffset(offset, playedUntil, end, false);
      const moves = feedMoves(element.currentTime, held.start(0), end, element.playbackRate);
      if (moves.jumpTo !== null) element.currentTime = moves.jumpTo;
      if (moves.rate !== element.playbackRate) element.playbackRate = moves.rate;
      const until = moves.removeUntil;
      if (until !== null) await done(() => buffer.remove(0, until));
    };
    const step = async (): Promise<void> => {
      try {
        await once();
      } catch {
        fail();
        return;
      }
      if (stopped) return;
      if (quiet >= (came ? FEED.quietAsks : FEED.firstWithinAsks)) {
        fail();
        return;
      }
      timer = setTimeout(() => void step(), FEED.askEveryMs);
    };
    void step();
  };

  media.addEventListener("sourceopen", opened, { once: true });
  // Safari plays a managed source only where it need not offer it to AirPlay.
  element.disableRemotePlayback = true;
  element.src = address;
  return {
    stop,
    heardAt: () => (stopped || offset === null || element.paused ? null : offset + element.currentTime * 1000),
  };
}
