/**
 * The workflow that makes a stick for a box (`.github/workflows/box-stick.yml`) hands out what
 * is put on a station's machine, and what it leaves at GitHub is kept there at the owner's
 * cost. So it is pinned like the one that deploys, and in the same place: who starts it, what
 * it is made of, that it tries before it hands out, and how long the stick stays.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { job, record, startedBy, steps, text, workflow } from "./workflows.ts";

const STICK = "box-stick.yml";

async function stickJob(): Promise<Record<string, unknown>> {
  const { parsed } = await workflow(STICK);
  return job(parsed, "stick");
}

/** What each step runs or uses, in the order of the file. */
const told = (all: Record<string, unknown>[]): string[] => all.map((step) => text(step["run"]) || text(step["uses"]));

/** Where a job builds the box's two programs. */
const programs = (all: Record<string, unknown>[]): number =>
  all.findIndex((step) => text(step["run"]).startsWith("cargo build --release --locked -p tinbox-agent"));

/** The step that builds the disk and its stick. */
const build = async (): Promise<Record<string, unknown> | undefined> =>
  steps(await stickJob()).find((step) => text(step["run"]).includes("box/image/build.sh"));

describe("the stick for a box", () => {
  test("is made when a person asks, and by nothing else", async () => {
    const { parsed } = await workflow(STICK);
    const on = startedBy(parsed);
    expect(Object.keys(on)).toEqual(["workflow_dispatch"]);
    const inputs = record(record(on["workflow_dispatch"], "workflow_dispatch")["inputs"], "inputs");
    expect(Object.keys(inputs).toSorted()).toEqual(["cloud", "keep_days"]);
    expect(record(inputs["cloud"], "cloud")).toMatchObject({ type: "string", required: false, default: "" });
  });

  test("is made of main alone, one at a time", async () => {
    const { parsed } = await workflow(STICK);
    expect((await stickJob())["if"]).toBe("github.ref == 'refs/heads/main'");
    expect(parsed["concurrency"]).toEqual({ group: "box-stick", "cancel-in-progress": false });
    expect(Object.keys(record(parsed["jobs"], "jobs"))).toEqual(["stick"]);
  });

  test("asks GitHub for nothing but to read the code, and holds no secret", async () => {
    const { text: source, parsed } = await workflow(STICK);
    expect(parsed["permissions"]).toEqual({ contents: "read" });
    expect((await stickJob())["permissions"]).toBeUndefined();
    expect(source).not.toContain("secrets.");
    expect(source).not.toContain("github.token");
  });

  test("never makes a command of what a person typed", async () => {
    // What is typed into the form reaches a script as a variable of its environment only:
    // written into the script's own text it would be run as part of it.
    for (const step of steps(await stickJob())) expect(text(step["run"])).not.toContain("${{");
    const made = await build();
    expect(record(made?.["env"], "the build's env")).toEqual({ CLOUD: "${{ inputs.cloud }}" });
    const run = text(made?.["run"]);
    expect(run).toContain('--cloud "$CLOUD"');
    expect(run).not.toContain("eval");
  });

  test("builds the box with what CI builds and tries it with", async () => {
    const { parsed: ci } = await workflow("ci.yml");
    const tried = steps(job(ci, "box-system"));
    const made = steps(await stickJob());
    // Everything up to the two programs: the same steps, word for word.
    expect(programs(tried)).toBeGreaterThan(0);
    expect(made.slice(0, programs(made) + 1)).toEqual(tried.slice(0, programs(tried) + 1));
    // And the trial itself is the one CI runs.
    expect(told(tried).at(-1)).toBe("box/image/try.sh");
    expect(told(made)).toContain("box/image/try.sh");
  });

  test("hands out nothing that was not tried first", async () => {
    const all = steps(await stickJob());
    const runs = told(all);
    const built = runs.findIndex((run) => run.includes("box/image/build.sh"));
    const tried = runs.indexOf("box/image/try.sh");
    const handed = runs.findIndex((run) => run.startsWith("actions/upload-artifact@"));
    expect(built).toBeGreaterThan(0);
    expect(tried).toBeGreaterThan(built);
    expect(handed).toBeGreaterThan(tried);
    expect(handed).toBe(runs.length - 1);
    // No step goes on after one that failed: a trial that did not hold leaves no stick.
    for (const step of all) {
      expect(step["if"]).toBeUndefined();
      expect(step["continue-on-error"]).toBeUndefined();
    }
    // The disk is a box's, never the one that tries itself.
    expect(runs[built]).not.toContain("--trial");
    expect(runs[built]).toContain("--stick");
  });

  test("leaves the stick at GitHub for days, as the one file it is", async () => {
    const { parsed } = await workflow(STICK);
    const days = record(
      record(record(startedBy(parsed)["workflow_dispatch"], "workflow_dispatch")["inputs"], "inputs")["keep_days"],
      "keep_days",
    );
    expect(days["type"]).toBe("choice");
    expect(days["options"]).toEqual(["1", "2", "3", "7"]);
    expect(days["default"]).toBe("2");
    const last = steps(await stickJob()).at(-1);
    expect(record(last?.["with"], "with")).toEqual({
      path: "${{ steps.stick.outputs.file }}",
      archive: false,
      "if-no-files-found": "error",
      "retention-days": "${{ inputs.keep_days }}",
    });
    // The same action, in the same version, as the pictures of the browser tests go up with.
    const { text: ci } = await workflow("ci.yml");
    const version = /uses: (actions\/upload-artifact@v\d+)/.exec(ci)?.[1];
    expect(version).toBeDefined();
    expect(text(last?.["uses"])).toBe(text(version));
  });
});

/**
 * A `build.sh` that leaves what the real one leaves, as far as the workflow's step looks: the
 * disk under the name that says which system it is, and the stick where it was asked for.
 */
const BUILD = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$@" > "$STAND_IN/words"
mkdir -p box/image/out
for system in $SYSTEMS; do : > "box/image/out/tinbox-box-$system.raw"; done
while [ "$#" -gt 0 ]; do
  if [ "$1" = --stick ]; then printf 'a stick' > "$2"; fi
  shift
done
`;

describe("the step that makes the stick", () => {
  let folder = "";

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "tinbox-stick-"));
    await mkdir(join(folder, "box", "image"), { recursive: true });
    await mkdir(join(folder, "temp"));
    await writeFile(join(folder, "box", "image", "build.sh"), BUILD);
    await chmod(join(folder, "box", "image", "build.sh"), 0o755);
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  /** Runs a step's own script as GitHub does (`bash -e`), in a folder that stands in for the repository. */
  async function run(
    step: Record<string, unknown> | undefined,
    env: Record<string, string>,
  ): Promise<{ code: number; said: string; left: string }> {
    const child = Bun.spawn(["bash", "-e", "-c", text(step?.["run"])], {
      cwd: folder,
      env: {
        PATH: process.env["PATH"] ?? "",
        STAND_IN: folder,
        RUNNER_TEMP: join(folder, "temp"),
        GITHUB_OUTPUT: join(folder, "output"),
        GITHUB_STEP_SUMMARY: join(folder, "summary"),
        ...env,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, out, err] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    const left = await readFile(join(folder, "output"), "utf8").catch(() => "");
    return { code, said: out + err, left };
  }

  test("names the stick after the system it holds, and says its SHA-256", async () => {
    const { code, left } = await run(await build(), { CLOUD: "https://tinbox.example", SYSTEMS: "20261211.abc1234" });
    expect(code).toBe(0);
    const file = join(folder, "temp", "tinbox-stick-20261211.abc1234.img");
    expect(await readFile(file, "utf8")).toBe("a stick");
    expect(left.split("\n")).toEqual([
      `file=${file}`,
      "version=20261211.abc1234",
      `sha256=${new Bun.CryptoHasher("sha256").update("a stick").digest("hex")}`,
      "megabytes=1",
      "",
    ]);
    expect((await readFile(join(folder, "words"), "utf8")).trim().split("\n")).toEqual([
      "--stick",
      join(folder, "temp", "stick.img"),
      "--cloud",
      "https://tinbox.example",
    ]);
  });

  test("gives build.sh no address when none was typed, and one that has signs in it as one word", async () => {
    expect((await run(await build(), { CLOUD: "", SYSTEMS: "20261211.abc1234" })).code).toBe(0);
    expect((await readFile(join(folder, "words"), "utf8")).trim().split("\n")).toEqual([
      "--stick",
      join(folder, "temp", "stick.img"),
    ]);
    // Nothing of it is run or split: build.sh is the one that refuses it.
    const odd = "https://x.example; touch $STAND_IN/ran `touch $STAND_IN/ran` $(touch $STAND_IN/ran)";
    expect((await run(await build(), { CLOUD: odd, SYSTEMS: "20261211.abc1234" })).code).toBe(0);
    expect((await readFile(join(folder, "words"), "utf8")).trim().split("\n").at(-1)).toBe(odd);
    expect(await Bun.file(join(folder, "ran")).exists()).toBe(false);
  });

  test("hands out nothing made of files that are not the commit's own", async () => {
    const { code, said, left } = await run(await build(), { CLOUD: "", SYSTEMS: "20261211.abc1234-changed" });
    expect(code).toBe(1);
    expect(said).toContain("::error::The files here are not the commit's own (20261211.abc1234-changed)");
    expect(left).toBe("");
  });

  test("ends when build.sh left no disk, or more than one", async () => {
    const none = await run(await build(), { CLOUD: "", SYSTEMS: "" });
    expect(none.code).toBe(1);
    expect(none.said).toContain("::error::build.sh left no disk, or more than one");
    const two = await run(await build(), { CLOUD: "", SYSTEMS: "20261211.abc1234 20261210.fff0000" });
    expect(two.code).toBe(1);
    expect(two.left).toBe("");
  });

  test("says what the stick is to the person who fetches it", async () => {
    const say = steps(await stickJob()).find((step) => text(step["run"]).includes("GITHUB_STEP_SUMMARY"));
    expect(Object.keys(record(say?.["env"], "env")).toSorted()).toEqual([
      "CLOUD",
      "FILE",
      "KEEP_DAYS",
      "MEGABYTES",
      "SHA256",
      "VERSION",
    ]);
    const stick = {
      FILE: "/somewhere/tinbox-stick-20261211.abc1234.img",
      VERSION: "20261211.abc1234",
      SHA256: "0f".repeat(32),
    };
    expect((await run(say, { ...stick, MEGABYTES: "513", CLOUD: "https://tinbox.example", KEEP_DAYS: "2" })).code).toBe(
      0,
    );
    const summary = await readFile(join(folder, "summary"), "utf8");
    expect(summary).toContain("## A stick for a box: system 20261211.abc1234");
    expect(summary).toContain("`tinbox-stick-20261211.abc1234.img` (513 MB)");
    expect(summary).toContain(`SHA-256: \`${"0f".repeat(32)}\``);
    expect(summary).toContain("GitHub removes it after 2 day(s)");
    expect(summary).toContain("asks at its screen for the code of https://tinbox.example and for nothing else");
    await rm(join(folder, "summary"));
    expect((await run(say, { ...stick, MEGABYTES: "513", CLOUD: "", KEEP_DAYS: "7" })).code).toBe(0);
    expect(await readFile(join(folder, "summary"), "utf8")).toContain("asks at its screen where its Tinbox is");
  });
});
