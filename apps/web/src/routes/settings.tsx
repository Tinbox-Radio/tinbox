import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, createRoute } from "@tanstack/react-router";
import { Alert, Badge, Button, EmptyState, FormField, Mono, Panel, Tab, Tabs } from "@tinbox/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import type { OrgHome, Station } from "../api/orgs.ts";
import {
  changeBox,
  makeBox,
  newBoxCode,
  revokeBox,
  updateBoxSystem,
  type Box,
  type BoxWithCode,
} from "../api/system.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { boxesQuery, stationKey } from "../app/queries.ts";
import {
  actWords,
  actsOf,
  addWords,
  askWords,
  boxesWords,
  codeStanding,
  enrolSteps,
  listedBoxes,
  nameProblem,
  newSystemWords,
  setupWords,
  type Asked,
  type BoxAct,
  type CodedBox,
} from "../lib/box-words.ts";
import { whenWords } from "../lib/clock.ts";
import { say } from "../lib/language.ts";
import { roleWords, systemUpdateWords } from "../lib/system-words.ts";
import { useNow } from "../lib/use-now.ts";
import { LEAVE_IT, errorWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * A station's settings.
 *
 *   .../settings           its boxes: add one and get the code that enrols a machine as it,
 *                          rename it, say which one is on air, give a new code, take its
 *                          access away
 *   .../settings/streams   the public streams Tinbox listens to (`settings-streams.tsx`)
 *   .../settings/devices   the studio devices the box on air reads (`settings-devices.tsx`)
 *   .../settings/alerts    who is told about the station's alerts (`settings-alerts.tsx`)
 *   .../settings/people    who is in the organisation, and what they may do at its stations
 *                          (`settings-people.tsx`)
 *   .../settings/changes   who changed what, and when (`settings-changes.tsx`)
 *
 * Each page is for who holds what it needs at the station (`boxes.manage`,
 * `monitoring.manage`, `audit.view`); everybody else sees how things fare on the Devices screen. The people
 * are the organisation's (`org.manage`: its owners), and the same at every station. The API
 * decides what a change does; a page asks before each change that the station counts on. A
 * box's code is in the answer that made it and nowhere after, so the screen shows it until it
 * is put away and keeps it nowhere else.
 */
export const settingsRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "settings",
  component: Outlet,
});

export const settingsBoxesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/",
  component: BoxesScreen,
});

/** Who holds this at a station sets up its boxes. */
export const MANAGE_BOXES = "boxes.manage";
/** Who holds this at a station says what Tinbox watches there, and who hears of it. */
export const MANAGE_MONITORING = "monitoring.manage";

/** Who holds this in the organisation says who is in it, and what they may do at its stations. */
export const MANAGE_ORG = "org.manage";
/** Who holds this at a station reads who changed what there. */
export const VIEW_CHANGES = "audit.view";

/** Where a station's settings are, page by page. */
export const SETTINGS = "/o/$org/s/$station/settings";
export const SETTINGS_STREAMS = "/o/$org/s/$station/settings/streams";
export const SETTINGS_DEVICES = "/o/$org/s/$station/settings/devices";
export const SETTINGS_ALERTS = "/o/$org/s/$station/settings/alerts";
export const SETTINGS_PEOPLE = "/o/$org/s/$station/settings/people";
export const SETTINGS_CHANGES = "/o/$org/s/$station/settings/changes";

/** The first page stays the open one only at its own address: every other page lies below it. */
const ITSELF = { exact: true } as const;

/** The pages of the settings a person has, side by side. One page alone is no row of pages. */
function SettingsPages({ station, home }: { station: Station; home: OrgHome }) {
  const lang = useLang();
  const params = stationRoute.useParams();
  const boxes = station.permissions.includes(MANAGE_BOXES);
  const watching = station.permissions.includes(MANAGE_MONITORING);
  const people = home.permissions.includes(MANAGE_ORG);
  const changes = station.permissions.includes(VIEW_CHANGES);
  // What is watched is three pages; the boxes, the people and the changes are one each.
  if ((boxes ? 1 : 0) + (watching ? 3 : 0) + (people ? 1 : 0) + (changes ? 1 : 0) < 2) return null;
  return (
    <Tabs aria-label={say(lang, { en: "The pages of Settings", nl: "De pagina's van Instellingen" })}>
      {boxes && (
        <Tab asChild>
          <Link to={SETTINGS} params={params} activeOptions={ITSELF}>
            {say(lang, { en: "Boxes", nl: "Boxen" })}
          </Link>
        </Tab>
      )}
      {watching && (
        <>
          <Tab asChild>
            <Link to={SETTINGS_STREAMS} params={params}>
              {"Streams"}
            </Link>
          </Tab>
          <Tab asChild>
            <Link to={SETTINGS_DEVICES} params={params}>
              {say(lang, { en: "Studio devices", nl: "Studiotoestellen" })}
            </Link>
          </Tab>
          <Tab asChild>
            <Link to={SETTINGS_ALERTS} params={params}>
              {say(lang, { en: "Who is told", nl: "Wie verwittigd wordt" })}
            </Link>
          </Tab>
        </>
      )}
      {people && (
        <Tab asChild>
          <Link to={SETTINGS_PEOPLE} params={params}>
            {say(lang, { en: "People", nl: "Mensen" })}
          </Link>
        </Tab>
      )}
      {changes && (
        <Tab asChild>
          <Link to={SETTINGS_CHANGES} params={params}>
            {say(lang, { en: "Changes", nl: "Wijzigingen" })}
          </Link>
        </Tab>
      )}
    </Tabs>
  );
}

/** The way back to the settings' first page, as a step of the trail. */
export function SettingsStep() {
  const lang = useLang();
  const params = stationRoute.useParams();
  return (
    <Link to={SETTINGS} params={params}>
      {say(lang, { en: "Settings", nl: "Instellingen" })}
    </Link>
  );
}

/**
 * A page of the settings: the frame around it, the row of the pages the person has, and the
 * page itself for who holds what it needs. Everybody else is told whose it is: the page's own
 * words (`refused`), or that the settings are an admin's, with the way to the devices.
 */
export function SettingsScreen({
  needs,
  of = "station",
  page,
  refused,
  children,
}: {
  needs: string;
  /** Where `needs` is held: at the station, or in the organisation for what its stations share. */
  of?: "station" | "organisation";
  /** The page's own name in the trail; none for the first page. */
  page?: string;
  /** What who lacks `needs` is shown instead of the page. */
  refused?: ReactNode;
  children: (station: Station) => ReactNode;
}) {
  const lang = useLang();
  const station = useStation();
  const home = useOrgHome();
  const params = stationRoute.useParams();
  if (station === null) return <NotFound />;
  const steps =
    page === undefined ? [say(lang, { en: "Settings", nl: "Instellingen" })] : [<SettingsStep key="settings" />, page];
  const held = (of === "station" ? station.permissions : home.permissions).includes(needs);
  return (
    <StationScreen station={station} steps={steps}>
      <SettingsPages station={station} home={home} />
      {held ? (
        children(station)
      ) : refused !== undefined ? (
        refused
      ) : (
        <Panel>
          <EmptyState
            title={say(lang, { en: "The settings are an admin's", nl: "De instellingen zijn voor beheerders" })}
            action={
              <Button asChild>
                <Link to="/o/$org/s/$station/devices" params={params}>
                  {say(lang, { en: "Open the devices", nl: "Naar de toestellen" })}
                </Link>
              </Button>
            }
          >
            {say(lang, {
              en: "Setting up what a station runs on is for its admins. How its boxes, streams and devices fare shows to everybody at the station, on the Devices screen.",
              nl: "Instellen waarop een zender draait, is voor de beheerders. Hoe de boxen, streams en studiotoestellen het doen, ziet iedereen van de zender op het scherm Toestellen.",
            })}
          </EmptyState>
        </Panel>
      )}
    </StationScreen>
  );
}

/** A code that was just made, for as long as the screen shows it, with its box as it was then. */
interface Given {
  box: CodedBox;
  code: string;
}

const givenOf = (made: BoxWithCode): Given => ({ box: made.box, code: made.code });

function BoxesScreen() {
  return <SettingsScreen needs={MANAGE_BOXES}>{(station) => <Boxes station={station} />}</SettingsScreen>;
}

function Boxes({ station }: { station: Station }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const now = useNow(30_000);
  const [given, setGiven] = useState<Given | null>(null);
  const asked = useQuery(boxesQuery(api, home.org.id, station.id));
  const boxes = asked.data;
  if (boxes === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error, lang)} />
    ) : (
      <p className="m-0 text-text-muted">{say(lang, { en: "Reading the boxes…", nl: "We lezen de boxen…" })}</p>
    );
  }
  return (
    <>
      {asked.isError && (
        <Alert
          tone="warning"
          title={say(lang, {
            en: "The boxes could not be read just now",
            nl: "De boxen konden nu niet gelezen worden",
          })}
        >
          {say(lang, {
            en: "What shows here may have changed since.",
            nl: "Wat hier staat, kan sindsdien veranderd zijn.",
          })}{" "}
          {errorWords(asked.error, lang)}
        </Alert>
      )}
      {given !== null && (
        <CodeGiven
          given={given}
          standing={codeStanding(
            given.box,
            boxes.find((box) => box.id === given.box.id),
          )}
          timeZone={station.timezone}
          now={now}
          onDone={() => setGiven(null)}
        />
      )}
      <Panel
        title={say(lang, { en: "Boxes", nl: "Boxen" })}
        actions={
          boxes.length === 0 ? null : <span className="text-label text-text-muted">{boxesWords(boxes, lang)}</span>
        }
        padded={false}
        aria-label={say(lang, { en: "Boxes", nl: "Boxen" })}
      >
        {boxes.length === 0 ? (
          <EmptyState title={say(lang, { en: "No box yet", nl: "Nog geen box" })}>
            {say(lang, {
              en: "A box is the machine at the station that plays what is planned here, also when the line is down. Add one below, then enrol the machine with the code it gets.",
              nl: "Een box is de machine bij de zender die speelt wat hier gepland is, ook als de lijn plat ligt. Voeg er hieronder een toe en meld de machine dan aan met de code die ze krijgt.",
            })}
          </EmptyState>
        ) : (
          <ul
            className="m-0 flex list-none flex-col p-0"
            aria-label={say(lang, { en: "The station's boxes", nl: "De boxen van de zender" })}
          >
            {listedBoxes(boxes).map((box) => (
              <BoxEntry key={box.id} station={station} box={box} boxes={boxes} now={now} onCode={setGiven} />
            ))}
          </ul>
        )}
      </Panel>
      <AddBox station={station} boxes={boxes} onCode={setGiven} />
    </>
  );
}

/** After a change to a station's settings, everything read about the station is asked again. */
export function useStationChanged(station: Station): () => Promise<void> {
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: stationKey(home.org.id, station.id) });
}

/**
 * The code that enrols a machine, shown once, with what to do with it. Once a machine has used
 * it the panel says so, which is how the person at the machine knows it worked; a code that is
 * no longer good is not shown as if it were.
 */
function CodeGiven({
  given,
  standing,
  timeZone,
  now,
  onDone,
}: {
  given: Given;
  standing: ReturnType<typeof codeStanding>;
  timeZone: string;
  now: Date;
  onDone: () => void;
}) {
  const lang = useLang();
  const { name, codeExpiresAt } = given.box;
  const until = codeExpiresAt === null ? null : whenWords(new Date(codeExpiresAt), timeZone, now, lang);
  return (
    <Panel
      title={say(lang, { en: `The code for ${name}`, nl: `De code voor ${name}` })}
      actions={
        <Button size="sm" onClick={onDone}>
          {standing === "out"
            ? say(lang, { en: "I have it", nl: "Ik heb ze" })
            : say(lang, { en: "Close", nl: "Sluiten" })}
        </Button>
      }
      aria-label={say(lang, { en: "The code", nl: "De code" })}
    >
      {standing === "used" ? (
        <Alert
          tone="ok"
          title={say(lang, {
            en: `A machine has enrolled as ${name}`,
            nl: `Een machine heeft zich aangemeld als ${name}`,
          })}
        >
          {say(lang, {
            en: "The code is used up. How the box fares shows on the Devices screen from its first report on.",
            nl: "De code is gebruikt. Hoe de box het doet, staat op het scherm Toestellen vanaf zijn eerste melding.",
          })}
        </Alert>
      ) : standing === "over" ? (
        <Alert tone="warning" title={say(lang, { en: "This code no longer works", nl: "Deze code werkt niet meer" })}>
          {say(lang, {
            en: "It ran out, another code was made since, or the box's access was taken away. A box that still needs a machine gets a new code below.",
            nl: "Ze is verlopen, er is sindsdien een andere code gemaakt, of de toegang van de box werd ingetrokken. Een box die nog een machine nodig heeft, krijgt hieronder een nieuwe code.",
          })}
        </Alert>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="m-0">
            <Mono className="text-display" aria-label={say(lang, { en: "Enrolment code", nl: "Aanmeldcode" })}>
              {given.code}
            </Mono>
          </p>
          <p className="m-0 text-text-secondary">
            It works once{until === null ? "" : say(lang, { en: `, until ${until}`, nl: `, tot ${until}` })}, and it
            shows only now: Tinbox keeps no copy of it. A code that got lost is replaced by a new one.
          </p>
          <div className="flex flex-col gap-2">
            <ol
              className="m-0 flex list-decimal flex-col gap-1 pl-5"
              aria-label={say(lang, { en: "What to do with the code", nl: "Wat je met de code doet" })}
            >
              {enrolSteps(name, lang).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="m-0 text-text-secondary">
              {say(lang, {
                en: "A machine that asks where its Tinbox is wants this address:",
                nl: "Een machine die vraagt waar haar Tinbox is, wil dit adres:",
              })}
            </p>
            <p className="m-0 rounded-control bg-subtle p-3">
              <Mono className="wrap-anywhere">{window.location.origin}</Mono>
            </p>
          </div>
        </div>
      )}
    </Panel>
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1">{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-text-secondary">{label}</dt>
      <dd className="m-0 min-w-0 wrap-anywhere">{children}</dd>
    </>
  );
}

type Change = { act: "rename"; name: string } | { act: Exclude<BoxAct, "rename"> };

/** One box: how it stands, and what may be done to it. One thing is open at a time. */
function BoxEntry({
  station,
  box,
  boxes,
  now,
  onCode,
}: {
  station: Station;
  box: Box;
  boxes: readonly Box[];
  now: Date;
  onCode: (given: Given) => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useStationChanged(station);
  const [open, setOpen] = useState<BoxAct | null>(null);
  const change = useMutation({
    // The code goes to the screen from here: what a change leaves behind never holds one.
    mutationFn: async (what: Change): Promise<Box> => {
      const at = [api, home.org.id, station.id, box.id] as const;
      if (what.act === "rename") return changeBox(...at, { name: what.name });
      if (what.act === "on_air" || what.act === "standby") return changeBox(...at, { role: what.act });
      if (what.act === "revoke") return revokeBox(...at);
      if (what.act === "system") return updateBoxSystem(...at);
      const made = await newBoxCode(...at);
      onCode(givenOf(made));
      return made.box;
    },
    onSuccess: async () => {
      await changed();
      setOpen(null);
    },
  });
  const setup = setupWords(box, station.timezone, now, lang);
  const at = (moment: string | null): string | null =>
    moment === null ? null : whenWords(new Date(moment), station.timezone, now, lang);
  const acts = actsOf(box);
  const newSystem = newSystemWords(box, station.timezone, now, lang);
  const update = systemUpdateWords(box, now, lang);
  const gone = box.state === "revoked";
  const start = (act: BoxAct) => {
    change.reset();
    setOpen(act);
  };
  return (
    <li className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0" aria-label={box.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className={`m-0 text-body font-semibold wrap-anywhere${gone ? " text-text-muted" : ""}`}>{box.name}</h3>
          {!gone && <Badge tone={box.role === "on_air" ? "selected" : "neutral"}>{roleWords(box.role, lang)}</Badge>}
          <Badge tone={setup.tone}>{setup.badge}</Badge>
        </div>
        {open === null && acts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {acts.map((act) => (
              <Button key={act} size="sm" onClick={() => start(act)}>
                {actWords(act, lang)}
              </Button>
            ))}
          </div>
        )}
      </div>
      {setup.said !== null && <p className="m-0 text-text-secondary">{setup.said}</p>}
      {!gone && (
        <Facts>
          <Fact label={say(lang, { en: "Last heard", nl: "Laatst gehoord" })}>
            {at(box.lastSeenAt) ?? <span className="text-text-muted">{say(lang, { en: "Never", nl: "Nooit" })}</span>}
          </Fact>
          <Fact label={say(lang, { en: "Machine enrolled", nl: "Machine aangemeld" })}>
            {at(box.enrolledAt) ?? (
              <span className="text-text-muted">{say(lang, { en: "Not yet", nl: "Nog niet" })}</span>
            )}
          </Fact>
          {box.agentVersion !== null && (
            <Fact label={"Software"}>
              <Mono>{box.agentVersion}</Mono>
            </Fact>
          )}
          {box.systemVersion !== null && (
            <Fact label={say(lang, { en: "System", nl: "Systeem" })}>
              <Mono>{box.systemVersion}</Mono>
            </Fact>
          )}
          {newSystem !== null && <Fact label={say(lang, { en: "New system", nl: "Nieuw systeem" })}>{newSystem}</Fact>}
          {update !== null && <Fact label={"Update"}>{update}</Fact>}
        </Facts>
      )}
      {gone && box.revokedAt !== null && (
        <Facts>
          <Fact label={say(lang, { en: "Taken away", nl: "Ingetrokken" })}>{at(box.revokedAt)}</Fact>
        </Facts>
      )}
      {open === "rename" && (
        <Rename
          box={box}
          busy={change.isPending}
          onSave={(name) => change.mutate({ act: "rename", name })}
          onLeave={() => setOpen(null)}
        />
      )}
      {open !== null && open !== "rename" && (
        <Ask
          asked={askWords(open, box, boxes, lang)}
          busy={change.isPending}
          onYes={() => change.mutate({ act: open })}
          onNo={() => setOpen(null)}
        />
      )}
      {change.isError && <Alert tone="error" title={errorWords(change.error, lang)} />}
    </li>
  );
}

/** What is asked before a change the station counts on, inside the entry of what it changes. */
export function Ask({
  asked,
  busy,
  onYes,
  onNo,
}: {
  asked: Asked;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const lang = useLang();
  return (
    <section
      className="flex flex-wrap items-end justify-between gap-3 rounded-control bg-subtle p-3"
      aria-label={asked.question}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="m-0 font-semibold">{asked.question}</p>
        <p className="m-0 text-text-secondary">{asked.said}</p>
      </div>
      <div className="flex gap-2">
        <Button variant="primary" size="sm" disabled={busy} onClick={onYes}>
          {busy ? asked.doing : asked.yes}
        </Button>
        <Button size="sm" disabled={busy} onClick={onNo}>
          {say(lang, LEAVE_IT)}
        </Button>
      </div>
    </section>
  );
}

/** Another name for a box. */
function Rename({
  box,
  busy,
  onSave,
  onLeave,
}: {
  box: Box;
  busy: boolean;
  onSave: (name: string) => void;
  onLeave: () => void;
}) {
  const lang = useLang();
  const [name, setName] = useState(box.name);
  const [tried, setTried] = useState(false);
  const problem = nameProblem(name, lang);
  const save = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem !== null) return;
    if (name.trim() === box.name) onLeave();
    else onSave(name.trim());
  };
  return (
    <form className="flex flex-wrap items-end gap-3 rounded-control bg-subtle p-3" onSubmit={save} noValidate>
      <FormField
        className="min-w-0 grow basis-64"
        label={say(lang, { en: `Another name for ${box.name}`, nl: `Een andere naam voor ${box.name}` })}
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={tried ? problem : null}
        autoComplete="off"
      />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {busy ? "Saving…" : say(lang, { en: "Save the name", nl: "Naam bewaren" })}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={onLeave}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}

/** A new box: a name is all it takes. Its code shows once it is made. */
function AddBox({
  station,
  boxes,
  onCode,
}: {
  station: Station;
  boxes: readonly Box[];
  onCode: (given: Given) => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useStationChanged(station);
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const add = useMutation({
    mutationFn: async (called: string): Promise<Box> => {
      const made = await makeBox(api, home.org.id, station.id, called);
      onCode(givenOf(made));
      return made.box;
    },
    onSuccess: async () => {
      await changed();
      setName("");
      setTried(false);
    },
  });
  const problem = nameProblem(name, lang);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem === null) add.mutate(name.trim());
  };
  return (
    <Panel
      title={say(lang, { en: "Add a box", nl: "Een box toevoegen" })}
      aria-label={say(lang, { en: "Add a box", nl: "Een box toevoegen" })}
    >
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <p className="m-0 text-text-secondary">{addWords(boxes, lang)}</p>
        <div className="flex flex-wrap items-start gap-3">
          <FormField
            className="min-w-0 grow basis-64"
            label={say(lang, { en: "Name", nl: "Naam" })}
            hint={say(lang, {
              en: "After where the machine stands, such as Studio rack or Mast.",
              nl: "Naar waar de machine staat, zoals Studiorek of Mast.",
            })}
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={tried ? problem : null}
            autoComplete="off"
          />
        </div>
        {add.isError && <Alert tone="error" title={errorWords(add.error, lang)} />}
        <div>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {add.isPending ? "Adding…" : say(lang, { en: "Add the box", nl: "Box toevoegen" })}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
