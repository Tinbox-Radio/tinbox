/**
 * The workflow of the test environment's own box (`.github/workflows/test-box.yml`) acts on the
 * cloud as the deployer, so it is pinned like the deployment: who starts it, what it may ask of
 * GitHub, that a typed code never becomes a command or a line of the log, and that it names
 * what the environment's code makes (`modules/environment/box.tf`).
 */
import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { job, record, startedBy, steps, text, workflow } from "./workflows.ts";

const BOX = "test-box.yml";
const MODULE = join(import.meta.dir, "..", "modules", "environment");

const programs = (all: Record<string, unknown>[]): number =>
  all.findIndex((step) => text(step["run"]).startsWith("cargo build --release --locked -p tinbox-agent"));

describe("the test box's workflow", () => {
  test("runs when a person asks, for main alone, one at a time", async () => {
    const { parsed } = await workflow(BOX);
    expect(Object.keys(startedBy(parsed))).toEqual(["workflow_dispatch"]);
    expect(parsed["concurrency"]).toEqual({ group: "test-box", "cancel-in-progress": false });
    for (const name of ["disk", "code", "word"]) {
      const condition = text(job(parsed, name)["if"]);
      expect(condition).toContain("github.ref == 'refs/heads/main'");
      expect(condition).toContain("needs.settings.outputs.ready == 'true'");
    }
  });

  test("asks GitHub for an identity only in the jobs that act on the cloud, and holds no secret", async () => {
    const { text: source, parsed } = await workflow(BOX);
    expect(parsed["permissions"]).toEqual({ contents: "read" });
    expect(job(parsed, "settings")["permissions"]).toBeUndefined();
    expect(job(parsed, "disk")["permissions"]).toEqual({ contents: "read", "id-token": "write", actions: "write" });
    expect(job(parsed, "code")["permissions"]).toEqual({ contents: "read", "id-token": "write" });
    expect(job(parsed, "word")["permissions"]).toEqual({ contents: "read", "id-token": "write" });
    expect(source).not.toContain("secrets.");
    expect(source).not.toContain("credentials_json");
  });

  test("never makes a command of the code, and keeps it out of the log", async () => {
    const { parsed } = await workflow(BOX);
    for (const name of ["settings", "disk", "code", "word"]) {
      for (const step of steps(job(parsed, name))) expect(text(step["run"])).not.toContain("${{");
    }
    const withCode = steps(job(parsed, "code")).filter((step) => text(step["run"]).includes("$CODE"));
    expect(withCode.length).toBe(2);
    for (const step of withCode) {
      expect(record(step["env"], "env")).toEqual({ CODE: "${{ inputs.code }}" });
      expect(text(step["run"]).trimStart().startsWith('echo "::add-mask::$CODE"')).toBe(true);
    }
    // Checked before anything is given to the cloud: no comma (gcloud's list of values) and no sign.
    expect(text(withCode[0]?.["run"])).toContain("^[A-Za-z\\ -]{15,40}$");
    const withWord = steps(job(parsed, "word")).filter((step) => text(step["run"]).includes("$WORD"));
    expect(withWord.length).toBe(2);
    for (const step of withWord) {
      expect(record(step["env"], "env")).toEqual({ WORD: "${{ inputs.word }}" });
      expect(text(step["run"]).trimStart().startsWith('echo "::add-mask::$WORD"')).toBe(true);
    }
    // The same rule as the box's own (usr/lib/tinbox/listen).
    expect(text(withWord[0]?.["run"])).toContain("^[A-Za-z0-9_-]{16,64}$");
  });

  test("builds the disk with what CI builds and tries it with", async () => {
    const { parsed: ci } = await workflow("ci.yml");
    const tried = steps(job(ci, "box-system"));
    const { parsed } = await workflow(BOX);
    const made = steps(job(parsed, "disk"));
    expect(programs(tried)).toBeGreaterThan(0);
    expect(made.slice(0, programs(made) + 1)).toEqual(tried.slice(0, programs(tried) + 1));
  });

  test("names the bucket, the image family and the machine the environment makes", async () => {
    const box = await readFile(join(MODULE, "box.tf"), "utf8");
    const { parsed } = await workflow(BOX);
    const disk = record(job(parsed, "disk")["env"], "disk env");
    const code = record(job(parsed, "code")["env"], "code env");
    // The module names everything after var.name, "tinbox" by default.
    expect(box).toContain('box_family = "${var.name}-box"');
    expect(disk["FAMILY"]).toBe("tinbox-box");
    expect(box).toContain('name                        = "${var.project_id}-${var.name}-box-disks"');
    expect(disk["BUCKET"]).toBe("${{ needs.settings.outputs.project_id }}-tinbox-box-disks");
    expect(box).toContain('name         = "${var.name}-box"');
    expect(code["MACHINE"]).toBe("tinbox-box");
    expect(box).toContain('box_zone   = "${var.region}-b"');
    expect(code["ZONE"]).toBe("${{ needs.settings.outputs.region }}-b");
    // The value the box reads (box/image/mkosi.extra/usr/lib/tinbox/enrol-google).
    const script = await readFile(
      join(import.meta.dir, "..", "..", "box", "image", "mkosi.extra", "usr", "lib", "tinbox", "enrol-google"),
      "utf8",
    );
    expect(script).toContain("value tinbox-enrolment-code");
    expect(script).toContain("value tinbox-cloud");
    expect(text(steps(job(parsed, "code")).at(-1)?.["run"])).toContain("tinbox-enrolment-code=${CODE}");
    expect(box).toContain("tinbox-cloud = local.public_url");
    expect(box).toContain('metadata["tinbox-enrolment-code"]');
    expect(box).toContain('metadata["tinbox-listen-word"]');
    const listen = await readFile(
      join(import.meta.dir, "..", "..", "box", "image", "mkosi.extra", "usr", "lib", "tinbox", "listen"),
      "utf8",
    );
    expect(listen).toContain("value tinbox-listen-word");
    expect(listen).toContain("^[A-Za-z0-9_-]{16,64}$");
    expect(listen).toContain("port=8000");
    expect(box).toContain('ports    = ["8000"]');
    expect(text(steps(job(parsed, "word")).at(-1)?.["run"])).toContain("tinbox-listen-word=${WORD}");
  });

  test("deletes the box only when asked, and only the box", async () => {
    const { parsed } = await workflow(BOX);
    const deleting = steps(job(parsed, "disk")).filter((step) => text(step["run"]).includes("instances delete"));
    expect(deleting).toHaveLength(1);
    expect(deleting[0]?.["if"]).toBe("inputs.remake");
    expect(text(deleting[0]?.["run"])).toContain("gcloud compute instances delete tinbox-box ");
  });

  test("starts the deployment once the image is there, and applies nothing itself", async () => {
    const { text: source, parsed } = await workflow(BOX);
    expect(source).not.toMatch(/tofu (apply|destroy)/);
    const all = steps(job(parsed, "disk"));
    expect(text(all.at(-1)?.["run"])).toContain("actions/workflows/deploy-test.yml/dispatches");
  });
});

describe("the environment's own box", () => {
  test("is made only once its disk is there, lets in only listeners, and runs as nobody", async () => {
    const box = await readFile(join(MODULE, "box.tf"), "utf8");
    expect(box).toContain("count        = local.box_disks_ready ? 1 : 0");
    // One rule, for one port, to the box's tag alone.
    expect(box.match(/resource "google_compute_firewall"/g)).toHaveLength(1);
    expect(box).toContain("target_tags   = [local.box_listen_tag]");
    expect(box).toContain("tags         = [local.box_listen_tag]");
    expect(box).not.toContain("service_account");
    expect(box).toContain("enable_secure_boot = false");
    expect(box).toContain("boot_disk[0].initialize_params[0].image");
    const root = await readFile(join(import.meta.dir, "test", "main.tf"), "utf8");
    expect(root).toContain("test_box = true");
  });
});
