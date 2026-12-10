import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  Choice,
  ChoiceList,
  EmptyState,
  FileField,
  HeadCell,
  Mono,
  Panel,
  Row,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { bulletinsKey, bulletinsQuery, editionsQuery, itemQuery, monitoringQuery } from "../app/queries.ts";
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
  momentWords,
  ruleLines,
  sendRefusedWords,
  sentWords,
  standingWords,
} from "../lib/bulletin-words.ts";
import { faultWords } from "../lib/library-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { alertsAbout } from "../lib/system-words.ts";
import { errorWords, levelWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * A station's bulletins: the news, the weather and whatever else a clock plays "the newest of".
 *
 *   .../bulletins?feed=    the station's feeds, and one of them: how its next airing stands, the
 *                          newest bulletin, today's airings and what came in
 *
 * For anyone who sees the station. Who holds `bulletins.edit` sends a bulletin in, and has a
 * source read now where Tinbox reads one. The API judges everything: what is good to air, how
 * an airing stands, what a file holds. The screen says it (`src/lib/bulletin-words.ts`) on the
 * API's own clock (`now` of its answer), and asks again every half minute: a deadline passes
 * and a source brings a bulletin without anybody touching the page. A feed's own settings
 * (its source, its rules) are programming, and are read here, not changed.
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
  if (asked.data === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error)} />
    ) : (
      <p className="m-0 text-text-muted">Reading the bulletins…</p>
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert tone="warning" title="The bulletins could not be read just now">
          What shows here may have changed since. {errorWords(asked.error)}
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
  const asked = useQuery({ ...bulletinsQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  if (station === null) return <NotFound />;
  return (
    <StationScreen station={station} steps={["Bulletins"]}>
      <Reading asked={asked}>{(told) => <Feeds station={station} told={told} wanted={search.feed} />}</Reading>
    </StationScreen>
  );
}

/** The station's feeds, and the one of them that is open. */
function Feeds({ station, told, wanted }: { station: Station; told: Bulletins; wanted: string | undefined }) {
  // Without a feed in the address the page opens on the one that needs somebody, and stays with
  // it: which one that is changes under the eyes of who is dealing with it. A feed that is chosen
  // is in the address, and the page forgets where it opened.
  const [opened, setOpened] = useState<string | null>(null);
  const chosen = chosenFeed(told.feeds, wanted ?? opened ?? undefined);
  const held = wanted === undefined ? (chosen?.feedId ?? null) : null;
  if (held !== opened) setOpened(held);
  if (chosen === null) {
    return (
      <Panel>
        <EmptyState title="This station has no feeds yet">
          A feed is what a clock plays the newest of: the news, the weather, the traffic. Its bulletins are sent in
          here, or Tinbox reads them from where they are published. Feeds come in with the import from the system the
          station ran on.
        </EmptyState>
      </Panel>
    );
  }
  const now = new Date(told.now);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <FeedList station={station} feeds={told.feeds} chosen={chosen.feedId} now={now} />
      <OneFeed key={chosen.feedId} station={station} feed={chosen} now={now} />
    </div>
  );
}

/** The station's feeds with how each stands, to choose one from. */
function FeedList({
  station,
  feeds,
  chosen,
  now,
}: {
  station: Station;
  feeds: readonly Feed[];
  chosen: string;
  now: Date;
}) {
  const params = stationRoute.useParams();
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
      title="Feeds"
      actions={
        toLookAt > 0 ? (
          <Badge tone="warning">
            {toLookAt}
            <span className="sr-only"> to look at</span>
          </Badge>
        ) : (
          <Mono className="text-text-muted">{feeds.length}</Mono>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label="Feeds"
    >
      <div ref={list} className="relative max-lg:max-h-58 max-lg:overflow-y-auto">
        <nav aria-label="Feeds of the station">
          <ChoiceList>
            {feeds.map((feed) => {
              const light = feedLight(feed);
              return (
                <Choice key={feed.feedId} asChild chosen={feed.feedId === chosen}>
                  <Link to={BULLETINS} params={params} search={{ feed: feed.feedId }} data-feed={feed.feedId}>
                    <span className="flex min-w-0 flex-1 flex-col py-2">
                      <span className="truncate">{feed.name}</span>
                      <span className="text-label font-normal text-text-muted">
                        {feedLine(feed, station.timezone, now)}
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
function OneFeed({ station, feed, now }: { station: Station; feed: Feed; now: Date }) {
  const api = useApi();
  const home = useOrgHome();
  const editions = useQuery(editionsQuery(api, home.org.id, station.id, feed.feedId));
  const may = station.permissions.includes(EDIT_BULLETINS);
  // The newest bulletin is known before the list of what came in is: an airing names either.
  const known = [...(feed.edition === null ? [] : [feed.edition]), ...(editions.data ?? [])];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Standing station={station} feed={feed} now={now} />
      <Newest station={station} feed={feed} now={now} />
      {may && <SendIn station={station} feed={feed} />}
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
  const about = monitoring.data === undefined ? [] : alertsAbout(monitoring.data.alerts, "feed", feed.feedId);
  if (about.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {about.map((alert) => (
        <p key={alert.id} className="m-0 flex items-baseline gap-2">
          <Badge className="shrink-0" tone={alert.severity}>
            {levelWords(alert.severity).word}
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
  return (
    <Link to={ITEM} params={{ ...params, itemId }}>
      {item.data?.title ?? "See it in the library"}
    </Link>
  );
}

function Standing({ station, feed, now }: { station: Station; feed: Feed; now: Date }) {
  const light = feedLight(feed);
  const standing = standingWords(feed, station.timezone, now);
  const day = dayWords(feed.airings);
  const failing = feed.alerts.find((alert) => alert.kind === "source_failing");
  const failed = failing === undefined ? null : failingWords(failing, station.timezone, now);
  return (
    <Panel
      title={
        <>
          {feed.name} <span className="ml-2 font-normal text-text-muted">{kindWords(feed.kind)}</span>
        </>
      }
      actions={<Badge tone={light.tone}>{light.word}</Badge>}
      padded={false}
      className="min-w-0"
      aria-label={`The feed ${feed.name}`}
    >
      <Stats className="border-b border-line">
        <Stat
          label="Next on air"
          value={feed.next === null ? "Not planned" : momentWords(feed.next.airsAt, station.timezone, now)}
        />
        <Stat
          label="Newest bulletin"
          value={feed.edition === null ? "None" : momentWords(feed.edition.receivedAt, station.timezone, now)}
          note={feed.edition === null ? undefined : arrivedWords(feed.edition)}
        />
        <Stat label="Airings today" value={day.count} note={day.note} />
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
          {ruleLines(feed).map((line) => (
            <Fact key={line.label} label={line.label}>
              {line.said}
              {line.label === "Without a fresh one" && feed.fallbackItemId !== null && (
                <>
                  : <FallbackItem itemId={feed.fallbackItemId} />
                </>
              )}
            </Fact>
          ))}
        </Facts>
      </div>
    </Panel>
  );
}

/** What does not sound right in a bulletin's file, as badges; nothing for a clean one. */
function Faults({ faults }: { faults: readonly string[] }) {
  if (faults.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {faults.map((fault) => {
        const words = faultWords(fault);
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
  return (
    <Panel title="The newest bulletin" className="min-w-0" aria-label="The newest bulletin">
      {edition === null ? (
        <p className="m-0 text-text-secondary">
          No bulletin has come in for this feed yet.{" "}
          {isFetched(feed)
            ? "Tinbox brings one in when it reads the source."
            : "It plays the first one that is sent in."}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <Facts>
            <Fact label="Came in">
              <Mono>{momentWords(edition.receivedAt, station.timezone, now)}</Mono>
            </Fact>
            <Fact label="How">{arrivedWords(edition)}</Fact>
            {edition.fileName !== null && (
              <Fact label="File">
                <Mono>{edition.fileName}</Mono>
              </Fact>
            )}
            <Fact label="Length">
              {edition.durationMs === null ? (
                <span className="text-text-muted">Not measured</span>
              ) : (
                <Mono>{lengthWords(edition.durationMs)}</Mono>
              )}
            </Fact>
            <Fact label="Size">
              <Mono>{fileSizeWords(edition.bytes)}</Mono>
            </Fact>
          </Facts>
          {edition.faults.length > 0 && (
            <div className="flex flex-col gap-1">
              <Faults faults={edition.faults} />
              {edition.faults.map((fault) => (
                <p key={fault} className="m-0 text-text-secondary">
                  {faultWords(fault).means}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/** A file from this computer becomes the feed's newest bulletin. */
function SendIn({ station, feed }: { station: Station; feed: Feed }) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useBulletinsChanged(station);
  const form = useRef<HTMLFormElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const send = useMutation({
    mutationFn: (chosen: File) => sendBulletin(api, home.org.id, station.id, feed.feedId, chosen, chosen.name),
    onSuccess: async () => {
      await changed();
      // The browser holds the file: only the form can let go of it.
      form.current?.reset();
      setFile(null);
      setTried(false);
    },
  });
  const problem = fileProblem(file);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (file === null || problem !== null) return;
    send.mutate(file);
  };
  const told = send.data === undefined ? null : sentWords(send.data);
  return (
    <Panel title="Send a bulletin in" className="min-w-0" aria-label="Send a bulletin in">
      <form ref={form} className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <FileField
          label={`Audio file for ${feed.name}`}
          hint={
            isFetched(feed)
              ? "100 MB at most. It is the newest bulletin until the source brings another."
              : "100 MB at most. Tinbox measures it, and it plays from the feed's next airing on."
          }
          accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a"
          disabled={send.isPending}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            // What was said of the last file is about that file.
            send.reset();
          }}
          error={(tried ? problem : null) ?? (send.isError ? sendRefusedWords(send.error) : null)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={send.isPending}>
            {send.isPending ? "Sending…" : "Send it in"}
          </Button>
          {told !== null && <output className="text-text-secondary">{told.said}</output>}
        </div>
      </form>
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
  const words = checkWords(feed.check, station.timezone, now);
  const told = look.data === undefined ? null : lookedWords(look.data);
  return (
    <Panel
      title="The source"
      actions={
        may && (
          <Button size="sm" disabled={look.isPending} onClick={() => look.mutate()}>
            {look.isPending ? "Reading…" : "Read it now"}
          </Button>
        )
      }
      className="min-w-0"
      aria-label="The source"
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
        {look.isError && <Alert tone="error" title={errorWords(look.error)} />}
      </div>
    </Panel>
  );
}

/** The feed's airings of the station's day, with how each stands. */
function Today({ station, feed, known, now }: { station: Station; feed: Feed; known: readonly Edition[]; now: Date }) {
  const next = feed.airings.find((airing) => !hasAired(airing));
  return (
    <Panel
      title="Today"
      actions={<span className="text-label text-text-muted">{dayWords(feed.airings).note}</span>}
      padded={false}
      className="min-w-0"
      aria-label="Today"
    >
      {feed.airings.length === 0 ? (
        <p className="m-0 p-4 text-text-secondary">No hour of today plays this feed.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <Table aria-label={`Today's airings of ${feed.name}`}>
            <thead>
              <tr>
                <HeadCell>On air</HeadCell>
                <HeadCell>How it stands</HeadCell>
                <HeadCell>Bulletin from</HeadCell>
                <HeadCell>In by</HeadCell>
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
  const words = airingWords(airing);
  const of = bulletinOf(airing, known, station.timezone, now);
  return (
    <Row state={hasAired(airing) ? "past" : isNext ? "selected" : undefined}>
      <Cell>
        <Mono>{momentWords(airing.airsAt, station.timezone, now)}</Mono>
        {isNext && <span className="ml-2 text-label text-text-muted">next</span>}
      </Cell>
      <Cell>
        <span className="flex flex-wrap items-baseline gap-2">
          <Badge tone={words.tone}>{words.word}</Badge>
          <span>{words.said}</span>
        </span>
      </Cell>
      <Cell>{of !== null && <Mono>{of}</Mono>}</Cell>
      <Cell>{!hasAired(airing) && <Mono>{momentWords(airing.deadline, station.timezone, now)}</Mono>}</Cell>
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
  return (
    <Panel
      title="What came in"
      actions={
        list !== undefined &&
        list.length > 0 && (
          <span className="text-label text-text-muted">
            {list.length >= HISTORY_LENGTH ? `The last ${HISTORY_LENGTH}` : list.length}
          </span>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label="What came in"
    >
      {list === undefined ? (
        <p className="m-0 p-4 text-text-muted">
          {editions.isError ? errorWords(editions.error) : "Reading what came in…"}
        </p>
      ) : list.length === 0 ? (
        <p className="m-0 p-4 text-text-secondary">Nothing has come in for this feed yet.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <Table aria-label={`What came in for ${feed.name}`}>
            <thead>
              <tr>
                <HeadCell>Came in</HeadCell>
                <HeadCell>How</HeadCell>
                <HeadCell>File</HeadCell>
                <HeadCell align="right">Length</HeadCell>
                <HeadCell align="right">Size</HeadCell>
              </tr>
            </thead>
            <tbody>
              {list.map((edition, index) => (
                <Row key={edition.id}>
                  <Cell>
                    <Mono>{momentWords(edition.receivedAt, station.timezone, now)}</Mono>
                    {index === 0 && edition.id === feed.edition?.id && (
                      <span className="ml-2 text-label text-text-muted">newest</span>
                    )}
                  </Cell>
                  <Cell>{arrivedWords(edition)}</Cell>
                  <Cell>
                    <span className="flex flex-wrap items-center gap-2">
                      {edition.fileName === null ? (
                        <span className="text-text-muted">No name</span>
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
                    <Mono>{fileSizeWords(edition.bytes)}</Mono>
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
