/**
 * The screens of a station, in the order and under the words the sidebar shows them. A screen
 * is listed here when it exists; the sidebar never offers one that is still to be built.
 */

import type { IconName } from "@tinbox/ui";

export const PAGE_GROUPS = ["Live", "Programming", "Commercial", "System"] as const;
export type PageGroup = (typeof PAGE_GROUPS)[number];

export interface StationPage {
  id: string;
  label: string;
  group: PageGroup;
  /** The drawing before the label in the sidebar. */
  icon: IconName;
  /** The route of the screen. */
  to:
    | "/o/$org/s/$station/on-air"
    | "/o/$org/s/$station/schedule"
    | "/o/$org/s/$station/log"
    | "/o/$org/s/$station/clocks"
    | "/o/$org/s/$station/library"
    | "/o/$org/s/$station/rules"
    | "/o/$org/s/$station/ads"
    | "/o/$org/s/$station/bulletins"
    | "/o/$org/s/$station/alerts"
    | "/o/$org/s/$station/devices"
    | "/o/$org/s/$station/settings";
  /**
   * The permissions at the station of which one is enough for the screen to be offered; without
   * any of them it is not. Seeing the station is always needed.
   */
  needs?: readonly string[];
}

export const STATION_PAGES: readonly StationPage[] = [
  { id: "on-air", label: "On air", group: "Live", icon: "onAir", to: "/o/$org/s/$station/on-air" },
  { id: "schedule", label: "Schedule", group: "Live", icon: "schedule", to: "/o/$org/s/$station/schedule" },
  { id: "log", label: "Log", group: "Live", icon: "log", to: "/o/$org/s/$station/log" },
  { id: "clocks", label: "Clocks", group: "Programming", icon: "clock", to: "/o/$org/s/$station/clocks" },
  { id: "library", label: "Library", group: "Programming", icon: "library", to: "/o/$org/s/$station/library" },
  { id: "rules", label: "Rules", group: "Programming", icon: "rules", to: "/o/$org/s/$station/rules" },
  { id: "ads", label: "Ads", group: "Commercial", icon: "ads", to: "/o/$org/s/$station/ads" },
  { id: "bulletins", label: "Bulletins", group: "Commercial", icon: "bulletins", to: "/o/$org/s/$station/bulletins" },
  { id: "alerts", label: "Alerts", group: "System", icon: "alerts", to: "/o/$org/s/$station/alerts" },
  { id: "devices", label: "Devices", group: "System", icon: "devices", to: "/o/$org/s/$station/devices" },
  {
    id: "settings",
    label: "Settings",
    group: "System",
    icon: "settings",
    to: "/o/$org/s/$station/settings",
    needs: ["boxes.manage", "monitoring.manage", "audit.view"],
  },
];

/**
 * The wall screen: a station's screen for a screen that hangs in a studio. It stands outside
 * the frame, so the sidebar does not list it: the On air screen leads to it.
 */
export const WALL_PAGE = "/o/$org/s/$station/wall";

/** Where a station opens: on what it plays now. */
export const FIRST_PAGE: StationPage["to"] = "/o/$org/s/$station/on-air";

/** The screens someone with these permissions at a station is offered, group by group; empty groups are left out. */
export function pagesFor(permissions: readonly string[]): { group: PageGroup; pages: StationPage[] }[] {
  const held = new Set(permissions);
  return PAGE_GROUPS.map((group) => ({
    group,
    pages: STATION_PAGES.filter(
      (page) => page.group === group && (page.needs === undefined || page.needs.some((one) => held.has(one))),
    ),
  })).filter((entry) => entry.pages.length > 0);
}

/** The screen that is open, told from the routes that match the address; null on a screen of no station. */
export function currentPage(matchedPaths: readonly string[]): StationPage | null {
  return STATION_PAGES.find((page) => matchedPaths.includes(page.to)) ?? null;
}
