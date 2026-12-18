import { useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  Choice,
  ChoiceList,
  EmptyState,
  FileDrop,
  HeadCell,
  Mono,
  Panel,
  Row,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import {
  HISTORY_LENGTH,
  readSourceNow,
  sendBulletin,
  type Airing,
  type Bulletins,
  type Edition,
  type Feed,
} from "../api/bulletins.ts";
import { changeFeed, type FeedSettings } from "../api/feeds.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import {
  bulletinsKey,
  bulletinsQuery,
  editionsQuery,
  feedsQuery,
  itemQuery,
  monitoringQuery,
  programmeQuery,
} from "../app/queries.ts";
import { tuneOf } from "../lib/break-type-form-words.ts";
import {
  EDIT_BULLETINS,
  airingWords,
  arrivedWords,
  bulletinOf,
  checkWords,
  chosenFeed,
  dayWords,
  failingWords,
  feedLight,
  feedLine,
  feedsToLookAt,
  fileProblem,
  fileSizeWords,
  hasAired,
  isFetched,
  kindWords,
  lookedWords,
  atWords,
  momentWords,
  ruleLines,
  sendRefusedWords,
  sentWords,
  standingWords,
} from "../lib/bulletin-words.ts";
import { awayFeedWords, clocksWith, type FeedTunes } from "../lib/feed-form-words.ts";
import { faultWords } from "../lib/library-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { alertsAbout } from "../lib/system-words.ts";
import { say } from "../lib/language.ts";
import { errorWords, levelWords } from "../lib/words.ts";
import { EDIT_CLOCKS, useProgrammeChanged } from "./clock-form.tsx";
import { FeedEditor } from "./feed-form.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * A station's bulletins: the news, the weather and whatever else a clock plays "the newest of".
 *
 *   .../bulletins?feed=    the station's feeds, and one of them: how its next airing stands, the
 *                          newest bulletin, today's airings and what came in
 *
 * For anyone who sees the station. Who holds `bulletins.edit` uploads a bulletin, and has a
 * source fetched now where Tinbox fetches one. The API judges everything: what is good to air, how
 * an airing stands, what a file holds. The screen says it (`src/lib/bulletin-words.ts`) on the
 * API's own clock (`now` of its answer), and asks again every half minute: a deadline passes
 * and a source brings a bulletin without anybody touching the page.
 *
 * A feed's own settings (its length and tunes, its source, its rules) are programming: who holds
 * `programming.edit` makes a feed, changes one (`src/routes/feed-form.tsx`), puts it away and
 * brings it back. Only for them the feeds are also asked as things to set up (`feedsQuery`),
 * with where each source is read from and with the feeds that are put away; everybody else
 * reads what a feed goes by and never where it comes from.
 */
const Search = z.object({ feed: z.string().optional().catch(undefined) });

export const bulletinsRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "bulletins",
  validateSearch: (search) => Search.parse(search),
  component: BulletinsScreen,
});

const BULLETINS = "/o/$org/s/$station/bulletins";
const ITEM = "/o/$org/s/$station/library/$itemId";
const ALERT = "/o/$org/s/$station/alerts/$alertId";

/** What shows while the bulletins are on their way, or when they did not come. */
function Reading({ asked, children }: { asked: UseQueryResult<Bulletins>; children: (told: Bulletins) => ReactNode }) {
  const lang = useLang();
  if (asked.data === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error, lang)} />
    ) : (
      <p className="m-0 text-text-muted">{say(lang, { en: "Loading the bulletins…", nl: "De bulletins laden…" })}</p>
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert
          tone="warning"
          title={say(lang, {
            en: "The bulletins could not be loaded just now",
            nl: "De bulletins konden nu niet geladen worden",
          })}
        >
          {say(lang, {
            en: "What shows here may have changed since.",
            nl: "Wat hier staat, kan intussen veranderd zijn.",
          })}{" "}
          {errorWords(asked.error, lang)}
        </Alert>
      )}
      {children(asked.data)}
    </>
  );
}

function BulletinsScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = bulletinsRoute.useSearch();
  const lang = useLang();
  const asked = useQuery({ ...bulletinsQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;
  return (
    <StationScreen station={station} steps={[say(lang, { en: "Bulletins", nl: "Bulletins" })]}>
      <Reading asked={asked}>{(told) => <Feeds station={station} told={told} wanted={search.feed} />}</Reading>
    </StationScreen>
  );
}

/** What is open besides the feed itself, for who programmes the station: one form or question at a time. */
type Open = { what: "new" } | { what: "change" } | { what: "away" } | { what: "back"; id: string };

/** What who programmes the station may do to its feeds. */
interface Editing {
  /** The feeds as things to set up, also the ones put away. */
  settings: UseQueryResult<FeedSettings[]>;
  open: Open | null;
  onOpen: (open: Open | null) => void;
}

/** The station's feeds, and the one of them that is open. */
function Feeds({ station, told, wanted }: { station: Station; told: Bulletins; wanted: string | undefined }) {
  const api = useApi();
  const home = useOrgHome();
  const navigate = useNavigate();
  const params = stationRoute.useParams();
  const lang = useLang();
  const may = station.permissions.includes(EDIT_CLOCKS);
  // Where a source is read from is for those who set it up: nobody else asks.
  const settings = useQuery({ ...feedsQuery(api, home.org.id, station.id), enabled: may });
  // Without a feed in the address the page opens on the one that needs somebody, and stays with
  // it: which one that is changes under the eyes of who is dealing with it. A feed that is chosen
  // is in the address, and the page forgets where it opened.
  const [opened, setOpened] = useState<string | null>(null);
  const chosen = chosenFeed(told.feeds, wanted ?? opened ?? undefined);
  const held = wanted === undefined ? (chosen?.feedId ?? null) : null;
  if (held !== opened) setOpened(held);
  // A form or a question belongs to the feed the page showed when it opened: choosing another
  // feed leaves it.
  const at = chosen?.feedId ?? null;
  const [form, setForm] = useState<{ at: string | null; open: Open } | null>(null);
  const open = may && form !== null && form.at === at ? form.open : null;
  const editing: Editing | null = may
    ? { settings, open, onOpen: (next) => setForm(next === null ? null : { at, open: next }) }
    : null;
  const newFeedWord = say(lang, { en: "New feed", nl: "Nieuwe rubriek" });
  const newFeed = open?.what === "new" && (
    <Panel title={newFeedWord} padded={false} className="min-w-0" aria-label={newFeedWord}>
      <FeedEditor
        stationId={station.id}
        onDone={(made) => {
          setForm(null);
          // The feed that was made is the one to look at.
          if (made !== undefined) void navigate({ to: BULLETINS, params, search: { feed: made } });
        }}
      />
    </Panel>
  );
  if (chosen === null) {
    return (
      <div className="flex flex-col gap-4">
        {newFeed || (
          <Panel>
            <EmptyState
              title={say(lang, { en: "This station has no feeds yet", nl: "Deze zender heeft nog geen rubrieken" })}
              action={
                editing !== null ? (
                  <Button variant="primary" onClick={() => editing.onOpen({ what: "new" })}>
                    {newFeedWord}
                  </Button>
                ) : undefined
              }
            >
              {say(lang, {
                en: "A feed is what a clock plays the newest bulletin of: the news, the weather, the traffic. Its bulletins are uploaded here, or Tinbox fetches them from where they are published.",
                nl: "Een rubriek is waarvan een klok telkens het nieuwste bulletin speelt: het nieuws, het weer, het verkeer. De bulletins worden hier geüpload, of Tinbox haalt ze op waar ze gepubliceerd worden.",
              })}{" "}
              {editing !== null
                ? say(lang, {
                    en: "Feeds come in with the import from the system the station ran on, or are made here.",
                    nl: "Rubrieken komen mee met de import uit het systeem waarop de zender draaide, of worden hier gemaakt.",
                  })
                : say(lang, {
                    en: "Feeds come in with the import from the system the station ran on.",
                    nl: "Rubrieken komen mee met de import uit het systeem waarop de zender draaide.",
                  })}
            </EmptyState>
          </Panel>
        )}
        {editing !== null && <Archived station={station} editing={editing} />}
      </div>
    );
  }
  const now = new Date(told.now);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <FeedList station={station} feeds={told.feeds} chosen={chosen.feedId} now={now} editing={editing} />
        {editing !== null && <Archived station={station} editing={editing} />}
      </div>
      {newFeed ||
        (editing !== null && open?.what === "change" ? (
          <ChangeFeed station={station} feed={chosen} editing={editing} />
        ) : (
          <OneFeed key={chosen.feedId} station={station} feed={chosen} now={now} editing={editing} />
        ))}
    </div>
  );
}

/** The form that changes a feed, once its settings and the items it names are read. */
function ChangeFeed({ station, feed, editing }: { station: Station; feed: Feed; editing: Editing }) {
  const api = useApi();
  const home = useOrgHome();
  const settings = editing.settings.data?.find((one) => one.id === feed.feedId);
  const ids = [settings?.introItemId ?? null, settings?.outroItemId ?? null, settings?.fallbackItemId ?? null];
  // The form shows each item by its title: the library tells them, one question an item.
  const items = useQueries({
    queries: ids.map((itemId) => ({ ...itemQuery(api, home.org.id, itemId ?? ""), enabled: itemId !== null })),
  });
  const failed = editing.settings.error ?? items.find((item) => item.isError)?.error ?? null;
  const read =
    settings !== undefined && ids.every((itemId, index) => itemId === null || items[index]?.data !== undefined);
  const [opens, closes, instead] = items.map((item, index) =>
    ids[index] === null || item.data === undefined ? null : tuneOf(item.data),
  );
  const tunes: FeedTunes = { opens: opens ?? null, closes: closes ?? null, instead: instead ?? null };
  const lang = useLang();
  const title = say(lang, { en: `Change ${feed.name}`, nl: `${feed.name} wijzigen` });
  return (
    <Panel title={title} padded={false} className="min-w-0" aria-label={title}>
      {settings !== undefined && read ? (
        <FeedEditor
          key={feed.feedId}
          stationId={station.id}
          feed={settings}
          tunes={tunes}
          onDone={() => editing.onOpen(null)}
        />
      ) : (
        <div className="flex flex-col items-start gap-3 p-4">
          {failed !== null ? (
            <Alert tone="error" title={errorWords(failed, lang)} />
          ) : editing.settings.data !== undefined && settings === undefined ? (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "This feed is no longer among the station's feeds",
                nl: "Deze rubriek hoort niet meer bij de rubrieken van de zender",
              })}
            />
          ) : (
            <p className="m-0 text-text-muted">
              {say(lang, { en: "Loading how the feed is set up…", nl: "De instellingen van de rubriek laden…" })}
            </p>
          )}
          <Button onClick={() => editing.onOpen(null)}>
            {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** The feeds that are archived, for who may bring one back. Nothing while there are none. */
function Archived({ station, editing }: { station: Station; editing: Editing }) {
  const api = useApi();
  const lang = useLang();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  const { open, onOpen } = editing;
  const back = useMutation({
    mutationFn: (feedId: string) => changeFeed(api, home.org.id, station.id, feedId, { archived: false }),
    onSuccess: async () => {
      await changed();
      onOpen(null);
    },
  });
  const away = (editing.settings.data ?? []).filter((feed) => feed.archived);
  if (away.length === 0) return null;
  return (
    <Panel
      title={say(lang, { en: "Archived", nl: "Gearchiveerd" })}
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: "Archived feeds", nl: "Gearchiveerde rubrieken" })}
    >
      <ul className="m-0 flex list-none flex-col p-0">
        {away.map((feed) => (
          <li key={feed.id} className="flex flex-col gap-3 border-b border-line p-3 last:border-b-0">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{feed.name}</span>
                <span className="text-label text-text-muted">{kindWords(feed.kind, lang)}</span>
              </span>
              <Button
                size="sm"
                aria-label={say(lang, { en: `Bring ${feed.name} back`, nl: `${feed.name} terugzetten` })}
                onClick={() => {
                  back.reset();
                  onOpen({ what: "back", id: feed.id });
                }}
              >
                {say(lang, { en: "Bring back", nl: "Terugzetten" })}
              </Button>
            </div>
            {open?.what === "back" && open.id === feed.id && (
              <>
                <Ask
                  asked={awayFeedWords(
                    { name: feed.name, archived: true, fetched: feed.source.kind !== "upload", standsIn: false },
                    undefined,
                    lang,
                  )}
                  busy={back.isPending}
                  onYes={() => back.mutate(feed.id)}
                  onNo={() => onOpen(null)}
                />
                {back.isError && <Alert tone="error" title={errorWords(back.error, lang)} />}
              </>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The station's feeds with how each stands, to choose one from. */
function FeedList({
  station,
  feeds,
  chosen,
  now,
  editing,
}: {
  station: Station;
  feeds: readonly Feed[];
  chosen: string;
  now: Date;
  /** For who programmes the station: a feed is made from here. */
  editing: Editing | null;
}) {
  const params = stationRoute.useParams();
  const lang = useLang();
  const list = useRef<HTMLDivElement>(null);
  // On a narrow screen the list is a few rows high and scrolls: the feed that is open is brought
  // into it. Only the list moves, never the page.
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-feed="${chosen}"]`);
    if (!box || !row || box.scrollHeight <= box.clientHeight) return;
    box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
  }, [chosen]);
  const toLookAt = feedsToLookAt(feeds);
  return (
    <Panel
      title={say(lang, { en: "Feeds", nl: "Rubrieken" })}
      actions={
        <span className="flex items-center gap-2">
          {toLookAt > 0 ? (
            <Badge tone="warning">
              {toLookAt}
              <span className="sr-only">{say(lang, { en: " to look at", nl: " na te kijken" })}</span>
            </Badge>
          ) : (
            editing === null && <Mono className="text-text-muted">{feeds.length}</Mono>
          )}
          {editing !== null && (
            <Button size="sm" onClick={() => editing.onOpen({ what: "new" })}>
              {say(lang, { en: "New feed", nl: "Nieuwe rubriek" })}
            </Button>
          )}
        </span>
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: "Feeds", nl: "Rubrieken" })}
    >
      <div ref={list} className="relative max-lg:max-h-58 max-lg:overflow-y-auto">
        <nav aria-label={say(lang, { en: "Feeds of the station", nl: "Rubrieken van de zender" })}>
          <ChoiceList>
            {feeds.map((feed) => {
              const light = feedLight(feed, lang);
              return (
                <Choice key={feed.feedId} asChild chosen={feed.feedId === chosen}>
                  <Link to={BULLETINS} params={params} search={{ feed: feed.feedId }} data-feed={feed.feedId}>
                    <span className="flex min-w-0 flex-1 flex-col py-2">
                      <span className="truncate">{feed.name}</span>
                      <span className="text-label font-normal text-text-muted">
                        {feedLine(feed, station.timezone, now, lang)}
                      </span>
                    </span>
                    <Badge tone={light.tone}>{light.word}</Badge>
                  </Link>
                </Choice>
              );
            })}
          </ChoiceList>
        </nav>
      </div>
    </Panel>
  );
}

/** After a bulletin came in, everything read of the station's bulletins is asked again. */
function useBulletinsChanged(station: Station): () => Promise<void> {
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: bulletinsKey(home.org.id, station.id) });
}

/** What is known about a thing, as labels with their values. */
function Facts({ children }: { children: ReactNode }) {
  return <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1">{children}</dl>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-text-secondary">{label}</dt>
      <dd className="m-0 min-w-0 wrap-anywhere">{children}</dd>
    </>
  );
}

/** One feed: how its next airing stands, what it goes by, its newest bulletin, the day and what came in. */
function OneFeed({
  station,
  feed,
  now,
  editing,
}: {
  station: Station;
  feed: Feed;
  now: Date;
  editing: Editing | null;
}) {
  const api = useApi();
  const home = useOrgHome();
  const editions = useQuery(editionsQuery(api, home.org.id, station.id, feed.feedId));
  const may = station.permissions.includes(EDIT_BULLETINS);
  // The newest bulletin is known before the list of what came in is: an airing names either.
  const known = [...(feed.edition === null ? [] : [feed.edition]), ...(editions.data ?? [])];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Standing station={station} feed={feed} now={now} editing={editing} />
      {may && <Upload station={station} feed={feed} now={now} />}
      <Newest station={station} feed={feed} now={now} />
      {isFetched(feed) && <Source station={station} feed={feed} now={now} may={may} />}
      <Today station={station} feed={feed} known={known} now={now} />
      <CameIn station={station} feed={feed} editions={editions} now={now} />
    </div>
  );
}

/** The open alerts about this feed, each leading to its own page. Nothing while the station's alerts are not read. */
function AlertsAbout({ station, feed }: { station: Station; feed: Feed }) {
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const monitoring = useQuery(monitoringQuery(api, home.org.id, station.id));
  const lang = useLang();
  const about = monitoring.data === undefined ? [] : alertsAbout(monitoring.data.alerts, "feed", feed.feedId);
  if (about.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {about.map((alert) => (
        <p key={alert.id} className="m-0 flex items-baseline gap-2">
          <Badge className="shrink-0" tone={alert.severity}>
            {levelWords(alert.severity, lang).word}
          </Badge>
          <Link to={ALERT} params={{ ...params, alertId: alert.id }}>
            {alert.title}
          </Link>
        </p>
      ))}
    </div>
  );
}

/** The item that plays without a fresh bulletin, by its title once the library has told it. */
function FallbackItem({ itemId }: { itemId: string }) {
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const item = useQuery(itemQuery(api, home.org.id, itemId));
  const lang = useLang();
  return (
    <Link to={ITEM} params={{ ...params, itemId }}>
      {item.data?.title ?? say(lang, { en: "See it in the library", nl: "Bekijk het in de bibliotheek" })}
    </Link>
  );
}

/** Asked before a feed is archived: what stops, and which clocks still have it. */
function ArchiveFeed({ station, feed, editing }: { station: Station; feed: Feed; editing: Editing }) {
  const api = useApi();
  const lang = useLang();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  // The question names the clocks that have the feed, once the programme has told them.
  const programme = useQuery(programmeQuery(api, home.org.id, station.id));
  const away = useMutation({
    mutationFn: () => changeFeed(api, home.org.id, station.id, feed.feedId, { archived: true }),
    onSuccess: async () => {
      await changed();
      editing.onOpen(null);
    },
  });
  return (
    <div className="flex flex-col gap-3 border-b border-line p-4">
      <Ask
        asked={awayFeedWords(
          { name: feed.name, archived: false, fetched: isFetched(feed), standsIn: feed.fallback === "item" },
          programme.data === undefined ? undefined : clocksWith(programme.data.clocks, feed.feedId),
          lang,
        )}
        busy={away.isPending}
        onYes={() => away.mutate()}
        onNo={() => editing.onOpen(null)}
      />
      {away.isError && <Alert tone="error" title={errorWords(away.error, lang)} />}
    </div>
  );
}

function Standing({
  station,
  feed,
  now,
  editing,
}: {
  station: Station;
  feed: Feed;
  now: Date;
  editing: Editing | null;
}) {
  const lang = useLang();
  const light = feedLight(feed, lang);
  const standing = standingWords(feed, station.timezone, now, lang);
  const day = dayWords(feed.airings, lang);
  const failing = feed.alerts.find((alert) => alert.kind === "source_failing");
  const failed = failing === undefined ? null : failingWords(failing, station.timezone, now, lang);
  return (
    <Panel
      title={
        <>
          {feed.name} <span className="ml-2 font-normal text-text-muted">{kindWords(feed.kind, lang)}</span>
        </>
      }
      actions={<Badge tone={light.tone}>{light.word}</Badge>}
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: `The feed ${feed.name}`, nl: `De rubriek ${feed.name}` })}
    >
      {editing !== null && editing.open?.what === "away" && (
        <ArchiveFeed station={station} feed={feed} editing={editing} />
      )}
      <Stats className="border-b border-line">
        <Stat
          label={say(lang, { en: "Next on air", nl: "Volgende keer op antenne" })}
          value={
            feed.next === null
              ? say(lang, { en: "Not planned", nl: "Niet gepland" })
              : momentWords(feed.next.airsAt, station.timezone, now, lang)
          }
        />
        <Stat
          label={say(lang, { en: "Newest bulletin", nl: "Nieuwste bulletin" })}
          value={
            feed.edition === null
              ? say(lang, { en: "None", nl: "Geen" })
              : momentWords(feed.edition.receivedAt, station.timezone, now, lang)
          }
          note={feed.edition === null ? undefined : arrivedWords(feed.edition, lang)}
        />
        <Stat
          label={say(lang, { en: "Airings today", nl: "Uitzendingen vandaag" })}
          value={day.count}
          note={day.note}
        />
      </Stats>
      <div className="flex flex-col gap-3 p-4">
        {standing.tone === "warning" ? (
          <Alert tone="warning" title={standing.title} quiet>
            {standing.said}
          </Alert>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="m-0 font-semibold">{standing.title}</p>
            {standing.said !== "" && <p className="m-0 text-text-secondary">{standing.said}</p>}
          </div>
        )}
        {failed !== null && (
          <Alert tone="warning" title={failed.title} quiet>
            {failed.said}
          </Alert>
        )}
        <AlertsAbout station={station} feed={feed} />
      </div>
      <div className="border-t border-line p-4">
        <Facts>
          {ruleLines(feed, lang).map((line) => (
            <Fact key={line.key} label={line.label}>
              {line.said}
              {line.key === "fallback" && feed.fallbackItemId !== null && (
                <>
                  : <FallbackItem itemId={feed.fallbackItemId} />
                </>
              )}
            </Fact>
          ))}
        </Facts>
        {editing !== null && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => editing.onOpen({ what: "change" })}>
              {say(lang, { en: "Change", nl: "Wijzigen" })}
            </Button>
            <Button size="sm" onClick={() => editing.onOpen({ what: "away" })}>
              {say(lang, { en: "Archive", nl: "Archiveren" })}
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** What does not sound right in a bulletin's file, as badges; nothing for a clean one. */
function Faults({ faults }: { faults: readonly string[] }) {
  const lang = useLang();
  if (faults.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {faults.map((fault) => {
        const words = faultWords(fault, lang);
        return (
          <Badge key={fault} tone={words.tone} title={words.means}>
            {words.word}
          </Badge>
        );
      })}
    </span>
  );
}

function Newest({ station, feed, now }: { station: Station; feed: Feed; now: Date }) {
  const { edition } = feed;
  const lang = useLang();
  const title = say(lang, { en: "The newest bulletin", nl: "Het nieuwste bulletin" });
  return (
    <Panel title={title} className="min-w-0" aria-label={title}>
      {edition === null ? (
        <p className="m-0 text-text-secondary">
          {say(lang, {
            en: "No bulletin has come in for this feed yet.",
            nl: "Er is nog geen bulletin binnengekomen voor deze rubriek.",
          })}{" "}
          {isFetched(feed)
            ? say(lang, {
                en: "Tinbox brings one in when it fetches the source.",
                nl: "Tinbox haalt er een binnen wanneer het de bron ophaalt.",
              })
            : say(lang, {
                en: "It plays the first one that is uploaded.",
                nl: "Het speelt het eerste dat geüpload wordt.",
              })}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <Facts>
            <Fact label={say(lang, { en: "Came in", nl: "Binnengekomen" })}>
              <Mono>{momentWords(edition.receivedAt, station.timezone, now, lang)}</Mono>
            </Fact>
            <Fact label={say(lang, { en: "How", nl: "Hoe" })}>{arrivedWords(edition, lang)}</Fact>
            {edition.fileName !== null && (
              <Fact label={say(lang, { en: "File", nl: "Bestand" })}>
                <Mono>{edition.fileName}</Mono>
              </Fact>
            )}
            <Fact label={say(lang, { en: "Length", nl: "Lengte" })}>
              {edition.durationMs === null ? (
                <span className="text-text-muted">{say(lang, { en: "Not measured", nl: "Niet gemeten" })}</span>
              ) : (
                <Mono>{lengthWords(edition.durationMs)}</Mono>
              )}
            </Fact>
            <Fact label={say(lang, { en: "Size", nl: "Grootte" })}>
              <Mono>{fileSizeWords(edition.bytes, lang)}</Mono>
            </Fact>
          </Facts>
          {edition.faults.length > 0 && (
            <div className="flex flex-col gap-1">
              <Faults faults={edition.faults} />
              {edition.faults.map((fault) => (
                <p key={fault} className="m-0 text-text-secondary">
                  {faultWords(fault, lang).means}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/**
 * A file from this computer becomes the feed's newest bulletin: dropped on the box or chosen, it
 * is uploaded at once. The box says when the feed airs next, so that who uploads knows by when.
 */
function Upload({ station, feed, now }: { station: Station; feed: Feed; now: Date }) {
  const api = useApi();
  const home = useOrgHome();
  const lang = useLang();
  const changed = useBulletinsChanged(station);
  const [problem, setProblem] = useState<string | null>(null);
  // When the feed airs next, as it stood when the file went: what the answer is said against.
  const [airsAt, setAirsAt] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (chosen: File) => sendBulletin(api, home.org.id, station.id, feed.feedId, chosen, chosen.name),
    onSuccess: changed,
  });
  const take = (file: File) => {
    send.reset();
    const wrong = fileProblem(file, lang);
    setProblem(wrong);
    if (wrong !== null) return;
    setAirsAt(feed.next === null ? null : atWords(feed.next.airsAt, station.timezone, now, lang));
    send.mutate(file);
  };
  const coming = feed.next;
  const airs = coming === null ? null : atWords(coming.airsAt, station.timezone, now, lang);
  // Before its deadline an airing is told by when; after it, only when it is.
  const next =
    coming === null || airs === null
      ? null
      : new Date(coming.deadline) > now
        ? say(lang, {
            en: `The next airing is ${airs}: upload it before ${momentWords(coming.deadline, station.timezone, now, lang)}.`,
            nl: `De volgende uitzending is ${airs}: upload het voor ${momentWords(coming.deadline, station.timezone, now, lang)}.`,
          })
        : say(lang, { en: `The next airing is ${airs}.`, nl: `De volgende uitzending is ${airs}.` });
  const told = send.data === undefined ? null : sentWords(send.data, airsAt, lang);
  const title = say(lang, { en: "Upload a bulletin", nl: "Een bulletin uploaden" });
  return (
    <Panel title={title} className="min-w-0" aria-label={title}>
      <div className="flex flex-col gap-3">
        <FileDrop
          label={
            send.isPending
              ? say(lang, { en: "Uploading…", nl: "Uploaden…" })
              : say(lang, {
                  en: `Drop the audio file for ${feed.name} here`,
                  nl: `Sleep het audiobestand voor ${feed.name} hierheen`,
                })
          }
          choose={say(lang, { en: "Choose a file", nl: "Kies een bestand" })}
          hint={[
            next,
            isFetched(feed)
              ? say(lang, {
                  en: "MP3, WAV or FLAC, up to 100 MB. It is the newest bulletin until the source brings another.",
                  nl: "MP3, WAV of FLAC, tot 100 MB. Het blijft het nieuwste bulletin tot de bron een ander brengt.",
                })
              : say(lang, {
                  en: "MP3, WAV or FLAC, up to 100 MB. Tinbox measures it, and it plays from the next airing on.",
                  nl: "MP3, WAV of FLAC, tot 100 MB. Tinbox meet het, en het speelt vanaf de volgende uitzending.",
                }),
          ]
            .filter((line) => line !== null)
            .join(" ")}
          accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a"
          disabled={send.isPending}
          onFile={take}
          error={problem ?? (send.isError ? sendRefusedWords(send.error, lang) : null)}
        />
        {told !== null && (
          <output className={told.tone === "ok" ? "font-medium" : "text-text-secondary"}>{told.said}</output>
        )}
      </div>
    </Panel>
  );
}

/** Where Tinbox reads the bulletin itself: how the last look went, and reading it now. */
function Source({ station, feed, now, may }: { station: Station; feed: Feed; now: Date; may: boolean }) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useBulletinsChanged(station);
  const look = useMutation({
    mutationFn: () => readSourceNow(api, home.org.id, station.id, feed.feedId),
    // Whatever it found, how the feed stands is read again.
    onSettled: changed,
  });
  const lang = useLang();
  const words = checkWords(feed.check, station.timezone, now, lang);
  const told = look.data === undefined ? null : lookedWords(look.data, lang);
  const title = say(lang, { en: "The source", nl: "De bron" });
  return (
    <Panel
      title={title}
      actions={
        may && (
          <Button size="sm" disabled={look.isPending} onClick={() => look.mutate()}>
            {look.isPending
              ? say(lang, { en: "Fetching…", nl: "Ophalen…" })
              : say(lang, { en: "Fetch it now", nl: "Nu ophalen" })}
          </Button>
        )
      }
      className="min-w-0"
      aria-label={title}
    >
      <div className="flex flex-col gap-2">
        <p className="m-0">
          {words.last} {words.next}
        </p>
        {words.trouble !== null && <p className="m-0 text-text-secondary">{words.trouble}</p>}
        {told !== null &&
          (told.tone === "error" ? (
            <Alert tone="error" title={told.said} />
          ) : (
            <output className="text-text-secondary">{told.said}</output>
          ))}
        {look.isError && <Alert tone="error" title={errorWords(look.error, lang)} />}
      </div>
    </Panel>
  );
}

/** The feed's airings of the station's day, with how each stands. */
function Today({ station, feed, known, now }: { station: Station; feed: Feed; known: readonly Edition[]; now: Date }) {
  const next = feed.airings.find((airing) => !hasAired(airing));
  const lang = useLang();
  const title = say(lang, { en: "Today", nl: "Vandaag" });
  return (
    <Panel
      title={title}
      actions={<span className="text-label text-text-muted">{dayWords(feed.airings, lang).note}</span>}
      padded={false}
      className="min-w-0"
      aria-label={title}
    >
      {feed.airings.length === 0 ? (
        <p className="m-0 p-4 text-text-secondary">
          {say(lang, { en: "No hour of today plays this feed.", nl: "Geen uur van vandaag speelt deze rubriek." })}
        </p>
      ) : (
        <div className="relative overflow-x-auto">
          <Table
            aria-label={say(lang, {
              en: `Today's airings of ${feed.name}`,
              nl: `Uitzendingen van ${feed.name} vandaag`,
            })}
          >
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "On air", nl: "Op antenne" })}</HeadCell>
                <HeadCell>{say(lang, { en: "How it stands", nl: "Hoe het ervoor staat" })}</HeadCell>
                <HeadCell>{say(lang, { en: "Bulletin from", nl: "Bulletin van" })}</HeadCell>
                <HeadCell>{say(lang, { en: "In by", nl: "Binnen tegen" })}</HeadCell>
              </tr>
            </thead>
            <tbody>
              {feed.airings.map((airing) => (
                <AiringRow
                  key={airing.airsAt}
                  station={station}
                  airing={airing}
                  isNext={airing === next}
                  known={known}
                  now={now}
                />
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

function AiringRow({
  station,
  airing,
  isNext,
  known,
  now,
}: {
  station: Station;
  airing: Airing;
  isNext: boolean;
  known: readonly Edition[];
  now: Date;
}) {
  const lang = useLang();
  const words = airingWords(airing, lang);
  const of = bulletinOf(airing, known, station.timezone, now, lang);
  return (
    <Row state={hasAired(airing) ? "past" : isNext ? "selected" : undefined}>
      <Cell>
        <Mono>{momentWords(airing.airsAt, station.timezone, now, lang)}</Mono>
        {isNext && <span className="ml-2 text-label text-text-muted">{say(lang, { en: "next", nl: "volgende" })}</span>}
      </Cell>
      <Cell>
        <span className="flex flex-wrap items-baseline gap-2">
          <Badge tone={words.tone}>{words.word}</Badge>
          <span>{words.said}</span>
        </span>
      </Cell>
      <Cell>{of !== null && <Mono>{of}</Mono>}</Cell>
      <Cell>{!hasAired(airing) && <Mono>{momentWords(airing.deadline, station.timezone, now, lang)}</Mono>}</Cell>
    </Row>
  );
}

/** What came in for the feed, the newest first. */
function CameIn({
  station,
  feed,
  editions,
  now,
}: {
  station: Station;
  feed: Feed;
  editions: UseQueryResult<Edition[]>;
  now: Date;
}) {
  const list = editions.data;
  const lang = useLang();
  const title = say(lang, { en: "What came in", nl: "Wat binnenkwam" });
  return (
    <Panel
      title={title}
      actions={
        list !== undefined &&
        list.length > 0 && (
          <span className="text-label text-text-muted">
            {list.length >= HISTORY_LENGTH
              ? say(lang, { en: `The last ${HISTORY_LENGTH}`, nl: `De laatste ${HISTORY_LENGTH}` })
              : list.length}
          </span>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label={title}
    >
      {list === undefined ? (
        <p className="m-0 p-4 text-text-muted">
          {editions.isError
            ? errorWords(editions.error, lang)
            : say(lang, { en: "Loading what came in…", nl: "Laden wat binnenkwam…" })}
        </p>
      ) : list.length === 0 ? (
        <p className="m-0 p-4 text-text-secondary">
          {say(lang, {
            en: "Nothing has come in for this feed yet.",
            nl: "Er is nog niets binnengekomen voor deze rubriek.",
          })}
        </p>
      ) : (
        <div className="relative overflow-x-auto">
          <Table
            aria-label={say(lang, { en: `What came in for ${feed.name}`, nl: `Wat binnenkwam voor ${feed.name}` })}
          >
            <thead>
              <tr>
                <HeadCell>{say(lang, { en: "Came in", nl: "Binnengekomen" })}</HeadCell>
                <HeadCell>{say(lang, { en: "How", nl: "Hoe" })}</HeadCell>
                <HeadCell>{say(lang, { en: "File", nl: "Bestand" })}</HeadCell>
                <HeadCell align="right">{say(lang, { en: "Length", nl: "Lengte" })}</HeadCell>
                <HeadCell align="right">{say(lang, { en: "Size", nl: "Grootte" })}</HeadCell>
              </tr>
            </thead>
            <tbody>
              {list.map((edition, index) => (
                <Row key={edition.id}>
                  <Cell>
                    <Mono>{momentWords(edition.receivedAt, station.timezone, now, lang)}</Mono>
                    {index === 0 && edition.id === feed.edition?.id && (
                      <span className="ml-2 text-label text-text-muted">
                        {say(lang, { en: "newest", nl: "nieuwste" })}
                      </span>
                    )}
                  </Cell>
                  <Cell>{arrivedWords(edition, lang)}</Cell>
                  <Cell>
                    <span className="flex flex-wrap items-center gap-2">
                      {edition.fileName === null ? (
                        <span className="text-text-muted">{say(lang, { en: "No name", nl: "Geen naam" })}</span>
                      ) : (
                        <Mono className="wrap-anywhere">{edition.fileName}</Mono>
                      )}
                      <Faults faults={edition.faults} />
                    </span>
                  </Cell>
                  <Cell align="right">
                    {edition.durationMs !== null && <Mono>{lengthWords(edition.durationMs)}</Mono>}
                  </Cell>
                  <Cell align="right">
                    <Mono>{fileSizeWords(edition.bytes, lang)}</Mono>
                  </Cell>
                </Row>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </Panel>
  );
}
