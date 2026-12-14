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
import { createDb } from "@tinbox/db";
import { diskStore } from "@tinbox/media";
import { z } from "zod";
import { releaseSystem, withdrawSystem } from "../src/services/systems.ts";
import { releaseWords } from "../src/services/release-words.ts";

const Env = z.object({ DATABASE_URL: z.url(), TINBOX_MEDIA_ROOT: z.string().min(1).optional() });

const env = Env.safeParse(process.env);
const words = releaseWords(process.argv.slice(2));
if (!env.success || words === null) {
  if (!env.success)
    console.error(`Not set as it must be: ${env.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  console.error("Usage: DATABASE_URL=... TINBOX_MEDIA_ROOT=... release-system.ts --bundle <file> --version <version>");
  console.error("       DATABASE_URL=... release-system.ts --withdraw <version>");
  process.exit(1);
}

const db = createDb({ connectionString: env.data.DATABASE_URL, maxConnections: 2 });
try {
  await db.verifyRole();
  if ("withdraw" in words) {
    await withdrawSystem(db, words.withdraw, new Date());
    console.log(`System ${words.withdraw} is given to no box any more.`);
  } else {
    if (env.data.TINBOX_MEDIA_ROOT === undefined) {
      console.error("TINBOX_MEDIA_ROOT says where the bundle is stored.");
      process.exit(1);
    }
    const { release, added } = await releaseSystem(
      { db, store: diskStore(env.data.TINBOX_MEDIA_ROOT) },
      { path: words.release.bundle, version: words.release.version },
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
