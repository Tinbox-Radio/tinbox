import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, createRoute } from "@tanstack/react-router";
import { Alert, Badge, Button, Cell, EmptyState, HeadCell, Mono, Panel, Row, Tab, Table, Tabs } from "@tinbox/ui";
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
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";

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

/** The Open tab is the page that shows only on the list of open alerts itself. */
const EXACTLY = { exact: true } as const;

/** Open alerts and the history are two pages of one screen, each with its own address. */
function Views() {
  const lang = useLang();
  const params = stationRoute.useParams();
  return (
    <Tabs
      aria-label={say(lang, { en: say(lang, { en: "Which alerts", nl: "Welke meldingen" }), nl: "Welke meldingen" })}
    >
      <Tab asChild>
        <Link to="/o/$org/s/$station/alerts" params={params} activeOptions={EXACTLY}>
          {say(lang, { en: "Open", nl: "Open" })}
        </Link>
      </Tab>
      <Tab asChild>
        <Link to="/o/$org/s/$station/alerts/history" params={params}>
          {say(lang, { en: "History", nl: "Geschiedenis" })}
        </Link>
      </Tab>
    </Tabs>
  );
}

function SeverityBadge({ alert }: { alert: StationAlert }) {
  const lang = useLang();
  const { tone, word } = levelWords(alert.severity, lang);
  return <Badge tone={tone}>{word}</Badge>;
}

function OpenAlerts() {
  const lang = useLang();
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
  const light = monitoring === undefined ? null : levelWords(monitoring.level, lang);
  const may = station.permissions.includes(MAY_SEE_TO_IT);

  return (
    <StationScreen station={station} steps={[say(lang, { en: "Alerts", nl: "Meldingen" })]}>
      <Views />
      <Panel
        title={say(lang, { en: say(lang, { en: "Now", nl: "Nu" }), nl: "Nu" })}
        actions={light !== null && <Badge tone={light.tone}>{light.word}</Badge>}
      >
        {monitoring !== undefined ? (
          <p className="m-0 text-text-secondary">{standingWords(monitoring, station.name, station.timezone, lang)}</p>
        ) : stand.isError ? (
          <Alert tone="error" title={errorWords(stand.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading how the station stands…", nl: "We lezen hoe de zender ervoor staat…" })}
          </p>
        )}
      </Panel>
      {seeing.isError && <Alert tone="error" title={errorWords(seeing.error, lang)} />}
      {monitoring !== undefined &&
        (monitoring.alerts.length === 0 ? (
          <Panel
            title={say(lang, { en: say(lang, { en: "Open alerts", nl: "Open meldingen" }), nl: "Open meldingen" })}
            padded={false}
          >
            <EmptyState
              title={say(lang, {
                en: say(lang, { en: "No open alerts", nl: "Geen open meldingen" }),
                nl: "Geen open meldingen",
              })}
            >
              {say(lang, {
                en: "What goes wrong with the station's boxes, streams, devices and bulletins shows here.",
                nl: "Wat er misgaat met de boxen, streams, studiotoestellen en bulletins van de zender, staat hier.",
              })}
            </EmptyState>
          </Panel>
        ) : (
          <ul
            className="m-0 flex list-none flex-col gap-2 p-0"
            aria-label={say(lang, { en: say(lang, { en: "Open alerts", nl: "Open meldingen" }), nl: "Open meldingen" })}
          >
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
  const lang = useLang();
  return (
    <Alert
      tone={alert.severity}
      // The "Now" panel says how the station stands; the alerts under it are a list to read.
      quiet
      title={
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2">
            {alert.title}
            {alert.state === "recovering" && (
              <Badge tone="ok">{say(lang, { en: "Looks right again", nl: "Lijkt weer in orde" })}</Badge>
            )}
          </span>
          <Mono className="font-normal text-text-muted">
            {say(lang, { en: "since", nl: "sinds" })} {whenWords(new Date(alert.openedAt), timeZone, now, lang)}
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
  const lang = useLang();
  const params = stationRoute.useParams();
  const seen = seenWords(alert, timeZone, now, lang);
  return (
    <span className="flex flex-wrap items-center gap-3 text-label">
      {seen !== null ? (
        <span className="text-text-secondary">{seen}</span>
      ) : (
        onSeen !== null && (
          <Button size="sm" onClick={onSeen} disabled={busy}>
            {say(lang, { en: "I have seen it", nl: "Ik heb het gezien" })}
          </Button>
        )
      )}
      <Link to="/o/$org/s/$station/alerts/$alertId" params={{ ...params, alertId: alert.id }}>
        {say(lang, { en: say(lang, { en: "Who was told", nl: "Wie verwittigd werd" }), nl: "Wie verwittigd werd" })}
      </Link>
    </span>
  );
}

function AlertHistory() {
  const lang = useLang();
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
    <StationScreen station={station} steps={[say(lang, { en: "Alerts", nl: "Meldingen" })]}>
      <Views />
      <Panel
        title={say(lang, {
          en: say(lang, { en: "Alerts that are over", nl: "Voorbije meldingen" }),
          nl: "Voorbije meldingen",
        })}
        actions={
          history.data !== undefined && (
            <span className="text-label text-text-muted">
              {history.hasNextPage
                ? say(lang, { en: `The newest ${alerts.length}`, nl: `De nieuwste ${alerts.length}` })
                : say(lang, {
                    en: counted(alerts.length, "alert", "alerts"),
                    nl: counted(alerts.length, "melding", "meldingen"),
                  })}
            </span>
          )
        }
        padded={false}
      >
        {history.isError ? (
          <div className="p-4">
            <Alert tone="error" title={errorWords(history.error, lang)} />
          </div>
        ) : history.data === undefined ? (
          <p className="m-0 p-4 text-text-muted">
            {say(lang, { en: "Reading the alerts…", nl: "We lezen de meldingen…" })}
          </p>
        ) : alerts.length === 0 ? (
          <EmptyState
            title={say(lang, {
              en: say(lang, { en: "Nothing has been wrong here yet", nl: "Hier is nog niets misgegaan" }),
              nl: "Hier is nog niets misgegaan",
            })}
          >
            {say(lang, {
              en: "An alert moves here once it is over.",
              nl: "Een melding komt hier terecht zodra ze voorbij is.",
            })}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "What", nl: "Wat" })}</HeadCell>
                <HeadCell>{say(lang, { en: "How bad", nl: "Hoe erg" })}</HeadCell>
                <HeadCell>{say(lang, { en: "From", nl: "Van" })}</HeadCell>
                <HeadCell>{say(lang, { en: "Until", nl: "Tot" })}</HeadCell>
                <HeadCell>{say(lang, { en: say(lang, { en: "Lasted", nl: "Duurde" }), nl: "Duurde" })}</HeadCell>
                <HeadCell>{say(lang, { en: "Seen by", nl: "Gezien door" })}</HeadCell>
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
                    <Mono>{whenWords(new Date(alert.openedAt), station.timezone, now, lang)}</Mono>
                  </Cell>
                  <Cell>
                    <Mono>
                      {alert.resolvedAt === null
                        ? ""
                        : whenWords(new Date(alert.resolvedAt), station.timezone, now, lang)}
                    </Mono>
                  </Cell>
                  <Cell>{lastingWords(alert, now, lang)}</Cell>
                  <Cell className="text-text-secondary">
                    {alert.acknowledgedAt === null
                      ? say(lang, { en: "Nobody", nl: "Niemand" })
                      : personWords(alert.acknowledgedBy?.name ?? null, lang)}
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
            {history.isFetchingNextPage
              ? "Reading…"
              : say(lang, { en: "Show older alerts", nl: "Oudere meldingen tonen" })}
          </Button>
        </div>
      )}
    </StationScreen>
  );
}

function OneAlert() {
  const lang = useLang();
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
      {say(lang, { en: say(lang, { en: "Alerts", nl: "Meldingen" }), nl: "Meldingen" })}
    </Link>
  );
  const alert = found.data;
  if (alert === undefined) {
    const gone = isApiError(found.error) && found.error.status === 404;
    return (
      <StationScreen station={station} steps={[all, say(lang, { en: "Alert", nl: "Melding" })]}>
        {gone ? (
          <Panel title={say(lang, { en: say(lang, { en: "Alert", nl: "Melding" }), nl: "Melding" })} padded={false}>
            <EmptyState
              title={say(lang, {
                en: say(lang, { en: "This alert does not exist", nl: "Deze melding bestaat niet" }),
                nl: "Deze melding bestaat niet",
              })}
            >
              {say(lang, { en: "It may belong to another station.", nl: "Ze hoort misschien bij een andere zender." })}
            </EmptyState>
          </Panel>
        ) : found.isError ? (
          <Alert tone="error" title={errorWords(found.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">{say(lang, { en: "Reading the alert…", nl: "We lezen de melding…" })}</p>
        )}
      </StationScreen>
    );
  }

  const may = station.permissions.includes(MAY_SEE_TO_IT);
  const zone = station.timezone;
  const over = alert.state === "resolved";
  return (
    <StationScreen station={station} steps={[all, alert.title]}>
      {seeing.isError && <Alert tone="error" title={errorWords(seeing.error, lang)} />}
      <Panel
        title={alert.subject.name}
        actions={
          <span className="flex items-center gap-2">
            <SeverityBadge alert={alert} />
            <Badge tone={over || alert.state === "recovering" ? "ok" : "neutral"}>{stateWords(alert, lang)}</Badge>
          </span>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="m-0">{alert.text}</p>
          <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2">
            <dt className="text-text-secondary">{say(lang, { en: "From", nl: "Van" })}</dt>
            <dd className="m-0">
              <Mono>{whenWords(new Date(alert.openedAt), zone, now, lang)}</Mono>
            </dd>
            {alert.resolvedAt !== null && (
              <>
                <dt className="text-text-secondary">{say(lang, { en: "Until", nl: "Tot" })}</dt>
                <dd className="m-0">
                  <Mono>{whenWords(new Date(alert.resolvedAt), zone, now, lang)}</Mono>
                </dd>
              </>
            )}
            <dt className="text-text-secondary">
              {over ? say(lang, { en: "Lasted", nl: "Duurde" }) : say(lang, { en: "Going on for", nl: "Bezig sinds" })}
            </dt>
            <dd className="m-0">{lastingWords(alert, now, lang)}</dd>
            <dt className="text-text-secondary">{say(lang, { en: "Seen by", nl: "Gezien door" })}</dt>
            <dd className="m-0">
              {seenBy(alert, zone, now, lang) ??
                (over || !may ? (
                  say(lang, { en: "Nobody", nl: "Niemand" })
                ) : (
                  <Button size="sm" onClick={() => seeing.mutate(alert.id)} disabled={seeing.isPending}>
                    {say(lang, { en: "I have seen it", nl: "Ik heb het gezien" })}
                  </Button>
                ))}
            </dd>
          </dl>
        </div>
      </Panel>
      <Panel
        title={say(lang, {
          en: say(lang, { en: "Who was told", nl: "Wie verwittigd werd" }),
          nl: "Wie verwittigd werd",
        })}
        actions={
          <span className="text-label text-text-muted">
            {say(lang, {
              en: counted(alert.notices.length, "mail", "mails"),
              nl: counted(alert.notices.length, "mail", "mails"),
            })}
          </span>
        }
        padded={false}
      >
        {alert.notices.length === 0 ? (
          <EmptyState
            title={say(lang, {
              en: say(lang, { en: "Nobody was told", nl: "Niemand werd verwittigd" }),
              nl: "Niemand werd verwittigd",
            })}
          >
            {say(lang, {
              en: "Nobody was listed to hear about an alert like this one.",
              nl: "Niemand stond op de lijst om over zo'n melding te horen.",
            })}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "Who", nl: "Wie" })}</HeadCell>
                <HeadCell>{say(lang, { en: "About", nl: "Over" })}</HeadCell>
                <HeadCell>{say(lang, { en: "Mail", nl: "Mail" })}</HeadCell>
              </tr>
            </thead>
            <tbody>
              {alert.notices.map((notice) => (
                <Row key={`${notice.userId} ${notice.event} ${notice.createdAt}`}>
                  <Cell>{personWords(notice.name, lang)}</Cell>
                  <Cell>{eventWords(notice.event, lang)}</Cell>
                  <Cell className="text-text-secondary">{mailWords(notice, zone, now, lang)}</Cell>
                </Row>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </StationScreen>
  );
}
