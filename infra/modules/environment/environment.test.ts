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
    expect([...everything.matchAll(/secret_data_wo\s+=/g)]).toHaveLength(4);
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
