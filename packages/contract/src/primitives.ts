import { z } from "zod";

/**
 * Contract rules (keep typify happy, see CLAUDE.md):
 * - Objects are strict (no unknown keys) and every field is explicit.
 * - Unions are discriminated on a literal `kind` field; no free-form anyOf.
 * - Every exported schema is registered with an id; that id becomes the Rust type name.
 * - Times are RFC 3339 UTC strings; durations are integer milliseconds.
 */

export const Sha256 = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .meta({ id: "Sha256", description: "Lower-case hex SHA-256 of a file's bytes; also its storage name." });

export const BoxId = z
  .string()
  .regex(/^box_[0-9a-z]{20,32}$/)
  .meta({ id: "BoxId", description: "A playout box's id, assigned at enrolment." });

export const Timestamp = z.iso.datetime({ offset: false }).meta({ id: "Timestamp", description: "RFC 3339 UTC time." });

export const LocalDate = z.iso
  .date()
  .meta({ id: "LocalDate", description: "A broadcast day at the station, YYYY-MM-DD." });

export const Seq = z
  .int()
  .min(1)
  .max(Number.MAX_SAFE_INTEGER)
  .meta({ id: "Seq", description: "Outbox sequence number, strictly increasing per box." });
