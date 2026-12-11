import { createRouter } from "@tanstack/react-router";
import type { AppContext } from "./app/context.tsx";
import { alertHistoryRoute, alertRoute, alertsRoute, openAlertsRoute } from "./routes/alerts.tsx";
import { authedRoute } from "./routes/authed.tsx";
import { bulletinsRoute } from "./routes/bulletins.tsx";
import { adsAdvertiserNewRoute, adsAdvertiserRoute, adsAdvertisersRoute } from "./routes/ads-advertisers.tsx";
import { adsCampaignNewRoute, adsCampaignRoute, adsCampaignsRoute } from "./routes/ads-campaigns.tsx";
import { adsProofRoute, adsReportsRoute } from "./routes/ads-reports.tsx";
import { adsSetupRoute } from "./routes/ads-setup.tsx";
import { adsSourcesRoute } from "./routes/ads-sources.tsx";
import { adsBreaksRoute, adsRoute } from "./routes/ads.tsx";
import { clocksListRoute, clocksNewRoute, clocksRoute } from "./routes/clocks.tsx";
import { devicesRoute } from "./routes/devices.tsx";
import { forgotPasswordRoute } from "./routes/forgot-password.tsx";
import { inviteRoute } from "./routes/invite.tsx";
import { libraryItemRoute, libraryItemsRoute, libraryNewRoute, libraryRoute } from "./routes/library.tsx";
import { logQualityRoute } from "./routes/log-quality.tsx";
import { logSearchRoute } from "./routes/log-search.tsx";
import { logDayRoute, logRoute } from "./routes/log.tsx";
import { onAirRoute } from "./routes/on-air.tsx";
import { homeRoute, orgRoute } from "./routes/org.tsx";
import { resetPasswordRoute } from "./routes/reset-password.tsx";
import { rulesRoute } from "./routes/rules.tsx";
import { scheduleRoute } from "./routes/schedule.tsx";
import { NotFound, rootRoute } from "./routes/root.tsx";
import { settingsAlertsRoute } from "./routes/settings-alerts.tsx";
import { settingsChangesRoute } from "./routes/settings-changes.tsx";
import { settingsDevicesRoute } from "./routes/settings-devices.tsx";
import { settingsPeopleRoute } from "./routes/settings-people.tsx";
import { settingsStreamsRoute } from "./routes/settings-streams.tsx";
import { settingsBoxesRoute, settingsRoute } from "./routes/settings.tsx";
import { signInRoute } from "./routes/sign-in.tsx";
import { stationIndexRoute, stationRoute } from "./routes/station.tsx";
import { stationsRoute } from "./routes/stations.tsx";
import { wallRoute } from "./routes/wall.tsx";
import { clocksWeekRoute } from "./routes/week.tsx";

/**
 * Every address of the app.
 *
 *   /sign-in  /forgot-password  /reset-password  /invite/$token     nobody needs to be signed in
 *   /                                 on to the organisation looked at last
 *   /o/$org                           an organisation's stations
 *   /o/$org/s/$station/...            one station's screens (`app/pages.ts` lists them)
 *   /o/$org/s/$station/wall           the station on a wall screen, outside the frame
 */
const routeTree = rootRoute.addChildren([
  signInRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  inviteRoute,
  authedRoute.addChildren([
    homeRoute,
    orgRoute.addChildren([
      stationsRoute,
      stationRoute.addChildren([
        stationIndexRoute,
        onAirRoute,
        wallRoute,
        scheduleRoute,
        logRoute.addChildren([logDayRoute, logQualityRoute, logSearchRoute]),
        clocksRoute.addChildren([clocksListRoute, clocksNewRoute, clocksWeekRoute]),
        libraryRoute.addChildren([libraryItemsRoute, libraryNewRoute, libraryItemRoute]),
        rulesRoute,
        adsRoute.addChildren([
          adsBreaksRoute,
          adsCampaignsRoute,
          adsCampaignNewRoute,
          adsCampaignRoute,
          adsAdvertisersRoute,
          adsAdvertiserNewRoute,
          adsAdvertiserRoute,
          adsSetupRoute,
          adsSourcesRoute,
          adsReportsRoute,
          adsProofRoute,
        ]),
        bulletinsRoute,
        alertsRoute.addChildren([openAlertsRoute, alertHistoryRoute, alertRoute]),
        devicesRoute,
        settingsRoute.addChildren([
          settingsBoxesRoute,
          settingsStreamsRoute,
          settingsDevicesRoute,
          settingsAlertsRoute,
          settingsPeopleRoute,
          settingsChangesRoute,
        ]),
      ]),
    ]),
  ]),
]);

export function createAppRouter(context: AppContext) {
  return createRouter({
    routeTree,
    context,
    defaultNotFoundComponent: NotFound,
    // What a screen shows was read a moment ago at most: the queries decide how old is too old.
    defaultPreloadStaleTime: 0,
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
