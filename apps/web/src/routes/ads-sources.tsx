import { useMutation, useQuery } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import {
  Alert,
  Badge,
  Button,
  Cell,
  EmptyState,
  FileField,
  FormField,
  HeadCell,
  Mono,
  Panel,
  Row,
  SelectField,
  Table,
} from "@tinbox/ui";
import { useRef, useState, type FormEvent } from "react";
import {
  makeAdSource,
  removeAdSource,
  saveAdSource,
  sendSourceDay,
  type AdSource,
  type AdSourceBody,
} from "../api/ad-sources.ts";
import { isApiError } from "../api/client.ts";
import type { Station } from "../api/orgs.ts";
import type { Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { adSourcesQuery, programmeQuery, sourceDaysQuery } from "../app/queries.ts";
import {
  FORMAT_WORDS,
  SOURCE_DAYS,
  SOURCE_SAVING,
  blankSource,
  changesBreaks,
  dayRows,
  dayStanding,
  filledTypes,
  hasSourceProblems,
  heldWords,
  isSourceChanged,
  mappingRows,
  nextWaited,
  problemWords,
  receivedWords,
  removeWords,
  sourceBodyOf,
  sourceFileProblem,
  sourceProblems,
  typeChoices,
  typedSourceOf,
  withBreak,
  type TypedSource,
} from "../lib/ad-source-words.ts";
import { PLAN_ADS } from "../lib/campaign-form-words.ts";
import { whenWords } from "../lib/clock.ts";
import { todayAt } from "../lib/schedule-words.ts";
import { useNow } from "../lib/use-now.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { AdsStep } from "./ads-campaigns.tsx";
import { AdsPages, adsRoute } from "./ads.tsx";
import { EDIT_CLOCKS, useProgrammeChanged } from "./clock-form.tsx";
import { useOrgHome } from "./org.tsx";
import { NotFound } from "./root.tsx";
import { Ask } from "./settings.tsx";
import { StationScreen, useStation } from "./station.tsx";

/**
 * A station's ad sources (`.../ads/sources`): other planners, such as OnAir Spots, whose file
 * of the day fills some of its break types, for anyone who sees the station. Each source says
 * which of the station's breaks its own break names stand for, which of the days ahead its file
 * came in for and what a file held that will not play (`src/lib/ad-source-words.ts`).
 *
 * Who holds `ads.plan` at the station sends a day's file in as it is (`sendSourceDay`); who
 * holds `programming.edit` adds a source, changes one and removes one, after being asked. One
 * form or question is open at a time (`Open`).
 */
export const adsSourcesRoute = createRoute({
  getParentRoute: () => adsRoute,
  path: "sources",
  component: SourcesScreen,
});

/** What is open: the form of a new source or of one that exists, or the question before one is removed. */
type Open = { what: "new" } | { what: "change"; id: string } | { what: "remove"; id: string };

function SourcesScreen() {
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const stationId = station?.id ?? "";
  const programme = useQuery({ ...programmeQuery(api, home.org.id, stationId), enabled: station !== null });
  const sources = useQuery({ ...adSourcesQuery(api, home.org.id, stationId), enabled: station !== null });
  const [open, setOpen] = useState<Open | null>(null);
  if (station === null) return <NotFound />;
  const failed = programme.error ?? sources.error;
  return (
    <StationScreen station={station} steps={[<AdsStep key="ads" />, "Sources"]}>
      <AdsPages station={station} />
      {programme.data === undefined || sources.data === undefined ? (
        failed !== null ? (
          <Alert tone="error" title={errorWords(failed)} />
        ) : (
          <p className="m-0 text-text-muted">Reading the ad sources…</p>
        )
      ) : (
        <>
          {failed !== null && (
            <Alert tone="warning" title="The ad sources could not be read just now">
              What shows here may have changed since. {errorWords(failed)}
            </Alert>
          )}
          <Sources station={station} programme={programme.data} sources={sources.data} open={open} onOpen={setOpen} />
        </>
      )}
    </StationScreen>
  );
}

function Sources({
  station,
  programme,
  sources,
  open,
  onOpen,
}: {
  station: Station;
  programme: Programme;
  sources: readonly AdSource[];
  open: Open | null;
  onOpen: (open: Open | null) => void;
}) {
  const may = station.permissions.includes(EDIT_CLOCKS);
  return (
    <>
      {open?.what === "new" ? (
        <SourceEditor station={station} programme={programme} source={null} onDone={() => onOpen(null)} />
      ) : sources.length === 0 ? (
        <Panel aria-label="Ad sources">
          <EmptyState
            title="Tinbox plans every break"
            action={may ? <Button onClick={() => onOpen({ what: "new" })}>Add a source</Button> : undefined}
          >
            A station that takes the ads of some breaks from another planner, such as OnAir Spots, adds it here and
            sends its file of the day in. Each break type then takes its spots from one place only.
          </EmptyState>
        </Panel>
      ) : (
        may &&
        open === null && (
          <div>
            <Button onClick={() => onOpen({ what: "new" })}>Add a source</Button>
          </div>
        )
      )}
      {sources.map((source) =>
        open?.what === "change" && open.id === source.id ? (
          <SourceEditor
            key={source.id}
            station={station}
            programme={programme}
            source={source}
            onDone={() => onOpen(null)}
          />
        ) : (
          <SourcePanel
            key={source.id}
            station={station}
            programme={programme}
            source={source}
            open={open}
            onOpen={onOpen}
          />
        ),
      )}
    </>
  );
}

/** One source: what it fills, which of its break names stand for which break, its days and a way to send one in. */
function SourcePanel({
  station,
  programme,
  source,
  open,
  onOpen,
}: {
  station: Station;
  programme: Programme;
  source: AdSource;
  open: Open | null;
  onOpen: (open: Open | null) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  const may = station.permissions.includes(EDIT_CLOCKS);
  const filled = filledTypes(source, programme.breakTypes);
  const mapping = mappingRows(source, programme.breakTypes);
  const remove = useMutation({
    mutationFn: () => removeAdSource(api, home.org.id, station.id, source.id),
    onSuccess: async () => {
      await changed();
      onOpen(null);
    },
  });
  const asking = open?.what === "remove" && open.id === source.id;
  return (
    <Panel
      title={source.name}
      actions={
        may && open === null ? (
          <div className="flex gap-2">
            <Button size="sm" onClick={() => onOpen({ what: "change", id: source.id })}>
              Change
            </Button>
            <Button
              size="sm"
              onClick={() => {
                remove.reset();
                onOpen({ what: "remove", id: source.id });
              }}
            >
              Remove
            </Button>
          </div>
        ) : undefined
      }
      className="min-w-0"
      aria-label={source.name}
    >
      <div className="flex flex-col gap-4">
        {asking && (
          <Ask
            asked={removeWords(source, filled)}
            busy={remove.isPending}
            onYes={() => remove.mutate()}
            onNo={() => onOpen(null)}
          />
        )}
        {remove.isError && <Alert tone="error" title={errorWords(remove.error)} />}
        <p className="m-0 text-text-secondary">
          {FORMAT_WORDS[source.format]}.{" "}
          {filled.length === 0
            ? "It fills no break type yet: name the breaks of its file to have it fill them."
            : `It fills ${filled.join(", ")}: Tinbox plans no campaign there.`}
        </p>
        {mapping.length > 0 && (
          <div className="overflow-x-auto">
            <Table aria-label={`The breaks of ${source.name}'s file`}>
              <thead>
                <tr>
                  <HeadCell>In the file</HeadCell>
                  <HeadCell>The station's break</HeadCell>
                </tr>
              </thead>
              <tbody>
                {mapping.map((row) => (
                  <Row key={row.key}>
                    <Cell>
                      <Mono>{row.key}</Mono>
                    </Cell>
                    <Cell>{row.stands}</Cell>
                  </Row>
                ))}
              </tbody>
            </Table>
          </div>
        )}
        <SourceDays station={station} programme={programme} source={source} />
      </div>
    </Panel>
  );
}

/** Today and the days after it: whether the file came in, what it held and what to look at; and a way to send one in. */
function SourceDays({ station, programme, source }: { station: Station; programme: Programme; source: AdSource }) {
  const api = useApi();
  const home = useOrgHome();
  const now = useNow(60_000);
  const today = todayAt(now, station.timezone);
  const asked = useQuery(sourceDaysQuery(api, home.org.id, station.id, source.id, today, SOURCE_DAYS));
  const days = asked.data;
  if (days === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error)} />
    ) : (
      <p className="m-0 text-text-muted">Reading the days…</p>
    );
  }
  const rows = dayRows(today, days);
  const looked = rows.filter((row) => row.came !== null && row.came.problems.length > 0);
  return (
    <>
      <div className="overflow-x-auto">
        <Table aria-label={`The days of ${source.name}`}>
          <thead>
            <tr>
              <HeadCell>Day</HeadCell>
              <HeadCell>File</HeadCell>
              <HeadCell>Holds</HeadCell>
              <HeadCell>Came in</HeadCell>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const standing = dayStanding(row);
              return (
                <Row key={row.day}>
                  <Cell>{row.said}</Cell>
                  <Cell>
                    <span className="flex py-2">
                      <Badge tone={standing.tone}>{standing.word}</Badge>
                    </span>
                  </Cell>
                  <Cell>
                    {row.came === null ? "Its breaks are planned with what they usually take" : heldWords(row.came)}
                  </Cell>
                  <Cell>
                    {row.came === null ? null : (
                      <span className="text-text-secondary">
                        {whenWords(new Date(row.came.receivedAt), station.timezone, now)}
                        {row.came.fileName === null ? null : (
                          <>
                            {" "}
                            as <Mono className="wrap-anywhere">{row.came.fileName}</Mono>
                          </>
                        )}
                      </span>
                    )}
                  </Cell>
                </Row>
              );
            })}
          </tbody>
        </Table>
      </div>
      {looked.map((row) => (
        <section key={row.day} className="flex flex-col gap-2" aria-label={`What to look at on ${row.said}`}>
          <h3 className="m-0 text-body font-semibold">What to look at on {row.said}</h3>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-text-secondary">
            {(row.came?.problems ?? []).map((problem, nth) => (
              // oxlint-disable-next-line no-array-index-key
              <li key={nth}>{problemWords(problem, programme.breakTypes)}</li>
            ))}
          </ul>
        </section>
      ))}
      {station.permissions.includes(PLAN_ADS) && (
        <SendDay station={station} source={source} suggested={nextWaited(rows, today)} today={today} />
      )}
    </>
  );
}

/** A day's file from this computer, sent as it is. */
function SendDay({
  station,
  source,
  suggested,
  today,
}: {
  station: Station;
  source: AdSource;
  suggested: string;
  today: string;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  const form = useRef<HTMLFormElement>(null);
  const [day, setDay] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const send = useMutation({
    mutationFn: ({ forDay, chosen }: { forDay: string; chosen: File }) =>
      sendSourceDay(api, home.org.id, station.id, source.id, forDay, chosen, chosen.name),
    onSuccess: async () => {
      await changed();
      // The browser holds the file: only the form can let go of it.
      form.current?.reset();
      setFile(null);
      setDay(null);
      setTried(false);
    },
  });
  const forDay = day ?? suggested;
  const problem = sourceFileProblem(file);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (file === null || problem !== null || forDay === "") return;
    send.mutate({ forDay, chosen: file });
  };
  return (
    <form
      ref={form}
      className="flex flex-col gap-3 rounded-control bg-subtle p-3"
      onSubmit={submit}
      noValidate
      aria-label={`Send a day's file of ${source.name} in`}
    >
      <div className="flex flex-wrap items-start gap-3">
        <FormField
          className="min-w-0 basis-48"
          label="For the day"
          type="date"
          min={today}
          value={forDay}
          disabled={send.isPending}
          onChange={(event) => {
            setDay(event.target.value);
            send.reset();
          }}
        />
        <FileField
          className="min-w-0 grow basis-64"
          label="The day's file"
          hint="As the planner wrote it. It replaces what the source placed in the hours of that day that have not started."
          disabled={send.isPending}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            send.reset();
          }}
          error={
            (tried ? problem : null) ?? (send.isError ? (issueWords(send.error, "") ?? errorWords(send.error)) : null)
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" size="sm" disabled={send.isPending}>
          {send.isPending ? "Sending…" : "Send it in"}
        </Button>
        {send.data !== undefined && <output className="text-text-secondary">{receivedWords(send.data)}</output>}
      </div>
    </form>
  );
}

/** A source made or changed: its name, and which of the station's breaks each of its break names stands for. */
function SourceEditor({
  station,
  programme,
  source,
  onDone,
}: {
  station: Station;
  programme: Programme;
  /** Null for a new source. */
  source: AdSource | null;
  onDone: () => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(station.id);
  const [typed, setTyped] = useState<TypedSource>(() => (source === null ? blankSource() : typedSourceOf(source)));
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (body: AdSourceBody) =>
      source === null
        ? makeAdSource(api, home.org.id, station.id, body)
        : saveAdSource(api, home.org.id, station.id, source.id, body),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const choices = typeChoices(programme.breakTypes, source?.id ?? null, typed);
  const problems = tried ? sourceProblems(typed) : { breaks: {} };
  const change = (next: TypedSource) => {
    if (save.isError) save.reset();
    setTyped(next);
  };
  const changeBreak = (row: number, part: Partial<TypedSource["breaks"][number]>) =>
    change({ ...typed, breaks: typed.breaks.map((entry) => (entry.row === row ? { ...entry, ...part } : entry)) });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body = sourceBodyOf(typed);
    if (body === null || hasSourceProblems(sourceProblems(typed))) setTried(true);
    else if (source === null || isSourceChanged(source, typed)) save.mutate(body);
    else onDone();
  };
  const nameTaken = isApiError(save.error) && save.error.code === "name_taken" ? save.error.message : null;
  const title = source === null ? "A new ad source" : `Change ${source.name}`;
  // A new row takes the break type of the row above it: a planner's breaks mostly lie in one type.
  const first = typed.breaks.at(-1)?.breakTypeId ?? choices[0]?.id;
  return (
    <Panel title={title} className="min-w-0" aria-label={title}>
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate aria-label={title}>
        <div className="flex flex-wrap items-start gap-3">
          <FormField
            className="min-w-0 grow basis-64"
            label="Name"
            hint="To tell it by, such as the planner's name."
            value={typed.name}
            autoComplete="off"
            error={problems.name ?? nameTaken}
            onChange={(event) => change({ ...typed, name: event.target.value })}
          />
          <SelectField className="min-w-0 grow basis-64" label="Its file" value={typed.format} disabled>
            <option value="onair_spots">{FORMAT_WORDS.onair_spots}</option>
          </SelectField>
        </div>
        <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
          <legend className="mb-2 font-semibold">The breaks of its file</legend>
          <p className="m-0 text-text-secondary">
            Each break of the file has a name: OnAir Spots names a break by the minute it is planned at, such as 03. Say
            which of the station's breaks it stands for. A break type the source fills takes its spots from the file
            only.
          </p>
          {typed.breaks.length === 0 && (
            <p className="m-0 text-text-muted">No break yet: the source fills nothing until one is named.</p>
          )}
          {typed.breaks.map((entry, nth) => {
            const said = problems.breaks[entry.row] ?? {};
            return (
              <fieldset
                key={entry.row}
                className="m-0 flex flex-wrap items-start gap-3 border-0 border-b border-line p-0 pb-3"
              >
                <legend className="sr-only">Break {nth + 1}</legend>
                <FormField
                  className="min-w-0 basis-32"
                  label="Name in the file"
                  value={entry.key}
                  autoComplete="off"
                  error={said.key}
                  onChange={(event) => changeBreak(entry.row, { key: event.target.value })}
                />
                <SelectField
                  className="min-w-0 grow basis-48"
                  label="Break type"
                  value={entry.breakTypeId}
                  error={said.row}
                  onChange={(event) => changeBreak(entry.row, { breakTypeId: event.target.value })}
                >
                  {choices.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.note === null ? choice.name : `${choice.name} (${choice.note})`}
                    </option>
                  ))}
                </SelectField>
                <FormField
                  className="min-w-0 basis-32"
                  label="Which of the hour"
                  hint="1 for the first."
                  inputMode="numeric"
                  autoComplete="off"
                  value={entry.nth}
                  error={said.nth}
                  onChange={(event) => changeBreak(entry.row, { nth: event.target.value })}
                />
                <Button
                  className="sm:mt-6"
                  size="sm"
                  onClick={() => change({ ...typed, breaks: typed.breaks.filter((other) => other.row !== entry.row) })}
                >
                  Take out
                </Button>
              </fieldset>
            );
          })}
          {first === undefined ? (
            <p className="m-0 text-text-muted">The station has no break type a source may fill.</p>
          ) : (
            <div>
              <Button size="sm" onClick={() => change(withBreak(typed, first))}>
                Add a break
              </Button>
            </div>
          )}
        </fieldset>
        {save.isError && nameTaken === null && <Alert tone="error" title={errorWords(save.error)} />}
        {changesBreaks(source, typed) && source !== null && (
          <p className="m-0 text-label text-text-muted">{SOURCE_SAVING}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {save.isPending ? "Saving…" : source === null ? "Add the source" : "Save"}
          </Button>
          <Button disabled={save.isPending} onClick={onDone}>
            {source === null ? "Leave it" : "Leave it as it is"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
