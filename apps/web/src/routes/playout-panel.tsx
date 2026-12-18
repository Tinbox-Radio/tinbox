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
  playoutSaving,
  playoutOf,
  playoutProblems,
  playoutRows,
  typedPlayoutOf,
  type TypedPlayout,
} from "../lib/playout-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { EDIT_CLOCKS } from "./clock-form.tsx";
import { useOrgHome } from "./org.tsx";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";

/**
 * How a station's boxes play, on the Rules page: the loudness every item is brought to, the
 * ceiling no peak goes over and where the emergency list comes from, each with what it does,
 * for anyone who sees the station. Who holds `programming.edit` there changes them: the form
 * opens above the table, and the settings are saved whole.
 */
export function PlayoutPanel({ station }: { station: Station }) {
  const lang = useLang();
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
      <Alert tone="error" title={errorWords(asked.error, lang)} />
    ) : (
      <p className="m-0 text-text-muted">
        {say(lang, { en: "Reading how the box plays…", nl: "We lezen hoe de box speelt…" })}
      </p>
    );
  }
  return (
    <Panel
      title={say(lang, { en: "How the box plays", nl: "Hoe de box speelt" })}
      actions={
        may && !open && categories.data !== undefined ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            {say(lang, { en: "Change how it plays", nl: "Wijzigen hoe hij speelt" })}
          </Button>
        ) : undefined
      }
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: "How the box plays", nl: "Hoe de box speelt" })}
    >
      {may && open && (
        <PlayoutEditor station={station} settings={settings} categories={known} onDone={() => setOpen(false)} />
      )}
      <div className="overflow-x-auto">
        <Table
          aria-label={say(lang, { en: `How ${station.name}'s box plays`, nl: `Hoe de box van ${station.name} speelt` })}
        >
          <thead>
            <tr>
              <HeadCell>{say(lang, { en: "Setting", nl: "Instelling" })}</HeadCell>
              <HeadCell>{say(lang, { en: "Set to", nl: "Ingesteld op" })}</HeadCell>
              <HeadCell>{say(lang, { en: "What it does", nl: "Wat het doet" })}</HeadCell>
            </tr>
          </thead>
          <tbody>
            {playoutRows(settings, known, lang).map((row) => (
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
  const lang = useLang();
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
  const problems = tried ? playoutProblems(typed, categories, lang) : {};
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const said = playoutOf(typed);
    if (said === null || hasPlayoutProblems(playoutProblems(typed, categories, lang))) setTried(true);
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
      aria-label={say(lang, { en: "Change how the box plays", nl: "Wijzigen hoe de box speelt" })}
    >
      <div className="grid items-start gap-3 md:grid-cols-3">
        <FormField
          label={say(lang, { en: "Loudness, LUFS", nl: "Luidheid, LUFS" })}
          inputMode="decimal"
          autoComplete="off"
          value={typed.loudness}
          hint={say(lang, {
            en: "−18 is where most stations start; −23 is EBU R 128, the level of broadcast.",
            nl: "−18 is waar de meeste zenders beginnen; −23 is EBU R 128, het niveau van de omroep.",
          })}
          error={problems.loudness}
          onChange={(event) => change({ ...typed, loudness: event.target.value })}
        />
        <FormField
          label={say(lang, { en: "Peak ceiling, dBTP", nl: "Piekplafond, dBTP" })}
          inputMode="decimal"
          autoComplete="off"
          value={typed.ceiling}
          hint={say(lang, {
            en: "−1 leaves the station's processor room. 0 lets peaks reach full scale.",
            nl: "−1 laat ruimte voor de processor van de zender. 0 laat pieken tot het maximum gaan.",
          })}
          error={problems.ceiling}
          onChange={(event) => change({ ...typed, ceiling: event.target.value })}
        />
        <SelectField
          label={say(lang, { en: "Emergency list from", nl: "Noodlijst uit" })}
          value={typed.category}
          hint={categoryHint(typed, categories, lang)}
          error={problems.category ?? refused}
          onChange={(event) => change({ ...typed, category: event.target.value })}
        >
          <option value="">{say(lang, { en: "The whole library", nl: "De hele bibliotheek" })}</option>
          {lost && (
            <option value={typed.category}>
              {say(lang, { en: "A category that is gone", nl: "Een categorie die er niet meer is" })}
            </option>
          )}
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </SelectField>
      </div>
      {since && (
        <Alert
          tone="warning"
          quiet
          title={say(lang, {
            en: "How the box plays was changed by somebody else since this form opened",
            nl: "Iemand anders heeft gewijzigd hoe de box speelt sinds dit formulier openging",
          })}
        >
          {say(lang, {
            en: "Saving puts what stands here in its place.",
            nl: "Bewaren zet wat hier staat in de plaats.",
          })}
        </Alert>
      )}
      {save.isError && refused === null && <Alert tone="error" title={errorWords(save.error, lang)} />}
      <p className="m-0 text-label text-text-muted">{playoutSaving(lang)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {save.isPending ? "Saving…" : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}
