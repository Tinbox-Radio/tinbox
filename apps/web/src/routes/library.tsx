import { useMutation, useQuery } from "@tanstack/react-query";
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
import { useCallback, useState, type ReactNode } from "react";
import { z } from "zod";
import { isApiError } from "../api/client.ts";
import { changeItem, type AudioCheck, type Category, type LibraryItem, type LibraryItems } from "../api/library.ts";
import { useApi } from "../app/context.tsx";
import {
  attributesQuery,
  audioCheckQuery,
  categoriesQuery,
  dayPartsQuery,
  itemQuery,
  itemsQuery,
} from "../app/queries.ts";
import { whenWords } from "../lib/clock.ts";
import { awayWords, saidOf } from "../lib/item-form-words.ts";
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
  cuesPastFileWords,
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
import { sendWords } from "../lib/item-audio-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { useNow } from "../lib/use-now.ts";
import { useTyped } from "../lib/use-typed.ts";
import { counted, errorWords } from "../lib/words.ts";
import { AddItem, ChangeCues, ChangeItem, EDIT_LIBRARY, SendAudio, useLibraryChanged } from "./library-item-form.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * The library: everything the organisation's stations can play, with the file behind each item
 * and what is wrong with it.
 *
 *   .../library            the items, fifty at a time: searched, by kind, by category, by what is wrong
 *   .../library/new        a new item, for who may change the library
 *   .../library/$itemId    one item: what it is, its file and its cue points
 *
 * The library belongs to the organisation, so every station's screen shows the same one. Anyone
 * who sees a station reads it; who holds `library.edit` changes an item, puts it away, sets its
 * cue points and adds one (the forms are in `library-item-form.tsx`). Its audio is not sent in
 * from here yet.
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

/** A name of its own goes before an item's id: no item is called "new". */
export const libraryNewRoute = createRoute({
  getParentRoute: () => libraryRoute,
  path: "new",
  component: NewItemScreen,
});

const LIBRARY = "/o/$org/s/$station/library";
const ITEM = "/o/$org/s/$station/library/$itemId";
const NEW_ITEM = "/o/$org/s/$station/library/new";
/** The Log's Search page, which lists every time one item aired at the station. */
const LOG_SEARCH = "/o/$org/s/$station/log/search";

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
  const edits = home.permissions.includes(EDIT_LIBRARY);
  return (
    <StationScreen station={station} steps={["Library"]}>
      {check.data !== undefined && check.data.items > 0 && <AudioStats check={check.data} />}
      {empty ? (
        <Panel>
          <EmptyState
            title="The library is empty"
            action={
              edits ? (
                <Button asChild variant="primary">
                  <Link to={NEW_ITEM} params={{ org: home.org.slug, station: station.slug }}>
                    New item
                  </Link>
                </Button>
              ) : undefined
            }
          >
            Songs, jingles and spots show here once they are brought in from the system the station ran on
            {edits ? ", or added one by one." : "."}
          </EmptyState>
        </Panel>
      ) : (
        <>
          <Filters asked={asked} edits={edits} />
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

/** What narrows the list: words, a kind, and what is wrong or put away; and the way to a new item for who may add one. */
function Filters({ asked, edits }: { asked: Asked; edits: boolean }) {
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
      {edits && (
        <Button asChild className="sm:ml-auto">
          <Link to={NEW_ITEM} params={params}>
            New item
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

/** What is open on an item's page: one thing at a time. */
type Open = "change" | "away" | "cues" | "audio";

function OneItem() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = libraryItemRoute.useParams();
  const now = useNow(60_000);
  const on = { enabled: station !== null };
  const found = useQuery({ ...itemQuery(api, home.org.id, params.itemId), ...on });
  const categories = useQuery({ ...categoriesQuery(api, home.org.id), ...on });
  const dayParts = useQuery({ ...dayPartsQuery(api, home.org.id), ...on });
  const attributes = useQuery({ ...attributesQuery(api, home.org.id), ...on });
  const changed = useLibraryChanged();
  const [open, setOpen] = useState<Open | null>(null);
  // What was said of the file that was sent in last, until something else is begun.
  const [sent, setSent] = useState<string | null>(null);
  const away = useMutation({
    mutationFn: (archived: boolean) => changeItem(api, home.org.id, params.itemId, { archived }),
    onSuccess: async () => {
      await changed();
      setOpen(null);
    },
  });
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
  const dayPart = (dayParts.data ?? []).find((part) => part.id === item.dayPartId);
  const said = saidOf(item, attributes.data ?? []);
  const edits = home.permissions.includes(EDIT_LIBRARY);
  const start = (what: Open | null) => {
    away.reset();
    setSent(null);
    setOpen(what);
  };
  return (
    <StationScreen station={station} steps={[all, item.title]}>
      <Panel
        title={item.title}
        aria-label={item.title}
        actions={
          <span className="flex flex-wrap items-center justify-end gap-2">
            {item.archived && <Badge>Put away</Badge>}
            <Badge>{kindWords(item.kind)}</Badge>
            {open === null && (
              <Button asChild size="sm">
                <Link to={LOG_SEARCH} params={{ org: params.org, station: params.station }} search={{ item: item.id }}>
                  When it aired
                </Link>
              </Button>
            )}
            {edits && open === null && (
              <>
                <Button size="sm" onClick={() => start("change")}>
                  Change
                </Button>
                <Button size="sm" onClick={() => start("away")}>
                  {item.archived ? "Bring back" : "Put away"}
                </Button>
              </>
            )}
          </span>
        }
      >
        {open === "change" ? (
          <ChangeItem item={item} onDone={() => start(null)} />
        ) : (
          <div className="flex flex-col gap-4">
            {open === "away" && (
              <Ask
                asked={awayWords(item)}
                busy={away.isPending}
                onYes={() => away.mutate(!item.archived)}
                onNo={() => start(null)}
              />
            )}
            {away.isError && <Alert tone="error" title={errorWords(away.error)} />}
            {item.archived ? (
              <Alert tone="warning" quiet title="This item is put away">
                It plays nowhere, also where an hour or a break still has it, and shows in the library only when asked
                for.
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
              {dayPart !== undefined && <Fact label="Plays in">{dayPart.name}</Fact>}
              {said.map(({ attribute, value }) => (
                <Fact key={attribute} label={attribute}>
                  {value}
                </Fact>
              ))}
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
        )}
      </Panel>
      <AudioFile
        item={item}
        onSend={edits && open === null ? () => start("audio") : null}
        form={
          open === "audio" ? (
            <SendAudio
              item={item}
              onDone={(told) => {
                start(null);
                setSent(told);
              }}
            />
          ) : null
        }
        sent={sent}
      />
      <CuePoints
        item={item}
        // One thing is open at a time, so the button shows only while nothing is.
        onChange={edits && open === null ? () => start("cues") : null}
        form={open === "cues" ? <ChangeCues item={item} onDone={() => start(null)} /> : null}
      />
    </StationScreen>
  );
}

/** A new item, for who may change the library; anybody else is told whose that is. */
function NewItemScreen() {
  const home = useOrgHome();
  const station = useStation();
  const navigate = useNavigate();
  const params = libraryNewRoute.useParams();
  if (station === null) return <NotFound />;
  const all = (
    <Link to={LIBRARY} params={params}>
      Library
    </Link>
  );
  return (
    <StationScreen station={station} steps={[all, "New item"]}>
      {home.permissions.includes(EDIT_LIBRARY) ? (
        <Panel title="New item" aria-label="New item">
          <div className="flex flex-col gap-4">
            <p className="m-0 text-text-secondary">
              An item is something the stations can play: a song, a jingle, a spot. It is added without audio, and
              cannot go on air until a file is stored for it: send one in on its page, which opens next.
            </p>
            <AddItem onMade={(made) => void navigate({ to: ITEM, params: { ...params, itemId: made.id } })} />
          </div>
        </Panel>
      ) : (
        <Panel title="New item" padded={false}>
          <EmptyState
            title="Adding to the library is not yours"
            action={
              <Button asChild>
                <Link to={LIBRARY} params={params}>
                  Open the library
                </Link>
              </Button>
            }
          >
            An admin or a programmer of one of the organisation's stations adds items.
          </EmptyState>
        </Panel>
      )}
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

/**
 * The file behind an item: what Tinbox measured of it, and what is wrong with it in words. Who
 * may change the library gets `onSend`; while a file is being sent in the `form` stands in the
 * panel, and `sent` is what was said of the last one.
 */
function AudioFile({
  item,
  onSend,
  form,
  sent,
}: {
  item: LibraryItem;
  onSend: (() => void) | null;
  form: ReactNode;
  sent: string | null;
}) {
  const audio = item.audio;
  const send =
    onSend === null ? undefined : (
      <Button size="sm" onClick={onSend}>
        {sendWords(item)}
      </Button>
    );
  if (form !== null) {
    return (
      <Panel title="Audio file" aria-label="Audio file" padded={false}>
        {form}
      </Panel>
    );
  }
  if (audio === null) {
    return (
      <Panel title="Audio file" aria-label="Audio file" actions={send} padded={false}>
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
    <Panel
      title="Audio file"
      aria-label="Audio file"
      actions={
        <span className="flex flex-wrap items-center justify-end gap-2">
          <Quality item={item} />
          {send}
        </span>
      }
    >
      <div className="flex flex-col gap-4">
        {sent !== null && <output className="text-text-secondary">{sent}</output>}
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

/**
 * Where the item starts and ends on air, as places in its file. Who may change them gets
 * `onChange`; while they are being changed the `form` stands in the panel.
 */
function CuePoints({ item, onChange, form }: { item: LibraryItem; onChange: (() => void) | null; form: ReactNode }) {
  const change =
    onChange === null ? undefined : (
      <Button size="sm" aria-label="Change the cue points" onClick={onChange}>
        Change
      </Button>
    );
  if (form !== null) {
    return (
      <Panel title="Cue points" aria-label="Cue points" padded={false}>
        {form}
      </Panel>
    );
  }
  if (item.cues === null) {
    return (
      <Panel title="Cue points" aria-label="Cue points" actions={change} padded={false}>
        <EmptyState title="No cue points">
          {item.audio === null ? "They come with the audio." : "The file plays from its first second to its last."}
        </EmptyState>
      </Panel>
    );
  }
  const source = cueSourceWords(item.cues);
  const past = cuesPastFileWords(item);
  return (
    <Panel title="Cue points" aria-label="Cue points" actions={change} padded={false}>
      {past !== null && (
        <div className="border-b border-line p-4">
          <Alert tone="warning" quiet title="These do not fit the file">
            {past}
          </Alert>
        </div>
      )}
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
