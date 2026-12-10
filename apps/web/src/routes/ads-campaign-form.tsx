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
import {
  CAMPAIGN_BOOKING,
  CAMPAIGN_SAVING,
  MOST,
  SPOT_NOT_THEIRS,
  blankCampaign,
  campaignBodyOf,
  campaignProblems,
  campaignSaveWords,
  clientChoices,
  hasCampaignProblems,
  isCampaignChanged,
  runSaid,
  sharesOf,
  spotsSaid,
  typedCampaignOf,
  withClient,
  withSpot,
  type TypedCampaign,
} from "../lib/campaign-form-words.ts";
import { byAnother } from "../lib/clock-form-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import { Part, useAdsChanged } from "./ads-advertiser-form.tsx";
import { useOrgHome } from "./org.tsx";

/** What a form says of something it does not let change: its name and what it is. */
const LABEL = "text-label font-medium text-text-secondary";
const SAID = "flex h-(--tb-size-control) items-center";

/**
 * The form that books a campaign or changes one: whose it is, its name, the days it runs,
 * which spots it keeps out of its breaks, and which of the client's spots it plays, each with
 * its share. Its rules and words are in `src/lib/campaign-form-words.ts`.
 *
 * A campaign is sent whole, and saving replaces its spots and its rules with what is sent. This
 * form says nothing of the rules, so it sends them as the campaign has them now, and whether
 * it is cancelled with them. A form that says what the campaign says sends nothing. The client
 * of a campaign that exists stays: its spots are theirs.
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
  /** For a new campaign: the client it is opened for, when one is known. */
  clientId?: string | null;
  /** The organisation's clients and spots, as they are read now. */
  book: AdsBook;
  /** Today at the station, to say of the days whether they have passed. */
  today: string;
  /** The form is left: with the campaign as it was saved, or with nothing changed. */
  onDone: (saved?: SavedCampaign) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useAdsChanged();
  // The form is about the campaign as it was when it opened, whatever is read of it since.
  const [was] = useState(campaign);
  const [typed, setTyped] = useState(() =>
    was === undefined ? blankCampaign(clientId, book) : typedCampaignOf(was, book),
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

  const all = campaignProblems(typed);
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
    // Its rules, and whether it is cancelled, are the campaign's as it is read now.
    const now = campaign ?? was;
    save.mutate(campaignBodyOf(typed, now?.rules ?? [], now?.status === "cancelled"));
  };

  const client = book.advertisers.find((one) => one.id === typed.client);
  const shares = sharesOf(typed);
  const run = runSaid(typed, today);
  const notTheirs = issueWords(save.error, "spots") !== null;
  // A campaign without a rule is planned nowhere, so saving it says nothing of planning.
  const saving = was === undefined ? CAMPAIGN_BOOKING : was.rules.length > 0 ? CAMPAIGN_SAVING : null;
  // Somebody else's change shows as a campaign that no longer says what this form opened with.
  const since =
    was !== undefined &&
    campaign !== undefined &&
    isCampaignChanged(campaign, typedCampaignOf(was, book)) &&
    byAnother(save.status);

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={submit}
      noValidate
      aria-label={was === undefined ? "New campaign" : `Change ${was.name}`}
    >
      <div className="flex flex-col gap-3">
        {was === undefined ? (
          <SelectField
            className="max-w-xl"
            label="Client"
            hint="Whose spots it plays. A client is added under Advertisers."
            value={typed.client}
            onChange={(event) => change(withClient(typed, event.target.value, book))}
            error={problems.client}
          >
            <option value="">Choose a client…</option>
            {clientChoices(book).map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </SelectField>
        ) : (
          <div className="flex flex-col gap-1">
            <span className={LABEL}>Client</span>
            <span className={SAID}>{client?.name ?? "A client that is gone"}</span>
          </div>
        )}
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <FormField
            label="Name"
            hint={was === undefined ? "What the station calls it, such as the offer it is about." : undefined}
            maxLength={MOST.name}
            autoComplete="off"
            value={typed.name}
            onChange={(event) => set({ name: event.target.value })}
            error={problems.name}
          />
          <FormField
            label="Reference"
            hint="The station's own number for it."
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
            label="First day"
            value={typed.from}
            onChange={(event) => set({ from: event.target.value })}
            error={problems.from}
          />
          <FormField
            type="date"
            label="Last day"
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
          <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="The client's spots">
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
                          label="Share"
                          inputMode="numeric"
                          maxLength={3}
                          autoComplete="off"
                          hint={part === undefined ? undefined : `${part}% of the plays`}
                          value={spot.share}
                          onChange={(event) => change(withSpot(typed, spot.itemId, { share: event.target.value }))}
                          error={wrong?.share}
                        />
                        <FormField
                          type="date"
                          label="From"
                          hint="Empty: the campaign's first day."
                          value={spot.from}
                          onChange={(event) => change(withSpot(typed, spot.itemId, { from: event.target.value }))}
                        />
                        <FormField
                          type="date"
                          label="Until"
                          hint="Empty: the campaign's last day."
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
        <p className="m-0 max-w-3xl text-label text-text-muted">{spotsSaid(typed)}</p>
        {notTheirs && <Alert tone="error" quiet title={SPOT_NOT_THEIRS} />}
      </Part>

      <Part legend="In a break">
        <CheckField
          label="No second spot of the same client"
          checked={typed.apart.advertiser}
          onChange={(event) => set({ apart: { ...typed.apart, advertiser: event.target.checked } })}
        />
        <CheckField
          label="No spot of another client in the same sector"
          hint="A client without a sector is kept apart from no other client."
          checked={typed.apart.sector}
          onChange={(event) => set({ apart: { ...typed.apart, sector: event.target.checked } })}
        />
        <CheckField
          label="No spot with the same voice"
          hint="By who speaks a spot, as its client's page says."
          checked={typed.apart.voice}
          onChange={(event) => set({ apart: { ...typed.apart, voice: event.target.checked } })}
        />
      </Part>

      <TextAreaField
        className="max-w-3xl"
        label="Notes"
        hint="For the station only: who may see the campaigns reads them."
        rows={3}
        maxLength={MOST.notes}
        autoComplete="off"
        value={typed.notes}
        onChange={(event) => set({ notes: event.target.value })}
        error={problems.notes}
      />

      <div className="flex flex-col gap-3">
        {since && (
          <Alert tone="warning" quiet title="This campaign was changed by somebody else since this form opened">
            Saving puts what this form says in its place. Its rules stay as they are now.
          </Alert>
        )}
        {save.isError && !notTheirs && <Alert tone="error" title={errorWords(save.error)} />}
        {saving !== null && <p className="m-0 max-w-3xl text-label text-text-muted">{saving}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || save.isSuccess}>
            {campaignSaveWords(was === undefined, save.isPending)}
          </Button>
          {was !== undefined && (
            <Button disabled={save.isPending} onClick={() => onDone()}>
              Leave it as it is
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
