import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { isUniqueViolation, nameKey, newId, postgresError } from "@tinbox/db";
import { artist, attribute, category, dayPart } from "@tinbox/db/schema";
import { and, eq } from "drizzle-orm";
import { SecretError } from "@tinbox/bulletins/ingest";
import { Hono } from "hono";
import { z } from "zod";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, invalid, jsonBody, notFound, queryParams, refused } from "../http.ts";
import { idParam, requireInOrg, requireMember, requireUser, type OrgEnv } from "../principal.ts";
import {
  ArtistPatch,
  ArtistQuery,
  AttributePatch,
  CategoryPatch,
  DayPartPatch,
  ItemAudioQuery,
  ItemPatch,
  ItemUploaded,
  ItemQuery,
  NewAttribute,
  NewCategory,
  NewDayPart,
  NewItem,
  NewItemUpload,
} from "../schemas-library.ts";
import { audioRecord, giveItemAudio, MAX_ITEM_AUDIO_BYTES } from "../services/item-audio.ts";
import { followItem } from "../services/item-follow.ts";
import { firstBytes, rangeOf, soundOf, waveformOf } from "../services/media.ts";
import {
  asInvalidReference,
  audioCheck,
  createAttribute,
  createItem,
  getItem,
  listArtists,
  listAttributes,
  listCategories,
  listDayParts,
  listItems,
  updateAttribute,
  updateItem,
  wouldLoop,
} from "../services/library.ts";
import { saveBody, sentName } from "../upload.ts";

const TOO_LARGE = "The file is larger than an item's audio can be (1 GB).";

/** A browser that listens asks for a file in parts; it gets at most this much at a time. */
const SOUND_PART_BYTES = 4 * 1024 * 1024;

/** Where uploads that go to the bucket directly lie until they are taken in. */
const UPLOADS = "uploads";
/** An upload's address holds for a week (the bucket's own rule); so does its ticket. */
const UPLOAD_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the API gives with an upload it opened, sealed: only it can read it or make one. */
const UploadTicket = z.strictObject({
  object: z.string().regex(/^uploads\/[\w-]+\/[\w-]+$/),
  bytes: z.int().min(1),
  until: z.int(),
});
type UploadTicket = z.infer<typeof UploadTicket>;

/** A ticket is sealed to its organisation and item: it opens for that one item and no other. */
const uploadContext = (orgId: string, itemId: string): string => `item-upload:${orgId}:${itemId}`;

const notAnUpload = () => refused("not_an_upload", "This is no upload of this item's audio. Send the file again.");

async function openTicket(deps: AppDeps, sealed: string, orgId: string, itemId: string): Promise<UploadTicket> {
  let plain: string;
  try {
    plain = await deps.bulletins.secrets.open(sealed, uploadContext(orgId, itemId));
  } catch (error) {
    if (error instanceof SecretError) throw notAnUpload();
    throw error;
  }
  const ticket = UploadTicket.safeParse(JSON.parse(plain));
  if (!ticket.success || !ticket.data.object.startsWith(`${UPLOADS}/${orgId}/`)) throw notAnUpload();
  if (ticket.data.until <= deps.now().getTime()) throw notAnUpload();
  return ticket.data;
}

/**
 * A file given to an item as its audio, however it arrived: measured, stored, and the item plays
 * it from then on, with an audit entry and what the stations planned brought in line.
 */
async function takeAudio(
  deps: AppDeps,
  principal: { orgId: string; userId: string },
  itemId: string,
  file: { path: string; name: string | null },
  cues: "keep" | "measure",
) {
  const { orgId } = principal;
  const given = await giveItemAudio(
    { db: deps.db, now: deps.now, store: deps.bulletins.store, analyzer: deps.bulletins.analyzer },
    orgId,
    itemId,
    file,
    cues,
    {
      // The audit entry and what the stations planned are written with the file, or not at all.
      given: async (tx, before, after) => {
        await writeAudit(tx, {
          orgId,
          actor: { kind: "user", id: principal.userId },
          action: "item.audio",
          entityType: "item",
          entityId: itemId,
          before: audioRecord(before),
          after: { ...audioRecord(after), fileName: file.name },
        });
        if (before.lengthMs !== after.lengthMs) await followItem(tx, orgId, itemId, deps.now());
      },
    },
  );
  if (given.kind === "no_item") throw notFound();
  if (given.kind === "refused") throw refused("not_audio", given.message);
  return { changed: given.kind === "given", item: given.item };
}

/** A row that other rows still point at cannot be removed (SQLSTATE 23503 on delete). */
const isInUse = (error: unknown): boolean => postgresError(error)?.code === "23503";

/**
 * Everything under `/api/orgs/:orgId/library`. The library belongs to the organisation, so a role
 * at any of its stations that allows the action is enough.
 */
export const libraryRoutes = (deps: AppDeps) =>
  new Hono<OrgEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))

    .get("/items", queryParams(ItemQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const query = c.req.valid("query");
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => listItems(tx, principal.orgId, query)));
    })

    .get("/audio-check", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => audioCheck(tx, principal.orgId)));
    })

    .post("/items", jsonBody(NewItem), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const body = c.req.valid("json");
      try {
        const created = await deps.db.withOrg(principal.orgId, async (tx) => {
          const made = await createItem(tx, principal.orgId, body, deps.now());
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "item.create",
            entityType: "item",
            entityId: made.id,
            after: made,
          });
          return made;
        });
        return c.json(created, 201);
      } catch (error) {
        throw asInvalidReference(error);
      }
    })

    .get("/items/:itemId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const itemId = c.req.param("itemId");
      const found = await deps.db.withOrg(principal.orgId, (tx) => getItem(tx, principal.orgId, itemId));
      if (!found) throw notFound();
      return c.json(found);
    })

    .get("/files/:fileId/waveform", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const fileId = c.req.param("fileId");
      const found = await deps.db.withOrg(principal.orgId, (tx) => waveformOf(tx, principal.orgId, fileId));
      if (found === null) throw notFound();
      // A file is measured again only when the analyser learns something new: rarely.
      return c.json(found, 200, { "cache-control": "private, max-age=3600" });
    })

    // A file of the library to listen to in the browser, in parts as an <audio> element asks.
    .get("/files/:fileId/sound", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const fileId = c.req.param("fileId");
      const found = await deps.db.withOrg(principal.orgId, (tx) => soundOf(tx, principal.orgId, fileId));
      if (found === null) throw notFound();
      const store = deps.bulletins.store;
      const size = await store.size(principal.orgId, found.sha256);
      if (size === null) throw notFound();
      const headers = {
        "content-type": found.contentType,
        "accept-ranges": "bytes",
        // The file behind an id never changes.
        "cache-control": "private, max-age=31536000, immutable",
        etag: `"${found.sha256}"`,
      };
      const range = rangeOf(c.req.header("range"), size, SOUND_PART_BYTES);
      if (range === "unsatisfiable") {
        return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
      }
      const { from, to } = range ?? { from: 0, to: Math.min(size, SOUND_PART_BYTES) - 1 };
      const length = to - from + 1;
      const body = firstBytes(await store.read(principal.orgId, found.sha256, from), length);
      // Without a range the first part is given as a part too: a player then asks for the rest.
      return new Response(body, {
        status: range === null && length === size ? 200 : 206,
        headers: {
          ...headers,
          "content-length": String(length),
          ...(range === null && length === size ? {} : { "content-range": `bytes ${from}-${to}/${size}` }),
        },
      });
    })

    .patch("/items/:itemId", jsonBody(ItemPatch), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const itemId = c.req.param("itemId");
      const body = c.req.valid("json");
      try {
        const changed = await deps.db.withOrg(principal.orgId, async (tx) => {
          const change = await updateItem(tx, principal.orgId, itemId, body, deps.now());
          if (!change) return null;
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "item.update",
            entityType: "item",
            entityId: itemId,
            before: change.before,
            after: change.after,
          });
          // Other cue points, put away or brought back: what the stations planned with it follows.
          if (change.before.lengthMs !== change.after.lengthMs || change.before.archived !== change.after.archived) {
            await followItem(tx, principal.orgId, itemId, deps.now());
          }
          return change.after;
        });
        if (!changed) throw notFound();
        return c.json(changed);
      } catch (error) {
        throw asInvalidReference(error);
      }
    })

    /**
     * The item's audio, sent as it is (`application/octet-stream`) with its name in the
     * `x-file-name` header. The file is measured and stored, and the item plays it from then on:
     * `changed: true` with the item as it is now. The very file the item plays already changes
     * nothing (`changed: false`). A file without audio, or with nothing to hear, is refused
     * (`not_audio`). `cues=measure` takes the item's cue points from the file; without it they
     * are kept as an analysis keeps them.
     */
    .put("/items/:itemId/audio", queryParams(ItemAudioQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const { orgId } = principal;
      const itemId = idParam(c, "itemId", "item");
      const { cues } = c.req.valid("query");
      const found = await deps.db.withOrg(orgId, (tx) => getItem(tx, orgId, itemId));
      if (!found) throw notFound();
      if (Number(c.req.header("content-length") ?? 0) > MAX_ITEM_AUDIO_BYTES) {
        throw invalid([{ path: "", message: TOO_LARGE }]);
      }

      const folder = await mkdtemp(join(deps.bulletins.scratch, "upload-"));
      try {
        const path = join(folder, "upload");
        const bytes = await saveBody(c.req.raw.body, path, MAX_ITEM_AUDIO_BYTES, TOO_LARGE);
        if (bytes === 0) throw invalid([{ path: "", message: "Send the audio file as the body of the request." }]);
        const fileName = sentName(c.req.header("x-file-name"));
        return c.json(await takeAudio(deps, principal, itemId, { path, name: fileName }, cues));
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    })

    /**
     * An upload of the item's audio that goes to the bucket directly (`{ bytes }`), for a file
     * larger than a deployed API takes in one request. The answer is the address to PUT the
     * bytes to, as they are, and the ticket to name the upload by once they are sent
     * (`.../audio/uploaded`). Where uploads do not go to a bucket, `sendTo` is null: send the
     * file with `PUT .../audio` instead.
     */
    .post("/items/:itemId/audio/upload", jsonBody(NewItemUpload), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const { orgId } = principal;
      const itemId = idParam(c, "itemId", "item");
      const { bytes } = c.req.valid("json");
      if (bytes > MAX_ITEM_AUDIO_BYTES) throw invalid([{ path: "bytes", message: TOO_LARGE }]);
      const found = await deps.db.withOrg(orgId, (tx) => getItem(tx, orgId, itemId));
      if (!found) throw notFound();
      if (deps.uploads === undefined) return c.json({ sendTo: null, upload: null });

      const object = `${UPLOADS}/${orgId}/${crypto.randomUUID()}`;
      const sendTo = await deps.uploads.open(object, bytes, new URL(deps.publicUrl).origin);
      const ticket: UploadTicket = { object, bytes, until: deps.now().getTime() + UPLOAD_DAYS * DAY_MS };
      const upload = await deps.bulletins.secrets.seal(JSON.stringify(ticket), uploadContext(orgId, itemId));
      return c.json({ sendTo, upload });
    })

    /**
     * The upload `.../audio/upload` opened has been sent: the file is measured and stored as
     * `PUT .../audio` does it, with the same answer, and the upload is removed. One that has not
     * arrived whole is refused (`not_sent`), and so is a ticket of another item, of another
     * organisation or one too old (`not_an_upload`).
     */
    .post("/items/:itemId/audio/uploaded", queryParams(ItemAudioQuery), jsonBody(ItemUploaded), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const { orgId } = principal;
      const itemId = idParam(c, "itemId", "item");
      const { cues } = c.req.valid("query");
      const body = c.req.valid("json");
      const uploads = deps.uploads;
      if (uploads === undefined) throw notFound();
      const ticket = await openTicket(deps, body.upload, orgId, itemId);
      const sent = await uploads.file(ticket.object);
      if (sent === null || sent.bytes !== ticket.bytes) {
        throw refused("not_sent", "The file has not arrived whole. Send it again.");
      }
      try {
        return c.json(
          await takeAudio(deps, principal, itemId, { path: sent.path, name: sentName(body.name ?? undefined) }, cues),
        );
      } finally {
        await uploads.remove(ticket.object);
      }
    })

    .get("/categories", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const categories = await deps.db.withOrg(principal.orgId, (tx) => listCategories(tx, principal.orgId));
      return c.json({ categories });
    })

    .post("/categories", jsonBody(NewCategory), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const body = c.req.valid("json");
      const created = { id: newId("category"), parentId: body.parentId, name: body.name };
      try {
        await deps.db.withOrg(principal.orgId, async (tx) => {
          await tx.insert(category).values({ ...created, orgId: principal.orgId, nameKey: nameKey(body.name) });
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "category.create",
            entityType: "category",
            entityId: created.id,
            after: created,
          });
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("name_taken", "A category with this name exists here already.");
        throw asInvalidReference(error);
      }
      return c.json({ ...created, items: 0 }, 201);
    })

    .patch("/categories/:categoryId", jsonBody(CategoryPatch), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const categoryId = c.req.param("categoryId");
      const body = c.req.valid("json");
      const mine = and(eq(category.orgId, principal.orgId), eq(category.id, categoryId));
      try {
        const changed = await deps.db.withOrg(principal.orgId, async (tx) => {
          const [row] = await tx.select().from(category).where(mine).for("update");
          if (!row) return null;
          const before = { id: row.id, parentId: row.parentId, name: row.name };
          const after = {
            id: row.id,
            parentId: body.parentId === undefined ? row.parentId : body.parentId,
            name: body.name ?? row.name,
          };
          if (after.parentId !== null && after.parentId !== before.parentId) {
            if (await wouldLoop(tx, categoryId, after.parentId)) {
              throw invalid([{ path: "parentId", message: "A category cannot sit below itself." }]);
            }
          }
          await tx
            .update(category)
            .set({ parentId: after.parentId, name: after.name, nameKey: nameKey(after.name) })
            .where(mine);
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "category.update",
            entityType: "category",
            entityId: categoryId,
            before,
            after,
          });
          return after;
        });
        if (!changed) throw notFound();
        return c.json(changed);
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("name_taken", "A category with this name exists here already.");
        throw asInvalidReference(error);
      }
    })

    .delete("/categories/:categoryId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const categoryId = c.req.param("categoryId");
      try {
        const removed = await deps.db.withOrg(principal.orgId, async (tx) => {
          const [row] = await tx
            .delete(category)
            .where(and(eq(category.orgId, principal.orgId), eq(category.id, categoryId)))
            .returning();
          if (!row) return false;
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "category.remove",
            entityType: "category",
            entityId: categoryId,
            before: { id: row.id, parentId: row.parentId, name: row.name },
          });
          return true;
        });
        if (!removed) throw notFound();
      } catch (error) {
        if (isInUse(error)) {
          throw conflict("category_in_use", "Move its items and sub-categories elsewhere first.");
        }
        throw error;
      }
      return c.body(null, 204);
    })

    .get("/artists", queryParams(ArtistQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const query = c.req.valid("query");
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => listArtists(tx, principal.orgId, query)));
    })

    .patch("/artists/:artistId", jsonBody(ArtistPatch), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const artistId = c.req.param("artistId");
      const body = c.req.valid("json");
      const mine = and(eq(artist.orgId, principal.orgId), eq(artist.id, artistId));
      try {
        const changed = await deps.db.withOrg(principal.orgId, async (tx) => {
          const [row] = await tx.select().from(artist).where(mine).for("update");
          if (!row) return null;
          await tx
            .update(artist)
            .set({ name: body.name, nameKey: nameKey(body.name) })
            .where(mine);
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "artist.update",
            entityType: "artist",
            entityId: artistId,
            before: { name: row.name },
            after: { name: body.name },
          });
          return { id: artistId, name: body.name };
        });
        if (!changed) throw notFound();
        return c.json(changed);
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("name_taken", "An artist with this name exists already.");
        throw error;
      }
    })

    .get("/day-parts", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const dayParts = await deps.db.withOrg(principal.orgId, (tx) => listDayParts(tx, principal.orgId));
      return c.json({ dayParts });
    })

    .post("/day-parts", jsonBody(NewDayPart), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const body = c.req.valid("json");
      const created = { id: newId("dayPart"), name: body.name, hours: body.hours };
      try {
        await deps.db.withOrg(principal.orgId, async (tx) => {
          await tx.insert(dayPart).values({ ...created, orgId: principal.orgId, nameKey: nameKey(body.name) });
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "day_part.create",
            entityType: "day_part",
            entityId: created.id,
            after: created,
          });
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("name_taken", "A day part with this name exists already.");
        throw error;
      }
      return c.json({ ...created, items: 0 }, 201);
    })

    .patch("/day-parts/:dayPartId", jsonBody(DayPartPatch), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const dayPartId = c.req.param("dayPartId");
      const body = c.req.valid("json");
      const mine = and(eq(dayPart.orgId, principal.orgId), eq(dayPart.id, dayPartId));
      try {
        const changed = await deps.db.withOrg(principal.orgId, async (tx) => {
          const [row] = await tx.select().from(dayPart).where(mine).for("update");
          if (!row) return null;
          const before = { id: row.id, name: row.name, hours: row.hours };
          const after = { id: row.id, name: body.name ?? row.name, hours: body.hours ?? row.hours };
          await tx
            .update(dayPart)
            .set({ name: after.name, nameKey: nameKey(after.name), hours: after.hours })
            .where(mine);
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "day_part.update",
            entityType: "day_part",
            entityId: dayPartId,
            before,
            after,
          });
          return after;
        });
        if (!changed) throw notFound();
        return c.json(changed);
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("name_taken", "A day part with this name exists already.");
        throw error;
      }
    })

    .delete("/day-parts/:dayPartId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const dayPartId = c.req.param("dayPartId");
      try {
        const removed = await deps.db.withOrg(principal.orgId, async (tx) => {
          const [row] = await tx
            .delete(dayPart)
            .where(and(eq(dayPart.orgId, principal.orgId), eq(dayPart.id, dayPartId)))
            .returning();
          if (!row) return false;
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "day_part.remove",
            entityType: "day_part",
            entityId: dayPartId,
            before: { id: row.id, name: row.name, hours: row.hours },
          });
          return true;
        });
        if (!removed) throw notFound();
      } catch (error) {
        if (isInUse(error)) throw conflict("day_part_in_use", "Items still use this day part.");
        throw error;
      }
      return c.body(null, 204);
    })

    .get("/attributes", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.view");
      const attributes = await deps.db.withOrg(principal.orgId, (tx) => listAttributes(tx, principal.orgId));
      return c.json({ attributes });
    })

    .post("/attributes", jsonBody(NewAttribute), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const body = c.req.valid("json");
      try {
        const created = await deps.db.withOrg(principal.orgId, async (tx) => {
          const made = await createAttribute(tx, principal.orgId, body);
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "attribute.create",
            entityType: "attribute",
            entityId: made.id,
            after: made,
          });
          return made;
        });
        return c.json(created, 201);
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("name_taken", "An attribute with this name exists already.");
        throw error;
      }
    })

    .patch("/attributes/:attributeId", jsonBody(AttributePatch), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const attributeId = c.req.param("attributeId");
      const body = c.req.valid("json");
      try {
        const changed = await deps.db.withOrg(principal.orgId, async (tx) => {
          const change = await updateAttribute(tx, principal.orgId, attributeId, body);
          if (!change) return null;
          await writeAudit(tx, {
            orgId: principal.orgId,
            actor: { kind: "user", id: principal.userId },
            action: "attribute.update",
            entityType: "attribute",
            entityId: attributeId,
            before: change.before,
            after: change.after,
          });
          return change.after;
        });
        if (!changed) throw notFound();
        return c.json(changed);
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("name_taken", "An attribute with this name exists already.");
        throw error;
      }
    })

    .delete("/attributes/:attributeId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "library.edit");
      const attributeId = c.req.param("attributeId");
      const removed = await deps.db.withOrg(principal.orgId, async (tx) => {
        const [before] = await listAttributes(tx, principal.orgId, attributeId);
        if (!before) return false;
        // Its values go with it, and the items' use of them.
        await tx.delete(attribute).where(and(eq(attribute.orgId, principal.orgId), eq(attribute.id, attributeId)));
        await writeAudit(tx, {
          orgId: principal.orgId,
          actor: { kind: "user", id: principal.userId },
          action: "attribute.remove",
          entityType: "attribute",
          entityId: attributeId,
          before,
        });
        return true;
      });
      if (!removed) throw notFound();
      return c.body(null, 204);
    });
