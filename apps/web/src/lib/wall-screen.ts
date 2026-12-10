/**
 * A wall screen must not go dark: while it is open, the browser is asked to keep the screen
 * awake. Everything a browser is asked for is passed in, so that this runs without one.
 */

/** A screen kept awake, until it is let go. */
export interface AwakeLock {
  release(): Promise<void>;
}

/** What a browser offers to keep its screen awake (`navigator.wakeLock`). */
export interface AwakeLocks {
  request(type: "screen"): Promise<AwakeLock>;
}

/** The page as far as staying awake goes: whether it shows, and the news that this changed. */
export interface ShownPage {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

const nothing = (): void => undefined;

/**
 * Keeps the screen awake while its page shows, and answers how to stop. A browser lets a lock
 * go by itself when the page is hidden (another tab, a locked computer), so it is asked for
 * again each time the page shows. A browser that has no such thing, or refuses (a battery that
 * is saved, a page that is not allowed), leaves the screen to sleep as it would: a wall still
 * works, on a screen set never to sleep.
 */
export function keepAwake(page: ShownPage, locks: AwakeLocks | undefined): () => void {
  if (locks === undefined) return nothing;
  let held: AwakeLock | null = null;
  let asking = false;
  let stopped = false;
  const letGo = (lock: AwakeLock): void => {
    // A lock the browser let go already has nothing left to release.
    lock.release().catch(nothing);
  };
  const ask = (): void => {
    if (stopped || asking || page.visibilityState !== "visible") return;
    asking = true;
    locks.request("screen").then(
      (lock) => {
        asking = false;
        if (stopped) return letGo(lock);
        // The one before it is let go by now, or would be one too many.
        if (held !== null) letGo(held);
        held = lock;
        return undefined;
      },
      () => {
        asking = false;
      },
    );
  };
  page.addEventListener("visibilitychange", ask);
  ask();
  return () => {
    stopped = true;
    page.removeEventListener("visibilitychange", ask);
    if (held !== null) letGo(held);
    held = null;
  };
}
