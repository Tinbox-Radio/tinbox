/**
 * Makes a signed bundle of a new system one that boxes are offered, or withdraws one:
 *
 *   DATABASE_URL=... TINBOX_MEDIA_ROOT=... bun apps/api/scripts/release-system.ts \
 *     --bundle tinbox-system-<version>.raucb --version <version>
 *   DATABASE_URL=... bun apps/api/scripts/release-system.ts --withdraw <version>
 *
 * The bundle is the one the Box release workflow signed and tried (box/image/README.md). Each box
 * that runs from a Tinbox disk is then offered it, fetches it, and takes it at its moment
 * (apps/api/src/services/systems.ts).
 */
import { parseArgs } from "node:util";
import { SystemVersion } from "@tinbox/contract";
import { createDb } from "@tinbox/db";
import { diskStore } from "@tinbox/media";
import { z } from "zod";
import { releaseSystem, withdrawSystem } from "../src/services/systems.ts";

const Args = z.union([
  z.object({ bundle: z.string().min(1), version: SystemVersion, withdraw: z.undefined() }),
  z.object({ withdraw: SystemVersion, bundle: z.undefined(), version: z.undefined() }),
]);
const Env = z.object({ DATABASE_URL: z.url(), TINBOX_MEDIA_ROOT: z.string().min(1).optional() });

const env = Env.safeParse(process.env);
const args = Args.safeParse(
  parseArgs({
    options: { bundle: { type: "string" }, version: { type: "string" }, withdraw: { type: "string" } },
  }).values,
);
if (!env.success || !args.success) {
  console.error("Usage: DATABASE_URL=... TINBOX_MEDIA_ROOT=... release-system.ts --bundle <file> --version <version>");
  console.error("       DATABASE_URL=... release-system.ts --withdraw <version>");
  process.exit(1);
}

const db = createDb({ connectionString: env.data.DATABASE_URL, maxConnections: 2 });
try {
  await db.verifyRole();
  if (args.data.withdraw !== undefined) {
    await withdrawSystem(db, args.data.withdraw, new Date());
    console.log(`System ${args.data.withdraw} is given to no box any more.`);
  } else {
    if (env.data.TINBOX_MEDIA_ROOT === undefined) {
      console.error("TINBOX_MEDIA_ROOT says where the bundle is stored.");
      process.exit(1);
    }
    const { release, added } = await releaseSystem(
      { db, store: diskStore(env.data.TINBOX_MEDIA_ROOT) },
      { path: args.data.bundle, version: args.data.version },
      new Date(),
    );
    console.log(
      added
        ? `System ${release.version} (${release.sha256}, ${release.bytes} bytes) is offered to boxes.`
        : `System ${release.version} was released already, with this bundle.`,
    );
  }
} finally {
  await db.close();
}
