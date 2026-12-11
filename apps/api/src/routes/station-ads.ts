import { isForeignKeyViolation, isUniqueViolation, type Tx } from "@tinbox/db";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { writeAudit } from "../audit.ts";
import { csvOf } from "../csv.ts";
import type { AppDeps } from "../deps.ts";
import { conflict, invalid, jsonBody, notFound, queryParams } from "../http.ts";
import { canInOrg, type StationPermission } from "../permissions.ts";
import {
  idParam,
  requireAtStation,
  requireInOrg,
  requireMember,
  requireStation,
  requireUser,
  type StationContext,
  type StationEnv,
} from "../principal.ts";
import {
  AdSourceBody,
  BreaksQuery,
  FillQuery,
  NewPlacement,
  PlacementPatch,
  PlanBody,
  ProofQuery,
  SourceDay,
  SourceDaysQuery,
} from "../schemas-ads.ts";
import {
  addPlacement,
  changePlacement,
  readBreaks,
  removePlacement,
  type PlacementChange,
} from "../services/ad-breaks.ts";
import {
  createAdSource,
  deleteAdSource,
  listAdSources,
  listSourceDays,
  readAdSource,
  receiveSourceDay,
  replaceAdSource,
  withoutClients,
  type AdSourceSaved,
} from "../services/ad-sources.ts";
import type { PlanOutcome } from "../services/ad-plan.ts";
import { fillReport, PROOF_CSV_HEADER, proofReport, proofRows } from "../services/ad-reports.ts";
import { replanAds } from "../services/schedule.ts";

/** The most a source's file of one day may weigh: a busy day is a few hundred lines of 100 bytes. */
const MAX_FILE_BYTES = 1024 * 1024;
const UNPLACED_LINES = 200;

interface Done<T> {
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  value: T;
}

/** Runs a change to the station's ads in one transaction with its audit entry. */
async function change<T>(
  deps: AppDeps,
  c: Context<StationEnv>,
  permission: StationPermission,
  work: (tx: Tx, orgId: string, station: StationContext) => Promise<Done<T> | null>,
): Promise<T> {
  const principal = c.get("principal");
  const station = c.get("station");
  requireAtStation(principal, permission, station.id);
  try {
    const done = await deps.db.withOrg(principal.orgId, async (tx) => {
      const result = await work(tx, principal.orgId, station);
      if (!result) return null;
      await writeAudit(tx, {
        orgId: principal.orgId,
        stationId: station.id,
        actor: { kind: "user", id: principal.userId },
        action: result.action,
        entityType: result.entityType,
        entityId: result.entityId,
        before: result.before,
        after: result.after,
      });
      return result;
    });
    if (!done) throw notFound();
    return done.value;
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("name_taken", "This name is in use already at this station.");
    if (isForeignKeyViolation(error)) {
      if (c.req.method === "DELETE")
        throw conflict("in_use", "Its spots have been on air, so it stays for the reports.");
      throw invalid([{ path: "", message: "Names something that does not exist at this station." }]);
    }
    throw error;
  }
}

const REFUSALS: Record<Exclude<PlacementChange["outcome"], "done" | "not_found">, string> = {
  hour_started: "This hour is on air or over, so its breaks stay as they are.",
  no_such_break: "The hour has no such break.",
  fed_by_source: "An ad source fills this break type: its spots come from the source's file.",
  from_source: "An ad source placed this spot. Change it in that planner.",
  break_full: "The break holds as much as its type allows.",
  not_a_spot: "Only a spot or a promo from the library can go in a break.",
  not_in_campaign: "The campaign does not play this spot at this station that day.",
  planned_by_campaign: "A campaign asked for this play. Change the campaign instead.",
};

/** What planning did, as the reply says it. */
const planJson = (outcome: PlanOutcome) => ({
  from: outcome.from,
  days: outcome.days,
  /** Spots standing in the breaks Tinbox plans, after planning. */
  placed: outcome.placed,
  added: outcome.added,
  removed: outcome.removed,
  hoursChanged: outcome.changed.size,
  /** Plays that got no place: how many, and the first lines of which. */
  unplacedPlays: outcome.unplaced.reduce((sum, line) => sum + line.count, 0),
  unplaced: outcome.unplaced.slice(0, UNPLACED_LINES).map((line) => ({
    ...line,
    hourStartsAt: line.hourStartsAt === null ? null : new Date(line.hourStartsAt).toISOString(),
  })),
});

/** Turns what a placement change answered into the reply's value, or the right refusal. */
function placed(done: PlacementChange) {
  if (done.outcome === "done") return done;
  if (done.outcome === "not_found") return null;
  throw conflict(done.outcome, REFUSALS[done.outcome]);
}

function sourceSaved(done: AdSourceSaved) {
  if (done.outcome === "done") return done;
  if (done.outcome === "not_found") return null;
  if (done.outcome === "fed_by_another") {
    throw conflict("fed_by_another", "Another ad source fills this break type already: one source per break type.");
  }
  throw invalid([{ path: "breaks", message: `${done.breakTypeId} is not a break type of this station.` }]);
}

/**
 * Everything under `/api/orgs/:orgId/stations/:stationId/ads`: the station's breaks and what
 * stands in them, planning, the spots a person places by hand, and its ad sources with their
 * file of the day. Anyone who may see the station may read; `ads.plan` plans and takes in files;
 * an ad source is part of how the station is set up, so `programming.edit` changes it.
 */
export const stationAdsRoutes = (deps: AppDeps) =>
  new Hono<StationEnv>()
    .use(requireUser(deps.auth))
    .use(requireMember(deps.db))
    .use(requireStation(deps.db))

    .get("/breaks", queryParams(BreaksQuery), async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      const { from, days } = c.req.valid("query");
      // Who the spots are for is the sales team's business: others see the spots, not the clients.
      const withNames = canInOrg(principal, "ads.view");
      return c.json(
        await deps.db.withOrg(principal.orgId, (tx) =>
          readBreaks(tx, principal.orgId, station, from, days, deps.now(), withNames),
        ),
      );
    })
    .post("/plan", jsonBody(PlanBody), async (c) => {
      const body = c.req.valid("json");
      const station = c.get("station");
      const principal = c.get("principal");
      requireAtStation(principal, "ads.plan", station.id);
      // A dry run changes nothing, so it leaves no trace either.
      if (body.dryRun) {
        const outcome = await deps.db.withOrg(principal.orgId, (tx) =>
          replanAds(tx, principal.orgId, station, body, deps.now(), true),
        );
        return c.json(planJson(outcome));
      }
      const result = await change(deps, c, "ads.plan", async (tx, orgId) => {
        const value = planJson(await replanAds(tx, orgId, station, body, deps.now()));
        const { unplaced: _lines, ...summary } = value;
        return { action: "ads.plan", entityType: "ads", entityId: station.id, after: { ...body, ...summary }, value };
      });
      return c.json(result);
    })

    .post("/placements", jsonBody(NewPlacement), async (c) => {
      const body = c.req.valid("json");
      const made = await change(deps, c, "ads.plan", async (tx, orgId, station) => {
        const done = placed(await addPlacement(tx, orgId, station, body, deps.now()));
        if (!done?.after) return null;
        return {
          action: "ad_placement.create",
          entityType: "ad_placement",
          entityId: done.after.id,
          after: done.after,
          value: done.after,
        };
      });
      return c.json(made, 201);
    })
    .patch("/placements/:placementId", jsonBody(PlacementPatch), async (c) => {
      const placementId = idParam(c, "placementId", "adPlacement");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "ads.plan", async (tx, orgId, station) => {
        const done = placed(await changePlacement(tx, orgId, station, placementId, body, deps.now()));
        if (!done) return null;
        return {
          action: "ad_placement.update",
          entityType: "ad_placement",
          entityId: placementId,
          before: done.before,
          after: done.after,
          // Null when the planner took an unlocked spot away to place the play elsewhere.
          value: { placement: done.after },
        };
      });
      return c.json(saved);
    })
    .delete("/placements/:placementId", async (c) => {
      const placementId = idParam(c, "placementId", "adPlacement");
      await change(deps, c, "ads.plan", async (tx, orgId, station) => {
        const done = placed(await removePlacement(tx, orgId, station, placementId, deps.now()));
        if (!done) return null;
        return {
          action: "ad_placement.delete",
          entityType: "ad_placement",
          entityId: placementId,
          before: done.before,
          value: done.before,
        };
      });
      return c.body(null, 204);
    })

    .get("/sources", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      return c.json(await deps.db.withOrg(orgId, (tx) => listAdSources(tx, orgId, stationId)));
    })
    .post("/sources", jsonBody(AdSourceBody), async (c) => {
      const body = c.req.valid("json");
      const made = await change(deps, c, "programming.edit", async (tx, orgId, station) => {
        const done = sourceSaved(await createAdSource(tx, orgId, station, body, deps.now()));
        if (!done) return null;
        return {
          action: "ad_source.create",
          entityType: "ad_source",
          entityId: done.after.id,
          after: done.after,
          value: done.after,
        };
      });
      return c.json(made, 201);
    })
    .get("/sources/:sourceId", async (c) => {
      const { orgId } = c.get("principal");
      const { id: stationId } = c.get("station");
      const sourceId = idParam(c, "sourceId", "adSource");
      const found = await deps.db.withOrg(orgId, (tx) => readAdSource(tx, orgId, stationId, sourceId));
      if (!found) throw notFound();
      return c.json(found);
    })
    .put("/sources/:sourceId", jsonBody(AdSourceBody), async (c) => {
      const sourceId = idParam(c, "sourceId", "adSource");
      const body = c.req.valid("json");
      const saved = await change(deps, c, "programming.edit", async (tx, orgId, station) => {
        const done = sourceSaved(await replaceAdSource(tx, orgId, station, sourceId, body, deps.now()));
        if (!done) return null;
        return {
          action: "ad_source.update",
          entityType: "ad_source",
          entityId: sourceId,
          before: done.before,
          after: done.after,
          value: done.after,
        };
      });
      return c.json(saved);
    })
    .delete("/sources/:sourceId", async (c) => {
      const sourceId = idParam(c, "sourceId", "adSource");
      await change(deps, c, "programming.edit", async (tx, orgId, station) => {
        const gone = await deleteAdSource(tx, orgId, station, sourceId, deps.now());
        return (
          gone && { action: "ad_source.delete", entityType: "ad_source", entityId: sourceId, before: gone, value: gone }
        );
      });
      return c.body(null, 204);
    })

    /**
     * Proof of play: the planned spots of a period against the play log, per advertiser,
     * campaign and spot. It names the clients, so it needs `ads.view`. `format=csv` answers with
     * every line as a file for a spreadsheet, in the station's own time.
     */
    .get("/reports/proof", queryParams(ProofQuery), async (c) => {
      const principal = c.get("principal");
      const station = c.get("station");
      requireInOrg(principal, "ads.view");
      const { format, ...query } = c.req.valid("query");
      const filter = { ...query, lines: query.lines || format === "csv" };
      const report = await deps.db.withOrg(principal.orgId, (tx) => proofReport(tx, principal.orgId, station, filter));
      if (format === "json") return c.json(report);
      return c.body(csvOf(PROOF_CSV_HEADER, proofRows(report, station.timezone)), 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="proof-of-play-${query.from}-${query.to}.csv"`,
      });
    })
    /** How full the breaks are. It names no client: anyone who sees the station may read it. */
    .get("/reports/fill", queryParams(FillQuery), async (c) => {
      const { orgId } = c.get("principal");
      const station = c.get("station");
      const { from, days } = c.req.valid("query");
      return c.json(await deps.db.withOrg(orgId, (tx) => fillReport(tx, orgId, station, from, days, deps.now())));
    })

    .get("/sources/:sourceId/days", queryParams(SourceDaysQuery), async (c) => {
      const principal = c.get("principal");
      const { orgId } = principal;
      const { id: stationId } = c.get("station");
      const sourceId = idParam(c, "sourceId", "adSource");
      const { from, days } = c.req.valid("query");
      const found = await deps.db.withOrg(orgId, (tx) => listSourceDays(tx, orgId, stationId, sourceId, from, days));
      if (!found) throw notFound();
      // A spot the library does not know names its client: only for who may see the clients.
      return c.json(canInOrg(principal, "ads.view") ? found : found.map(withoutClients));
    })
    /**
     * The source's file for a day, sent as it is (`application/octet-stream`), with its name in
     * the `x-file-name` header if it has one. Sending a day again replaces what the source placed
     * in the hours that have not started.
     */
    .put(
      "/sources/:sourceId/days/:day",
      bodyLimit({
        maxSize: MAX_FILE_BYTES,
        onError: () => {
          throw invalid([{ path: "", message: "The file is larger than a day's file can be." }]);
        },
      }),
      async (c) => {
        const sourceId = idParam(c, "sourceId", "adSource");
        const day = SourceDay.safeParse(c.req.param("day"));
        if (!day.success) throw notFound();
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const name = c.req.header("x-file-name")?.trim().slice(0, 200);
        const saved = await change(deps, c, "ads.plan", async (tx, orgId, station) => {
          const done = await receiveSourceDay(
            tx,
            orgId,
            station,
            sourceId,
            day.data,
            { bytes, name: name === undefined || name === "" ? null : name },
            deps.now(),
          );
          if (done.outcome === "not_found") return null;
          if (done.outcome === "other_day") {
            throw invalid([{ path: "", message: `The file is for ${done.day}, not for ${day.data}.` }]);
          }
          return {
            action: "ad_source_day.receive",
            entityType: "ad_source_day",
            entityId: `${sourceId}:${day.data}`,
            before: done.before,
            after: done.day,
            value: { ...done.day, hoursChanged: done.hoursChanged },
          };
        });
        return c.json(canInOrg(c.get("principal"), "ads.view") ? saved : { ...saved, ...withoutClients(saved) });
      },
    );
