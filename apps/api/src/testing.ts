/**
 * Test support for the API: the real app on a real test database, an in-memory mailer and a
 * clock the test moves. People are made the way real ones are: provisioned or invited by mail.
 */
import { createSecretBox } from "@tinbox/bulletins/ingest";
import { scriptedFetcher, TEST_SECRET_KEY, type ScriptedAnswer } from "@tinbox/bulletins/testing";
import { ANALYSIS_VERSION, BOX_API_PREFIX, signInMessage, type AudioFormat } from "@tinbox/contract";
import { newId } from "@tinbox/db";
import { createTestDatabase, type TestDatabase } from "@tinbox/db/testing";
import type { OrgRole, StationRole } from "@tinbox/db/schema";
import { bucketUploads, diskStore, type MediaStore } from "@tinbox/media";
import {
  contentAnalyzer,
  pretendWaveform,
  scratchFolder,
  standInBucket,
  type StandInBucket,
} from "@tinbox/media/testing";
import type { StreamDeps } from "@tinbox/monitoring/probe";
import { scriptedListener, type ScriptedSound } from "@tinbox/monitoring/testing";
import { createHash, generateKeyPairSync, sign as signBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { createApp, type App } from "./app.ts";
import { createAuth } from "./auth.ts";
import { createBoxTokens } from "./box-auth.ts";
import { loadDrivers } from "./drivers.ts";
import type { AccessSettings } from "./services/access.ts";
import { memoryMailer, type Mail } from "./mailer.ts";
import { provisionOrg } from "./services/provision.ts";
import type { WatchDeps } from "./watch.ts";
import { createWebPages } from "./web-pages.ts";

export const TEST_PUBLIC_URL = "https://app.tinbox.test";
/** Where the tests' public website is: the only origin its waitlist form is taken from. */
export const TEST_SITE_URL = "https://site.tinbox.test";
export const TEST_PASSWORD = "correct horse battery";

export interface Reply {
  status: number;
  /** The parsed JSON body, or null when there is none. */
  body: unknown;
  /** The session cookie the reply set, if any, ready to send back. */
  cookie: string | null;
}

export interface Person {
  userId: string;
  email: string;
  cookie: string;
}

export interface TestApp {
  app: App;
  t: TestDatabase;
  mails: readonly Mail[];
  /** Errors that became a 500. A test that expects none checks this is empty. */
  errors: unknown[];
  /**
   * What feed sources say: no network is read. Each look takes the next answer (the last one
   * repeats); `requests` lists what was asked, with the password given.
   */
  sources: ReturnType<typeof scriptedFetcher>;
  /**
   * What streams sound like: no network is listened to. Each look takes the next answer of
   * `sounds` (the last one stays); `asked` lists the addresses listened to.
   */
  streams: { sounds: ScriptedSound[]; asked: readonly string[] };
  /**
   * What the worker's standing listening runs on (`checkDueStreams` of @tinbox/monitoring/probe):
   * this app's database, clock, scripted streams and pretend analyser.
   */
  listening: StreamDeps;
  /** The files the pretend analyser was asked to measure. */
  analysed: readonly string[];
  /** Where the API keeps audio, for a test that needs a real file behind an item. */
  store: MediaStore;
  /** The stand-in bucket uploads go to, when the app was made with `directUploads`. */
  bucket: StandInBucket | null;
  /** The media store's folder, which is also where the stand-in bucket's objects lie. */
  mediaRoot: string;
  /**
   * What the watch runs on (`watchOnce`, `sendDueNotices` of `./watch.ts`): this app's database,
   * mailer and clock. What breaks there lands in `errors` too.
   */
  watch: WatchDeps;
  /** A request as a box makes it: no cookie, a bearer token when given; the reply as it comes. */
  box(
    method: string,
    path: string,
    options?: { token?: string | undefined; body?: unknown; headers?: Record<string, string> | undefined },
  ): Promise<Response>;
  /** Moves the API's clock forward. */
  advance(ms: number): void;
  /** What the API's clock shows. */
  now(): Date;
  call(
    method: string,
    path: string,
    options?: {
      cookie?: string | undefined;
      body?: unknown;
      /** A file sent as it is, instead of a JSON body. */
      bytes?: Uint8Array | undefined;
      headers?: Record<string, string> | undefined;
    },
  ): Promise<Reply>;
  /** The token in the newest invitation mail to this address. */
  invitationToken(email: string): string;
  /** A new organisation whose owner has accepted their invitation. */
  newOrg(slug: string): Promise<{ orgId: string; owner: Person }>;
  /** Invites someone into an organisation and accepts as them (new account). */
  newMember(
    org: { orgId: string; owner: Person },
    email: string,
    stationRoles?: { stationId: string; role: StationRole }[],
    role?: OrgRole,
  ): Promise<Person>;
  signIn(email: string, password?: string): Promise<Reply>;
  dispose(): Promise<void>;
}

/** A box's own key pair, as a box makes it on its first start. */
export function newBoxKey(): { publicKey: string; sign(boxId: string, nonce: string): string } {
  const pair = generateKeyPairSync("ed25519");
  return {
    // A JSON Web Key spells the 32 bytes of an Ed25519 public key the way the contract does.
    publicKey: pair.publicKey.export({ format: "jwk" }).x ?? "",
    sign: (boxId, nonce) => signBytes(null, signInMessage(boxId, nonce), pair.privateKey).toString("base64url"),
  };
}

/** What an analysis found of a file, where a test wants more than a clean file of some length. */
export interface MeasuredAudio {
  /** Integrated loudness. */
  loudnessLufs?: number;
  /** How the file is coded, as the analyser prints it. */
  format?: AudioFormat;
  /** What is wrong with it (`FILE_FAULTS` of `@tinbox/library`). */
  faults?: readonly string[];
  /** False for a file an older analyser measured, which has no waveform yet. */
  waveform?: boolean;
}

/**
 * Audio behind a library item, the way an ingest leaves it: a measured file of this length with
 * nothing wrong with it and a waveform such as a song has, unless `measured` says otherwise.
 * Only the record: no file is stored, so nothing can be played or sent to a box from it.
 */
export async function giveAudio(
  app: Pick<TestApp, "t">,
  orgId: string,
  itemId: string,
  durationMs: number,
  measured: MeasuredAudio = {},
): Promise<string> {
  const id = newId("media");
  // A file is named by what is in it; what stands in for it here is the item it belongs to.
  const sha256 = createHash("sha256").update(`audio of ${itemId}`).digest("hex");
  // The bytes a file of this length has at its bit rate; at 128 kbps when nothing says.
  const bytes = Math.round((durationMs * (measured.format?.bitrateKbps ?? 128)) / 8);
  await app.t.admin(
    `insert into media_file
       (id, org_id, sha256, bytes, analysis, analysis_version, analysed_at, duration_ms, loudness_lufs, faults, waveform)
     values ($1, $2, $3, $4, $5::jsonb, $9, now(), $6, $7, $8::text[], $10::jsonb)`,
    [
      id,
      orgId,
      sha256,
      bytes,
      JSON.stringify(measured.format === undefined ? {} : { format: measured.format }),
      durationMs,
      measured.loudnessLufs ?? null,
      [...(measured.faults ?? [])],
      measured.waveform === false ? 1 : ANALYSIS_VERSION,
      measured.waveform === false ? null : JSON.stringify(pretendWaveform(itemId, durationMs)),
    ],
  );
  await app.t.admin("update item set media_file_id = $1 where id = $2 and org_id = $3", [id, itemId, orgId]);
  return id;
}

const Me = z.object({ user: z.object({ id: z.string() }) });

const sessionCookie = (response: Response): string | null => {
  const pairs = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0] ?? "");
  const live = pairs.filter((pair) => pair !== "" && !pair.endsWith("="));
  return live.length > 0 ? live.join("; ") : null;
};

export interface TestAppOptions {
  /**
   * Where people reach the web app. Only a test that puts a real browser in front of the API
   * needs to say: sign-in refuses a browser that comes from anywhere else.
   */
  publicUrl?: string;
  /** The folder of the built web app, for a test that has the API hand it out as when deployed. */
  webDist?: string;
  /** Which commit the API says it is at `/health`, as a built image does. */
  revision?: string;
  /**
   * Uploads that go to a bucket directly, as where Tinbox is deployed: a stand-in for Cloud
   * Storage that writes where the media store is (`bucket`).
   */
  directUploads?: boolean;
  /** Where the public website is; `TEST_SITE_URL` when not said, none when null. */
  siteUrl?: string | null;
  /** The gate and the keys that log in to boxes; none of either when not said. */
  access?: AccessSettings;
}

export async function createTestApp(settings: TestAppOptions = {}): Promise<TestApp> {
  const publicUrl = settings.publicUrl ?? TEST_PUBLIC_URL;
  const t = await createTestDatabase();
  const mailer = memoryMailer();
  const errors: unknown[] = [];
  let now = new Date();
  const auth = createAuth({
    db: t.db,
    mailer,
    secret: "test-secret-test-secret-test-secret-0123",
    publicUrl,
    quiet: true,
  });
  const folder = await scratchFolder();
  const answers: ScriptedAnswer[] = [];
  const sources = scriptedFetcher(answers);
  const analyzer = contentAnalyzer();
  const sounds: ScriptedSound[] = [];
  const listenStream = scriptedListener(sounds);
  const drivers = await loadDrivers();
  const media = join(folder.path, "media");
  const bucket = settings.directUploads === true ? await standInBucket(media) : null;
  const deps = {
    db: t.db,
    auth,
    mailer,
    publicUrl,
    now: () => now,
    bulletins: {
      store: diskStore(media),
      analyzer,
      secrets: await createSecretBox(TEST_SECRET_KEY),
      fetchSource: sources,
      scratch: folder.path,
    },
    listenStream,
    boxTokens: await createBoxTokens(TEST_SECRET_KEY),
    drivers,
    access: settings.access ?? { sshKeys: [] },
    ...(settings.siteUrl === null ? {} : { siteUrl: settings.siteUrl ?? TEST_SITE_URL }),
    onError: (error: unknown) => {
      errors.push(error);
    },
    ...(bucket === null
      ? {}
      : {
          uploads: bucketUploads({
            bucket: "stand-in-media",
            mountedAt: media,
            token: async () => bucket.token,
            fetch,
            storage: bucket.url,
          }),
        }),
    ...(settings.webDist === undefined ? {} : { pages: await createWebPages(settings.webDist) }),
    ...(settings.revision === undefined ? {} : { revision: settings.revision }),
  };
  const app = createApp(deps);

  const call: TestApp["call"] = async (method, path, options = {}) => {
    const headers = new Headers({ origin: publicUrl });
    if (options.cookie) headers.set("cookie", options.cookie);
    const init: RequestInit = { method, headers };
    for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
    if (options.bytes !== undefined) {
      headers.set("content-type", "application/octet-stream");
      init.body = options.bytes;
    } else if (options.body !== undefined) {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(options.body);
    }
    const response = await app.request(path, init);
    const text = await response.text();
    return {
      status: response.status,
      body: text === "" ? null : (JSON.parse(text) as unknown),
      cookie: sessionCookie(response),
    };
  };

  const box: TestApp["box"] = async (method, path, options = {}) => {
    const headers = new Headers(options.headers);
    if (options.token !== undefined) headers.set("authorization", `Bearer ${options.token}`);
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(options.body);
    }
    return app.request(`${BOX_API_PREFIX}${path}`, init);
  };

  const invitationToken: TestApp["invitationToken"] = (email) => {
    const mail = mailer.sent.findLast((sent) => sent.to === email && sent.text.includes("/invite/"));
    const token = mail?.text.match(/\/invite\/([\w-]+)/)?.[1];
    if (!token) throw new Error(`no invitation mail for ${email}`);
    return token;
  };

  const accept = async (email: string): Promise<Person> => {
    const reply = await call("POST", `/api/invitations/${invitationToken(email)}/accept`, {
      body: { name: email.split("@")[0], password: TEST_PASSWORD },
    });
    if (reply.status !== 200 || !reply.cookie) throw new Error(`accepting as ${email} failed: ${reply.status}`);
    const me = await call("GET", "/api/me", { cookie: reply.cookie });
    const { user } = Me.parse(me.body);
    return { userId: user.id, email, cookie: reply.cookie };
  };

  return {
    app,
    t,
    mails: mailer.sent,
    errors,
    sources,
    streams: { sounds, asked: listenStream.asked },
    listening: { db: t.db, now: () => now, listen: listenStream, analyzer, scratch: folder.path },
    analysed: analyzer.calls,
    store: deps.bulletins.store,
    watch: {
      db: t.db,
      mailer,
      drivers,
      now: () => now,
      publicUrl,
      onError: (error: unknown) => {
        errors.push(error);
      },
    },
    box,
    advance(ms) {
      now = new Date(now.getTime() + ms);
    },
    now: () => now,
    call,
    invitationToken,
    async newOrg(slug) {
      const ownerEmail = `owner@${slug}.test`;
      const { orgId } = await provisionOrg(deps, { name: `Radio ${slug}`, slug, ownerEmail });
      return { orgId, owner: await accept(ownerEmail) };
    },
    async newMember(org, email, stationRoles = [], role = "member") {
      const invited = await call("POST", `/api/orgs/${org.orgId}/invitations`, {
        cookie: org.owner.cookie,
        body: { email, role, stationRoles },
      });
      if (invited.status !== 201) throw new Error(`inviting ${email} failed: ${invited.status}`);
      return accept(email);
    },
    signIn(email, password = TEST_PASSWORD) {
      return call("POST", "/api/auth/sign-in/email", { body: { email, password } });
    },
    bucket,
    mediaRoot: media,
    async dispose() {
      await bucket?.stop();
      await t.dispose();
      await folder.dispose();
    },
  };
}
