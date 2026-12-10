/**
 * The reader of an environment's settings decides whether a deployment happens at all, and with
 * which project, account and bucket. So: empty settings deploy nothing, whole settings are
 * handed on as they stand, and anything in between fails with nothing handed on.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "settings.sh");

const WHOLE = {
  project_id: "tinbox-test-4711",
  project_number: "123456789012",
  region: "europe-west1",
  state_bucket: "tinbox-test-4711-tofu-state",
  deployer: "tinbox-deployer@tinbox-test-4711.iam.gserviceaccount.com",
  identity_provider: "projects/123456789012/locations/global/workloadIdentityPools/github/providers/tinbox",
};
const EMPTY = {
  project_id: "",
  project_number: "",
  region: "",
  state_bucket: "",
  deployer: "",
  identity_provider: "",
};

let folder = "";
let files = 0;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "tinbox-settings-"));
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

async function read(content: string): Promise<{ exitCode: number; out: string; err: string }> {
  files += 1;
  const file = join(folder, `settings-${files}.json`);
  await writeFile(file, content);
  const child = Bun.spawn(["bash", SCRIPT, file], { stdout: "pipe", stderr: "pipe" });
  const [out, err, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, out, err };
}

describe("an environment's settings", () => {
  test("all empty: not set up yet, nothing to deploy", async () => {
    expect(await read(JSON.stringify(EMPTY))).toEqual({ exitCode: 0, out: "ready=false\n", err: "" });
  });

  test("the repository's own test environment reads as empty or as whole", async () => {
    const committed = await readFile(join(import.meta.dir, "test", "settings.auto.tfvars.json"), "utf8");
    const result = await read(committed);
    expect(result.err).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.out.split("\n")[0]).toMatch(/^ready=(true|false)$/);
  });

  test("whole: handed on as they stand, one to a line", async () => {
    const result = await read(JSON.stringify(WHOLE));
    expect(result.err).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.out.trimEnd().split("\n")).toEqual([
      "ready=true",
      "project_id=tinbox-test-4711",
      "project_number=123456789012",
      "region=europe-west1",
      "state_bucket=tinbox-test-4711-tofu-state",
      "deployer=tinbox-deployer@tinbox-test-4711.iam.gserviceaccount.com",
      "identity_provider=projects/123456789012/locations/global/workloadIdentityPools/github/providers/tinbox",
    ]);
  });

  test("a setting the reader does not know is not handed on", async () => {
    const result = await read(JSON.stringify({ ...WHOLE, image: "somewhere/else", ready: "no" }));
    expect(result.exitCode).toBe(0);
    expect(result.out).not.toContain("somewhere");
    expect(result.out.split("\n").filter((line) => line.startsWith("ready="))).toEqual(["ready=true"]);
  });
});

async function refused(content: string, why: string): Promise<void> {
  const result = await read(content);
  expect(result).toEqual({ exitCode: 1, out: "", err: `settings: ${why}\n` });
}

describe("settings that are refused, with nothing handed on", () => {
  test("half filled in", async () => {
    await refused(
      JSON.stringify({ ...EMPTY, project_id: WHOLE.project_id }),
      "some settings are filled in and some are empty: all six, or none",
    );
    await refused(
      JSON.stringify({ ...WHOLE, identity_provider: "" }),
      "some settings are filled in and some are empty: all six, or none",
    );
  });

  test("a setting missing, or not text", async () => {
    const { region: _region, ...without } = WHOLE;
    await refused(JSON.stringify(without), "region is missing, or is not text");
    await refused(
      JSON.stringify({ ...WHOLE, project_number: 123456789012 }),
      "project_number is missing, or is not text",
    );
    await refused(JSON.stringify({ ...WHOLE, deployer: null }), "deployer is missing, or is not text");
  });

  test("not JSON, or not an object", async () => {
    const first = await read("project_id = tinbox");
    expect(first.exitCode).toBe(1);
    expect(first.out).toBe("");
    const second = await read(JSON.stringify([WHOLE]));
    expect(second.exitCode).toBe(1);
    expect(second.out).toBe("");
  });

  test.each([
    ["project_id", "Tinbox_Test", "project_id is not a project id"],
    ["project_id", "tinbox-test-4711\nready=true", "project_id is not a project id"],
    ["project_number", "12ab", "project_number is not a number"],
    ["region", "europe", "region is not a region"],
    ["region", "europe-west1 --project other", "region is not a region"],
    ["state_bucket", "gs://bucket", "state_bucket is not a bucket's name"],
    ["state_bucket", "bucket\nproject_id=other-project", "state_bucket is not a bucket's name"],
    ["deployer", "somebody@example.com", "deployer is not a service account"],
    [
      "identity_provider",
      "projects/123456789012/providers/tinbox",
      "identity_provider is not a workload identity provider's name",
    ],
  ] as const)("%s as %p", async (name, value, why) => {
    await refused(JSON.stringify({ ...WHOLE, [name]: value }), why);
  });

  test("a deployer of another project, or a provider of another project", async () => {
    await refused(
      JSON.stringify({ ...WHOLE, deployer: "tinbox-deployer@another-project.iam.gserviceaccount.com" }),
      "deployer is a service account of another project",
    );
    await refused(
      JSON.stringify({
        ...WHOLE,
        identity_provider: "projects/999999999999/locations/global/workloadIdentityPools/github/providers/tinbox",
      }),
      "identity_provider is of another project",
    );
  });

  test("a file that is not there", async () => {
    const child = Bun.spawn(["bash", SCRIPT, join(folder, "nowhere.json")], { stdout: "pipe", stderr: "pipe" });
    expect(await new Response(child.stdout).text()).toBe("");
    expect(await child.exited).toBe(1);
  });
});
