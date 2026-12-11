import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Cell, FormField, HeadCell, Panel, Row, SelectField, Table } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import type { Category } from "../api/library.ts";
import { savePlayoutSettings, type PlayoutSettings } from "../api/playout.ts";
import type { Station } from "../api/orgs.ts";
import { useApi } from "../app/context.tsx";
import { categoriesQuery, playoutSettingsQuery } from "../app/queries.ts";
import { byAnother } from "../lib/clock-form-words.ts";
import {
  categoryHint,
  emergencyChoices,
  hasPlayoutProblems,
  isPlayoutChanged,
  PLAYOUT_SAVING,
  playoutOf,
  playoutProblems,
  playoutRows,
  typedPlayoutOf,
  type TypedPlayout,
} from "../lib/playout-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { EDIT_CLOCKS } from "./clock-form.tsx";
import { useOrgHome } from "./org.tsx";

/**
 * How a station's boxes play, on the Rules page: the loudness every item is brought to, the
 * ceiling no peak goes over and where the emergency list comes from, each with what it does,
 * for anyone who sees the station. Who holds `programming.edit` there changes them: the form
 * opens above the table, and the settings are saved whole.
 */
export function PlayoutPanel({ station }: { station: Station }) {
  const api = useApi();
  const home = useOrgHome();
  const asked = useQuery(playoutSettingsQuery(api, home.org.id, station.id));
  const categories = useQuery(categoriesQuery(api, home.org.id));
  const [open, setOpen] = useState(false);
  const settings = asked.data;
  const may = station.permissions.includes(EDIT_CLOCKS);
  const known = categories.data ?? [];
  if (settings === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error)} />
    ) : (
      <p className="m-0 text-text-muted">Reading how the box plays…</p>
    );
  }
  return (
    <Panel
      title="How the box plays"
      actions={
        may && !open && categories.data !== undefined ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            Change how it plays
          </Button>
        ) : undefined
      }
      padded={false}
      className="min-w-0"
      aria-label="How the box plays"
    >
      {may && open && (
        <PlayoutEditor station={station} settings={settings} categories={known} onDone={() => setOpen(false)} />
      )}
      <div className="overflow-x-auto">
        <Table aria-label={`How ${station.name}'s box plays`}>
          <thead>
            <tr>
              <HeadCell>Setting</HeadCell>
              <HeadCell>Set to</HeadCell>
              <HeadCell>What it does</HeadCell>
            </tr>
          </thead>
          <tbody>
            {playoutRows(settings, known).map((row) => (
              <Row key={row.name}>
                <Cell>{row.name}</Cell>
                <Cell>
                  <span className="flex py-2">
                    <Badge tone="neutral">{row.value}</Badge>
                  </span>
                </Cell>
                <Cell>
                  <span className="flex py-2 text-text-secondary">{row.means}</span>
                </Cell>
              </Row>
            ))}
          </tbody>
        </Table>
      </div>
    </Panel>
  );
}

function PlayoutEditor({
  station,
  settings,
  categories,
  onDone,
}: {
  station: Station;
  /** The settings as they are read now. */
  settings: PlayoutSettings;
  categories: readonly Category[];
  onDone: () => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const queryClient = useQueryClient();
  const question = playoutSettingsQuery(api, home.org.id, station.id);
  // The form is about the settings as they were when it opened, whatever is read of them since.
  const [was] = useState(settings);
  const [typed, setTyped] = useState<TypedPlayout>(() => typedPlayoutOf(settings));
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (said: PlayoutSettings) => savePlayoutSettings(api, home.org.id, station.id, said),
    onSuccess: (after) => {
      queryClient.setQueryData(question.queryKey, after);
      onDone();
    },
  });
  const problems = tried ? playoutProblems(typed, categories) : {};
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const said = playoutOf(typed);
    if (said === null || hasPlayoutProblems(playoutProblems(typed, categories))) setTried(true);
    else if (isPlayoutChanged(was, typed)) save.mutate(said);
    else onDone();
  };
  const change = (next: TypedPlayout) => {
    if (save.isError) save.reset();
    setTyped(next);
  };
  const since = isPlayoutChanged(settings, typedPlayoutOf(was)) && byAnother(save.status);
  const choices = emergencyChoices(categories);
  // A category put away or gone since stays a choice while the settings name it.
  const lost = typed.category !== "" && !choices.some((choice) => choice.id === typed.category);
  const refused = issueWords(save.error, "emergencyCategoryId");
  return (
    <form
      className="flex flex-col gap-3 border-b border-line p-4"
      onSubmit={submit}
      noValidate
      aria-label="Change how the box plays"
    >
      <div className="grid items-start gap-3 md:grid-cols-3">
        <FormField
          label="Loudness, LUFS"
          inputMode="decimal"
          autoComplete="off"
          value={typed.loudness}
          hint="−18 is where most stations start; −23 is EBU R 128, the level of broadcast."
          error={problems.loudness}
          onChange={(event) => change({ ...typed, loudness: event.target.value })}
        />
        <FormField
          label="Peak ceiling, dBTP"
          inputMode="decimal"
          autoComplete="off"
          value={typed.ceiling}
          hint="−1 leaves the station's processor room. 0 lets peaks reach full scale."
          error={problems.ceiling}
          onChange={(event) => change({ ...typed, ceiling: event.target.value })}
        />
        <SelectField
          label="Emergency list from"
          value={typed.category}
          hint={categoryHint(typed, categories)}
          error={problems.category ?? refused}
          onChange={(event) => change({ ...typed, category: event.target.value })}
        >
          <option value="">The whole library</option>
          {lost && <option value={typed.category}>A category that is gone</option>}
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </SelectField>
      </div>
      {since && (
        <Alert tone="warning" quiet title="How the box plays was changed by somebody else since this form opened">
          Saving puts what stands here in its place.
        </Alert>
      )}
      {save.isError && refused === null && <Alert tone="error" title={errorWords(save.error)} />}
      <p className="m-0 text-label text-text-muted">{PLAYOUT_SAVING}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          Leave it as it is
        </Button>
      </div>
    </form>
  );
}
