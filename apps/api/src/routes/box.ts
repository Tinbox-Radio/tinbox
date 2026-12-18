import {
  AccessRequest,
  ChallengeRequest,
  EnrolRequest,
  LIVE_PLAYED_AT_HEADER,
  OutboxBatch,
  TokenRequest,
  type AccessReply,
  type Challenge,
  type DayLog,
  type EnrolReply,
  type LiveAsk,
  type Manifest,
  type OutboxAck,
  type TokenReply,
} from "@tinbox/contract";
import { isDay } from "@tinbox/scheduler";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { SYSTEMS } from "@tinbox/media";
import { z } from "zod";
import { isPublicKey } from "../box-auth.ts";
import type { AppDeps } from "../deps.ts";
import { invalid, jsonBody, notFound, refused, unauthenticated } from "../http.ts";
import { boxOfToken, enrolBox, fileOf, manifestOf, signInBox, takeOutbox, type BoxCaller } from "../services/boxes.ts";
import { giveAccess } from "../services/access.ts";
import { LIVE, liveAsked, takeLivePart } from "../services/live.ts";
import { storedDay } from "../services/playout.ts";

/** When a part of the live sound played, as the box says it (`LIVE_PLAYED_AT_HEADER`); older boxes do not. */
const PlayedAt = z.iso.datetime({ offset: true }).optional();
import { isSystemFile, newestRelease } from "../services/systems.ts";

interface BoxEnv {
  Variables: { box: BoxCaller };
}

/** Enrolling and signing in are a few hundred bytes. */
const SMALL_BODY = 16 * 1024;
/** A full outbox batch (1,000 entries) is well under this. */
const OUTBOX_BODY = 4 * 1024 * 1024;

const SHA256 = /^[0-9a-f]{64}$/;
/** `bytes=1000-`: the rest of a file from a byte on, which is all a box asks for. */
const RANGE_FROM = /^bytes=(\d{1,15})-$/;

const tooLarge = () => {
  throw refused("too_large", "The request is too large.");
};

/**
 * Box endpoints (`/box/v1`), spoken in the messages of `@tinbox/contract`.
 *
 * `enrol`, `challenge` and `token` are open: they are how a box comes to hold a token. Every
 * other path needs `Authorization: Bearer <token>` and answers only about the box's own station.
 * A box that is revoked, or that enrolled again since its token was made, gets 401 like any
 * stranger.
 */
export const boxRoutes = (deps: AppDeps) => {
  const requireBox = createMiddleware<BoxEnv>(async (c, next) => {
    const token = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1];
    if (token === undefined) throw unauthenticated();
    const identity = await deps.boxTokens.read(token, deps.now());
    const caller = identity === null ? null : await boxOfToken(deps.db, identity);
    if (caller === null) throw unauthenticated();
    c.set("box", caller);
    await next();
  });

  return (
    new Hono<BoxEnv>()
      .post("/enrol", bodyLimit({ maxSize: SMALL_BODY, onError: tooLarge }), jsonBody(EnrolRequest), async (c) => {
        const request = c.req.valid("json");
        if (!(await isPublicKey(request.publicKey))) {
          throw invalid([{ path: "publicKey", message: "This is not an Ed25519 public key." }]);
        }
        const enrolled = await enrolBox(deps.db, request, deps.now());
        if (enrolled === null) {
          throw refused("code_not_valid", "This code does not work. A code works once, for a day.");
        }
        return c.json(enrolled satisfies EnrolReply);
      })

      .post(
        "/challenge",
        bodyLimit({ maxSize: SMALL_BODY, onError: tooLarge }),
        jsonBody(ChallengeRequest),
        async (c) => {
          // Any box id gets a challenge: whether the box exists shows only when it is signed.
          const challenge = await deps.boxTokens.challenge(c.req.valid("json").boxId, deps.now());
          return c.json(challenge satisfies Challenge);
        },
      )

      .post("/token", bodyLimit({ maxSize: SMALL_BODY, onError: tooLarge }), jsonBody(TokenRequest), async (c) => {
        const now = deps.now();
        const identity = await signInBox(deps.db, deps.boxTokens, c.req.valid("json"), now);
        if (identity === null) throw unauthenticated();
        return c.json((await deps.boxTokens.issue(identity, now)) satisfies TokenReply);
      })

      .get("/manifest", requireBox, async (c) => {
        const caller = c.get("box");
        // The systems released for boxes belong to no organisation.
        const newest = await deps.db.withSystem("systems", (tx) => newestRelease(tx));
        const { manifest, etag } = await deps.db.withOrg(caller.orgId, (tx) =>
          manifestOf(tx, caller, { secrets: deps.bulletins.secrets, drivers: deps.drivers }, newest, deps.now()),
        );
        const tag = `"${etag}"`;
        if (c.req.header("if-none-match") === tag) return c.body(null, 304, { etag: tag });
        return c.json(manifest satisfies Manifest, 200, { etag: tag });
      })

      .get("/days/:day", requireBox, async (c) => {
        const caller = c.get("box");
        const day = c.req.param("day");
        if (!isDay(day)) throw notFound();
        // As the manifest last listed it: asking for the manifest is what makes a day's log.
        const found = await deps.db.withOrg(caller.orgId, (tx) => storedDay(tx, caller.orgId, caller.station.id, day));
        if (found === null) throw notFound();
        return c.json(found.log satisfies DayLog);
      })

      .get("/files/:sha256", requireBox, async (c) => {
        const caller = c.get("box");
        const sha256 = c.req.param("sha256");
        if (!SHA256.test(sha256)) throw notFound();
        // A box may have any file of its own organisation's library and the bundle of any system
        // released for boxes, and no other.
        const known = await deps.db.withOrg(caller.orgId, (tx) => fileOf(tx, caller.orgId, sha256));
        const owner =
          known !== null
            ? caller.orgId
            : (await deps.db.withSystem("systems", (tx) => isSystemFile(tx, sha256)))
              ? SYSTEMS
              : null;
        if (owner === null) throw notFound();
        const store = deps.bulletins.store;
        const size = await store.size(owner, sha256);
        if (size === null) {
          deps.onError(new Error(`media file ${sha256} is in the database and not in the store`));
          throw notFound();
        }
        // Sent as it is read, without a length: Cloud Run refuses a reply of more than 32 MiB that
        // says its length, and a recording of an hour is longer than that. The box checks the bytes
        // by their hash, and `content-range` still says where a part lies in the whole.
        const headers = {
          "content-type": "application/octet-stream",
          "accept-ranges": "bytes",
          // The name is the content: a file never changes.
          "cache-control": "private, max-age=31536000, immutable",
          etag: `"${sha256}"`,
        };
        const range = c.req.header("range");
        const from = range === undefined ? null : Number(RANGE_FROM.exec(range)?.[1] ?? Number.NaN);
        if (from === null || Number.isNaN(from) || from === 0) {
          // No range, or one in a form a box does not use: the whole file is a right answer too.
          return new Response(streamed(await store.read(owner, sha256)), { status: 200, headers });
        }
        if (from >= size) {
          return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
        }
        return new Response(streamed(await store.read(owner, sha256, from)), {
          status: 206,
          headers: {
            ...headers,
            "content-range": `bytes ${from}-${size - 1}/${size}`,
          },
        });
      })

      .post(
        "/outbox",
        requireBox,
        bodyLimit({ maxSize: OUTBOX_BODY, onError: tooLarge }),
        jsonBody(OutboxBatch),
        async (c) => {
          const caller = c.get("box");
          const batch = c.req.valid("json");
          if (batch.boxId !== caller.id) throw refused("other_box", "This batch names another box.");
          const ack = await deps.db.withOrg(caller.orgId, (tx) =>
            takeOutbox(tx, caller, batch, deps.drivers, deps.now()),
          );
          return c.json(ack satisfies OutboxAck);
        },
      )

      // Listening in: whether someone listens now, and a part of what the box plays while
      // someone does (the bytes as the encoder gave them). Both answer whether to send.
      .get("/live", requireBox, async (c) => {
        const send = await liveAsked(deps.db, c.get("box"), deps.now());
        return c.json({ send } satisfies LiveAsk);
      })

      .post("/live", requireBox, bodyLimit({ maxSize: LIVE.partMostBytes, onError: tooLarge }), async (c) => {
        if (c.req.header("content-type")?.split(";")[0]?.trim() !== "audio/mpeg") {
          throw refused("not_mpeg", "A part of the live sound is sent as audio/mpeg.");
        }
        const sound = new Uint8Array(await c.req.arrayBuffer());
        if (sound.byteLength === 0) throw refused("empty", "A part of the live sound holds sound.");
        const said = c.req.header(LIVE_PLAYED_AT_HEADER);
        const played = PlayedAt.safeParse(said);
        if (!played.success) throw refused("played_at", "When a part played is said as an RFC 3339 time.");
        const playedAt = played.data === undefined ? null : new Date(played.data);
        const send = await takeLivePart(deps.db, c.get("box"), sound, playedAt, deps.now());
        return c.json({ send } satisfies LiveAsk);
      })

      // How the box is reached from afar: it says its tunnel's key, the answer is its tunnel and
      // who may log in to it (services/access.ts).
      .post(
        "/access",
        requireBox,
        bodyLimit({ maxSize: SMALL_BODY, onError: tooLarge }),
        jsonBody(AccessRequest),
        async (c) => {
          const reply = await giveAccess(deps.db, c.get("box"), c.req.valid("json"), deps.access);
          return c.json(reply satisfies AccessReply);
        },
      )
  );
};

/**
 * The bytes as they come, through a stream Bun cannot see into. Bun sends a stream it knows is
 * read from a file as that file, with its length, which is what a reply must not say here.
 */
function streamed(bytes: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  return bytes.pipeThrough(new TransformStream<Uint8Array, Uint8Array>());
}
