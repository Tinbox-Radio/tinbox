import { describe, expect, test } from "bun:test";
import type { StationRole } from "@tinbox/db/schema";
import { ALL_PERMISSIONS, canAtStation, canInOrg, permissionsAtStation, type Principal } from "./permissions.ts";

const member = (roles: Record<string, StationRole[]>): Principal => ({
  userId: "usr_x",
  orgId: "org_x",
  orgRole: "member",
  stationRoles: new Map(Object.entries(roles).map(([station, list]) => [station, new Set(list)])),
});

describe("permissions", () => {
  test("an owner may do everything at every station", () => {
    const owner: Principal = { ...member({}), orgRole: "owner" };
    for (const permission of ALL_PERMISSIONS) {
      expect(canAtStation(owner, permission, "stn_any")).toBe(true);
      expect(canInOrg(owner, permission)).toBe(true);
    }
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

  test("only owners manage the organisation, whatever the station role", () => {
    expect(canInOrg(member({ stn_a: ["admin"] }), "org.manage")).toBe(false);
    expect(canAtStation(member({ stn_a: ["admin"] }), "org.manage", "stn_a")).toBe(false);
  });

  test("several roles at one station add up", () => {
    const both = member({ stn_a: ["viewer", "admin"] });
    expect(permissionsAtStation(both, "stn_a")).toEqual(["station.view", "station.manage", "audit.view"]);
  });
});
