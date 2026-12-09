import { inOrder, type Db, type Tx } from "@tinbox/db";
import { importLink } from "@tinbox/db/schema";
import { and, eq, sql } from "drizzle-orm";

/** What the library import and the programming import share: links, notes, tallies. */

/** The `source` of every import link this importer writes. */
export const SOURCE = "caliope";

export interface Tally {
  created: number;
  updated: number;
  unchanged: number;
}

export interface NoteOf<Code extends string> {
  code: Code;
  count: number;
  /** A few of the things concerned, in words a person can find them by. */
  examples: string[];
}

const EXAMPLES_PER_NOTE = 5;
const CHUNK = 500;

export const tally = (): Tally => ({ created: 0, updated: 0, unchanged: 0 });

export function chunks<T>(rows: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < rows.length; start += size) out.push(rows.slice(start, start + size));
  return out;
}

/** Reads rows for many keys in chunks, one query after another: a transaction has one connection. */
export async function readInChunks<Key, Row>(
  keys: readonly Key[],
  read: (part: Key[]) => Promise<Row[]>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (const part of chunks(keys)) {
    // oxlint-disable-next-line no-await-in-loop
    rows.push(...(await read(part)));
  }
  return rows;
}

export class Notes<Code extends string> {
  readonly #byCode = new Map<Code, NoteOf<Code>>();

  add(code: Code, example?: string, count = 1): void {
    const note = this.#byCode.get(code) ?? { code, count: 0, examples: [] };
    note.count += count;
    if (example !== undefined && note.examples.length < EXAMPLES_PER_NOTE) note.examples.push(example);
    this.#byCode.set(code, note);
  }

  list(): NoteOf<Code>[] {
    return [...this.#byCode.values()];
  }
}

export type LinkKind =
  | "category"
  | "day_part"
  | "attribute"
  | "attribute_value"
  | "item"
  | "feed"
  | "break_type"
  | "clock"
  | "day_template"
  | "sector"
  | "advertiser"
  | "campaign"
  | "campaign_rule";

interface Link {
  entityId: string;
  data: unknown;
}

/**
 * What earlier runs brought in: for each kind, the old system's id to the Tinbox row. Each old
 * database has its own `source`, because its ids are its own: Caliope OnAir and OnAir Spots both
 * count from 1.
 */
export class Links {
  readonly #known = new Map<string, Link>();
  readonly #changed = new Map<string, typeof importLink.$inferInsert>();

  constructor(
    private readonly orgId: string,
    private readonly now: Date,
    private readonly source: string = SOURCE,
  ) {}

  static async load(tx: Tx, orgId: string, now: Date, source: string = SOURCE): Promise<Links> {
    const links = new Links(orgId, now, source);
    const rows = await tx
      .select({ kind: importLink.kind, ref: importLink.ref, entityId: importLink.entityId, data: importLink.data })
      .from(importLink)
      .where(and(eq(importLink.orgId, orgId), eq(importLink.source, source)));
    for (const row of rows) links.#known.set(`${row.kind}:${row.ref}`, { entityId: row.entityId, data: row.data });
    return links;
  }

  get(kind: LinkKind, ref: number | string): Link | undefined {
    return this.#known.get(`${kind}:${ref}`);
  }

  /** Every link of a kind, as old id (text) to Tinbox id. */
  ofKind(kind: LinkKind): Map<string, string> {
    const prefix = `${kind}:`;
    const found = new Map<string, string>();
    for (const [key, link] of this.#known) {
      if (key.startsWith(prefix)) found.set(key.slice(prefix.length), link.entityId);
    }
    return found;
  }

  /** The Tinbox ids that links of a kind point at. */
  entities(kind: LinkKind): Set<string> {
    const prefix = `${kind}:`;
    const found = new Set<string>();
    for (const [key, link] of this.#known) {
      if (key.startsWith(prefix)) found.add(link.entityId);
    }
    return found;
  }

  /** Records the link if it is new or changed; written by save(). */
  set(kind: LinkKind, ref: number | string, entityId: string, data: Record<string, number | null> | null = null): void {
    const key = `${kind}:${ref}`;
    const known = this.#known.get(key);
    if (known?.entityId === entityId && JSON.stringify(sorted(known.data)) === JSON.stringify(sorted(data))) return;
    this.#known.set(key, { entityId, data });
    this.#changed.set(key, {
      orgId: this.orgId,
      source: this.source,
      kind,
      ref: String(ref),
      entityId,
      data,
      updatedAt: this.now,
    });
  }

  async save(tx: Tx): Promise<void> {
    await inOrder(
      chunks([...this.#changed.values()]).map(
        (rows) => () =>
          tx
            .insert(importLink)
            .values(rows)
            .onConflictDoUpdate({
              target: [importLink.orgId, importLink.source, importLink.kind, importLink.ref],
              set: {
                entityId: sql`excluded.entity_id`,
                data: sql`excluded.data`,
                updatedAt: sql`excluded.updated_at`,
              },
            }),
      ),
    );
  }
}

/** An object's entries in key order, so two objects with the same content compare equal as text. */
function sorted(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value ?? null;
  return Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Thrown inside the transaction of a dry run, so everything it did is rolled back. */
class DryRun extends Error {
  constructor() {
    super("dry run");
  }
}

/**
 * Runs an import in one transaction of the organisation: all of it or none. A dry run does
 * everything, keeps the report and rolls back.
 */
export async function inImport<Report>(
  db: Db,
  orgId: string,
  dryRun: boolean,
  run: (tx: Tx) => Promise<Report>,
): Promise<Report> {
  let finished: { report: Report } | undefined;
  try {
    return await db.withOrg(orgId, async (tx) => {
      const report = await run(tx);
      if (dryRun) {
        finished = { report };
        throw new DryRun();
      }
      return report;
    });
  } catch (error) {
    if (error instanceof DryRun && finished) return finished.report;
    throw error;
  }
}
