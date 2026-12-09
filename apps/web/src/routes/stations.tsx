import { useQueries } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { Badge, Cell, EmptyState, HeadCell, Initials, Mono, Page, Panel, Row, Table, TopBar, Trail } from "@tinbox/ui";
import type { Monitoring } from "../api/monitoring.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { FIRST_PAGE } from "../app/pages.ts";
import { monitoringQuery } from "../app/queries.ts";
import { alertsWords } from "../lib/alert-words.ts";
import { clockTime } from "../lib/clock.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, levelWords } from "../lib/words.ts";
import { orgRoute, useOrgHome } from "./org.tsx";

/** An organisation's stations on one screen: how each stands, and the way in. */
export const stationsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/",
  component: Stations,
});

function Stations() {
  const api = useApi();
  const home = useOrgHome();
  const now = useNow(30_000);
  const live = home.stations.filter((station) => !station.archived);
  const stands = useQueries({
    queries: live.map((station) => monitoringQuery(api, home.org.id, station.id)),
  });

  return (
    <>
      <TopBar trail={<Trail steps={[home.org.name, "Stations"]} />} />
      <Page>
        <Panel
          title="Stations"
          actions={<span className="text-label text-text-muted">{counted(live.length, "station", "stations")}</span>}
          padded={false}
        >
          {live.length === 0 ? (
            <EmptyState title="No stations to show">
              {home.stations.length === 0
                ? "This organisation has no station yet, or none that you have a role at."
                : "Every station you have a role at has been put away."}
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <HeadCell>Station</HeadCell>
                  <HeadCell>State</HeadCell>
                  <HeadCell>Alerts</HeadCell>
                  <HeadCell align="right">Time there</HeadCell>
                </tr>
              </thead>
              <tbody>
                {live.map((station, index) => (
                  <StationRow
                    key={station.id}
                    org={home.org.slug}
                    station={station}
                    monitoring={stands[index]?.data}
                    failed={stands[index]?.isError === true}
                    now={now}
                  />
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </Page>
    </>
  );
}

function StationRow({
  org,
  station,
  monitoring,
  failed,
  now,
}: {
  org: string;
  station: Station;
  monitoring: Monitoring | undefined;
  failed: boolean;
  now: Date;
}) {
  const light = monitoring === undefined ? null : levelWords(monitoring.level);
  return (
    <Row>
      <Cell>
        <Link className="flex items-center gap-2 text-text" to={FIRST_PAGE} params={{ org, station: station.slug }}>
          <Initials name={station.name} />
          <span className="font-semibold">{station.name}</span>
        </Link>
      </Cell>
      <Cell>
        {light !== null ? (
          <Badge tone={light.tone}>{light.word}</Badge>
        ) : (
          <span className="text-text-muted">{failed ? "Could not be read" : "…"}</span>
        )}
      </Cell>
      <Cell className="text-text-secondary">
        {monitoring === undefined ? (
          ""
        ) : monitoring.alerts.length === 0 ? (
          alertsWords(monitoring)
        ) : (
          // The station's name opens what it plays; what is wrong there is one step away as well.
          <Link to="/o/$org/s/$station/alerts" params={{ org, station: station.slug }}>
            {alertsWords(monitoring)}
          </Link>
        )}
      </Cell>
      <Cell align="right">
        <Mono>{clockTime(now, station.timezone)}</Mono>
      </Cell>
    </Row>
  );
}
