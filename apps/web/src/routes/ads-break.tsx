import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Cell, ContentMark, HeadCell, Mono, Panel, Row, SelectField, Table } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import {
  changePlacement,
  placeSpot,
  takeOutPlacement,
  type AdBreak,
  type Breaks,
  type NewPlacement,
  type PlacedSpot,
  type PlacementChange,
} from "../api/ads.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { adsBookQuery } from "../app/queries.ts";
import {
  breakHeading,
  breakNotes,
  filledWords,
  roomWords,
  spotLines,
  spotName,
  standingWords,
  type BreakColumn,
  type Chosen,
  type SpotLine,
} from "../lib/ad-words.ts";
import { PLAN_ADS } from "../lib/campaign-form-words.ts";
import { say } from "../lib/language.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import {
  actsOf,
  addSaying,
  addWords,
  blankPlacement,
  breakId,
  campaignHint,
  campaignsFor,
  hasPlace,
  isOpen,
  lockWords,
  moveOf,
  moveProblem,
  moveSaying,
  moveTargets,
  moveWords,
  newPlacementOf,
  noCampaign,
  placeChoices,
  placedItemOf,
  placementProblem,
  placingNote,
  playNote,
  spotSaid,
  takeOutAsked,
  typedMoveOf,
  unlockAsked,
  withItem,
  withTarget,
  type SpotActs,
  type TypedPlacement,
} from "../lib/placement-words.ts";
import { counted, errorWords } from "../lib/words.ts";
import { useProgrammeChanged } from "./clock-form.tsx";
import { ItemPicker } from "./item-picker.tsx";
import { useOrgHome } from "./org.tsx";
import { Ask } from "./settings.tsx";

/** What is open in a break: the form that adds a spot, the one that moves a spot, or a question about one. */
type Open = { what: "add" } | { what: "move" | "unlock" | "out"; id: string } | null;

/** What a spot's buttons do. */
interface SpotDoes {
  acts: SpotActs;
  said: string;
  busy: boolean;
  onMove: () => void;
  onLock: () => void;
  onOut: () => void;
}

/**
 * One break: where it stands, how full it is, what to look at, and its spots in the order they
 * play. Who plans the station's ads (`ads.plan`) changes a break whose hour has not started and
 * that Tinbox plans: a spot is added by hand, moved to another place or another break of the
 * day, a campaign's play locked or let go, a spot that was placed by hand taken out. One of
 * those is open at a time, the forms in place of the spots; nobody else is shown a button. The
 * words and rules are in `src/lib/placement-words.ts`.
 */
export function OneBreak({
  chosen,
  view,
  columns,
  seesClients,
  station,
  onShow,
}: {
  chosen: Chosen;
  view: Breaks;
  columns: readonly BreakColumn[];
  seesClients: boolean;
  station: Station;
  /** Shows another break of the day: the one a spot went to. */
  onShow: (of: AdBreak) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  const lang = useLang();
  const [open, setOpen] = useState<Open>(null);
  const change = useMutation({
    mutationFn: async (asked: { id: string; locked: boolean } | { id: string; out: true }): Promise<void> => {
      if ("out" in asked) await takeOutPlacement(api, home.org.id, station.id, asked.id);
      else await changePlacement(api, home.org.id, station.id, asked.id, { locked: asked.locked });
    },
    onSuccess: async () => {
      await changed();
      setOpen(null);
    },
  });
  const start = (what: Open) => {
    change.reset();
    setOpen(what);
  };

  const of = chosen.cell.of;
  const heading = breakHeading(chosen, station.timezone);
  const type = view.breakTypes[of.breakTypeId];
  const opens = type?.opensWith ?? null;
  const closes = type?.closesWith ?? null;
  const lines = spotLines(of, view, station.timezone, lang);
  const notes = breakNotes(of, view, lang);
  const free = roomWords(of, lang);
  const source = of.sourceId === null ? undefined : view.sources[of.sourceId];
  const may = station.permissions.includes(PLAN_ADS) && isOpen(of);
  // A spot that went while its form or its question was open has neither any more.
  const held = may && open !== null && "id" in open ? of.spots.find((spot) => spot.id === open.id) : undefined;
  const heldSaid = (spot: PlacedSpot): string => {
    const line = lines.find((one) => one.id === spot.id);
    return line === undefined ? spotName(spot, view, lang) : spotSaid(line, lines, lang);
  };
  const adding = may && open?.what === "add";
  const moving = open?.what === "move" ? held : undefined;
  const unlocking = open?.what === "unlock" ? held : undefined;
  const takingOut = open?.what === "out" ? held : undefined;
  const asked =
    unlocking !== undefined
      ? unlockAsked(unlocking, heldSaid(unlocking), station.timezone, lang)
      : takingOut !== undefined
        ? takeOutAsked(heldSaid(takingOut), lang)
        : null;
  const does = (spot: PlacedSpot, said: string): SpotDoes => ({
    acts: actsOf(spot, of, view),
    said,
    busy: change.isPending,
    onMove: () => start({ what: "move", id: spot.id }),
    onLock: () => {
      // A play that stands in its own hour is locked and let go without a question.
      if (spot.locked && unlockAsked(spot, said, station.timezone, lang) !== null) {
        start({ what: "unlock", id: spot.id });
        return;
      }
      start(null);
      change.mutate({ id: spot.id, locked: !spot.locked });
    },
    onOut: () => start({ what: "out", id: spot.id }),
  });
  return (
    <Panel
      title={heading}
      actions={
        of.sourceId !== null ? (
          <Badge>
            {say(lang, {
              en: `Filled by ${source?.name ?? "an ad source"}`,
              nl: `Gevuld door ${source?.name ?? "een reclamebron"}`,
            })}
          </Badge>
        ) : may && hasPlace(of) && !adding && moving === undefined ? (
          <Button size="sm" onClick={() => start({ what: "add" })}>
            {say(lang, { en: "Add a spot", nl: "Een spot toevoegen" })}
          </Button>
        ) : undefined
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: `The ad break of ${heading}`, nl: `Het reclameblok van ${heading}` })}
    >
      <div className="flex flex-col gap-1 border-b border-line px-4 py-3">
        <span>{standingWords(of, station.timezone, lang)}</span>
        <span className="text-text-secondary">
          {filledWords(of, lang)}
          {free !== null && <> · {free}</>}
        </span>
        {of.lengthMs > 0 && (
          <span className="text-label font-normal text-text-muted">
            {say(lang, { en: "On air for", nl: "Op antenne gedurende" })} {lengthWords(of.lengthMs)}
            {opens !== null || closes !== null
              ? say(lang, { en: ", with the tunes around its spots", nl: ", met de tunes rond de spots" })
              : ""}
          </span>
        )}
      </div>
      {notes.length > 0 && (
        <div className="border-b border-line p-4">
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: `${counted(notes.length, "thing", "things")} to look at in this ad break`,
              nl: `${counted(notes.length, "punt", "punten")} na te kijken in dit reclameblok`,
            })}
          >
            <ul
              className="m-0 flex list-disc flex-col gap-1 pl-4"
              aria-label={say(lang, { en: "To look at in this ad break", nl: "Na te kijken in dit reclameblok" })}
            >
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {adding ? (
        <AddSpot
          of={of}
          view={view}
          heading={heading}
          station={station}
          seesClients={seesClients}
          onDone={() => start(null)}
        />
      ) : moving !== undefined ? (
        <MoveSpot
          key={moving.id}
          spot={moving}
          said={heldSaid(moving)}
          of={of}
          view={view}
          columns={columns}
          station={station}
          onDone={(went) => {
            start(null);
            if (went !== undefined) onShow(went);
          }}
        />
      ) : (
        <>
          {asked !== null && held !== undefined && (
            <div className="border-b border-line p-4">
              <Ask
                asked={asked}
                busy={change.isPending}
                onYes={() =>
                  change.mutate(takingOut === undefined ? { id: held.id, locked: false } : { id: held.id, out: true })
                }
                onNo={() => start(null)}
              />
            </div>
          )}
          {change.isError && (
            <div className="border-b border-line p-4">
              <Alert tone="error" title={errorWords(change.error, lang)} />
            </div>
          )}
          {lines.length === 0 ? (
            <p className="m-0 px-4 py-6 text-text-muted">
              {of.waiting
                ? say(lang, {
                    en: "Its spots come with the file of the day.",
                    nl: "De spots komen met het bestand van de dag.",
                  })
                : say(lang, {
                    en: "No spot stands in this ad break, so it does not play: the music goes on.",
                    nl: "Er staat geen spot in dit reclameblok, dus het speelt niet: de muziek gaat door.",
                  })}
            </p>
          ) : (
            <>
              <div className="relative overflow-x-auto">
                <Table aria-label={say(lang, { en: `The spots of ${heading}`, nl: `De spots van ${heading}` })}>
                  <thead>
                    <tr>
                      <HeadCell>{say(lang, { en: "What plays", nl: "Wat speelt" })}</HeadCell>
                      <HeadCell align="right">{say(lang, { en: "Length", nl: "Lengte" })}</HeadCell>
                    </tr>
                  </thead>
                  <tbody>
                    {opens !== null && (
                      <Tune
                        said={say(lang, { en: "Opens the ad break", nl: "Opent het reclameblok" })}
                        tune={opens}
                      />
                    )}
                    {lines.map((line, index) => {
                      const spot = of.spots[index];
                      return (
                        <SpotRow
                          key={line.id}
                          line={line}
                          seesClients={seesClients}
                          {...(may && spot !== undefined ? { does: does(spot, spotSaid(line, lines, lang)) } : {})}
                        />
                      );
                    })}
                    {closes !== null && (
                      <Tune
                        said={say(lang, { en: "Closes the ad break", nl: "Sluit het reclameblok" })}
                        tune={closes}
                      />
                    )}
                  </tbody>
                </Table>
              </div>
              {may && <p className="m-0 border-t border-line p-4 text-label text-text-muted">{placingNote(lang)}</p>}
            </>
          )}
        </>
      )}
    </Panel>
  );
}

/** The tune a break type opens or closes its breaks with. */
function Tune({ said, tune }: { said: string; tune: { title: string; lengthMs: number } }) {
  return (
    <Row>
      <Cell>
        <span className="flex items-center gap-2 py-1">
          <ContentMark type="jingles" />
          <span className="flex min-w-0 flex-col">
            <span className="wrap-anywhere">{tune.title}</span>
            <span className="text-label font-normal text-text-muted">{said}</span>
          </span>
        </span>
      </Cell>
      <Cell align="right">
        <Mono>{lengthWords(tune.lengthMs)}</Mono>
      </Cell>
    </Row>
  );
}

/**
 * A spot of the break: whose it is for who may know, its own title and code, what stands out,
 * and for who plans the ads what may be done to it.
 */
function SpotRow({ line, seesClients, does }: { line: SpotLine; seesClients: boolean; does?: SpotDoes }) {
  const below = [
    ...(line.client === null ? [] : [line.title]),
    ...(line.code === null ? [] : [line.code]),
    ...(line.campaign === null ? [] : [line.campaign]),
  ];
  const acts = does?.acts;
  const lang = useLang();
  return (
    <Row>
      <Cell>
        {/* The mark stands by the spot's first line, however much the row says under it. */}
        <span className="flex items-start gap-2 py-1">
          <ContentMark type="ads" className="mt-1.5" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="wrap-anywhere">
              <span>{line.client ?? line.title}</span>
              {line.sector !== null && <span className="font-normal text-text-muted"> · {line.sector}</span>}
              {seesClients && line.client === null && (
                <span className="font-normal text-text-muted">
                  {say(lang, { en: " · the station's own", nl: " · van de zender zelf" })}
                </span>
              )}
            </span>
            {below.length > 0 && (
              <span className="text-label font-normal wrap-anywhere text-text-muted">{below.join(" · ")}</span>
            )}
            {line.checks.length > 0 && (
              <span className="flex flex-wrap gap-1 pt-0.5">
                {line.checks.map((check) => (
                  <Badge key={check.word} tone={check.tone}>
                    {check.word}
                  </Badge>
                ))}
              </span>
            )}
            {does !== undefined && acts !== undefined && (acts.move || acts.lock !== null || acts.out) && (
              <span className="flex flex-wrap gap-2 pt-1.5">
                {acts.move && (
                  <Button
                    size="sm"
                    disabled={does.busy}
                    aria-label={say(lang, { en: `Move ${does.said}`, nl: `${does.said} verplaatsen` })}
                    onClick={does.onMove}
                  >
                    {say(lang, { en: "Move", nl: "Verplaatsen" })}
                  </Button>
                )}
                {acts.lock !== null && (
                  <Button
                    size="sm"
                    disabled={does.busy}
                    aria-label={say(lang, {
                      en: `${lockWords(acts.lock, lang)} ${does.said}`,
                      nl: `${does.said} ${lockWords(acts.lock, lang).toLowerCase()}`,
                    })}
                    onClick={does.onLock}
                  >
                    {lockWords(acts.lock, lang)}
                  </Button>
                )}
                {acts.out && (
                  <Button
                    size="sm"
                    disabled={does.busy}
                    aria-label={say(lang, { en: `Take ${does.said} out`, nl: `${does.said} eruit halen` })}
                    onClick={does.onOut}
                  >
                    {say(lang, { en: "Take out", nl: "Eruit halen" })}
                  </Button>
                )}
              </span>
            )}
          </span>
        </span>
      </Cell>
      <Cell align="right" className="align-top">
        <Mono className="inline-block py-1">{line.lengthMs === null ? "?" : lengthWords(line.lengthMs)}</Mono>
      </Cell>
    </Row>
  );
}

/** The form that puts a spot or a promo of the library in the break. */
function AddSpot({
  of,
  view,
  heading,
  station,
  seesClients,
  onDone,
}: {
  of: AdBreak;
  view: Breaks;
  heading: string;
  station: Station;
  seesClients: boolean;
  onDone: () => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  const lang = useLang();
  // Which campaigns play a spot is in the book, which is read only by who may see the advertisers.
  const book = useQuery({ ...adsBookQuery(api, home.org.id), enabled: seesClients }).data;
  const [typed, setTyped] = useState<TypedPlacement>(blankPlacement);
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (body: NewPlacement) => placeSpot(api, home.org.id, station.id, body),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const campaignsOf = (itemId: string) => (book === undefined ? [] : campaignsFor(itemId, of.day, station.id, book));
  const campaigns = typed.item === null ? [] : campaignsOf(typed.item.id);
  const problem = placementProblem(typed, of, lang);
  const note = playNote(typed.item, lang);
  const places = placeChoices(
    of.spots.map((spot) => spotName(spot, view, lang)),
    lang,
  );
  const set = (next: TypedPlacement) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const body = newPlacementOf(typed, of);
    if (problem !== null || body === null) return;
    save.mutate(body);
  };
  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Add a spot to ${heading}`, nl: `Een spot toevoegen aan ${heading}` })}
    >
      <p className="m-0 font-semibold">{say(lang, { en: "Add a spot", nl: "Een spot toevoegen" })}</p>
      <div className="flex flex-col gap-2">
        <ItemPicker
          label="Spot"
          hint={say(lang, {
            en: "Type a few letters of its title or its code. Only a spot or a promo of the library goes in an ad break.",
            nl: "Typ een paar letters van de titel of de code. Alleen een spot of een promo uit de bibliotheek kan in een reclameblok.",
          })}
          picked={
            typed.item === null
              ? null
              : { title: typed.item.title, artists: [], kind: typed.item.kind, lengthMs: typed.item.lengthMs }
          }
          // Before the form is sent only what is wrong with the chosen item shows, as soon as it is chosen.
          error={tried || typed.item !== null ? (problem ?? undefined) : undefined}
          onPick={(item) => set(withItem(typed, placedItemOf(item), campaignsOf(item.id)))}
        />
        {note !== null && problem === null && <Alert tone="warning" quiet title={note} />}
      </div>
      {campaigns.length > 0 && (
        <SelectField
          label={say(lang, { en: "Plays for", nl: "Speelt voor" })}
          hint={campaignHint(lang)}
          value={typed.campaign}
          onChange={(event) => set({ ...typed, campaign: event.target.value })}
        >
          {[noCampaign(lang), ...campaigns].map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      )}
      {places.length > 1 && (
        <SelectField
          label={say(lang, { en: "Place in the ad break", nl: "Plaats in het reclameblok" })}
          value={typed.place}
          onChange={(event) => set({ ...typed, place: event.target.value })}
        >
          {places.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      )}
      {save.isError && <Alert tone="error" title={errorWords(save.error, lang)} />}
      <p className="m-0 text-label text-text-muted">{addSaying(lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {addWords(save.isPending, lang)}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}

/** The form that moves a spot: to another place in its break, or to another break of the day. */
function MoveSpot({
  spot,
  said,
  of,
  view,
  columns,
  station,
  onDone,
}: {
  spot: PlacedSpot;
  said: string;
  of: AdBreak;
  view: Breaks;
  columns: readonly BreakColumn[];
  station: Station;
  /** Called with the break the spot went to, when that is another than this one. */
  onDone: (went?: AdBreak) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  const lang = useLang();
  const [typed, setTyped] = useState(() => typedMoveOf(spot, of));
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (asked: { change: PlacementChange; to: AdBreak | null }) =>
      changePlacement(api, home.org.id, station.id, spot.id, asked.change),
    onSuccess: async (_placed, asked) => {
      await changed();
      onDone(asked.to ?? undefined);
    },
  });
  const targets = moveTargets(of, view, columns, station.timezone, lang);
  const target = targets.find((one) => one.value === typed.to)?.of ?? null;
  const same = target !== null && breakId(target) === breakId(of);
  const others = (target?.spots ?? []).filter((one) => one.id !== spot.id).map((one) => spotName(one, view, lang));
  const places = placeChoices(others, lang, same ? typedMoveOf(spot, of).place : null);
  const problem = moveProblem(typed, spot, of, targets, lang);
  const set = (next: typeof typed) => {
    if (save.isError) save.reset();
    setTyped(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem !== null || target === null) return;
    const change = moveOf(typed, spot, of, target);
    // A form that says where the spot stands sends nothing.
    if (change === null) onDone();
    else save.mutate({ change, to: same ? null : target });
  };
  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, { en: `Move ${said}`, nl: `${said} verplaatsen` })}
    >
      <p className="m-0 font-semibold">{say(lang, { en: `Move ${said}`, nl: `${said} verplaatsen` })}</p>
      {targets.length > 1 && (
        <SelectField
          label={say(lang, { en: "Ad break", nl: "Reclameblok" })}
          hint={say(lang, {
            en: "The ad breaks of this day whose hour has not started and that have a place free.",
            nl: "De reclameblokken van deze dag waarvan het uur nog niet begonnen is en die nog een plaats vrij hebben.",
          })}
          error={tried || !same ? (problem ?? undefined) : undefined}
          value={typed.to}
          onChange={(event) => set(withTarget(event.target.value, spot, of))}
        >
          {targets.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      )}
      {places.length > 1 && (
        <SelectField
          label={say(lang, { en: "Place in the ad break", nl: "Plaats in het reclameblok" })}
          value={typed.place}
          onChange={(event) => set({ ...typed, place: event.target.value })}
        >
          {places.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      )}
      {save.isError && <Alert tone="error" title={errorWords(save.error, lang)} />}
      <p className="m-0 text-label text-text-muted">{moveSaying(spot, target, station.timezone, lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {moveWords(save.isPending, lang)}
        </Button>
        <Button disabled={save.isPending} onClick={() => onDone()}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}
