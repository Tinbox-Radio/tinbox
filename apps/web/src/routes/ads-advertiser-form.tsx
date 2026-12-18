import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, FormField, SelectField, TextAreaField } from "@tinbox/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { changeAdvertiser, makeAdvertiser, makeSector, type Advertiser, type Sector } from "../api/ads.ts";
import { useApi } from "../app/context.tsx";
import { useLang } from "../app/language.tsx";
import { orgQuery } from "../app/queries.ts";
import {
  MOST,
  NEW_SECTOR,
  advertiserBodyOf,
  advertiserChange,
  advertiserProblems,
  advertiserSaveWords,
  advertiserSavingWords,
  blankAdvertiser,
  hasAdvertiserProblems,
  newSectorHint,
  sectorAsked,
  sectorChoices,
  sectorHint,
  typedAdvertiserOf,
  type TypedAdvertiser,
} from "../lib/advertiser-form-words.ts";
import type { Standing } from "../lib/advertiser-words.ts";
import { byAnother, nameRefused } from "../lib/clock-form-words.ts";
import { say } from "../lib/language.ts";
import { LEAVE_IT, errorWords, issueWords } from "../lib/words.ts";
import { useOrgHome } from "./org.tsx";

/** What it takes to add or change an advertiser: an organisation permission, as seeing them is. */
export const EDIT_CLIENTS = "ads.edit";

/**
 * After a change to the advertisers everything read about the organisation is asked again: the
 * book every station's Ads pages are told from, and the stations' breaks, which another sector
 * for a client moves.
 */
export function useAdsChanged(): () => Promise<void> {
  const api = useApi();
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: orgQuery(api, home.org.id).queryKey });
}

/** A part of a form with a name of its own. */
export function Part({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="mb-3 p-0 font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}

/**
 * The form that adds an advertiser or changes one: who they are, the sector they are in, how to
 * reach them and what the station keeps about them. Its rules and words are in
 * `src/lib/advertiser-form-words.ts`.
 *
 * A new advertiser is sent whole; a change sends only what differs, and a form that says what is
 * known already sends nothing. A sector the organisation does not have yet is made first, by
 * a call of its own: from then on it exists and the form names it, whatever becomes of the
 * client, so a second try never makes it twice.
 */
export function AdvertiserEditor({
  client,
  standing,
  sectors,
  onDone,
}: {
  /** The client that is changed, with what is booked for them; neither for a new one. */
  client?: Advertiser;
  standing?: Pick<Standing, "live">;
  /** The organisation's sectors, as they are read now. */
  sectors: readonly Sector[];
  /** The form is left: with the client that was added, or with nothing new. */
  onDone: (made?: Advertiser) => void;
}) {
  const api = useApi();
  const home = useOrgHome();
  const changed = useAdsChanged();
  const lang = useLang();
  // The form is about the client as they were when it opened, whatever is read of them since.
  const [was] = useState(client);
  const [typed, setTyped] = useState(() => (was === undefined ? blankAdvertiser() : typedAdvertiserOf(was)));
  const [tried, setTried] = useState(false);
  // The sectors this form made: the organisation's list may not have been read again yet.
  const [made, setMade] = useState<readonly Sector[]>([]);
  const known = [...sectors, ...made.filter((one) => !sectors.some((sector) => sector.id === one.id))];

  const save = useMutation({
    mutationFn: (sectorId: string | null): Promise<Advertiser> =>
      was === undefined
        ? makeAdvertiser(api, home.org.id, advertiserBodyOf(typed, sectorId))
        : changeAdvertiser(api, home.org.id, was.id, advertiserChange(was, typed, sectorId) ?? {}),
    onSuccess: async (saved) => {
      await changed();
      onDone(was === undefined ? saved : undefined);
    },
  });
  const sector = useMutation({
    mutationFn: (name: string) => makeSector(api, home.org.id, name),
    onSuccess: (one) => {
      setMade((before) => [...before, one]);
      setTyped((before) => ({ ...before, sector: one.id, newSector: "" }));
      save.mutate(one.id);
    },
    // Somebody else may have made a sector by this name in the meantime: with the list read
    // again, the next try joins theirs.
    onError: () => void changed(),
  });
  const busy = sector.isPending || save.isPending;

  const all = advertiserProblems(typed, lang);
  const problems = tried ? all : {};
  const set = (next: Partial<TypedAdvertiser>) => {
    // What the API said to the last try is about that try.
    if (save.isError) save.reset();
    if (sector.isError) sector.reset();
    setTyped({ ...typed, ...next });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (hasAdvertiserProblems(all)) return;
    const asked = sectorAsked(typed, known);
    if (asked.kind === "new") {
      sector.mutate(asked.name);
      return;
    }
    const sectorId = asked.kind === "known" ? asked.id : null;
    if (was !== undefined && advertiserChange(was, typed, sectorId) === null) onDone();
    else save.mutate(sectorId);
  };

  // What the API alone can say, at the field it is about.
  const nameTaken = nameRefused(save.error);
  const mailRefused = issueWords(save.error, "email") ?? undefined;
  const sectorGone = issueWords(save.error, "sectorId") ?? issueWords(save.error, "") ?? undefined;
  const sectorTaken = nameRefused(sector.error);
  const placed = nameTaken !== undefined || mailRefused !== undefined || sectorGone !== undefined;
  const saving = advertiserSavingWords(was, typed, known, standing, lang);
  // Somebody else's change shows as a client that no longer says what this form opened with.
  const since =
    was !== undefined &&
    client !== undefined &&
    advertiserChange(client, typedAdvertiserOf(was), was.sectorId) !== null &&
    byAnother(save.status);

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={submit}
      noValidate
      aria-label={
        was === undefined
          ? say(lang, { en: "New advertiser", nl: "Nieuwe adverteerder" })
          : say(lang, { en: `Change ${was.name}`, nl: `${was.name} wijzigen` })
      }
    >
      <div className="flex flex-col gap-3">
        <FormField
          className="max-w-xl"
          label={say(lang, { en: "Name", nl: "Naam" })}
          hint={
            was === undefined
              ? say(lang, {
                  en: "As the station knows them, such as the name on their shop.",
                  nl: "Zoals de zender hen kent, zoals de naam op hun winkel.",
                })
              : undefined
          }
          maxLength={MOST.name}
          autoComplete="off"
          value={typed.name}
          onChange={(event) => set({ name: event.target.value })}
          error={problems.name ?? nameTaken}
        />
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
          <SelectField
            label="Sector"
            hint={sectorHint(lang)}
            value={typed.sector}
            onChange={(event) => set({ sector: event.target.value })}
            error={sectorGone}
          >
            <option value="">{say(lang, { en: "No sector", nl: "Geen sector" })}</option>
            {sectorChoices(known, typed, lang).map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
            <option value={NEW_SECTOR}>{say(lang, { en: "A new sector…", nl: "Een nieuwe sector…" })}</option>
          </SelectField>
          {typed.sector === NEW_SECTOR && (
            <FormField
              label={say(lang, { en: "Name of the new sector", nl: "Naam van de nieuwe sector" })}
              hint={newSectorHint(typed, known, lang)}
              maxLength={MOST.newSector}
              autoComplete="off"
              value={typed.newSector}
              onChange={(event) => set({ newSector: event.target.value })}
              error={problems.newSector ?? sectorTaken}
            />
          )}
        </div>
      </div>

      <Part legend={say(lang, { en: "How to reach them", nl: "Hoe je hen bereikt" })}>
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-2">
          <FormField
            label="Contact"
            hint={say(lang, { en: "Who the station talks to.", nl: "Met wie de zender praat." })}
            maxLength={MOST.contact}
            autoComplete="off"
            value={typed.contact}
            onChange={(event) => set({ contact: event.target.value })}
            error={problems.contact}
          />
          <FormField
            label={say(lang, { en: "Phone", nl: "Telefoon" })}
            type="tel"
            maxLength={MOST.phone}
            autoComplete="off"
            value={typed.phone}
            onChange={(event) => set({ phone: event.target.value })}
            error={problems.phone}
          />
        </div>
        <FormField
          className="max-w-xl"
          label="Mail"
          type="email"
          maxLength={MOST.email}
          autoComplete="off"
          value={typed.email}
          onChange={(event) => set({ email: event.target.value })}
          error={problems.email ?? mailRefused}
        />
        <TextAreaField
          className="max-w-xl"
          label={say(lang, { en: "Address", nl: "Adres" })}
          maxLength={MOST.address}
          autoComplete="off"
          value={typed.address}
          onChange={(event) => set({ address: event.target.value })}
          error={problems.address}
        />
      </Part>

      <Part legend={say(lang, { en: "For the station's books", nl: "Voor de boekhouding van de zender" })}>
        <div className="grid max-w-3xl items-start gap-3 sm:grid-cols-3">
          <FormField
            label={say(lang, { en: "VAT number", nl: "Btw-nummer" })}
            maxLength={MOST.vat}
            autoComplete="off"
            value={typed.vat}
            onChange={(event) => set({ vat: event.target.value })}
            error={problems.vat}
          />
          <FormField
            label={say(lang, { en: "Reference", nl: "Referentie" })}
            hint={say(lang, {
              en: "The station's own number for them.",
              nl: "Het eigen nummer van de zender voor hen.",
            })}
            maxLength={MOST.reference}
            autoComplete="off"
            value={typed.reference}
            onChange={(event) => set({ reference: event.target.value })}
            error={problems.reference}
          />
          <FormField
            label={say(lang, { en: "Looked after by", nl: "Opgevolgd door" })}
            hint={say(lang, { en: "Who at the station sells to them.", nl: "Wie bij de zender aan hen verkoopt." })}
            maxLength={MOST.manager}
            autoComplete="off"
            value={typed.manager}
            onChange={(event) => set({ manager: event.target.value })}
            error={problems.manager}
          />
        </div>
        <TextAreaField
          className="max-w-3xl"
          label={say(lang, { en: "Notes", nl: "Notities" })}
          hint={say(lang, {
            en: "For the station only: who may see the advertisers reads them.",
            nl: "Alleen voor de zender: wie de adverteerders mag zien, leest ze.",
          })}
          rows={4}
          maxLength={MOST.notes}
          autoComplete="off"
          value={typed.notes}
          onChange={(event) => set({ notes: event.target.value })}
          error={problems.notes}
        />
      </Part>

      <div className="flex flex-col gap-3">
        {since && (
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: "This advertiser was changed by somebody else since this form opened",
              nl: "Iemand anders wijzigde deze adverteerder sinds dit formulier openging",
            })}
          >
            {say(lang, {
              en: "Saving changes what differs here from what it was when the form opened.",
              nl: "Bewaren wijzigt wat hier anders is dan toen het formulier openging.",
            })}
          </Alert>
        )}
        {sector.isError && sectorTaken === undefined && <Alert tone="error" title={errorWords(sector.error, lang)} />}
        {save.isError && !placed && <Alert tone="error" title={errorWords(save.error, lang)} />}
        {saving !== null && <p className="m-0 text-label text-text-muted">{saving}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy || save.isSuccess}>
            {advertiserSaveWords(was === undefined, busy, lang)}
          </Button>
          {was !== undefined && (
            <Button disabled={busy} onClick={() => onDone()}>
              {say(lang, LEAVE_IT)}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
