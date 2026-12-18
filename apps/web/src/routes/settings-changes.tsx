import { useQuery } from "@tanstack/react-query";
import { Link, createRoute, useNavigate } from "@tanstack/react-router";
import {
  Alert,
  Button,
  Cell,
  EmptyState,
  HeadCell,
  Mono,
  Panel,
  Row,
  SegmentedControl,
  SelectField,
  Table,
} from "@tinbox/ui";
import { Fragment, useState, type ReactNode } from "react";
import { z } from "zod";
import type { Station } from "../api/orgs.ts";
import type { Trail, TrailEntry } from "../api/trail.ts";
import { useApi } from "../app/context.tsx";
import { trailQuery } from "../app/queries.ts";
import {
  recordTitle,
  changesOf,
  everyoneOf,
  keptWords,
  kindChoices,
  moreWords,
  nothingWords,
  shownWords,
  thingSaid,
  trailAddressOf,
  trailAsk,
  trailAskedOf,
  narrowWords,
  trailMoment,
  whatWords,
  whereWords,
  whoWords,
  type Telling,
  type TrailAsked,
} from "../lib/trail-words.ts";
import { errorWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { MANAGE_ORG, SETTINGS_CHANGES, SettingsScreen, VIEW_CHANGES, settingsRoute } from "./settings.tsx";
import { stationRoute } from "./station.tsx";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";

/**
 * Who changed what, and when: the audit trail of the station, the newest change first, for the
 * station's admins. The organisation's owners also read the trail of the whole organisation
 * here: every station's changes, and those to what the stations share (the library, the
 * clients and campaigns, the people).
 *
 * The API keeps the trail and names what its entries point at; this page asks it what the
 * address says and puts words to each entry (`src/lib/trail-words.ts`). It only reads: nothing
 * in a trail is ever changed or taken out.
 */

/** The address says what is asked: `?of=organisation&kind=schedule&by=…&thing=…&before=412`. */
const Search = z.object({
  of: z.string().optional().catch(undefined),
  kind: z.string().optional().catch(undefined),
  // An id that is all digits arrives as a number.
  by: z.union([z.string(), z.number()]).optional().catch(undefined),
  thing: z.union([z.string(), z.number()]).optional().catch(undefined),
  before: z.union([z.string(), z.number()]).optional().catch(undefined),
});

export const settingsChangesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "changes",
  validateSearch: (search) => Search.parse(search),
  component: ChangesScreen,
});

function ChangesScreen() {
  const lang = useLang();
  return (
    <SettingsScreen
      needs={VIEW_CHANGES}
      page={say(lang, { en: "Changes", nl: "Wijzigingen" })}
      refused={
        <Panel>
          <EmptyState
            title={say(lang, { en: "The changes are an admin's", nl: "De wijzigingen zijn voor beheerders" })}
          >
            {say(lang, {
              en: "Who changed what at a station, and when, is for the station's admins to read.",
              nl: "Wie wat wijzigde bij een zender, en wanneer, is voor de beheerders van de zender.",
            })}
          </EmptyState>
        </Panel>
      }
    >
      {(station) => <Changes station={station} />}
    </SettingsScreen>
  );
}

/**
 * The columns a narrow box has no room for: who, when and where then stand under what was
 * done, until the table's own box (a `@container`) is wide enough for them.
 */
const WIDE = "hidden @2xl:table-cell";

const HERE = "station";
const EVERYWHERE = "organisation";
const EVERY_KIND = "";

function Changes({ station }: { station: Station }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const navigate = useNavigate();
  const owner = home.permissions.includes(MANAGE_ORG);
  const asked = trailAskedOf(settingsChangesRoute.useSearch(), owner);
  const trail = useQuery(trailQuery(api, home.org.id, asked.all ? null : station.id, trailAsk(asked)));
  /** Another question starts at the newest change; what it cannot be kept to is left out. */
  const ask = (change: Partial<TrailAsked>) =>
    void navigate({
      to: SETTINGS_CHANGES,
      params,
      search: trailAddressOf(trailAskedOf(trailAddressOf({ ...asked, before: null, ...change }), owner)),
    });

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        {owner && (
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              aria-label={say(lang, { en: "Whose changes", nl: "Wiens wijzigingen" })}
              value={asked.all ? EVERYWHERE : HERE}
              onValueChange={(of) => ask({ all: of === EVERYWHERE })}
              options={[
                { value: HERE, label: <span className="whitespace-nowrap">{station.name}</span> },
                { value: EVERYWHERE, label: <span className="whitespace-nowrap">All of {home.org.name}</span> },
              ]}
            />
          </div>
        )}
        <SelectField
          label={say(lang, { en: "Changes to", nl: "Wijzigingen aan" })}
          className="w-72 max-w-full"
          value={asked.kind ?? EVERY_KIND}
          onChange={(event) => ask({ kind: event.target.value === EVERY_KIND ? null : event.target.value })}
        >
          <option value={EVERY_KIND}>{say(lang, { en: "Everything", nl: "Alles" })}</option>
          {kindChoices(asked.all).map((kind) => (
            <option key={kind.id} value={kind.id}>
              {say(lang, kind.label)}
            </option>
          ))}
        </SelectField>
      </div>
      <Entries
        // Another question is another list: nothing of the one before stays open.
        key={JSON.stringify(trailAddressOf(asked))}
        asked={asked}
        station={station}
        trail={trail.data}
        error={trail.error}
        // The answer on the screen is still the one to the question before.
        waiting={trail.isPlaceholderData}
      />
    </>
  );
}

/** The changes of this page of the trail, each opening what exactly is different. */
function Entries({
  asked,
  station,
  trail,
  error,
  waiting,
}: {
  asked: TrailAsked;
  station: Station;
  trail: Trail | undefined;
  error: Error | null;
  waiting: boolean;
}) {
  const lang = useLang();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  const [open, setOpen] = useState<string | null>(null);
  const title = asked.all
    ? say(lang, { en: `Changes in ${home.org.name}`, nl: `Wijzigingen in ${home.org.name}` })
    : say(lang, { en: `Changes at ${station.name}`, nl: `Wijzigingen bij ${station.name}` });
  if (trail === undefined) {
    return (
      <Panel title={title} className="min-w-0">
        {error === null ? (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the changes…", nl: "We lezen de wijzigingen…" })}
          </p>
        ) : (
          <Alert tone="error" title={errorWords(error, lang)} />
        )}
      </Panel>
    );
  }
  const telling: Telling = { names: trail.names, timeZone: station.timezone, lang };
  const kept = keptWords(asked, trail, lang);
  const nothing = trail.entries.length === 0 ? nothingWords(asked, lang) : null;
  const columns = asked.all ? 5 : 4;
  return (
    <>
      {kept !== null && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span>{kept}</span>
          <Button asChild size="sm" variant="ghost">
            <Link to={SETTINGS_CHANGES} params={params} search={trailAddressOf(everyoneOf(asked))}>
              {say(lang, { en: "Show everyone's changes", nl: "Ieders wijzigingen tonen" })}
            </Link>
          </Button>
        </p>
      )}
      <Panel
        title={title}
        padded={false}
        className="min-w-0"
        aria-label={say(lang, { en: "The changes", nl: "De wijzigingen" })}
        aria-busy={waiting}
      >
        {error !== null && (
          <div className="border-b border-line p-4">
            <Alert
              tone="warning"
              title={say(lang, {
                en: "The changes could not be read just now",
                nl: "De wijzigingen konden nu niet gelezen worden",
              })}
            >
              What shows here may be behind. {errorWords(error, lang)}
            </Alert>
          </div>
        )}
        {nothing !== null ? (
          <EmptyState
            title={nothing.title}
            action={
              nothing.go !== null ? (
                <Button asChild>
                  <Link to={SETTINGS_CHANGES} params={params} search={trailAddressOf(nothing.go.asked)}>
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
            <div className="@container relative overflow-x-auto">
              <Table
                aria-label={say(lang, {
                  en: "Who changed what, the newest first",
                  nl: "Wie wat wijzigde, de nieuwste eerst",
                })}
              >
                <thead>
                  <tr>
                    <HeadCell className={WIDE}>{say(lang, { en: "When", nl: "Wanneer" })}</HeadCell>
                    <HeadCell className={WIDE}>{say(lang, { en: "Who", nl: "Wie" })}</HeadCell>
                    <HeadCell>{say(lang, { en: "What", nl: "Wat" })}</HeadCell>
                    {asked.all && <HeadCell className={WIDE}>{say(lang, { en: "Where", nl: "Waar" })}</HeadCell>}
                    <HeadCell>
                      <span className="sr-only">{say(lang, { en: "What exactly", nl: "Wat precies" })}</span>
                    </HeadCell>
                  </tr>
                </thead>
                <tbody>
                  {trail.entries.map((entry) => {
                    const what = whatWords(entry, telling);
                    const who = whoWords(entry, lang);
                    const when = trailMoment(entry, telling.timeZone, lang);
                    const where = asked.all ? whereWords(entry, trail.names, lang) : null;
                    const shown = open === entry.id;
                    return (
                      <Fragment key={entry.id}>
                        <Row>
                          <Cell className={`${WIDE} whitespace-nowrap`}>{when}</Cell>
                          <Cell className={WIDE}>{who}</Cell>
                          <Cell>
                            <span className="flex min-w-0 flex-col wrap-anywhere">
                              <span>{what}</span>
                              <span className="text-label font-normal text-text-muted @2xl:hidden">
                                {narrowWords(who, when, where)}
                              </span>
                            </span>
                          </Cell>
                          {where !== null && <Cell className={WIDE}>{where}</Cell>}
                          <Cell align="right">
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-expanded={shown}
                              aria-label={`Details: ${what}`}
                              onClick={() => setOpen(shown ? null : entry.id)}
                            >
                              {"Details"}
                            </Button>
                          </Cell>
                        </Row>
                        {shown && (
                          <Row>
                            <Cell colSpan={columns} className="bg-subtle p-0">
                              <div className="sticky left-0 max-w-[100cqw]">
                                <OneChange
                                  entry={entry}
                                  what={what}
                                  telling={telling}
                                  asked={asked}
                                  onClose={() => setOpen(null)}
                                />
                              </div>
                            </Cell>
                          </Row>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
              <Mono className="text-text-muted">
                {shownWords(trail, asked, lang)}
                {asked.all &&
                  say(lang, {
                    en: `, times on ${station.name}'s clock`,
                    nl: `, tijden volgens de klok van ${station.name}`,
                  })}
              </Mono>
              {(asked.before !== null || trail.next !== null) && (
                <nav aria-label={say(lang, { en: "Pages", nl: "Pagina's" })} className="flex gap-2">
                  <PageButton asked={asked.before === null ? null : { ...asked, before: null }}>
                    {say(lang, { en: "Newest", nl: "Nieuwste" })}
                  </PageButton>
                  <PageButton asked={trail.next === null ? null : { ...asked, before: trail.next }}>
                    {say(lang, { en: "Older", nl: "Ouder" })}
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

/** What exactly one change did: its differences field by field, and the ways on from it. */
function OneChange({
  entry,
  what,
  telling,
  asked,
  onClose,
}: {
  entry: TrailEntry;
  what: string;
  telling: Telling;
  asked: TrailAsked;
  onClose: () => void;
}) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const record = changesOf(entry, telling);
  const more = moreWords(record.more, lang);
  return (
    <section className="flex max-w-170 flex-col gap-4 p-4" aria-label={`What changed: ${what}`}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="m-0 text-body font-semibold">{recordTitle(record.of, lang)}</h3>
        <Button size="sm" onClick={onClose}>
          {say(lang, { en: "Close", nl: "Sluiten" })}
        </Button>
      </div>
      {record.changes.length > 0 && (
        <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2">
          {record.changes.map((change) => (
            <Fragment key={change.label}>
              <dt className="text-text-secondary">{change.label}</dt>
              <dd className="m-0 flex min-w-0 flex-col wrap-anywhere">
                <span>{change.is ?? change.was}</span>
                {record.of === "changed" && change.was !== null && (
                  <span className="text-label font-normal text-text-muted">was {change.was}</span>
                )}
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
      {more !== null && <p className="m-0 text-text-secondary">{more}</p>}
      <p className="m-0 flex flex-wrap gap-2">
        {asked.thing !== entry.entityId && (
          <Button asChild size="sm">
            <Link
              to={SETTINGS_CHANGES}
              params={params}
              search={trailAddressOf({ ...asked, thing: entry.entityId, before: null })}
            >
              {say(lang, {
                en: `All changes to ${thingSaid(entry, lang)}`,
                nl: `Alle wijzigingen aan ${thingSaid(entry, lang)}`,
              })}
            </Link>
          </Button>
        )}
        {asked.by !== entry.actorId && (
          <Button asChild size="sm">
            <Link
              to={SETTINGS_CHANGES}
              params={params}
              search={trailAddressOf({ ...asked, by: entry.actorId, before: null })}
            >
              {say(lang, {
                en: `Only what ${whoWords(entry, lang)} did`,
                nl: `Alleen wat ${whoWords(entry, lang)} deed`,
              })}
            </Link>
          </Button>
        )}
      </p>
    </section>
  );
}

/** The way to another page of the trail; a button that does nothing where there is none. */
function PageButton({ asked, children }: { asked: TrailAsked | null; children: ReactNode }) {
  const params = stationRoute.useParams();
  if (asked === null) {
    return (
      <Button size="sm" disabled>
        {children}
      </Button>
    );
  }
  return (
    <Button asChild size="sm">
      <Link to={SETTINGS_CHANGES} params={params} search={trailAddressOf(asked)}>
        {children}
      </Link>
    </Button>
  );
}
