import { isApiError } from "../api/client.ts";
import type { Station } from "../api/orgs.ts";
import type { Grant, Invited, Member, OrgRole, Standing, StationRole } from "../api/people.ts";
import type { Asked } from "./box-words.ts";
import { counted } from "./words.ts";

/**
 * The people of an organisation, in words and as a form. Somebody is an owner, who may do
 * everything at every station, or a member, who may do what their roles say, station by
 * station; a member may hold several roles at one station. The API keeps who is what and
 * replaces all of a member's roles at once, so the form always holds every role, also the
 * ones it does not show.
 */

/** The roles at a station, the one that may do most first: the order they are offered and named in. */
export const STATION_ROLES: readonly StationRole[] = ["admin", "programmer", "ad_sales", "bulletin_editor", "viewer"];

export const ROLE_WORDS: Readonly<Record<StationRole, string>> = {
  admin: "Admin",
  programmer: "Programmer",
  ad_sales: "Ad sales",
  bulletin_editor: "Bulletin editor",
  viewer: "Viewer",
};

/** What a role is for at its station. Every role sees the station; the API's table says the rest. */
export const ROLE_MAY: Readonly<Record<StationRole, string>> = {
  admin: "Everything at the station, its settings included.",
  programmer: "Plans what plays: the schedule, the clocks and rules, the library and the bulletins.",
  ad_sales: "Books the ads: the clients, their campaigns and the breaks.",
  bulletin_editor: "Sends in bulletins and has their sources read.",
  viewer: "Sees the station and changes nothing.",
};

export const ORG_ROLES: readonly OrgRole[] = ["member", "owner"];

export const ORG_ROLE_WORDS: Readonly<Record<OrgRole, string>> = { member: "Member", owner: "Owner" };

export const ORG_ROLE_MAY: Readonly<Record<OrgRole, string>> = {
  member: "A member may do what their roles say, station by station. Every role sees its station.",
  owner: "An owner may do everything at every station, and says who is in the organisation.",
};

/** Nobody yet: a member without a role, as the form to invite somebody starts. */
export const blankStanding = (): Standing => ({ role: "member", stationRoles: [] });

/**
 * Who somebody is, as the form shows it. An owner holds no role at a station: roles one may
 * still have from before are not theirs to keep, and are let go when the owner is saved.
 */
export const standingOf = (person: { role: OrgRole; stationRoles: readonly Grant[] }): Standing => ({
  role: person.role,
  stationRoles: person.role === "owner" ? [] : [...person.stationRoles],
});

export const holds = (standing: Standing, stationId: string, role: StationRole): boolean =>
  standing.stationRoles.some((grant) => grant.stationId === stationId && grant.role === role);

/** The form with one role at one station ticked or not. */
export function withRole(standing: Standing, stationId: string, role: StationRole, held: boolean): Standing {
  const others = standing.stationRoles.filter((grant) => grant.stationId !== stationId || grant.role !== role);
  return { ...standing, stationRoles: held ? [...others, { stationId, role }] : others };
}

/**
 * What the form sends: for an owner no roles, for a member each role once, in the order of the
 * stations and of the roles. A role at a station this page does not know stays, after the rest.
 */
export function sentOf(standing: Standing, stations: readonly Station[]): Standing {
  if (standing.role === "owner") return { role: "owner", stationRoles: [] };
  const place = (grant: Grant): number => {
    const at = stations.findIndex((station) => station.id === grant.stationId);
    return (at === -1 ? stations.length : at) * STATION_ROLES.length + STATION_ROLES.indexOf(grant.role);
  };
  const once = standing.stationRoles.filter(
    (grant, at, all) => all.findIndex((one) => one.stationId === grant.stationId && one.role === grant.role) === at,
  );
  return { role: "member", stationRoles: once.toSorted((one, other) => place(one) - place(other)) };
}

/** Do two forms say the same about somebody? */
export function sameStanding(one: Standing, other: Standing, stations: readonly Station[]): boolean {
  const [a, b] = [sentOf(one, stations), sentOf(other, stations)];
  return (
    a.role === b.role &&
    a.stationRoles.length === b.stationRoles.length &&
    a.stationRoles.every(
      (grant, at) => grant.stationId === b.stationRoles[at]?.stationId && grant.role === b.stationRoles[at]?.role,
    )
  );
}

/**
 * The stations a form offers roles at: those that are not put away, and a station that is put
 * away while the person still holds a role there, so that it shows and can be taken away.
 */
export const stationsOffered = (stations: readonly Station[], standing: Standing): Station[] =>
  stations.filter(
    (station) => !station.archived || standing.stationRoles.some((grant) => grant.stationId === station.id),
  );

export interface RoleLine {
  stationId: string;
  station: string;
  /** "Programmer, Ad sales". */
  roles: string;
}

/** A member's roles, a line per station they hold any at, in the order of the stations. */
export function roleLines(stationRoles: readonly Grant[], stations: readonly Station[]): RoleLine[] {
  const named = (stationId: string): string =>
    STATION_ROLES.filter((role) => stationRoles.some((grant) => grant.stationId === stationId && grant.role === role))
      .map((role) => ROLE_WORDS[role])
      .join(", ");
  const known = stations
    .filter((station) => stationRoles.some((grant) => grant.stationId === station.id))
    .map((station) => ({
      stationId: station.id,
      station: station.archived ? `${station.name} (put away)` : station.name,
      roles: named(station.id),
    }));
  const others = [...new Set(stationRoles.map((grant) => grant.stationId))]
    .filter((stationId) => !stations.some((station) => station.id === stationId))
    .map((stationId) => ({ stationId, station: "A station that does not show here", roles: named(stationId) }));
  return [...known, ...others];
}

/**
 * What somebody may do, where no line per station says it: an owner, and a member without a
 * role anywhere. Null when the lines say it.
 */
export function mayWords(person: { role: OrgRole; stationRoles: readonly Grant[] }): string | null {
  if (person.role === "owner") return "May do everything at every station.";
  return person.stationRoles.length === 0 ? "No role at any station: sees none of them." : null;
}

/** The people in a line for the panel's head: "3 people · 1 owner". */
export function peopleWords(members: readonly Member[]): string {
  const owners = members.filter((member) => member.role === "owner").length;
  return `${counted(members.length, "person", "people")} · ${counted(owners, "owner", "owners")}`;
}

/** The longest mail address the API takes. */
export const EMAIL_MAX = 254;

/** What shows to be wrong with a typed mail address; null when nothing does. The API is the judge. */
export function emailProblem(email: string): string | null {
  const typed = email.trim();
  if (typed === "") return "Give the mail address to invite.";
  if (typed.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed)) return "This is not a mail address.";
  return null;
}

/** What the API said of the address an invitation was to go to; null when it said nothing of it. */
export function emailSaid(refused: unknown): string | null {
  if (!isApiError(refused)) return null;
  // Its own words: "This person is a member already."
  if (refused.code === "already_member") return refused.message;
  return refused.issues.some((issue) => issue.path === "email")
    ? "Tinbox does not take this for a mail address."
    : null;
}

/**
 * Why an invitation as it stands is not worth sending; null when it is. A member with no role
 * at a station would accept it and see nothing.
 */
export function inviteProblem(standing: Standing): string | null {
  return standing.role === "member" && standing.stationRoles.length === 0
    ? "Tick a role at a station, or invite them as an owner: with neither they would see nothing."
    : null;
}

/** Said while the typed address has an invitation that is out: a new one ends it. Null otherwise. */
export function againNote(email: string, invitations: readonly Invited[]): string | null {
  const typed = email.trim().toLowerCase();
  return typed !== "" && invitations.some((invited) => invited.email === typed)
    ? "This address has an invitation that is out. A new one takes its place: only the newest link works."
    : null;
}

/**
 * An invitation as it is sent again: to the same address, as what it said. A station that was
 * put away since is left out, as it would be when the invitation is accepted.
 */
export function againOf(invited: Invited, stations: readonly Station[]): Standing & { email: string } {
  const live = new Set(stations.filter((station) => !station.archived).map((station) => station.id));
  const standing = sentOf(
    { role: invited.role, stationRoles: invited.stationRoles.filter((grant) => live.has(grant.stationId)) },
    stations,
  );
  return { email: invited.email, ...standing };
}

const owners = (members: readonly Member[]): Member[] => members.filter((member) => member.role === "owner");

/**
 * Why a change to somebody cannot be saved; null when it can. An organisation keeps at least
 * one owner (the API refuses it as well).
 */
export function changeProblem(of: Member, typed: Standing, me: string, members: readonly Member[]): string | null {
  if (of.role !== "owner" || typed.role === "owner") return null;
  if (owners(members).some((owner) => owner.userId !== of.userId)) return null;
  return `${of.userId === me ? "You are" : `${of.name} is`} the only owner, and an organisation keeps at least one. Make somebody else an owner first.`;
}

/** What there is to know before a change to somebody is saved. */
export function changeNotes(of: Member, typed: Standing, me: string): string[] {
  const notes: string[] = [];
  const mine = of.userId === me;
  if (of.role === "member" && typed.role === "owner") {
    notes.push(
      `As an owner ${of.name} may do everything at every station and says who is in the organisation, the owners included.${
        of.stationRoles.length > 0 ? " The roles they hold at the stations are let go: an owner needs none." : ""
      }`,
    );
  }
  if (of.role === "owner" && typed.role === "member" && mine) {
    notes.push(
      "You give up being an owner: once this is saved, the people of the organisation and whatever else only owners may do are no longer yours.",
    );
  }
  if (typed.role === "member" && typed.stationRoles.length === 0) {
    notes.push(`Without a role at a station, ${mine ? "you see" : `${of.name} sees`} none of the stations.`);
  }
  return notes;
}

/** What is asked before somebody is taken out of the organisation. */
export function removeWords(person: Member, orgName: string): Asked {
  return {
    question: `Remove ${person.name} from ${orgName}?`,
    said: `${person.name} no longer sees anything of ${orgName}. Their account stays theirs, and an invitation brings them back.`,
    yes: "Remove",
    doing: "Removing…",
  };
}

/** What is asked before an invitation is taken back. */
export function takeBackWords(invited: Invited): Asked {
  return {
    question: `Take the invitation to ${invited.email} back?`,
    said: "The link in their mail stops working. A new invitation can be sent at any time.",
    yes: "Take it back",
    doing: "Taking it back…",
  };
}
