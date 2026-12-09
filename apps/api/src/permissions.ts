import type { OrgRole, StationRole } from "@tinbox/db/schema";

/**
 * The one permission table: what each station role may do. Owners of the organisation may do
 * everything, at every station.
 *
 * Each module adds its permissions here; nothing else in the API decides access.
 */

/**
 * At one station: the member needs one of these roles at that station. An empty list means
 * owners only.
 */
export const STATION_PERMISSIONS = {
  /** See the station and everything planned and played on it. */
  "station.view": ["admin", "programmer", "ad_sales", "bulletin_editor", "viewer"],
  /** The station's own settings. */
  "station.manage": ["admin"],
  /** The audit trail. */
  "audit.view": ["admin"],
  /** Clocks, day templates, the week, rules, feeds and break types; and the schedule itself. */
  "programming.edit": ["admin", "programmer"],
  /** Plan the station's breaks: move, add and lock spots, and take in an ad source's daily file. */
  "ads.plan": ["admin", "ad_sales"],
  /** Send in a bulletin, and have a feed's source read now. */
  "bulletins.edit": ["admin", "programmer", "bulletin_editor"],
  /** The station's playout boxes: make one, give it a code, put it on air or take its access away. */
  "boxes.manage": ["admin"],
  /** Say "I have seen it" to an alert. */
  "alerts.acknowledge": ["admin", "programmer", "bulletin_editor"],
  /** What is watched and who hears of it: the station's public streams, and who gets its alerts. */
  "monitoring.manage": ["admin"],
} as const satisfies Record<string, readonly StationRole[]>;

/**
 * For what the organisation's stations share: holding one of these roles at any of its stations
 * is enough. An empty list means owners only.
 */
export const ORG_PERMISSIONS = {
  /** Stations, members and invitations of the organisation. */
  "org.manage": [],
  /** The library: items, categories, artists, day parts and attributes. */
  "library.view": ["admin", "programmer", "ad_sales", "bulletin_editor", "viewer"],
  "library.edit": ["admin", "programmer"],
  /** Advertisers, their spots and campaigns: who they are is the sales team's own business. */
  "ads.view": ["admin", "programmer", "ad_sales"],
  "ads.edit": ["admin", "ad_sales"],
} as const satisfies Record<string, readonly StationRole[]>;

export type StationPermission = keyof typeof STATION_PERMISSIONS;
export type OrgPermission = keyof typeof ORG_PERMISSIONS;

const isStationPermission = (name: string): name is StationPermission => name in STATION_PERMISSIONS;
const isOrgPermission = (name: string): name is OrgPermission => name in ORG_PERMISSIONS;

export const ALL_STATION_PERMISSIONS: readonly StationPermission[] =
  Object.keys(STATION_PERMISSIONS).filter(isStationPermission);
export const ALL_ORG_PERMISSIONS: readonly OrgPermission[] = Object.keys(ORG_PERMISSIONS).filter(isOrgPermission);

/** Who is asking: a member of one organisation with their roles at its stations. */
export interface Principal {
  userId: string;
  orgId: string;
  orgRole: OrgRole;
  stationRoles: ReadonlyMap<string, ReadonlySet<StationRole>>;
}

const holdsOneOf = (allowed: readonly StationRole[], roles: ReadonlySet<StationRole> | undefined): boolean =>
  roles !== undefined && allowed.some((role) => roles.has(role));

/** May the principal do this at the station? */
export function canAtStation(principal: Principal, permission: StationPermission, stationId: string): boolean {
  if (principal.orgRole === "owner") return true;
  return holdsOneOf(STATION_PERMISSIONS[permission], principal.stationRoles.get(stationId));
}

/** May the principal do this for the organisation as a whole? */
export function canInOrg(principal: Principal, permission: OrgPermission): boolean {
  if (principal.orgRole === "owner") return true;
  const allowed: readonly StationRole[] = ORG_PERMISSIONS[permission];
  for (const roles of principal.stationRoles.values()) {
    if (holdsOneOf(allowed, roles)) return true;
  }
  return false;
}

/** The permissions the principal holds at a station, for the web app to show or hide actions. */
export function permissionsAtStation(principal: Principal, stationId: string): StationPermission[] {
  return ALL_STATION_PERMISSIONS.filter((permission) => canAtStation(principal, permission, stationId));
}

/** The permissions the principal holds for the organisation as a whole. */
export function permissionsInOrg(principal: Principal): OrgPermission[] {
  return ALL_ORG_PERMISSIONS.filter((permission) => canInOrg(principal, permission));
}
