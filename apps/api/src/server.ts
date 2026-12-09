import { createDb } from "@tinbox/db";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import { readConfig } from "./config.ts";
import { consoleMailer } from "./mailer.ts";

const config = readConfig(process.env);
const db = createDb({ connectionString: config.DATABASE_URL });
await db.verifyRole();

// Until a mail service is chosen with deployment, mail is printed to the log.
const mailer = consoleMailer;
const auth = createAuth({ db, mailer, secret: config.AUTH_SECRET, publicUrl: config.PUBLIC_URL });
const app = createApp({
  db,
  auth,
  mailer,
  publicUrl: config.PUBLIC_URL,
  now: () => new Date(),
  onError: (error) => console.error(error),
});

const server = Bun.serve({ port: config.PORT, fetch: app.fetch });
console.log(`tinbox api listening on ${server.url.href}`);

const shutDown = async (): Promise<void> => {
  await server.stop();
  await db.close();
};
process.once("SIGTERM", () => void shutDown());
process.once("SIGINT", () => void shutDown());
