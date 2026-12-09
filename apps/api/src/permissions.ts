import type { OrgRole, StationRole } from "@tinbox/db/schema";

/**
 * The one permission table: what each station role may do. Owners of the organisation may do
 * everything, at every station. An empty list means owners only.
 *
 * Each module adds its permissions here; nothing else in the API decides access.
 */
export const PERMISSIONS = {
  /** Stations, members and invitations of the organisation. */
  "org.manage": [],
  /** See the station and everything planned and played on it. */
  "station.view": ["admin", "programmer", "ad_sales", "bulletin_editor", "viewer"],
  /** The station's own settings. */
  "station.manage": ["admin"],
  /** The audit trail. */
  "audit.view": ["admin"],
} as const satisfies Record<string, readonly StationRole[]>;

export type Permission = keyof typeof PERMISSIONS;

const isPermission = (name: string): name is Permission => name in PERMISSIONS;

export const ALL_PERMISSIONS: readonly Permission[] = Object.keys(PERMISSIONS).filter(isPermission);

/** Who is asking: a member of one organisation with their roles at its stations. */
export interface Principal {
  userId: string;
  orgId: string;
  orgRole: OrgRole;
  stationRoles: ReadonlyMap<string, ReadonlySet<StationRole>>;
}

const allows = (permission: Permission, roles: ReadonlySet<StationRole> | undefined): boolean => {
  if (!roles) return false;
  const allowed: readonly StationRole[] = PERMISSIONS[permission];
  return allowed.some((role) => roles.has(role));
};

/** May the principal do this at the station? */
export function canAtStation(principal: Principal, permission: Permission, stationId: string): boolean {
  if (principal.orgRole === "owner") return true;
  return allows(permission, principal.stationRoles.get(stationId));
}

/**
 * May the principal do this for the organisation as a whole? For what the organisation shares
 * (library, advertisers), holding the permission at any of its stations is enough.
 */
export function canInOrg(principal: Principal, permission: Permission): boolean {
  if (principal.orgRole === "owner") return true;
  for (const roles of principal.stationRoles.values()) {
    if (allows(permission, roles)) return true;
  }
  return false;
}

/** The permissions the principal holds at a station, for the web app to show or hide actions. */
export function permissionsAtStation(principal: Principal, stationId: string): Permission[] {
  return ALL_PERMISSIONS.filter((permission) => canAtStation(principal, permission, stationId));
}
