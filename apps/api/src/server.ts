import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFetcher, createSecretBox } from "@tinbox/bulletins/ingest";
import { createDb } from "@tinbox/db";
import { bucketUploads, commandAnalyzer, diskStore, findAnalyzerBinary, metadataToken } from "@tinbox/media";
import { createListener } from "@tinbox/monitoring/probe";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import { createBoxTokens } from "./box-auth.ts";
import { readConfig } from "./config.ts";
import { loadDrivers } from "./drivers.ts";
import { mailerFor } from "./mailer.ts";
import { createWebPages } from "./web-pages.ts";

const config = readConfig(process.env);
// A bulletin sent in is measured before it is kept, so the API cannot run without the analyser.
const analyzerBinary = findAnalyzerBinary();
if (analyzerBinary === null) {
  throw new Error(
    "The API cannot start: no audio analyser. Build it (cargo build --release -p tinbox-analyze) or set TINBOX_ANALYZE_BIN.",
  );
}
const secrets = await createSecretBox(config.TINBOX_SECRET_KEY);
const scratch = join(config.TINBOX_SCRATCH ?? tmpdir(), "tinbox-uploads");
await mkdir(scratch, { recursive: true });
const db = createDb({ connectionString: config.DATABASE_URL });
await db.verifyRole();

// Through Resend where it is set (RESEND_API_KEY, TINBOX_MAIL_FROM), else printed to the log.
const mailer = mailerFor(config);
const auth = createAuth({ db, mailer, secret: config.AUTH_SECRET, publicUrl: config.PUBLIC_URL });
const app = createApp({
  db,
  auth,
  mailer,
  publicUrl: config.PUBLIC_URL,
  now: () => new Date(),
  bulletins: {
    store: diskStore(config.TINBOX_MEDIA_ROOT),
    analyzer: commandAnalyzer(analyzerBinary),
    secrets,
    fetchSource: createFetcher(),
    scratch,
  },
  listenStream: createListener(),
  boxTokens: await createBoxTokens(config.TINBOX_SECRET_KEY),
  drivers: await loadDrivers(),
  access: {
    sshKeys: config.TINBOX_SUPPORT_SSH_KEYS,
    ...(config.TINBOX_GATE_ENDPOINT === undefined ? {} : { gateEndpoint: config.TINBOX_GATE_ENDPOINT }),
    ...(config.TINBOX_GATE_TOKEN === undefined ? {} : { gateToken: config.TINBOX_GATE_TOKEN }),
  },
  onError: (error) => console.error(error),
  ...(config.TINBOX_SITE_URL === undefined ? {} : { siteUrl: config.TINBOX_SITE_URL }),
  ...(config.TINBOX_MEDIA_BUCKET === undefined
    ? {}
    : {
        uploads: bucketUploads({
          bucket: config.TINBOX_MEDIA_BUCKET,
          mountedAt: config.TINBOX_MEDIA_ROOT,
          token: metadataToken(fetch, () => new Date()),
          fetch,
        }),
      }),
  ...(config.TINBOX_WEB_DIST === undefined ? {} : { pages: await createWebPages(config.TINBOX_WEB_DIST) }),
  ...(config.TINBOX_REVISION === undefined ? {} : { revision: config.TINBOX_REVISION }),
});

const server = Bun.serve({ port: config.PORT, fetch: app.fetch });
console.log(`tinbox api listening on ${server.url.href}`);

const shutDown = async (): Promise<void> => {
  await server.stop();
  await db.close();
};
process.once("SIGTERM", () => void shutDown());
process.once("SIGINT", () => void shutDown());
