/**
 * Several programs kept running as one: the loops that are not requests (the watch, the feed
 * reader, the stream listener) in one container, each still a program of its own with its own
 * connections and its own way of stopping.
 *
 * - Asked to stop (the signal), every program is asked to stop (SIGTERM), gets `graceMs` to end
 *   what it has in hand, and is ended (SIGKILL) if it has not.
 * - A program that ends by itself, however it ends, takes the others with it the same way:
 *   whoever started them (a container platform) sees one thing that stopped and starts it
 *   again, and never a set of loops with one missing that still looks alive.
 */
export interface Program {
  /** For the log: which loop this is. */
  name: string;
  command: readonly string[];
}

export interface Ended {
  name: string;
  /** Null when a signal ended it. */
  exitCode: number | null;
  signal: string | null;
}

export interface TogetherResult {
  /** `stopped`: asked to. `broke`: one ended by itself (`first`), and the rest were stopped. */
  outcome: "stopped" | "broke";
  first: Ended | null;
  programs: Ended[];
}

export interface TogetherOptions {
  signal: AbortSignal;
  /** How long a program gets to end after it was asked to. */
  graceMs: number;
  env?: Record<string, string | undefined>;
  say?: (line: string) => void;
  /** Where the programs' own lines go; the container's log unless a test says otherwise. */
  output?: "inherit" | "ignore";
}

export async function runTogether(programs: readonly Program[], options: TogetherOptions): Promise<TogetherResult> {
  const say = options.say ?? (() => undefined);
  if (programs.length === 0) return { outcome: "stopped", first: null, programs: [] };
  const output = options.output ?? "inherit";
  const running = programs.map((program) => ({
    name: program.name,
    child: Bun.spawn({
      cmd: [...program.command],
      stdin: "ignore",
      stdout: output,
      stderr: output,
      ...(options.env === undefined ? {} : { env: options.env }),
    }),
  }));
  const endedOf = ({ name, child }: (typeof running)[number]): Ended => ({
    name,
    exitCode: child.signalCode === null ? child.exitCode : null,
    signal: child.signalCode === null ? null : String(child.signalCode),
  });

  // Whichever comes first: being asked to stop, or one of the programs ending.
  let onAbort: (() => void) | null = null;
  const asked = new Promise<null>((resolve) => {
    onAbort = () => resolve(null);
    if (options.signal.aborted) resolve(null);
    else options.signal.addEventListener("abort", onAbort, { once: true });
  });
  const firstToEnd = Promise.race(running.map((one) => one.child.exited.then(() => one)));
  const first = await Promise.race([asked, firstToEnd]);
  if (onAbort !== null) options.signal.removeEventListener("abort", onAbort);
  if (first !== null) {
    const ended = endedOf(first);
    say(`${ended.name} ended by itself (${ended.signal ?? `exit ${ended.exitCode}`}); stopping the others.`);
  }

  for (const { child } of running) if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tooLong = new Promise<"too-long">((resolve) => {
    timer = setTimeout(() => resolve("too-long"), options.graceMs);
  });
  const all = Promise.all(running.map((one) => one.child.exited));
  const settled = await Promise.race([all, tooLong]);
  if (timer !== null) clearTimeout(timer);
  if (settled === "too-long") {
    for (const { name, child } of running) {
      if (child.exitCode === null && child.signalCode === null) {
        say(`${name} did not stop in ${options.graceMs} ms; ending it.`);
        child.kill("SIGKILL");
      }
    }
    await all;
  }
  return {
    outcome: first === null ? "stopped" : "broke",
    first: first === null ? null : endedOf(first),
    programs: running.map(endedOf),
  };
}
