import { useMutation } from "@tanstack/react-query";
import { Alert, Button, CheckField, FormField, HourPicker, SelectField } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import { saveCampaign, type Campaign, type CampaignBody, type CampaignRule, type SavedCampaign } from "../api/ads.ts";
import type { Programme } from "../api/programme.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { campaignSaving } from "../lib/campaign-form-words.ts";
import { byAnother } from "../lib/clock-form-words.ts";
import { say } from "../lib/language.ts";
import {
  MOST_CYCLE,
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
  ruleGone,
  ruleProblems,
  ruleSaveWords,
  spreadChoices,
  typedRuleOf,
  weekDays,
  weeksAsked,
  weeksChoices,
  weeksSaid,
  withAllHours,
  withBreakHours,
  withBreakType,
  withHour,
  withRule,
  withSameHours,
  type TypedRule,
} from "../lib/rule-form-words.ts";
import { LEAVE_IT, errorWords, issueWords } from "../lib/words.ts";
import { Part, useAdsChanged } from "./ads-advertiser-form.tsx";
import { useOrgHome } from "./org.tsx";

const NOTE = "m-0 max-w-3xl text-label text-text-muted";
const WRONG = "m-0 text-label text-error";

/**
 * The form of an airing plan: what a campaign asks of a station, as a new plan or in place of
 * one it has (the API's rule): how often it plays on each day of the week, in which hours, in
 * which ad breaks and where in them, how its plays are spread and in which weeks. Its rules and
 * words are in `src/lib/rule-form-words.ts`. "Hours with an ad break" names, in one press, the
 * hours the week's clocks have an ad break for it.
 *
 * An airing plan is not saved by itself: the API replaces a campaign whole, so the campaign is
 * sent as it is read now with this plan in its place (`withRule`). A form that says what the
 * plan says sends nothing. The answer says what planning did, and goes back to the page.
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
  const lang = useLang();
  const days = weekDays(lang);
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

  const all = ruleProblems(typed, lang);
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
  const aWeek = aWeekSaid(typed, lang);
  const has = breakHours(programme, typed.breakTypes);
  const without = hoursWithout(typed, has);
  const noBreak = noBreakSaid(typed, has, lang);
  const types = breakChoices(programme, typed.breakTypes, lang);
  const noPlace = placeMissing(typed, programme, lang);
  const weeks = weeksSaid(typed, lang);
  const noBreakWord = say(lang, { en: "no ad break", nl: "geen reclameblok" });
  // The API names a rule that is not the campaign's any more: somebody took it away meanwhile.
  const gone = issueWords(save.error, "rules") !== null;
  // Somebody else's change shows as a rule that no longer says what this form opened with.
  const now = was === undefined ? undefined : campaign.rules.find((one) => one.id === was.id);
  const since =
    was !== undefined && now !== undefined && isRuleChanged(now, typedRuleOf(was)) && byAnother(save.status);
  const name = ruleFormName(was === undefined ? null : nr, lang);

  return (
    <form className="flex flex-col gap-6" onSubmit={submit} noValidate aria-label={name}>
      <Part legend={say(lang, { en: "Plays a day", nl: "Uitzendingen per dag" })}>
        <div className="grid max-w-3xl grid-cols-4 items-start gap-3 sm:grid-cols-7">
          {days.map((day, index) => (
            <FormField
              key={day.name}
              label={day.short}
              aria-label={day.name}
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

      <Part legend={say(lang, { en: "Hours", nl: "Uren" })}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <CheckField
            label={say(lang, { en: "The same hours every day", nl: "Elke dag dezelfde uren" })}
            checked={typed.sameHours}
            onChange={(event) => change(withSameHours(typed, event.target.checked))}
          />
          <span className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => change(withBreakHours(typed, has))}>
              {say(lang, { en: "Hours with an ad break", nl: "Uren met een reclameblok" })}
            </Button>
            <Button size="sm" onClick={() => change(withAllHours(typed, true))}>
              {say(lang, { en: "Every hour", nl: "Elk uur" })}
            </Button>
            <Button size="sm" onClick={() => change(withAllHours(typed, false))}>
              {say(lang, { en: "No hour", nl: "Geen uur" })}
            </Button>
          </span>
        </div>
        {typed.sameHours ? (
          <HourPicker
            aria-label={say(lang, { en: "Every day", nl: "Elke dag" })}
            hours={dayHours(typed, 0)}
            marked={without[0] ?? []}
            markedWords={noBreakWord}
            onToggle={(hour) => change(withHour(typed, 0, hour))}
          />
        ) : (
          <ul
            className="m-0 flex list-none flex-col gap-2 p-0"
            aria-label={say(lang, { en: "Its hours, day by day", nl: "De uren, dag per dag" })}
          >
            {days.map((day, index) => (
              <li key={day.name} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-2">
                <span className="flex h-(--tb-size-control-sm) items-center text-label text-text-secondary">
                  {day.short}
                </span>
                <HourPicker
                  aria-label={day.name}
                  hours={dayHours(typed, index)}
                  marked={without[index] ?? []}
                  markedWords={noBreakWord}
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
          {hoursSaid(typed, lang)}{" "}
          {say(lang, {
            en: "An hour with a dashed edge has no ad break for this airing plan in the week's clocks.",
            nl: "Een uur met een stippelrand heeft geen reclameblok voor dit uitzendplan in de klokken van de week.",
          })}
        </p>
        {noBreak !== null && <Alert tone="warning" quiet title={noBreak} />}
      </Part>

      <Part legend={say(lang, { en: "Ad breaks", nl: "Reclameblokken" })}>
        {types.length === 0 ? (
          <p className={NOTE}>
            {say(lang, {
              en: `${station.name} has no break type that Tinbox plans yet. One is made under Break setup; until then the airing plan finds no ad break.`,
              nl: `${station.name} heeft nog geen bloktype dat Tinbox plant. Je maakt er een onder Blokinstellingen; tot dan vindt het uitzendplan geen reclameblok.`,
            })}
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
                ? say(lang, {
                    en: "None is ticked: it may play in any ad break Tinbox plans.",
                    nl: "Niets aangevinkt: ze mag spelen in elk reclameblok dat Tinbox plant.",
                  })
                : say(lang, {
                    en: "It plays only in ad breaks of what is ticked.",
                    nl: "Ze speelt alleen in reclameblokken van wat aangevinkt is.",
                  })}
            </p>
          </>
        )}
        <SelectField
          className="max-w-xl"
          label={say(lang, { en: "Place in the ad break", nl: "Plaats in het reclameblok" })}
          hint={noPlace ?? placeSaid(typed, lang)}
          value={typed.place}
          onChange={(event) => set({ place: event.target.value })}
        >
          {placeChoices(typed.place, lang).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      </Part>

      <Part legend={say(lang, { en: "Over the day and the weeks", nl: "Over de dag en de weken" })}>
        <SelectField
          className="max-w-xl"
          label={say(lang, { en: "Spread", nl: "Spreiding" })}
          hint={
            everyHour
              ? say(lang, {
                  en: "It plays once in each hour it names, so the hours say how often: the plays a day are not used.",
                  nl: "Ze speelt één keer in elk aangeduid uur, dus de uren zeggen hoe vaak: de uitzendingen per dag tellen niet.",
                })
              : say(lang, {
                  en: "Over the hours it names. Spread evenly, it takes other hours each day.",
                  nl: "Over de aangeduide uren. Gelijk gespreid neemt ze elke dag andere uren.",
                })
          }
          value={typed.spread}
          onChange={(event) => set({ spread: event.target.value })}
        >
          {spreadChoices(typed.spread, lang).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          className="max-w-xl"
          label={say(lang, { en: "Weeks", nl: "Weken" })}
          hint={weeks ?? undefined}
          value={typed.weeks}
          onChange={(event) => set({ weeks: weeksAsked(event.target.value) })}
        >
          {weeksChoices(lang).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </SelectField>
        {typed.weeks === "cycle" && (
          <>
            <div className="grid max-w-xl grid-cols-2 items-start gap-3">
              <FormField
                label={say(lang, { en: "Weeks in the cycle", nl: "Weken in de cyclus" })}
                inputMode="numeric"
                autoComplete="off"
                maxLength={2}
                hint={say(lang, { en: `2 to ${MOST_CYCLE}.`, nl: `2 tot ${MOST_CYCLE}.` })}
                value={typed.cycleLength}
                onChange={(event) => set({ cycleLength: event.target.value })}
              />
              <FormField
                label={say(lang, { en: "The week that plays", nl: "De week die speelt" })}
                inputMode="numeric"
                autoComplete="off"
                maxLength={2}
                hint={say(lang, { en: "1 is the campaign's first week.", nl: "1 is de eerste week van de campagne." })}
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
        {gone && <Alert tone="error" title={ruleGone(lang)} />}
        {since && (
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: "This airing plan was changed by somebody else since this form opened",
              nl: "Iemand anders wijzigde dit uitzendplan sinds dit formulier openging",
            })}
          >
            {say(lang, {
              en: "Saving puts what this form says in its place.",
              nl: "Bewaren zet wat dit formulier zegt in de plaats.",
            })}
          </Alert>
        )}
        {save.isError && !gone && <Alert tone="error" title={errorWords(save.error, lang)} />}
        <p className={NOTE}>{campaignSaving(lang)}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess || gone}>
            {ruleSaveWords(was === undefined, save.isPending, lang)}
          </Button>
          <Button disabled={save.isPending} onClick={() => onDone()}>
            {was === undefined ? say(lang, { en: "Leave it", nl: "Laat maar" }) : say(lang, LEAVE_IT)}
          </Button>
        </div>
      </div>
    </form>
  );
}
