import { addDays, hoursOfDay, wallTime } from "@tinbox/scheduler";
import type { Db, Tx } from "@tinbox/db";
import { systemRelease } from "@tinbox/db/schema";
import type { SystemOffer } from "@tinbox/contract";
import { sha256OfFile, SYSTEMS, type MediaStore } from "@tinbox/media";
import { and, desc, eq, isNull } from "drizzle-orm";

/**
 * The systems released for boxes, and when a box takes one. A box that runs from a Tinbox disk is
 * offered the newest system that is not withdrawn, unless it runs that one already. It may fetch
 * the bundle at once; it installs it and starts again from it (about a minute off air) at the
 * moment `installMoment` gives.
 */

/** RAUC's `compatible` of every Tinbox disk there is (box/image/mkosi.extra/etc/rauc/system.conf). */
export const BOX_COMPATIBLE = "tinbox-box-amd64";

/** A system as a box is offered it. */
export interface Release {
  version: string;
  sha256: string;
  bytes: number;
  releasedAt: Date;
}

/**
 * When boxes restart into a new system by themselves. A person at the station can always choose
 * an earlier moment (Update in the web app); a box nobody updated waits this many days after the
 * release and then takes it at this hour of its station's night.
 */
export const BY_ITSELF = { afterDays: 7, atHour: 4 } as const;

/** The newest system boxes of this kind may be given, or null when there is none. */
export async function newestRelease(tx: Tx, compatible = BOX_COMPATIBLE): Promise<Release | null> {
  const [row] = await tx
    .select({
      version: systemRelease.version,
      sha256: systemRelease.sha256,
      bytes: systemRelease.bytes,
      releasedAt: systemRelease.releasedAt,
    })
    .from(systemRelease)
    .where(and(eq(systemRelease.compatible, compatible), isNull(systemRelease.withdrawnAt)))
    .orderBy(desc(systemRelease.releasedAt), desc(systemRelease.version))
    .limit(1);
  return row ?? null;
}

/** Whether a file is the bundle of a system that was released, withdrawn or not. */
export async function isSystemFile(tx: Tx, sha256: string): Promise<boolean> {
  const [row] = await tx
    .select({ version: systemRelease.version })
    .from(systemRelease)
    .where(eq(systemRelease.sha256, sha256))
    .limit(1);
  return row !== undefined;
}

/**
 * The first moment at or after `from` at which the station's wall clock shows the start of hour
 * `hour`. A day whose clocks skip that hour takes the first hour after it.
 */
export function nextHourAt(from: number, hour: number, timeZone: string): number {
  let day = wallTime(from, timeZone).day;
  for (let tries = 0; tries < 3; tries += 1) {
    const at = hoursOfDay(day, timeZone).find((one) => one.hour >= hour);
    if (at !== undefined && at.startsAt >= from) return at.startsAt;
    day = addDays(day, 1);
  }
  // Three days without such an hour is no calendar there is; the moment itself is then as good.
  return from;
}

/**
 * When a box takes a release: when a person asked for it, if they asked after it was released;
 * else at the station's night hour once the days of waiting are over.
 */
export function installMoment(released: Date, askedAt: Date | null, timeZone: string): Date {
  if (askedAt !== null && askedAt >= released) return askedAt;
  const waited = released.getTime() + BY_ITSELF.afterDays * 24 * 60 * 60 * 1000;
  return new Date(nextHourAt(waited, BY_ITSELF.atHour, timeZone));
}

/**
 * What a box is offered: nothing when it does not run from a Tinbox disk (it names no system) or
 * runs the newest one already.
 */
export function offerFor(
  newest: Release | null,
  box: { systemVersion: string | null; updateAskedAt: Date | null },
  timeZone: string,
): SystemOffer | null {
  if (newest === null || box.systemVersion === null || box.systemVersion === newest.version) return null;
  return {
    version: newest.version,
    file: { sha256: newest.sha256, sizeBytes: newest.bytes },
    installAt: installMoment(newest.releasedAt, box.updateAskedAt, timeZone).toISOString(),
  };
}

export class ReleaseError extends Error {
  constructor(
    readonly code: "version_taken" | "unknown_version",
    message: string,
  ) {
    super(message);
    this.name = "ReleaseError";
  }
}

/**
 * Makes a signed bundle a system boxes are offered: the file into the store, then its row. The
 * bundle was signed and tried by the Box release workflow; a box checks the signature itself
 * before it writes a byte. Releasing the same bundle under the same version again changes
 * nothing; another bundle under a version that is taken is refused.
 */
export async function releaseSystem(
  deps: { db: Db; store: MediaStore },
  bundle: { path: string; version: string; compatible?: string },
  now: Date,
): Promise<{ release: Release; added: boolean }> {
  const { sha256, bytes } = await sha256OfFile(bundle.path);
  await deps.store.put(SYSTEMS, sha256, bundle.path);
  return deps.db.withSystem("systems", async (tx) => {
    const [taken] = await tx.select().from(systemRelease).where(eq(systemRelease.version, bundle.version));
    if (taken !== undefined) {
      if (taken.sha256 !== sha256) {
        throw new ReleaseError("version_taken", `Version ${bundle.version} is another bundle already.`);
      }
      return { release: taken, added: false };
    }
    const release = { version: bundle.version, sha256, bytes, releasedAt: now };
    await tx.insert(systemRelease).values({ ...release, compatible: bundle.compatible ?? BOX_COMPATIBLE });
    return { release, added: true };
  });
}

/** Nothing more is given this system. Boxes that run it keep it; the one before is offered again. */
export async function withdrawSystem(db: Db, version: string, now: Date): Promise<void> {
  const done = await db.withSystem("systems", (tx) =>
    tx
      .update(systemRelease)
      .set({ withdrawnAt: now })
      .where(and(eq(systemRelease.version, version), isNull(systemRelease.withdrawnAt)))
      .returning({ version: systemRelease.version }),
  );
  if (done.length === 0) throw new ReleaseError("unknown_version", `No system ${version} that is still given.`);
}
