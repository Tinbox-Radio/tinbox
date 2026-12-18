/**
 * The workflow that makes a new system for boxes (`.github/workflows/box-release.yml`) is the
 * only place the signing key is used. So it is pinned like the stick's: who starts it, that it
 * waits for a person's approval, where the key may be and for how long, that it tries before
 * it hands out, and how long the bundle stays.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { job, record, startedBy, steps, text, workflow } from "./workflows.ts";

const RELEASE = "box-release.yml";

async function releaseJob(): Promise<Record<string, unknown>> {
  const { parsed } = await workflow(RELEASE);
  return job(parsed, "release");
}

const told = (all: Record<string, unknown>[]): string[] => all.map((step) => text(step["run"]) || text(step["uses"]));

const programs = (all: Record<string, unknown>[]): number =>
  all.findIndex((step) => text(step["run"]).startsWith("cargo build --release --locked -p tinbox-agent"));

const build = async (): Promise<Record<string, unknown> | undefined> =>
  steps(await releaseJob()).find((step) => text(step["run"]).includes("box/image/build.sh"));

describe("a new system for boxes", () => {
  test("is made when a person asks, of main alone, one at a time", async () => {
    const { parsed } = await workflow(RELEASE);
    expect(Object.keys(startedBy(parsed))).toEqual(["workflow_dispatch"]);
    expect((await releaseJob())["if"]).toBe("github.ref == 'refs/heads/main'");
    expect(parsed["concurrency"]).toEqual({ group: "box-release", "cancel-in-progress": false });
    expect(Object.keys(record(parsed["jobs"], "jobs"))).toEqual(["release", "settings", "test"]);
  });

  test("waits for the approval of the environment that alone holds the key", async () => {
    const { text: source, parsed } = await workflow(RELEASE);
    expect((await releaseJob())["environment"]).toBe("box-release");
    expect(parsed["permissions"]).toEqual({ contents: "read" });
    expect((await releaseJob())["permissions"]).toBeUndefined();
    // The two secrets, each named once, both in the step that signs and nowhere else.
    const secrets = [...source.matchAll(/secrets\.([A-Z_]+)/g)].map((found) => found[1]);
    expect(secrets.toSorted((a, b) => (a ?? "").localeCompare(b ?? ""))).toEqual([
      "BOX_SIGNING_CERT",
      "BOX_SIGNING_KEY",
    ]);
    expect(record((await build())?.["env"], "the build's env")).toEqual({
      SIGNING_KEY: "${{ secrets.BOX_SIGNING_KEY }}",
      SIGNING_CERT: "${{ secrets.BOX_SIGNING_CERT }}",
    });
    expect(source).not.toContain("github.token");
    for (const step of steps(await releaseJob())) expect(text(step["run"])).not.toContain("${{");
  });

  test("builds with what CI builds and tries with, and hands out nothing that was not tried", async () => {
    const { parsed: ci } = await workflow("ci.yml");
    const tried = steps(job(ci, "box-system"));
    const all = steps(await releaseJob());
    expect(all.slice(0, programs(all) + 1)).toEqual(tried.slice(0, programs(tried) + 1));
    const runs = told(all);
    const built = runs.findIndex((run) => run.includes("box/image/build.sh"));
    const trial = runs.indexOf("box/image/try.sh");
    const handed = runs.findIndex((run) => run.startsWith("actions/upload-artifact@"));
    expect(built).toBeGreaterThan(programs(all));
    expect(trial).toBeGreaterThan(built);
    expect(handed).toBe(runs.length - 1);
    for (const step of all) {
      expect(step["if"]).toBeUndefined();
      expect(step["continue-on-error"]).toBeUndefined();
    }
    expect(runs[built]).not.toContain("--trial");
    expect(runs[built]).not.toContain("--stick");
    expect(runs[built]).toContain("--bundle");
  });

  test("leaves the bundle at GitHub for days, as the one file it is", async () => {
    const { parsed } = await workflow(RELEASE);
    const days = record(
      record(record(startedBy(parsed)["workflow_dispatch"], "workflow_dispatch")["inputs"], "inputs")["keep_days"],
      "keep_days",
    );
    expect(days).toMatchObject({ type: "choice", options: ["1", "2", "3", "7"], default: "7" });
    const last = steps(await releaseJob()).at(-1);
    expect(record(last?.["with"], "with")).toEqual({
      path: "${{ steps.bundle.outputs.file }}",
      archive: false,
      "if-no-files-found": "error",
      "retention-days": "${{ inputs.keep_days }}",
    });
  });
});

describe("a new system offered to the test environment", () => {
  test("only once it was signed and tried, of main, when asked, and with no key", async () => {
    const { parsed } = await workflow(RELEASE);
    const offer = job(parsed, "test");
    expect(offer["needs"]).toEqual(["settings", "release"]);
    expect(offer["if"]).toBe(
      "github.ref == 'refs/heads/main' && needs.settings.outputs.ready == 'true' && inputs.test",
    );
    expect(offer["environment"]).toBeUndefined();
    expect(offer["permissions"]).toEqual({ contents: "read", "id-token": "write" });
    expect(job(parsed, "settings")["permissions"]).toBeUndefined();
    const inputs = record(record(startedBy(parsed)["workflow_dispatch"], "workflow_dispatch")["inputs"], "inputs");
    expect(record(inputs["test"], "test")).toMatchObject({ type: "boolean", default: true });
    expect(record((await releaseJob())["outputs"], "outputs")).toEqual({
      version: "${{ steps.bundle.outputs.version }}",
      sha256: "${{ steps.bundle.outputs.sha256 }}",
    });
    for (const name of ["settings", "test"]) {
      for (const step of steps(job(parsed, name))) {
        expect(text(step["run"])).not.toContain("${{");
        expect(text(step["run"])).not.toContain("secrets.");
        expect(JSON.stringify(step["env"] ?? {})).not.toContain("secrets.");
      }
    }
    expect(JSON.stringify(offer)).not.toContain("secrets.");
  });

  test("lays the bundle where the cloud keeps a system, checked, and releases it with the operator's job", async () => {
    const { parsed } = await workflow(RELEASE);
    const offer = job(parsed, "test");
    const env = record(offer["env"], "test env");
    const module = join(import.meta.dir, "..", "modules", "environment");
    const media = await readFile(join(module, "media.tf"), "utf8");
    const run = await readFile(join(module, "run.tf"), "utf8");
    expect(media).toContain('name                        = "${var.project_id}-${var.name}-media"');
    expect(env["MEDIA"]).toBe("${{ needs.settings.outputs.project_id }}-tinbox-media");
    expect(run).toContain('name                = "${var.name}-operator"');
    expect(run).toContain('TINBOX_MEDIA_ROOT   = "/media"');
    expect(env["OPERATOR"]).toBe("tinbox-operator");
    // The store's own layout (packages/media/src/store.ts): systems/<two hex digits>/<sha256>.
    const store = await readFile(join(import.meta.dir, "..", "..", "packages", "media", "src", "store.ts"), "utf8");
    expect(store).toContain('export const SYSTEMS = "systems";');
    expect(store).toContain("join(root, orgId, sha256.slice(0, 2), sha256)");
    const runs = steps(offer).map((step) => text(step["run"]));
    const laid = runs.findIndex((one) => one.includes("gcloud storage cp"));
    const released = runs.findIndex((one) => one.includes("gcloud run jobs execute"));
    expect(laid).toBeGreaterThan(0);
    expect(released).toBeGreaterThan(laid);
    expect(runs[laid]).toContain('!= "$SHA256"');
    expect(runs[laid]).toContain('"gs://${MEDIA}/systems/${SHA256:0:2}/${SHA256}"');
    expect(runs[released]).toContain(
      "apps/api/scripts/release-system.ts,--bundle,/media/systems/${SHA256:0:2}/${SHA256},--version,${VERSION}",
    );
    expect(runs[released]).toContain("--wait");
  });
});

/**
 * A `build.sh` that leaves what the real one leaves, as far as the step looks, and writes down
 * what it was given and whether the key it was named could be read, and by whom.
 */
const BUILD = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$@" > "$STAND_IN/words"
mkdir -p box/image/out
for system in $SYSTEMS; do : > "box/image/out/tinbox-box-$system.raw"; done
while [ "$#" -gt 0 ]; do
  case $1 in
  --bundle) printf 'a bundle' > "$2" ;;
  --key) cp "$2" "$STAND_IN/key-seen"; stat -c '%a' "$2" > "$STAND_IN/key-mode"; printf '%s' "$2" > "$STAND_IN/key-path" ;;
  esac
  shift
done
[ -z "\${FAIL:-}" ]
`;

describe("the step that signs", () => {
  let folder = "";

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "tinbox-release-"));
    await mkdir(join(folder, "box", "image"), { recursive: true });
    await mkdir(join(folder, "temp"));
    await writeFile(join(folder, "box", "image", "build.sh"), BUILD);
    await chmod(join(folder, "box", "image", "build.sh"), 0o755);
    await writeFile(join(folder, "box", "image", "keyring.pem"), "-----BEGIN CERTIFICATE-----\n");
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  async function run(env: Record<string, string>): Promise<{ code: number; said: string; left: string }> {
    const child = Bun.spawn(["bash", "-e", "-c", text((await build())?.["run"])], {
      cwd: folder,
      env: {
        PATH: process.env["PATH"] ?? "",
        STAND_IN: folder,
        RUNNER_TEMP: join(folder, "temp"),
        GITHUB_OUTPUT: join(folder, "output"),
        TMPDIR: join(folder, "temp"),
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

  const KEY = "-----BEGIN PRIVATE KEY-----\nnot a real key\n-----END PRIVATE KEY-----";
  const CERT = "-----BEGIN CERTIFICATE-----\nnot a real certificate\n-----END CERTIFICATE-----";

  test("hands build.sh the key as a file of its own, and leaves no key behind", async () => {
    const { code, left, said } = await run({ SIGNING_KEY: KEY, SIGNING_CERT: CERT, SYSTEMS: "20261211.abc1234" });
    expect(code).toBe(0);
    expect(said).not.toContain("not a real key");
    expect(await readFile(join(folder, "key-seen"), "utf8")).toBe(`${KEY}\n`);
    expect((await readFile(join(folder, "key-mode"), "utf8")).trim()).toBe("600");
    const keyPath = await readFile(join(folder, "key-path"), "utf8");
    expect(await Bun.file(keyPath).exists()).toBe(false);
    const file = join(folder, "temp", "tinbox-system-20261211.abc1234.raucb");
    expect(left.split("\n")).toEqual([
      `file=${file}`,
      "version=20261211.abc1234",
      `sha256=${new Bun.CryptoHasher("sha256").update("a bundle").digest("hex")}`,
      "megabytes=1",
      "",
    ]);
  });

  test("leaves no key behind when build.sh fails", async () => {
    const { code } = await run({ SIGNING_KEY: KEY, SIGNING_CERT: CERT, SYSTEMS: "20261211.abc1234", FAIL: "1" });
    expect(code).not.toBe(0);
    const keyPath = await readFile(join(folder, "key-path"), "utf8");
    expect(await Bun.file(keyPath).exists()).toBe(false);
  });

  test("signs nothing without a keyring in the repository or without the two secrets", async () => {
    const none = await run({ SIGNING_KEY: "", SIGNING_CERT: CERT, SYSTEMS: "20261211.abc1234" });
    expect(none.code).toBe(1);
    expect(none.said).toContain("::error::The environment box-release holds no BOX_SIGNING_KEY and BOX_SIGNING_CERT.");
    await rm(join(folder, "box", "image", "keyring.pem"));
    const bare = await run({ SIGNING_KEY: KEY, SIGNING_CERT: CERT, SYSTEMS: "20261211.abc1234" });
    expect(bare.code).toBe(1);
    expect(bare.said).toContain("::error::There is no box/image/keyring.pem");
    expect(await Bun.file(join(folder, "words")).exists()).toBe(false);
  });

  test("hands out nothing made of files that are not the commit's own", async () => {
    const { code, said, left } = await run({
      SIGNING_KEY: KEY,
      SIGNING_CERT: CERT,
      SYSTEMS: "20261211.abc1234-changed",
    });
    expect(code).toBe(1);
    expect(said).toContain("::error::The files here are not the commit's own (20261211.abc1234-changed)");
    expect(left).toBe("");
  });
});
