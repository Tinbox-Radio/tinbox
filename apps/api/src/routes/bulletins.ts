import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { checkFeed, cleanFileName, MAX_EDITION_BYTES, takeEdition, type BulletinDeps } from "@tinbox/bulletins/ingest";
import { Hono } from "hono";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, invalid, notFound, queryParams, refused } from "../http.ts";
import {
  idParam,
  requireAtStation,
  requireMember,
  requireStation,
  requireUser,
  type StationEnv,
} from "../principal.ts";
import { BulletinStatusQuery, EditionsQuery } from "../schemas-bulletins.ts";
import {
  bulletinStatus,
  editionRecord,
  editionReply,
  feedAtStation,
  findEdition,
  listEditions,
} from "../services/bulletins.ts";

/** Nobody needs a source read more often than this by hand; it is someone else's server. */
const CHECK_AGAIN_AFTER_MS = 10_000;

const TOO_LARGE = "The file is larger than a bulletin can be (100 MB).";

/** Writes a request's body to a file as it comes in, and gives up past `maxBytes`. */
async function saveBody(body: ReadableStream<Uint8Array> | null, path: string, maxBytes: number): Promise<number> {
  const sink = Bun.file(path).writer();
  let bytes = 0;
  try {
    if (body !== null) {
      for await (const chunk of body) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) throw invalid([{ path: "", message: TOO_LARGE }]);
        // Wait for the disk, so a large file is never held in memory.
        // oxlint-disable-next-line no-await-in-loop
        await sink.write(chunk);
        // oxlint-disable-next-line no-await-in-loop
        await sink.flush();
      }
    }
  } finally {
    await sink.end();
  }
  return bytes;
}

/** The file's name as the sender gave it: plain, or percent-encoded when it has letters a header cannot carry. */
function sentName(header: string | undefined): string | null {
  if (header === undefined) return null;
  try {
    return cleanFileName(decodeURIComponent(header));
  } catch {
    return cleanFileName(header);
  }
}

/**
 * A station's bulletins, under `/api/orgs/:orgId/stations/:stationId/bulletins`: how every feed
 * stands, what arrived for one, sending a bulletin in and having a source read now. A feed's own
 * settings (source, deadline, freshness, fallback) are programming: `.../feeds`.
 */
export const bulletinRoutes = (deps: AppDeps) => {
  const bulletinDeps: BulletinDeps = { db: deps.db, now: deps.now, ...deps.bulletins };

  return (
    new Hono<StationEnv>()
      .use(requireUser(deps.auth))
      .use(requireMember(deps.db))
      .use(requireStation(deps.db))

      .get("/", queryParams(BulletinStatusQuery), async (c) => {
        const { orgId } = c.get("principal");
        const station = c.get("station");
        const range = c.req.valid("query");
        return c.json(await deps.db.withOrg(orgId, (tx) => bulletinStatus(tx, orgId, station, range, deps.now())));
      })

      .get("/:feedId/editions", queryParams(EditionsQuery), async (c) => {
        const { orgId } = c.get("principal");
        const { id: stationId } = c.get("station");
        const feedId = idParam(c, "feedId", "feed");
        const { limit } = c.req.valid("query");
        const editions = await deps.db.withOrg(orgId, async (tx) =>
          (await feedAtStation(tx, orgId, stationId, feedId)) ? listEditions(tx, orgId, feedId, limit) : null,
        );
        if (!editions) throw notFound();
        return c.json(editions);
      })

      /**
       * A bulletin, sent as it is (`application/octet-stream`) with its name in the
       * `x-file-name` header. It becomes the feed's newest edition: 201 with `added: true`. The
       * very file the feed already has is not news: 200 with `added: false` and the edition there
       * is. A file without audio, or with nothing to hear, is refused (`not_a_bulletin`).
       */
      .put("/:feedId/edition", async (c) => {
        const principal = c.get("principal");
        const { id: stationId } = c.get("station");
        const { orgId } = principal;
        requireAtStation(principal, "bulletins.edit", stationId);
        const feedId = idParam(c, "feedId", "feed");
        const found = await deps.db.withOrg(orgId, (tx) => feedAtStation(tx, orgId, stationId, feedId));
        if (!found) throw notFound();
        if (found.archived) throw conflict("archived", "This feed is archived, so it takes no bulletins.");
        if (Number(c.req.header("content-length") ?? 0) > MAX_EDITION_BYTES) {
          throw invalid([{ path: "", message: TOO_LARGE }]);
        }

        const folder = await mkdtemp(join(deps.bulletins.scratch, "upload-"));
        try {
          const path = join(folder, "upload");
          const bytes = await saveBody(c.req.raw.body, path, MAX_EDITION_BYTES);
          if (bytes === 0) throw invalid([{ path: "", message: "Send the audio file as the body of the request." }]);
          const taken = await takeEdition(
            bulletinDeps,
            orgId,
            feedId,
            {
              path,
              fileName: sentName(c.req.header("x-file-name")),
              origin: "upload",
              uploadedBy: principal.userId,
              sourceModifiedAt: null,
            },
            {
              // The audit entry is written with the edition, or neither is.
              added: (tx, added) =>
                writeAudit(tx, {
                  orgId,
                  stationId,
                  actor: { kind: "user", id: principal.userId },
                  action: "feed_edition.upload",
                  entityType: "feed_edition",
                  entityId: added.id,
                  after: { feedId, ...editionRecord(added) },
                }),
            },
          );
          if (taken.kind === "no_feed") throw notFound();
          if (taken.kind === "refused") throw refused("not_a_bulletin", taken.message);
          const arrived = taken.edition;
          const edition = await deps.db.withOrg(orgId, (tx) => editionReply(tx, arrived));
          if (taken.kind === "same") return c.json({ added: false, edition });
          return c.json({ added: true, edition }, 201);
        } finally {
          await rm(folder, { recursive: true, force: true });
        }
      })

      /** Reads the feed's source now, instead of at its next turn, and says how that went. */
      .post("/:feedId/check", async (c) => {
        const principal = c.get("principal");
        const { id: stationId } = c.get("station");
        const { orgId } = principal;
        requireAtStation(principal, "bulletins.edit", stationId);
        const feedId = idParam(c, "feedId", "feed");
        const found = await deps.db.withOrg(orgId, (tx) => feedAtStation(tx, orgId, stationId, feedId));
        if (!found) throw notFound();
        if (found.archived) throw conflict("archived", "This feed is archived, so its source is not read.");
        if (!found.fetched) throw conflict("no_source", "This feed has no source to read: its bulletins are sent in.");
        if (found.checkedAt !== null && deps.now().getTime() - found.checkedAt.getTime() < CHECK_AGAIN_AFTER_MS) {
          throw conflict("too_soon", "The source was read a moment ago. Try again in a few seconds.");
        }

        const result = await checkFeed(bulletinDeps, orgId, feedId);
        if (!result) throw notFound();
        if (result.outcome === "skipped") {
          throw conflict("changed", "The feed was changed while its source was being read. Try again.");
        }
        const { editionId } = result;
        const edition =
          editionId === null ? null : await deps.db.withOrg(orgId, (tx) => findEdition(tx, orgId, editionId));
        return c.json({ outcome: result.outcome, error: result.error, edition });
      })
  );
};
