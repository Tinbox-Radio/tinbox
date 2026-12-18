import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  EmptyState,
  HeadCell,
  HourBar,
  Mono,
  Panel,
  Row,
  Stat,
  Stats,
  Table,
} from "@tinbox/ui";
import { useState } from "react";
import type { Campaign } from "../api/ads.ts";
import type { Station } from "../api/orgs.ts";
import { changeBreakType, type Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { adsBookQuery, programmeQuery } from "../app/queries.ts";
import { awayTypeWords } from "../lib/break-type-form-words.ts";
import {
  clockSetups,
  setupNotes,
  setupStats,
  sourceRows,
  typeRows,
  withoutWords,
  type ClockSetup,
  type TuneWords,
  type TypeRow,
} from "../lib/break-setup-words.ts";
import { pastTheHour } from "../lib/clock-words.ts";
import { say } from "../lib/language.ts";
import { counted, errorWords } from "../lib/words.ts";
import { AdsStep } from "./ads-campaigns.tsx";
import { AdsPages, SEE_CLIENTS, adsRoute } from "./ads.tsx";
import { BreakTypeEditor } from "./break-type-form.tsx";
import { EDIT_CLOCKS, useProgrammeChanged } from "./clock-form.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * How a station's ad breaks are set up: `.../ads/setup`.
 *
 * The station names its own kinds of break. The page shows each with what a break of it may
 * hold, where the breaks lie in the clocks, and where the spots of each type come from. It is
 * for anyone who sees the station. It asks the API nothing of its own: the station's
 * programme, and for who may see what is booked the organisation's book, to count the campaigns
 * that may play in each type (`src/lib/break-setup-words.ts`).
 *
 * Who holds `programming.edit` at the station makes a break type, changes one
 * (`break-type-form.tsx`) and archives one or brings it back, after being asked; one of those
 * is open at a time (`Open`), inside the panel of the break types. A break is moved in its clock.
 */
export const adsSetupRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "setup",
  component: SetupScreen,
});

const CLOCKS = "/o/$org/s/$station/clocks";

function SetupScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const sees = home.permissions.includes(SEE_CLIENTS);
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: station !== null && sees });
  const lang = useLang();
  if (station === null) return <NotFound />;

  return (
    <StationScreen
      station={station}
      steps={[<AdsStep key="ads" />, say(lang, { en: "Break setup", nl: "Blokinstellingen" })]}
    >
      <AdsPages station={station} />
      {/* The page waits for the book only while it may still come: without it the campaigns are not counted. */}
      {asked.data === undefined || (sees && book.isPending) ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the break setup…", nl: "De blokinstellingen worden gelezen…" })}
          </p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The break setup could not be read just now",
                nl: "De blokinstellingen konden net niet gelezen worden",
              })}
            >
              {say(lang, {
                en: "What shows here may have changed since.",
                nl: "Wat je hier ziet, kan intussen veranderd zijn.",
              })}{" "}
              {errorWords(asked.error, lang)}
            </Alert>
          )}
          {book.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: "What is booked could not be read just now",
                nl: "Wat geboekt is, kon net niet gelezen worden",
              })}
            >
              {book.data === undefined
                ? say(lang, {
                    en: "The campaigns of each break type are not counted.",
                    nl: "De campagnes per bloktype worden niet geteld.",
                  })
                : say(lang, {
                    en: "The campaigns of each break type may have changed since.",
                    nl: "De campagnes per bloktype kunnen intussen veranderd zijn.",
                  })}{" "}
              {errorWords(book.error, lang)}
            </Alert>
          )}
          <Setup station={station} programme={asked.data} campaigns={sees ? (book.data?.campaigns ?? null) : null} />
        </>
      )}
    </StationScreen>
  );
}

/** What is open among the break types: a type's form (`id` null for a new one), or the question before one is archived or brought back. */
type Open = { what: "type"; id: string | null } | { what: "away"; id: string };

interface Editing {
  stationId: string;
  /** The person may change the station's programming. */
  may: boolean;
  open: Open | null;
  onOpen: (open: Open | null) => void;
}

/** The set-up: its figures, what to look at, the break types, the clocks and who fills the breaks. */
function Setup({
  station,
  programme,
  campaigns,
}: {
  station: Station;
  programme: Programme;
  campaigns: readonly Campaign[] | null;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const lang = useLang();
  const editing: Editing = {
    stationId: station.id,
    may: station.permissions.includes(EDIT_CLOCKS),
    open,
    onOpen: setOpen,
  };
  const rows = typeRows(programme, campaigns, station.id, lang);
  if (rows.length === 0) {
    if (editing.may && open?.what === "type") {
      return (
        <Panel title={say(lang, NEW_TYPE)} padded={false} className="min-w-0" aria-label={say(lang, TYPES)}>
          <BreakTypeEditor stationId={station.id} onDone={() => setOpen(null)} />
        </Panel>
      );
    }
    return (
      <Panel>
        <EmptyState
          title={say(lang, { en: "This station has no break types yet", nl: "Deze zender heeft nog geen bloktypes" })}
          action={
            editing.may ? (
              <Button variant="primary" onClick={() => setOpen({ what: "type", id: null })}>
                {say(lang, NEW_TYPE)}
              </Button>
            ) : undefined
          }
        >
          {editing.may
            ? say(lang, {
                en: "A break type is a kind of ad break the station names itself, such as one after the news and one inside the hour. It says how much an ad break may hold, and the clocks say where its ad breaks lie. Break types come in with the import from the system the station ran on, or are made here.",
                nl: "Een bloktype is een soort reclameblok dat de zender zelf benoemt, zoals een na het nieuws en een midden in het uur. Het zegt hoeveel een reclameblok mag bevatten, en de klokken zeggen waar de reclameblokken liggen. Bloktypes komen binnen met de import uit het systeem waarop de zender draaide, of je maakt ze hier.",
              })
            : say(lang, {
                en: "A break type is a kind of ad break the station names itself, such as one after the news and one inside the hour. It says how much an ad break may hold, and the clocks say where its ad breaks lie. Break types come in with the import from the system the station ran on.",
                nl: "Een bloktype is een soort reclameblok dat de zender zelf benoemt, zoals een na het nieuws en een midden in het uur. Het zegt hoeveel een reclameblok mag bevatten, en de klokken zeggen waar de reclameblokken liggen. Bloktypes komen binnen met de import uit het systeem waarop de zender draaide.",
              })}
        </EmptyState>
      </Panel>
    );
  }
  const stats = setupStats(programme, lang);
  const notes = setupNotes(programme, campaigns, station.id, lang);
  return (
    <>
      <Panel
        padded={false}
        aria-label={say(lang, { en: "The break setup in figures", nl: "De blokinstellingen in cijfers" })}
      >
        <Stats>
          <Stat
            label={say(lang, TYPES)}
            value={stats.types}
            note={
              stats.putAway === 0
                ? say(lang, { en: "none archived", nl: "geen gearchiveerd" })
                : say(lang, { en: `${stats.putAway} archived`, nl: `${stats.putAway} gearchiveerd` })
            }
          />
          <Stat
            label={say(lang, { en: "Ad breaks a day", nl: "Reclameblokken per dag" })}
            value={stats.perDay}
            note={
              stats.aWeek === 0
                ? say(lang, { en: "no clock of the week has one", nl: "geen klok van de week heeft er een" })
                : say(lang, { en: `${stats.aWeek} a week`, nl: `${stats.aWeek} per week` })
            }
          />
          <Stat
            label={say(lang, { en: "Clocks with an ad break", nl: "Klokken met een reclameblok" })}
            value={say(lang, {
              en: `${stats.clocksWith} of ${stats.clocks}`,
              nl: `${stats.clocksWith} van ${stats.clocks}`,
            })}
            note={
              stats.clocks === 0
                ? say(lang, { en: "no clock yet", nl: "nog geen klok" })
                : say(lang, { en: "of the clocks in use", nl: "van de gebruikte klokken" })
            }
          />
        </Stats>
      </Panel>
      {notes.length > 0 && (
        <Alert
          tone="warning"
          quiet
          title={say(lang, {
            en: `${counted(notes.length, "thing", "things")} to look at in the break setup`,
            nl: `${counted(notes.length, "punt", "punten")} om na te kijken in de blokinstellingen`,
          })}
        >
          <ul
            className="m-0 flex list-disc flex-col gap-1 pl-4"
            aria-label={say(lang, { en: "To look at in the break setup", nl: "Na te kijken in de blokinstellingen" })}
          >
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Alert>
      )}
      <Types rows={rows} programme={programme} editing={editing} />
      <Clocks programme={programme} />
      <Sources programme={programme} />
    </>
  );
}

const NEW_TYPE = { en: "New break type", nl: "Nieuw bloktype" } as const;
const TYPES = { en: "Break types", nl: "Bloktypes" } as const;
const CHANGE = { en: "Change", nl: "Wijzigen" } as const;
const ARCHIVED = { en: "Archived", nl: "Gearchiveerd" } as const;

/** The station's break types, a row each; for who may, the ways to make one, change one and archive one. */
function Types({ rows, programme, editing }: { rows: readonly TypeRow[]; programme: Programme; editing: Editing }) {
  const api = useApi();
  const home = useOrgHome();
  const lang = useLang();
  const { stationId, may, open, onOpen } = editing;
  const changed = useProgrammeChanged(stationId);
  const away = useMutation({
    mutationFn: (to: { id: string; archived: boolean }) =>
      changeBreakType(api, home.org.id, stationId, to.id, { archived: to.archived }),
    onSuccess: async () => {
      await changed();
      onOpen(null);
    },
  });
  const leave = () => {
    away.reset();
    onOpen(null);
  };
  // Only who sees what is booked has the campaigns counted.
  const booked = rows.some((row) => row.campaigns !== null);
  const formOf = may && open?.what === "type" ? open : null;
  const changing = formOf === null || formOf.id === null ? undefined : programme.breakTypes[formOf.id];
  // A break type that went while its form was open has no form any more.
  const form = formOf !== null && (formOf.id === null || changing !== undefined);
  const asking = may && open?.what === "away" ? rows.find((row) => row.id === open.id) : undefined;
  const asked = asking === undefined ? undefined : programme.breakTypes[asking.id];
  return (
    <Panel
      title={
        !form
          ? say(lang, TYPES)
          : changing === undefined
            ? say(lang, NEW_TYPE)
            : say(lang, { en: `Change ${changing.name}`, nl: `${changing.name} wijzigen` })
      }
      actions={
        !may ? (
          <Mono className="text-text-muted">{rows.length}</Mono>
        ) : form ? undefined : (
          <Button size="sm" onClick={() => onOpen({ what: "type", id: null })}>
            {say(lang, NEW_TYPE)}
          </Button>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, TYPES)}
    >
      {form ? (
        <BreakTypeEditor
          key={formOf.id ?? "new"}
          stationId={stationId}
          {...(formOf.id === null || changing === undefined ? {} : { id: formOf.id, type: changing })}
          onDone={() => onOpen(null)}
        />
      ) : (
        <>
          {asking !== undefined && asked !== undefined && (
            <div className="flex flex-col gap-3 border-b border-line p-4">
              <Ask
                asked={awayTypeWords(asked, asking.aWeek, lang)}
                busy={away.isPending}
                onYes={() => away.mutate({ id: asking.id, archived: !asked.archived })}
                onNo={leave}
              />
              {away.isError && <Alert tone="error" title={errorWords(away.error, lang)} />}
            </div>
          )}
          <div className="relative overflow-x-auto">
            <Table aria-label={say(lang, { en: "The break types of the station", nl: "De bloktypes van de zender" })}>
              <thead>
                <tr>
                  <HeadCell>{say(lang, { en: "Break type", nl: "Bloktype" })}</HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    {say(lang, { en: "Most spots", nl: "Max. spots" })}
                  </HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    {say(lang, { en: "Most time", nl: "Max. duur" })}
                  </HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
                    {say(lang, { en: "Usual length", nl: "Gewone duur" })}
                  </HeadCell>
                  <HeadCell className="max-md:hidden">
                    {say(lang, { en: "Opens and closes with", nl: "Opent en sluit met" })}
                  </HeadCell>
                  <HeadCell className="max-lg:hidden">
                    {say(lang, { en: "An airing plan may ask for", nl: "Een uitzendplan kan vragen om" })}
                  </HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    {say(lang, { en: "A day", nl: "Per dag" })}
                  </HeadCell>
                  {booked && <HeadCell align="right">{say(lang, { en: "Campaigns", nl: "Campagnes" })}</HeadCell>}
                  {may && (
                    <HeadCell>
                      <span className="sr-only">{say(lang, { en: "Change it", nl: "Wijzigen" })}</span>
                    </HeadCell>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <TypeLine
                    key={row.id}
                    row={row}
                    booked={booked}
                    {...(may
                      ? {
                          onChange: () => onOpen({ what: "type", id: row.id }),
                          onAway: () => {
                            away.reset();
                            onOpen({ what: "away", id: row.id });
                          },
                        }
                      : {})}
                  />
                ))}
              </tbody>
            </Table>
          </div>
          <p className="m-0 border-t border-line p-4 text-text-secondary">
            {say(lang, {
              en: "A campaign's airing plan names the break types it may play in, and a clock says where an ad break lies. Move an ad break in its clock and every campaign follows it.",
              nl: "Het uitzendplan van een campagne noemt de bloktypes waarin ze mag spelen, en een klok zegt waar een reclameblok ligt. Verplaats een reclameblok in zijn klok en elke campagne volgt.",
            })}
          </p>
        </>
      )}
    </Panel>
  );
}

function TypeLine({
  row,
  booked,
  onChange,
  onAway,
}: {
  row: TypeRow;
  booked: boolean;
  /** For who may change the break types: the ways into the form and the question. */
  onChange?: () => void;
  onAway?: () => void;
}) {
  const lang = useLang();
  const noLimit = <span className="text-text-muted">{say(lang, { en: "No limit", nl: "Geen grens" })}</span>;
  return (
    <Row>
      <Cell>
        <span className="flex min-w-0 flex-col gap-0.5 py-1">
          <span className="wrap-anywhere">{row.name}</span>
          {row.detail !== null && (
            <span className="text-label font-normal wrap-anywhere text-text-muted">{row.detail}</span>
          )}
          {row.checks.length > 0 && (
            <span className="flex flex-wrap gap-1 pt-0.5">
              {row.checks.map((check) => (
                <Badge key={check.word} tone={check.tone}>
                  {check.word}
                </Badge>
              ))}
            </span>
          )}
        </span>
      </Cell>
      <Cell align="right">{row.mostSpots === null ? noLimit : <Mono>{row.mostSpots}</Mono>}</Cell>
      <Cell align="right">{row.mostTime === null ? noLimit : <Mono>{row.mostTime}</Mono>}</Cell>
      <Cell align="right" className="max-lg:hidden">
        <Mono>{row.usual}</Mono>
      </Cell>
      <Cell className="max-md:hidden">
        {row.opens === null && row.closes === null ? (
          <span className="text-text-muted">{say(lang, { en: "No tune", nl: "Geen tune" })}</span>
        ) : (
          <span className="flex flex-col gap-0.5 py-1">
            {row.opens !== null && <Tune does={say(lang, { en: "Opens with", nl: "Opent met" })} tune={row.opens} />}
            {row.closes !== null && <Tune does={say(lang, { en: "Closes with", nl: "Sluit met" })} tune={row.closes} />}
          </span>
        )}
      </Cell>
      <Cell className="max-lg:hidden">
        <span className="flex flex-wrap gap-1">
          {row.places.map((place) => (
            <Badge key={place}>{place}</Badge>
          ))}
        </span>
      </Cell>
      <Cell align="right" className="whitespace-nowrap">
        {row.aWeek === 0 ? <span className="text-text-muted">{row.perDay}</span> : <Mono>{row.perDay}</Mono>}
      </Cell>
      {booked && <Cell align="right">{row.campaigns !== null && <Mono>{row.campaigns}</Mono>}</Cell>}
      {onChange !== undefined && onAway !== undefined && (
        <Cell align="right">
          <span className="flex justify-end gap-2 py-1">
            <Button
              size="sm"
              aria-label={say(lang, { en: `Change ${row.name}`, nl: `${row.name} wijzigen` })}
              onClick={onChange}
            >
              {say(lang, CHANGE)}
            </Button>
            <Button
              size="sm"
              className="whitespace-nowrap"
              aria-label={
                row.archived
                  ? say(lang, { en: `Bring ${row.name} back`, nl: `${row.name} terugzetten` })
                  : say(lang, { en: `Archive ${row.name}`, nl: `${row.name} archiveren` })
              }
              onClick={onAway}
            >
              {row.archived
                ? say(lang, { en: "Bring back", nl: "Terugzetten" })
                : say(lang, { en: "Archive", nl: "Archiveren" })}
            </Button>
          </span>
        </Cell>
      )}
    </Row>
  );
}

/** A tune around a break: what it does, its title, how long it plays and why it will not, when it will not. */
function Tune({ does, tune }: { does: string; tune: TuneWords }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="text-text-secondary">{does}</span>
      <span className="wrap-anywhere">{tune.title}</span>
      <Mono className="text-text-muted">{tune.length}</Mono>
      {tune.problem !== null && <Badge tone="warning">{tune.problem}</Badge>}
    </span>
  );
}

/** Where the ad breaks lie: every clock in use that has one, with its hour as a strip. */
function Clocks({ programme }: { programme: Programme }) {
  const lang = useLang();
  const { withBreaks, without } = clockSetups(programme, lang);
  const said = withoutWords(without, lang);
  const title = say(lang, { en: "Where the ad breaks lie", nl: "Waar de reclameblokken liggen" });
  return (
    <Panel
      title={title}
      actions={
        <span className="text-text-muted">
          {say(lang, {
            en: counted(withBreaks.length, "clock", "clocks"),
            nl: counted(withBreaks.length, "klok", "klokken"),
          })}
        </span>
      }
      padded={false}
      className="min-w-0"
      aria-label={title}
    >
      {withBreaks.length === 0 ? (
        <EmptyState
          title={say(lang, { en: "No clock has an ad break yet", nl: "Nog geen klok heeft een reclameblok" })}
        >
          {say(lang, {
            en: "An ad break is a place in a clock, like the news and the slots for songs. Once a clock has one, its hours get ad breaks.",
            nl: "Een reclameblok is een plaats in een klok, zoals het nieuws en de plaatsen voor nummers. Zodra een klok er een heeft, krijgen haar uren reclameblokken.",
          })}
        </EmptyState>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {withBreaks.map((clock) => (
            <ClockEntry key={clock.id} clock={clock} />
          ))}
        </ul>
      )}
      {said !== null && withBreaks.length > 0 && (
        <p className="m-0 border-t border-line p-4 text-text-secondary">{said}</p>
      )}
    </Panel>
  );
}

function ClockEntry({ clock }: { clock: ClockSetup }) {
  const params = stationRoute.useParams();
  const lang = useLang();
  return (
    <li
      className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0"
      aria-label={say(lang, { en: `The clock ${clock.name}`, nl: `De klok ${clock.name}` })}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium wrap-anywhere">{clock.name}</span>
        <span className="text-text-muted">
          {clock.words} · {clock.plays}
        </span>
        {clock.archived && <Badge>{say(lang, ARCHIVED)}</Badge>}
        <Link to={CLOCKS} params={params} search={{ clock: clock.id }} className="ml-auto whitespace-nowrap">
          {say(lang, { en: "Open in Clocks", nl: "Openen in Klokken" })}
        </Link>
      </div>
      <HourBar parts={clock.parts} />
      <ol
        className="m-0 flex list-none flex-col gap-1 p-0"
        aria-label={say(lang, { en: `The ad breaks of ${clock.name}`, nl: `De reclameblokken van ${clock.name}` })}
      >
        {clock.breaks.map((one) => (
          <li key={one.place} className="flex flex-wrap items-baseline gap-x-3">
            <Mono className="w-12 flex-none text-text-muted">
              {one.offsetMs === null ? "–" : pastTheHour(one.offsetMs)}
            </Mono>
            <span className="wrap-anywhere">{one.name}</span>
            <span className="wrap-anywhere text-text-secondary">{one.when}</span>
          </li>
        ))}
      </ol>
    </li>
  );
}

/** Who fills the ad breaks: Tinbox's own planner, and the other planners the station takes a file from. */
function Sources({ programme }: { programme: Programme }) {
  const lang = useLang();
  const rows = sourceRows(programme, lang);
  const title = say(lang, { en: "Where spots come from", nl: "Waar spots vandaan komen" });
  return (
    <Panel title={title} padded={false} className="min-w-0" aria-label={title}>
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map((row) => (
          <li
            key={row.id ?? "tinbox"}
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line p-4"
          >
            <span className="font-medium wrap-anywhere">{row.name}</span>
            <span className="wrap-anywhere text-text-secondary">{row.how}</span>
            <span className={row.types.length === 0 ? "ml-auto text-text-muted" : "ml-auto"}>{row.fills}</span>
          </li>
        ))}
      </ul>
      <p className="m-0 p-4 text-text-secondary">
        {say(lang, {
          en: "A break type takes its spots from one place only, so the same ads are never planned twice.",
          nl: "Een bloktype haalt zijn spots uit één plaats, zodat dezelfde reclame nooit twee keer ingepland wordt.",
        })}
      </p>
    </Panel>
  );
}
