import { Outlet, createRoute, notFound, redirect } from "@tanstack/react-router";
import { Mono, Page, TopBar, Trail } from "@tinbox/ui";
import type { ReactNode } from "react";
import type { Station } from "../api/orgs.ts";
import { useLang } from "../app/language.tsx";
import { FIRST_PAGE } from "../app/pages.ts";
import { orgQuery } from "../app/queries.ts";
import { wallClock } from "../lib/clock.ts";
import { say, type Lang } from "../lib/language.ts";
import { useNow } from "../lib/use-now.ts";
import { NotFound } from "./root.tsx";
import { orgRoute, useOrgHome } from "./org.tsx";

/** Everything of one station. A station the member has no role at does not exist. */
export const stationRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "s/$station",
  beforeLoad: async ({ context, params }) => {
    const home = await context.queryClient.ensureQueryData(orgQuery(context.api, context.org.id));
    if (!home.stations.some((station) => station.slug === params.station)) throw notFound();
  },
  component: Outlet,
  notFoundComponent: NotFound,
});

/** A station's bare address opens its first screen. */
export const stationIndexRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "/",
  beforeLoad: ({ params }) => {
    throw redirect({ to: FIRST_PAGE, params: { org: params.org, station: params.station }, replace: true });
  },
});

/** The station of the screen that is open, as the API last told it; null once it is gone. */
export function useStation(): Station | null {
  const home = useOrgHome();
  const { station } = stationRoute.useParams();
  return home.stations.find((one) => one.slug === station) ?? null;
}

/** The station's own date and time, ticking. */
function StationClock({ timeZone }: { timeZone: string }) {
  const lang = useLang();
  const { day, time } = wallClock(useNow(1000), timeZone, lang);
  return (
    <span
      className="flex items-center gap-2 text-label text-text-secondary"
      title={say(lang, { en: `The station's clock (${timeZone})`, nl: `De klok van de zender (${timeZone})` })}
    >
      {day}
      <Mono className="text-text">{time}</Mono>
    </span>
  );
}

/**
 * The top bar and the page of one of the station's screens. `steps` follow the station's name;
 * `actions` are the screen's own, and stand before the station's clock.
 */
export function StationScreen({
  station,
  steps,
  actions,
  children,
}: {
  station: Station;
  steps: readonly ReactNode[];
  actions?: ReactNode;
  children: ReactNode;
}) {
  const home = useOrgHome();
  const lang = useLang();
  return (
    <>
      <TopBar
        trail={<Trail steps={[home.org.name, station.name, ...steps]} label={trailLabel(lang)} />}
        actions={
          <>
            {actions}
            <StationClock timeZone={station.timezone} />
          </>
        }
      />
      <Page>{children}</Page>
    </>
  );
}

/** What a screen's trail is to a screen reader. */
export const trailLabel = (lang: Lang): string => say(lang, { en: "You are here", nl: "Je bent hier" });
