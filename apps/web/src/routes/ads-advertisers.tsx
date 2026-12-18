import { useMutation, useQuery } from "@tanstack/react-query";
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
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useState } from "react";
import { z } from "zod";
import { changeAdvertiser, type AdsBook, type Breaks } from "../api/ads.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { adsBookQuery, breaksWeekQuery, programmeQuery } from "../app/queries.ts";
import { awayAdvertiserWords } from "../lib/advertiser-form-words.ts";
import {
  CLIENT_SHOWS,
  clientLine,
  clientRows,
  clientShowAsked,
  clientShowCounts,
  clientShowWords,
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
import { say } from "../lib/language.ts";
import { todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { AdvertiserEditor, EDIT_CLIENTS, useAdsChanged } from "./ads-advertiser-form.tsx";
import { AdsStep, CampaignLine, Fact, Facts, NotYours, State } from "./ads-campaigns.tsx";
import { ClientSpots } from "./ads-spots.tsx";
import {
  ADVERTISER,
  ADVERTISERS,
  AdsPages,
  CAMPAIGN,
  LOOK_EVERY_MS,
  NEW_ADVERTISER,
  NEW_CAMPAIGN,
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
 *   .../ads/advertisers?show=           the organisation's advertisers: what each has booked,
 *                                       until when, and who has nothing booked
 *   .../ads/advertisers/new             a new advertiser, for who may edit the ads
 *   .../ads/advertisers/$advertiserId   one advertiser: how to reach them, their campaigns and
 *                                       their spots
 *
 * All are for who may see the advertisers (`ads.view`; the code calls them clients). An
 * advertiser is the organisation's, so every station's screen lists the same ones, and how one
 * stands is told from all its campaigns;
 * the plays of the week are this station's. No question of its own is asked of the API: the
 * book and a week of breaks are put together here (`src/lib/advertiser-words.ts`).
 *
 * Who may edit the ads (`ads.edit`) adds an advertiser, changes one on its page, archives one
 * and brings one back; nobody else is shown a button. The form is `AdvertiserEditor`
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
  const lang = useLang();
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
    <StationScreen station={station} steps={[<AdsStep key="ads" />, say(lang, ADVERTISERS_WORD)]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Advertisers" />
      ) : book.data === undefined || week.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">{say(lang, READING_ADVERTISERS)}</p>
        ) : (
          <Alert tone="error" title={errorWords(failed, lang)} />
        )
      ) : (
        <>
          {failed !== null && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The advertisers could not be read just now",
                nl: "De adverteerders konden net niet gelezen worden",
              })}
            >
              {say(lang, CHANGED_SINCE)} {errorWords(failed, lang)}
            </Alert>
          )}
          <Advertisers book={book.data} week={week.data} show={clientShowAsked(search.show)} today={today} />
        </>
      )}
    </StationScreen>
  );
}

/** What a choice of the list says when it holds nobody. */
const NONE: Readonly<Record<ClientShow, { en: string; nl: string }>> = {
  booked: { en: "No advertiser has anything booked", nl: "Geen adverteerder heeft iets geboekt" },
  ending: {
    en: `No advertiser's campaign ends within ${ENDING_SOON_DAYS} days`,
    nl: `Bij geen adverteerder eindigt een campagne binnen ${ENDING_SOON_DAYS} dagen`,
  },
  idle: { en: "Every advertiser has something booked", nl: "Elke adverteerder heeft iets geboekt" },
  all: { en: "No advertiser yet", nl: "Nog geen adverteerder" },
};

const ADVERTISERS_WORD = { en: "Advertisers", nl: "Adverteerders" } as const;
const ADVERTISER_WORD = { en: "Advertiser", nl: "Adverteerder" } as const;
const NEW_ADVERTISER_WORD = { en: "New advertiser", nl: "Nieuwe adverteerder" } as const;
const READING_ADVERTISERS = { en: "Reading the advertisers…", nl: "De adverteerders worden gelezen…" } as const;
const CHANGED_SINCE = {
  en: "What shows here may have changed since.",
  nl: "Wat je hier ziet, kan intussen veranderd zijn.",
} as const;
const CAMPAIGNS_WORD = { en: "Campaigns", nl: "Campagnes" } as const;
const CAMPAIGN_WORD = { en: "Campaign", nl: "Campagne" } as const;
const THIS_WEEK = { en: "This week", nl: "Deze week" } as const;
const STATE = { en: "State", nl: "Stand" } as const;
const ARCHIVED = { en: "Archived", nl: "Gearchiveerd" } as const;

/** The organisation's advertisers: their figures, which of them show, and the list. */
function Advertisers({ book, week, show, today }: { book: AdsBook; week: Breaks; show: ClientShow; today: string }) {
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const lang = useLang();
  const add = home.permissions.includes(EDIT_CLIENTS) ? (
    <Button asChild size="sm">
      <Link to={NEW_ADVERTISER} params={params}>
        {say(lang, NEW_ADVERTISER_WORD)}
      </Link>
    </Button>
  ) : undefined;
  if (book.advertisers.length === 0) {
    return (
      <Panel>
        <EmptyState title={say(lang, NONE.all)} action={add}>
          {add === undefined
            ? say(lang, {
                en: "An advertiser is who buys the spots the station plays. Advertisers come in with the import from the planner the station used.",
                nl: "Een adverteerder koopt de spots die de zender speelt. Adverteerders komen binnen met de import uit de planner die de zender gebruikte.",
              })
            : say(lang, {
                en: "An advertiser is who buys the spots the station plays. Advertisers come in with the import from the planner the station used, or are added one by one.",
                nl: "Een adverteerder koopt de spots die de zender speelt. Adverteerders komen binnen met de import uit de planner die de zender gebruikte, of je voegt ze een voor een toe.",
              })}
        </EmptyState>
      </Panel>
    );
  }
  const clients = clientsOf(book, today);
  const stats = clientStats(clients, today);
  const counts = clientShowCounts(clients, today);
  const rows = clientRows(clients, show, { today, names: namesOf(book), plays: playCounts(week) }, lang);
  return (
    <>
      <Panel
        padded={false}
        aria-label={say(lang, { en: "The advertisers in figures", nl: "De adverteerders in cijfers" })}
      >
        <Stats>
          <Stat
            label={say(lang, ADVERTISERS_WORD)}
            value={stats.clients}
            note={
              stats.sectors === 0
                ? say(lang, { en: "in no sector", nl: "in geen sector" })
                : say(lang, {
                    en: `in ${counted(stats.sectors, "sector", "sectors")}`,
                    nl: `in ${counted(stats.sectors, "sector", "sectoren")}`,
                  })
            }
          />
          <Stat
            label={say(lang, { en: "Booked", nl: "Geboekt" })}
            value={stats.booked}
            note={say(lang, { en: `${stats.onAir} on air now`, nl: `${stats.onAir} nu op antenne` })}
          />
          <Stat
            label={say(lang, { en: "Ending soon", nl: "Eindigt binnenkort" })}
            value={stats.endingSoon}
            note={
              stats.firstEnds === null
                ? say(lang, { en: `none within ${ENDING_SOON_DAYS} days`, nl: `geen binnen ${ENDING_SOON_DAYS} dagen` })
                : say(lang, { en: "the first on ", nl: "de eerste op " }) + dateWords(stats.firstEnds, today, lang)
            }
          />
          <Stat
            label={say(lang, { en: "Nothing booked", nl: "Niets geboekt" })}
            value={stats.idle}
            note={
              stats.idle === 0
                ? say(lang, { en: "everybody has something booked", nl: "iedereen heeft iets geboekt" })
                : stats.neverBooked === 0
                  ? say(lang, { en: "all were booked before", nl: "allen waren eerder geboekt" })
                  : say(lang, { en: `${stats.neverBooked} never booked`, nl: `${stats.neverBooked} nooit geboekt` })
            }
          />
        </Stats>
      </Panel>
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl
          aria-label={say(lang, { en: "Which advertisers show", nl: "Welke adverteerders je ziet" })}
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
                {clientShowWords(value, lang)}
                <Mono className="font-normal text-text-muted">{counts[value]}</Mono>
              </span>
            ),
          }))}
        />
      </div>
      <Panel
        title={say(lang, ADVERTISERS_WORD)}
        actions={
          <span className="flex items-center gap-3">
            <Mono className="text-text-muted">{rows.length}</Mono>
            {add}
          </span>
        }
        padded={false}
        className="min-w-0"
        aria-label={say(lang, ADVERTISERS_WORD)}
      >
        {rows.length === 0 ? (
          <EmptyState title={say(lang, NONE[show])} />
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={`${say(lang, ADVERTISERS_WORD)}: ${clientShowWords(show, lang).toLowerCase()}`}>
              <thead>
                <tr>
                  <HeadCell>{say(lang, ADVERTISER_WORD)}</HeadCell>
                  <HeadCell className="max-lg:hidden">{say(lang, { en: "Contact", nl: "Contact" })}</HeadCell>
                  <HeadCell className="max-md:hidden">{say(lang, CAMPAIGN_WORD)}</HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    {say(lang, THIS_WEEK)}
                  </HeadCell>
                  <HeadCell className="whitespace-nowrap max-sm:hidden">
                    {say(lang, { en: "On air until", nl: "Op antenne tot" })}
                  </HeadCell>
                  <HeadCell>{say(lang, STATE)}</HeadCell>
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

/** An advertiser in the list. Its name opens it; its campaign opens the campaign. */
function ClientLine({ row }: { row: ClientRow }) {
  const params = stationRoute.useParams();
  const lang = useLang();
  return (
    <Row>
      <Cell>
        <span className="flex min-w-0 flex-col gap-0.5 py-1">
          <Link to={ADVERTISER} params={{ ...params, advertiserId: row.id }} className="wrap-anywhere">
            {row.name}
          </Link>
          <span className="text-label font-normal wrap-anywhere text-text-muted">
            {row.sector ?? say(lang, { en: "No sector", nl: "Geen sector" })}
          </span>
          {(row.archived || row.toLookAt > 0) && (
            <span className="flex flex-wrap gap-1 pt-0.5">
              {row.archived && <Badge>{say(lang, ARCHIVED)}</Badge>}
              {row.toLookAt > 0 && (
                <Badge tone="warning">
                  {say(lang, {
                    en: `${counted(row.toLookAt, "campaign", "campaigns")} to look at`,
                    nl: `${counted(row.toLookAt, "campagne", "campagnes")} na te kijken`,
                  })}
                </Badge>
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
          <span className="text-text-muted">{say(lang, { en: "Never booked", nl: "Nooit geboekt" })}</span>
        ) : (
          <span className="flex min-w-0 flex-col gap-0.5 py-1">
            <span className="wrap-anywhere">
              {row.lead.over && <span className="text-text-muted">{say(lang, { en: "Last: ", nl: "Laatste: " })}</span>}
              <Link to={CAMPAIGN} params={{ ...params, campaignId: row.lead.id }}>
                {row.lead.name}
              </Link>
            </span>
            {row.more > 0 && (
              <span className="text-label text-text-muted">
                {say(lang, { en: `and ${row.more} more`, nl: `en nog ${row.more}` })}
              </span>
            )}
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

/** A new advertiser, for who may edit the ads; anybody else is told whose that is. */
function NewAdvertiserScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const navigate = useNavigate();
  const lang = useLang();
  const params = adsAdvertiserNewRoute.useParams();
  const sees = home.permissions.includes(SEE_CLIENTS);
  const edits = home.permissions.includes(EDIT_CLIENTS);
  // The sectors to choose from are the book's: the page a new advertiser joins is told from it too.
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: station !== null && sees && edits });
  if (station === null) return <NotFound />;

  const all = (
    <Link key="advertisers" to={ADVERTISERS} params={params}>
      {say(lang, ADVERTISERS_WORD)}
    </Link>
  );
  const title = say(lang, NEW_ADVERTISER_WORD);
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, all, title]}>
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Advertisers" />
      ) : !edits ? (
        <Panel title={title} padded={false}>
          <EmptyState
            title={say(lang, {
              en: "Adding an advertiser is not yours",
              nl: "Een adverteerder toevoegen is niet aan jou",
            })}
            action={
              <Button asChild>
                <Link to={ADVERTISERS} params={params}>
                  {say(lang, { en: "Open the advertisers", nl: "Open de adverteerders" })}
                </Link>
              </Button>
            }
          >
            {say(lang, {
              en: "An admin or who sells the ads of one of the organisation's stations adds advertisers.",
              nl: "Een beheerder of wie de reclame van een van de zenders van de organisatie verkoopt, voegt adverteerders toe.",
            })}
          </EmptyState>
        </Panel>
      ) : book.data === undefined ? (
        book.error === null ? (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the sectors…", nl: "De sectoren worden gelezen…" })}
          </p>
        ) : (
          <Alert tone="error" title={errorWords(book.error, lang)} />
        )
      ) : (
        <Panel title={title} aria-label={title}>
          <div className="flex flex-col gap-4">
            <p className="m-0 text-text-secondary">
              {say(lang, {
                en: "An advertiser buys the spots the stations play. Only a name is needed: the rest can be filled in later on their page, which opens next.",
                nl: "Een adverteerder koopt de spots die de zenders spelen. Alleen een naam is nodig: de rest vul je later in op hun pagina, die daarna opent.",
              })}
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
  const lang = useLang();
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
      {say(lang, ADVERTISERS_WORD)}
    </Link>
  );
  const client =
    book.data === undefined ? undefined : clientsOf(book.data, today).find((one) => one.one.id === params.advertiserId);
  const failed = book.error ?? programme.error ?? week.error;
  return (
    <StationScreen
      station={station}
      steps={[<AdsStep key="ads" />, all, client?.one.name ?? say(lang, ADVERTISER_WORD)]}
    >
      <AdsPages station={station} />
      {!sees ? (
        <NotYours what="Advertisers" />
      ) : book.data === undefined || programme.data === undefined || week.data === undefined ? (
        failed === null ? (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the advertiser…", nl: "De adverteerder wordt gelezen…" })}
          </p>
        ) : (
          <Alert tone="error" title={errorWords(failed, lang)} />
        )
      ) : client === undefined ? (
        <Panel title={say(lang, ADVERTISER_WORD)} padded={false}>
          <EmptyState title={say(lang, { en: "This advertiser does not exist", nl: "Deze adverteerder bestaat niet" })}>
            {say(lang, {
              en: "It may belong to another organisation.",
              nl: "Misschien hoort die bij een andere organisatie.",
            })}
          </EmptyState>
        </Panel>
      ) : (
        <>
          {failed !== null && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The advertiser could not be read just now",
                nl: "De adverteerder kon net niet gelezen worden",
              })}
            >
              {say(lang, CHANGED_SINCE)} {errorWords(failed, lang)}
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

/** One advertiser: who they are and how to reach them, what they have booked, and their spots. */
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
  const lang = useLang();
  const { one, standing } = client;
  // One thing is open at a time: the form that changes the advertiser, or the question before they are archived.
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
  const spots = clientSpotRows(one.id, book, standing, lang);
  const campaigns = campaignRows(
    [...standing.live, ...standing.over],
    "all",
    {
      stationId: station.id,
      today,
      names,
      breakTypes,
      plays: playCounts(week),
      stations: home.stations,
    },
    lang,
  );
  return (
    <>
      <Panel
        title={one.name}
        actions={
          <span className="flex flex-wrap items-center justify-end gap-2">
            {one.archived && <Badge>{say(lang, ARCHIVED)}</Badge>}
            <State state={clientState(standing, today, lang)} />
            {edits && open === null && (
              <>
                <Button size="sm" onClick={() => start("change")}>
                  {say(lang, { en: "Change", nl: "Wijzigen" })}
                </Button>
                <Button size="sm" onClick={() => start("away")}>
                  {one.archived
                    ? say(lang, { en: "Bring back", nl: "Terugzetten" })
                    : say(lang, { en: "Archive", nl: "Archiveren" })}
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
                asked={awayAdvertiserWords(one, standing, lang)}
                busy={away.isPending}
                onYes={() => away.mutate(!one.archived)}
                onNo={() => start(null)}
              />
            )}
            {away.isError && <Alert tone="error" title={errorWords(away.error, lang)} />}
            <p className="m-0 text-text-secondary">{clientLine(sector, standing, spots.length, lang)}</p>
            <Facts>
              <Fact label="Sector">
                {sector ?? (
                  <span className="text-text-muted">
                    {say(lang, {
                      en: "None, so it is kept apart from no other advertiser",
                      nl: "Geen, dus die wordt van geen enkele andere adverteerder gescheiden",
                    })}
                  </span>
                )}
              </Fact>
              <Fact label={say(lang, { en: "Contact", nl: "Contact" })}>
                {contact?.name ?? (
                  <span className="text-text-muted">{say(lang, { en: "Nobody is named", nl: "Niemand vermeld" })}</span>
                )}
              </Fact>
              {one.phone !== null && <Fact label={say(lang, { en: "Phone", nl: "Telefoon" })}>{one.phone}</Fact>}
              {one.email !== null && (
                <Fact label={say(lang, { en: "Mail", nl: "Mail" })}>
                  <a href={`mailto:${one.email}`}>{one.email}</a>
                </Fact>
              )}
              {one.address !== null && (
                <Fact label={say(lang, { en: "Address", nl: "Adres" })}>
                  <span className="whitespace-pre-line">{one.address}</span>
                </Fact>
              )}
              {one.vatNumber !== null && (
                <Fact label={say(lang, { en: "VAT number", nl: "Btw-nummer" })}>
                  <Mono>{one.vatNumber}</Mono>
                </Fact>
              )}
              {one.reference !== null && (
                <Fact label={say(lang, { en: "Reference", nl: "Referentie" })}>
                  <Mono>{one.reference}</Mono>
                </Fact>
              )}
              {one.accountManager !== null && (
                <Fact label={say(lang, { en: "Looked after by", nl: "Opgevolgd door" })}>{one.accountManager}</Fact>
              )}
              {one.notes !== null && (
                <Fact label={say(lang, { en: "Notes", nl: "Notities" })}>
                  <span className="whitespace-pre-line">{one.notes}</span>
                </Fact>
              )}
            </Facts>
            {/* What of theirs went on air at this station: the report, with only their spots. */}
            <p className="m-0">
              <Link to={PROOF} params={{ org: params.org, station: params.station }} search={{ advertiser: one.id }}>
                {say(lang, { en: "Proof of play this month", nl: "Uitzendbewijs deze maand" })}
              </Link>
            </p>
          </div>
        )}
      </Panel>
      <Panel
        title={say(lang, CAMPAIGNS_WORD)}
        actions={
          <span className="flex items-center gap-3">
            <Mono className="text-text-muted">{campaigns.length}</Mono>
            {/* An advertiser that is archived is booked for again once they are brought back. */}
            {edits && !one.archived && (
              <Button asChild size="sm">
                <Link to={NEW_CAMPAIGN} params={params} search={{ client: one.id }}>
                  {say(lang, { en: "New campaign", nl: "Nieuwe campagne" })}
                </Link>
              </Button>
            )}
          </span>
        }
        padded={false}
        className="min-w-0"
        aria-label={say(lang, CAMPAIGNS_WORD)}
      >
        {campaigns.length === 0 ? (
          <EmptyState title={say(lang, { en: "No campaign yet", nl: "Nog geen campagne" })}>
            {say(lang, {
              en: "A campaign books an advertiser's spots into the ad breaks: how often, in which hours and in which ad breaks.",
              nl: "Een campagne boekt de spots van een adverteerder in de reclameblokken: hoe vaak, in welke uren en in welke reclameblokken.",
            })}
          </EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <Table aria-label={say(lang, { en: `The campaigns of ${one.name}`, nl: `De campagnes van ${one.name}` })}>
              <thead>
                <tr>
                  <HeadCell>{say(lang, CAMPAIGN_WORD)}</HeadCell>
                  <HeadCell className="max-lg:hidden">Spot</HeadCell>
                  <HeadCell className="max-md:hidden">
                    {say(lang, { en: "At this station", nl: "Op deze zender" })}
                  </HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    {say(lang, THIS_WEEK)}
                  </HeadCell>
                  <HeadCell className="max-sm:hidden">{say(lang, { en: "Runs", nl: "Looptijd" })}</HeadCell>
                  <HeadCell>{say(lang, STATE)}</HeadCell>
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
      <ClientSpots client={one} standing={standing} book={book} />
    </>
  );
}
