import { useMutation } from "@tanstack/react-query";
import { Alert, Button, CheckField, FormField, HourPicker, SelectField } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { saveCampaign, type Campaign, type CampaignBody, type CampaignRule, type SavedCampaign } from "../api/ads.ts";
import type { Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { CAMPAIGN_SAVING } from "../lib/campaign-form-words.ts";
import { byAnother } from "../lib/clock-form-words.ts";
import {
  MOST_CYCLE,
  RULE_GONE,
  SHORT_DAYS,
  WEEKS_CHOICES,
  WEEK_DAYS,
  aWeekSaid,
  blankRule,
  breakChoices,
  breakHours,
  dayHours,
  hasRuleProblems,
  hoursSaid,
  hoursWithout,
  isRuleChanged,
  noBreakSaid,
  placeChoices,
  placeMissing,
  placeSaid,
  ruleBodyOf,
  ruleFormName,
  ruleProblems,
  ruleSaveWords,
  spreadChoices,
  typedRuleOf,
  weeksAsked,
  weeksSaid,
  withAllHours,
  withBreakType,
  withHour,
  withRule,
  withSameHours,
  type TypedRule,
} from "../lib/rule-form-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { Part, useAdsChanged } from "./ads-advertiser-form.tsx";
import { useOrgHome } from "./org.tsx";

const NOTE = "m-0 max-w-3xl text-label text-text-muted";
const WRONG = "m-0 text-label text-error";

/**
 * The form that says what a campaign asks of a station, as a new rule or in place of one it
 * has: how often it plays on each day of the week, in which hours, in which breaks and where
 * in them, how its plays are spread and in which weeks. Its rules and words are in
 * `src/lib/rule-form-words.ts`.
 *
 * A rule is not saved by itself: the API replaces a campaign whole, so the campaign is sent
 * as it is read now with this rule in its place (`withRule`). A form that says what the rule
 * says sends nothing. The answer says what planning did, and goes back to the page.
 */
export function RuleEditor({
  campaign,
  rule,
  nr = null,
  station,
  programme,
  onDone,
}: {
  /** The campaign the rule is of, as it is read now. */
  campaign: Campaign;
  /** The rule that is changed; none for a new one. */
  rule?: CampaignRule;
  /** The number the page gives the rule; none for a new one. */
  nr?: number | null;
  /** The station the rule asks something of. */
  station: { id: string; name: string };
  /** The station's clocks, week and break types, as they are read now. */
  programme: Programme;
  /** The form is left: with the campaign as it was saved, or with nothing changed. */
  onDone: (saved?: SavedCampaign) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useAdsChanged();
  // The form is about the rule as it was when it opened, whatever is read of it since.
  const [was] = useState(rule);
  const [typed, setTyped] = useState(() => (was === undefined ? blankRule() : typedRuleOf(was)));
  const [tried, setTried] = useState(false);

  const save = useMutation({
    mutationFn: (body: CampaignBody): Promise<SavedCampaign> => saveCampaign(api, home.org.id, campaign.id, body),
    onSuccess: async (saved) => {
      await changed();
      onDone(saved);
    },
  });

  const all = ruleProblems(typed);
  const problems = tried ? all : {};
  const change = (next: TypedRule) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped(next);
  };
  const set = (next: Partial<TypedRule>) => change({ ...typed, ...next });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasRuleProblems(all)) return;
    if (was !== undefined && !isRuleChanged(was, typed)) {
      onDone();
      return;
    }
    save.mutate(withRule(campaign, ruleBodyOf(typed, station.id, was?.id)));
  };

  const everyHour = typed.spread === "every_hour";
  const aWeek = aWeekSaid(typed);
  const has = breakHours(programme, typed.breakTypes);
  const without = hoursWithout(typed, has);
  const noBreak = noBreakSaid(typed, has);
  const types = breakChoices(programme, typed.breakTypes);
  const noPlace = placeMissing(typed, programme);
  const weeks = weeksSaid(typed);
  // The API names a rule that is not the campaign's any more: somebody took it away meanwhile.
  const gone = issueWords(save.error, "rules") !== null;
  // Somebody else's change shows as a rule that no longer says what this form opened with.
  const now = was === undefined ? undefined : campaign.rules.find((one) => one.id === was.id);
  const since =
    was !== undefined && now !== undefined && isRuleChanged(now, typedRuleOf(was)) && byAnother(save.status);
  const name = ruleFormName(was === undefined ? null : nr);

  return (
    <form className="flex flex-col gap-6" onSubmit={submit} noValidate aria-label={name}>
      <Part legend="Plays a day">
        <div className="grid max-w-3xl grid-cols-4 items-start gap-3 sm:grid-cols-7">
          {WEEK_DAYS.map((day, index) => (
            <FormField
              key={day}
              label={SHORT_DAYS[index] ?? day}
              aria-label={day}
              inputMode="numeric"
              autoComplete="off"
              maxLength={3}
              disabled={everyHour}
              value={typed.plays[index] ?? ""}
              onChange={(event) => set({ plays: typed.plays.with(index, event.target.value) })}
            />
          ))}
        </div>
        {problems.plays !== undefined && (
          <p className={WRONG} role="alert">
            {problems.plays}
          </p>
        )}
        {aWeek !== null && <p className={NOTE}>{aWeek}</p>}
      </Part>

      <Part legend="Hours">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <CheckField
            label="The same hours every day"
            checked={typed.sameHours}
            onChange={(event) => change(withSameHours(typed, event.target.checked))}
          />
          <span className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => change(withAllHours(typed, true))}>
              Every hour
            </Button>
            <Button size="sm" onClick={() => change(withAllHours(typed, false))}>
              No hour
            </Button>
          </span>
        </div>
        {typed.sameHours ? (
          <HourPicker
            aria-label="Every day"
            hours={dayHours(typed, 0)}
            marked={without[0] ?? []}
            markedWords="no break"
            onToggle={(hour) => change(withHour(typed, 0, hour))}
          />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Its hours, day by day">
            {WEEK_DAYS.map((day, index) => (
              <li key={day} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-2">
                <span className="flex h-(--tb-size-control-sm) items-center text-label text-text-secondary">
                  {SHORT_DAYS[index] ?? day}
                </span>
                <HourPicker
                  aria-label={day}
                  hours={dayHours(typed, index)}
                  marked={without[index] ?? []}
                  markedWords="no break"
                  onToggle={(hour) => change(withHour(typed, index, hour))}
                />
              </li>
            ))}
          </ul>
        )}
        {problems.hours !== undefined && (
          <p className={WRONG} role="alert">
            {problems.hours}
          </p>
        )}
        <p className={NOTE}>
          {hoursSaid(typed)} An hour with a dashed edge has no break for this rule in the week&apos;s clocks.
        </p>
        {noBreak !== null && <Alert tone="warning" quiet title={noBreak} />}
      </Part>

      <Part legend="Breaks">
        {types.length === 0 ? (
          <p className={NOTE}>
            {station.name} has no break type that Tinbox plans yet. One is made under Break setup; until then the rule
            finds no break.
          </p>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              {types.map((type) => (
                <CheckField
                  key={type.id}
                  label={type.name}
                  hint={type.note ?? undefined}
                  checked={typed.breakTypes.includes(type.id)}
                  onChange={(event) => change(withBreakType(typed, type.id, event.target.checked))}
                />
              ))}
            </div>
            <p className={NOTE}>
              {typed.breakTypes.length === 0
                ? "None is ticked: it may play in any break Tinbox plans."
                : "It plays only in breaks of what is ticked."}
            </p>
          </>
        )}
        <SelectField
          className="max-w-xl"
          label="Place in the break"
          hint={noPlace ?? placeSaid(typed)}
          value={typed.place}
          onChange={(event) => set({ place: event.target.value })}
        >
          {placeChoices(typed.place).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      </Part>

      <Part legend="Over the day and the weeks">
        <SelectField
          className="max-w-xl"
          label="Spread"
          hint={
            everyHour
              ? "It plays once in each hour it names, so the hours say how often: the plays a day are not used."
              : "Over the hours it names. Spread evenly, it takes other hours each day."
          }
          value={typed.spread}
          onChange={(event) => set({ spread: event.target.value })}
        >
          {spreadChoices(typed.spread).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          className="max-w-xl"
          label="Weeks"
          hint={weeks ?? undefined}
          value={typed.weeks}
          onChange={(event) => set({ weeks: weeksAsked(event.target.value) })}
        >
          {WEEKS_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
        {typed.weeks === "cycle" && (
          <>
            <div className="grid max-w-xl grid-cols-2 items-start gap-3">
              <FormField
                label="Weeks in the cycle"
                inputMode="numeric"
                autoComplete="off"
                maxLength={2}
                hint={`2 to ${MOST_CYCLE}.`}
                value={typed.cycleLength}
                onChange={(event) => set({ cycleLength: event.target.value })}
              />
              <FormField
                label="The week that plays"
                inputMode="numeric"
                autoComplete="off"
                maxLength={2}
                hint="1 is the campaign's first week."
                value={typed.cycleWeek}
                onChange={(event) => set({ cycleWeek: event.target.value })}
              />
            </div>
            {problems.cycle !== undefined && (
              <p className={WRONG} role="alert">
                {problems.cycle}
              </p>
            )}
          </>
        )}
      </Part>

      <div className="flex flex-col gap-3">
        {gone && <Alert tone="error" title={RULE_GONE} />}
        {since && (
          <Alert tone="warning" quiet title="This rule was changed by somebody else since this form opened">
            Saving puts what this form says in its place.
          </Alert>
        )}
        {save.isError && !gone && <Alert tone="error" title={errorWords(save.error)} />}
        <p className={NOTE}>{CAMPAIGN_SAVING}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess || gone}>
            {ruleSaveWords(was === undefined, save.isPending)}
          </Button>
          <Button disabled={save.isPending} onClick={() => onDone()}>
            {was === undefined ? "Leave it" : "Leave it as it is"}
          </Button>
        </div>
      </div>
    </form>
  );
}
