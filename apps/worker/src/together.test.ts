import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTogether, type Program } from "./together.ts";

/** A small program of its own: Bun running one line. */
const program = (name: string, code: string): Program => ({ name, command: [process.execPath, "-e", code] });

/**
 * A program says that it listens for SIGTERM by leaving a file in the folder READY names, so
 * no test asks a program to stop, or lets another one end, before it can hear.
 */
const READY =
  "require('node:fs').writeFileSync(require('node:path').join(process.env.READY, String(process.pid)), '');";
/** Runs until it is asked to stop, then ends well. */
const LOOP = `process.once('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000); ${READY}`;
/** Hears nothing: only being ended ends it. */
const DEAF = `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); ${READY}`;
/** Ends by itself with a code, once so many others listen. */
const endsWhen = (others: number, code: number): string =>
  `const fs = require('node:fs'); const timer = setInterval(() => { if (fs.readdirSync(process.env.READY).length >= ${others}) { clearInterval(timer); process.exit(${code}); } }, 10);`;

/** A folder for the files of one test, and a signal that fires once so many programs listen. */
async function stage(listening: number): Promise<{
  env: Record<string, string | undefined>;
  signal: AbortSignal;
  never: AbortSignal;
  dispose: () => Promise<void>;
}> {
  const folder = await mkdtemp(join(tmpdir(), "tinbox-together-"));
  const stop = new AbortController();
  const timer = setInterval(() => {
    if (readdirSync(folder).length >= listening) {
      clearInterval(timer);
      stop.abort();
    }
  }, 10);
  return {
    env: { ...process.env, READY: folder },
    signal: stop.signal,
    never: new AbortController().signal,
    async dispose() {
      clearInterval(timer);
      await rm(folder, { recursive: true, force: true });
    },
  };
}

describe("several programs kept running as one", () => {
  test("asked to stop, every program is asked and ends in its own way", async () => {
    const said: string[] = [];
    const on = await stage(3);
    try {
      const result = await runTogether([program("watch", LOOP), program("feeds", LOOP), program("streams", LOOP)], {
        signal: on.signal,
        graceMs: 10_000,
        env: on.env,
        say: (line) => said.push(line),
        output: "ignore",
      });
      expect(result.outcome).toBe("stopped");
      expect(result.first).toBeNull();
      expect(result.programs).toEqual([
        { name: "watch", exitCode: 0, signal: null },
        { name: "feeds", exitCode: 0, signal: null },
        { name: "streams", exitCode: 0, signal: null },
      ]);
      expect(said).toEqual([]);
    } finally {
      await on.dispose();
    }
  });

  test("a program that ends by itself takes the others with it, and is named", async () => {
    const said: string[] = [];
    const on = await stage(99);
    try {
      const result = await runTogether(
        [program("watch", LOOP), program("feeds", endsWhen(2, 3)), program("streams", LOOP)],
        { signal: on.never, graceMs: 10_000, env: on.env, say: (line) => said.push(line), output: "ignore" },
      );
      expect(result.outcome).toBe("broke");
      expect(result.first).toEqual({ name: "feeds", exitCode: 3, signal: null });
      expect(result.programs).toEqual([
        { name: "watch", exitCode: 0, signal: null },
        { name: "feeds", exitCode: 3, signal: null },
        { name: "streams", exitCode: 0, signal: null },
      ]);
      expect(said).toEqual(["feeds ended by itself (exit 3); stopping the others."]);
    } finally {
      await on.dispose();
    }
  });

  test("ending well by itself counts the same: a loop that is gone is not a loop", async () => {
    const on = await stage(99);
    try {
      const result = await runTogether([program("watch", LOOP), program("feeds", endsWhen(1, 0))], {
        signal: on.never,
        graceMs: 10_000,
        env: on.env,
        output: "ignore",
      });
      expect(result.outcome).toBe("broke");
      expect(result.first).toEqual({ name: "feeds", exitCode: 0, signal: null });
      expect(result.programs[0]).toEqual({ name: "watch", exitCode: 0, signal: null });
    } finally {
      await on.dispose();
    }
  });

  test("a program that does not stop when asked is ended after the grace", async () => {
    const said: string[] = [];
    const on = await stage(2);
    try {
      const result = await runTogether([program("watch", LOOP), program("streams", DEAF)], {
        signal: on.signal,
        graceMs: 300,
        env: on.env,
        say: (line) => said.push(line),
        output: "ignore",
      });
      expect(result.outcome).toBe("stopped");
      expect(result.programs).toEqual([
        { name: "watch", exitCode: 0, signal: null },
        { name: "streams", exitCode: null, signal: "SIGKILL" },
      ]);
      expect(said).toEqual(["streams did not stop in 300 ms; ending it."]);
    } finally {
      await on.dispose();
    }
  });

  test("a program that cannot even start ends the set", async () => {
    const on = await stage(99);
    try {
      const result = await runTogether(
        [program("watch", LOOP), { name: "feeds", command: [process.execPath, "/nothing/here.ts"] }],
        { signal: on.never, graceMs: 10_000, env: on.env, output: "ignore" },
      );
      expect(result.outcome).toBe("broke");
      expect(result.first?.name).toBe("feeds");
      expect(result.first?.exitCode).not.toBe(0);
    } finally {
      await on.dispose();
    }
  });

  test("asked to stop before anything ran, everything still ends", async () => {
    const on = await stage(99);
    try {
      const result = await runTogether([program("watch", LOOP)], {
        signal: AbortSignal.abort(),
        graceMs: 10_000,
        env: on.env,
        output: "ignore",
      });
      expect(result.outcome).toBe("stopped");
      expect(result.programs).toHaveLength(1);
    } finally {
      await on.dispose();
    }
  });

  test("nothing to run is nothing run", async () => {
    const never = new AbortController();
    expect(await runTogether([], { signal: never.signal, graceMs: 100 })).toEqual({
      outcome: "stopped",
      first: null,
      programs: [],
    });
  });
});
