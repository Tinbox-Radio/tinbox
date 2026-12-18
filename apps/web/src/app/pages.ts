/**
 * The screens of a station, in the order and under the words the sidebar shows them. A screen
 * is listed here when it exists; the sidebar never offers one that is still to be built.
 */

import type { IconName } from "@tinbox/ui";
import type { Said } from "../lib/language.ts";

export const PAGE_GROUPS = ["live", "programming", "commercial", "system"] as const;
export type PageGroup = (typeof PAGE_GROUPS)[number];

/** Each group's word over its screens in the sidebar. */
export const GROUP_WORDS: Readonly<Record<PageGroup, Said>> = {
  live: { en: "Live", nl: "Live" },
  programming: { en: "Programming", nl: "Programmatie" },
  commercial: { en: "Ads and news", nl: "Reclame en nieuws" },
  system: { en: "System", nl: "Systeem" },
};

export interface StationPage {
  id: string;
  label: Said;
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
  {
    id: "on-air",
    label: { en: "On air", nl: "Op antenne" },
    group: "live",
    icon: "onAir",
    to: "/o/$org/s/$station/on-air",
  },
  {
    id: "schedule",
    label: { en: "Schedule", nl: "Planning" },
    group: "live",
    icon: "schedule",
    to: "/o/$org/s/$station/schedule",
  },
  { id: "log", label: { en: "Log", nl: "Logboek" }, group: "live", icon: "log", to: "/o/$org/s/$station/log" },
  {
    id: "clocks",
    label: { en: "Clocks", nl: "Klokken" },
    group: "programming",
    icon: "clock",
    to: "/o/$org/s/$station/clocks",
  },
  {
    id: "library",
    label: { en: "Library", nl: "Bibliotheek" },
    group: "programming",
    icon: "library",
    to: "/o/$org/s/$station/library",
  },
  {
    id: "rules",
    label: { en: "Rules", nl: "Regels" },
    group: "programming",
    icon: "rules",
    to: "/o/$org/s/$station/rules",
  },
  { id: "ads", label: { en: "Ads", nl: "Reclame" }, group: "commercial", icon: "ads", to: "/o/$org/s/$station/ads" },
  {
    id: "bulletins",
    label: { en: "Bulletins", nl: "Bulletins" },
    group: "commercial",
    icon: "bulletins",
    to: "/o/$org/s/$station/bulletins",
  },
  {
    id: "alerts",
    label: { en: "Alerts", nl: "Meldingen" },
    group: "system",
    icon: "alerts",
    to: "/o/$org/s/$station/alerts",
  },
  {
    id: "devices",
    label: { en: "Devices", nl: "Toestellen" },
    group: "system",
    icon: "devices",
    to: "/o/$org/s/$station/devices",
  },
  {
    id: "settings",
    label: { en: "Settings", nl: "Instellingen" },
    group: "system",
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
