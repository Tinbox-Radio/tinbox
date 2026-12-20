/**
 * Nothing here can be applied in a test, but what the environment hands the image can be read
 * and held against what the image asks for: the names of its settings, the form of the
 * database's address, the size of the sealing key. A name that is off by a word would otherwise
 * show only when the first deployment does not start.
 */
import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createBoxTokens } from "../../../apps/api/src/box-auth.ts";
import { readConfig } from "../../../apps/api/src/config.ts";
import { loginRoleOf } from "../../../packages/db/src/login-role.ts";

const file = (name: string): Promise<string> => readFile(join(import.meta.dir, name), "utf8");

/** The names in a map of the module's locals, as `name = {` ... `}`. */
function namesIn(source: string, map: string): string[] {
  const body = new RegExp(`\\n  ${map} = \\{\\n([^}]*)\\n  \\}`).exec(source)?.[1];
  if (body === undefined) throw new Error(`no map ${map}`);
  return body.split("\n").map((line) => line.trim().split(/\s+/)[0] ?? "");
}

const PASSWORD = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";
const SOCKET = "/cloudsql/tinbox-test-4711:europe-west1:tinbox";

/** What the module's templates come to, with a password and a database as Cloud SQL names them. */
const DATABASE_URL = `postgres://tinbox_login:${PASSWORD}@localhost/tinbox?host=${SOCKET}`;
const DATABASE_OWNER_URL = `postgres://tinbox_owner:${PASSWORD}@localhost/tinbox?host=${SOCKET}`;

const EXAMPLE: Record<string, string> = {
  PUBLIC_URL: "https://tinbox-123456789012.europe-west1.run.app",
  TINBOX_MEDIA_ROOT: "/media",
  TINBOX_MEDIA_BUCKET: "tinbox-test-4711-tinbox-media",
  AUTH_SECRET: PASSWORD + PASSWORD.slice(0, 24),
  DATABASE_URL,
  DATABASE_OWNER_URL,
  TINBOX_SECRET_KEY: Buffer.from(PASSWORD.slice(0, 32)).toString("base64"),
};

describe("the media bucket", () => {
  test("uploads nobody finished are taken away after the week their address holds, and nothing else is", async () => {
    const media = await file("media.tf");
    expect(media).toContain('matches_prefix = ["uploads/"]');
    expect(media).toMatch(/age\s+= 8\n/);
    expect([...media.matchAll(/lifecycle_rule \{/g)]).toHaveLength(1);
    expect([...media.matchAll(/type = "Delete"/g)]).toHaveLength(1);
  });
});

describe("what the environment starts the image with", () => {
  test("the API and the loops get every setting the API asks for, under its own names", async () => {
    const run = await file("run.tf");
    const names = [...namesIn(run, "app_settings"), ...namesIn(run, "app_secrets")].toSorted();
    expect(names).toEqual([
      "AUTH_SECRET",
      "DATABASE_URL",
      "PUBLIC_URL",
      "TINBOX_MEDIA_BUCKET",
      "TINBOX_MEDIA_ROOT",
      "TINBOX_SECRET_KEY",
    ]);
    const env = Object.fromEntries(names.map((name) => [name, EXAMPLE[name]]));
    // The image itself adds where the web app and the analyser are, and which commit it is.
    expect(readConfig(env)).toMatchObject({
      PORT: 8080,
      TINBOX_MEDIA_ROOT: "/media",
      TINBOX_MEDIA_BUCKET: "tinbox-test-4711-tinbox-media",
    });
    // The bucket is the one mounted at the media root, under the name the module gives it.
    expect(run).toContain("TINBOX_MEDIA_BUCKET = google_storage_bucket.media.name");
    expect(await file("media.tf")).toContain('name                        = "${var.project_id}-${var.name}-media"');
    // Everything but the bucket is asked for: on a disk there is none.
    for (const name of names.filter((one) => one !== "TINBOX_MEDIA_BUCKET")) {
      const { [name]: _left, ...without } = env;
      expect(() => readConfig(without)).toThrow(name);
    }
  });

  test("what is a secret is read from Secret Manager, and never written into the code", async () => {
    const run = await file("run.tf");
    expect(namesIn(run, "app_settings").toSorted()).toEqual(["PUBLIC_URL", "TINBOX_MEDIA_BUCKET", "TINBOX_MEDIA_ROOT"]);
    const everything = (await Promise.all(["main.tf", "database.tf", "secrets.tf", "run.tf"].map(file))).join("\n");
    // A secret's value only ever comes from an ephemeral value, into a write-only argument.
    expect(everything).not.toMatch(/\n\s*secret_data\s*=/);
    expect(everything).not.toMatch(/\n\s*password\s*=/);
    expect(everything).not.toContain('resource "random_password"');
    expect([...everything.matchAll(/secret_data_wo\s+=/g)]).toHaveLength(5);
    expect([...everything.matchAll(/password_wo\s+=/g)]).toHaveLength(1);
  });

  test("the release gets the owner's address and the services' own, and the services never the owner's", async () => {
    const run = await file("run.tf");
    expect(namesIn(run, "release_secrets")).toEqual(["DATABASE_OWNER_URL", "DATABASE_URL"]);
    const secrets = await file("secrets.tf");
    expect(secrets).toContain('app_reads     = toset(["database-url", "auth-secret", "secret-key"])');
    expect(secrets).toContain('release_reads = toset(["database-owner-url", "database-url"])');
  });

  test("the database's addresses are of the form the release and the services take", async () => {
    const secrets = await file("secrets.tf");
    const main = await file("main.tf");
    // The templates this test's examples are made after: if one changes, so must the example.
    expect(secrets).toContain(
      '"postgres://tinbox_login:${ephemeral.random_password.database_login.result}@${local.database_at}"',
    );
    expect(secrets).toContain(
      '"postgres://${google_sql_user.owner.name}:${ephemeral.random_password.database_owner.result}@${local.database_at}"',
    );
    expect(main).toContain(
      'database_at     = "localhost/${google_sql_database.main.name}?host=${local.database_socket}"',
    );
    expect(main).toContain('database_socket = "/cloudsql/${google_sql_database_instance.main.connection_name}"');
    expect(await file("database.tf")).toContain('name                = "tinbox_owner"');

    // The release makes the services' role from their own address: it must name a role and a
    // password the release takes (packages/db/src/login-role.ts), which letters and digits are.
    expect(loginRoleOf(DATABASE_URL)).toEqual({ name: "tinbox_login", password: PASSWORD });
    expect(loginRoleOf(DATABASE_OWNER_URL).name).toBe("tinbox_owner");
    const address = new URL(DATABASE_URL);
    expect(address.pathname).toBe("/tinbox");
    expect(address.searchParams.get("host")).toBe(SOCKET);
    for (const name of ["database_owner", "database_login"]) {
      expect(secrets).toMatch(
        new RegExp(`ephemeral "random_password" "${name}" \\{\\n  length  = 40\\n  special = false\\n\\}`),
      );
    }
  });

  test("the sealing key is 32 bytes in base64, and the sign-in secret long enough", async () => {
    const secrets = await file("secrets.tf");
    expect(secrets).toMatch(
      /ephemeral "random_password" "sealing_key" \{\n {2}length {2}= 32\n {2}special = false\n\}/,
    );
    expect(secrets).toContain("base64encode(ephemeral.random_password.sealing_key.result)");
    expect(secrets).toMatch(/ephemeral "random_password" "auth" \{\n {2}length {2}= 64\n/);
    // What such a key is to the API: 32 letters and digits, in base64.
    const tokens = await createBoxTokens(EXAMPLE["TINBOX_SECRET_KEY"] ?? "");
    expect(tokens).toBeDefined();
    const short = createBoxTokens(Buffer.from(PASSWORD.slice(0, 31)).toString("base64")).then(
      () => null,
      (error: unknown) => error,
    );
    expect(await short).toBeInstanceOf(Error);
  });
});

/** The names in a map of the module's locals that is there only with a gate, as `name = var.gate ? tomap({` ... `}) : tomap({})`. */
function gateNamesIn(source: string, map: string): string[] {
  const body = new RegExp(`\\n  ${map} = var\\.gate \\? tomap\\(\\{\\n([^}]*)\\n  \\}\\) : tomap\\(\\{\\}\\)`).exec(
    source,
  )?.[1];
  if (body === undefined) throw new Error(`no map ${map}`);
  return body.split("\n").map((line) => line.trim().split(/\s+/)[0] ?? "");
}

describe("the website's waitlist", () => {
  test("the API is told where the website is, under the name it reads, only where one is set", async () => {
    const run = await file("run.tf");
    expect(run).toContain(
      "site_settings = var.site_url == null ? tomap({}) : tomap({\n    TINBOX_SITE_URL = var.site_url\n  })",
    );
    const testEnv = await readFile(new URL("../../envs/test/main.tf", import.meta.url), "utf8");
    expect(testEnv).toContain('site_url = "https://tinboxradio.com"');
  });
});

describe("the gate into boxes", () => {
  const SSH_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHk2b3BmZ2Zhc2RmYXNkZmFzZGZhc2RmYXNkZmFzZGZh support@dune";

  test("the API is told where the gate is, its token and who may log in, under the names it reads", async () => {
    const run = await file("run.tf");
    expect(gateNamesIn(run, "gate_settings").toSorted()).toEqual(["TINBOX_GATE_ENDPOINT", "TINBOX_SUPPORT_SSH_KEYS"]);
    expect(gateNamesIn(run, "gate_secrets")).toEqual(["TINBOX_GATE_TOKEN"]);
    // Only the API's service has them: the loops and the release do not let a gate in.
    expect([...run.matchAll(/for_each = merge\([^)]*local\.gate_settings/g)]).toHaveLength(1);
    expect([...run.matchAll(/for_each = merge\([^)]*local\.gate_secrets/g)]).toHaveLength(1);
    expect(run).toContain('TINBOX_SUPPORT_SSH_KEYS = join("\\n", var.support_ssh_keys)');

    // What the module makes of them is what the API takes: the endpoint from the fixed address
    // and WireGuard's port, a token of 48 letters and digits, the keys one a line.
    const gate = await file("gate.tf");
    expect(gate).toContain(
      'gate_endpoint = var.gate ? "${google_compute_address.gate[0].address}:${local.gate_port}" : null',
    );
    expect(gate).toMatch(/gate_port\s+= 51820\n/);
    expect(
      (await file("secrets.tf")).match(
        /ephemeral "random_password" "gate_token" \{\n {2}length {2}= (\d+)\n {2}special = false\n\}/,
      )?.[1],
    ).toBe("48");
    const config = readConfig({
      ...EXAMPLE,
      TINBOX_GATE_ENDPOINT: "34.76.1.2:51820",
      TINBOX_GATE_TOKEN: PASSWORD.slice(0, 24) + PASSWORD.slice(0, 24),
      TINBOX_SUPPORT_SSH_KEYS: [SSH_KEY, SSH_KEY.replace("support@dune", "night")].join("\n"),
    });
    expect(config.TINBOX_GATE_ENDPOINT).toBe("34.76.1.2:51820");
    expect(config.TINBOX_SUPPORT_SSH_KEYS).toHaveLength(2);
    // No keys at all is what a gate starts with: the API takes it, and no box opens its SSH.
    expect(readConfig({ ...EXAMPLE, TINBOX_SUPPORT_SSH_KEYS: "" }).TINBOX_SUPPORT_SSH_KEYS).toEqual([]);
  });

  test("the module's rule for a key is the API's", async () => {
    const variables = await file("variables.tf");
    const pattern = /can\(regex\("(.*)", key\)\)/.exec(variables)?.[1];
    expect(pattern).toBeDefined();
    // An HCL string: each \\ stands for one backslash.
    const theModules = new RegExp((pattern ?? "").replaceAll("\\\\", "\\"));
    // RE2 (OpenTofu's regex) refuses a count above 1000, and so every key: none may stand here.
    for (const count of (pattern ?? "").matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
      expect(Number(count[2] || count[1])).toBeLessThanOrEqual(1000);
    }
    expect(variables).toContain("length(key) <= 1600 && can(regex(");
    for (const key of [
      SSH_KEY,
      "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ== x",
      "ssh-ed25519 AAAA bad",
      "ssh-dss AAAAB3NzaC1kc3MAAACBAP== old",
      `${SSH_KEY} more`,
    ]) {
      const theApis = (() => {
        try {
          return readConfig({ ...EXAMPLE, TINBOX_SUPPORT_SSH_KEYS: key }).TINBOX_SUPPORT_SSH_KEYS.length === 1;
        } catch {
          return false;
        }
      })();
      expect({ key, module: theModules.test(key) }).toEqual({ key, module: theApis });
    }
  });

  test("the gate is reached by boxes on WireGuard's port and by people through Google's door alone", async () => {
    const gate = await file("gate.tf");
    const rules = [...gate.matchAll(/resource "google_compute_firewall" "(\w+)" \{([^]*?)\n\}/g)];
    expect(rules.map((rule) => rule[1])).toEqual(["gate_tunnels", "gate_people"]);
    const [tunnels, people] = rules.map((rule) => rule[2] ?? "");
    expect(tunnels).toContain('protocol = "udp"');
    expect(tunnels).toContain("ports    = [tostring(local.gate_port)]");
    expect(people).toContain("source_ranges = local.iap_ranges");
    expect(people).toContain('ports    = ["22"]');
    expect(gate).toContain('iap_ranges = ["35.235.240.0/20"]');
    // People log in as who they are in the project, never by a key in metadata.
    expect(gate).toContain('enable-oslogin = "TRUE"');
    // The token reaches the gate by its name only; its value is read from Secret Manager.
    expect(gate).toContain("tinbox-gate-token = google_secret_manager_secret.gate_token[0].id");
    const secrets = await file("secrets.tf");
    expect(secrets).toContain("for_each = var.gate ? toset([local.app_account, local.gate_account]) : toset([])");
  });

  test("the gate's script lets no box reach another, and takes only what a box line may be", async () => {
    const script = await file("gate-start.sh");
    expect(script).toContain("net.ipv4.ip_forward = 0");
    expect(script).toContain("net.ipv6.conf.all.forwarding = 0");
    // Each box is let in from its own address alone.
    expect(script).toContain("AllowedIPs = %s/128");
    // The tunnel's addresses are the API's.
    const access = await readFile(join(import.meta.dir, "../../../apps/api/src/services/access.ts"), "utf8");
    expect(access).toContain("fd5b:1f0e:7a3c");
    expect(script).toContain("GATE_ADDRESS=fd5b:1f0e:7a3c::1");
    // The token never stands on a command line.
    expect(script).toContain("curl -fsS --max-time 20 -K -");
    expect(script).not.toMatch(/-H "Authorization: Bearer \$token"/);
  });
});

/** The names in a map of the module's locals that is there only with a sender, as `name = var.mail_from == null ? tomap({}) : tomap({` ... `})`. */
function mailNamesIn(source: string, map: string): string[] {
  const body = new RegExp(
    `\\n  ${map} = var\\.mail_from == null \\? tomap\\(\\{\\}\\) : tomap\\(\\{\\n([^}]*)\\n  \\}\\)`,
  ).exec(source)?.[1];
  if (body === undefined) throw new Error(`no map ${map}`);
  return body.split("\n").map((line) => line.trim().split(/\s+/)[0] ?? "");
}

describe("real mail through Resend", () => {
  const KEY = "re_abcdefgh_12345678";

  test("with a sender, the API, the loops and the operator's job get both settings, under the names the API reads", async () => {
    const run = await file("run.tf");
    expect(mailNamesIn(run, "mail_settings")).toEqual(["TINBOX_MAIL_FROM"]);
    expect(mailNamesIn(run, "mail_secrets")).toEqual(["RESEND_API_KEY"]);
    expect(run).toContain("TINBOX_MAIL_FROM = var.mail_from");
    expect(run).toContain("RESEND_API_KEY = google_secret_manager_secret.resend_api_key.secret_id");
    // All three containers that start the API's code send mail: the service, the loops, the operator.
    expect([...run.matchAll(/merge\(local\.app_settings, local\.mail_settings[,)]/g)]).toHaveLength(3);
    expect([...run.matchAll(/merge\(local\.app_secrets, local\.mail_secrets[,)]/g)]).toHaveLength(3);
    expect(run).not.toMatch(/for_each = local\.app_(settings|secrets)\n/);
    // None of them starts before it may read the key.
    expect([...run.matchAll(/google_secret_manager_secret_iam_member\.resend_api_key,/g)]).toHaveLength(3);
    const config = readConfig({ ...EXAMPLE, TINBOX_MAIL_FROM: "Tinbox <alerts@tinbox.example>", RESEND_API_KEY: KEY });
    expect(config.TINBOX_MAIL_FROM).toBe("Tinbox <alerts@tinbox.example>");
  });

  test("the key is put in by a person, never made or held by OpenTofu, and only the app's account reads it", async () => {
    const secrets = await file("secrets.tf");
    expect(secrets).toContain('secret_id = "${var.name}-resend-api-key"');
    expect(secrets).not.toMatch(/google_secret_manager_secret_version" "resend/);
    expect(secrets).toMatch(
      /resource "google_secret_manager_secret_iam_member" "resend_api_key" \{[^}]*member\s+= "serviceAccount:\$\{local\.app_account\}"/,
    );
    expect(await readFile(join(import.meta.dir, "../../README.md"), "utf8")).toContain(
      "gcloud secrets versions add tinbox-resend-api-key",
    );
  });

  test("the module's rule for a sender is the API's", async () => {
    const variables = await file("variables.tf");
    const pattern = /var\.mail_from == null \|\| can\(regex\("(.*)", var\.mail_from\)\)/.exec(variables)?.[1];
    expect(pattern).toBeDefined();
    const theModules = new RegExp((pattern ?? "").replaceAll("\\\\", "\\"));
    for (const from of [
      "alerts@tinbox.example",
      "Tinbox <alerts@tinbox.example>",
      "Radio Beach alerts <a.b@mail.tinbox.example>",
      "Tinbox",
      "<alerts@tinbox.example>",
      "Tinbox alerts@tinbox.example",
      "a@b",
      "",
    ]) {
      const theApis = (() => {
        try {
          return readConfig({ ...EXAMPLE, TINBOX_MAIL_FROM: from, RESEND_API_KEY: KEY }).TINBOX_MAIL_FROM === from;
        } catch {
          return false;
        }
      })();
      expect({ from, module: theModules.test(from) }).toEqual({ from, module: theApis });
    }
  });
});
