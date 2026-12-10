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
  ORG_ROLE_MAY,
  ORG_ROLE_WORDS,
  ROLE_MAY,
  ROLE_WORDS,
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
  const home = useOrgHome();
  return (
    <SettingsScreen
      needs={MANAGE_ORG}
      of="organisation"
      page="People"
      refused={
        <Panel>
          <EmptyState title="The people are the owners'">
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
      <p className="m-0 text-text-muted">Reading the people…</p>
    ) : (
      <Alert tone="error" title={errorWords(failed)} />
    );
  }
  const failed = asked.error ?? out.error;
  return (
    <>
      {failed !== null && (
        <Alert tone="warning" title="The people could not be read just now">
          What shows here may have changed since. {errorWords(failed)}
        </Alert>
      )}
      <Panel
        title="People"
        actions={<span className="text-label text-text-muted">{peopleWords(members)}</span>}
        padded={false}
        aria-label="People"
      >
        <p className="m-0 border-b border-line p-4 text-text-secondary">
          Everyone in {home.org.name}, with what they may do at its stations. The people are the organisation's: every
          station's settings show the same ones.
        </p>
        <ul className="m-0 flex list-none flex-col p-0" aria-label="The organisation's people">
          {members.map((member) => (
            <PersonEntry key={member.userId} member={member} members={members} me={me.user.id} />
          ))}
        </ul>
      </Panel>
      {invitations.length > 0 && (
        <Panel
          title="Invited"
          actions={
            <span className="text-label text-text-muted">
              {counted(invitations.length, "invitation is out", "invitations are out")}
            </span>
          }
          padded={false}
          aria-label="Invited"
        >
          <ul className="m-0 flex list-none flex-col p-0" aria-label="The invitations that are out">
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
  const home = useOrgHome();
  const said = mayWords(person);
  if (said !== null) return <p className="m-0 text-text-secondary">{said}</p>;
  return (
    <Facts>
      {roleLines(person.stationRoles, home.stations).map((line) => (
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
            {member.role === "owner" && <Badge>Owner</Badge>}
            {mine && <Badge tone="selected">You</Badge>}
          </div>
          <span className="text-label wrap-anywhere text-text-muted">{member.email}</span>
        </div>
        {open === null && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => start("change")}>
              Change
            </Button>
            {/* Nobody takes themselves out by a slip: another owner does that. */}
            {!mine && (
              <Button size="sm" onClick={() => start("remove")}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      <StandingSaid person={member} />
      {open === "change" && <ChangePerson member={member} members={members} me={me} onDone={() => start(null)} />}
      {open === "remove" && (
        <Ask
          asked={removeWords(member, home.org.name)}
          busy={remove.isPending}
          onYes={() => remove.mutate()}
          onNo={() => start(null)}
        />
      )}
      {remove.isError && <Alert tone="error" title={errorWords(remove.error)} />}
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
  const problem = changeProblem(member, typed, me, members);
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
      {changeNotes(member, typed, me).map((note) => (
        <p key={note} className="m-0 text-text-secondary">
          {note}
        </p>
      ))}
      {problem !== null && <Alert tone="warning" title={problem} />}
      {save.isError && <Alert tone="error" title={errorWords(save.error)} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={save.isPending || problem !== null}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" disabled={save.isPending} onClick={onDone}>
          Leave it as it is
        </Button>
      </div>
    </form>
  );
}

const ORG_OPTIONS = ORG_ROLES.map((role) => ({ value: role, label: ORG_ROLE_WORDS[role] }));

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
  return (
    <>
      <div className="flex flex-col items-start gap-1">
        <SegmentedControl
          aria-label={of === undefined ? "What they are in the organisation" : `What ${of} is in the organisation`}
          options={ORG_OPTIONS}
          value={typed.role}
          onValueChange={(role) => onTyped({ ...typed, role })}
        />
        <p className="m-0 text-text-secondary">{ORG_ROLE_MAY[typed.role]}</p>
      </div>
      {typed.role === "member" && (
        <>
          <div className="flex flex-col gap-3">
            {stations.map((station) => (
              <fieldset key={station.id} className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
                <legend className="p-0 text-label font-medium text-text-secondary">
                  {of === undefined ? `Roles at ${station.name}` : `Roles of ${of} at ${station.name}`}
                  {station.archived && " (put away)"}
                </legend>
                <div className="flex flex-wrap gap-x-5 gap-y-1">
                  {STATION_ROLES.map((role) => (
                    <CheckField
                      key={role}
                      label={ROLE_WORDS[role]}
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
            <p className="m-0 text-label font-medium text-text-secondary">What a role is for</p>
            <Facts>
              {STATION_ROLES.map((role) => (
                <Fact key={role} label={ROLE_WORDS[role]}>
                  <span className="text-text-secondary">{ROLE_MAY[role]}</span>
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
            {invited.role === "owner" && <Badge>Owner</Badge>}
          </div>
          <span className="text-label text-text-muted">
            Sent {whenWords(new Date(invited.createdAt), timeZone, now)} · works until{" "}
            {whenWords(new Date(invited.expiresAt), timeZone, now)}
          </span>
        </div>
        {!asking && (
          <div className="flex flex-wrap items-center gap-2">
            {again.isSuccess && <output className="text-text-secondary">Sent again: only the new link works.</output>}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                takeBack.reset();
                again.mutate();
              }}
            >
              {again.isPending ? "Sending…" : "Send again"}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                again.reset();
                setAsking(true);
              }}
            >
              Take back
            </Button>
          </div>
        )}
      </div>
      <StandingSaid person={invited} />
      {asking && (
        <Ask
          asked={takeBackWords(invited)}
          busy={takeBack.isPending}
          onYes={() => takeBack.mutate()}
          onNo={() => {
            takeBack.reset();
            setAsking(false);
          }}
        />
      )}
      {failed !== null && <Alert tone="error" title={errorWords(failed)} />}
    </li>
  );
}

/** Somebody new: their mail address and what they will be. Tinbox mails them the way in. */
function Invite({ invitations, timeZone, now }: { invitations: readonly Invited[]; timeZone: string; now: Date }) {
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
  const wrong = { email: emailProblem(email), roles: inviteProblem(typed) };
  const said = emailSaid(send.error);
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
  const again = againNote(email, invitations);
  return (
    <Panel title="Invite somebody" aria-label="Invite somebody">
      <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <p className="m-0 text-text-secondary">
          Tinbox mails them a link. With it they make their account, or sign in to the one they have, and are in{" "}
          {home.org.name} as what is said here.
        </p>
        <FormField
          className="max-w-md"
          label="Mail address"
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
        {send.isError && said === null && <Alert tone="error" title={errorWords(send.error)} />}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={send.isPending}>
            {send.isPending ? "Sending…" : "Send the invitation"}
          </Button>
          {sent !== null && (
            <output className="text-text-secondary">
              The invitation is on its way to {sent.email}. Its link works until{" "}
              {whenWords(new Date(sent.expiresAt), timeZone, now)}.
            </output>
          )}
        </div>
      </form>
    </Panel>
  );
}
