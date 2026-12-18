import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { Alert, Badge, Button, CheckField, EmptyState, FormField, Panel, SegmentedControl } from "@tinbox/ui";
import { useState, type FormEvent } from "react";
import type { Station } from "../api/orgs.ts";
import {
  changeMember,
  invite,
  removeMember,
  takeBackInvitation,
  type Invited,
  type Member,
  type Sent,
  type Standing,
} from "../api/people.ts";
import { useApi } from "../app/context.tsx";
import { invitationsQuery, meQuery, membersQuery, orgQuery } from "../app/queries.ts";
import { whenWords } from "../lib/clock.ts";
import {
  ORG_ROLES,
  orgRoleMay,
  orgRoleWords,
  roleMay,
  roleWords,
  STATION_ROLES,
  againNote,
  againOf,
  blankStanding,
  changeNotes,
  changeProblem,
  emailProblem,
  emailSaid,
  holds,
  inviteProblem,
  peopleWords,
  removeWords,
  roleLines,
  sameStanding,
  sentOf,
  standingOf,
  mayWords,
  stationsOffered,
  takeBackWords,
  withRole,
} from "../lib/people-words.ts";
import { useNow } from "../lib/use-now.ts";
import { counted, errorWords } from "../lib/words.ts";
import { authedRoute } from "./authed.tsx";
import { useOrgHome } from "./org.tsx";
import { Ask, Fact, Facts, MANAGE_ORG, SettingsScreen, settingsRoute } from "./settings.tsx";
import { useLang } from "../app/language.tsx";
import { say, type Lang } from "../lib/language.ts";

/**
 * The people of the organisation: who is in it, what each of them is at its stations, who is
 * invited; change what somebody is, take somebody out, invite somebody, send an invitation
 * again or take it back. For the organisation's owners (`org.manage`).
 *
 * The people are the organisation's, as its library is: every station's settings show the same
 * ones. Somebody is an owner, who may do everything at every station, or a member with roles
 * station by station, several at one station if need be. The API replaces all of a member's
 * roles at once, so a change sends every role that stays (`src/lib/people-words.ts`).
 *
 * After a change everything read about the organisation is asked again: who may do what is
 * behind every screen, this one included for who gave up being an owner.
 */
export const settingsPeopleRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "people",
  component: PeopleScreen,
});

function PeopleScreen() {
  const lang = useLang();
  const home = useOrgHome();
  return (
    <SettingsScreen
      needs={MANAGE_ORG}
      of="organisation"
      page={say(lang, { en: "People", nl: "Mensen" })}
      refused={
        <Panel>
          <EmptyState title={say(lang, { en: "The people are the owners'", nl: "De mensen zijn voor de eigenaars" })}>
            Who is in {home.org.name}, and what each of them may do at its stations, is for its owners to say.
          </EmptyState>
        </Panel>
      }
    >
      {(station) => <People station={station} />}
    </SettingsScreen>
  );
}

/**
 * After a change to who may do what, everything read about the organisation is asked again.
 * The organisation itself comes first: when somebody changed what they are themselves, the
 * page they are on may no longer be theirs, and is gone before anything on it is asked again.
 */
function usePeopleChanged(): () => Promise<void> {
  const api = useApi();
  const home = useOrgHome();
  const queryClient = useQueryClient();
  return async () => {
    const { queryKey } = orgQuery(api, home.org.id);
    await queryClient.invalidateQueries({ queryKey, exact: true });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({ queryKey: meQuery(api).queryKey }),
    ]);
  };
}

function People({ station }: { station: Station }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const { me } = authedRoute.useRouteContext();
  const now = useNow(30_000);
  const asked = useQuery(membersQuery(api, home.org.id));
  const out = useQuery(invitationsQuery(api, home.org.id));
  const members = asked.data;
  const invitations = out.data;
  if (members === undefined || invitations === undefined) {
    const failed = asked.error ?? out.error;
    return failed === null ? (
      <p className="m-0 text-text-muted">{say(lang, { en: "Reading the people…", nl: "We lezen de mensen…" })}</p>
    ) : (
      <Alert tone="error" title={errorWords(failed, lang)} />
    );
  }
  const failed = asked.error ?? out.error;
  return (
    <>
      {failed !== null && (
        <Alert
          tone="warning"
          title={say(lang, {
            en: "The people could not be read just now",
            nl: "De mensen konden nu niet gelezen worden",
          })}
        >
          {say(lang, {
            en: "What shows here may have changed since.",
            nl: "Wat hier staat, kan sindsdien veranderd zijn.",
          })}{" "}
          {errorWords(failed, lang)}
        </Alert>
      )}
      <Panel
        title={say(lang, { en: "People", nl: "Mensen" })}
        actions={<span className="text-label text-text-muted">{peopleWords(members, lang)}</span>}
        padded={false}
        aria-label={say(lang, { en: "People", nl: "Mensen" })}
      >
        <p className="m-0 border-b border-line p-4 text-text-secondary">
          Everyone in {home.org.name}, with what they may do at its stations. The people are the organisation's: every
          station's settings show the same ones.
        </p>
        <ul
          className="m-0 flex list-none flex-col p-0"
          aria-label={say(lang, { en: "The organisation's people", nl: "De mensen van de organisatie" })}
        >
          {members.map((member) => (
            <PersonEntry key={member.userId} member={member} members={members} me={me.user.id} />
          ))}
        </ul>
      </Panel>
      {invitations.length > 0 && (
        <Panel
          title={say(lang, { en: "Invited", nl: "Uitgenodigd" })}
          actions={
            <span className="text-label text-text-muted">
              {say(lang, {
                en: counted(invitations.length, "invitation is out", "invitations are out"),
                nl: counted(invitations.length, "uitnodiging staat open", "uitnodigingen staan open"),
              })}
            </span>
          }
          padded={false}
          aria-label={say(lang, { en: "Invited", nl: "Uitgenodigd" })}
        >
          <ul
            className="m-0 flex list-none flex-col p-0"
            aria-label={say(lang, { en: "The invitations that are out", nl: "De openstaande uitnodigingen" })}
          >
            {invitations.map((invited) => (
              // One invitation is out per address: sent again, it is still this entry.
              <InvitedEntry key={invited.email} invited={invited} timeZone={station.timezone} now={now} />
            ))}
          </ul>
        </Panel>
      )}
      <Invite invitations={invitations} timeZone={station.timezone} now={now} />
    </>
  );
}

/** What somebody may do: a sentence for an owner and for who has no role, else a line per station. */
function StandingSaid({ person }: { person: Standing }) {
  const lang = useLang();
  const home = useOrgHome();
  const said = mayWords(person, lang);
  if (said !== null) return <p className="m-0 text-text-secondary">{said}</p>;
  return (
    <Facts>
      {roleLines(person.stationRoles, home.stations, lang).map((line) => (
        <Fact key={line.stationId} label={line.station}>
          {line.roles}
        </Fact>
      ))}
    </Facts>
  );
}

type Open = "change" | "remove";

/** One person: who they are and what they may do, and what may be done about it. One thing is open at a time. */
function PersonEntry({ member, members, me }: { member: Member; members: readonly Member[]; me: string }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = usePeopleChanged();
  const [open, setOpen] = useState<Open | null>(null);
  const remove = useMutation({
    mutationFn: () => removeMember(api, home.org.id, member.userId),
    onSuccess: changed,
  });
  const mine = member.userId === me;
  const start = (what: Open | null) => {
    remove.reset();
    setOpen(what);
  };
  return (
    <li className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0" aria-label={member.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="m-0 text-body font-semibold wrap-anywhere">{member.name}</h3>
            {member.role === "owner" && <Badge>{say(lang, { en: "Owner", nl: "Eigenaar" })}</Badge>}
            {mine && <Badge tone="selected">{say(lang, { en: "You", nl: "Jij" })}</Badge>}
          </div>
          <span className="text-label wrap-anywhere text-text-muted">{member.email}</span>
        </div>
        {open === null && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => start("change")}>
              {say(lang, { en: "Change", nl: "Wijzigen" })}
            </Button>
            {/* Nobody takes themselves out by a slip: another owner does that. */}
            {!mine && (
              <Button size="sm" onClick={() => start("remove")}>
                {say(lang, { en: "Remove", nl: "Verwijderen" })}
              </Button>
            )}
          </div>
        )}
      </div>
      <StandingSaid person={member} />
      {open === "change" && <ChangePerson member={member} members={members} me={me} onDone={() => start(null)} />}
      {open === "remove" && (
        <Ask
          asked={removeWords(member, home.org.name, lang)}
          busy={remove.isPending}
          onYes={() => remove.mutate()}
          onNo={() => start(null)}
        />
      )}
      {remove.isError && <Alert tone="error" title={errorWords(remove.error, lang)} />}
    </li>
  );
}

/** Somebody made an owner or a member, with other roles at the stations. */
function ChangePerson({
  member,
  members,
  me,
  onDone,
}: {
  member: Member;
  members: readonly Member[];
  me: string;
  onDone: () => void;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = usePeopleChanged();
  const was = standingOf(member);
  const [typed, setTyped] = useState(was);
  const save = useMutation({
    mutationFn: (standing: Standing) => changeMember(api, home.org.id, member.userId, standing),
    onSuccess: async () => {
      await changed();
      onDone();
    },
  });
  const problem = changeProblem(member, typed, me, members, lang);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem !== null) return;
    if (sameStanding(typed, was, home.stations)) onDone();
    else save.mutate(sentOf(typed, home.stations));
  };
  return (
    <form className="flex flex-col gap-3 rounded-control bg-subtle p-3" onSubmit={submit} noValidate>
      <StandingFields
        of={member.name}
        typed={typed}
        // A station that is put away stays offered while a role there was theirs when the form opened.
        stations={stationsOffered(home.stations, was)}
        onTyped={(next) => {
          if (save.isError) save.reset();
          setTyped(next);
        }}
      />
      {changeNotes(member, typed, me, lang).map((note) => (
        <p key={note} className="m-0 text-text-secondary">
          {note}
        </p>
      ))}
      {problem !== null && <Alert tone="warning" title={problem} />}
      {save.isError && <Alert tone="error" title={errorWords(save.error, lang)} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={save.isPending || problem !== null}>
          {save.isPending ? "Saving…" : say(lang, { en: "Save", nl: "Bewaren" })}
        </Button>
        <Button type="button" size="sm" disabled={save.isPending} onClick={onDone}>
          {say(lang, { en: "Leave it as it is", nl: "Laat het zoals het is" })}
        </Button>
      </div>
    </form>
  );
}

const orgOptions = (lang: Lang) => ORG_ROLES.map((role) => ({ value: role, label: orgRoleWords(role, lang) }));

/**
 * Who somebody is: owner or member, and for a member the roles station by station. For
 * somebody new, or for the person that is changed (`of`): each choice is then named after
 * them, so that no two on a page share a name.
 */
function StandingFields({
  of,
  typed,
  stations,
  problem,
  onTyped,
}: {
  of?: string;
  typed: Standing;
  stations: readonly Station[];
  /** Why the roles as they stand will not do. */
  problem?: string | null;
  onTyped: (next: Standing) => void;
}) {
  const lang = useLang();
  return (
    <>
      <div className="flex flex-col items-start gap-1">
        <SegmentedControl
          aria-label={
            of === undefined
              ? say(lang, { en: "What they are in the organisation", nl: "Wat de persoon is in de organisatie" })
              : say(lang, { en: `What ${of} is in the organisation`, nl: `Wat ${of} is in de organisatie` })
          }
          options={orgOptions(lang)}
          value={typed.role}
          onValueChange={(role) => onTyped({ ...typed, role })}
        />
        <p className="m-0 text-text-secondary">{orgRoleMay(typed.role, lang)}</p>
      </div>
      {typed.role === "member" && (
        <>
          <div className="flex flex-col gap-3">
            {stations.map((station) => (
              <fieldset key={station.id} className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
                <legend className="p-0 text-label font-medium text-text-secondary">
                  {of === undefined
                    ? say(lang, { en: `Roles at ${station.name}`, nl: `Rollen bij ${station.name}` })
                    : say(lang, {
                        en: `Roles of ${of} at ${station.name}`,
                        nl: `Rollen van ${of} bij ${station.name}`,
                      })}
                  {station.archived && say(lang, { en: " (archived)", nl: " (gearchiveerd)" })}
                </legend>
                <div className="flex flex-wrap gap-x-5 gap-y-1">
                  {STATION_ROLES.map((role) => (
                    <CheckField
                      key={role}
                      label={roleWords(role, lang)}
                      checked={holds(typed, station.id, role)}
                      onChange={(event) => onTyped(withRole(typed, station.id, role, event.target.checked))}
                    />
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          {typeof problem === "string" && (
            <p className="m-0 text-label text-error" role="alert">
              {problem}
            </p>
          )}
          <div className="flex flex-col gap-1">
            <p className="m-0 text-label font-medium text-text-secondary">
              {say(lang, { en: "What a role is for", nl: "Waarvoor een rol dient" })}
            </p>
            <Facts>
              {STATION_ROLES.map((role) => (
                <Fact key={role} label={roleWords(role, lang)}>
                  <span className="text-text-secondary">{roleMay(role, lang)}</span>
                </Fact>
              ))}
            </Facts>
          </div>
        </>
      )}
    </>
  );
}

/** One invitation that is out: who it went to and as what, until when it works, and the two things to do about it. */
function InvitedEntry({ invited, timeZone, now }: { invited: Invited; timeZone: string; now: Date }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = usePeopleChanged();
  const [asking, setAsking] = useState(false);
  const again = useMutation({
    mutationFn: () => invite(api, home.org.id, againOf(invited, home.stations)),
    onSuccess: changed,
  });
  const takeBack = useMutation({
    mutationFn: () => takeBackInvitation(api, home.org.id, invited.id),
    onSuccess: changed,
  });
  const failed = again.error ?? takeBack.error;
  const busy = again.isPending || takeBack.isPending;
  return (
    <li className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0" aria-label={invited.email}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="m-0 text-body font-semibold wrap-anywhere">{invited.email}</h3>
            {invited.role === "owner" && <Badge>{say(lang, { en: "Owner", nl: "Eigenaar" })}</Badge>}
          </div>
          <span className="text-label text-text-muted">
            {say(lang, {
              en: `Sent ${whenWords(new Date(invited.createdAt), timeZone, now, lang)} · works until ${whenWords(new Date(invited.expiresAt), timeZone, now, lang)}`,
              nl: `Verstuurd ${whenWords(new Date(invited.createdAt), timeZone, now, lang)} · werkt tot ${whenWords(new Date(invited.expiresAt), timeZone, now, lang)}`,
            })}
          </span>
        </div>
        {!asking && (
          <div className="flex flex-wrap items-center gap-2">
            {again.isSuccess && (
              <output className="text-text-secondary">
                {say(lang, {
                  en: "Sent again: only the new link works.",
                  nl: "Opnieuw verstuurd: alleen de nieuwe link werkt.",
                })}
              </output>
            )}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                takeBack.reset();
                again.mutate();
              }}
            >
              {again.isPending ? "Sending…" : say(lang, { en: "Send again", nl: "Opnieuw versturen" })}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                again.reset();
                setAsking(true);
              }}
            >
              {say(lang, { en: "Take back", nl: "Intrekken" })}
            </Button>
          </div>
        )}
      </div>
      <StandingSaid person={invited} />
      {asking && (
        <Ask
          asked={takeBackWords(invited, lang)}
          busy={takeBack.isPending}
          onYes={() => takeBack.mutate()}
          onNo={() => {
            takeBack.reset();
            setAsking(false);
          }}
        />
      )}
      {failed !== null && <Alert tone="error" title={errorWords(failed, lang)} />}
    </li>
  );
}

/** Somebody new: their mail address and what they will be. Tinbox mails them the way in. */
function Invite({ invitations, timeZone, now }: { invitations: readonly Invited[]; timeZone: string; now: Date }) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const changed = usePeopleChanged();
  const [email, setEmail] = useState("");
  const [typed, setTyped] = useState(blankStanding);
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const send = useMutation({
    mutationFn: (invitation: Standing & { email: string }) => invite(api, home.org.id, invitation),
    onSuccess: async (made) => {
      setSent(made);
      setEmail("");
      setTyped(blankStanding());
      setTried(false);
      await changed();
    },
  });
  const wrong = { email: emailProblem(email, lang), roles: inviteProblem(typed, lang) };
  const said = emailSaid(send.error, lang);
  const edited = () => {
    // What the API said to the last try, and what was sent before, are about that try.
    if (send.isError) send.reset();
    setSent(null);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    setSent(null);
    if (wrong.email === null && wrong.roles === null) {
      send.mutate({ email: email.trim(), ...sentOf(typed, home.stations) });
    }
  };
  const again = againNote(email, invitations, lang);
  return (
    <Panel
      title={say(lang, { en: "Invite somebody", nl: "Iemand uitnodigen" })}
      aria-label={say(lang, { en: "Invite somebody", nl: "Iemand uitnodigen" })}
    >
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <p className="m-0 text-text-secondary">
          Tinbox mails them a link. With it they make their account, or sign in to the one they have, and are in{" "}
          {home.org.name} as what is said here.
        </p>
        <FormField
          className="max-w-md"
          label={say(lang, { en: "Mail address", nl: "Mailadres" })}
          type="email"
          value={email}
          onChange={(event) => {
            edited();
            setEmail(event.target.value);
          }}
          error={said ?? (tried ? wrong.email : null)}
          hint={again ?? undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <StandingFields
          typed={typed}
          stations={stationsOffered(home.stations, blankStanding())}
          problem={tried ? wrong.roles : null}
          onTyped={(next) => {
            edited();
            setTyped(next);
          }}
        />
        {send.isError && said === null && <Alert tone="error" title={errorWords(send.error, lang)} />}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={send.isPending}>
            {send.isPending
              ? say(lang, { en: "Sending…", nl: "Versturen…" })
              : say(lang, { en: "Send the invitation", nl: "Uitnodiging versturen" })}
          </Button>
          {sent !== null && (
            <output className="text-text-secondary">
              {say(lang, {
                en: `The invitation is on its way to ${sent.email}. Its link works until ${whenWords(new Date(sent.expiresAt), timeZone, now, lang)}.`,
                nl: `De uitnodiging is onderweg naar ${sent.email}. De link werkt tot ${whenWords(new Date(sent.expiresAt), timeZone, now, lang)}.`,
              })}
            </output>
          )}
        </div>
      </form>
    </Panel>
  );
}
