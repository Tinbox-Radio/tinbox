import { useQuery } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Alert, Badge, Cell, HeadCell, Panel, Row, Table } from "@tinbox/ui";
import { useApi } from "../app/context.tsx";
import { programmeQuery } from "../app/queries.ts";
import { ALWAYS, ruleRows } from "../lib/clock-words.ts";
import { errorWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * The rules of a station's rotation (`.../rules`): what is set, what each setting does to what
 * plays, and what the generator does whatever is set. This screen reads; changing the rules
 * comes with the next step.
 */
export const rulesRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "rules",
  component: RulesScreen,
});

function RulesScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;
  const programme = asked.data;
  return (
    <StationScreen station={station} steps={["Rules"]}>
      {programme === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the rules…</p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert tone="warning" title="The rules could not be read just now">
              What shows here may have changed since. {errorWords(asked.error)}
            </Alert>
          )}
          <Panel title="Rotation rules" padded={false} className="min-w-0" aria-label="Rotation rules">
            <div className="overflow-x-auto">
              <Table aria-label={`The rules ${station.name} picks its songs by`}>
                <thead>
                  <tr>
                    <HeadCell>Rule</HeadCell>
                    <HeadCell>Set to</HeadCell>
                    <HeadCell>What it does</HeadCell>
                  </tr>
                </thead>
                <tbody>
                  {ruleRows(programme.rules).map((rule) => (
                    <Row key={rule.name}>
                      <Cell>{rule.name}</Cell>
                      <Cell>
                        <span className="flex py-2">
                          <Badge tone={rule.on ? "selected" : "neutral"}>{rule.value}</Badge>
                        </span>
                      </Cell>
                      <Cell>
                        <span className="flex py-2 text-text-secondary">{rule.means}</span>
                      </Cell>
                    </Row>
                  ))}
                </tbody>
              </Table>
            </div>
          </Panel>
          <Panel title="Always so" aria-label="Always so">
            <ul
              className="m-0 flex list-disc flex-col gap-2 pl-4 text-text-secondary"
              aria-label="What the generator always does"
            >
              {ALWAYS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </StationScreen>
  );
}
