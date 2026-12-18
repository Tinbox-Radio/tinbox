import { useLang } from "../app/language.tsx";
import { say, type Lang } from "../lib/language.ts";
import { useQuery } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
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
  TextField,
} from "@tinbox/ui";
import { useCallback, useMemo, type ReactNode } from "react";
import { z } from "zod";
import type { FoundPlays } from "../api/log.ts";
import { useApi } from "../app/context.tsx";
import { logSearchQuery } from "../app/queries.ts";
import { pageWords, pagesAround } from "../lib/library-words.ts";
import {
  SEARCH_PERIODS,
  foundRows,
  foundWords,
  isSearched,
  itemSaid,
  logSearchAsked,
  nothingFoundWords,
  periodChoiceWords,
  searchAddressOf,
  searchAskedOf,
  type FoundRow,
  type SearchAsked,
} from "../lib/log-search-words.ts";
import { hourInAddress, todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { useTyped } from "../lib/use-typed.ts";
import { errorWords } from "../lib/words.ts";
import { dayInAddress } from "./day-bar.tsx";
import { LOG, LogPages, PlayCells, SEARCH, WIDE, logRoute } from "./log.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * Looking something up in the station's log: every time a title, an artist or a bulletin went
 * on air, the newest first, over all the days the log has. The third page of the Log.
 *
 * The API finds and counts; this page asks it what the address says and lists the answer, each
 * play leading to its hour of the log. Its words are in `src/lib/log-search-words.ts`.
 */

/** The address says what is looked for: `?q=paper+boats&item=itm_…&days=30&page=2`. Anything else in it is not asked for. */
const Search = z.object({
  // A search for "1999" arrives as a number.
  q: z.union([z.string(), z.number()]).optional().catch(undefined),
  item: z.string().optional().catch(undefined),
  days: z.union([z.string(), z.number()]).optional().catch(undefined),
  page: z.union([z.string(), z.number()]).optional().catch(undefined),
});

export const logSearchRoute = createRoute({
  getParentRoute: () => logRoute,
  path: "search",
  validateSearch: (search) => Search.parse(search),
  component: SearchScreen,
});

const ITEM = "/o/$org/s/$station/library/$itemId";

/** Which day is today is looked at this often: a period ends on it. */
const LOOK_EVERY_MS = 60_000;

function SearchScreen() {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = stationRoute.useParams();
  const asked = searchAskedOf(logSearchRoute.useSearch());
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const searched = isSearched(asked);
  const found = useQuery({
    ...logSearchQuery(api, home.org.id, station?.id ?? "", logSearchAsked(asked, today)),
    // Without words and without an item there is nothing to ask.
    enabled: station !== null && searched,
  });
  if (station === null) return <NotFound />;

  return (
    <StationScreen
      station={station}
      steps={[
        <Link key="log" to={LOG} params={params}>
          {say(lang, { en: "Log", nl: "Logboek" })}
        </Link>,
        say(lang, { en: "Search", nl: "Zoeken" }),
      ]}
    >
      <LogPages />
      <Asking asked={asked} />
      {searched ? (
        <Found
          asked={asked}
          found={found.data}
          error={found.error}
          // The answer on the screen is still the one to the question before.
          waiting={found.isPlaceholderData}
          today={today}
        />
      ) : (
        <Panel>
          <EmptyState
            title={say(lang, {
              en: say(lang, { en: "Look something up in the log", nl: "Zoek iets op in het logboek" }),
              nl: "Zoek iets op in het logboek",
            })}
          >
            {say(lang, {
              en: "Type a title, an artist, a code or the name of a bulletin to see every time it aired at this station, the newest first.",
              nl: "Typ een titel, een artiest, een code of de naam van een bulletin om elke keer te zien dat het op deze zender uitgezonden werd, het laatste eerst.",
            })}
          </EmptyState>
        </Panel>
      )}
    </StationScreen>
  );
}

const ALL = "all";
const periodOptions = (lang: Lang) =>
  [null, ...SEARCH_PERIODS].map((days) => ({
    value: days === null ? ALL : String(days),
    label: <span className="whitespace-nowrap">{periodChoiceWords(days, lang)}</span>,
  }));

/** What is looked for: the words, and the days it is kept to. */
function Asking({ asked }: { asked: SearchAsked }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const ask = useCallback(
    (change: Partial<SearchAsked>) =>
      void navigate({
        to: SEARCH,
        params,
        // What else is asked for stays, as the address has it by then.
        search: (now) => searchAddressOf({ ...searchAskedOf(now), page: 1, ...change }),
        replace: true,
      }),
    [navigate, params],
  );
  const search = useCallback((q: string) => ask({ q }), [ask]);
  const [typed, setTyped] = useTyped(asked.q, search);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <TextField
        className="w-full sm:w-80"
        type="search"
        aria-label={say(lang, {
          en: say(lang, { en: "Search the log", nl: "Zoek in het logboek" }),
          nl: "Zoek in het logboek",
        })}
        placeholder={say(lang, {
          en: say(lang, { en: "Search title, artist, code or bulletin", nl: "Zoek titel, artiest, code of bulletin" }),
          nl: "Zoek titel, artiest, code of bulletin",
        })}
        maxLength={100}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          aria-label={say(lang, { en: say(lang, { en: "In which days", nl: "In welke dagen" }), nl: "In welke dagen" })}
          value={asked.days === null ? ALL : String(asked.days)}
          onValueChange={(days) => ask({ days: searchAskedOf({ days }).days })}
          options={periodOptions(lang)}
        />
      </div>
    </div>
  );
}

/** What the API found: how often it aired, and the plays of this page. */
function Found({
  asked,
  found,
  error,
  waiting,
  today,
}: {
  asked: SearchAsked;
  found: FoundPlays | undefined;
  error: Error | null;
  waiting: boolean;
  today: string;
}) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const rows = useMemo(() => (found === undefined ? [] : foundRows(found, lang)), [found, lang]);
  if (found === undefined) {
    return (
      <Panel
        title={say(lang, { en: say(lang, { en: "Plays", nl: "Uitzendingen" }), nl: "Uitzendingen" })}
        className="min-w-0"
      >
        {error === null ? (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the log…", nl: "Het logboek wordt gelezen…" })}
          </p>
        ) : (
          <Alert tone="error" title={errorWords(error, lang)} />
        )}
      </Panel>
    );
  }
  const words = foundWords(found, asked, lang);
  const nothing = rows.length === 0 ? nothingFoundWords(found, asked, lang) : null;
  const around = pagesAround(found.total, asked.page);
  return (
    <>
      {asked.item !== null && found.item !== null && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span>
            {say(lang, { en: "Only the plays of", nl: "Alleen de uitzendingen van" })}{" "}
            <Link to={ITEM} params={{ ...params, itemId: found.item.id }}>
              {itemSaid(found.item, lang)}
            </Link>
          </span>
          {found.item.archived && <Badge>{say(lang, { en: "Archived", nl: "Gearchiveerd" })}</Badge>}
          <Button asChild size="sm" variant="ghost">
            <Link to={SEARCH} params={params} search={searchAddressOf({ ...asked, item: null, page: 1 })}>
              {say(lang, { en: "Search everything", nl: "Zoek in alles" })}
            </Link>
          </Button>
        </p>
      )}
      <Panel
        title={words.title}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, {
          en: say(lang, { en: "What was found", nl: "Wat gevonden werd" }),
          nl: "Wat gevonden werd",
        })}
        aria-busy={waiting}
      >
        {error !== null && (
          <div className="border-b border-line p-4">
            <Alert
              tone="warning"
              title={say(lang, {
                en: say(lang, {
                  en: "The log could not be read just now",
                  nl: "Het logboek kon net niet gelezen worden",
                }),
                nl: "Het logboek kon net niet gelezen worden",
              })}
            >
              {say(lang, { en: "What shows here may be behind.", nl: "Wat hier staat, loopt misschien achter." })}{" "}
              {errorWords(error, lang)}
            </Alert>
          </div>
        )}
        {nothing !== null ? (
          <EmptyState
            title={nothing.title}
            action={
              nothing.go !== null ? (
                <Button asChild>
                  <Link to={SEARCH} params={params} search={searchAddressOf(nothing.go.asked)}>
                    {nothing.go.label}
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {nothing.text}
          </EmptyState>
        ) : (
          <>
            {words.text !== null && <p className="m-0 border-b border-line p-4 text-text-secondary">{words.text}</p>}
            <div className="@container relative overflow-x-auto">
              <Table
                aria-label={say(lang, {
                  en: say(lang, { en: "What aired, the newest first", nl: "Wat uitgezonden werd, het laatste eerst" }),
                  nl: "Wat uitgezonden werd, het laatste eerst",
                })}
              >
                <thead>
                  <tr>
                    <HeadCell>{say(lang, { en: "When", nl: "Wanneer" })}</HeadCell>
                    <HeadCell>{say(lang, { en: "Title", nl: "Titel" })}</HeadCell>
                    <HeadCell className={WIDE}>{say(lang, { en: "Artist", nl: "Artiest" })}</HeadCell>
                    <HeadCell align="right">{say(lang, { en: "Length", nl: "Duur" })}</HeadCell>
                    <HeadCell>
                      <span className="sr-only">{say(lang, { en: "How it went", nl: "Hoe het ging" })}</span>
                    </HeadCell>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <FoundLine key={row.play.id} row={row} today={today} />
                  ))}
                </tbody>
              </Table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
              <Mono className="text-text-muted">{pageWords(found.total, asked.page, rows.length)}</Mono>
              {(around.before !== null || around.after !== null) && (
                <nav
                  aria-label={say(lang, { en: say(lang, { en: "Pages", nl: "Pagina's" }), nl: "Pagina's" })}
                  className="flex gap-2"
                >
                  <PageButton asked={asked} page={around.before}>
                    {say(lang, { en: "Previous", nl: "Vorige" })}
                  </PageButton>
                  <PageButton asked={asked} page={around.after}>
                    {say(lang, { en: "Next", nl: "Volgende" })}
                  </PageButton>
                </nav>
              )}
            </div>
          </>
        )}
      </Panel>
    </>
  );
}

/** One play that was found: when it aired, which leads to that hour of the log, and what it was. */
function FoundLine({ row, today }: { row: FoundRow; today: string }) {
  const params = stationRoute.useParams();
  return (
    <Row>
      <Cell className="whitespace-nowrap">
        <Link
          to={LOG}
          params={params}
          search={{ day: dayInAddress(row.log.day, today), hour: hourInAddress(row.log.hour) }}
          className="flex flex-wrap gap-x-2"
        >
          <span>{row.day}</span>
          <Mono>{row.time}</Mono>
        </Link>
      </Cell>
      <PlayCells play={row.play} />
    </Row>
  );
}

/** The way to another page of what was found; a button that does nothing where there is none. */
function PageButton({ asked, page, children }: { asked: SearchAsked; page: number | null; children: ReactNode }) {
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
      <Link to={SEARCH} params={params} search={searchAddressOf({ ...asked, page })}>
        {children}
      </Link>
    </Button>
  );
}
