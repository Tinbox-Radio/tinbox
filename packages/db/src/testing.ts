/**
 * Test support: a real Postgres database per test file, made in milliseconds from a migrated
 * template. Tests talk to it as the restricted login role, so row-level security is always on.
 *
 * Needs a Postgres 18 server: `docker compose up -d db` locally, a service container in CI.
 * TINBOX_TEST_DATABASE_URL names a superuser connection (default: the compose file's).
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { createDb, type Db } from "./client.ts";
import { migrationsHash, runMigrations } from "./migrate.ts";
import { APP_ROLE, SYSTEM_ROLE } from "./roles.ts";

const DEFAULT_ADMIN_URL = "postgres://postgres:postgres@127.0.0.1:5432/postgres";
const TEST_LOGIN = "tinbox_test_login";
const TEMPLATE_PREFIX = "tinbox_tpl_";
const DATABASE_PREFIX = "tinbox_test_";
/** A test database left behind by a crashed run is dropped after this long. */
const STALE_AFTER_SECONDS = 3600;
/** Any constant: one advisory lock so parallel runs build the template once. */
const TEMPLATE_LOCK = 1981_12_09;

export interface TestDatabase {
  /** Connected as the restricted login role. */
  db: Db;
  /** Connection string of the restricted login role. */
  url: string;
  /** Connection string of the superuser to this database: for what only the schema's owner does. */
  ownerUrl: string;
  /** Runs SQL as the superuser, past row-level security: for arranging and checking tests only. */
  admin(text: string, values?: unknown[]): Promise<Record<string, unknown>[]>;
  /** Closes connections and drops the database. Call in afterAll. */
  dispose(): Promise<void>;
}

function adminUrl(): string {
  return process.env["TINBOX_TEST_DATABASE_URL"] ?? DEFAULT_ADMIN_URL;
}

function withDatabase(url: string, database: string, user?: { name: string; password: string }): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  if (user) {
    parsed.username = user.name;
    parsed.password = user.password;
  }
  return parsed.href;
}

async function withClient<T>(url: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url, application_name: "tinbox-test-admin" });
  try {
    await client.connect();
  } catch (cause) {
    throw new Error(
      `No Postgres at ${new URL(url).host}. Start one with \`docker compose up -d db\` or set TINBOX_TEST_DATABASE_URL.`,
      { cause },
    );
  }
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function databaseNames(client: Client, prefix: string): Promise<string[]> {
  const result = await client.query<{ datname: string }>("select datname from pg_database where datname like $1", [
    `${prefix}%`,
  ]);
  return result.rows.map((row) => row.datname);
}

async function ensureTemplate(server: Client, template: string): Promise<void> {
  await server.query("select pg_advisory_lock($1)", [TEMPLATE_LOCK]);
  try {
    const existing = await databaseNames(server, TEMPLATE_PREFIX);
    if (!existing.includes(template)) {
      // Build under another name and rename at the end, so a half-migrated template is never used.
      const building = `${template}_building`;
      await server.query(`drop database if exists ${building} with (force)`);
      await server.query(`create database ${building}`);
      await runMigrations(withDatabase(adminUrl(), building));
      await server.query(`alter database ${building} rename to ${template}`);
    }
    await server.query(
      `do $$ begin
         if not exists (select from pg_roles where rolname = '${TEST_LOGIN}') then
           create role ${TEST_LOGIN} login password '${TEST_LOGIN}';
         end if;
       end $$`,
    );
    await server.query(`grant ${APP_ROLE} to ${TEST_LOGIN}`);
    await server.query(`grant ${SYSTEM_ROLE} to ${TEST_LOGIN} with inherit false, set true`);
    for (const old of existing) {
      // Templates of other migration sets; one may be in use by another checkout, so failing is fine.
      if (old !== template) await server.query(`drop database if exists ${old}`).catch(() => undefined);
    }
  } finally {
    await server.query("select pg_advisory_unlock($1)", [TEMPLATE_LOCK]);
  }
}

async function dropStale(server: Client, nowSeconds: number): Promise<void> {
  for (const name of await databaseNames(server, DATABASE_PREFIX)) {
    const created = Number(name.slice(DATABASE_PREFIX.length).split("_")[0]);
    if (Number.isFinite(created) && nowSeconds - created > STALE_AFTER_SECONDS) {
      await server.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
    }
  }
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const template = `${TEMPLATE_PREFIX}${migrationsHash()}`;
  const name = `${DATABASE_PREFIX}${nowSeconds}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;

  await withClient(adminUrl(), async (server) => {
    await ensureTemplate(server, template);
    await dropStale(server, nowSeconds);
    await server.query(`create database ${name} template ${template}`);
  });

  const url = withDatabase(adminUrl(), name, { name: TEST_LOGIN, password: TEST_LOGIN });
  const db = createDb({ connectionString: url, maxConnections: 4 });
  const adminClient = new Client({ connectionString: withDatabase(adminUrl(), name) });
  await adminClient.connect();

  return {
    db,
    url,
    ownerUrl: withDatabase(adminUrl(), name),
    async admin(text, values) {
      const result = await adminClient.query<Record<string, unknown>>(text, values);
      return result.rows;
    },
    async dispose() {
      await db.close();
      await adminClient.end();
      await withClient(adminUrl(), (server) => server.query(`drop database if exists ${name} with (force)`));
    },
  };
}

/**
 * The database's own message for a query that must fail. Drizzle wraps the driver's error
 * (and lists the query's parameters in its message), keeping the original as the cause.
 */
export async function databaseError(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    let innermost: unknown = error;
    while (innermost instanceof Error && innermost.cause instanceof Error) innermost = innermost.cause;
    return innermost instanceof Error ? innermost.message : String(innermost);
  }
  throw new Error("expected the query to fail, but it succeeded");
}
