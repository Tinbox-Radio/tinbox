import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { Client } from "pg";
import { APP_ROLE, SYSTEM_ROLE } from "./roles.ts";

/**
 * The role services log in with, made by the role that owns the schema. It is a member of
 * tinbox_app, may SET ROLE tinbox_system and is nothing more: no owner, no superuser, and on a
 * managed Postgres not one of the provider's administrators either, which a role made through
 * the provider's own console or API would be.
 */
export interface LoginRole {
  name: string;
  password: string;
}

export class LoginRoleError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LoginRoleError";
  }
}

/** A plain name: what Postgres takes without quotes, and never one of its own or a provider's. */
const NAME = /^[a-z][a-z0-9_]{0,62}$/;
const NOT_OURS = /^(pg_|cloudsql|rds|azure|postgres$)/;
/**
 * Printable ASCII without a space: such a password is the same before and after the
 * normalisation (SASLprep) that a server applies, so the verifier made here is the server's own.
 */
const PASSWORD = /^[\x21-\x7E]{16,128}$/;

const ITERATIONS = 4096;

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

/**
 * What Postgres keeps of a password (SCRAM-SHA-256, RFC 5803), made here so that the password
 * itself is in no statement, and so in no log of statements.
 */
export function scramVerifier(password: string, salt: Uint8Array, iterations: number = ITERATIONS): string {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  return `SCRAM-SHA-256$${iterations}:${base64(salt)}$${base64(storedKey)}:${base64(serverKey)}`;
}

/** The name and password a connection string logs in with; a string without both is refused. */
export function loginRoleOf(connectionString: string): LoginRole {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch (cause) {
    throw new LoginRoleError("The login role's connection string is not an address.", { cause });
  }
  const name = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  if (name === "" || password === "") {
    throw new LoginRoleError("The login role's connection string names no role, or no password.");
  }
  return { name, password };
}

function check(role: LoginRole): void {
  if (!NAME.test(role.name) || NOT_OURS.test(role.name) || role.name === APP_ROLE || role.name === SYSTEM_ROLE) {
    throw new LoginRoleError(
      "The login role's name must be lower-case letters, digits and underscores, starting with a letter, and not a name Postgres or Tinbox keeps for itself.",
    );
  }
  if (!PASSWORD.test(role.password)) {
    throw new LoginRoleError("The login role's password must be 16 to 128 letters, digits and signs, without spaces.");
  }
}

/** Any constant: one advisory lock, so that two releases at once do not both make the role. */
const ROLE_LOCK = 1981_12_10;

/**
 * Makes the login role or brings it up to date: its password, and its two memberships. Safe to
 * run with every release. Connect as the role that owns the schema, after the migrations (which
 * make tinbox_app and tinbox_system).
 */
export async function ensureLoginRole(ownerConnectionString: string, role: LoginRole): Promise<"made" | "kept"> {
  check(role);
  const client = new Client({ connectionString: ownerConnectionString, application_name: "tinbox-login-role" });
  await client.connect();
  try {
    const who = await client.query<{ me: string }>("select current_user as me");
    if (who.rows[0]?.me === role.name) {
      throw new LoginRoleError(
        "The login role cannot be the role that owns the schema: owners skip row-level security.",
      );
    }
    // The name passed the pattern above, and the verifier holds base64, digits, `$` and `:` only.
    const name = client.escapeIdentifier(role.name);
    const verifier = client.escapeLiteral(scramVerifier(role.password, randomBytes(16)));
    await client.query("select pg_advisory_lock($1)", [ROLE_LOCK]);
    try {
      const known = await client.query("select 1 from pg_roles where rolname = $1", [role.name]);
      const made = known.rowCount === 0;
      await client.query(
        made ? `create role ${name} login password ${verifier}` : `alter role ${name} login password ${verifier}`,
      );
      await client.query(`grant ${APP_ROLE} to ${name}`);
      await client.query(`grant ${SYSTEM_ROLE} to ${name} with inherit false, set true`);
      return made ? "made" : "kept";
    } finally {
      await client.query("select pg_advisory_unlock($1)", [ROLE_LOCK]);
    }
  } finally {
    await client.end();
  }
}
