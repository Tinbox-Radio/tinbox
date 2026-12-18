import { useQueries } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { Badge, Cell, EmptyState, HeadCell, Initials, Mono, Page, Panel, Row, Table, TopBar, Trail } from "@tinbox/ui";
import type { Monitoring } from "../api/monitoring.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { FIRST_PAGE } from "../app/pages.ts";
import { monitoringQuery } from "../app/queries.ts";
import { alertsWords } from "../lib/alert-words.ts";
import { clockTime } from "../lib/clock.ts";
import { say } from "../lib/language.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, levelWords } from "../lib/words.ts";
import { orgRoute, useOrgHome } from "./org.tsx";
import { trailLabel } from "./station.tsx";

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
  const lang = useLang();
  const live = home.stations.filter((station) => !station.archived);
  const stands = useQueries({
    queries: live.map((station) => monitoringQuery(api, home.org.id, station.id)),
  });

  return (
    <>
      <TopBar
        trail={<Trail steps={[home.org.name, say(lang, { en: "Stations", nl: "Zenders" })]} label={trailLabel(lang)} />}
      />
      <Page>
        <Panel
          title={say(lang, { en: "Stations", nl: "Zenders" })}
          actions={
            <span className="text-label text-text-muted">
              {say(lang, {
                en: counted(live.length, "station", "stations"),
                nl: counted(live.length, "zender", "zenders"),
              })}
            </span>
          }
          padded={false}
        >
          {live.length === 0 ? (
            <EmptyState title={say(lang, { en: "No stations to show", nl: "Geen zenders om te tonen" })}>
              {home.stations.length === 0
                ? say(lang, {
                    en: "This organisation has no station yet, or none that you have a role at.",
                    nl: "Deze organisatie heeft nog geen zender, of geen waar je een rol hebt.",
                  })
                : say(lang, {
                    en: "Every station you have a role at has been archived.",
                    nl: "Elke zender waar je een rol hebt, is gearchiveerd.",
                  })}
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <HeadCell>{say(lang, { en: "Station", nl: "Zender" })}</HeadCell>
                  <HeadCell>{say(lang, { en: "State", nl: "Toestand" })}</HeadCell>
                  <HeadCell>{say(lang, { en: "Alerts", nl: "Meldingen" })}</HeadCell>
                  <HeadCell align="right">{say(lang, { en: "Time there", nl: "Tijd daar" })}</HeadCell>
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
  const lang = useLang();
  const light = monitoring === undefined ? null : levelWords(monitoring.level, lang);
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
          <span className="text-text-muted">
            {failed ? say(lang, { en: "Could not be read", nl: "Kon niet gelezen worden" }) : "…"}
          </span>
        )}
      </Cell>
      <Cell className="text-text-secondary">
        {monitoring === undefined ? (
          ""
        ) : monitoring.alerts.length === 0 ? (
          alertsWords(monitoring, lang)
        ) : (
          // The station's name opens what it plays; what is wrong there is one step away as well.
          <Link to="/o/$org/s/$station/alerts" params={{ org, station: station.slug }}>
            {alertsWords(monitoring, lang)}
          </Link>
        )}
      </Cell>
      <Cell align="right">
        <Mono>{clockTime(now, station.timezone)}</Mono>
      </Cell>
    </Row>
  );
}
