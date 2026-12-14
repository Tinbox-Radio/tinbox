import { FEED, feedMoves } from "../lib/live-words.ts";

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

/**
 * Feeds the box's sound to `element`: asks for the parts that came since the last ask every
 * `FEED.askEveryMs`, each a short request, and hands them to the element through the browser's
 * `MediaSource`. Keeps what plays live (`feedMoves`). Gives back what stops it; once stopped
 * nothing of it runs any more. Call `play()` on the element after it.
 */
export function feedLive({ element, addressAfter, onTrouble }: Feed): () => void {
  const Source = mediaSource();
  if (Source === null) {
    queueMicrotask(onTrouble);
    return () => {};
  }
  const media = new Source();
  const address = URL.createObjectURL(media);
  const asking = new AbortController();
  let stopped = false;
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
    const once = async (): Promise<void> => {
      const reply = await fetch(addressAfter(after), { signal: asking.signal, cache: "no-store" });
      if (reply.status !== 200 && reply.status !== 204) throw new Error(`the box's sound answered ${reply.status}`);
      const last = reply.headers.get("x-live-last") ?? "";
      if (last !== "") after = last;
      const sound = new Uint8Array(await reply.arrayBuffer());
      if (stopped) return;
      if (sound.length === 0) {
        quiet += 1;
        return;
      }
      quiet = 0;
      came = true;
      await done(() => buffer.appendBuffer(sound));
      const held = buffer.buffered;
      if (held.length === 0 || stopped) return;
      const moves = feedMoves(element.currentTime, held.start(0), held.end(held.length - 1));
      if (moves.jumpTo !== null) element.currentTime = moves.jumpTo;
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
  return stop;
}
