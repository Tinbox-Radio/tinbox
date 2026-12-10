import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Alert, Button, Panel, SegmentedControl } from "@tinbox/ui";
import { useState } from "react";
import type { Station } from "../api/orgs.ts";
import { writeRecipients, type Severity } from "../api/monitoring.ts";
import { useApi } from "../app/context.tsx";
import { recipientsQuery } from "../app/queries.ts";
import {
  WANTS,
  WANTS_WORDS,
  chosenOf,
  choicesOf,
  defaultWords,
  sameChoices,
  savingWords,
  toldWords,
  type Choice,
  type Wants,
} from "../lib/recipient-words.ts";
import { errorWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";
import { MANAGE_MONITORING, SettingsScreen, settingsRoute } from "./settings.tsx";

/**
 * Who is told about a station's alerts: one choice per person who can see the station, saved
 * together. For who holds `monitoring.manage`.
 *
 * The API keeps the list of chosen people and tells the organisation's owners and the
 * station's admins while it is empty, so the form starts from who is told as things stand and
 * says what an empty choice means (`src/lib/recipient-words.ts`).
 */
export const settingsAlertsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "alerts",
  component: WhoIsToldScreen,
});

function WhoIsToldScreen() {
  return (
    <SettingsScreen needs={MANAGE_MONITORING} page="Who is told">
      {(station) => <WhoIsTold station={station} />}
    </SettingsScreen>
  );
}

const OPTIONS = WANTS.map((wants) => ({
  value: wants,
  label: <span className="whitespace-nowrap">{WANTS_WORDS[wants]}</span>,
}));

function WhoIsTold({ station }: { station: Station }) {
  const api = useApi();
  const home = useOrgHome();
  const queryClient = useQueryClient();
  const question = recipientsQuery(api, home.org.id, station.id);
  const asked = useQuery(question);
  // What the person changed and has not saved, by who it is about: the rest follows what stands.
  const [picked, setPicked] = useState<Readonly<Record<string, Wants>>>({});
  const save = useMutation({
    mutationFn: (recipients: readonly { userId: string; minSeverity: Severity }[]) =>
      writeRecipients(api, home.org.id, station.id, recipients),
    onSuccess: (after) => {
      queryClient.setQueryData(question.queryKey, after);
      setPicked({});
    },
  });
  const reply = asked.data;
  if (reply === undefined) {
    return asked.isError ? (
      <Alert tone="error" title={errorWords(asked.error)} />
    ) : (
      <p className="m-0 text-text-muted">Reading who is told…</p>
    );
  }
  const stands = choicesOf(reply);
  const form: Choice[] = stands.map((choice) => ({ ...choice, wants: picked[choice.userId] ?? choice.wants }));
  const changed = !sameChoices(form, stands);
  const byDefault = defaultWords(reply);
  // While nobody is chosen, saving what shows is a change too: it fixes who is told.
  const worthSaving = changed || (byDefault !== null && chosenOf(form).length > 0);
  const emptied = changed ? savingWords(form) : null;
  const pick = (userId: string, wants: Wants) => {
    save.reset();
    setPicked((before) => ({ ...before, [userId]: wants }));
  };
  return (
    <Panel
      title="Who is told"
      actions={<span className="text-label text-text-muted">{toldWords(reply)}</span>}
      aria-label="Who is told"
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 text-text-secondary">
          Tinbox mails these people when an alert at {station.name} opens, when a warning becomes an error and when it
          is over. Anyone who can see the station can be told.
        </p>
        {byDefault !== null && <p className="m-0">{byDefault}</p>}
        <ul className="m-0 flex list-none flex-col p-0" aria-label="Who can be told">
          {form.map((choice) => (
            <li
              key={choice.userId}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line py-3 first:border-t"
              aria-label={choice.name}
            >
              <span className="min-w-0 font-semibold wrap-anywhere">{choice.name}</span>
              <div className="relative max-w-full overflow-x-auto">
                <SegmentedControl
                  aria-label={`What ${choice.name} is told`}
                  options={OPTIONS}
                  value={choice.wants}
                  onValueChange={(wants) => pick(choice.userId, wants)}
                />
              </div>
            </li>
          ))}
        </ul>
        {emptied !== null && <p className="m-0">{emptied}</p>}
        {save.isError && <Alert tone="error" title={errorWords(save.error)} />}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={!worthSaving || save.isPending}
            onClick={() => save.mutate(chosenOf(form))}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          {changed && (
            <Button disabled={save.isPending} onClick={() => setPicked({})}>
              Undo the changes
            </Button>
          )}
          {byDefault === null && !changed && (
            <Button disabled={save.isPending} onClick={() => save.mutate([])}>
              Leave it to the owners and admins
            </Button>
          )}
          {save.isSuccess && !changed && <output className="text-text-secondary">Saved.</output>}
        </div>
      </div>
    </Panel>
  );
}
