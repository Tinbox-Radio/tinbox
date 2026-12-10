import { describe, expect, test } from "bun:test";
import { ApiError } from "../api/client.ts";
import type { Station } from "../api/orgs.ts";
import type { Invited, Member, Standing } from "../api/people.ts";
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
} from "./people-words.ts";

const station = (id: string, name: string, archived = false): Station => ({
  id,
  name,
  slug: id,
  timezone: "Europe/Brussels",
  archived,
  permissions: [],
});

const dune = station("stn_dune", "Radio Dune");
const polder = station("stn_polder", "Radio Polder");
const marsh = station("stn_marsh", "Radio Marsh", true);
const stations = [dune, polder, marsh];

const ada: Member = { userId: "usr_ada", role: "owner", name: "Ada", email: "ada@horizon.test", stationRoles: [] };
const bo: Member = {
  userId: "usr_bo",
  role: "member",
  name: "Bo",
  email: "bo@horizon.test",
  stationRoles: [
    { stationId: "stn_polder", role: "viewer" },
    { stationId: "stn_dune", role: "ad_sales" },
    { stationId: "stn_dune", role: "programmer" },
  ],
};
const cy: Member = { userId: "usr_cy", role: "member", name: "Cy", email: "cy@horizon.test", stationRoles: [] };

const invited: Invited = {
  id: "inv_1",
  email: "dee@horizon.test",
  role: "member",
  stationRoles: [
    { stationId: "stn_marsh", role: "viewer" },
    { stationId: "stn_dune", role: "bulletin_editor" },
  ],
  createdAt: "2026-12-07T08:00:00.000Z",
  expiresAt: "2026-12-14T08:00:00.000Z",
};

describe("the people of an organisation", () => {
  test("every role has its word and what it is for, the one that may do most first", () => {
    expect(STATION_ROLES.map((role) => ROLE_WORDS[role])).toEqual([
      "Admin",
      "Programmer",
      "Ad sales",
      "Bulletin editor",
      "Viewer",
    ]);
    for (const role of STATION_ROLES) expect(ROLE_MAY[role]).toEndWith(".");
    expect(ORG_ROLES.map((role) => ORG_ROLE_WORDS[role])).toEqual(["Member", "Owner"]);
    expect(ORG_ROLE_MAY.owner).toContain("everything at every station");
  });

  test("what somebody may do: a line per station in the stations' order, the roles in theirs", () => {
    expect(roleLines(bo.stationRoles, stations)).toEqual([
      { stationId: "stn_dune", station: "Radio Dune", roles: "Programmer, Ad sales" },
      { stationId: "stn_polder", station: "Radio Polder", roles: "Viewer" },
    ]);
    // A station that is put away says so; one this page does not know is still a line.
    expect(
      roleLines(
        [
          { stationId: "stn_gone", role: "admin" },
          { stationId: "stn_marsh", role: "viewer" },
        ],
        stations,
      ),
    ).toEqual([
      { stationId: "stn_marsh", station: "Radio Marsh (put away)", roles: "Viewer" },
      { stationId: "stn_gone", station: "A station that does not show here", roles: "Admin" },
    ]);
    expect(mayWords(bo)).toBeNull();
    expect(mayWords(ada)).toBe("May do everything at every station.");
    expect(mayWords(cy)).toBe("No role at any station: sees none of them.");
    expect(peopleWords([ada, bo, cy])).toBe("3 people · 1 owner");
    expect(peopleWords([ada])).toBe("1 person · 1 owner");
  });

  test("the form: a role is ticked and unticked, and what is sent names each role once, in order", () => {
    const form = standingOf(bo);
    expect(holds(form, "stn_dune", "programmer")).toBe(true);
    expect(holds(form, "stn_polder", "programmer")).toBe(false);
    const more = withRole(withRole(form, "stn_polder", "admin", true), "stn_dune", "ad_sales", false);
    // Ticking what is ticked changes nothing.
    const twice = withRole(more, "stn_polder", "admin", true);
    expect(sentOf(twice, stations)).toEqual({
      role: "member",
      stationRoles: [
        { stationId: "stn_dune", role: "programmer" },
        { stationId: "stn_polder", role: "admin" },
        { stationId: "stn_polder", role: "viewer" },
      ],
    });
    expect(sameStanding(form, standingOf(bo), stations)).toBe(true);
    expect(sameStanding(more, form, stations)).toBe(false);
    // The order the roles were ticked in is not a difference.
    expect(sameStanding({ role: "member", stationRoles: bo.stationRoles.toReversed() }, form, stations)).toBe(true);
    // A role at a station this page does not know is sent back as it was, after the rest.
    const elsewhere: Standing = {
      role: "member",
      stationRoles: [{ stationId: "stn_gone", role: "admin" }, ...bo.stationRoles],
    };
    expect(sentOf(elsewhere, stations).stationRoles.at(-1)).toEqual({ stationId: "stn_gone", role: "admin" });
  });

  test("an owner holds no role at a station: none shows in the form, and none is sent", () => {
    const leftOver: Member = { ...ada, stationRoles: [{ stationId: "stn_dune", role: "viewer" }] };
    expect(standingOf(leftOver)).toEqual({ role: "owner", stationRoles: [] });
    expect(sentOf({ role: "owner", stationRoles: bo.stationRoles }, stations)).toEqual({
      role: "owner",
      stationRoles: [],
    });
    // Made a member in the form and an owner again: nothing changed.
    const asMember = withRole({ ...standingOf(ada), role: "member" }, "stn_dune", "admin", true);
    const back: Standing = { ...asMember, role: "owner" };
    expect(sameStanding(back, standingOf(ada), stations)).toBe(true);
  });

  test("roles are offered at the stations that are not put away, and where a role is still held", () => {
    expect(stationsOffered(stations, blankStanding()).map((one) => one.name)).toEqual(["Radio Dune", "Radio Polder"]);
    expect(stationsOffered(stations, standingOf(invited)).map((one) => one.name)).toEqual([
      "Radio Dune",
      "Radio Polder",
      "Radio Marsh",
    ]);
  });

  test("an organisation keeps an owner: its only one is not made a member", () => {
    const member: Standing = { role: "member", stationRoles: [{ stationId: "stn_dune", role: "admin" }] };
    expect(changeProblem(ada, member, "usr_ada", [ada, bo, cy])).toBe(
      "You are the only owner, and an organisation keeps at least one. Make somebody else an owner first.",
    );
    expect(changeProblem(ada, member, "usr_bo", [ada, bo, cy])).toStartWith("Ada is the only owner");
    // With a second owner it can be done, and staying an owner or changing a member is never in the way.
    const eve: Member = { ...cy, userId: "usr_eve", name: "Eve", role: "owner" };
    expect(changeProblem(ada, member, "usr_ada", [ada, bo, eve])).toBeNull();
    expect(changeProblem(ada, standingOf(ada), "usr_ada", [ada, bo])).toBeNull();
    expect(changeProblem(bo, blankStanding(), "usr_ada", [ada, bo])).toBeNull();
  });

  test("what a change means is said before it is saved", () => {
    expect(changeNotes(bo, standingOf(bo), "usr_ada")).toEqual([]);
    expect(changeNotes(bo, { role: "owner", stationRoles: [] }, "usr_ada")).toEqual([
      "As an owner Bo may do everything at every station and says who is in the organisation, the owners included. The roles they hold at the stations are let go: an owner needs none.",
    ]);
    expect(changeNotes(cy, { role: "owner", stationRoles: [] }, "usr_ada")).toEqual([
      "As an owner Cy may do everything at every station and says who is in the organisation, the owners included.",
    ]);
    expect(changeNotes(bo, blankStanding(), "usr_ada")).toEqual([
      "Without a role at a station, Bo sees none of the stations.",
    ]);
    // Who gives up being an owner themselves loses the page they are on.
    expect(changeNotes(ada, blankStanding(), "usr_ada")).toEqual([
      "You give up being an owner: once this is saved, the people of the organisation and whatever else only owners may do are no longer yours.",
      "Without a role at a station, you see none of the stations.",
    ]);
    expect(changeNotes(ada, blankStanding(), "usr_bo")).toEqual([
      "Without a role at a station, Ada sees none of the stations.",
    ]);
  });

  test("an invitation: a mail address that looks like one, and something to see once it is accepted", () => {
    expect(emailProblem("  ")).toBe("Give the mail address to invite.");
    for (const typed of ["dee", "dee@horizon", "dee @horizon.test", "@horizon.test", `${"d".repeat(250)}@h.test`]) {
      expect(emailProblem(typed)).toBe("This is not a mail address.");
    }
    expect(emailProblem(" Dee@Horizon.test ")).toBeNull();

    expect(inviteProblem(blankStanding())).toStartWith("Tick a role at a station, or invite them as an owner");
    expect(inviteProblem({ role: "owner", stationRoles: [] })).toBeNull();
    expect(inviteProblem(withRole(blankStanding(), "stn_dune", "viewer", true))).toBeNull();
  });

  test("what the API said of the address goes under it: a member already, or not an address it takes", () => {
    const member = new ApiError(409, "already_member", "This person is a member already.");
    expect(emailSaid(member)).toBe("This person is a member already.");
    const shape = new ApiError(400, "invalid", "Check what was sent.", [{ path: "email", message: "Invalid email" }]);
    expect(emailSaid(shape)).toBe("Tinbox does not take this for a mail address.");
    // Anything else is not about the address.
    expect(
      emailSaid(new ApiError(400, "invalid", "Check.", [{ path: "stationRoles", message: "Unknown." }])),
    ).toBeNull();
    expect(emailSaid(new ApiError(403, "forbidden", "Your role does not allow this."))).toBeNull();
    expect(emailSaid(new Error("something else"))).toBeNull();
    expect(emailSaid(null)).toBeNull();
  });

  test("an address that has an invitation out gets a new one in its place", () => {
    expect(againNote(" Dee@Horizon.test ", [invited])).toBe(
      "This address has an invitation that is out. A new one takes its place: only the newest link works.",
    );
    expect(againNote("bo@horizon.test", [invited])).toBeNull();
    expect(againNote("", [invited])).toBeNull();
    // Sent again as it was, without the station that was put away since.
    expect(againOf(invited, stations)).toEqual({
      email: "dee@horizon.test",
      role: "member",
      stationRoles: [{ stationId: "stn_dune", role: "bulletin_editor" }],
    });
    expect(againOf({ ...invited, role: "owner" }, stations).stationRoles).toEqual([]);
  });

  test("taking somebody out and taking an invitation back are asked first, with what follows", () => {
    expect(removeWords(bo, "Radio horizon")).toEqual({
      question: "Remove Bo from Radio horizon?",
      said: "Bo no longer sees anything of Radio horizon. Their account stays theirs, and an invitation brings them back.",
      yes: "Remove",
      doing: "Removing…",
    });
    const asked = takeBackWords(invited);
    expect(asked.question).toBe("Take the invitation to dee@horizon.test back?");
    expect(asked.said).toContain("stops working");
  });
});
