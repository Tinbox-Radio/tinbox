import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, createRoute, useNavigate } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  EmptyState,
  HeadCell,
  Mono,
  Panel,
  Row,
  SegmentedControl,
  Table,
} from "@tinbox/ui";
import type { ReactNode } from "react";
import { isApiError } from "../api/client.ts";
import { acknowledgeAlert, type Alert as StationAlert } from "../api/monitoring.ts";
import { useApi } from "../app/context.tsx";
import { alertHistoryQuery, alertQuery, monitoringQuery, stationKey } from "../app/queries.ts";
import {
  eventWords,
  lastingWords,
  mailWords,
  personWords,
  seenBy,
  seenWords,
  standingWords,
  stateWords,
} from "../lib/alert-words.ts";
import { whenWords } from "../lib/clock.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords, levelWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * A station's alerts: what is wrong now, what was, and one alert with who was told.
 *
 *   .../alerts             what is open
 *   .../alerts/history     what is over, the newest first
 *   .../alerts/$alertId    one alert
 */
export const alertsRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "alerts",
  component: Outlet,
});

export const openAlertsRoute = createRoute({
  getParentRoute: () => alertsRoute,
  path: "/",
  component: OpenAlerts,
});

export const alertHistoryRoute = createRoute({
  getParentRoute: () => alertsRoute,
  path: "history",
  component: AlertHistory,
});

export const alertRoute = createRoute({
  getParentRoute: () => alertsRoute,
  path: "$alertId",
  component: OneAlert,
});

/** The permission at a station that lets a member say "I have seen it". */
const MAY_SEE_TO_IT = "alerts.acknowledge";

/** Saying "I have seen it" to an alert of this station; what was read about the station is read again. */
function useSeen(orgId: string, stationId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (alertId: string) => acknowledgeAlert(api, orgId, stationId, alertId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: stationKey(orgId, stationId) }),
  });
}

/** Open or history: the two lists of a station's alerts. */
function Views({ view }: { view: "open" | "history" }) {
  const navigate = useNavigate();
  const params = stationRoute.useParams();
  return (
    <div>
      <SegmentedControl
        aria-label="Which alerts"
        value={view}
        onValueChange={(next) =>
          void navigate({
            to: next === "open" ? "/o/$org/s/$station/alerts" : "/o/$org/s/$station/alerts/history",
            params,
          })
        }
        options={[
          { value: "open", label: "Open" },
          { value: "history", label: "History" },
        ]}
      />
    </div>
  );
}

function SeverityBadge({ alert }: { alert: StationAlert }) {
  const { tone, word } = levelWords(alert.severity);
  return <Badge tone={tone}>{word}</Badge>;
}

function OpenAlerts() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const stand = useQuery({
    ...monitoringQuery(api, home.org.id, station?.id ?? ""),
    enabled: station !== null,
  });
  const seeing = useSeen(home.org.id, station?.id ?? "");
  if (station === null) return <NotFound />;
  const monitoring = stand.data;
  const light = monitoring === undefined ? null : levelWords(monitoring.level);
  const may = station.permissions.includes(MAY_SEE_TO_IT);

  return (
    <StationScreen station={station} steps={["Alerts"]}>
      <Views view="open" />
      <Panel title="Now" actions={light !== null && <Badge tone={light.tone}>{light.word}</Badge>}>
        {monitoring !== undefined ? (
          <p className="m-0 text-text-secondary">{standingWords(monitoring, station.name, station.timezone)}</p>
        ) : stand.isError ? (
          <Alert tone="error" title={errorWords(stand.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading how the station stands…</p>
        )}
      </Panel>
      {seeing.isError && <Alert tone="error" title={errorWords(seeing.error)} />}
      {monitoring !== undefined &&
        (monitoring.alerts.length === 0 ? (
          <Panel title="Open alerts" padded={false}>
            <EmptyState title="No open alerts">
              What goes wrong with the station's boxes, streams, devices and bulletins shows here.
            </EmptyState>
          </Panel>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Open alerts">
            {monitoring.alerts.map((alert) => (
              <li key={alert.id}>
                <OpenAlert
                  alert={alert}
                  timeZone={station.timezone}
                  now={new Date(monitoring.now)}
                  foot={
                    <AlertFoot
                      alert={alert}
                      timeZone={station.timezone}
                      now={new Date(monitoring.now)}
                      onSeen={may ? () => seeing.mutate(alert.id) : null}
                      busy={seeing.isPending}
                    />
                  }
                />
              </li>
            ))}
          </ul>
        ))}
    </StationScreen>
  );
}

function OpenAlert({
  alert,
  timeZone,
  now,
  foot,
}: {
  alert: StationAlert;
  timeZone: string;
  now: Date;
  foot: ReactNode;
}) {
  return (
    <Alert
      tone={alert.severity}
      // The "Now" panel says how the station stands; the alerts under it are a list to read.
      quiet
      title={
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2">
            {alert.title}
            {alert.state === "recovering" && <Badge tone="ok">Looks right again</Badge>}
          </span>
          <Mono className="font-normal text-text-muted">
            since {whenWords(new Date(alert.openedAt), timeZone, now)}
          </Mono>
        </span>
      }
    >
      <div className="flex flex-col gap-3">
        <span>{alert.text}</span>
        {foot}
      </div>
    </Alert>
  );
}

/** Under an alert: who has seen it, or the button to say so, and the way to the alert itself. */
function AlertFoot({
  alert,
  timeZone,
  now,
  onSeen,
  busy,
}: {
  alert: StationAlert;
  timeZone: string;
  now: Date;
  /** Null for a member who may not say it. */
  onSeen: (() => void) | null;
  busy: boolean;
}) {
  const params = stationRoute.useParams();
  const seen = seenWords(alert, timeZone, now);
  return (
    <span className="flex flex-wrap items-center gap-3 text-label">
      {seen !== null ? (
        <span className="text-text-secondary">{seen}</span>
      ) : (
        onSeen !== null && (
          <Button size="sm" onClick={onSeen} disabled={busy}>
            I have seen it
          </Button>
        )
      )}
      <Link to="/o/$org/s/$station/alerts/$alertId" params={{ ...params, alertId: alert.id }}>
        Who was told
      </Link>
    </span>
  );
}

function AlertHistory() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const now = useNow(60_000);
  const history = useInfiniteQuery({
    ...alertHistoryQuery(api, home.org.id, station?.id ?? ""),
    enabled: station !== null,
  });
  if (station === null) return <NotFound />;
  const alerts = history.data?.pages.flatMap((page) => page.alerts) ?? [];

  return (
    <StationScreen station={station} steps={["Alerts"]}>
      <Views view="history" />
      <Panel
        title="Alerts that are over"
        actions={
          history.data !== undefined && (
            <span className="text-label text-text-muted">
              {history.hasNextPage ? `The newest ${alerts.length}` : counted(alerts.length, "alert", "alerts")}
            </span>
          )
        }
        padded={false}
      >
        {history.isError ? (
          <div className="p-4">
            <Alert tone="error" title={errorWords(history.error)} />
          </div>
        ) : history.data === undefined ? (
          <p className="m-0 p-4 text-text-muted">Reading the alerts…</p>
        ) : alerts.length === 0 ? (
          <EmptyState title="Nothing has been wrong here yet">An alert moves here once it is over.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <HeadCell>What</HeadCell>
                <HeadCell>How bad</HeadCell>
                <HeadCell>From</HeadCell>
                <HeadCell>Until</HeadCell>
                <HeadCell>Lasted</HeadCell>
                <HeadCell>Seen by</HeadCell>
              </tr>
            </thead>
            <tbody>
              {alerts.map((alert) => (
                <Row key={alert.id}>
                  <Cell>
                    <Link to="/o/$org/s/$station/alerts/$alertId" params={{ ...params, alertId: alert.id }}>
                      {alert.title}
                    </Link>
                  </Cell>
                  <Cell>
                    <SeverityBadge alert={alert} />
                  </Cell>
                  <Cell>
                    <Mono>{whenWords(new Date(alert.openedAt), station.timezone, now)}</Mono>
                  </Cell>
                  <Cell>
                    <Mono>
                      {alert.resolvedAt === null ? "" : whenWords(new Date(alert.resolvedAt), station.timezone, now)}
                    </Mono>
                  </Cell>
                  <Cell>{lastingWords(alert, now)}</Cell>
                  <Cell className="text-text-secondary">
                    {alert.acknowledgedAt === null ? "Nobody" : personWords(alert.acknowledgedBy?.name ?? null)}
                  </Cell>
                </Row>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      {history.hasNextPage && (
        <div>
          <Button onClick={() => void history.fetchNextPage()} disabled={history.isFetchingNextPage}>
            {history.isFetchingNextPage ? "Reading…" : "Show older alerts"}
          </Button>
        </div>
      )}
    </StationScreen>
  );
}

function OneAlert() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = alertRoute.useParams();
  const now = useNow(30_000);
  const found = useQuery({
    ...alertQuery(api, home.org.id, station?.id ?? "", params.alertId),
    enabled: station !== null,
  });
  const seeing = useSeen(home.org.id, station?.id ?? "");
  if (station === null) return <NotFound />;

  const all = (
    <Link to="/o/$org/s/$station/alerts" params={{ org: params.org, station: params.station }}>
      Alerts
    </Link>
  );
  const alert = found.data;
  if (alert === undefined) {
    const gone = isApiError(found.error) && found.error.status === 404;
    return (
      <StationScreen station={station} steps={[all, "Alert"]}>
        {gone ? (
          <Panel title="Alert" padded={false}>
            <EmptyState title="This alert does not exist">It may belong to another station.</EmptyState>
          </Panel>
        ) : found.isError ? (
          <Alert tone="error" title={errorWords(found.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the alert…</p>
        )}
      </StationScreen>
    );
  }

  const may = station.permissions.includes(MAY_SEE_TO_IT);
  const zone = station.timezone;
  const over = alert.state === "resolved";
  return (
    <StationScreen station={station} steps={[all, alert.title]}>
      {seeing.isError && <Alert tone="error" title={errorWords(seeing.error)} />}
      <Panel
        title={alert.subject.name}
        actions={
          <span className="flex items-center gap-2">
            <SeverityBadge alert={alert} />
            <Badge tone={over || alert.state === "recovering" ? "ok" : "neutral"}>{stateWords(alert)}</Badge>
          </span>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="m-0">{alert.text}</p>
          <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2">
            <dt className="text-text-secondary">From</dt>
            <dd className="m-0">
              <Mono>{whenWords(new Date(alert.openedAt), zone, now)}</Mono>
            </dd>
            {alert.resolvedAt !== null && (
              <>
                <dt className="text-text-secondary">Until</dt>
                <dd className="m-0">
                  <Mono>{whenWords(new Date(alert.resolvedAt), zone, now)}</Mono>
                </dd>
              </>
            )}
            <dt className="text-text-secondary">{over ? "Lasted" : "Going on for"}</dt>
            <dd className="m-0">{lastingWords(alert, now)}</dd>
            <dt className="text-text-secondary">Seen by</dt>
            <dd className="m-0">
              {seenBy(alert, zone, now) ??
                (over || !may ? (
                  "Nobody"
                ) : (
                  <Button size="sm" onClick={() => seeing.mutate(alert.id)} disabled={seeing.isPending}>
                    I have seen it
                  </Button>
                ))}
            </dd>
          </dl>
        </div>
      </Panel>
      <Panel
        title="Who was told"
        actions={<span className="text-label text-text-muted">{counted(alert.notices.length, "mail", "mails")}</span>}
        padded={false}
      >
        {alert.notices.length === 0 ? (
          <EmptyState title="Nobody was told">Nobody was listed to hear about an alert like this one.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <HeadCell>Who</HeadCell>
                <HeadCell>About</HeadCell>
                <HeadCell>Mail</HeadCell>
              </tr>
            </thead>
            <tbody>
              {alert.notices.map((notice) => (
                <Row key={`${notice.userId} ${notice.event} ${notice.createdAt}`}>
                  <Cell>{personWords(notice.name)}</Cell>
                  <Cell>{eventWords(notice.event)}</Cell>
                  <Cell className="text-text-secondary">{mailWords(notice, zone, now)}</Cell>
                </Row>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </StationScreen>
  );
}
