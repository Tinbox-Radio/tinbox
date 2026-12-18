import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Alert, Badge, Button, Cell, CheckField, FormField, HeadCell, Panel, Row, Table } from "@tinbox/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { saveRules, type Rules } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { programmeQuery } from "../app/queries.ts";
import { byAnother } from "../lib/clock-form-words.ts";
import { alwaysWords, ruleRows } from "../lib/clock-words.ts";
import {
  hasRulesProblems,
  isRulesChanged,
  rulesSaving,
  rulesOf,
  rulesProblems,
  separationHint,
  shownRules,
  spreadHint,
  typedRulesOf,
  type TypedRules,
} from "../lib/rules-form-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { EDIT_CLOCKS, useProgrammeChanged } from "./clock-form.tsx";
import { useOrgHome } from "./org.tsx";
import { PlayoutPanel } from "./playout-panel.tsx";
import { NotFound } from "./root.tsx";
import { StationScreen, stationRoute, useStation } from "./station.tsx";

/**
 * The rules of a station's rotation (`.../rules`): what is set, what each setting does to what
 * plays, and what the generator does whatever is set; for anyone who sees the station.
 *
 * Who holds `programming.edit` there changes them: the form opens above the table, which then
 * shows the rules as the form has them, each with what it does to what plays.
 *
 * Below them stands how the station's box plays: its loudness, its peak ceiling and where its
 * emergency list comes from (`playout-panel.tsx`), changed by the same people.
 */
export const rulesRoute = createRoute({
  getParentRoute: () => stationRoute,
  path: "rules",
  component: RulesScreen,
});

function RulesScreen() {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const station = useStation();
  const asked = useQuery({ ...programmeQuery(api, home.org.id, station?.id ?? ""), enabled: station !== null });
  const [open, setOpen] = useState(false);
  if (station === null) return <NotFound />;
  const programme = asked.data;
  const may = station.permissions.includes(EDIT_CLOCKS);
  return (
    <StationScreen station={station} steps={[say(lang, { en: "Rules", nl: "Regels" })]}>
      {programme === undefined ? (
        asked.isError ? (
          <Alert tone="error" title={errorWords(asked.error, lang)} />
        ) : (
          <p className="m-0 text-text-muted">
            {say(lang, { en: "Reading the rules…", nl: "De regels worden gelezen…" })}
          </p>
        )
      ) : (
        <>
          {asked.isError && (
            <Alert
              tone="warning"
              title={say(lang, {
                en: say(lang, {
                  en: "The rules could not be read just now",
                  nl: "De regels konden net niet gelezen worden",
                }),
                nl: "De regels konden net niet gelezen worden",
              })}
            >
              {say(lang, {
                en: "What shows here may have changed since.",
                nl: "Wat hier staat, is misschien intussen veranderd.",
              })}{" "}
              {errorWords(asked.error, lang)}
            </Alert>
          )}
          {may && open ? (
            <ChangedRules
              stationId={station.id}
              stationName={station.name}
              rules={programme.rules}
              onDone={() => setOpen(false)}
            />
          ) : (
            <RulesPanel
              stationName={station.name}
              rules={programme.rules}
              actions={
                may ? (
                  <Button size="sm" onClick={() => setOpen(true)}>
                    {say(lang, {
                      en: say(lang, { en: "Change the rules", nl: "Regels wijzigen" }),
                      nl: "Regels wijzigen",
                    })}
                  </Button>
                ) : undefined
              }
            />
          )}
          <Panel
            title={say(lang, { en: say(lang, { en: "Always so", nl: "Altijd zo" }), nl: "Altijd zo" })}
            aria-label={say(lang, { en: say(lang, { en: "Always so", nl: "Altijd zo" }), nl: "Altijd zo" })}
          >
            <ul
              className="m-0 flex list-disc flex-col gap-2 pl-4 text-text-secondary"
              aria-label={say(lang, {
                en: say(lang, { en: "What the generator always does", nl: "Wat de planner altijd doet" }),
                nl: "Wat de planner altijd doet",
              })}
            >
              {alwaysWords(lang).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Panel>
          <PlayoutPanel station={station} />
        </>
      )}
    </StationScreen>
  );
}

/** The rules, each with what is set and what that does to what plays. */
function RulesPanel({
  stationName,
  rules,
  actions,
  children,
}: {
  stationName: string;
  rules: Rules;
  actions?: ReactNode;
  /** What stands above the table: the form that changes the rules. */
  children?: ReactNode;
}) {
  const lang = useLang();
  return (
    <Panel
      title={say(lang, { en: say(lang, { en: "Rotation rules", nl: "Rotatieregels" }), nl: "Rotatieregels" })}
      actions={actions}
      padded={false}
      className="min-w-0"
      aria-label={say(lang, { en: say(lang, { en: "Rotation rules", nl: "Rotatieregels" }), nl: "Rotatieregels" })}
    >
      {children}
      <div className="overflow-x-auto">
        <Table
          aria-label={say(lang, {
            en: `The rules ${stationName} picks its songs by`,
            nl: `De regels waarmee ${stationName} zijn nummers kiest`,
          })}
        >
          <thead>
            <tr>
              <HeadCell>{say(lang, { en: "Rule", nl: "Regel" })}</HeadCell>
              <HeadCell>{say(lang, { en: "Set to", nl: "Ingesteld op" })}</HeadCell>
              <HeadCell>{say(lang, { en: "What it does", nl: "Wat ze doet" })}</HeadCell>
            </tr>
          </thead>
          <tbody>
            {ruleRows(rules, lang).map((rule) => (
              <Row key={rule.name}>
                <Cell>{rule.name}</Cell>
                <Cell>
                  <span className="flex py-2">
                    <Badge tone={rule.on ? "selected" : "neutral"}>{rule.value}</Badge>
                  </span>
                </Cell>
                <Cell>
                  <span className="flex py-2 text-text-secondary">{rule.means}</span>
                </Cell>
              </Row>
            ))}
          </tbody>
        </Table>
      </div>
    </Panel>
  );
}

/** The rules while they are changed: the form, and the table as the form has them. */
function ChangedRules({
  stationId,
  stationName,
  rules,
  onDone,
}: {
  stationId: string;
  stationName: string;
  rules: Rules;
  onDone: () => void;
}) {
  const [typed, setTyped] = useState(() => typedRulesOf(rules));
  return (
    <RulesPanel stationName={stationName} rules={shownRules(rules, typed)}>
      <RulesEditor stationId={stationId} rules={rules} typed={typed} onChange={setTyped} onDone={onDone} />
    </RulesPanel>
  );
}

function RulesEditor({
  stationId,
  rules,
  typed,
  onChange,
  onDone,
}: {
  stationId: string;
  /** The rules as they are read now. */
  rules: Rules;
  typed: TypedRules;
  onChange: (typed: TypedRules) => void;
  onDone: () => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = useProgrammeChanged(stationId);
  // The form is about the rules as they were when it opened, whatever is read of them since.
  const [was] = useState(rules);
  const [tried, setTried] = useState(false);
  const save = useMutation({
    mutationFn: (said: Rules) => saveRules(api, home.org.id, stationId, said),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const problems = tried ? rulesProblems(typed, lang) : {};
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const said = rulesOf(typed);
    if (said === null || hasRulesProblems(rulesProblems(typed, lang))) setTried(true);
    else if (isRulesChanged(was, typed)) save.mutate(said);
    else onDone();
  };
  const change = (next: TypedRules) => {
    if (save.isError) save.reset();
    onChange(next);
  };
  const since = isRulesChanged(rules, typedRulesOf(was)) && byAnother(save.status);
  return (
    <form
      className="flex flex-col gap-3 border-b border-line p-4"
      onSubmit={submit}
      noValidate
      aria-label={say(lang, {
        en: say(lang, { en: "Change the rules", nl: "Regels wijzigen" }),
        nl: "Regels wijzigen",
      })}
    >
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <FormField
          label={say(lang, {
            en: say(lang, { en: "Same artist, minutes apart", nl: "Zelfde artiest, minuten ertussen" }),
            nl: "Zelfde artiest, minuten ertussen",
          })}
          inputMode="numeric"
          autoComplete="off"
          value={typed.artist}
          hint={separationHint(typed.artist, lang)}
          error={problems.artist}
          onChange={(event) => change({ ...typed, artist: event.target.value })}
        />
        <FormField
          label={say(lang, {
            en: say(lang, { en: "Same title, minutes apart", nl: "Zelfde titel, minuten ertussen" }),
            nl: "Zelfde titel, minuten ertussen",
          })}
          inputMode="numeric"
          autoComplete="off"
          value={typed.title}
          hint={separationHint(typed.title, lang)}
          error={problems.title}
          onChange={(event) => change({ ...typed, title: event.target.value })}
        />
        <FormField
          label={say(lang, {
            en: say(lang, { en: "Rotation spread, percent", nl: "Spreiding van de rotatie, procent" }),
            nl: "Spreiding van de rotatie, procent",
          })}
          inputMode="numeric"
          autoComplete="off"
          value={typed.spread}
          hint={spreadHint(lang)}
          error={problems.spread}
          onChange={(event) => change({ ...typed, spread: event.target.value })}
        />
        <CheckField
          className="sm:mt-6"
          label={say(lang, {
            en: say(lang, { en: "Keep the day parts", nl: "Dagdelen naleven" }),
            nl: "Dagdelen naleven",
          })}
          hint={say(lang, {
            en: say(lang, {
              en: "A song plays only in the hours its day part allows.",
              nl: "Een nummer speelt alleen in de uren die zijn dagdeel toelaat.",
            }),
            nl: "Een nummer speelt alleen in de uren die zijn dagdeel toelaat.",
          })}
          checked={typed.dayParts}
          onChange={(event) => change({ ...typed, dayParts: event.target.checked })}
        />
      </div>
      {since && (
        <Alert
          tone="warning"
          quiet
          title={say(lang, {
            en: say(lang, {
              en: "The rules were changed by somebody else since this form opened",
              nl: "Iemand anders wijzigde de regels sinds dit formulier openging",
            }),
            nl: "Iemand anders wijzigde de regels sinds dit formulier openging",
          })}
        >
          {say(lang, {
            en: "Saving puts what stands here in their place.",
            nl: "Bewaren zet wat hier staat in de plaats.",
          })}
        </Alert>
      )}
      {save.isError && <Alert tone="error" title={issueWords(save.error, "") ?? errorWords(save.error, lang)} />}
      <p className="m-0 text-label text-text-muted">
        {say(lang, {
          en: "The table shows the rules as they would be.",
          nl: "De tabel toont de regels zoals ze zouden zijn.",
        })}{" "}
        {rulesSaving(lang)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
          {save.isPending ? say(lang, { en: "Saving…", nl: "Bewaren…" }) : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave them as they are", nl: "Laat ze zoals ze zijn" })}
        </Button>
      </div>
    </form>
  );
}
