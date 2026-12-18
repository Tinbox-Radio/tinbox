/**
 * The bootstrap is run once, by a person, against a real Google Cloud project: there is no trying
 * it for real here. So it is run against a stand-in for `gcloud` that keeps what "exists" in a
 * folder and writes down every command it is given. What is checked is what matters most of a
 * script that hands out access: which commands it gives, in which cases, and which never.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "bootstrap.sh");
const SETTINGS = join(import.meta.dir, "..", "envs", "settings.sh");
const PROJECT = "tinbox-test-4711";
const NUMBER = "123456789012";

/** A `gcloud` that knows the handful of commands the bootstrap gives, and refuses any other. */
const GCLOUD = `#!/usr/bin/env bash
set -uo pipefail
(IFS=$'\\t'; printf '%s\\n' "$*") >> "$STAND_IN/calls"
exists() { [ -e "$STAND_IN/$1" ]; }
local_part() { printf '%s' "\${1%%@*}"; }
case "$1 $2 \${3:-} \${4:-}" in
  "projects describe "*) exists project && echo ${NUMBER} || exit 1 ;;
  "billing projects describe "*) exists billing && cat "$STAND_IN/billing" || exit 1 ;;
  "services enable "*) exists apis-refused && { echo "Billing must be enabled" >&2; exit 1; }; exit 0 ;;
  "iam service-accounts describe "*) exists "account-$(local_part "$4")" || exit 1 ;;
  "iam service-accounts create "*) touch "$STAND_IN/account-$4" ;;
  "projects add-iam-policy-binding "*)
    left=$(cat "$STAND_IN/not-yet" 2>/dev/null || echo 0)
    if [ "$left" -gt 0 ]; then echo $((left - 1)) > "$STAND_IN/not-yet"; echo "Service account does not exist" >&2; exit 1; fi ;;
  "iam service-accounts add-iam-policy-binding "*) exit 0 ;;
  "storage buckets describe "*) exists bucket || exit 1 ;;
  "storage buckets create "*) touch "$STAND_IN/bucket" ;;
  "storage buckets update "*) exit 0 ;;
  "iam workload-identity-pools describe "*) exists pool && cat "$STAND_IN/pool" || exit 1 ;;
  "iam workload-identity-pools create "*) echo ACTIVE > "$STAND_IN/pool" ;;
  "iam workload-identity-pools undelete "*) echo ACTIVE > "$STAND_IN/pool" ;;
  "iam workload-identity-pools providers describe") exists provider && cat "$STAND_IN/provider" || exit 1 ;;
  "iam workload-identity-pools providers create-oidc") echo ACTIVE > "$STAND_IN/provider" ;;
  "iam workload-identity-pools providers update-oidc") exists provider || exit 1 ;;
  "iam workload-identity-pools providers undelete") echo ACTIVE > "$STAND_IN/provider" ;;
  *) echo "the stand-in does not know: $*" >&2; exit 64 ;;
esac
`;

let folder = "";
let standIn = "";

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "tinbox-bootstrap-"));
  standIn = join(folder, "stand-in");
  await mkdir(standIn);
  await mkdir(join(folder, "bin"));
  await writeFile(join(folder, "bin", "gcloud"), GCLOUD);
  await chmod(join(folder, "bin", "gcloud"), 0o755);
  // Waiting for Google to know a new account is not this test's to sit through.
  await writeFile(join(folder, "bin", "sleep"), "#!/usr/bin/env bash\nexit 0\n");
  await chmod(join(folder, "bin", "sleep"), 0o755);
  // A project as the script asks for one: it exists and is billed.
  await writeFile(join(standIn, "project"), "");
  await writeFile(join(standIn, "billing"), "True\n");
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

interface Run {
  exitCode: number;
  out: string;
  err: string;
  /** Every command given since this run began, each as its words. */
  calls: string[][];
}

async function calls(): Promise<string[][]> {
  const text = await readFile(join(standIn, "calls"), "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.split("\t"));
}

async function bootstrap(...args: string[]): Promise<Run> {
  const before = (await calls()).length;
  const child = Bun.spawn(["bash", SCRIPT, ...args], {
    env: { PATH: `${join(folder, "bin")}:/usr/bin:/bin`, STAND_IN: standIn },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, out, err, calls: (await calls()).slice(before) };
}

/** The commands that start with these words. */
function given(run: Run, ...words: string[]): string[][] {
  return run.calls.filter((call) => words.every((word, at) => call[at] === word));
}

/** What follows a flag in a command. */
function flag(call: string[] | undefined, name: string): string | undefined {
  if (call === undefined) return undefined;
  const at = call.indexOf(name);
  return at === -1 ? undefined : call[at + 1];
}

/** The settings a run printed: what stands between the braces. */
function printedSettings(run: Run): unknown {
  const from = run.out.lastIndexOf("\n{");
  const to = run.out.lastIndexOf("}");
  expect(from).toBeGreaterThan(-1);
  return JSON.parse(run.out.slice(from, to + 1));
}

const DEPLOYER = `tinbox-deployer@${PROJECT}.iam.gserviceaccount.com`;
const APP = `tinbox-app@${PROJECT}.iam.gserviceaccount.com`;
const RELEASE = `tinbox-release@${PROJECT}.iam.gserviceaccount.com`;
const GATE = `tinbox-gate@${PROJECT}.iam.gserviceaccount.com`;
const POOL = `projects/${NUMBER}/locations/global/workloadIdentityPools/github`;

describe("in a new project", () => {
  test("it makes the accounts, the state's bucket and the way in for GitHub, and prints the settings", async () => {
    const run = await bootstrap(PROJECT);
    expect(run.err).toBe("");
    expect(run.exitCode).toBe(0);

    expect(given(run, "iam", "service-accounts", "create").map((call) => call[3])).toEqual([
      "tinbox-deployer",
      "tinbox-app",
      "tinbox-release",
      "tinbox-gate",
    ]);
    const bucket = given(run, "storage", "buckets", "create")[0];
    expect(bucket?.[3]).toBe(`gs://${PROJECT}-tofu-state`);
    expect(flag(bucket, "--location")).toBe("europe-west1");
    expect(bucket).toContain("--uniform-bucket-level-access");
    expect(bucket).toContain("--public-access-prevention");
    expect(given(run, "storage", "buckets", "update")[0]).toContain("--versioning");
    expect(given(run, "iam", "workload-identity-pools", "create")).toHaveLength(1);
    expect(given(run, "iam", "workload-identity-pools", "providers", "create-oidc")).toHaveLength(1);

    expect(printedSettings(run)).toEqual({
      project_id: PROJECT,
      project_number: NUMBER,
      region: "europe-west1",
      state_bucket: `${PROJECT}-tofu-state`,
      deployer: DEPLOYER,
      identity_provider: `${POOL}/providers/tinbox`,
    });
  });

  test("every command names the project, so none lands in whichever project Cloud Shell stands in", async () => {
    const run = await bootstrap(PROJECT);
    for (const call of run.calls) {
      const named = call.includes(PROJECT) || flag(call, "--project") === PROJECT;
      expect({ call: call.join(" "), named }).toEqual({ call: call.join(" "), named: true });
    }
  });

  test("the deployer gets the environment's own resources to manage, and no say over access", async () => {
    const run = await bootstrap(PROJECT);
    const inProject = given(run, "projects", "add-iam-policy-binding").map(
      (call) => `${flag(call, "--member")} ${flag(call, "--role")}`,
    );
    expect(inProject.toSorted()).toEqual(
      [
        `serviceAccount:${DEPLOYER} roles/artifactregistry.admin`,
        `serviceAccount:${DEPLOYER} roles/cloudsql.admin`,
        `serviceAccount:${DEPLOYER} roles/compute.instanceAdmin.v1`,
        `serviceAccount:${DEPLOYER} roles/compute.networkAdmin`,
        `serviceAccount:${DEPLOYER} roles/compute.securityAdmin`,
        `serviceAccount:${DEPLOYER} roles/compute.storageAdmin`,
        `serviceAccount:${DEPLOYER} roles/run.admin`,
        `serviceAccount:${DEPLOYER} roles/secretmanager.admin`,
        `serviceAccount:${DEPLOYER} roles/storage.admin`,
        `serviceAccount:${APP} roles/cloudsql.client`,
        `serviceAccount:${RELEASE} roles/cloudsql.client`,
      ].toSorted(),
    );
    const onAccounts = given(run, "iam", "service-accounts", "add-iam-policy-binding").map(
      (call) => `${call[3]} <- ${flag(call, "--member")} ${flag(call, "--role")}`,
    );
    expect(onAccounts.toSorted()).toEqual(
      [
        `${APP} <- serviceAccount:${DEPLOYER} roles/iam.serviceAccountUser`,
        `${RELEASE} <- serviceAccount:${DEPLOYER} roles/iam.serviceAccountUser`,
        // The gate (modules/environment/gate.tf) runs as an account that has no role in the
        // project at all: it may read its own token, which the deployment says on that secret.
        `${GATE} <- serviceAccount:${DEPLOYER} roles/iam.serviceAccountUser`,
        `${DEPLOYER} <- principalSet://iam.googleapis.com/${POOL}/attribute.repository_id/1492069402 roles/iam.workloadIdentityUser`,
      ].toSorted(),
    );
  });

  test("Google's door into machines is switched on, for people to reach the gate through", async () => {
    const run = await bootstrap(PROJECT);
    expect(given(run, "services", "enable")[0]).toContain("iap.googleapis.com");
  });

  test("GitHub is let in for this repository's main branch alone", async () => {
    const run = await bootstrap(PROJECT);
    const provider = given(run, "iam", "workload-identity-pools", "providers", "create-oidc")[0];
    expect(provider?.[4]).toBe("tinbox");
    expect(flag(provider, "--workload-identity-pool")).toBe("github");
    expect(flag(provider, "--issuer-uri")).toBe("https://token.actions.githubusercontent.com");
    expect(flag(provider, "--attribute-condition")).toBe(
      "assertion.repository_id == '1492069402' && assertion.ref == 'refs/heads/main'",
    );
    // The member the deployer is opened to is named by what the provider maps: the repository's number.
    expect(flag(provider, "--attribute-mapping")?.split(",")).toContain(
      "attribute.repository_id=assertion.repository_id",
    );
  });

  test("it makes no key, no owner, nobody who can change access, and opens nothing to everybody", async () => {
    const run = await bootstrap(PROJECT);
    const all = run.calls.map((call) => call.join(" ")).join("\n");
    for (const never of [
      "keys",
      "roles/owner",
      "roles/editor",
      "roles/resourcemanager.projectIamAdmin",
      "roles/iam.serviceAccountAdmin",
      "roles/iam.serviceAccountTokenCreator",
      "roles/iam.securityAdmin",
      "allUsers",
      "allAuthenticatedUsers",
    ]) {
      expect(all).not.toContain(never);
    }
    // And it starts nothing that runs or costs: that is the deployment's.
    for (const service of ["run", "sql", "secrets", "artifacts", "compute"]) {
      expect(run.calls.filter((call) => call[0] === service)).toEqual([]);
    }
  });

  test("it waits for a new account to be known before it gives up", async () => {
    await writeFile(join(standIn, "not-yet"), "3");
    const run = await bootstrap(PROJECT);
    expect(run.exitCode).toBe(0);
    expect(run.err).toContain("Service account does not exist");
    expect(given(run, "projects", "add-iam-policy-binding")).toHaveLength(11 + 3);
  });

  test("an account that never becomes known stops it, with nothing printed to send back", async () => {
    await writeFile(join(standIn, "not-yet"), "50");
    const run = await bootstrap(PROJECT);
    expect(run.exitCode).toBe(1);
    expect(run.err).toContain("STOPPED: could not give roles/artifactregistry.admin");
    expect(run.out).not.toContain("project_id");
  });

  test("another region can be asked for", async () => {
    const child = Bun.spawn(["bash", SCRIPT, PROJECT], {
      env: { PATH: `${join(folder, "bin")}:/usr/bin:/bin`, STAND_IN: standIn, TINBOX_REGION: "europe-west4" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(out).toContain('"region": "europe-west4"');
    const made = (await calls()).find((call) => call[1] === "buckets" && call[2] === "create");
    expect(flag(made, "--location")).toBe("europe-west4");
  });
});

describe("run again", () => {
  test("it makes nothing twice, brings the provider's rule up to date and prints the same settings", async () => {
    const first = await bootstrap(PROJECT);
    const second = await bootstrap(PROJECT);
    expect(second.err).toBe("");
    expect(second.exitCode).toBe(0);
    expect(second.calls.filter((call) => call.includes("create") || call.includes("create-oidc"))).toEqual([]);
    const update = given(second, "iam", "workload-identity-pools", "providers", "update-oidc")[0];
    expect(flag(update, "--attribute-condition")).toBe(
      "assertion.repository_id == '1492069402' && assertion.ref == 'refs/heads/main'",
    );
    expect(printedSettings(second)).toEqual(printedSettings(first));
  });

  test("a pool and a provider that were deleted are brought back", async () => {
    await bootstrap(PROJECT);
    await writeFile(join(standIn, "pool"), "DELETED\n");
    await writeFile(join(standIn, "provider"), "DELETED\n");
    const run = await bootstrap(PROJECT);
    expect(run.exitCode).toBe(0);
    expect(given(run, "iam", "workload-identity-pools", "undelete")).toHaveLength(1);
    expect(given(run, "iam", "workload-identity-pools", "providers", "undelete")).toHaveLength(1);
    expect(given(run, "iam", "workload-identity-pools", "providers", "update-oidc")).toHaveLength(1);
    expect(run.calls.filter((call) => call.includes("create") || call.includes("create-oidc"))).toEqual([]);
  });
});

/** Reading is no change: the commands of a run that are not a describe. */
function changes(run: Run): string[][] {
  return run.calls.filter((call) => !call.includes("describe"));
}

describe("it stops before it changes anything", () => {
  test("without a project id", async () => {
    const run = await bootstrap();
    expect(run.exitCode).not.toBe(0);
    expect(run.err).toContain("usage: bash bootstrap.sh <project-id>");
    expect(run.calls).toEqual([]);
  });

  test.each(["Tinbox_Test", "x", "tinbox test", "tinbox-test; echo no", "$(echo no)", "-tinbox-test"])(
    "with %p for a project id",
    async (id) => {
      const run = await bootstrap(id);
      expect(run.exitCode).toBe(1);
      expect(run.err).toContain("is not a project id");
      expect(run.calls).toEqual([]);
    },
  );

  test("when the project is not there, or not the caller's to see", async () => {
    await rm(join(standIn, "project"));
    const run = await bootstrap(PROJECT);
    expect(run.exitCode).toBe(1);
    expect(run.err).toContain(`no project "${PROJECT}" that you can see`);
    expect(changes(run)).toEqual([]);
  });

  test("when the project has no billing account", async () => {
    await writeFile(join(standIn, "billing"), "False\n");
    const run = await bootstrap(PROJECT);
    expect(run.exitCode).toBe(1);
    expect(run.err).toContain("has no billing account");
    expect(changes(run)).toEqual([]);
  });

  test("when billing cannot be read it goes on, and Google's own refusal stops it", async () => {
    await rm(join(standIn, "billing"));
    await writeFile(join(standIn, "apis-refused"), "");
    const run = await bootstrap(PROJECT);
    expect(run.exitCode).toBe(1);
    expect(run.out).toContain("could not see whether billing is on");
    expect(run.err).toContain("Billing must be enabled");
    expect(changes(run).map((call) => call.slice(0, 2).join(" "))).toEqual(["services enable"]);
  });
});

describe("what it prints", () => {
  test("is what the deployment's reader of settings takes", async () => {
    const run = await bootstrap(PROJECT);
    const file = join(folder, "settings.json");
    await writeFile(file, JSON.stringify(printedSettings(run)));
    const reader = Bun.spawn(["bash", SETTINGS, file], { stdout: "pipe", stderr: "pipe" });
    const out = await new Response(reader.stdout).text();
    expect(await new Response(reader.stderr).text()).toBe("");
    expect(await reader.exited).toBe(0);
    expect(out.split("\n")).toContain("ready=true");
    expect(out.split("\n")).toContain(`deployer=${DEPLOYER}`);
  });
});
