import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { isId } from "./ids.ts";
import { APP_ROLE, ORG_SETTING, SYSTEM_ROLE } from "./roles.ts";
import * as schema from "./schema/index.ts";

/** A Drizzle handle over the whole schema. Only code in this package and Better Auth hold one. */
export type Orm = NodePgDatabase<typeof schema>;

/** A transaction handle: the only way to query. It carries the caller's organisation. */
export type Tx = Parameters<Parameters<Orm["transaction"]>[0]>[0];

/**
 * Why code may look across organisations. Adding a reason is a reviewed change:
 * - `sign-in`: finding a user's organisations before one is chosen
 * - `box-sign-in`: a box presents its key before its station is known
 * - `fan-out`: a timed job that visits every station
 * - `invitation`: opening an invitation by its token, before the invitee belongs anywhere
 * - `provisioning`: an operator creating an organisation
 * - `systems`: the systems released for boxes, which belong to no organisation
 */
export type SystemReason =
  | "sign-in"
  | "box-sign-in"
  | "box-access"
  | "gate"
  | "fan-out"
  | "invitation"
  | "provisioning"
  | "systems"
  | "waitlist";

export interface DbOptions {
  /** Connection string of a login role that is a member of tinbox_app (never the owner or a superuser). */
  connectionString: string;
  /** Most connections held at once. */
  maxConnections?: number;
  /** Called when an idle connection fails; the pool replaces it. */
  onError?: (error: Error) => void;
}

export interface Db {
  /** Runs `fn` in a transaction that only sees the given organisation's rows. */
  withOrg<T>(orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Runs `fn` in a transaction that sees every organisation. Say why. */
  withSystem<T>(reason: SystemReason, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /**
   * A handle whose every query runs as tinbox_system, for a library that sends its own queries.
   * Better Auth is the one user: it alone reads and writes the sign-in tables.
   */
  systemHandle(reason: "sign-in"): Orm;
  /** Throws unless the login role is one that row-level security applies to. Call at start-up. */
  verifyRole(): Promise<void>;
  /** Closes every connection. The caller that made the Db owns this. */
  close(): Promise<void>;
}

export function createDb(options: DbOptions): Db {
  const pool = new Pool({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
    application_name: "tinbox",
  });
  const onError = options.onError ?? ((error: Error) => console.error("tinbox db: idle connection failed", error));
  pool.on("error", onError);
  const orm = drizzle(pool, { schema });

  // Made on first use: a small second pool whose connections start as tinbox_system.
  let systemPool: Pool | undefined;
  let systemOrm: Orm | undefined;
  const openSystemPool = (): Pool => {
    systemPool ??= new Pool({
      connectionString: options.connectionString,
      max: 4,
      application_name: "tinbox-system",
      options: `-c role=${SYSTEM_ROLE}`,
    }).on("error", onError);
    return systemPool;
  };

  return {
    withOrg(orgId, fn) {
      if (!isId("org", orgId)) return Promise.reject(new TypeError("withOrg needs an organisation id"));
      return orm.transaction(async (tx) => {
        // Transaction-local: the setting is gone at commit or rollback, so a pooled connection never keeps it.
        await tx.execute(sql`select set_config(${ORG_SETTING}, ${orgId}, true)`);
        return fn(tx);
      });
    },

    withSystem(reason, fn) {
      return orm.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${SYSTEM_ROLE}`));
        await tx.execute(sql`select set_config('tinbox.system_reason', ${reason}, true)`);
        return fn(tx);
      });
    },

    systemHandle() {
      systemOrm ??= drizzle(openSystemPool(), { schema });
      return systemOrm;
    },

    async verifyRole() {
      const result = await pool.query<{
        superuser: boolean;
        bypass: boolean;
        app: boolean;
        system: boolean;
        owned: number;
      }>(
        `select r.rolsuper as superuser,
                r.rolbypassrls as bypass,
                pg_has_role(current_user, $1, 'USAGE') as app,
                pg_has_role(current_user, $2, 'SET') as system,
                (select count(*)::int from pg_class c
                  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
                    and pg_get_userbyid(c.relowner) = current_user) as owned
           from pg_roles r where r.rolname = current_user`,
        [APP_ROLE, SYSTEM_ROLE],
      );
      const row = result.rows[0];
      if (!row) throw new Error("tinbox db: cannot read the login role");
      const problems = [
        row.superuser ? "it is a superuser" : null,
        row.bypass ? "it bypasses row-level security" : null,
        row.owned > 0 ? "it owns tables (owners skip row-level security)" : null,
        row.app ? null : `it is not a member of ${APP_ROLE}`,
        row.system ? null : `it may not SET ROLE ${SYSTEM_ROLE}`,
      ].filter((problem) => problem !== null);
      if (problems.length > 0) {
        throw new Error(`tinbox db: the login role cannot be used: ${problems.join("; ")}`);
      }
    },

    async close() {
      pool.off("error", onError);
      systemPool?.off("error", onError);
      await Promise.all([pool.end(), systemPool?.end()]);
      systemPool = undefined;
      systemOrm = undefined;
    },
  };
}

/** The Postgres error behind a failed query, if there is one. Drizzle wraps it as the cause. */
export function postgresError(error: unknown): { code: string; constraint: string | undefined } | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    const code: unknown = "code" in current ? current.code : undefined;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      const constraint: unknown = "constraint" in current ? current.constraint : undefined;
      return { code, constraint: typeof constraint === "string" ? constraint : undefined };
    }
    current = current.cause;
  }
  return undefined;
}

/** A row with the same unique key exists already (SQLSTATE 23505). */
export const isUniqueViolation = (error: unknown): boolean => postgresError(error)?.code === "23505";

/** A foreign key points at a row that does not exist (SQLSTATE 23503). */
export const isForeignKeyViolation = (error: unknown): boolean => postgresError(error)?.code === "23503";

/**
 * Runs the steps one after another. A transaction has one connection, which takes one query at a
 * time: writes in a loop go through here, never through Promise.all.
 */
export async function inOrder(steps: readonly (() => Promise<unknown>)[]): Promise<void> {
  await steps.reduce<Promise<unknown>>((done, step) => done.then(step), Promise.resolve());
}
