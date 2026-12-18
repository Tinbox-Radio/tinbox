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
  wantsWords,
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
import { useLang } from "../app/language.tsx";
import { say, type Lang } from "../lib/language.ts";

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
  const lang = useLang();
  return (
    <SettingsScreen needs={MANAGE_MONITORING} page={say(lang, { en: "Who is told", nl: "Wie verwittigd wordt" })}>
      {(station) => <WhoIsTold station={station} />}
    </SettingsScreen>
  );
}

const optionsOf = (lang: Lang) =>
  WANTS.map((wants) => ({
    value: wants,
    label: <span className="whitespace-nowrap">{wantsWords(wants, lang)}</span>,
  }));

function WhoIsTold({ station }: { station: Station }) {
  const lang = useLang();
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
      <Alert tone="error" title={errorWords(asked.error, lang)} />
    ) : (
      <p className="m-0 text-text-muted">
        {say(lang, { en: "Reading who is told…", nl: "We lezen wie verwittigd wordt…" })}
      </p>
    );
  }
  const stands = choicesOf(reply);
  const form: Choice[] = stands.map((choice) => ({ ...choice, wants: picked[choice.userId] ?? choice.wants }));
  const changed = !sameChoices(form, stands);
  const byDefault = defaultWords(reply, lang);
  // While nobody is chosen, saving what shows is a change too: it fixes who is told.
  const worthSaving = changed || (byDefault !== null && chosenOf(form).length > 0);
  const emptied = changed ? savingWords(form, lang) : null;
  const pick = (userId: string, wants: Wants) => {
    save.reset();
    setPicked((before) => ({ ...before, [userId]: wants }));
  };
  return (
    <Panel
      title={say(lang, { en: "Who is told", nl: "Wie verwittigd wordt" })}
      actions={<span className="text-label text-text-muted">{toldWords(reply, lang)}</span>}
      aria-label={say(lang, { en: "Who is told", nl: "Wie verwittigd wordt" })}
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 text-text-secondary">
          Tinbox mails these people when an alert at {station.name} opens, when a warning becomes an error and when it
          is over. Anyone who can see the station can be told.
        </p>
        {byDefault !== null && <p className="m-0">{byDefault}</p>}
        <ul
          className="m-0 flex list-none flex-col p-0"
          aria-label={say(lang, { en: "Who can be told", nl: "Wie verwittigd kan worden" })}
        >
          {form.map((choice) => (
            <li
              key={choice.userId}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line py-3 first:border-t"
              aria-label={choice.name}
            >
              <span className="min-w-0 font-semibold wrap-anywhere">{choice.name}</span>
              <div className="relative max-w-full overflow-x-auto">
                <SegmentedControl
                  aria-label={say(lang, {
                    en: `What ${choice.name} is told`,
                    nl: `Waarover ${choice.name} verwittigd wordt`,
                  })}
                  options={optionsOf(lang)}
                  value={choice.wants}
                  onValueChange={(wants) => pick(choice.userId, wants)}
                />
              </div>
            </li>
          ))}
        </ul>
        {emptied !== null && <p className="m-0">{emptied}</p>}
        {save.isError && <Alert tone="error" title={errorWords(save.error, lang)} />}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={!worthSaving || save.isPending}
            onClick={() => save.mutate(chosenOf(form))}
          >
            {save.isPending ? "Saving…" : say(lang, { en: "Save", nl: "Bewaren" })}
          </Button>
          {changed && (
            <Button disabled={save.isPending} onClick={() => setPicked({})}>
              {say(lang, { en: "Undo the changes", nl: "Wijzigingen ongedaan maken" })}
            </Button>
          )}
          {byDefault === null && !changed && (
            <Button disabled={save.isPending} onClick={() => save.mutate([])}>
              {say(lang, { en: "Leave it to the owners and admins", nl: "Laat het aan de eigenaars en beheerders" })}
            </Button>
          )}
          {save.isSuccess && !changed && (
            <output className="text-text-secondary">{say(lang, { en: "Saved.", nl: "Bewaard." })}</output>
          )}
        </div>
      </div>
    </Panel>
  );
}
