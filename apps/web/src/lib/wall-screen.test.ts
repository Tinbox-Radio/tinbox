import { describe, expect, test } from "bun:test";
import { keepAwake, type AwakeLock, type AwakeLocks, type ShownPage } from "./wall-screen.ts";

/** A page that shows or is hidden, and tells who listens. */
function pretendPage(shown = true) {
  const listeners = new Set<() => void>();
  const page = {
    visibilityState: shown ? "visible" : "hidden",
    addEventListener: (_type: "visibilitychange", listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: "visibilitychange", listener: () => void) => void listeners.delete(listener),
  };
  const becomes = (state: "visible" | "hidden"): void => {
    page.visibilityState = state;
    for (const listener of listeners) listener();
  };
  return { page: page satisfies ShownPage, becomes, listeners };
}

/** A browser that hands out locks and remembers which were let go. */
function pretendLocks(refuses = false) {
  const asked: Array<{ released: boolean }> = [];
  const locks: AwakeLocks = {
    request: () => {
      if (refuses) return Promise.reject(new Error("not allowed"));
      const record = { released: false };
      asked.push(record);
      const lock: AwakeLock = {
        release: () => {
          record.released = true;
          return Promise.resolve();
        },
      };
      return Promise.resolve(lock);
    },
  };
  return { locks, asked };
}

/** Lets the promises of the moment run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("keepAwake", () => {
  test("asks for the screen to stay awake while the page shows, and lets go when told to stop", async () => {
    const { page, listeners } = pretendPage();
    const { locks, asked } = pretendLocks();
    const stop = keepAwake(page, locks);
    await settle();
    expect(asked).toEqual([{ released: false }]);
    stop();
    expect(asked).toEqual([{ released: true }]);
    // Nothing is left listening.
    expect(listeners.size).toBe(0);
  });

  test("a page that is hidden is not asked for; it is asked for when it shows", async () => {
    const { page, becomes } = pretendPage(false);
    const { locks, asked } = pretendLocks();
    const stop = keepAwake(page, locks);
    await settle();
    expect(asked).toEqual([]);
    becomes("visible");
    await settle();
    expect(asked).toHaveLength(1);
    stop();
  });

  test("asks again each time the page shows again, and holds one lock at most", async () => {
    const { page, becomes } = pretendPage();
    const { locks, asked } = pretendLocks();
    const stop = keepAwake(page, locks);
    await settle();
    becomes("hidden");
    becomes("visible");
    await settle();
    // The lock of before the page was hidden is let go; the new one is held.
    expect(asked).toEqual([{ released: true }, { released: false }]);
    stop();
    expect(asked).toEqual([{ released: true }, { released: true }]);
  });

  test("a lock that arrives after the wall was left is let go at once", async () => {
    const { page } = pretendPage();
    const { locks, asked } = pretendLocks();
    const stop = keepAwake(page, locks);
    stop();
    await settle();
    expect(asked).toEqual([{ released: true }]);
  });

  test("does not ask twice while an answer is on its way", async () => {
    const { page, becomes } = pretendPage();
    const { locks, asked } = pretendLocks();
    const stop = keepAwake(page, locks);
    becomes("visible");
    becomes("visible");
    await settle();
    expect(asked).toHaveLength(1);
    stop();
  });

  test("a browser that refuses, or has no such thing, breaks nothing", async () => {
    const refusing = pretendPage();
    const stop = keepAwake(refusing.page, pretendLocks(true).locks);
    await settle();
    // It may be allowed the next time the page shows.
    refusing.becomes("visible");
    await settle();
    stop();

    const without = pretendPage();
    keepAwake(without.page, undefined)();
    expect(without.listeners.size).toBe(0);
  });
});
