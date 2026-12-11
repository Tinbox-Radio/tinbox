/**
 * The workflow that deploys is the one place where this repository acts on a cloud. A workflow
 * file that does not parse is silently never run, and one that asks for more than it needs is
 * not seen in any test run: so what it may do, when, and in which order is pinned here.
 */
import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const WORKFLOWS = join(ROOT, ".github", "workflows");

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, what: string): Json {
  if (!isRecord(value)) throw new Error(`${what} is not a mapping`);
  return value;
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`);
  return value;
}

async function workflow(name: string): Promise<{ text: string; parsed: Json }> {
  const text = await readFile(join(WORKFLOWS, name), "utf8");
  return { text, parsed: record(Bun.YAML.parse(text), name) };
}

/** A job's steps, each as what it runs or uses. */
function steps(job: Json): Json[] {
  return list(job["steps"], "steps").map((step) => record(step, "a step"));
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

describe("every workflow", () => {
  test("parses, and has jobs with steps", async () => {
    const names = (await readdir(WORKFLOWS)).filter((name) => name.endsWith(".yml")).toSorted();
    expect(names).toEqual(["ci.yml", "cla.yml", "deploy-test.yml"]);
    const all = await Promise.all(names.map((name) => workflow(name)));
    for (const { parsed } of all) {
      const jobs = Object.values(record(parsed["jobs"], "jobs"));
      expect(jobs.length).toBeGreaterThan(0);
      for (const job of jobs) expect(steps(record(job, "a job")).length).toBeGreaterThan(0);
    }
  });

  test("the CLA workflow runs no code of the pull request, only a pinned action", async () => {
    const { parsed } = await workflow("cla.yml");
    const on = record(parsed["on"], "on");
    expect(Object.keys(on).toSorted()).toEqual(["issue_comment", "pull_request_target"]);
    const jobs = Object.values(record(parsed["jobs"], "jobs")).map((job) => record(job, "a job"));
    expect(jobs).toHaveLength(1);
    for (const job of jobs) {
      // Only pull requests from forks are asked to sign.
      expect(text(job["if"])).toContain("github.event.pull_request.head.repo.full_name != github.repository");
      const used = steps(job).map((step) => text(step["uses"]));
      expect(used).toHaveLength(1);
      expect(used[0]).toMatch(/^contributor-assistant\/github-action@[0-9a-f]{40}$/);
      expect(steps(job).some((step) => "run" in step)).toBe(false);
    }
  });

  test("installs the OpenTofu the test environment is written for", async () => {
    const root = await readFile(join(import.meta.dir, "test", "main.tf"), "utf8");
    const asked = /required_version = "~> (\d+\.\d+)\.0"/.exec(root)?.[1];
    expect(asked).toBeDefined();
    const versions: string[] = [];
    for (const name of ["ci.yml", "deploy-test.yml"]) {
      // oxlint-disable-next-line no-await-in-loop
      const { text: source } = await workflow(name);
      versions.push(...[...source.matchAll(/tofu_version: (\S+)/g)].map((match) => text(match[1])));
    }
    expect(versions).toHaveLength(2);
    expect(new Set(versions).size).toBe(1);
    expect(versions[0]?.startsWith(`${asked}.`)).toBe(true);
  });
});

describe("the providers", () => {
  test("are the ones the lock file holds, and both workflows keep OpenTofu to that file", async () => {
    const root = await readFile(join(import.meta.dir, "test", "main.tf"), "utf8");
    const lock = await readFile(join(import.meta.dir, "test", ".terraform.lock.hcl"), "utf8");
    const pinned = [...root.matchAll(/source {2}= "hashicorp\/(\w+)"\n\s+version = "([\d.]+)"/g)].map(
      (match) => `${text(match[1])} ${text(match[2])}`,
    );
    expect(pinned.toSorted()).toEqual(["google 8.10.0", "random 3.9.1"]);
    const locked = [
      ...lock.matchAll(/provider "registry\.opentofu\.org\/hashicorp\/(\w+)" \{\n {2}version {5}= "([\d.]+)"/g),
    ].map((match) => `${text(match[1])} ${text(match[2])}`);
    expect(locked.toSorted()).toEqual(pinned.toSorted());
    for (const name of ["ci.yml", "deploy-test.yml"]) {
      // oxlint-disable-next-line no-await-in-loop
      const { text: source } = await workflow(name);
      const inits = source.split("\n").filter((line) => /tofu init\b/.test(line) && !line.includes("-upgrade"));
      expect(inits.length).toBeGreaterThan(0);
      for (const init of inits) expect(init).toContain("-lockfile=readonly");
    }
  });
});

describe("the deployment to test", () => {
  test("runs for main alone: after a merge, or by hand", async () => {
    const { parsed } = await workflow("deploy-test.yml");
    // YAML reads a bare `on` as the word true: both spellings are looked at.
    const on = record(parsed["on"] ?? parsed["true"], "on");
    expect(Object.keys(on).toSorted()).toEqual(["push", "workflow_dispatch"]);
    expect(record(on["push"], "push")).toEqual({ branches: ["main"] });
  });

  test("holds no secret, and asks GitHub for an identity only in the job that deploys", async () => {
    const { text: source, parsed } = await workflow("deploy-test.yml");
    expect(source).not.toContain("secrets.");
    expect(source).not.toContain("credentials_json");
    expect(parsed["permissions"]).toEqual({ contents: "read" });
    const jobs = record(parsed["jobs"], "jobs");
    expect(Object.keys(jobs)).toEqual(["settings", "deploy"]);
    expect(record(jobs["settings"], "settings")["permissions"]).toBeUndefined();
    expect(record(jobs["deploy"], "deploy")["permissions"]).toEqual({ contents: "read", "id-token": "write" });
  });

  test("deploys nothing until the settings say the environment is set up", async () => {
    const { parsed } = await workflow("deploy-test.yml");
    const jobs = record(parsed["jobs"], "jobs");
    const deploy = record(jobs["deploy"], "deploy");
    expect(deploy["needs"]).toBe("settings");
    expect(deploy["if"]).toBe("needs.settings.outputs.ready == 'true'");
    const read = steps(record(jobs["settings"], "settings")).map((step) => text(step["run"]));
    expect(read.some((run) => run.includes("infra/envs/settings.sh infra/envs/test/settings.auto.tfvars.json"))).toBe(
      true,
    );
  });

  test("one deployment at a time, and none is cut off half-way", async () => {
    const { parsed } = await workflow("deploy-test.yml");
    expect(parsed["concurrency"]).toEqual({ group: "deploy-test", "cancel-in-progress": false });
  });

  test("the database step runs before the new version of anything starts, and the look comes last", async () => {
    const { parsed } = await workflow("deploy-test.yml");
    const deploy = record(record(parsed["jobs"], "jobs")["deploy"], "deploy");
    const runs = steps(deploy).map((step) => text(step["run"]) || text(step["uses"]));
    const at = (part: string): number => runs.findIndex((run) => run.includes(part));
    const order = [
      at("google-github-actions/auth@"),
      at("tofu init"),
      at("-target=module.environment.google_artifact_registry_repository.images"),
      at("docker/build-push-action@"),
      at("-target=module.environment.google_cloud_run_v2_job.release"),
      at("gcloud run jobs execute"),
      runs.findIndex((run) => run.trim() === "tofu apply -auto-approve"),
      at("/health"),
    ];
    expect(order.every((index) => index !== -1)).toBe(true);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order.at(-1)).toBe(runs.length - 1);
    // Every apply is told to go ahead (nobody is there to answer), and none destroys.
    for (const run of runs.filter((line) => line.includes("tofu "))) expect(run).not.toContain("destroy");
  });

  test("names the release job and the image as the environment's code does", async () => {
    const { parsed } = await workflow("deploy-test.yml");
    const env = record(record(record(parsed["jobs"], "jobs")["deploy"], "deploy")["env"], "env");
    const module = await readFile(join(import.meta.dir, "..", "modules", "environment", "run.tf"), "utf8");
    const variables = await readFile(join(import.meta.dir, "..", "modules", "environment", "variables.tf"), "utf8");
    const name = /variable "name" \{[^}]*default\s+= "([a-z-]+)"/.exec(variables)?.[1];
    expect(name).toBe("tinbox");
    expect(module).toContain('name                = "${var.name}-release"');
    expect(env["RELEASE_JOB"]).toBe(`${name}-release`);
    const image = `\${{ needs.settings.outputs.region }}-docker.pkg.dev/\${{ needs.settings.outputs.project_id }}/${name}/tinbox:\${{ github.sha }}`;
    expect(env["IMAGE"]).toBe(image);
    expect(env["TF_VAR_image"]).toBe(image);
  });
});
