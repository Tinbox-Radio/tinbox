import { useQuery } from "@tanstack/react-query";
import { Outlet, createRoute, notFound, redirect } from "@tanstack/react-router";
import { Alert, Badge, EmptyState, Mono, Page, Panel, TopBar, Trail } from "@tinbox/ui";
import type { Alert as StationAlert, Monitoring } from "../api/monitoring.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { FIRST_PAGE } from "../app/pages.ts";
import { monitoringQuery, orgQuery } from "../app/queries.ts";
import { wallClock, whenWords } from "../lib/clock.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords, levelWords } from "../lib/words.ts";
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
function useStation(): Station | null {
  const home = useOrgHome();
  const { station } = stationRoute.useParams();
  return home.stations.find((one) => one.slug === station) ?? null;
}

/** The station's own date and time, ticking. */
function StationClock({ timeZone }: { timeZone: string }) {
  const { day, time } = wallClock(useNow(1000), timeZone);
  return (
    <span
      className="flex items-center gap-2 text-label text-text-secondary"
      title={`The station's clock (${timeZone})`}
    >
      {day}
      <Mono className="text-text">{time}</Mono>
    </span>
  );
}

export const alertsRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "alerts",
  component: Alerts,
});

/** How the station stands, in a sentence under the light. */
export function standingWords(monitoring: Monitoring, stationName: string, timeZone: string): string {
  const looked =
    monitoring.watch.at === null
      ? "Nobody has looked at this station yet."
      : `Last looked at ${whenWords(new Date(monitoring.watch.at), timeZone, new Date(monitoring.now))}.`;
  if (monitoring.alerts.length > 0) {
    const wrong = `${counted(monitoring.alerts.length, "thing is", "things are")} wrong at ${stationName}.`;
    return monitoring.watch.late ? `${wrong} ${looked} That is a while ago, so more may have changed.` : wrong;
  }
  if (monitoring.level === "unknown") return `It is not known how ${stationName} stands. ${looked}`;
  return `Nothing is wrong at ${stationName}.`;
}

function Alerts() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const stand = useQuery({
    ...monitoringQuery(api, home.org.id, station?.id ?? ""),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;
  const monitoring = stand.data;
  const light = monitoring === undefined ? null : levelWords(monitoring.level);

  return (
    <>
      <TopBar
        trail={<Trail steps={[home.org.name, station.name, "Alerts"]} />}
        actions={<StationClock timeZone={station.timezone} />}
      />
      <Page>
        <Panel title="Now" actions={light !== null && <Badge tone={light.tone}>{light.word}</Badge>}>
          {monitoring !== undefined ? (
            <p className="m-0 text-text-secondary">{standingWords(monitoring, station.name, station.timezone)}</p>
          ) : stand.isError ? (
            <Alert tone="error" title={errorWords(stand.error)} />
          ) : (
            <p className="m-0 text-text-muted">Reading how the station stands…</p>
          )}
        </Panel>
        {monitoring !== undefined &&
          (monitoring.alerts.length === 0 ? (
            <Panel title="Open alerts" padded={false}>
              <EmptyState title="No open alerts">
                What goes wrong with the station's boxes, streams, devices and bulletins shows here.
              </EmptyState>
            </Panel>
          ) : (
            <section className="flex flex-col gap-2" aria-label="Open alerts">
              {monitoring.alerts.map((alert) => (
                <OpenAlert key={alert.id} alert={alert} timeZone={station.timezone} now={new Date(monitoring.now)} />
              ))}
            </section>
          ))}
      </Page>
    </>
  );
}

function OpenAlert({ alert, timeZone, now }: { alert: StationAlert; timeZone: string; now: Date }) {
  return (
    <Alert
      tone={alert.severity}
      title={
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2">
            {alert.title}
            {alert.state === "recovering" && <Badge tone="ok">Looks right again</Badge>}
            {alert.acknowledgedAt !== null && <Badge>Seen</Badge>}
          </span>
          <Mono className="font-normal text-text-muted">
            since {whenWords(new Date(alert.openedAt), timeZone, now)}
          </Mono>
        </span>
      }
    >
      {alert.text}
    </Alert>
  );
}
