import { describe, expect, test } from "bun:test";
import type { StationRole } from "@tinbox/db/schema";
import {
  ALL_ORG_PERMISSIONS,
  ALL_STATION_PERMISSIONS,
  canAtStation,
  canInOrg,
  permissionsAtStation,
  permissionsInOrg,
  type Principal,
} from "./permissions.ts";

const member = (roles: Record<string, StationRole[]>): Principal => ({
  userId: "usr_x",
  orgId: "org_x",
  orgRole: "member",
  stationRoles: new Map(Object.entries(roles).map(([station, list]) => [station, new Set(list)])),
});

describe("permissions", () => {
  test("an owner may do everything, at every station and in the organisation", () => {
    const owner: Principal = { ...member({}), orgRole: "owner" };
    expect(permissionsAtStation(owner, "stn_any")).toEqual([...ALL_STATION_PERMISSIONS]);
    expect(permissionsInOrg(owner)).toEqual([...ALL_ORG_PERMISSIONS]);
  });

  test("a member with no role at a station may do nothing there", () => {
    const viewerElsewhere = member({ stn_a: ["viewer"] });
    expect(permissionsAtStation(viewerElsewhere, "stn_b")).toEqual([]);
  });

  test("roles are per station", () => {
    const mixed = member({ stn_a: ["admin"], stn_b: ["viewer"] });
    expect(canAtStation(mixed, "station.manage", "stn_a")).toBe(true);
    expect(canAtStation(mixed, "station.manage", "stn_b")).toBe(false);
    expect(canAtStation(mixed, "station.view", "stn_b")).toBe(true);
  });

  test("ads are planned by the sales team, and who the clients are is not for every viewer", () => {
    const sales = member({ stn_a: ["ad_sales"] });
    expect(canAtStation(sales, "ads.plan", "stn_a")).toBe(true);
    expect(canAtStation(sales, "programming.edit", "stn_a")).toBe(false);
    expect(canAtStation(member({ stn_a: ["programmer"] }), "ads.plan", "stn_a")).toBe(false);
    expect(canInOrg(member({ stn_a: ["viewer"] }), "ads.view")).toBe(false);
    expect(canInOrg(member({ stn_a: ["bulletin_editor"] }), "ads.view")).toBe(false);
  });

  test("a bulletin editor sends in bulletins, says a late one is seen, and changes nothing else", () => {
    const editor = member({ stn_a: ["bulletin_editor"] });
    expect(permissionsAtStation(editor, "stn_a")).toEqual(["station.view", "bulletins.edit", "alerts.acknowledge"]);
    expect(canAtStation(editor, "bulletins.edit", "stn_b")).toBe(false);
    expect(canAtStation(member({ stn_a: ["viewer"] }), "bulletins.edit", "stn_a")).toBe(false);
    expect(canAtStation(member({ stn_a: ["ad_sales"] }), "bulletins.edit", "stn_a")).toBe(false);
  });

  test("only owners manage the organisation, whatever the station role", () => {
    expect(canInOrg(member({ stn_a: ["admin"] }), "org.manage")).toBe(false);
  });

  test("several roles at one station add up", () => {
    const both = member({ stn_a: ["viewer", "admin"] });
    expect(permissionsAtStation(both, "stn_a")).toEqual([
      "station.view",
      "station.manage",
      "audit.view",
      "programming.edit",
      "ads.plan",
      "bulletins.edit",
      "boxes.manage",
      "alerts.acknowledge",
      "monitoring.manage",
    ]);
  });

  test("who works on the programme may say an alert is seen; only an admin sets who hears of them", () => {
    for (const role of ["admin", "programmer", "bulletin_editor"] as const) {
      expect(canAtStation(member({ stn_a: [role] }), "alerts.acknowledge", "stn_a")).toBe(true);
    }
    for (const role of ["ad_sales", "viewer"] as const) {
      expect(canAtStation(member({ stn_a: [role] }), "alerts.acknowledge", "stn_a")).toBe(false);
    }
    for (const role of ["programmer", "ad_sales", "bulletin_editor", "viewer"] as const) {
      expect(canAtStation(member({ stn_a: [role] }), "monitoring.manage", "stn_a")).toBe(false);
    }
    expect(canAtStation(member({ stn_a: ["admin"] }), "monitoring.manage", "stn_a")).toBe(true);
    expect(canAtStation(member({ stn_a: ["admin"] }), "monitoring.manage", "stn_b")).toBe(false);
  });

  test("only a station's admin handles its boxes", () => {
    for (const role of ["programmer", "ad_sales", "bulletin_editor", "viewer"] as const) {
      expect(canAtStation(member({ stn_a: [role] }), "boxes.manage", "stn_a")).toBe(false);
    }
    expect(canAtStation(member({ stn_a: ["admin"] }), "boxes.manage", "stn_a")).toBe(true);
    expect(canAtStation(member({ stn_a: ["admin"] }), "boxes.manage", "stn_b")).toBe(false);
  });

  test("what the stations share needs the role at any one station", () => {
    const programmerSomewhere = member({ stn_a: ["viewer"], stn_b: ["programmer"] });
    expect(permissionsInOrg(programmerSomewhere)).toEqual(["library.view", "library.edit", "ads.view"]);
    expect(permissionsInOrg(member({ stn_a: ["ad_sales"] }))).toEqual(["library.view", "ads.view", "ads.edit"]);
    expect(permissionsInOrg(member({}))).toEqual([]);
  });
});
