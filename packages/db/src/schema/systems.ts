import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text } from "drizzle-orm/pg-core";
import { systemOnlyPolicies } from "../tenancy.ts";
import { timestamptz } from "./columns.ts";

/**
 * The systems boxes can be given: one row per signed bundle that was released, the same for every
 * organisation. The bundle is a file in the media store under `systems` (see @tinbox/media), named
 * by its SHA-256 like every other file. A box is offered the newest one that is not withdrawn and
 * not the one it runs. Only tinbox_system reads and writes it: a request never does.
 */
export const systemRelease = pgTable(
  "system_release",
  {
    /** As the disk names itself (IMAGE_VERSION), and as a box says it started it. */
    version: text("version").primaryKey(),
    /** RAUC's `compatible`: the kind of machine the bundle is for. */
    compatible: text("compatible").notNull(),
    sha256: text("sha256").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    releasedAt: timestamptz("released_at").notNull(),
    /** Set when nothing more may be given this system; boxes that run it keep it. */
    withdrawnAt: timestamptz("withdrawn_at"),
  },
  (t) => [
    check("system_release_sha256", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("system_release_bytes", sql`${t.bytes} > 0`),
    check("system_release_version", sql`${t.version} ~ '^[0-9a-z][0-9a-z.~_-]{0,63}$'`),
    index("system_release_newest_idx").on(t.compatible, t.releasedAt),
    ...systemOnlyPolicies(),
  ],
);

/**
 * The gate: the machine of Tinbox's own that every box keeps a WireGuard tunnel open to, and
 * through which the people who look after boxes reach them (`/gate/v1`). One row at most, the
 * key the gate last told; a gate made anew tells a new one, and boxes take it at their next ask.
 * Like the systems, it belongs to no organisation.
 */
export const gate = pgTable(
  "gate",
  {
    /** Always `gate`: there is one. */
    id: text("id").primaryKey(),
    publicKey: text("public_key").notNull(),
    /** The last time the gate asked for its boxes. */
    seenAt: timestamptz("seen_at").notNull(),
  },
  (t) => [
    check("gate_one", sql`${t.id} = 'gate'`),
    check("gate_public_key_form", sql`${t.publicKey} ~ '^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$'`),
    ...systemOnlyPolicies(),
  ],
);
