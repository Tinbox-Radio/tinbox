import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, createRoute, useNavigate } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  Choice,
  ChoiceList,
  ContentMark,
  EmptyState,
  HeadCell,
  Icon,
  Menu,
  MenuChoice,
  MenuContent,
  MenuTrigger,
  Mono,
  Panel,
  Row,
  SegmentedControl,
  Stat,
  Stats,
  Table,
  TextField,
} from "@tinbox/ui";
import { useCallback, type ReactNode } from "react";
import { z } from "zod";
import { isApiError } from "../api/client.ts";
import type { AudioCheck, Category, LibraryItem, LibraryItems } from "../api/library.ts";
import { useApi } from "../app/context.tsx";
import { audioCheckQuery, categoriesQuery, itemQuery, itemsQuery } from "../app/queries.ts";
import { whenWords } from "../lib/clock.ts";
import {
  KIND_ORDER,
  SHOWS,
  addressOf,
  artistsWords,
  askedOf,
  categoryNames,
  categoryTree,
  codingWords,
  countWords,
  cueRows,
  cueSourceWords,
  cueWords,
  faultWords,
  fileSizeWords,
  isNarrowed,
  itemsAsked,
  kindMark,
  kindWords,
  kindsWords,
  loudnessWords,
  offAirWords,
  pageWords,
  pagesAround,
  qualityOf,
  showWords,
  type Asked,
  type Show,
} from "../lib/library-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { useNow } from "../lib/use-now.ts";
import { useTyped } from "../lib/use-typed.ts";
import { counted, errorWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * The library: everything the organisation's stations can play, with the file behind each item
 * and what is wrong with it.
 *
 *   .../library            the items, fifty at a time: searched, by kind, by category, by what is wrong
 *   .../library/$itemId    one item: what it is, its file and its cue points
 *
 * The library belongs to the organisation, so every station's screen shows the same one. This
 * screen reads; changing an item comes with the next step.
 */
export const libraryRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "library",
  component: Outlet,
});

/** The address says what is asked: `?q=tram&kind=song&show=fault&category=...&page=2`. Anything else in it is not asked for. */
const Search = z.object({
  // A search for "1999" arrives as a number.
  q: z.union([z.string(), z.number()]).optional().catch(undefined),
  kind: z.string().optional().catch(undefined),
  show: z.string().optional().catch(undefined),
  category: z.string().optional().catch(undefined),
  page: z.union([z.string(), z.number()]).optional().catch(undefined),
});

export const libraryItemsRoute = createRoute({
  getParentRoute: () => libraryRoute,
  path: "/",
  validateSearch: (search) => Search.parse(search),
  component: ItemsScreen,
});

export const libraryItemRoute = createRoute({
  getParentRoute: () => libraryRoute,
  path: "$itemId",
  component: OneItem,
});

const LIBRARY = "/o/$org/s/$station/library";
const ITEM = "/o/$org/s/$station/library/$itemId";

function ItemsScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const asked = askedOf(libraryItemsRoute.useSearch());
  const on = { enabled: station !== null };
  const items = useQuery({ ...itemsQuery(api, home.org.id, itemsAsked(asked)), ...on });
  const categories = useQuery({ ...categoriesQuery(api, home.org.id), ...on });
  const check = useQuery({ ...audioCheckQuery(api, home.org.id), ...on });
  if (station === null) return <NotFound />;

  // Nothing at all, not even put away: there is nothing to search or sort yet.
  const empty = !isNarrowed(asked) && items.data?.total === 0 && check.data?.items === 0;
  return (
    <StationScreen station={station} steps={["Library"]}>
      {check.data !== undefined && check.data.items > 0 && <AudioStats check={check.data} />}
      {empty ? (
        <Panel>
          <EmptyState title="The library is empty">
            Songs, jingles and spots show here once they are brought in from the system the station ran on.
          </EmptyState>
        </Panel>
      ) : (
        <>
          <Filters asked={asked} />
          <div
            className={
              (categories.data?.length ?? 0) > 0
                ? "grid items-start gap-4 lg:grid-cols-[260px_minmax(0,1fr)]"
                : "grid items-start gap-4"
            }
          >
            {categories.data !== undefined && categories.data.length > 0 && (
              <Categories categories={categories.data} asked={asked} all={check.data?.items ?? null} />
            )}
            <ItemList
              asked={asked}
              found={items.data}
              error={items.error}
              categories={categories.data ?? []}
              // The answer on the screen is still the one to the question before.
              waiting={items.isPlaceholderData}
            />
          </div>
        </>
      )}
    </StationScreen>
  );
}

/** How the audio of the whole library stands, each figure with the way to the items it counts. */
function AudioStats({ check }: { check: AudioCheck }) {
  const params = stationRoute.useParams();
  const only = (show: Show, count: number): ReactNode =>
    count > 0 && (
      <Link to={LIBRARY} params={params} search={{ show }}>
        Show
      </Link>
    );
  return (
    <Panel padded={false} aria-label="The library's audio">
      <Stats>
        <Stat label="Items" value={countWords(check.items)} />
        <Stat
          label="Without audio"
          value={countWords(check.withoutAudio)}
          note={only("no-audio", check.withoutAudio)}
        />
        <Stat label="With a fault" value={countWords(check.withFault)} note={only("fault", check.withFault)} />
        <Stat label="Sharing a file" value={countWords(check.sharingAudio)} note={only("shared", check.sharingAudio)} />
        {check.notAnalysed > 0 && <Stat label="Not measured yet" value={countWords(check.notAnalysed)} />}
      </Stats>
    </Panel>
  );
}

const ALL = "all";
const KIND_OPTIONS = [
  { value: ALL, label: "All" },
  ...KIND_ORDER.map((kind) => ({ value: kind, label: kindsWords(kind) })),
] as const;
const SHOW_OPTIONS = [
  { value: ALL, label: showWords(null) },
  ...SHOWS.map((show) => ({ value: show, label: showWords(show) })),
] as const;

/** What narrows the list: words, a kind, and what is wrong or put away. */
function Filters({ asked }: { asked: Asked }) {
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const ask = useCallback(
    (change: Partial<Asked>) =>
      void navigate({
        to: LIBRARY,
        params,
        // What else is asked for stays, as the address has it by then.
        search: (now) => addressOf({ ...askedOf(now), page: 1, ...change }),
        replace: true,
      }),
    [navigate, params],
  );
  const search = useCallback((q: string) => ask({ q }), [ask]);
  const [typed, setTyped] = useTyped(asked.q, search);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <TextField
        className="w-full sm:w-72"
        type="search"
        aria-label="Search the library"
        placeholder="Search title, artist or code"
        maxLength={100}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          aria-label="Kind of item"
          value={asked.kind ?? ALL}
          onValueChange={(kind) => ask({ kind: kind === ALL ? null : kind })}
          options={KIND_OPTIONS}
        />
      </div>
      <Menu>
        <MenuTrigger asChild>
          <Button aria-label={`Which items show: ${showWords(asked.show)}`}>
            {showWords(asked.show)}
            <Icon name="chevronDown" />
          </Button>
        </MenuTrigger>
        <MenuContent aria-label="Which items show">
          <MenuChoice
            value={asked.show ?? ALL}
            onValueChange={(show) => ask({ show: show === ALL ? null : show })}
            options={SHOW_OPTIONS}
          />
        </MenuContent>
      </Menu>
      {isNarrowed(asked) && (
        <Button asChild variant="ghost">
          <Link to={LIBRARY} params={params} search={{}}>
            Show everything
          </Link>
        </Button>
      )}
    </div>
  );
}

/**
 * A link in the list of categories is the one that is open only when it asks for exactly what
 * the address asks: "All categories" asks for less than every address does, and is not open with each.
 */
const EXACTLY = { exact: true } as const;

/** A category lies this deep in the tree; from the fourth level on they stand in one line. */
const DEPTHS = ["", "pl-4", "pl-8", "pl-12"] as const;

/** The categories as a tree, to choose one from: it and everything below it. */
function Categories({ categories, asked, all }: { categories: readonly Category[]; asked: Asked; all: number | null }) {
  const params = stationRoute.useParams();
  /** The list with another category asked for; the page starts over. */
  const of = (category: string | null) => addressOf({ ...asked, page: 1, category });
  return (
    <Panel
      title="Categories"
      actions={<Mono className="text-text-muted">{categories.length}</Mono>}
      padded={false}
      className="min-w-0"
    >
      <div className="max-lg:max-h-47 max-lg:overflow-y-auto">
        <nav aria-label="Categories">
          <ChoiceList>
            <Choice asChild chosen={asked.category === null}>
              <Link to={LIBRARY} params={params} search={of(null)} activeOptions={EXACTLY}>
                <span className="min-w-0 flex-1 truncate">All categories</span>
                {all !== null && <Mono className="font-normal text-text-muted">{countWords(all)}</Mono>}
              </Link>
            </Choice>
            {categoryTree(categories).map(({ category, depth, items }) => (
              <Choice key={category.id} asChild chosen={asked.category === category.id}>
                <Link to={LIBRARY} params={params} search={of(category.id)} activeOptions={EXACTLY}>
                  <span className={`min-w-0 flex-1 truncate ${DEPTHS[Math.min(depth, DEPTHS.length - 1)] ?? ""}`}>
                    {category.name}
                  </span>
                  <Mono className="font-normal text-text-muted">{countWords(items)}</Mono>
                </Link>
              </Choice>
            ))}
          </ChoiceList>
        </nav>
      </div>
    </Panel>
  );
}

/**
 * How an item's audio stands. In a list (`quiet`) a file with nothing wrong says so in plain
 * words: most files are fine, and a colour on every row would hide the few that are not.
 */
function Quality({ item, quiet = false }: { item: Pick<LibraryItem, "audio">; quiet?: boolean }) {
  const quality = qualityOf(item);
  const [only] = quality;
  if (quiet && quality.length === 1 && only?.tone === "ok") {
    return <span className="text-text-muted">{only.word}</span>;
  }
  return (
    <span className="flex flex-wrap gap-1 py-1">
      {quality.map((one) => (
        <Badge key={one.word} tone={one.tone}>
          {one.word}
        </Badge>
      ))}
    </span>
  );
}

/** What the list is called: by the category that is open, else by the kind. */
function listTitle(asked: Asked, categories: readonly Category[]): string {
  const category = categories.find((one) => one.id === asked.category);
  if (category !== undefined) return category.name;
  return asked.kind === null ? "Items" : kindsWords(asked.kind);
}

function ItemList({
  asked,
  found,
  error,
  categories,
  waiting,
}: {
  asked: Asked;
  found: LibraryItems | undefined;
  error: unknown;
  categories: readonly Category[];
  waiting: boolean;
}) {
  const params = stationRoute.useParams();
  const title = listTitle(asked, categories);
  if (found === undefined) {
    return (
      <Panel title={title} className="min-w-0">
        {error === null ? (
          <p className="m-0 text-text-muted">Reading the library…</p>
        ) : (
          <Alert tone="error" title={errorWords(error)} />
        )}
      </Panel>
    );
  }
  const around = pagesAround(found.total, asked.page);
  const shown = pageWords(found.total, asked.page, found.items.length);
  return (
    <Panel
      title={title}
      actions={
        <span className="text-label text-text-muted">
          {countWords(found.total)} {found.total === 1 ? "item" : "items"}
        </span>
      }
      padded={false}
      className="min-w-0"
      aria-busy={waiting}
    >
      {error !== null && (
        <div className="border-b border-line p-4">
          <Alert tone="warning" title="The library could not be read just now">
            What shows here may have changed since. {errorWords(error)}
          </Alert>
        </div>
      )}
      {found.items.length === 0 ? (
        <EmptyState
          title={asked.page > 1 && found.total > 0 ? "There is no such page" : "No item is like that"}
          action={
            <Button asChild>
              <Link to={LIBRARY} params={params} search={asked.page > 1 ? addressOf({ ...asked, page: 1 }) : {}}>
                {asked.page > 1 && found.total > 0 ? "To the first page" : "Show everything"}
              </Link>
            </Button>
          }
        >
          {asked.page > 1 && found.total > 0
            ? `What is asked for has ${counted(found.total, "item", "items")}.`
            : "Nothing in the library matches what is asked for."}
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table aria-label={title}>
              <thead>
                <tr>
                  <HeadCell>Title</HeadCell>
                  <HeadCell className="max-md:hidden">Category</HeadCell>
                  <HeadCell align="right" className="max-md:hidden">
                    Year
                  </HeadCell>
                  <HeadCell align="right" className="max-sm:hidden">
                    Length
                  </HeadCell>
                  <HeadCell>Audio</HeadCell>
                </tr>
              </thead>
              <tbody>
                {found.items.map((item) => (
                  <ItemLine key={item.id} item={item} categories={categories} />
                ))}
              </tbody>
            </Table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
            <Mono className="text-text-muted">{shown}</Mono>
            {(around.before !== null || around.after !== null) && (
              <nav aria-label="Pages" className="flex gap-2">
                <PageButton asked={asked} page={around.before}>
                  Previous
                </PageButton>
                <PageButton asked={asked} page={around.after}>
                  Next
                </PageButton>
              </nav>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

/** The way to another page of the list; a button that does nothing where there is none. */
function PageButton({ asked, page, children }: { asked: Asked; page: number | null; children: ReactNode }) {
  const params = stationRoute.useParams();
  if (page === null) {
    return (
      <Button size="sm" disabled>
        {children}
      </Button>
    );
  }
  return (
    <Button asChild size="sm">
      <Link to={LIBRARY} params={params} search={addressOf({ ...asked, page })}>
        {children}
      </Link>
    </Button>
  );
}

function ItemLine({ item, categories }: { item: LibraryItem; categories: readonly Category[] }) {
  const params = stationRoute.useParams();
  const mark = kindMark(item.kind);
  const artists = artistsWords(item);
  return (
    <Row state={item.archived ? "past" : undefined}>
      <Cell>
        <span className="flex items-center gap-2">
          {mark !== null && <ContentMark type={mark} />}
          <span className="flex min-w-0 flex-col py-1">
            <Link to={ITEM} params={{ ...params, itemId: item.id }} className="wrap-anywhere">
              {item.title}
            </Link>
            {artists !== null && <span className="text-label font-normal text-text-muted">{artists}</span>}
          </span>
        </span>
      </Cell>
      <Cell className="text-text-secondary max-md:hidden">{categoryNames(item, categories).join(", ")}</Cell>
      <Cell align="right" className="max-md:hidden">
        {item.year !== null && <Mono>{item.year}</Mono>}
      </Cell>
      <Cell align="right" className="max-sm:hidden">
        {item.lengthMs !== null && <Mono>{lengthWords(item.lengthMs)}</Mono>}
      </Cell>
      <Cell>
        <Quality item={item} quiet />
      </Cell>
    </Row>
  );
}

function OneItem() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = libraryItemRoute.useParams();
  const now = useNow(60_000);
  const on = { enabled: station !== null };
  const found = useQuery({ ...itemQuery(api, home.org.id, params.itemId), ...on });
  const categories = useQuery({ ...categoriesQuery(api, home.org.id), ...on });
  if (station === null) return <NotFound />;

  const all = (
    <Link to={LIBRARY} params={{ org: params.org, station: params.station }}>
      Library
    </Link>
  );
  const item = found.data;
  if (item === undefined) {
    const gone = isApiError(found.error) && (found.error.status === 404 || found.error.status === 400);
    return (
      <StationScreen station={station} steps={[all, "Item"]}>
        {gone ? (
          <Panel title="Item" padded={false}>
            <EmptyState title="This item does not exist">It may belong to another organisation's library.</EmptyState>
          </Panel>
        ) : found.isError ? (
          <Alert tone="error" title={errorWords(found.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the item…</p>
        )}
      </StationScreen>
    );
  }

  const offAir = offAirWords(item);
  const artists = artistsWords(item);
  const zone = station.timezone;
  const inCategories = (categories.data ?? []).filter((category) => item.categoryIds.includes(category.id));
  return (
    <StationScreen station={station} steps={[all, item.title]}>
      <Panel
        title={item.title}
        aria-label={item.title}
        actions={
          <span className="flex items-center gap-2">
            {item.archived && <Badge>Put away</Badge>}
            <Badge>{kindWords(item.kind)}</Badge>
          </span>
        }
      >
        <div className="flex flex-col gap-4">
          {item.archived ? (
            <Alert tone="warning" quiet title="This item is put away">
              It plays nowhere, and shows in the library only when asked for.
            </Alert>
          ) : (
            offAir !== null && (
              <Alert tone="warning" quiet title="This item cannot go on air">
                {offAir} A box is not given it, and an hour that has it planned plays on without it.
              </Alert>
            )
          )}
          <Facts>
            {artists !== null && <Fact label={item.artists.length === 1 ? "Artist" : "Artists"}>{artists}</Fact>}
            <Fact label={inCategories.length === 1 ? "Category" : "Categories"}>
              {inCategories.length === 0 ? (
                <span className="text-text-muted">None</span>
              ) : (
                <span className="flex flex-wrap gap-x-3">
                  {inCategories.map((category) => (
                    <Link
                      key={category.id}
                      to={LIBRARY}
                      params={{ org: params.org, station: params.station }}
                      search={{ category: category.id }}
                    >
                      {category.name}
                    </Link>
                  ))}
                </span>
              )}
            </Fact>
            {item.year !== null && (
              <Fact label="Year">
                <Mono>{item.year}</Mono>
              </Fact>
            )}
            {item.album !== null && <Fact label="Album">{item.album}</Fact>}
            {item.code !== null && (
              <Fact label="Code">
                <Mono>{item.code}</Mono>
              </Fact>
            )}
            <Fact label="On air for">
              {item.lengthMs === null ? (
                <span className="text-text-muted">Not known</span>
              ) : (
                <Mono>{lengthWords(item.lengthMs)}</Mono>
              )}
            </Fact>
            <Fact label="In the library since">
              <Mono>{whenWords(new Date(item.createdAt), zone, now)}</Mono>
            </Fact>
          </Facts>
        </div>
      </Panel>
      <AudioFile item={item} />
      <CuePoints item={item} />
    </StationScreen>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2">{children}</dl>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-text-secondary">{label}</dt>
      <dd className="m-0 min-w-0 wrap-anywhere">{children}</dd>
    </>
  );
}

/** The file behind an item: what Tinbox measured of it, and what is wrong with it in words. */
function AudioFile({ item }: { item: LibraryItem }) {
  const audio = item.audio;
  if (audio === null) {
    return (
      <Panel title="Audio file" aria-label="Audio file" padded={false}>
        <EmptyState title="No audio is stored for this item">
          {item.sourcePath === null ? (
            "It has no file yet."
          ) : (
            <>
              The import expects its file at <Mono className="wrap-anywhere">{item.sourcePath}</Mono>
            </>
          )}
        </EmptyState>
      </Panel>
    );
  }
  return (
    <Panel title="Audio file" aria-label="Audio file" actions={<Quality item={item} />}>
      <div className="flex flex-col gap-4">
        {audio.faults.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="What is wrong with the file">
            {audio.faults.map((fault) => {
              const words = faultWords(fault);
              return (
                <li key={fault}>
                  <Alert tone={words.tone === "error" ? "error" : "warning"} quiet title={words.word}>
                    {words.means}
                  </Alert>
                </li>
              );
            })}
          </ul>
        )}
        {audio.analysed ? (
          <Facts>
            <Fact label="Length">
              {audio.durationMs === null ? (
                <span className="text-text-muted">Not known</span>
              ) : (
                <Mono>{lengthWords(audio.durationMs)}</Mono>
              )}
            </Fact>
            <Fact label="Loudness">
              {audio.loudnessLufs === null ? (
                <span className="text-text-muted">Not measured</span>
              ) : (
                <Mono>{loudnessWords(audio.loudnessLufs)}</Mono>
              )}
            </Fact>
            {audio.format !== null && (
              <Fact label="Coded as">
                <Mono>{codingWords(audio.format)}</Mono>
              </Fact>
            )}
            <Fact label="Size">
              <Mono>{fileSizeWords(audio.bytes)}</Mono>
            </Fact>
          </Facts>
        ) : (
          <p className="m-0 text-text-secondary">
            The file is stored (<Mono>{fileSizeWords(audio.bytes)}</Mono>) and Tinbox has not measured it yet: its
            length, its loudness and what may be wrong with it show here once it has.
          </p>
        )}
      </div>
    </Panel>
  );
}

/** Where the item starts and ends on air, as places in its file. */
function CuePoints({ item }: { item: LibraryItem }) {
  if (item.cues === null) {
    return (
      <Panel title="Cue points" padded={false}>
        <EmptyState title="No cue points">
          {item.audio === null ? "They come with the audio." : "The file plays from its first second to its last."}
        </EmptyState>
      </Panel>
    );
  }
  const source = cueSourceWords(item.cues);
  return (
    <Panel title="Cue points" padded={false}>
      <div className="overflow-x-auto">
        <Table aria-label="Cue points">
          <thead>
            <tr>
              <HeadCell>At</HeadCell>
              <HeadCell>Point</HeadCell>
              <HeadCell className="max-sm:hidden">What happens there</HeadCell>
            </tr>
          </thead>
          <tbody>
            {cueRows(item.cues).map((row) => (
              <Row key={row.label}>
                <Cell>
                  <Mono>{cueWords(row.atMs)}</Mono>
                </Cell>
                <Cell>{row.label}</Cell>
                <Cell className="text-text-secondary max-sm:hidden">{row.means}</Cell>
              </Row>
            ))}
          </tbody>
        </Table>
      </div>
      {source !== null && (
        <p className="m-0 border-t border-line px-4 py-3 text-label font-normal text-text-muted">
          Places in the file, from its start. {source}
        </p>
      )}
    </Panel>
  );
}
