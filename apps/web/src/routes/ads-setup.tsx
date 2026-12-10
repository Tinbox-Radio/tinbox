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
 * (`break-type-form.tsx`) and puts one away or brings it back, after being asked; one of those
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
  if (station === null) return <NotFound />;

  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, "Break setup"]}>
      <AdsPages station={station} />
      {/* The page waits for the book only while it may still come: without it the campaigns are not counted. */}
      {asked.data === undefined || (sees && book.isPending) ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the break setup…</p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert tone="warning" title="The break setup could not be read just now">
              What shows here may have changed since. {errorWords(asked.error)}
            </Alert>
          )}
          {book.isError && (
            <Alert tone="warning" title="What is booked could not be read just now">
              {book.data === undefined
                ? "The campaigns of each break type are not counted."
                : "The campaigns of each break type may have changed since."}{" "}
              {errorWords(book.error)}
            </Alert>
          )}
          <Setup station={station} programme={asked.data} campaigns={sees ? (book.data?.campaigns ?? null) : null} />
        </>
      )}
    </StationScreen>
  );
}

/** What is open among the break types: a type's form (`id` null for a new one), or the question before one is put away or brought back. */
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
  const editing: Editing = {
    stationId: station.id,
    may: station.permissions.includes(EDIT_CLOCKS),
    open,
    onOpen: setOpen,
  };
  const rows = typeRows(programme, campaigns, station.id);
  if (rows.length === 0) {
    if (editing.may && open?.what === "type") {
      return (
        <Panel title="New break type" padded={false} className="min-w-0" aria-label="Break types">
          <BreakTypeEditor stationId={station.id} onDone={() => setOpen(null)} />
        </Panel>
      );
    }
    return (
      <Panel>
        <EmptyState
          title="This station has no break types yet"
          action={
            editing.may ? (
              <Button variant="primary" onClick={() => setOpen({ what: "type", id: null })}>
                New break type
              </Button>
            ) : undefined
          }
        >
          A break type is a kind of ad break the station names itself, such as one after the news and one inside the
          hour. It says how much a break may hold, and the clocks say where its breaks lie. Break types come in with the
          import from the system the station ran on{editing.may ? ", or are made here." : "."}
        </EmptyState>
      </Panel>
    );
  }
  const stats = setupStats(programme);
  const notes = setupNotes(programme, campaigns, station.id);
  return (
    <>
      <Panel padded={false} aria-label="The break setup in figures">
        <Stats>
          <Stat
            label="Break types"
            value={stats.types}
            note={stats.putAway === 0 ? "none put away" : `${stats.putAway} put away`}
          />
          <Stat
            label="Breaks a day"
            value={stats.perDay}
            note={stats.aWeek === 0 ? "no clock of the week has one" : `${stats.aWeek} a week`}
          />
          <Stat
            label="Clocks with a break"
            value={`${stats.clocksWith} of ${stats.clocks}`}
            note={stats.clocks === 0 ? "no clock yet" : "of the clocks in use"}
          />
        </Stats>
      </Panel>
      {notes.length > 0 && (
        <Alert tone="warning" quiet title={`${counted(notes.length, "thing", "things")} to look at in the break setup`}>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-4" aria-label="To look at in the break setup">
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

/** The station's break types, a row each; for who may, the ways to make one, change one and put one away. */
function Types({ rows, programme, editing }: { rows: readonly TypeRow[]; programme: Programme; editing: Editing }) {
  const api = useApi();
  const home = useOrgHome();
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
      title={!form ? "Break types" : changing === undefined ? "New break type" : `Change ${changing.name}`}
      actions={
        !may ? (
          <Mono className="text-text-muted">{rows.length}</Mono>
        ) : form ? undefined : (
          <Button size="sm" onClick={() => onOpen({ what: "type", id: null })}>
            New break type
          </Button>
        )
      }
      padded={false}
      className="min-w-0"
      aria-label="Break types"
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
                asked={awayTypeWords(asked, asking.aWeek)}
                busy={away.isPending}
                onYes={() => away.mutate({ id: asking.id, archived: !asked.archived })}
                onNo={leave}
              />
              {away.isError && <Alert tone="error" title={errorWords(away.error)} />}
            </div>
          )}
          <div className="relative overflow-x-auto">
            <Table aria-label="The break types of the station">
              <thead>
                <tr>
                  <HeadCell>Break type</HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    Most spots
                  </HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    Most time
                  </HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap max-lg:hidden">
                    Usual length
                  </HeadCell>
                  <HeadCell className="max-md:hidden">Opens and closes with</HeadCell>
                  <HeadCell className="max-lg:hidden">A rule may ask for</HeadCell>
                  <HeadCell align="right" className="whitespace-nowrap">
                    A day
                  </HeadCell>
                  {booked && <HeadCell align="right">Campaigns</HeadCell>}
                  {may && (
                    <HeadCell>
                      <span className="sr-only">Change it</span>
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
            A campaign&rsquo;s rule names the break types it may play in, and a clock says where a break lies. Move a
            break in its clock and every campaign follows it.
          </p>
        </>
      )}
    </Panel>
  );
}

const NO_LIMIT = <span className="text-text-muted">No limit</span>;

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
      <Cell align="right">{row.mostSpots === null ? NO_LIMIT : <Mono>{row.mostSpots}</Mono>}</Cell>
      <Cell align="right">{row.mostTime === null ? NO_LIMIT : <Mono>{row.mostTime}</Mono>}</Cell>
      <Cell align="right" className="max-lg:hidden">
        <Mono>{row.usual}</Mono>
      </Cell>
      <Cell className="max-md:hidden">
        {row.opens === null && row.closes === null ? (
          <span className="text-text-muted">No tune</span>
        ) : (
          <span className="flex flex-col gap-0.5 py-1">
            {row.opens !== null && <Tune does="Opens with" tune={row.opens} />}
            {row.closes !== null && <Tune does="Closes with" tune={row.closes} />}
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
            <Button size="sm" aria-label={`Change ${row.name}`} onClick={onChange}>
              Change
            </Button>
            <Button
              size="sm"
              className="whitespace-nowrap"
              aria-label={row.archived ? `Bring ${row.name} back` : `Put ${row.name} away`}
              onClick={onAway}
            >
              {row.archived ? "Bring back" : "Put away"}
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

/** Where the breaks lie: every clock in use that has one, with its hour as a strip. */
function Clocks({ programme }: { programme: Programme }) {
  const { withBreaks, without } = clockSetups(programme);
  const said = withoutWords(without);
  return (
    <Panel
      title="Where the breaks lie"
      actions={<span className="text-text-muted">{counted(withBreaks.length, "clock", "clocks")}</span>}
      padded={false}
      className="min-w-0"
      aria-label="Where the breaks lie"
    >
      {withBreaks.length === 0 ? (
        <EmptyState title="No clock has a break yet">
          A break is a place in a clock, like the news and the slots for songs. Once a clock has one, its hours get ad
          breaks.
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
  return (
    <li className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0" aria-label={`The clock ${clock.name}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium wrap-anywhere">{clock.name}</span>
        <span className="text-text-muted">
          {clock.words} · {clock.plays}
        </span>
        {clock.archived && <Badge>Put away</Badge>}
        <Link to={CLOCKS} params={params} search={{ clock: clock.id }} className="ml-auto whitespace-nowrap">
          Open in Clocks
        </Link>
      </div>
      <HourBar parts={clock.parts} />
      <ol className="m-0 flex list-none flex-col gap-1 p-0" aria-label={`The breaks of ${clock.name}`}>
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

/** Who fills the breaks: Tinbox's own planner, and the other planners the station takes a file from. */
function Sources({ programme }: { programme: Programme }) {
  const rows = sourceRows(programme);
  return (
    <Panel title="Where spots come from" padded={false} className="min-w-0" aria-label="Where spots come from">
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
        A break type takes its spots from one place only, so the same ads are never planned twice.
      </p>
    </Panel>
  );
}
