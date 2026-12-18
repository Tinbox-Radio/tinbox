import { useMutation } from "@tanstack/react-query";
import { Alert, Button, CheckField, FormField, SelectField, TextAreaField } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import {
  bookCampaign,
  saveCampaign,
  type AdsBook,
  type Campaign,
  type CampaignBody,
  type SavedCampaign,
} from "../api/ads.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import {
  MOST,
  blankCampaign,
  campaignBodyOf,
  campaignBooking,
  campaignProblems,
  campaignSaveWords,
  campaignSaving,
  clientChoices,
  hasCampaignProblems,
  isCampaignChanged,
  runSaid,
  sharesOf,
  spotNotTheirs,
  spotsSaid,
  typedCampaignOf,
  withClient,
  withSpot,
  type TypedCampaign,
} from "../lib/campaign-form-words.ts";
import { byAnother } from "../lib/clock-form-words.ts";
import { say } from "../lib/language.ts";
import { LEAVE_IT, errorWords, issueWords } from "../lib/words.ts";
import { Part, useAdsChanged } from "./ads-advertiser-form.tsx";
import { useOrgHome } from "./org.tsx";

const ADVERTISER = { en: "Advertiser", nl: "Adverteerder" } as const;

/** What a form says of something it does not let change: its name and what it is. */
const LABEL = "text-label font-medium text-text-secondary";
const SAID = "flex h-(--tb-size-control) items-center";

/**
 * The form that books a campaign or changes one: whose it is, its name, the days it runs,
 * which spots it keeps out of its ad breaks, and which of the advertiser's spots it plays, each with
 * its share. Its rules and words are in `src/lib/campaign-form-words.ts`.
 *
 * A campaign is sent whole, and saving replaces its spots and its rules with what is sent. This
 * form says nothing of the airing plans (rules), so it sends them as the campaign has them now,
 * and whether it is cancelled with them. A form that says what the campaign says sends nothing.
 * The advertiser of a campaign that exists stays: its spots are theirs.
 */
export function CampaignEditor({
  campaign,
  clientId = null,
  book,
  today,
  onDone,
}: {
  /** The campaign that is changed, as it is read now; none for a new one. */
  campaign?: Campaign;
  /** For a new campaign: the advertiser it is opened for, when one is known. */
  clientId?: string | null;
  /** The organisation's advertisers and spots, as they are read now. */
  book: AdsBook;
  /** Today at the station, to say of the days whether they have passed. */
  today: string;
  /** The form is left: with the campaign as it was saved, or with nothing changed. */
  onDone: (saved?: SavedCampaign) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useAdsChanged();
  const lang = useLang();
  // The form is about the campaign as it was when it opened, whatever is read of it since.
  const [was] = useState(campaign);
  const [typed, setTyped] = useState(() =>
    was === undefined ? blankCampaign(clientId, book, lang) : typedCampaignOf(was, book, lang),
  );
  const [tried, setTried] = useState(false);

  const save = useMutation({
    mutationFn: (body: CampaignBody): Promise<SavedCampaign> =>
      was === undefined ? bookCampaign(api, home.org.id, body) : saveCampaign(api, home.org.id, was.id, body),
    onSuccess: async (saved) => {
      await changed();
      onDone(saved);
    },
  });

  const all = campaignProblems(typed, lang);
  const problems = tried ? all : {};
  const change = (next: TypedCampaign) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    setTyped(next);
  };
  const set = (next: Partial<TypedCampaign>) => change({ ...typed, ...next });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasCampaignProblems(all)) return;
    if (was !== undefined && !isCampaignChanged(was, typed)) {
      onDone();
      return;
    }
    // Its airing plans, and whether it is cancelled, are the campaign's as it is read now.
    const now = campaign ?? was;
    save.mutate(campaignBodyOf(typed, now?.rules ?? [], now?.status === "cancelled"));
  };

  const client = book.advertisers.find((one) => one.id === typed.client);
  const shares = sharesOf(typed);
  const run = runSaid(typed, today, lang);
  const notTheirs = issueWords(save.error, "spots") !== null;
  // A campaign without an airing plan is planned nowhere, so saving it says nothing of planning.
  const saving = was === undefined ? campaignBooking(lang) : was.rules.length > 0 ? campaignSaving(lang) : null;
  // Somebody else's change shows as a campaign that no longer says what this form opened with.
  const since =
    was !== undefined &&
    campaign !== undefined &&
    isCampaignChanged(campaign, typedCampaignOf(was, book, lang)) &&
    byAnother(save.status);

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={submit}
      noValidate
      aria-label={
        was === undefined
          ? say(lang, { en: "New campaign", nl: "Nieuwe campagne" })
          : say(lang, { en: `Change ${was.name}`, nl: `${was.name} wijzigen` })
      }
    >
      <div className="flex flex-col gap-3">
        {was === undefined ? (
          <SelectField
            className="max-w-xl"
            label={say(lang, ADVERTISER)}
            hint={say(lang, {
              en: "Whose spots it plays. An advertiser is added under Advertisers.",
              nl: "Wiens spots ze speelt. Een adverteerder voeg je toe onder Adverteerders.",
            })}
            value={typed.client}
            onChange={(event) => change(withClient(typed, event.target.value, book, lang))}
            error={problems.client}
          >
            <option value="">{say(lang, { en: "Choose an advertiser…", nl: "Kies een adverteerder…" })}</option>
            {clientChoices(book).map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </SelectField>
        ) : (
          <div className="flex flex-col gap-1">
            <span className={LABEL}>{say(lang, ADVERTISER)}</span>
            <span className={SAID}>
              {client?.name ??
                say(lang, { en: "An advertiser that is gone", nl: "Een adverteerder die er niet meer is" })}
            </span>
          </div>
        )}
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <FormField
            label={say(lang, { en: "Name", nl: "Naam" })}
            hint={
              was === undefined
                ? say(lang, {
                    en: "What the station calls it, such as the offer it is about.",
                    nl: "Hoe de zender ze noemt, zoals het aanbod waarover ze gaat.",
                  })
                : undefined
            }
            maxLength={MOST.name}
            autoComplete="off"
            value={typed.name}
            onChange={(event) => set({ name: event.target.value })}
            error={problems.name}
          />
          <FormField
            label={say(lang, { en: "Reference", nl: "Referentie" })}
            hint={say(lang, { en: "The station's own number for it.", nl: "Het eigen nummer van de zender ervoor." })}
            maxLength={MOST.reference}
            autoComplete="off"
            value={typed.reference}
            onChange={(event) => set({ reference: event.target.value })}
            error={problems.reference}
          />
        </div>
        <div className="grid max-w-xl items-start gap-3 sm:grid-cols-2">
          <FormField
            type="date"
            label={say(lang, { en: "First day", nl: "Eerste dag" })}
            value={typed.from}
            onChange={(event) => set({ from: event.target.value })}
            error={problems.from}
          />
          <FormField
            type="date"
            label={say(lang, { en: "Last day", nl: "Laatste dag" })}
            min={typed.from === "" ? undefined : typed.from}
            value={typed.to}
            onChange={(event) => set({ to: event.target.value })}
            error={problems.to}
          />
        </div>
        {run !== null && <p className="m-0 text-label text-text-muted">{run}</p>}
      </div>

      <Part legend="Spots">
        {typed.spots.length > 0 && (
          <ul
            className="m-0 flex list-none flex-col gap-3 p-0"
            aria-label={say(lang, { en: "The advertiser's spots", nl: "De spots van de adverteerder" })}
          >
            {typed.spots.map((spot) => {
              const wrong = problems.spots?.[spot.itemId];
              const part = shares.get(spot.itemId);
              return (
                <li key={spot.itemId}>
                  <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" aria-label={spot.title}>
                    <CheckField
                      label={spot.title}
                      checked={spot.plays}
                      onChange={(event) => change(withSpot(typed, spot.itemId, { plays: event.target.checked }))}
                    />
                    {spot.plays && (
                      <div className="grid max-w-3xl items-start gap-3 pl-7 sm:grid-cols-3">
                        <FormField
                          label={say(lang, { en: "Share", nl: "Aandeel" })}
                          inputMode="numeric"
                          maxLength={3}
                          autoComplete="off"
                          hint={
                            part === undefined
                              ? undefined
                              : say(lang, { en: `${part}% of the plays`, nl: `${part}% van de uitzendingen` })
                          }
                          value={spot.share}
                          onChange={(event) => change(withSpot(typed, spot.itemId, { share: event.target.value }))}
                          error={wrong?.share}
                        />
                        <FormField
                          type="date"
                          label={say(lang, { en: "From", nl: "Vanaf" })}
                          hint={say(lang, {
                            en: "Empty: the campaign's first day.",
                            nl: "Leeg: de eerste dag van de campagne.",
                          })}
                          value={spot.from}
                          onChange={(event) => change(withSpot(typed, spot.itemId, { from: event.target.value }))}
                        />
                        <FormField
                          type="date"
                          label={say(lang, { en: "Until", nl: "Tot" })}
                          hint={say(lang, {
                            en: "Empty: the campaign's last day.",
                            nl: "Leeg: de laatste dag van de campagne.",
                          })}
                          value={spot.to}
                          onChange={(event) => change(withSpot(typed, spot.itemId, { to: event.target.value }))}
                          error={wrong?.days}
                        />
                      </div>
                    )}
                  </fieldset>
                </li>
              );
            })}
          </ul>
        )}
        <p className="m-0 max-w-3xl text-label text-text-muted">{spotsSaid(typed, lang)}</p>
        {notTheirs && <Alert tone="error" quiet title={spotNotTheirs(lang)} />}
      </Part>

      <Part legend={say(lang, { en: "In an ad break", nl: "In een reclameblok" })}>
        <CheckField
          label={say(lang, {
            en: "No second spot of the same advertiser",
            nl: "Geen tweede spot van dezelfde adverteerder",
          })}
          checked={typed.apart.advertiser}
          onChange={(event) => set({ apart: { ...typed.apart, advertiser: event.target.checked } })}
        />
        <CheckField
          label={say(lang, {
            en: "No spot of another advertiser in the same sector",
            nl: "Geen spot van een andere adverteerder uit dezelfde sector",
          })}
          hint={say(lang, {
            en: "An advertiser without a sector is kept apart from no other advertiser.",
            nl: "Een adverteerder zonder sector wordt van geen enkele andere adverteerder gescheiden.",
          })}
          checked={typed.apart.sector}
          onChange={(event) => set({ apart: { ...typed.apart, sector: event.target.checked } })}
        />
        <CheckField
          label={say(lang, { en: "No spot with the same voice", nl: "Geen spot met dezelfde stem" })}
          hint={say(lang, {
            en: "By who speaks a spot, as its advertiser's page says.",
            nl: "Volgens wie een spot inspreekt, zoals de pagina van de adverteerder zegt.",
          })}
          checked={typed.apart.voice}
          onChange={(event) => set({ apart: { ...typed.apart, voice: event.target.checked } })}
        />
      </Part>

      <TextAreaField
        className="max-w-3xl"
        label={say(lang, { en: "Notes", nl: "Notities" })}
        hint={say(lang, {
          en: "For the station only: who may see the campaigns reads them.",
          nl: "Alleen voor de zender: wie de campagnes mag zien, leest ze.",
        })}
        rows={3}
        maxLength={MOST.notes}
        autoComplete="off"
        value={typed.notes}
        onChange={(event) => set({ notes: event.target.value })}
        error={problems.notes}
      />

      <div className="flex flex-col gap-3">
        {since && (
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: "This campaign was changed by somebody else since this form opened",
              nl: "Iemand anders wijzigde deze campagne sinds dit formulier openging",
            })}
          >
            {say(lang, {
              en: "Saving puts what this form says in its place. Its airing plans stay as they are now.",
              nl: "Bewaren zet wat dit formulier zegt in de plaats. Haar uitzendplannen blijven zoals ze nu zijn.",
            })}
          </Alert>
        )}
        {save.isError && !notTheirs && <Alert tone="error" title={errorWords(save.error, lang)} />}
        {saving !== null && <p className="m-0 max-w-3xl text-label text-text-muted">{saving}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {campaignSaveWords(was === undefined, save.isPending, lang)}
          </Button>
          {was !== undefined && (
            <Button disabled={save.isPending} onClick={() => onDone()}>
              {say(lang, LEAVE_IT)}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
