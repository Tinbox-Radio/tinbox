import { isForeignKeyViolation, isUniqueViolation, type Tx } from "@tinbox/db";
import { Hono, type Context } from "hono";
import type { z } from "zod";
import { writeAudit } from "../audit.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, forbidden, invalid, jsonBody, notFound, queryParams } from "../http.ts";
import { canAtStation, type Principal } from "../permissions.ts";
import { idParam, requireInOrg, requireMember, requireUser, type OrgEnv } from "../principal.ts";
import {
  AdvertiserPatch,
  AdvertiserQuery,
  CampaignBody,
  CampaignQuery,
  NewAdvertiser,
  RenewalsQuery,
  SectorBody,
  SpotBody,
  SpotQuery,
} from "../schemas-ads.ts";
import { renewals } from "../services/ad-reports.ts";
import {
  campaignsUsing,
  createAdvertiser,
  createCampaign,
  createSector,
  deleteAdvertiser,
  deleteCampaign,
  deleteSector,
  deleteSpot,
  listAdvertisers,
  listCampaigns,
  listSectors,
  listSpots,
  putSpot,
  readAdvertiser,
  readCampaign,
  renameSector,
  replaceCampaign,
  replanCampaigns,
  updateAdvertiser,
  type CampaignProblem,
} from "../services/ads.ts";

/** What a change did, for the audit trail and the reply. */
interface Done<T> {
  entityId: string;
  before?: unknown;
  after?: unknown;
  value: T;
}

/**
 * Runs one change to the organisation's ads in a transaction with its audit entry. A name that
 * is taken answers 409; a reference to something that is not there answers 400 when saving and
 * 409 when removing (something still uses it).
 */
async function change<T>(
  deps: AppDeps,
  c: Context<OrgEnv>,
  action: string,
  work: (tx: Tx, orgId: string, principal: Principal) => Promise<Done<T> | null>,
): Promise<T> {
  const principal = c.get("principal");
  requireInOrg(principal, "ads.edit");
  const [entityType = action] = action.split(".");
  try {
    const done = await deps.db.withOrg(principal.orgId, async (tx) => {
      const result = await work(tx, principal.orgId, principal);
      if (!result) return null;
      await writeAudit(tx, {
        orgId: principal.orgId,
        actor: { kind: "user", id: principal.userId },
        action,
        entityType,
        entityId: result.entityId,
        before: result.before,
        after: result.after,
      });
      return result;
    });
    if (!done) throw notFound();
    return done.value;
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("name_taken", "This name is in use already.");
    if (isForeignKeyViolation(error)) {
      if (action.endsWith(".delete")) throw conflict("in_use", "Something still uses this, so it cannot be removed.");
      throw invalid([{ path: "", message: "Names something that does not exist in this organisation." }]);
    }
    throw error;
  }
}

const campaignProblem = (problem: CampaignProblem) =>
  problem.outcome === "not_the_advertisers_spot"
    ? invalid([{ path: "spots", message: `${problem.itemId} is not a spot of this advertiser.` }])
    : invalid([{ path: "rules", message: `${problem.ruleId} is not a rule of this campaign at that station.` }]);

/**
 * A campaign's rules say what plays at a station, so saving them takes the right to plan that
 * station's ads: at every station the campaign runs at before or after the change.
 */
function requireStations(principal: Principal, stationIds: Iterable<string>): void {
  for (const stationId of new Set(stationIds)) {
    if (!canAtStation(principal, "ads.plan", stationId)) throw forbidden();
  }
}

const stationsOf = (body: z.output<typeof CampaignBody>): string[] => body.rules.map((rule) => rule.stationId);

/**
 * Everything under `/api/orgs/:orgId/ads`: sectors, advertisers, their spots and campaigns. They
 * belong to the organisation, so a role at any of its stations that allows the action is enough;
 * what a campaign asks of a station also takes `ads.plan` there.
 */
export const adsRoutes = (deps: AppDeps) =>
  new Hono<OrgEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))

    .get("/sectors", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "ads.view");
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => listSectors(tx, principal.orgId)));
    })
    .post("/sectors", jsonBody(SectorBody), async (c) => {
      const { name } = c.req.valid("json");
      const made = await change(deps, c, "sector.create", async (tx, orgId) => {
        const value = await createSector(tx, orgId, name, deps.now());
        return { entityId: value.id, after: value, value };
      });
      return c.json(made, 201);
    })
    .put("/sectors/:sectorId", jsonBody(SectorBody), async (c) => {
      const sectorId = idParam(c, "sectorId", "sector");
      const { name } = c.req.valid("json");
      const saved = await change(deps, c, "sector.update", async (tx, orgId) => {
        const done = await renameSector(tx, orgId, sectorId, name);
        return done && { entityId: sectorId, ...done, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/sectors/:sectorId", async (c) => {
      const sectorId = idParam(c, "sectorId", "sector");
      await change(deps, c, "sector.delete", async (tx, orgId) => {
        const gone = await deleteSector(tx, orgId, sectorId);
        return gone && { entityId: sectorId, before: gone, value: gone };
      });
      return c.body(null, 204);
    })

    .get("/advertisers", queryParams(AdvertiserQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "ads.view");
      const { archived } = c.req.valid("query");
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => listAdvertisers(tx, principal.orgId, archived)));
    })
    .post("/advertisers", jsonBody(NewAdvertiser), async (c) => {
      const body = c.req.valid("json");
      const made = await change(deps, c, "advertiser.create", async (tx, orgId) => {
        const value = await createAdvertiser(tx, orgId, body, deps.now());
        return { entityId: value.id, after: value, value };
      });
      return c.json(made, 201);
    })
    .get("/advertisers/:advertiserId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "ads.view");
      const advertiserId = idParam(c, "advertiserId", "advertiser");
      const found = await deps.db.withOrg(principal.orgId, (tx) => readAdvertiser(tx, principal.orgId, advertiserId));
      if (!found) throw notFound();
      return c.json(found);
    })
    .patch("/advertisers/:advertiserId", jsonBody(AdvertiserPatch), async (c) => {
      const advertiserId = idParam(c, "advertiserId", "advertiser");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "advertiser.update", async (tx, orgId) => {
        const done = await updateAdvertiser(tx, orgId, advertiserId, body, deps.now());
        if (!done) return null;
        // Another sector changes which spots its campaigns keep out of a break.
        if (done.before.sectorId !== done.after.sectorId) {
          await replanCampaigns(tx, orgId, await campaignsUsing(tx, orgId, { advertiserId }, deps.now()), deps.now());
        }
        return { entityId: advertiserId, ...done, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/advertisers/:advertiserId", async (c) => {
      const advertiserId = idParam(c, "advertiserId", "advertiser");
      await change(deps, c, "advertiser.delete", async (tx, orgId) => {
        const gone = await deleteAdvertiser(tx, orgId, advertiserId);
        return gone && { entityId: advertiserId, before: gone, value: gone };
      });
      return c.body(null, 204);
    })

    .get("/spots", queryParams(SpotQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "ads.view");
      const query = c.req.valid("query");
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => listSpots(tx, principal.orgId, query)));
    })
    .put("/spots/:itemId", jsonBody(SpotBody), async (c) => {
      const itemId = idParam(c, "itemId", "item");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "spot.update", async (tx, orgId) => {
        const done = await putSpot(tx, orgId, itemId, body, deps.now());
        if (done.outcome !== "done") {
          if (done.outcome === "not_found") return null;
          if (done.outcome === "in_a_campaign") {
            throw conflict("in_use", "A campaign of its advertiser plays this spot, so it stays theirs.");
          }
          throw conflict("not_a_spot", "Only a spot or a promo from the library can be an advertiser's spot.");
        }
        // Another voice or another advertiser changes which spots it may share a break with.
        if (done.before && (done.before.voice !== done.after.voice || done.before.advertiserId !== body.advertiserId)) {
          await replanCampaigns(tx, orgId, await campaignsUsing(tx, orgId, { itemId }, deps.now()), deps.now());
        }
        return { entityId: itemId, before: done.before, after: done.after, value: done.after };
      });
      return c.json(saved);
    })
    .delete("/spots/:itemId", async (c) => {
      const itemId = idParam(c, "itemId", "item");
      await change(deps, c, "spot.delete", async (tx, orgId) => {
        const gone = await deleteSpot(tx, orgId, itemId);
        return gone && { entityId: itemId, before: gone, value: gone };
      });
      return c.body(null, 204);
    })

    /** The campaigns that end soon, or just ended, with what each client has booked after. */
    .get("/reports/renewals", queryParams(RenewalsQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "ads.view");
      const window = c.req.valid("query");
      return c.json(await deps.db.withOrg(principal.orgId, (tx) => renewals(tx, principal.orgId, window, deps.now())));
    })

    .get("/campaigns", queryParams(CampaignQuery), async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "ads.view");
      const query = c.req.valid("query");
      return c.json(
        await deps.db.withOrg(principal.orgId, (tx) => listCampaigns(tx, principal.orgId, query, deps.now())),
      );
    })
    .post("/campaigns", jsonBody(CampaignBody), async (c) => {
      const body = c.req.valid("json");
      requireStations(c.get("principal"), stationsOf(body));
      const made = await change(deps, c, "campaign.create", async (tx, orgId) => {
        const done = await createCampaign(tx, orgId, body, deps.now());
        if (done.outcome === "not_found") return null;
        if (done.outcome !== "done") throw campaignProblem(done);
        return { entityId: done.after.id, after: done.after, value: { ...done.after, planning: done.planning } };
      });
      return c.json(made, 201);
    })
    .get("/campaigns/:campaignId", async (c) => {
      const principal = c.get("principal");
      requireInOrg(principal, "ads.view");
      const campaignId = idParam(c, "campaignId", "campaign");
      const found = await deps.db.withOrg(principal.orgId, (tx) =>
        readCampaign(tx, principal.orgId, campaignId, deps.now()),
      );
      if (!found) throw notFound();
      return c.json(found);
    })
    .put("/campaigns/:campaignId", jsonBody(CampaignBody), async (c) => {
      const campaignId = idParam(c, "campaignId", "campaign");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "campaign.update", async (tx, orgId, principal) => {
        const before = await readCampaign(tx, orgId, campaignId, deps.now());
        if (!before) return null;
        requireStations(principal, [...stationsOf(body), ...before.rules.map((rule) => rule.stationId)]);
        const done = await replaceCampaign(tx, orgId, campaignId, body, deps.now());
        if (done.outcome === "not_found") return null;
        if (done.outcome !== "done") throw campaignProblem(done);
        return {
          entityId: campaignId,
          before: done.before,
          after: done.after,
          value: { ...done.after, planning: done.planning },
        };
      });
      return c.json(saved);
    })
    .delete("/campaigns/:campaignId", async (c) => {
      const campaignId = idParam(c, "campaignId", "campaign");
      await change(deps, c, "campaign.delete", async (tx, orgId, principal) => {
        const before = await readCampaign(tx, orgId, campaignId, deps.now());
        if (!before) return null;
        requireStations(
          principal,
          before.rules.map((rule) => rule.stationId),
        );
        const done = await deleteCampaign(tx, orgId, campaignId, deps.now());
        if (done.outcome !== "done") {
          if (done.outcome === "not_found") return null;
          throw conflict("has_aired", "Its spots have been on air. Cancel it instead: it stays in the reports.");
        }
        return { entityId: campaignId, before: done.before, value: done.before };
      });
      return c.body(null, 204);
    });
