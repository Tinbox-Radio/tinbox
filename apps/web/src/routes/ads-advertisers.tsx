import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  ContentMark,
  EmptyState,
  HeadCell,
  Mono,
  Panel,
  Row,
  SegmentedControl,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useState } from "react";
import { z } from "zod";
import { changeAdvertiser, type AdsBook, type Breaks } from "../api/ads.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { adsBookQuery, breaksWeekQuery, programmeQuery } from "../app/queries.ts";
import { awayAdvertiserWords } from "../lib/advertiser-form-words.ts";
import {
  CLIENT_SHOWS,
  CLIENT_SHOW_WORDS,
  clientLine,
  clientRows,
  clientShowAsked,
  clientShowCounts,
  clientSpotRows,
  clientState,
  clientStats,
  clientsOf,
  contactWords,
  type Client,
  type ClientRow,
  type ClientShow,
} from "../lib/advertiser-words.ts";
import {
  ENDING_SOON_DAYS,
  campaignRows,
  dateWords,
  mondayOf,
  namesOf,
  playCounts,
  type BookNames,
  type BreakTypeNames,
} from "../lib/campaign-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { AdvertiserEditor, EDIT_CLIENTS, useAdsChanged } from "./ads-advertiser-form.tsx";
import { AdsStep, CampaignLine, Fact, Facts, NotYours, State } from "./ads-campaigns.tsx";
import {
  ADVERTISER,
  ADVERTISERS,
  AdsPages,
  CAMPAIGN,
  LOOK_EVERY_MS,
  NEW_ADVERTISER,
  PROOF,
  SEE_CLIENTS,
  adsRoute,
} from "./ads.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * Who the station sells to.
 *
 *   .../ads/advertisers?show=           the organisation's clients: what each has booked, until
 *                                       when, and who has nothing booked
 *   .../ads/advertisers/new             a new client, for who may edit the ads
 *   .../ads/advertisers/$advertiserId   one client: how to reach them, their campaigns and
 *                                       their spots
 *
 * All are for who may see the clients (`ads.view`). A client is the organisation's, so every
 * station's screen lists the same ones, and how a client stands is told from all its campaigns;
 * the plays of the week are this station's. No question of its own is asked of the API: the
 * book and a week of breaks are put together here (`src/lib/advertiser-words.ts`).
 *
 * Who may edit the ads (`ads.edit`) adds a client, changes one on its page, puts one away and
 * brings one back; nobody else is shown a button. The form is `AdvertiserEditor`
 * (`ads-advertiser-form.tsx`).
 */

/** The address says which clients show: `?show=idle`. Without it, those with something booked. */
const ListSearch = z.object({ show: z.string().optional().catch(undefined) });

export const adsAdvertisersRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "advertisers",
  validateSearch: (search) => ListSearch.parse(search),
  component: AdvertisersScreen,
});

/** A name of its own goes before a client's id: no client is called "new". */
export const adsAdvertiserNewRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "advertisers/new",
  component: NewAdvertiserScreen,
});

export const adsAdvertiserRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "advertisers/$advertiserId",
  component: AdvertiserScreen,
});

function AdvertisersScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const search = adsAdvertisersRoute.useSearch();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const sees = home.permissions.includes(SEE_CLIENTS);
  const on = { enabled: station !== null && sees };
  const stationId = station?.id ?? "";
  const book = useQuery({ ...adsBookQuery(api, home.org.id), ...on });
  const week = useQuery({ ...breaksWeekQuery(api, home.org.id, stationId, mondayOf(today)), ...on });
  if (station === null) return <NotFound />;

  const failed = book.error ?? week.error;
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, "Advertisers"]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Advertisers" />
      ) : book.data === undefined || week.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">Reading the advertisers…</p>
        ) : (
          <Alert tone="error" title={errorWords(failed)} />
        )
      ) : (
        <>
          {failed !== null && (
            <Alert tone="warning" title="The advertisers could not be read just now">
              What shows here may have changed since. {errorWords(failed)}
            </Alert>
          )}
          <Advertisers book={book.data} week={week.data} show={clientShowAsked(search.show)} today={today} />
        </>
      )}
    </StationScreen>
  );
}

/** What a choice of the list says when it holds nobody. */
const NONE: Readonly<Record<ClientShow, string>> = {
  booked: "No advertiser has anything booked",
  ending: `No advertiser's booking ends within ${ENDING_SOON_DAYS} days`,
  idle: "Every advertiser has something booked",
  all: "No advertiser yet",
};

/** The organisation's clients: their figures, which of them show, and the list. */
function Advertisers({ book, week, show, today }: { book: AdsBook; week: Breaks; show: ClientShow; today: string }) {
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const add = home.permissions.includes(EDIT_CLIENTS) ? (
    <Button asChild size="sm">
      <Link to={NEW_ADVERTISER} params={params}>
        New advertiser
      </Link>
    </Button>
  ) : undefined;
  if (book.advertisers.length === 0) {
    return (
      <Panel>
        <EmptyState title="No advertiser yet" action={add}>
          An advertiser is a client whose spots the station plays. Advertisers come in with the import from the planner
          the station used{add === undefined ? "." : ", or are added one by one."}
        </EmptyState>
      </Panel>
    );
  }
  const clients = clientsOf(book, today);
  const stats = clientStats(clients, today);
  const counts = clientShowCounts(clients, today);
  const rows = clientRows(clients, show, { today, names: namesOf(book), plays: playCounts(week) });
  return (
    <>
      <Panel padded={false} aria-label="The advertisers in figures">
        <Stats>
          <Stat
            label="Advertisers"
            value={stats.clients}
            note={stats.sectors === 0 ? "in no sector" : `in ${counted(stats.sectors, "sector", "sectors")}`}
          />
          <Stat label="Booked" value={stats.booked} note={`${stats.onAir} on air now`} />
          <Stat
            label="Ending soon"
            value={stats.endingSoon}
            note={
              stats.firstEnds === null
                ? `none within ${ENDING_SOON_DAYS} days`
                : `the first on ${dateWords(stats.firstEnds, today)}`
            }
          />
          <Stat
            label="Nothing booked"
            value={stats.idle}
            note={
              stats.idle === 0
                ? "everybody has something booked"
                : stats.neverBooked === 0
                  ? "all were booked before"
                  : `${stats.neverBooked} never booked`
            }
          />
        </Stats>
      </Panel>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          aria-label="Which advertisers show"
          value={show}
          onValueChange={(asked) =>
            void navigate({
              to: ADVERTISERS,
              params,
              search: { show: asked === "booked" ? undefined : asked },
              replace: true,
            })
          }
          options={CLIENT_SHOWS.map((value) => ({
            value,
            label: (
              <span className="flex items-center gap-2 whitespace-nowrap">
                {CLIENT_SHOW_WORDS[value]}
                <Mono className="font-normal text-text-muted">{counts[value]}</Mono>
              </span>
            ),
          }))}
        />
      </div>
      <Panel
        title="Advertisers"
        actions={
          <span className="flex items-center gap-3">
            <Mono className="text-text-muted">{rows.length}</Mono>
            {add}
          </span>
        }
        padded={false}
        className="min-w-0"
        aria-label="Advertisers"
      >
        {rows.length === 0 ? (
          <EmptyState title={NONE[show]} />
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={`Advertisers: ${CLIENT_SHOW_WORDS[show].toLowerCase()}`}>
              <thead>
                <tr>
                  <HeadCell>Advertiser</HeadCell>
                  <HeadCell className="max-lg:hidden">Contact</HeadCell>
                  <HeadCell className="max-md:hidden">Campaign</HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    This week
                  </HeadCell>
                  <HeadCell className="whitespace-nowrap max-sm:hidden">On air until</HeadCell>
                  <HeadCell>State</HeadCell>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <ClientLine key={row.id} row={row} />
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}

/** A client in the list. Its name opens it; its campaign opens the campaign. */
function ClientLine({ row }: { row: ClientRow }) {
  const params = stationRoute.useParams();
  return (
    <Row>
      <Cell>
        <span className="flex min-w-0 flex-col gap-0.5 py-1">
          <Link to={ADVERTISER} params={{ ...params, advertiserId: row.id }} className="wrap-anywhere">
            {row.name}
          </Link>
          <span className="text-label font-normal wrap-anywhere text-text-muted">{row.sector ?? "No sector"}</span>
          {(row.archived || row.toLookAt > 0) && (
            <span className="flex flex-wrap gap-1 pt-0.5">
              {row.archived && <Badge>Put away</Badge>}
              {row.toLookAt > 0 && (
                <Badge tone="warning">{counted(row.toLookAt, "campaign", "campaigns")} to look at</Badge>
              )}
            </span>
          )}
        </span>
      </Cell>
      <Cell className="max-lg:hidden">
        {row.contact !== null && (
          <span className="flex min-w-0 flex-col gap-0.5 py-1">
            {row.contact.name !== null && <span className="wrap-anywhere">{row.contact.name}</span>}
            {row.contact.reach !== null && (
              <span className="text-label wrap-anywhere text-text-muted">{row.contact.reach}</span>
            )}
          </span>
        )}
      </Cell>
      <Cell className="max-md:hidden">
        {row.lead === null ? (
          <span className="text-text-muted">Never booked</span>
        ) : (
          <span className="flex min-w-0 flex-col gap-0.5 py-1">
            <span className="wrap-anywhere">
              {row.lead.over && <span className="text-text-muted">Last: </span>}
              <Link to={CAMPAIGN} params={{ ...params, campaignId: row.lead.id }}>
                {row.lead.name}
              </Link>
            </span>
            {row.more > 0 && <span className="text-label text-text-muted">and {row.more} more</span>}
          </span>
        )}
      </Cell>
      <Cell align="right">{row.plays !== null && <Mono>{row.plays}</Mono>}</Cell>
      <Cell className="whitespace-nowrap max-sm:hidden">
        {row.until !== null && (
          <span className={row.lead?.over === true ? "text-text-muted" : undefined}>{row.until}</span>
        )}
      </Cell>
      <Cell>
        <State state={row.state} />
      </Cell>
    </Row>
  );
}

/** A new client, for who may edit the ads; anybody else is told whose that is. */
function NewAdvertiserScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const navigate = useNavigate();
  const params = adsAdvertiserNewRoute.useParams();
  const sees = home.permissions.includes(SEE_CLIENTS);
  const edits = home.permissions.includes(EDIT_CLIENTS);
  // The sectors to choose from are the book's: the page a new client joins is told from it too.
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: station !== null && sees && edits });
  if (station === null) return <NotFound />;

  const all = (
    <Link key="advertisers" to={ADVERTISERS} params={params}>
      Advertisers
    </Link>
  );
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, all, "New advertiser"]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Advertisers" />
      ) : !edits ? (
        <Panel title="New advertiser" padded={false}>
          <EmptyState
            title="Adding an advertiser is not yours"
            action={
              <Button asChild>
                <Link to={ADVERTISERS} params={params}>
                  Open the advertisers
                </Link>
              </Button>
            }
          >
            An admin or who sells the ads of one of the organisation's stations adds advertisers.
          </EmptyState>
        </Panel>
      ) : book.data === undefined ? (
        book.error === null ? (
          <p className="m-0 text-text-muted">Reading the sectors…</p>
        ) : (
          <Alert tone="error" title={errorWords(book.error)} />
        )
      ) : (
        <Panel title="New advertiser" aria-label="New advertiser">
          <div className="flex flex-col gap-4">
            <p className="m-0 text-text-secondary">
              An advertiser is a client whose spots the stations play. Only a name is needed: the rest can be filled in
              later on their page, which opens next.
            </p>
            <AdvertiserEditor
              sectors={book.data.sectors}
              onDone={(made) =>
                void navigate(
                  made === undefined
                    ? { to: ADVERTISERS, params }
                    : { to: ADVERTISER, params: { ...params, advertiserId: made.id } },
                )
              }
            />
          </div>
        </Panel>
      )}
    </StationScreen>
  );
}

function AdvertiserScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const params = adsAdvertiserRoute.useParams();
  const now = useNow(LOOK_EVERY_MS);
  const today = todayAt(now, station?.timezone ?? "UTC");
  const sees = home.permissions.includes(SEE_CLIENTS);
  const on = { enabled: station !== null && sees };
  const stationId = station?.id ?? "";
  const book = useQuery({ ...adsBookQuery(api, home.org.id), ...on });
  const programme = useQuery({ ...programmeQuery(api, home.org.id, stationId), ...on });
  const week = useQuery({ ...breaksWeekQuery(api, home.org.id, stationId, mondayOf(today)), ...on });
  if (station === null) return <NotFound />;

  const at = { org: params.org, station: params.station };
  const all = (
    <Link key="advertisers" to={ADVERTISERS} params={at}>
      Advertisers
    </Link>
  );
  const client =
    book.data === undefined ? undefined : clientsOf(book.data, today).find((one) => one.one.id === params.advertiserId);
  const failed = book.error ?? programme.error ?? week.error;
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, all, client?.one.name ?? "Advertiser"]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Advertisers" />
      ) : book.data === undefined || programme.data === undefined || week.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">Reading the advertiser…</p>
        ) : (
          <Alert tone="error" title={errorWords(failed)} />
        )
      ) : client === undefined ? (
        <Panel title="Advertiser" padded={false}>
          <EmptyState title="This advertiser does not exist">It may belong to another organisation.</EmptyState>
        </Panel>
      ) : (
        <>
          {failed !== null && (
            <Alert tone="warning" title="The advertiser could not be read just now">
              What shows here may have changed since. {errorWords(failed)}
            </Alert>
          )}
          <OneAdvertiser
            station={station}
            client={client}
            book={book.data}
            names={namesOf(book.data)}
            breakTypes={programme.data.breakTypes}
            week={week.data}
            today={today}
          />
        </>
      )}
    </StationScreen>
  );
}

/** One client: who they are and how to reach them, what they have booked, and their spots. */
function OneAdvertiser({
  station,
  client,
  book,
  names,
  breakTypes,
  week,
  today,
}: {
  station: Station;
  client: Client;
  book: AdsBook;
  names: BookNames;
  breakTypes: BreakTypeNames;
  week: Breaks;
  today: string;
}) {
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const changed = useAdsChanged();
  const { one, standing } = client;
  // One thing is open at a time: the form that changes the client, or the question before they are put away.
  const [open, setOpen] = useState<"change" | "away" | null>(null);
  const away = useMutation({
    mutationFn: (archived: boolean) => changeAdvertiser(api, home.org.id, one.id, { archived }),
    onSuccess: async () => {
      await changed();
      setOpen(null);
    },
  });
  const start = (what: "change" | "away" | null) => {
    away.reset();
    setOpen(what);
  };
  const edits = home.permissions.includes(EDIT_CLIENTS);
  const sector = one.sectorId === null ? null : (names.sectors.get(one.sectorId) ?? null);
  const contact = contactWords(one);
  const spots = clientSpotRows(one.id, book, standing);
  const campaigns = campaignRows([...standing.live, ...standing.over], "all", {
    stationId: station.id,
    today,
    names,
    breakTypes,
    plays: playCounts(week),
    stations: home.stations,
  });
  return (
    <>
      <Panel
        title={one.name}
        actions={
          <span className="flex flex-wrap items-center justify-end gap-2">
            {one.archived && <Badge>Put away</Badge>}
            <State state={clientState(standing, today)} />
            {edits && open === null && (
              <>
                <Button size="sm" onClick={() => start("change")}>
                  Change
                </Button>
                <Button size="sm" onClick={() => start("away")}>
                  {one.archived ? "Bring back" : "Put away"}
                </Button>
              </>
            )}
          </span>
        }
        aria-label={one.name}
      >
        {open === "change" ? (
          <AdvertiserEditor client={one} standing={standing} sectors={book.sectors} onDone={() => start(null)} />
        ) : (
          <div className="flex flex-col gap-4">
            {open === "away" && (
              <Ask
                asked={awayAdvertiserWords(one, standing)}
                busy={away.isPending}
                onYes={() => away.mutate(!one.archived)}
                onNo={() => start(null)}
              />
            )}
            {away.isError && <Alert tone="error" title={errorWords(away.error)} />}
            <p className="m-0 text-text-secondary">{clientLine(sector, standing, spots.length)}</p>
            <Facts>
              <Fact label="Sector">
                {sector ?? <span className="text-text-muted">None, so it is kept apart from no other client</span>}
              </Fact>
              <Fact label="Contact">{contact?.name ?? <span className="text-text-muted">Nobody is named</span>}</Fact>
              {one.phone !== null && <Fact label="Phone">{one.phone}</Fact>}
              {one.email !== null && (
                <Fact label="Mail">
                  <a href={`mailto:${one.email}`}>{one.email}</a>
                </Fact>
              )}
              {one.address !== null && (
                <Fact label="Address">
                  <span className="whitespace-pre-line">{one.address}</span>
                </Fact>
              )}
              {one.vatNumber !== null && (
                <Fact label="VAT number">
                  <Mono>{one.vatNumber}</Mono>
                </Fact>
              )}
              {one.reference !== null && (
                <Fact label="Reference">
                  <Mono>{one.reference}</Mono>
                </Fact>
              )}
              {one.accountManager !== null && <Fact label="Looked after by">{one.accountManager}</Fact>}
              {one.notes !== null && (
                <Fact label="Notes">
                  <span className="whitespace-pre-line">{one.notes}</span>
                </Fact>
              )}
            </Facts>
            {/* What of theirs went on air at this station: the report, with only their spots. */}
            <p className="m-0">
              <Link to={PROOF} params={{ org: params.org, station: params.station }} search={{ advertiser: one.id }}>
                Proof of play this month
              </Link>
            </p>
          </div>
        )}
      </Panel>
      <Panel
        title="Campaigns"
        actions={<Mono className="text-text-muted">{campaigns.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label="Campaigns"
      >
        {campaigns.length === 0 ? (
          <EmptyState title="No campaign yet">
            A campaign books a client's spots into the breaks: how often, in which hours and in which breaks.
          </EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={`The campaigns of ${one.name}`}>
              <thead>
                <tr>
                  <HeadCell>Campaign</HeadCell>
                  <HeadCell className="max-lg:hidden">Spot</HeadCell>
                  <HeadCell className="max-md:hidden">Asks of this station</HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    This week
                  </HeadCell>
                  <HeadCell className="max-sm:hidden">Runs</HeadCell>
                  <HeadCell>State</HeadCell>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((row) => (
                  <CampaignLine key={row.id} row={row} ofOne />
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Panel>
      <Panel
        title="Spots"
        actions={<Mono className="text-text-muted">{spots.length}</Mono>}
        padded={false}
        className="min-w-0"
        aria-label="Spots"
      >
        {spots.length === 0 ? (
          <EmptyState title="No spot yet">
            A client's spots are the library's items that are theirs; a campaign plays the spots it is given.
          </EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={`The spots of ${one.name}`}>
              <thead>
                <tr>
                  <HeadCell>Spot</HeadCell>
                  <HeadCell className="max-sm:hidden">Voice</HeadCell>
                  <HeadCell align="right">Length</HeadCell>
                  <HeadCell className="w-full">Plays</HeadCell>
                </tr>
              </thead>
              <tbody>
                {spots.map((spot) => (
                  <Row key={spot.itemId}>
                    <Cell>
                      <span className="flex items-center gap-2 py-1">
                        <ContentMark type="ads" />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="whitespace-nowrap">{spot.title}</span>
                          {spot.code !== null && (
                            <span className="text-label font-normal text-text-muted">{spot.code}</span>
                          )}
                          {spot.problem !== null && (
                            <span className="pt-0.5">
                              <Badge tone="warning">{spot.problem}</Badge>
                            </span>
                          )}
                        </span>
                      </span>
                    </Cell>
                    <Cell className="whitespace-nowrap max-sm:hidden">{spot.voice}</Cell>
                    <Cell align="right">
                      <Mono>{spot.lengthMs === null ? "?" : lengthWords(spot.lengthMs)}</Mono>
                    </Cell>
                    <Cell className="whitespace-nowrap">
                      <span className={spot.inUse ? undefined : "text-text-muted"}>{spot.used}</span>
                    </Cell>
                  </Row>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
