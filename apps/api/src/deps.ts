import type { BulletinDeps } from "@tinbox/bulletins/ingest";
import type { Db } from "@tinbox/db";
import type { DirectUploads } from "@tinbox/media";
import type { StreamListener } from "@tinbox/monitoring/probe";
import type { Auth } from "./auth.ts";
import type { AccessSettings } from "./services/access.ts";
import type { BoxTokens } from "./box-auth.ts";
import type { Drivers } from "./drivers.ts";
import type { Mailer } from "./mailer.ts";
import type { WebPages } from "./web-pages.ts";

/**
 * Everything the API needs from outside. Tests pass a test database, an in-memory mailer, a
 * pretend analyser and sources that answer from a script.
 */
export interface AppDeps {
  db: Db;
  auth: Auth;
  mailer: Mailer;
  /** Where people reach the web app; invitation links start with it. */
  publicUrl: string;
  now: () => Date;
  /**
   * What bulletins need from outside: where audio is stored and measured, how a feed's password
   * is kept, how a source is read, and a folder for files on their way in.
   */
  bulletins: Omit<BulletinDeps, "db" | "now">;
  /**
   * Uploads that go to the bucket directly, where the media store is a mounted bucket: the only
   * way a file of more than 32 MiB reaches a deployed Tinbox. Without it the web app sends
   * files to the API itself.
   */
  uploads?: DirectUploads;
  /** Listens to a public stream, for "listen now"; the worker does the standing listening. */
  listenStream: StreamListener;
  /** Makes and reads the challenges and tokens boxes sign in with. */
  boxTokens: BoxTokens;
  /** The device models Tinbox can read, from the `drivers/` folder. */
  drivers: Drivers;
  /** The gate boxes keep a tunnel to, and who may log in to a box through it. */
  access: AccessSettings;
  /**
   * Where the public website is (`apps/www`), where there is one: its waitlist form may post to
   * `/site/v1/waitlist` from there, and is sent back there. Without it that address is not found.
   */
  siteUrl?: string;
  /** Told about every error that becomes a 500. */
  onError: (error: unknown) => void;
  /**
   * The built web app, where the API hands it out itself (`createWebPages`): wherever Tinbox is
   * deployed. Without it every address outside the API's own is "not found".
   */
  pages?: WebPages;
  /**
   * Which commit runs, where a build says so (the image does): `/health` repeats it, so that a
   * release can see that it is the one answering.
   */
  revision?: string;
}
