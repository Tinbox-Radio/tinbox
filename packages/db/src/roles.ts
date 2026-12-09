import { pgRole } from "drizzle-orm/pg-core";

/**
 * Two group roles (created by migration 0000, never by drizzle-kit):
 *
 * - tinbox_app: what every request runs as. Row-level security only shows it the rows of the
 *   organisation named in the transaction setting `tinbox.org_id`; with no setting it sees nothing.
 * - tinbox_system: sees every organisation. Only reachable through Db.withSystem(), for the few
 *   jobs that have no organisation yet (sign-in, a box presenting its key, fan-out over stations).
 *
 * Services log in with a role that is a member of tinbox_app and may SET ROLE tinbox_system.
 */
export const APP_ROLE = "tinbox_app";
export const SYSTEM_ROLE = "tinbox_system";

export const appRole = pgRole(APP_ROLE).existing();
export const systemRole = pgRole(SYSTEM_ROLE).existing();

/** The transaction setting that names the caller's organisation. */
export const ORG_SETTING = "tinbox.org_id";
