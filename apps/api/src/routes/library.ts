import { isUniqueViolation, nameKey, newId, postgresError } from "@tinbox/db";
import { artist, attribute, category, dayPart } from "@tinbox/db/schema";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, invalid, jsonBody, notFound, queryParams } from "../http.ts";
import { requireInOrg, requireMember, requireUser, type OrgEnv } from "../principal.ts";
import {
  ArtistPatch,
  ArtistQuery,
  AttributePatch,
  CategoryPatch,
  DayPartPatch,
  ItemPatch,
  ItemQuery,
  NewAttribute,
  NewCategory,
  NewDayPart,
  NewItem,
} from "../schemas-library.ts";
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
          return change.after;
        });
        if (!changed) throw notFound();
        return c.json(changed);
      } catch (error) {
        throw asInvalidReference(error);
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
